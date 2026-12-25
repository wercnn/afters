"""Image function tests on generated images, plus any real photos in worker/fixtures/photos/ (skipped if empty)."""
import io
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageFilter

from app import images

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "photos"
REAL_PHOTOS = sorted(p for p in FIXTURES.glob("*") if p.is_file() and not p.name.startswith("."))


def scene(w=800, h=600, seed=1) -> Image.Image:
    """A textured test picture: smooth gradients plus random blocks, so pHash and blur have something to work on."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w]
    base = np.stack([x * 255 / w, y * 255 / h, (x + y) * 127 / (w + h)], axis=-1)
    block = max(4, min(w, h) // 6)
    for _ in range(12):
        x0, y0 = rng.integers(0, w - block), rng.integers(0, h - block)
        base[y0:y0 + block, x0:x0 + block] = rng.integers(0, 255, 3)
    return Image.fromarray(base.clip(0, 255).astype(np.uint8))


def jpeg(img: Image.Image, exif: Image.Exif | None = None, quality=90) -> bytes:
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=quality, **({"exif": exif.tobytes()} if exif is not None else {}))
    return out.getvalue()


def exif_with(orientation=None, original=None, offset=None) -> Image.Exif:
    exif = Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    ifd = exif.get_ifd(0x8769)
    if original:
        ifd[0x9003] = original
    if offset:
        ifd[0x9011] = offset
    return exif


def test_jpeg_without_exif():
    p = images.process(jpeg(scene()))
    assert (p.width, p.height) == (800, 600)
    assert p.taken_at_local is None and p.taken_at_offset is None
    thumb = Image.open(io.BytesIO(p.thumb_webp))
    assert thumb.format == "WEBP" and max(thumb.size) <= images.THUMB_MAX_SIDE
    assert len(p.phash) == 16


def test_large_image_thumbnail_is_1000px():
    p = images.process(jpeg(scene(2400, 1600)))
    assert Image.open(io.BytesIO(p.thumb_webp)).size == (1000, 667)


def test_exif_time_and_offset():
    p = images.process(jpeg(scene(), exif_with(original="2026:11:26 21:15:03", offset="+01:00")))
    assert p.taken_at_local == datetime(2026, 11, 26, 21, 15, 3)
    assert p.taken_at_offset == 60


def test_exif_time_without_offset_and_negative_offset():
    p = images.process(jpeg(scene(), exif_with(original="2026:11:26 21:15:03")))
    assert p.taken_at_local == datetime(2026, 11, 26, 21, 15, 3) and p.taken_at_offset is None
    p = images.process(jpeg(scene(), exif_with(original="2026:11:26 21:15:03", offset="-05:30")))
    assert p.taken_at_offset == -330


def test_garbage_exif_time_is_ignored():
    p = images.process(jpeg(scene(), exif_with(original="0000:00:00 00:00:00", offset="banana")))
    assert p.taken_at_local is None and p.taken_at_offset is None


def test_exif_rotation_is_applied():
    img = scene(200, 100)
    img.paste((255, 0, 0), (0, 0, 20, 20))  # red marker top-left as stored
    p = images.process(jpeg(img, exif_with(orientation=6)))  # 6 = rotate 90° clockwise to display
    assert (p.width, p.height) == (100, 200)
    thumb = Image.open(io.BytesIO(p.thumb_webp)).convert("RGB")
    r, g, b = thumb.getpixel((thumb.width - 5, 5))  # marker ends up top-right once upright
    assert r > 180 and g < 90 and b < 90


def test_near_duplicates_have_close_phash_and_different_scenes_do_not():
    a = scene(seed=1)
    a_again = a.point(lambda v: min(255, int(v * 1.05)))  # slightly brighter, re-encoded at lower quality
    other = scene(seed=2)
    ha = images.process(jpeg(a)).phash
    hb = images.process(jpeg(a_again, quality=60)).phash
    hc = images.process(jpeg(other)).phash
    assert images.hamming(ha, hb) <= images.NEAR_DUPLICATE_MAX_DISTANCE
    assert images.hamming(ha, hc) > images.NEAR_DUPLICATE_MAX_DISTANCE


def test_blur_score_ranks_sharp_above_blurred():
    sharp = scene()
    blurred = sharp.filter(ImageFilter.GaussianBlur(4))
    assert images.process(jpeg(sharp)).blur_score > 3 * images.process(jpeg(blurred)).blur_score


def test_heic_is_decoded():
    out = io.BytesIO()
    scene(640, 480).save(out, format="HEIF", quality=80)
    p = images.process(out.getvalue())
    assert (p.width, p.height) == (640, 480)
    assert Image.open(io.BytesIO(p.thumb_webp)).format == "WEBP"


def test_png_with_alpha():
    img = scene(300, 200).convert("RGBA")
    out = io.BytesIO()
    img.save(out, format="PNG")
    assert images.process(out.getvalue()).width == 300


def test_not_an_image_raises_image_error():
    with pytest.raises(images.ImageError):
        images.process(b"definitely not a photo")


@pytest.mark.skipif(not REAL_PHOTOS, reason="no real photos in worker/fixtures/photos/")
@pytest.mark.parametrize("path", REAL_PHOTOS, ids=lambda p: p.name)
def test_real_photo(path: Path):
    p = images.process(path.read_bytes())
    assert p.width > 0 and p.height > 0 and len(p.phash) == 16
    assert max(Image.open(io.BytesIO(p.thumb_webp)).size) <= images.THUMB_MAX_SIDE
