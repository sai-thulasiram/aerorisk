"""Per-page share images (Open Graph, 1200x630) for seat maps and guides -> static/og/<slug>.jpg.

Run after adding or changing a seat map or guide:  python tools/make_og.py
Needs Pillow and the Inter font (any OTF/TTF path in FONT_DIRS). Pages without an image fall back to the
site-wide og.jpg, so a missing image never breaks a build.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from aerorisk.layout import build_cabin, list_configs  # noqa: E402
from aerorisk.seatguide import recommendations  # noqa: E402
from aerorisk.site import Page, load_guides, slug_for, summarize  # noqa: E402

OUT = ROOT / "static" / "og"
FONT_DIRS = [Path("/usr/share/fonts/opentype/inter"), Path("/Library/Fonts"), Path.home() / ".fonts"]
NAVY, YELLOW, WHITE, MUTED = (11, 37, 69), (255, 200, 40), (255, 255, 255), (200, 214, 235)


def font(weight: str, size: int) -> ImageFont.FreeTypeFont:
    for d in FONT_DIRS:
        p = d / f"Inter-{weight}.otf"
        if p.exists():
            return ImageFont.truetype(str(p), size)
    raise SystemExit("Inter font not found; install it or add its folder to FONT_DIRS")


def wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines, cur = [], ""
    for w in text.split():
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=f) <= width:
            cur = t
        else:
            lines.append(cur); cur = w
    return lines + [cur] if cur else lines


def background() -> Image.Image:
    band = Image.open(ROOT / "static" / "band.jpg").convert("RGB")
    w, h = band.size
    crop = band.crop((w - h * 1200 // 630, 0, w, h)).resize((1200, 630))
    crop = ImageEnhance.Brightness(crop.filter(ImageFilter.GaussianBlur(2))).enhance(0.55)
    shade = Image.new("RGB", (1200, 630), NAVY)
    return Image.blend(crop, shade, 0.35)


def card(kicker: str, title: str, lines: list[str], out: Path) -> None:
    im = background()
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((64, 60, 90, 86), 6, fill=YELLOW)
    d.text((104, 56), "MYLUCKYSEAT.IN", font=font("Bold", 30), fill=WHITE)
    d.text((64, 128), kicker.upper(), font=font("SemiBold", 28), fill=YELLOW)
    y = 176
    tf = font("ExtraBold", 64)
    for ln in wrap(d, title, tf, 1072)[:3]:
        d.text((64, y), ln, font=tf, fill=WHITE); y += 76
    y += 18
    bf = font("Medium", 32)
    wrapped = [part for ln in lines for part in wrap(d, ln, bf, 1060)]
    for part in wrapped[:4]:
        d.text((64, y), part, font=bf, fill=MUTED); y += 46
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "JPEG", quality=84, optimize=True)


def main() -> None:
    n = 0
    for cfg in list_configs():
        cab = build_cabin(cfg)
        f = summarize(cab)
        recs = recommendations(cab)
        title = f'{cfg["operator"]["name"]} {cfg["aircraft"]["name"]} · {cfg["total_seats"]} seats'
        lines = []
        if "legroom" in recs:
            lines.append("Extra legroom: " + recs["legroom"]["why"].split(":")[0].split(" are exit")[0].lower())
        if f["no_window"]:
            lines.append("No window: " + ", ".join(f["no_window"]))
        if "smooth" in recs:
            lines.append("Smoothest ride: " + recs["smooth"]["why"].split(",")[0].lower())
        lines.append("Best seats, exit rows and legroom")
        card("Seat map", title, lines, OUT / f"{slug_for(cfg)}.jpg"); n += 1
    for g in load_guides():
        card("Guide", g["title"].split(" (")[0].split(": ")[0], [g["description"]], OUT / f"guide-{g['slug']}.jpg"); n += 1
    print(f"wrote {n} images to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
