"""Build the INVELTA launcher icons from the Möbius-ring artwork.

Source artwork: scripts/icon-source.png (the "未来感莫比乌斯光环" tile, 1254x1254).
The tile already has its own rounded corners and a dark background, so the
script derives four things from it:

  1. legacy mipmap PNGs (ic_launcher.png / ic_launcher_round.png) — the whole
     tile, with the white corners outside the rounded rect made transparent;
  2. an adaptive foreground PNG (res/drawable-nodpi/ic_launcher_foreground.png)
     — only the ring, alpha extracted from luminance, scaled into the 66/108dp
     safe zone so no launcher mask crops it;
  3. a monochrome PNG for Android 13 themed icons (same alpha, white ink);
  4. assets/ui/brand-icon.png — the same tile for the in-app boot screen / About.

The adaptive background stays a vector (res/drawable/ic_launcher_background.xml)
so it stays crisp at any launcher size.

Run with the 32-bit Python that has Pillow:
    python scripts/make_icons.py
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts" / "icon-source.png"
RES = ROOT / "app" / "src" / "main" / "res"
UI = ROOT / "app" / "src" / "main" / "assets" / "ui"

# Tile geometry measured from the source artwork (rounded rect + corner radius).
TILE = (12, 9, 1244, 1235)
TILE_RADIUS = 279
# The small yellow tick in the upper-left corner is decoration that a circular
# launcher mask would crop, so it is left out of the adaptive foreground.
TICK_BOX = (120, 180, 170, 330)
# Ring bounding box (bright core, tick excluded) measured from the artwork.
RING_BOX = (172, 396, 1167, 796)

MIPMAPS = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
ADAPTIVE_PX = 432          # 108dp @ 4x
SAFE_RATIO = 0.58          # ring width as a share of the adaptive canvas (< 66/108)


def luminance(px) -> float:
    r, g, b = px[:3]
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0


def smoothstep(x: float, lo: float, hi: float) -> float:
    if hi <= lo:
        return 1.0 if x >= hi else 0.0
    t = max(0.0, min(1.0, (x - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def tile_mask(size, inset: int = 0, feather: float = 0.0) -> Image.Image:
    """Rounded-rect alpha for the artwork tile."""
    w, h = size
    sx, sy = w / 1254.0, h / 1254.0
    l, t, r, b = TILE
    mask = Image.new("L", size, 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(
        ((l + inset) * sx, (t + inset) * sy, (r - inset) * sx, (b - inset) * sy),
        radius=max(1, int((TILE_RADIUS - inset) * sx)),
        fill=255,
    )
    if feather > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(feather))
    return mask


def circle_mask(size, feather: float = 0.0) -> Image.Image:
    w, h = size
    r = min(w, h) / 2.0 - 2
    mask = Image.new("L", size, 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((w / 2 - r, h / 2 - r, w / 2 + r, h / 2 + r), fill=255)
    if feather > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(feather))
    return mask


def flattened_tile(src: Image.Image, inset: int = 10) -> Image.Image:
    """Tile with the white corners (and the light anti-aliased rim) painted dark.

    Resampling a tile that still has white corners bleeds a light fringe into the
    edge pixels, so the outside is flattened to the tile's own near-black first.
    """
    w, h = src.size
    mask = tile_mask((w, h), inset=inset)
    dark = Image.new("RGB", (w, h), (14, 14, 16))
    return Image.composite(src, dark, mask)


def legacy_icons(src: Image.Image) -> None:
    flat = flattened_tile(src)
    for name, px in MIPMAPS.items():
        out_dir = RES / f"mipmap-{name}"
        out_dir.mkdir(parents=True, exist_ok=True)
        feather = max(0.6, px / 160.0)

        tile = flat.resize((px, px), Image.LANCZOS).convert("RGBA")
        tile.putalpha(tile_mask((px, px), inset=10, feather=feather))
        tile.save(out_dir / "ic_launcher.png", optimize=True)

        rnd = flat.resize((px, px), Image.LANCZOS).convert("RGBA")
        rnd.putalpha(circle_mask((px, px), feather=feather))
        rnd.save(out_dir / "ic_launcher_round.png", optimize=True)


def ring_layer(src: Image.Image, canvas: int) -> Image.Image:
    """Extract the ring with a luminance ramp and centre it in a square canvas."""
    w, h = src.size
    px = src.load()
    x0, y0, x1, y1 = RING_BOX
    pad = 70
    bx0, by0, bx1, by1 = max(0, x0 - pad), max(0, y0 - pad), min(w - 1, x1 + pad), min(h - 1, y1 + pad)

    ring = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out = ring.load()
    for y in range(by0, by1 + 1):
        for x in range(bx0, bx1 + 1):
            if TICK_BOX[0] <= x <= TICK_BOX[2] and TICK_BOX[1] <= y <= TICK_BOX[3]:
                continue
            p = px[x, y]
            lum = luminance(p)
            alpha = smoothstep(lum, 0.26, 0.44)
            if alpha <= 0.004:
                continue
            # Feather the outer edge of the padded box so no background band leaks in.
            edge = min(x - bx0, bx1 - x, y - by0, by1 - y)
            alpha *= smoothstep(edge, 0, 34)
            out[x, y] = (p[0], p[1], p[2], int(round(alpha * 255)))

    # Morphological opening drops the hairline survey crosses / grid ticks that
    # survive the luminance ramp; the ring itself is far thicker than 7px.
    alpha = ring.getchannel("A").filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))
    ring.putalpha(alpha)

    ring = ring.crop((bx0, by0, bx1 + 1, by1 + 1))
    ring_w, ring_h = ring.size
    scale = (SAFE_RATIO * canvas) / float(ring_w)
    target_w = max(1, int(round(ring_w * scale)))
    target_h = max(1, int(round(ring_h * scale)))
    ring = ring.resize((target_w, target_h), Image.LANCZOS)

    canvas_img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    # Optical centre: the ring's bright core, not the padded crop.
    core_cx = (x0 + x1) / 2.0 - bx0
    core_cy = (y0 + y1) / 2.0 - by0
    ox = int(round(canvas / 2.0 - core_cx * scale))
    oy = int(round(canvas / 2.0 - core_cy * scale))
    canvas_img.alpha_composite(ring, (ox, oy))
    return canvas_img


def adaptive_layers(src: Image.Image) -> None:
    out_dir = RES / "drawable-nodpi"
    out_dir.mkdir(parents=True, exist_ok=True)
    fg = ring_layer(src, ADAPTIVE_PX)
    fg.save(out_dir / "ic_launcher_foreground.png", optimize=True)

    mono = Image.new("RGBA", fg.size, (255, 255, 255, 0))
    mono.putalpha(fg.getchannel("A"))
    mono.save(out_dir / "ic_launcher_monochrome.png", optimize=True)


def brand_icon(src: Image.Image) -> None:
    px = 256
    tile = flattened_tile(src).resize((px, px), Image.LANCZOS).convert("RGBA")
    tile.putalpha(tile_mask((px, px), inset=10, feather=1.4))
    UI.mkdir(parents=True, exist_ok=True)
    tile.save(UI / "brand-icon.png", optimize=True)


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"missing source artwork: {SRC}")
    src = Image.open(SRC).convert("RGB")
    legacy_icons(src)
    adaptive_layers(src)
    brand_icon(src)
    print("icons written:", sorted(p.name for p in (RES / "drawable-nodpi").glob("*.png")))


if __name__ == "__main__":
    main()
