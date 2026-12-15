"""Render the app icon PNGs (same design as public/icon.svg)."""
from PIL import Image, ImageDraw

def icon(size, maskable=False):
    s = 4  # supersample
    W = size * s
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = W / 512
    if maskable:
        d.rectangle([0, 0, W, W], fill='#0f1115')
        k *= 0.8
        off = W * 0.1
    else:
        d.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(112 * k), fill='#0f1115')
        off = 0
    P = lambda x, y: (off + x * k, off + y * k)
    for x in (146, 256, 366):
        d.line([P(x, 80), P(x, 432)], fill='#2f3440', width=max(1, int(10 * k)))
    d.line([P(146, 336), P(256, 160), P(366, 336), P(146, 336)], fill='#8a5530', width=int(14 * k), joint='curve')
    for (x, y, c) in ((256, 160, '#ffb547'), (146, 336, '#ffb547'), (366, 336, '#ff8a3d')):
        r = 50 * k
        cx, cy = P(x, y)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=c)
    return img.resize((size, size), Image.LANCZOS)

icon(192).save('public/icon-192.png')
icon(512).save('public/icon-512.png')
icon(512, True).save('public/icon-maskable-512.png')
icon(180, True).convert('RGB').save('public/apple-touch-icon.png')
print('icons written')
