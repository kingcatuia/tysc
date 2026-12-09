#!/usr/bin/env python3
"""Generates the legacy launcher icons (Android 7.x) of the app. Android 8+ uses the vector in res/drawable/ic_launcher_foreground.xml.
Run:  python3 android/tools/gen_icons.py   (needs Pillow)"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'src', 'main', 'res')
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
BASE = 432  # draw large, then downscale (smooth edges)

def draw():
    im = Image.new('RGBA', (BASE, BASE), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    s = BASE / 108.0
    d.rectangle([0, 0, BASE, BASE], fill=(0x2A, 0x21, 0x60, 255))
    def r(x0, y0, x1, y1, rad=0):
        return [x0 * s, y0 * s, x1 * s, y1 * s]
    d.rounded_rectangle(r(28, 32, 80, 66), radius=6 * s, fill=(0xF4, 0xF6, 0xFF, 255))
    d.polygon([(42 * s, 62 * s), (42 * s, 76 * s), (52 * s, 66 * s), (42 * s, 66 * s)], fill=(0xF4, 0xF6, 0xFF, 255))
    for cx, col in ((40, (0x91, 0x46, 0xFF, 255)), (54, (0x2E, 0xC2, 0x7E, 255)), (68, (0xFF, 0xC4, 0x00, 255))):
        d.ellipse([(cx - 4.5) * s, (49 - 4.5) * s, (cx + 4.5) * s, (49 + 4.5) * s], fill=col)
    return im

def rounded(im, radius_frac):
    mask = Image.new('L', im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, im.size[0], im.size[1]], radius=int(im.size[0] * radius_frac), fill=255)
    out = Image.new('RGBA', im.size, (0, 0, 0, 0))
    out.paste(im, (0, 0), mask)
    return out

full = draw()
for name, px in SIZES.items():
    folder = os.path.join(ROOT, 'mipmap-' + name)
    os.makedirs(folder, exist_ok=True)
    rounded(full, 0.18).resize((px, px), Image.LANCZOS).save(os.path.join(folder, 'ic_launcher.png'), optimize=True)
    rounded(full, 0.5).resize((px, px), Image.LANCZOS).save(os.path.join(folder, 'ic_launcher_round.png'), optimize=True)
print('ok')
