"""Official flyers for opportunities and events (Phase 17).

The idea, in plain words: every official page has a "preview picture" (the one WhatsApp or LinkedIn shows when you paste its link:
`og:image` or `twitter:image`). We fetch THAT picture once, make a small copy for the cards and a bigger copy for the detail page,
and keep both in our own Supabase Storage so the page loads fast and never depends on someone else's website. We never create
pictures with AI, and an admin can upload, replace or remove a flyer.

Safety, because this makes our server open web addresses on request:
  * only https, no passwords, normal port, and the address must be a PUBLIC internet address (never private or internal: that trick
    is called SSRF). Every redirect is checked again. (Shared with the "add from a link" tool: extract.check_url.)
  * a page may be at most 1.5 MB, a picture at most 5 MB, each request must finish within 10 seconds;
  * only jpg, png and webp are accepted, and the file must really decode as one of those (the name or header alone is not trusted);
  * pictures that are huge in pixels, or tiny (icons), are refused; the stored copies are re-encoded as webp, which also drops any
    hidden metadata. File names are made by us, never taken from the website or the uploader.
"""

import io
import json
import logging
import re
import secrets
import time
import uuid
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx2 as httpx
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from app import extract
from app.config import settings
from app.models import Opportunity, utcnow

logger = logging.getLogger("anfanni.images")

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_PAGE_BYTES = extract.MAX_BYTES
MAX_REDIRECTS = extract.MAX_REDIRECTS
MAX_PIXELS = 40_000_000  # a picture bigger than this is refused before it is decoded (a "decompression bomb" guard)
MIN_WIDTH = 200  # smaller than this is an icon or a logo, not a flyer
THUMB_WIDTH = 400
DETAIL_WIDTH = 1200
WEBP_QUALITY = 80
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
HTML_TYPES = {"text/html", "application/xhtml+xml"}
USER_AGENT = extract.USER_AGENT
SEED_DIR = Path(__file__).resolve().parent.parent / "seed"


class ImageError(Exception):
    """A readable reason a flyer could not be used. Safe to show to an admin."""


# ---------------------------------------------------------------- 1. finding the preview picture on a page


class _MetaReader(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.found: dict[str, str] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "meta":
            return
        values = {k.lower(): (v or "").strip() for k, v in attrs}
        key = (values.get("property") or values.get("name") or "").lower()
        if key and values.get("content"):
            self.found.setdefault(key, values["content"])


PREVIEW_KEYS = ("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src")


def find_preview_image(html: str, page_url: str) -> str | None:
    """The address of the page's preview picture (og:image, then twitter:image), made absolute, or None."""
    reader = _MetaReader()
    try:
        reader.feed(html[:400_000])  # the meta tags are in the page's head, never far down
    except Exception:  # noqa: BLE001 - broken HTML must never crash a fetch
        pass
    for key in PREVIEW_KEYS:
        if key in reader.found:
            return urljoin(page_url, reader.found[key])
    return None


# ---------------------------------------------------------------- 2. fetching safely


def http_get(url: str, max_bytes: int) -> httpx.Response:
    """ONE request, never following a redirect by itself, giving up after max_bytes or 10 seconds. (Tests replace this.)"""
    with httpx.Client(timeout=httpx.Timeout(10.0), follow_redirects=False, headers={"User-Agent": USER_AGENT}) as client:
        with client.stream("GET", url) as response:
            if response.is_redirect:
                return httpx.Response(response.status_code, headers=response.headers)
            declared = response.headers.get("content-length", "")
            if declared.isdigit() and int(declared) > max_bytes:
                raise ImageError("That file is too large.")
            body = bytearray()
            started = time.monotonic()
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > max_bytes:
                    raise ImageError("That file is too large.")
                if time.monotonic() - started > MAX_DOWNLOAD_SECONDS:  # a site that drips bytes slowly must not hold us up
                    raise ImageError("The website is too slow to answer.")
            return extract.decoded(response.status_code, response.headers, bytes(body))


def to_https(url: str) -> str:
    """Many official pages still link or redirect to http://. We never fetch plain http: we ask for the same address over https."""
    return "https://" + url[len("http://"):] if url.lower().startswith("http://") else url


def fetch_bytes(url: str, max_bytes: int, allowed_types: set[str]) -> tuple[str, bytes]:
    """Fetches `url` and returns (final address, body). Every redirect hop is checked with the same safety rules."""
    try:
        current = extract.check_url(to_https(url), trusted_only=False)
        for _ in range(MAX_REDIRECTS + 1):
            try:
                response = http_get(current, max_bytes)
            except httpx.HTTPError as error:
                raise ImageError("The website could not be reached.") from error
            if response.status_code in (301, 302, 303, 307, 308):
                location = response.headers.get("location")
                if not location:
                    raise ImageError("The website redirected without saying where.")
                current = extract.check_url(to_https(urljoin(current, location)), trusted_only=False)
                continue
            if response.status_code >= 400:
                raise ImageError(f"The website answered with an error (HTTP {response.status_code}).")
            kind = response.headers.get("content-type", "").split(";")[0].strip().lower()
            if kind not in allowed_types:
                raise ImageError("That link is not an image the site accepts (only jpg, png and webp)." if allowed_types == ALLOWED_TYPES else "That link is not a web page.")
            return current, response.content
        raise ImageError("The website redirected too many times.")
    except extract.FetchError as error:
        raise ImageError(str(error)) from error


# ---------------------------------------------------------------- 3. checking and resizing the picture


def _webp(image: Image.Image, width: int) -> bytes:
    if image.width > width:
        image = image.resize((width, max(1, round(image.height * width / image.width))), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    image.save(out, format="WEBP", quality=WEBP_QUALITY, method=4)
    return out.getvalue()


def process_image(data: bytes, min_width: int = MIN_WIDTH) -> tuple[bytes, bytes]:
    """Checks that `data` really is a jpg, png or webp picture of a sensible size, and returns (thumbnail, detail) as webp bytes.
    The files are re-encoded, so nothing hidden in the original (metadata, extra data) is kept."""
    if len(data) > MAX_IMAGE_BYTES:
        raise ImageError("The image is bigger than 5 MB.")
    try:
        with Image.open(io.BytesIO(data)) as opened:
            if opened.format not in ALLOWED_FORMATS:
                raise ImageError("Only jpg, png and webp images are accepted.")
            if opened.width * opened.height > MAX_PIXELS:
                raise ImageError("The image has too many pixels.")
            opened.load()  # decode all of it now: a damaged file fails here
            image = ImageOps.exif_transpose(opened)
    except ImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as error:
        raise ImageError("That file is not a readable image.") from error
    if image.width < min_width or image.height < 100:
        raise ImageError(f"The image is too small ({image.width} px wide; {min_width} px needed): it looks like an icon or logo.")
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGBA" if "A" in image.mode or image.mode == "P" else "RGB")
    return _webp(image, THUMB_WIDTH), _webp(image, DETAIL_WIDTH)


def check_upload(content_type: str, data: bytes) -> None:
    """For an admin's upload: the declared type must be allowed and the bytes must really be that kind of picture."""
    if content_type.split(";")[0].strip().lower() not in ALLOWED_TYPES:
        raise ImageError("Only jpg, png and webp images are accepted.")
    if not data:
        raise ImageError("The file is empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise ImageError("The image is bigger than 5 MB.")


# ---------------------------------------------------------------- 4. keeping the pictures (Supabase Storage)

_bucket_ready = False


def _storage() -> tuple[str, dict[str, str]]:
    if not (settings.supabase_url and settings.supabase_service_role_key):
        raise ImageError("Image storage is not set up: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to backend/.env.")
    key = settings.supabase_service_role_key
    return settings.supabase_url.rstrip("/") + "/storage/v1", {"Authorization": f"Bearer {key}", "apikey": key}


def public_url(path: str) -> str:
    return f"{settings.supabase_url.rstrip('/')}/storage/v1/object/public/{settings.image_bucket}/{path}"


def _make_bucket(client: httpx.Client, base: str, headers: dict[str, str]) -> None:
    client.post(f"{base}/bucket", headers=headers, json={"id": settings.image_bucket, "name": settings.image_bucket, "public": True, "file_size_limit": MAX_IMAGE_BYTES, "allowed_mime_types": ["image/webp"]})


def upload_object(path: str, data: bytes) -> str:
    """Saves one webp file in the public bucket (creating the bucket the first time) and returns its public address. (Tests replace this.)"""
    global _bucket_ready
    base, headers = _storage()
    try:
        with httpx.Client(timeout=httpx.Timeout(20.0)) as client:
            if not _bucket_ready:
                _make_bucket(client, base, headers)  # "already exists" is fine
                _bucket_ready = True
            response = client.post(f"{base}/object/{settings.image_bucket}/{path}", content=data, headers={**headers, "Content-Type": "image/webp", "x-upsert": "true"})
    except httpx.HTTPError as error:
        raise ImageError("The image could not be saved (storage is not reachable).") from error
    if response.status_code >= 400:
        logger.warning("Storage upload failed: HTTP %s", response.status_code)
        raise ImageError("The image could not be saved (storage refused it).")
    return public_url(path)


def delete_objects(urls: list[str | None]) -> None:
    """Best effort: removes old files from the bucket. A failure here is only logged (the item no longer points at them)."""
    marker = f"/object/public/{settings.image_bucket}/"
    paths = [u.split(marker, 1)[1] for u in urls if u and marker in u]
    if not paths:
        return
    try:
        base, headers = _storage()
        with httpx.Client(timeout=httpx.Timeout(20.0)) as client:
            client.request("DELETE", f"{base}/object/{settings.image_bucket}", headers=headers, json={"prefixes": paths})
    except Exception as error:  # noqa: BLE001
        logger.info("Could not delete old flyer files (%s).", type(error).__name__)


def save_flyer(db: Session, opp: Opportunity, thumb: bytes, detail: bytes, origin: str) -> None:
    """Stores both sizes under a name we make up and points the item at them (the old files are removed afterwards)."""
    old = [opp.image_thumb_url, opp.image_url]
    stamp = secrets.token_hex(4)
    thumb_url = upload_object(f"{opp.id}/thumb-{stamp}.webp", thumb)
    detail_url = upload_object(f"{opp.id}/detail-{stamp}.webp", detail)
    opp.image_thumb_url, opp.image_url, opp.image_origin, opp.image_checked_at = thumb_url, detail_url, origin, utcnow()
    if origin == "uploaded":
        opp.image_via, opp.image_page_url = "uploaded by an admin", None
    db.commit()
    delete_objects(old)


def remove_flyer(db: Session, opp: Opportunity) -> None:
    old = [opp.image_thumb_url, opp.image_url]
    opp.image_thumb_url = opp.image_url = opp.image_origin = opp.image_via = opp.image_page_url = None
    db.commit()
    delete_objects(old)


def save_upload(db: Session, opp: Opportunity, content_type: str, data: bytes) -> None:
    check_upload(content_type, data)
    thumb, detail = process_image(data)
    save_flyer(db, opp, thumb, detail, "uploaded")


# ---------------------------------------------------------------- 5. choosing a picture on a page


class _PageReader(HTMLParser):
    """Collects the picture candidates of one page: preview meta tags, a few <link> hints and the <img> tags in page order."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.links: dict[str, str] = {}
        self.imgs: list[dict[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k.lower(): (v or "").strip() for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key and a.get("content"):
                self.meta.setdefault(key, a["content"])
        elif tag == "link" and a.get("href"):
            for rel in a.get("rel", "").lower().split():
                self.links.setdefault(rel, a["href"])
        elif tag == "img" and len(self.imgs) < 120:
            first_of_set = a.get("srcset", "").split(",")[0].strip().split(" ")[0] if a.get("srcset") else ""
            src = a.get("src") or a.get("data-src") or a.get("data-lazy-src") or first_of_set
            if src:
                self.imgs.append({"src": src, "alt": a.get("alt", ""), "cls": f'{a.get("class", "")} {a.get("id", "")}', "w": a.get("width", ""), "h": a.get("height", "")})


NOT_A_FLYER = re.compile(r"(?i)(logo|icon|sprite|avatar|favicon|pixel|spacer|badge|emoji|loading|placeholder|tracking|button|arrow|flag|thumb-?up|share|social|banner-ad|advert|gravatar)")
BRAND_WORDS = re.compile(r"(?i)logo|brand")
LARGE_WIDTH = 400  # a picture taken from the page body must be at least this wide
MAX_DOWNLOAD_SECONDS = 20  # one download, start to finish (the 10 s timeout alone only covers each single wait)
ITEM_BUDGET_SECONDS = 75  # one item never keeps the command waiting longer than this (some sites answer very slowly)
MAX_PICTURES_PER_PAGE = 6


def _declared(value: str) -> int | None:
    digits = re.match(r"\d+", value or "")
    return int(digits.group(0)) if digits else None


def page_candidates(html: str, base: str, brand: bool = False) -> list[tuple[str, str, int]]:
    """(label, address, minimum width) in the order they should be tried:
    og:image, then twitter:image, then (for a normal page) the first LARGE picture in the page, never an icon, logo, sprite, svg or gif.
    For an organiser's homepage (`brand=True`) the page's logo is accepted too, because their brand picture is what we want there."""
    reader = _PageReader()
    try:
        reader.feed(html[:600_000])
    except Exception:  # noqa: BLE001 - broken HTML must never crash a fetch
        pass
    found: list[tuple[str, str, int]] = []
    seen: set[str] = set()

    def add(label: str, address: str, min_width: int) -> None:
        full = urljoin(base, address.strip())
        if full.startswith(("http://", "https://")) and full not in seen:
            seen.add(full)
            found.append((label, full, min_width))

    for key in ("og:image:secure_url", "og:image", "og:image:url"):
        if key in reader.meta:
            add("og:image", reader.meta[key], MIN_WIDTH)
    for key in ("twitter:image", "twitter:image:src"):
        if key in reader.meta:
            add("twitter:image", reader.meta[key], MIN_WIDTH)
    if "image_src" in reader.links:
        add("page preview link", reader.links["image_src"], MIN_WIDTH)
    page_images = 0
    for img in reader.imgs:
        address = img["src"]
        lowered = address.lower().split("?")[0]
        if address.startswith("data:") or lowered.endswith((".svg", ".gif", ".ico")):
            continue
        text = f'{address} {img["alt"]} {img["cls"]}'
        if brand:
            if BRAND_WORDS.search(text):
                add("brand image", address, MIN_WIDTH)
            continue
        if NOT_A_FLYER.search(text):
            continue
        width, height = _declared(img["w"]), _declared(img["h"])
        if (width is not None and width < LARGE_WIDTH) or (height is not None and height < 100):
            continue
        add("large picture on the page", address, LARGE_WIDTH)
        page_images += 1
        if page_images >= 6:
            break
    if brand:  # the site's own big icon, when it is big enough to look good
        for key in ("apple-touch-icon", "apple-touch-icon-precomposed"):
            if key in reader.links:
                add("brand image", reader.links[key], MIN_WIDTH)
        if "msapplication-tileimage" in reader.meta:
            add("brand image", reader.meta["msapplication-tileimage"], MIN_WIDTH)
    return found[:10]


LISTING_SUFFIXES = ("lu.ma", "luma.com", "eventbrite.com", "eventbrite.co.uk", "meetup.com", "community.dev", "bevy.com")
NOT_A_HOMEPAGE = ("linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com", "t.me", "wa.me", "whatsapp.com", "youtube.com", "tiktok.com", "medium.com")


def host_matches(url: str | None, suffixes: tuple[str, ...]) -> bool:
    host = (urlparse(url or "").hostname or "").lower().removeprefix("www.")
    return any(host == s or host.endswith("." + s) for s in suffixes)


def _words(text: str) -> set[str]:
    stop = {"the", "and", "for", "community", "group", "hub", "tech", "of", "in", "a", "ilorin", "kwara", "nigeria", "programme", "program"}
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if len(w) > 2 and w not in stop}


def organiser_homepages(opp: Opportunity) -> list[str]:
    """The organiser's own homepage, never anyone else's: (1) the homepage in our communities list whose name matches the organiser,
    (2) the front page of the item's own website when the source is marked official. A news site or an aggregator is NOT the organiser,
    and login-walled social pages (LinkedIn, Facebook...) have no usable preview picture."""
    found: list[str] = []
    wanted = _words(f"{opp.organiser_community or ''} {opp.organisation or ''}")
    try:
        communities = json.loads((SEED_DIR / "communities.json").read_text(encoding="utf-8"))["communities"]
    except (OSError, ValueError, KeyError):
        communities = []
    for community in communities:
        name = _words(community["name"])
        if name and wanted and len(name & wanted) >= min(2, len(name)) and not host_matches(community["url"], NOT_A_HOMEPAGE):
            found.append(community["url"])
    if opp.source_type == "official" and opp.source_url and not host_matches(opp.source_url, NOT_A_HOMEPAGE):
        parts = urlparse(to_https(opp.source_url))
        found.append(f"https://{parts.netloc}/")
    return list(dict.fromkeys(found))


def plan(opp: Opportunity) -> list[tuple[str, str, bool]]:
    """The pages to look at, in order, as (label, address, brand?):
         1. the item's official page(s), then 2. its official event listing (Luma, Eventbrite, GDG/Bevy, Meetup), then 3. the organiser's homepage.
    When the source is a news site or an aggregator, the registration or application page comes BEFORE it, because a news article's
    picture is the least certain to show the item itself."""
    links = [u for u in (opp.source_url, opp.registration_url, opp.application_url) if u]
    if opp.source_type != "official":
        links = [u for u in (opp.registration_url, opp.application_url) if u] + ([opp.source_url] if opp.source_url else [])
    listings = [u for u in links if host_matches(u, LISTING_SUFFIXES)]
    pages = [("official page", u, False) for u in links if u not in listings]
    event_listings = [(f"event listing ({urlparse(to_https(u)).hostname})", u, False) for u in listings]
    ordered = (pages + event_listings) if opp.source_type == "official" else (event_listings + pages)
    ordered += [("organiser homepage", u, True) for u in organiser_homepages(opp)]
    unique, seen = [], set()
    for label, address, brand in ordered:
        key = to_https(address).rstrip("/").lower()
        if key not in seen:
            seen.add(key)
            unique.append((label, to_https(address), brand))
    return unique


def short(error: Exception) -> str:
    return str(error).rstrip(".")[:120]


def find_flyer(opp: Opportunity) -> tuple[bytes, bytes, str, str]:
    """Walks the plan and returns (thumbnail, detail, where it came from, the page it came from). Raises ImageError that lists, page by
    page, why nothing was usable."""
    reasons: list[str] = []
    deadline = time.monotonic() + ITEM_BUDGET_SECONDS
    for label, page, brand in plan(opp):
        if time.monotonic() > deadline:
            reasons.append(f"{label}: not tried, the {ITEM_BUDGET_SECONDS} second limit for one item was reached")
            break
        host = urlparse(page).hostname or page
        try:
            final, body = fetch_bytes(page, MAX_PAGE_BYTES, HTML_TYPES)
        except ImageError as error:
            reasons.append(f"{label} ({host}): page {short(error)}")
            continue
        candidates = page_candidates(body.decode("utf-8", errors="replace"), final, brand)
        if not candidates:
            reasons.append(f"{label} ({host}): no picture on the page")
            continue
        last = ""
        for kind, address, min_width in candidates[:MAX_PICTURES_PER_PAGE]:
            if time.monotonic() > deadline:
                last = f"{kind} not tried (time limit)"
                break
            try:
                _, raw = fetch_bytes(address, MAX_IMAGE_BYTES, ALLOWED_TYPES)
                thumb, detail = process_image(raw, min_width)
                return thumb, detail, f"{label}: {kind}", final
            except ImageError as error:
                last = f"{kind} {short(error)}"
        reasons.append(f"{label} ({host}): {len(candidates)} picture(s) tried, last: {last}")
    raise ImageError("; ".join(reasons) or "The item has no official page link.")


def fetch_for_opportunity(db: Session, opp: Opportunity) -> str:
    """Fetches a flyer for the item by the plan above and stores it. Returns where it came from. Raises ImageError with the reasons if
    nothing worked. Whatever happens, `image_checked_at` is set, so a failed item is not hammered."""
    try:
        thumb, detail, via, page = find_flyer(opp)
        save_flyer(db, opp, thumb, detail, "fetched")
        opp.image_via, opp.image_page_url = via[:160], page[:600]
        db.commit()
        return via
    except ImageError:
        opp.image_checked_at = utcnow()
        db.commit()
        raise


def fetch_for_item_id(opportunity_id: uuid.UUID) -> None:
    """Runs in the background after an admin adds an item. Never raises."""
    try:
        from app.database import get_engine

        with Session(get_engine()) as db:
            opp = db.get(Opportunity, opportunity_id)
            if opp is not None and not opp.image_url:
                fetch_for_opportunity(db, opp)
    except ImageError as error:
        logger.info("No flyer for %s: %s", opportunity_id, error)
    except Exception as error:  # noqa: BLE001 - a background job must never crash the server
        logger.info("Flyer fetch failed for %s (%s).", opportunity_id, type(error).__name__)
