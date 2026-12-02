"""Dish photos stored in Postgres. Every image is decoded and re-encoded with Pillow (strips metadata and
anything that isn't pixels), resized to max 1200px, saved as JPEG, and served with long cache headers."""
import io

import httpx
from PIL import Image, ImageOps
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import ApiError
from app.models import MenuImage, MenuItem

MAX_SIDE = 1200
MAX_UPLOAD = 8 * 1024 * 1024
UA = "RestoNexMenuImporter/1.0 (https://www.mediawiki.org/wiki/API:Etiquette) python-httpx"

# Real photographs from Wikimedia Commons (free licences; attribution stored with each image).
COMMONS_FOOD = {
    "Kacchi Biryani": "File:Basmati Kacchi Biryani (2).jpg",
    "Beef Tehari": "File:Tehri With Kachumbar Salad.JPG",
    "Prawn Malai Curry": "File:Prawn Malai Curry.jpg",
    "Mixed Vegetable": "File:Mixed Vegetable Curry.JPG",
    "Plain Rice": "File:Steamed rice in bowl 01.jpg",
    "Chicken Tikka": "File:Chicken tikka in Araku Valley, Andhra Pradesh 01.jpg",
    "Beef Seekh Kebab": "File:Seekh Kebab.JPG",
    "Chicken Burger": "File:Fried chicken burger .jpg",
    "Butter Naan": "File:Butter Naan 2.jpg",
    "Borhani": "File:Food-Burhani-Ghol.jpg",
    "Lemon Mint": "File:Lemon With Mint Smoothie, Petra Restaurant, 2026 (01).jpg",
    "Cold Coffee": "File:A glass of Ipoh iced white coffee.jpg",
    "Mango Lassi": "File:Lassi de mango.JPG",
    "Mineral Water": "File:Water bottle in room.jpg",
    "Firni": "File:Firni Or Phirni Bangladeshi Sweet (1).jpg",
    "Chocolate Brownie": "File:Brownie IMG 001.jpg",
}


def normalise(raw: bytes) -> tuple[bytes, int, int]:
    if len(raw) > MAX_UPLOAD:
        raise ApiError(400, "VALIDATION_FAILED", "Photo is larger than 8 MB")
    try:
        im = Image.open(io.BytesIO(raw))
        im.verify()
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    except Exception:
        raise ApiError(400, "VALIDATION_FAILED", "That file is not a readable image (use JPG, PNG or WebP)")
    im.thumbnail((MAX_SIDE, MAX_SIDE))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=84, optimize=True, progressive=True)
    return out.getvalue(), im.width, im.height


def store(db: Session, tenant_id, raw: bytes, *, source_url=None, credit=None, uploaded_by=None) -> MenuImage:
    data, w, h = normalise(raw)
    img = MenuImage(tenant_id=tenant_id, data=data, width=w, height=h, bytes_size=len(data), content_type="image/jpeg",
                    source_url=source_url, credit=credit, uploaded_by=uploaded_by)
    db.add(img)
    db.flush()
    return img


def url_for(img_id) -> str:
    return f"/api/public/images/{img_id}"


def attach(db: Session, item: MenuItem, img: MenuImage) -> None:
    item.image_id = img.id
    item.image_url = url_for(img.id)


def _strip_html(s: str) -> str:
    import re
    return re.sub(r"<[^>]+>", "", s or "").strip()


def fetch_commons(title: str) -> tuple[bytes, str, str]:
    """Returns (bytes, source page url, credit) for a Commons file title."""
    with httpx.Client(headers={"User-Agent": UA}, timeout=40, follow_redirects=True) as c:
        r = c.get("https://commons.wikimedia.org/w/api.php", params={
            "action": "query", "format": "json", "titles": title, "prop": "imageinfo",
            "iiprop": "url|extmetadata", "iiurlwidth": 1000})
        page = next(iter(r.json()["query"]["pages"].values()))
        info = page["imageinfo"][0]
        meta = info.get("extmetadata", {})
        artist = _strip_html(meta.get("Artist", {}).get("value", "")) or "Unknown author"
        lic = meta.get("LicenseShortName", {}).get("value", "")
        img = c.get(info.get("thumburl") or info["url"])
        img.raise_for_status()
        return img.content, info["descriptionurl"], f"Photo: {artist[:120]} · {lic} · Wikimedia Commons"


def import_commons_photos(db: Session, tenant_id, only_missing: bool = True) -> int:
    n = 0
    for item in db.scalars(select(MenuItem).where(MenuItem.tenant_id == tenant_id)).all():
        title = COMMONS_FOOD.get(item.name_en)
        if not title or (only_missing and item.image_id):
            continue
        try:
            raw, src, credit = fetch_commons(title)
        except Exception as exc:  # noqa: BLE001 — network problems shouldn't break seeding
            print(f"  photo for {item.name_en} skipped: {exc}")
            continue
        attach(db, item, store(db, tenant_id, raw, source_url=src, credit=credit))
        n += 1
    return n

