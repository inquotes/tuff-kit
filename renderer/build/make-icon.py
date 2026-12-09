"""Draws build/icon.png: an original isometric tuff-grey block with an inset mark.

No Minecraft textures or logos are used. Run with `python3 build/make-icon.py` (needs Pillow);
electron-builder turns icon.png into the Windows .ico and installs icons/ as the Linux icon set.
"""

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
SCALE = 4  # supersampling for smooth edges
S = SIZE * SCALE

TOP = (164, 166, 156)
LEFT = (122, 124, 116)
RIGHT = (92, 94, 88)
EDGE = (40, 42, 40)
MARK = (232, 234, 226)


def pt(x: float, y: float) -> tuple[float, float]:
    return (x * S, y * S)


# Cube corners, in fractions of the canvas.
cx, top_y, mid_y, bottom_y, half_w = 0.5, 0.08, 0.31, 0.92, 0.40
centre = (cx, mid_y + (mid_y - top_y))
top = [(cx, top_y), (cx + half_w, mid_y), centre, (cx - half_w, mid_y)]
left = [(cx - half_w, mid_y), centre, (cx, bottom_y), (cx - half_w, bottom_y - (centre[1] - mid_y))]
right = [centre, (cx + half_w, mid_y), (cx + half_w, bottom_y - (centre[1] - mid_y)), (cx, bottom_y)]

img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)
stroke = int(0.022 * S)
for face, colour in ((top, TOP), (left, LEFT), (right, RIGHT)):
    draw.polygon([pt(*p) for p in face], fill=colour)
# Each edge once, centred on the face boundary, with round caps so the corners join cleanly.
edges = {tuple(sorted((f[i], f[(i + 1) % 4]))) for f in (top, left, right) for i in range(4)}
r = stroke / 2
for p0, p1 in edges:
    draw.line([pt(*p0), pt(*p1)], fill=EDGE, width=stroke)
    for x, y in (p0, p1):
        draw.ellipse([x * S - r, y * S - r, x * S + r, y * S + r], fill=EDGE)

# The mark: the top face shrunk about its centre, like a frame around a build.
k = 0.5
mark = [(cx + (x - cx) * k, mid_y + (y - mid_y) * k) for x, y in top]
draw.polygon([pt(*p) for p in mark], outline=MARK, width=int(0.03 * S))

here = Path(__file__).parent
img.resize((SIZE, SIZE), Image.LANCZOS).save(here / 'icon.png')
# The Linux icon set (hicolor sizes); Windows makes its .ico from icon.png.
(here / 'icons').mkdir(exist_ok=True)
for size in (16, 24, 32, 48, 64, 128, 256, 512):
    img.resize((size, size), Image.LANCZOS).save(here / 'icons' / f'{size}x{size}.png')
print(f'wrote {here / "icon.png"} and {here / "icons"}/')
