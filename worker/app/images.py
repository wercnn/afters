"""Pure image functions for process_photo (ADR-0016). Bytes in, values out: no storage or database here.

The original upload is never modified; everything below works on a decoded copy.
"""
import io
from dataclasses import dataclass
from datetime import datetime

import numpy as np
import pillow_heif
from PIL import Image, ImageOps, UnidentifiedImageError

pillow_heif.register_heif_opener()  # lets Pillow open HEIC/HEIF (iPhone photos)

THUMB_MAX_SIDE = 1000
THUMB_QUALITY = 80
GRID_MAX_SIDE = 400  # the event grid shows ~120 px squares; the 1000 px thumbnail stays for the viewer
BLUR_MAX_SIDE = 1000  # blur is measured at a fixed scale so big and small photos compare fairly
NEAR_DUPLICATE_MAX_DISTANCE = 6  # pHash Hamming distance (of 64 bits) at or below which photos are near-duplicates

_EXIF_IFD = 0x8769
_DATETIME_ORIGINAL = 0x9003
_DATETIME_DIGITIZED = 0x9004
_OFFSET_TIME_ORIGINAL = 0x9011
_OFFSET_TIME_DIGITIZED = 0x9012


class ImageError(ValueError):
    """The bytes are not an image we can read."""


@dataclass(frozen=True)
class Processed:
    width: int  # after EXIF rotation, i.e. as people see it
    height: int
    thumb_webp: bytes
    grid_webp: bytes
    taken_at_local: datetime | None  # camera wall-clock time, no zone
    taken_at_offset: int | None  # minutes east of UTC, if the camera recorded it
    phash: str  # 16 hex chars
    blur_score: float  # variance of the Laplacian; higher = sharper


def decode(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Image.DecompressionBombError as e:  # not an OSError; retrying would never help
        raise ImageError(f"image too large to process: {e}") from e
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as e:  # pillow-heif: ValueError on corrupt HEIC
        raise ImageError(f"not a readable image: {e}") from e
    return img


def upright_rgb(img: Image.Image) -> Image.Image:
    """Apply the EXIF orientation and convert to RGB (drops alpha onto white)."""
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.getchannel("A"))
        return bg
    return img.convert("RGB")


def resized_webp(img: Image.Image, max_side: int) -> bytes:
    small = img.copy()
    small.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    small.save(out, format="WEBP", quality=THUMB_QUALITY, method=4)
    return out.getvalue()


def thumbnail_webp(img: Image.Image) -> bytes:
    return resized_webp(img, THUMB_MAX_SIDE)


def grid_webp(img: Image.Image) -> bytes:
    return resized_webp(img, GRID_MAX_SIDE)


def _parse_offset(value: object) -> int | None:
    """EXIF OffsetTime like '+01:00' or '-05:30' -> minutes east of UTC."""
    if not isinstance(value, str) or len(value) != 6 or value[0] not in "+-" or value[3] != ":":
        return None
    try:
        hours, minutes = int(value[1:3]), int(value[4:6])
    except ValueError:
        return None
    if hours > 14 or minutes > 59:
        return None
    total = hours * 60 + minutes
    return total if value[0] == "+" else -total


def taken_at(img: Image.Image) -> tuple[datetime | None, int | None]:
    """DateTimeOriginal (or Digitized) and its offset. Plain DateTime (0x0132) is edit time, so it's ignored."""
    try:
        ifd = img.getexif().get_ifd(_EXIF_IFD)
    except Exception:  # noqa: BLE001 - malformed EXIF must not fail the photo
        return None, None
    for dt_tag, off_tag in ((_DATETIME_ORIGINAL, _OFFSET_TIME_ORIGINAL), (_DATETIME_DIGITIZED, _OFFSET_TIME_DIGITIZED)):
        raw = ifd.get(dt_tag)
        if isinstance(raw, bytes):
            raw = raw.decode("ascii", "ignore")
        if not isinstance(raw, str):
            continue
        try:
            when = datetime.strptime(raw.strip("\x00 ").strip(), "%Y:%m:%d %H:%M:%S")
        except ValueError:
            continue
        return when, _parse_offset(ifd.get(off_tag))
    return None, None


def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n)[:, None]
    i = np.arange(n)[None, :]
    m = np.cos(np.pi * (2 * i + 1) * k / (2 * n)) * np.sqrt(2 / n)
    m[0, :] /= np.sqrt(2)
    return m


_DCT32 = _dct_matrix(32)


def phash(img: Image.Image) -> str:
    """64-bit perceptual hash: 2-D DCT of a 32x32 grey image, low 8x8 frequencies compared with their median."""
    grey = np.asarray(img.convert("L").resize((32, 32), Image.Resampling.LANCZOS), dtype=np.float64)
    low = (_DCT32 @ grey @ _DCT32.T)[:8, :8]
    bits = (low > np.median(low)).flatten()
    return f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def hamming(a: str, b: str) -> int:
    return (int(a, 16) ^ int(b, 16)).bit_count()


def is_low_detail(h: str) -> bool:
    """A median-split pHash has ~32 bits set. Flat images (pocket shots, black frames) collapse to ~0 bits, so
    their hashes all look alike and must not be used for near-duplicate matching."""
    return not 16 <= int(h, 16).bit_count() <= 48


def blur_score(img: Image.Image) -> float:
    """Variance of the 4-neighbour Laplacian on a grey copy scaled to BLUR_MAX_SIDE. Low values = blurry."""
    grey = img.convert("L")
    grey.thumbnail((BLUR_MAX_SIDE, BLUR_MAX_SIDE), Image.Resampling.LANCZOS)
    a = np.asarray(grey, dtype=np.float64)
    if a.shape[0] < 3 or a.shape[1] < 3:
        return 0.0
    lap = a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:] - 4 * a[1:-1, 1:-1]
    return float(lap.var())


def process(data: bytes) -> Processed:
    raw = decode(data)
    when, offset = taken_at(raw)  # read EXIF before transposing (exif_transpose rewrites it)
    img = upright_rgb(raw)
    return Processed(
        width=img.width,
        height=img.height,
        thumb_webp=thumbnail_webp(img),
        grid_webp=grid_webp(img),
        taken_at_local=when,
        taken_at_offset=offset,
        phash=phash(img),
        blur_score=blur_score(img),
    )
