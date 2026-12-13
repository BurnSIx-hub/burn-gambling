"""layers.py <layers_dir> <out_dir> — слои анимированных рубашек: база, свечение, маска золота, искры, блики воды (360x640 webp)"""
import sys, os, json, random, math
import numpy as np
from PIL import Image, ImageFilter, ImageChops, ImageDraw
L, O = sys.argv[1], sys.argv[2]; os.makedirs(O, exist_ok=True)
SZ = (480, 672); HOR = 616 / 1008            # линия горизонта «Прилива» (доля высоты)
rnd = random.Random(3)

def glow(im, thr=200, r=18, k=0.9):
    g = im.convert('L').point(lambda v: 255 if v > thr else v * (v > thr * 0.6) // 2)
    gl = Image.merge('RGB', [ImageChops.multiply(c, g) for c in im.split()]).filter(ImageFilter.GaussianBlur(r))
    halo = gl.point(lambda v: int(v * k))
    keep = im.convert('L').point(lambda v: 0 if v > thr * 0.8 else 255)     # ореол только вокруг, ядро (луна) не пересвечиваем
    return Image.composite(ImageChops.add(im, halo), im, keep.filter(ImageFilter.GaussianBlur(2)))

def to_rgba_add(rgb, gain=1.0):
    """чёрный фон → прозрачность: цвет / яркость, альфа = яркость (наложение «как свет» без blend-mode)"""
    a = np.asarray(rgb).astype(np.float32) / 255 * gain
    al = np.clip(a.max(axis=2), 0, 1); c = np.where(al[..., None] > 1e-3, a / np.maximum(al[..., None], 1e-3), 0)
    return Image.fromarray(np.dstack([np.clip(c, 0, 1) * 255, al * 255]).astype(np.uint8), 'RGBA')

def sparkle_layer(pts, size):
    """искры: мягкое ядро + тонкие лучи крестом; pts = [(u,v,r_px)] в долях кадра"""
    W, H = size[0] * 2, size[1] * 2
    im = Image.new('RGB', (W, H)); d = ImageDraw.Draw(im)
    for u, v, r in pts:
        x, y = u * W, v * H
        for k in range(6, 0, -1):
            rr = r * k / 2; c = int(255 * (1 - k / 7) ** 1.6)
            d.ellipse((x - rr, y - rr, x + rr, y + rr), fill=(c, int(c * .9), int(c * .7)))
        ln = r * 3.2
        for dx, dy in ((ln, 0), (0, ln)):
            d.line((x - dx, y - dy, x + dx, y + dy), fill=(150, 135, 100), width=max(1, int(r / 3)))
    im = im.filter(ImageFilter.GaussianBlur(1.2)).resize(size, Image.LANCZOS)
    return to_rgba_add(im, 1.4)

IX, IY = (0.06 + 0.0015) / 0.9, (0.06 + 0.0015) / 1.26     # внутренний край внутренней рамки, доли кадра
def clip_inner(im, pad=2):
    """всё, что анимируется, — только внутри рамки (мягкий край 2 px)"""
    im = im.convert('RGBA'); w, h = im.size
    x0, y0 = int(IX * w) + pad, int(IY * h) + pad
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rectangle((x0, y0, w - x0 - 1, h - y0 - 1), fill=255)
    m = m.filter(ImageFilter.GaussianBlur(1))
    im.putalpha(ImageChops.multiply(im.getchannel('A'), m)); return im

def save(im, name, q=86):
    im.save(f'{O}/{name}.webp', quality=max(q, 92), method=6)

fr = Image.open(f'{L}/../out/back-frame.png').convert('RGBA')

# ── Затмение ─────────────────────────────────────────────
base = glow(Image.open(f'{L}/back-eclipse.png').convert('RGB'))
save(base.resize(SZ, Image.LANCZOS), 'eclipse')
cor = Image.open(f'{L}/back-eclipse-corona.png').convert('RGB')
cor = ImageChops.add(cor, cor.filter(ImageFilter.GaussianBlur(26)))      # корона + ореол наружу
save(clip_inner(to_rgba_add(cor.resize(SZ, Image.LANCZOS), 0.9)), 'eclipse-glow')
gold = Image.open(f'{L}/back-eclipse-gold.png').convert('L').resize(SZ, Image.LANCZOS)
m = Image.new('RGBA', SZ, (255, 255, 255, 0)); m.putalpha(gold); save(clip_inner(m, 6), 'eclipse-goldmask', 90)
stars = json.load(open(f'{L}/stars-eclipse.json'))
px = [(u, v, max(1.6, r * SZ[0] * 2 * 0.3)) for u, v, r in stars]
save(clip_inner(sparkle_layer(px[0::2], SZ)), 'eclipse-spark-a'); save(clip_inner(sparkle_layer(px[1::2], SZ)), 'eclipse-spark-b')

# ── Лунный прилив ────────────────────────────────────────
ts = ['3.0']
ims = [np.asarray(Image.open(f'{L}/back-tide-t{t}.png').convert('RGB')).astype(np.float32) for t in ts]
H = ims[0].shape[0]; hy = int(HOR * H) + 2
lum = [i.max(axis=2) for i in ims]
b = ims[0].copy()
# база: под горизонтом блики гасим до уровня «тёмной воды», их несут слои
sea = b[hy:]; l0 = lum[0][hy:, :, None]
b[hy:] = np.where(l0 > 60, sea * (60 / np.maximum(l0, 1)), sea)
bim = Image.fromarray(b.clip(0, 255).astype(np.uint8)).convert('RGBA'); bim.alpha_composite(fr)
save(glow(bim.convert('RGB')).resize(SZ, Image.LANCZOS), 'tide-base')
# звёзды прилива: яркие точки над горизонтом, кроме луны
l = lum[0][:hy - 6]; Hh, Ww = l.shape; pts = []
ys, xs = np.where(l > 150)
moon = np.where(l > 190); my, mx = (np.median(moon[0]), np.median(moon[1])) if len(moon[0]) else (0, 0)
seen = set()
for y, x in zip(ys, xs):
    if math.hypot(y - my, x - mx) < 70: continue
    key = (y // 6, x // 6)
    if key in seen: continue
    seen.add(key); pts.append((x / Ww, y / H, (1.6 + rnd.random() * 1.6) * SZ[0] / 360))
rnd.shuffle(pts); pick = pts[:60]
save(clip_inner(sparkle_layer(pick[0::2], SZ)), 'tide-spark-a'); save(clip_inner(sparkle_layer(pick[1::2], SZ)), 'tide-spark-b')
print('eclipse stars', len(px), 'tide stars', len(pts), '->', len(pick))
for f in sorted(os.listdir(O)): print(f, os.path.getsize(f'{O}/{f}') // 1024, 'KB')

# ── вода прилива: петля из 24 кадров, склейка «перекрёстным» смешиванием двух серий ──
SEQ = f'{L}/../seq'; N = 24
A = [np.asarray(Image.open(f'{SEQ}/sea-{i:03}.png').convert('RGB')).astype(np.float32) for i in range(2 * N)]
h, w = A[0].shape[:2]
x0 = int(IX * w) + 1; y0 = int(HOR * h) - 8; y1 = h - int(IY * h) - 1
fh = y1 - y0; fw = w - 2 * x0
sheet = np.zeros((fh * N, fw, 4), np.float32); frames = []
feather = np.clip(np.arange(fh) / 16.0, 0, 1)[:, None]          # верхние 16 px мягко уходят в небо
for i in range(N):
    a = i / N; f = (1 - a) * A[N + i] + a * A[i]
    sheet[i * fh:(i + 1) * fh, :, :3] = f[y0:y1, x0:w - x0]
    sheet[i * fh:(i + 1) * fh, :, 3] = 255 * feather
K = SZ[0] / w; tw, th = round(fw * K), round(fh * K)
sea = Image.new('RGBA', (tw, th * N))
for i in range(N): sea.paste(Image.fromarray(sheet[i * fh:(i + 1) * fh].clip(0, 255).astype(np.uint8), 'RGBA').resize((tw, th), Image.LANCZOS), (0, i * th))
st = Image.open(f'{O}/tide-base.webp').convert('RGBA'); st.alpha_composite(sea.crop((0, 0, tw, th)), (round(x0 * K), round(y0 * K))); save(st.convert('RGB'), 'tide')
sea.save(f'{O}/tide-sea.webp', quality=90, method=6)
json.dump({"x": x0 / w, "y": y0 / h, "w": fw / w, "h": fh / h, "n": N}, open('tide-sea.json', 'w'))
print('sea', fw, fh, N, os.path.getsize(f'{O}/tide-sea.webp') // 1024, 'KB', open('tide-sea.json').read())
