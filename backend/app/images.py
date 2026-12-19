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
import logging
import secrets
import uuid
from html.parser import HTMLParser
from urllib.parse import urljoin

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
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > max_bytes:
                    raise ImageError("That file is too large.")
            return httpx.Response(response.status_code, headers=response.headers, content=bytes(body))


def fetch_bytes(url: str, max_bytes: int, allowed_types: set[str]) -> tuple[str, bytes]:
    """Fetches `url` and returns (final address, body). Every redirect hop is checked with the same safety rules."""
    try:
        current = extract.check_url(url, trusted_only=False)
        for _ in range(MAX_REDIRECTS + 1):
            try:
                response = http_get(current, max_bytes)
            except httpx.HTTPError as error:
                raise ImageError("The website could not be reached.") from error
            if response.status_code in (301, 302, 303, 307, 308):
                location = response.headers.get("location")
                if not location:
                    raise ImageError("The website redirected without saying where.")
                current = extract.check_url(urljoin(current, location), trusted_only=False)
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


def process_image(data: bytes) -> tuple[bytes, bytes]:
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
    if image.width < MIN_WIDTH or image.height < 100:
        raise ImageError("The image is too small to be a flyer (it looks like an icon or logo).")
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
    db.commit()
    delete_objects(old)


def remove_flyer(db: Session, opp: Opportunity) -> None:
    old = [opp.image_thumb_url, opp.image_url]
    opp.image_thumb_url = opp.image_url = opp.image_origin = None
    db.commit()
    delete_objects(old)


def save_upload(db: Session, opp: Opportunity, content_type: str, data: bytes) -> None:
    check_upload(content_type, data)
    thumb, detail = process_image(data)
    save_flyer(db, opp, thumb, detail, "uploaded")


# ---------------------------------------------------------------- 5. fetching the official flyer for an item


def fetch_for_opportunity(db: Session, opp: Opportunity) -> None:
    """Fetches the preview picture of the item's official page once and stores it. Raises ImageError with the reason if it cannot.
    Whatever happens, `image_checked_at` is set, so a failed page is not hammered."""
    page = opp.source_url or opp.registration_url or opp.application_url
    try:
        if not page:
            raise ImageError("The item has no official page link.")
        final, body = fetch_bytes(page, MAX_PAGE_BYTES, HTML_TYPES)
        address = find_preview_image(body.decode("utf-8", errors="replace"), final)
        if not address:
            raise ImageError("The official page has no preview image.")
        _, raw = fetch_bytes(address, MAX_IMAGE_BYTES, ALLOWED_TYPES)
        thumb, detail = process_image(raw)
        save_flyer(db, opp, thumb, detail, "fetched")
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
