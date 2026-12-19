"""Phase 17, Part 3: official flyers. The picture fetcher must refuse internal addresses and anything that is not a real jpg, png or webp;
the stored copies are webp thumbnails and detail sizes; an admin can upload, replace and remove; and no network is used in these tests."""

import io

import httpx2 as httpx
import pytest
from PIL import Image
from sqlalchemy import select

from app import extract, fetch_images, images
from app.config import settings
from app.models import Opportunity, utcnow
from tests.helpers import ADMIN, login, make_profile

REAL_HTTP_GET, REAL_DELETE = images.http_get, images.delete_objects  # captured before the tests' autouse fixture replaces them


def picture(width=2000, height=1000, fmt="PNG", mode="RGB") -> bytes:
    out = io.BytesIO()
    Image.new(mode, (width, height), (30, 120, 90) if mode == "RGB" else 1).save(out, format=fmt)
    return out.getvalue()


def sizes(webp: bytes) -> tuple[int, int, str]:
    with Image.open(io.BytesIO(webp)) as im:
        return im.width, im.height, im.format


@pytest.fixture
def storage(monkeypatch):
    """A pretend Supabase Storage: remembers what was uploaded and deleted."""
    saved: dict[str, bytes] = {}
    gone: list = []
    monkeypatch.setattr(settings, "supabase_url", "https://test-project.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_role_key", "service-key")

    def upload(path, data):
        saved[path] = data
        return images.public_url(path)

    monkeypatch.setattr(images, "upload_object", upload)
    monkeypatch.setattr(images, "delete_objects", lambda urls: gone.extend(u for u in urls if u))
    return type("Storage", (), {"saved": saved, "gone": gone})()


def web(monkeypatch, pages: dict[str, tuple[str, bytes] | tuple[int, str]]):
    """A pretend internet. pages maps an address to (content-type, body), or (status, redirect target) for a redirect."""
    monkeypatch.setattr(extract, "resolve_ips", lambda host: ["93.184.216.34"])
    calls: list[str] = []

    def get(url, max_bytes):
        calls.append(url)
        if url not in pages:
            return httpx.Response(404, headers={}, content=b"")
        first, second = pages[url]
        if isinstance(first, int):
            return httpx.Response(first, headers={"location": second})
        return httpx.Response(200, headers={"content-type": first}, content=second)

    monkeypatch.setattr(images, "http_get", get)
    return calls


def item(db, **fields) -> Opportunity:
    fields.setdefault("title", "Kwara AI Summit")
    fields.setdefault("type", "event")
    fields.setdefault("status", "upcoming")
    fields.setdefault("source_url", "https://summit.example.org/2027")
    fields.setdefault("organiser_community", "Kwara AI")
    row = Opportunity(**fields)
    db.add(row)
    db.commit()
    return row


PAGE = "https://summit.example.org/2027"


def page_with(og: str) -> bytes:
    return f'<html><head><meta property="og:image" content="{og}"><title>x</title></head><body></body></html>'.encode()


# ------------------------------------------------------------------ finding the preview picture


def test_the_preview_picture_is_found_in_og_image_then_twitter_image_and_made_absolute():
    assert images.find_preview_image('<meta property="og:image" content="https://cdn.example.org/a.jpg">', PAGE) == "https://cdn.example.org/a.jpg"
    assert images.find_preview_image('<meta name="twitter:image" content="/img/b.png">', PAGE) == "https://summit.example.org/img/b.png"
    both = '<meta name="twitter:image" content="/t.png"><meta property="og:image" content="/o.png">'
    assert images.find_preview_image(both, PAGE) == "https://summit.example.org/o.png"  # og:image wins
    assert images.find_preview_image("<html><head><title>No picture</title></head></html>", PAGE) is None
    assert images.find_preview_image("<<<not html at all", PAGE) is None


# ------------------------------------------------------------------ the safe fetcher


@pytest.mark.parametrize("url", [
    "http://example.org/a.png",  # not https
    "https://127.0.0.1/a.png", "https://localhost/a.png", "https://10.0.0.5/a.png", "https://192.168.1.1/a.png",
    "https://169.254.169.254/latest/meta-data/", "https://[::1]/a.png",  # private, loopback, cloud metadata
    "https://user:pass@example.org/a.png", "https://example.org:8443/a.png", "ftp://example.org/a.png", "file:///etc/passwd",
])
def test_the_fetcher_blocks_internal_and_unsafe_addresses(url, monkeypatch):
    def never(*_, **__):
        raise AssertionError("a blocked address must never be requested")

    monkeypatch.setattr(images, "http_get", never)
    with pytest.raises(images.ImageError):
        images.fetch_bytes(url, images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)


def test_a_website_name_that_points_to_a_private_address_is_blocked(monkeypatch):
    monkeypatch.setattr(extract, "resolve_ips", lambda host: ["10.1.2.3"])
    with pytest.raises(images.ImageError, match="private address"):
        images.fetch_bytes("https://sneaky.example.org/a.png", images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)


def test_a_redirect_to_an_internal_address_is_blocked(monkeypatch):
    calls = web(monkeypatch, {"https://cdn.example.org/a.png": (302, "https://169.254.169.254/secret.png")})
    with pytest.raises(images.ImageError):
        images.fetch_bytes("https://cdn.example.org/a.png", images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)
    assert calls == ["https://cdn.example.org/a.png"]  # the internal address was never requested


def test_redirects_are_followed_a_limited_number_of_times(monkeypatch):
    web(monkeypatch, {f"https://cdn.example.org/{i}": (302, f"https://cdn.example.org/{i + 1}") for i in range(10)})
    with pytest.raises(images.ImageError, match="too many times"):
        images.fetch_bytes("https://cdn.example.org/0", images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)


def test_the_picture_may_live_on_another_website_than_the_page(monkeypatch):
    web(monkeypatch, {"https://cdn.other.net/flyer.png": ("image/png", picture())})
    final, body = images.fetch_bytes("https://cdn.other.net/flyer.png", images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)
    assert final == "https://cdn.other.net/flyer.png" and body.startswith(b"\x89PNG")


@pytest.mark.parametrize("kind", ["image/svg+xml", "image/gif", "text/html", "application/pdf", "application/octet-stream", ""])
def test_anything_that_is_not_jpg_png_or_webp_is_refused(kind, monkeypatch):
    web(monkeypatch, {"https://cdn.example.org/x": (kind, b"whatever")})
    with pytest.raises(images.ImageError):
        images.fetch_bytes("https://cdn.example.org/x", images.MAX_IMAGE_BYTES, images.ALLOWED_TYPES)


def test_a_page_is_only_accepted_as_html(monkeypatch):
    web(monkeypatch, {"https://summit.example.org/2027": ("image/png", picture())})
    with pytest.raises(images.ImageError, match="not a web page"):
        images.fetch_bytes(PAGE, images.MAX_PAGE_BYTES, images.HTML_TYPES)


def test_the_real_request_function_stops_at_the_size_limit(monkeypatch):
    class Stream:
        is_redirect = False
        status_code = 200
        headers = {"content-type": "image/png"}

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def iter_bytes(self):
            for _ in range(10):
                yield b"x" * 1_000_000  # 10 MB offered, 5 MB allowed

    class Client:
        def __init__(self, **_):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def stream(self, *_):
            return Stream()

    monkeypatch.setattr(images.httpx, "Client", Client)
    with pytest.raises(images.ImageError, match="too large"):
        REAL_HTTP_GET("https://cdn.example.org/big.png", images.MAX_IMAGE_BYTES)


# ------------------------------------------------------------------ checking and resizing


def test_a_picture_becomes_a_400_px_thumbnail_and_a_1200_px_detail_image_in_webp():
    thumb, detail = images.process_image(picture(2000, 1000))
    assert sizes(thumb) == (400, 200, "WEBP") and sizes(detail) == (1200, 600, "WEBP")


def test_a_small_picture_is_never_stretched():
    thumb, detail = images.process_image(picture(300, 300))
    assert sizes(thumb)[:2] == (300, 300) and sizes(detail)[:2] == (300, 300)


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_jpg_png_and_webp_are_accepted(fmt):
    thumb, _ = images.process_image(picture(800, 600, fmt))
    assert sizes(thumb)[2] == "WEBP"


def test_transparent_and_palette_pictures_work():
    out = io.BytesIO()
    Image.new("RGBA", (500, 300), (0, 0, 0, 0)).save(out, format="PNG")
    assert sizes(images.process_image(out.getvalue())[0])[2] == "WEBP"
    out = io.BytesIO()
    Image.new("P", (500, 300)).save(out, format="PNG")
    assert sizes(images.process_image(out.getvalue())[0])[2] == "WEBP"


@pytest.mark.parametrize("name,data", [
    ("a gif", picture(400, 300, "GIF", "P")),
    ("a bmp", picture(400, 300, "BMP")),
    ("text pretending to be an image", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
    ("a damaged png", picture()[:200]),
    ("nothing", b""),
    ("too small", picture(100, 60)),
])
def test_only_real_jpg_png_and_webp_pictures_of_a_sensible_size_are_kept(name, data):
    with pytest.raises(images.ImageError):
        images.process_image(data)


def test_a_picture_with_too_many_pixels_is_refused_before_it_is_decoded():
    out = io.BytesIO()
    Image.new("1", (7000, 7000)).save(out, format="PNG")  # 49 million pixels, but a tiny file
    assert len(out.getvalue()) < images.MAX_IMAGE_BYTES
    with pytest.raises(images.ImageError, match="too many pixels"):
        images.process_image(out.getvalue())


def test_more_than_5_mb_is_refused():
    with pytest.raises(images.ImageError, match="5 MB"):
        images.process_image(b"\x89PNG" + b"0" * images.MAX_IMAGE_BYTES)


def test_the_stored_files_do_not_keep_hidden_metadata():
    out = io.BytesIO()
    exif = Image.Exif()
    exif[0x010E] = "SECRET CAMERA NOTE"
    Image.new("RGB", (800, 600)).save(out, format="JPEG", exif=exif)
    assert b"SECRET CAMERA NOTE" in out.getvalue()
    thumb, detail = images.process_image(out.getvalue())
    assert b"SECRET CAMERA NOTE" not in thumb and b"SECRET CAMERA NOTE" not in detail


# ------------------------------------------------------------------ fetching a flyer for an item


def test_the_official_pages_preview_picture_is_fetched_resized_stored_and_saved_on_the_item(db, monkeypatch, storage):
    calls = web(monkeypatch, {PAGE: ("text/html; charset=utf-8", page_with("https://cdn.example.org/flyer.png")), "https://cdn.example.org/flyer.png": ("image/png", picture())})
    opp = item(db)
    images.fetch_for_opportunity(db, opp)
    assert calls == [PAGE, "https://cdn.example.org/flyer.png"]
    assert opp.image_origin == "fetched" and opp.image_checked_at is not None
    paths = sorted(storage.saved)
    assert len(paths) == 2 and all(p.startswith(f"{opp.id}/") and p.endswith(".webp") for p in paths)
    assert opp.image_thumb_url.endswith(paths[1]) and opp.image_url.endswith(paths[0])  # "thumb-…" sorts after "detail-…"
    assert opp.image_thumb_url.startswith("https://test-project.supabase.co/storage/v1/object/public/opportunity-images/")
    assert sizes(storage.saved[paths[1]])[0] == 400 and sizes(storage.saved[paths[0]])[0] == 1200


def test_a_relative_preview_address_is_resolved_against_the_page(db, monkeypatch, storage):
    calls = web(monkeypatch, {PAGE: ("text/html", page_with("/media/flyer.jpg")), "https://summit.example.org/media/flyer.jpg": ("image/jpeg", picture(1000, 800, "JPEG"))})
    images.fetch_for_opportunity(db, item(db))
    assert calls[-1] == "https://summit.example.org/media/flyer.jpg"


@pytest.mark.parametrize("pages,reason", [
    ({PAGE: ("text/html", b"<html><head></head></html>")}, "no preview image"),
    ({PAGE: ("text/html", page_with("https://cdn.example.org/x.svg")), "https://cdn.example.org/x.svg": ("image/svg+xml", b"<svg/>")}, "not an image"),
    ({PAGE: ("text/html", page_with("http://cdn.example.org/x.png"))}, "https"),
    ({PAGE: ("text/html", page_with("https://127.0.0.1/x.png"))}, "private address"),
    ({PAGE: ("text/html", page_with("https://cdn.example.org/x.png")), "https://cdn.example.org/x.png": ("image/png", b"not really a png")}, "readable image"),
])
def test_a_failed_fetch_leaves_the_item_without_an_image_and_remembers_it_was_tried(db, monkeypatch, storage, pages, reason):
    if "127.0.0.1" in str(pages):
        monkeypatch.undo()  # use the real address check for this one
        monkeypatch.setattr(settings, "supabase_url", "https://test-project.supabase.co")
        monkeypatch.setattr(images, "http_get", lambda url, max_bytes: httpx.Response(200, headers={"content-type": "text/html"}, content=pages[PAGE][1]) if url == PAGE else (_ for _ in ()).throw(AssertionError("requested")))
        monkeypatch.setattr(extract, "resolve_ips", lambda host: ["93.184.216.34"] if host != "127.0.0.1" else ["127.0.0.1"])
    else:
        web(monkeypatch, pages)
    opp = item(db)
    with pytest.raises(images.ImageError, match=reason):
        images.fetch_for_opportunity(db, opp)
    assert opp.image_url is None and opp.image_thumb_url is None and opp.image_checked_at is not None and storage.saved == {}


def test_an_item_without_any_page_link_cannot_have_a_flyer_fetched(db, storage):
    with pytest.raises(images.ImageError, match="no official page"):
        images.fetch_for_opportunity(db, item(db, source_url=None))


def test_without_storage_set_up_nothing_is_fetched_into_a_broken_state(db, monkeypatch):
    web(monkeypatch, {PAGE: ("text/html", page_with("https://cdn.example.org/f.png")), "https://cdn.example.org/f.png": ("image/png", picture())})
    monkeypatch.undo()
    monkeypatch.setattr(settings, "supabase_service_role_key", "")
    monkeypatch.setattr(extract, "resolve_ips", lambda host: ["93.184.216.34"])
    monkeypatch.setattr(images, "http_get", lambda url, max_bytes: httpx.Response(200, headers={"content-type": "text/html" if url == PAGE else "image/png"}, content=page_with("https://cdn.example.org/f.png") if url == PAGE else picture()))
    opp = item(db)
    with pytest.raises(images.ImageError, match="not set up"):
        images.fetch_for_opportunity(db, opp)
    assert opp.image_url is None


def test_replacing_a_flyer_removes_the_old_files(db, monkeypatch, storage):
    opp = item(db, image_thumb_url="https://x/object/public/opportunity-images/old/thumb.webp", image_url="https://x/object/public/opportunity-images/old/detail.webp")
    images.save_flyer(db, opp, b"t", b"d", "fetched")
    assert storage.gone == ["https://x/object/public/opportunity-images/old/thumb.webp", "https://x/object/public/opportunity-images/old/detail.webp"]


def test_the_delete_helper_only_touches_our_own_bucket_paths(monkeypatch):
    sent = []

    class Client:
        def __init__(self, **_):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def request(self, method, url, **kwargs):
            sent.append((method, url, kwargs["json"]))

    monkeypatch.setattr(settings, "supabase_url", "https://test-project.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_role_key", "k")
    monkeypatch.setattr(images.httpx, "Client", Client)
    REAL_DELETE(["https://test-project.supabase.co/storage/v1/object/public/opportunity-images/abc/thumb-1.webp", "https://evil.example/not-ours.webp", None])
    assert sent == [("DELETE", "https://test-project.supabase.co/storage/v1/object/opportunity-images", {"prefixes": ["abc/thumb-1.webp"]})]


# ------------------------------------------------------------------ the command


def test_the_fetch_images_command_skips_items_that_already_have_a_flyer(db, engine, monkeypatch, storage, capsys):
    has = item(db, title="Has one", image_url="https://x/a.webp", image_thumb_url="https://x/b.webp")
    wants = item(db, title="Wants one")
    tried = item(db, title="Tried before", image_checked_at=utcnow())
    fetched = []

    def fake_fetch(session, opp):
        fetched.append(opp.title)
        if opp.title == "Tried before":
            raise images.ImageError("The official page has no preview image.")

    monkeypatch.setattr(fetch_images, "get_engine", lambda: engine)
    monkeypatch.setattr(images, "fetch_for_opportunity", fake_fetch)
    assert fetch_images.main([], pause=0) == 0
    assert sorted(fetched) == ["Tried before", "Wants one"] and has.title not in fetched  # a failed item is tried again
    assert "1 image(s) saved, 1 without a usable image" in capsys.readouterr().out
    fetched.clear()
    assert fetch_images.main(["--skip-tried"], pause=0) == 0
    assert fetched == ["Wants one"]
    fetched.clear()
    assert fetch_images.main(["--limit", "1"], pause=0) == 0 and len(fetched) == 1


def test_the_command_explains_when_storage_is_not_set_up(engine, monkeypatch, capsys):
    monkeypatch.setattr(fetch_images, "get_engine", lambda: engine)
    assert fetch_images.main([], pause=0) == 1
    assert "not set up" in capsys.readouterr().out


# ------------------------------------------------------------------ what the public sees


def test_the_card_carries_both_sizes_and_the_credit_only_when_there_is_an_image(api, db, monkeypatch):
    monkeypatch.setattr(settings, "require_verification", False)
    item(db, title="With flyer", image_thumb_url="https://x/t.webp", image_url="https://x/d.webp", organiser_community="Kwara AI")
    item(db, title="No flyer", organiser_community="Kwara AI")
    cards = {c["title"]: c for c in api.get("/api/events").json()["dated"] + api.get("/api/events").json()["watch"]}
    assert (cards["With flyer"]["image_thumb_url"], cards["With flyer"]["image_url"], cards["With flyer"]["image_credit"]) == ("https://x/t.webp", "https://x/d.webp", "Kwara AI")
    assert (cards["No flyer"]["image_thumb_url"], cards["No flyer"]["image_url"], cards["No flyer"]["image_credit"]) == (None, None, None)


# ------------------------------------------------------------------ admin: upload, replace, remove


@pytest.fixture
def admin(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    return {**login(ADMIN, "a@example.com")}


def upload(api, admin, opp, data, kind="image/png"):
    return api.post(f"/api/admin/opportunities/{opp.id}/image", content=data, headers={**admin, "Content-Type": kind})


def test_an_admin_can_upload_a_flyer(api, db, admin, storage):
    opp = item(db)
    response = upload(api, admin, opp, picture(1600, 900))
    assert response.status_code == 200
    body = response.json()
    assert body["image_thumb_url"] and body["image_url"] and body["image_credit"] == "Kwara AI"
    db.refresh(opp)
    assert opp.image_origin == "uploaded"
    assert all(p.startswith(f"{opp.id}/") and p.endswith(".webp") for p in storage.saved)  # our own names, not the uploader's


def test_replacing_a_flyer_keeps_one_current_pair_and_deletes_the_old_files(api, db, admin, storage):
    opp = item(db)
    first = upload(api, admin, opp, picture(1600, 900)).json()
    second = upload(api, admin, opp, picture(1000, 800, "JPEG"), "image/jpeg").json()
    assert first["image_url"] != second["image_url"] and sorted(storage.gone) == sorted([first["image_thumb_url"], first["image_url"]])


@pytest.mark.parametrize("kind,data,status", [
    ("image/gif", picture(400, 300, "GIF", "P"), 422),
    ("image/svg+xml", b"<svg xmlns='http://www.w3.org/2000/svg'/>", 422),
    ("application/pdf", b"%PDF-1.4", 422),
    ("text/html", b"<script>alert(1)</script>", 422),
    ("image/png", b"this is not a png", 422),  # the header says png, the bytes say otherwise
    ("image/png", b"", 422),
    ("image/png", picture(100, 60), 422),
])
def test_upload_validation_refuses_everything_but_real_jpg_png_webp(api, db, admin, storage, kind, data, status):
    opp = item(db)
    assert upload(api, admin, opp, data, kind).status_code == status
    db.refresh(opp)
    assert opp.image_url is None and storage.saved == {}


def test_an_upload_over_5_mb_is_refused_without_reading_it_all(api, db, admin, storage):
    opp = item(db)
    response = upload(api, admin, opp, b"\x89PNG" + b"0" * (images.MAX_IMAGE_BYTES + 10))
    assert response.status_code == 413 and "5 MB" in response.json()["detail"] and storage.saved == {}


def test_only_admins_can_upload_replace_or_remove_a_flyer(api, db, storage):
    make_profile(db)
    opp = item(db)
    for call in (
        lambda h: api.post(f"/api/admin/opportunities/{opp.id}/image", content=picture(), headers={**h, "Content-Type": "image/png"}),
        lambda h: api.delete(f"/api/admin/opportunities/{opp.id}/image", headers=h),
        lambda h: api.post(f"/api/admin/opportunities/{opp.id}/image/fetch", headers=h),
    ):
        assert call({}).status_code == 401
        assert call(login()).status_code == 403
    assert storage.saved == {}


def test_an_admin_can_remove_a_flyer_and_the_card_goes_back_to_the_placeholder(api, db, admin, storage):
    opp = item(db)
    upload(api, admin, opp, picture())
    removed = api.delete(f"/api/admin/opportunities/{opp.id}/image", headers=admin).json()
    assert removed["image_url"] is None and removed["image_thumb_url"] is None and removed["image_credit"] is None
    assert len(storage.gone) == 2


def test_an_admin_can_fetch_the_flyer_from_the_official_page(api, db, admin, monkeypatch, storage):
    web(monkeypatch, {PAGE: ("text/html", page_with("https://cdn.example.org/f.png")), "https://cdn.example.org/f.png": ("image/png", picture())})
    opp = item(db)
    assert api.post(f"/api/admin/opportunities/{opp.id}/image/fetch", headers=admin).json()["image_url"]
    web(monkeypatch, {PAGE: ("text/html", b"<html></html>")})
    other = item(db, title="No picture on its page")
    failed = api.post(f"/api/admin/opportunities/{other.id}/image/fetch", headers=admin)
    assert failed.status_code == 422 and "no preview image" in failed.json()["detail"]


def test_a_missing_item_is_a_404(api, admin):
    assert api.post("/api/admin/opportunities/00000000-0000-0000-0000-000000000000/image", content=picture(), headers={**admin, "Content-Type": "image/png"}).status_code == 404


def test_adding_an_item_in_admin_still_works_when_the_flyer_cannot_be_fetched(api, db, admin, monkeypatch):
    monkeypatch.setattr(settings, "require_verification", False)
    made = api.post("/api/admin/opportunities", json={"title": "New fellowship", "type": "fellowship", "status": "open", "source_url": "https://www.example.org/new", "description": "d", "deadline_note": "No deadline announced"}, headers=admin)
    assert made.status_code == 201 and made.json()["image_url"] is None  # the picture is only a bonus


# ------------------------------------------------------------------ a bug found by trying the real internet (19 Dec 2026)


def test_a_response_rebuilt_from_decoded_bytes_does_not_try_to_decompress_them_again():
    """Real pages arrive with "content-encoding: gzip". We decode while reading, so the rebuilt response must not still say gzip,
    or reading its text fails with "incorrect header check" (this broke every compressed page, for flyers and for "Add from a link")."""
    response = extract.decoded(200, {"content-type": "text/html", "content-encoding": "gzip", "content-length": "123", "x-other": "kept"}, b"<html>plain text</html>")
    assert response.content == b"<html>plain text</html>" and response.text == "<html>plain text</html>"
    assert "content-encoding" not in response.headers and response.headers["content-length"] == "23"  # the library adds the true length
    assert response.headers["content-type"] == "text/html" and response.headers["x-other"] == "kept"


def test_the_two_real_fetchers_use_that_helper(monkeypatch):
    import gzip

    class Stream:
        is_redirect = False
        status_code = 200
        headers = {"content-type": "text/html", "content-encoding": "gzip"}

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def iter_bytes(self):
            yield b"<html>already decoded by the library</html>"

    class Client:
        def __init__(self, **_):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def stream(self, *_):
            return Stream()

    monkeypatch.setattr(images.httpx, "Client", Client)
    monkeypatch.setattr(extract.httpx, "Client", Client)
    assert REAL_HTTP_GET("https://example.org/", images.MAX_PAGE_BYTES).text.startswith("<html>already")
    assert extract.http_get("https://example.org/").text.startswith("<html>already")
    assert gzip  # (imported only to show the case this is about)
