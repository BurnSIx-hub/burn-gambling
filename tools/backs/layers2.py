"""layers2.py <r2_dir> <frame.png> <out_dir> — слои «Астролябии», «Корней», «Красной волны», «Витража» (360x640 webp)"""
import sys, os
from PIL import Image, ImageFilter, ImageChops, ImageDraw
R, FR, O = sys.argv[1], sys.argv[2], sys.argv[3]; os.makedirs(O, exist_ok=True)
SZ = (480, 672)
IX, IY = (0.06 + 0.0015) / 0.9, (0.06 + 0.0015) / 1.26
fr = Image.open(FR).convert('RGBA')

def clip_inner(im, pad=2, wide=1.0):
    im = im.convert('RGBA'); w, h = im.size; cw = w / wide          # cw — ширина карты внутри широкого слоя
    x0, y0 = int((w - cw) / 2 + IX * cw) + pad, int(IY * h) + pad
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rectangle((x0, y0, w - x0 - 1, h - y0 - 1), fill=255)
    if wide > 1: m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rectangle((0, y0, w, h - y0 - 1), fill=255)
    im.putalpha(ImageChops.multiply(im.getchannel('A'), m.filter(ImageFilter.GaussianBlur(1)))); return im

def save(im, name, q=92): im.save(f'{O}/{name}.webp', quality=max(q, 92), method=6)
def base(t, frame=True):
    im = Image.open(f'{R}/{t}-base.png').convert('RGBA')
    if frame: im.alpha_composite(fr)
    return im.convert('RGB').resize(SZ, Image.LANCZOS)
def layer(t, p, wide=1.0):
    im = Image.open(f'{R}/{t}-{p}.png').convert('RGBA')
    return im.resize((int(SZ[0] * wide), SZ[1]), Image.LANCZOS)
def mask(t, p, grow=0):
    a = Image.open(f'{R}/{t}-{p}.png').convert('RGBA').getchannel('A').resize(SZ, Image.LANCZOS)
    if grow:   # ореол вокруг тонких линий: расширить и смягчить
        g = a.filter(ImageFilter.MaxFilter(grow)).filter(ImageFilter.GaussianBlur(grow * 0.6)).point(lambda v: int(v * 0.75))
        a = ImageChops.lighter(a, g)
    m = Image.new('RGBA', SZ, (255, 255, 255, 0)); m.putalpha(a); return clip_inner(m, 4)

save(base('astro'), 'astro-base')
for r in ('ring1', 'ring2', 'ring3'): save(clip_inner(layer('astro', r)), f'astro-{r}', 90)
save(base('roots'), 'roots'); save(mask('roots', 'roots', 9), 'roots-mask', 90)
save(base('wave'), 'wave-base')
for b in ('band1', 'band2', 'band3', 'band4'): save(layer('wave', b, 1.25), f'wave-{b}', 88)
fo = fr.resize(SZ, Image.LANCZOS)
save(base('rose'), 'rose'); save(mask('rose', 'glass'), 'rose-glassmask', 90)
# неподвижные виды: всё вместе одной картинкой
def still(t, parts, inner):
    im = base(t, False).convert('RGBA'); moving = Image.new('RGBA', SZ)
    for p, wide in parts:
        x = layer(t, p, wide); d = (x.width - SZ[0]) // 2; moving.alpha_composite(x.crop((d, 0, d + SZ[0], SZ[1])))
    im.alpha_composite(clip_inner(moving) if inner else moving); im.alpha_composite(fo); save(im.convert('RGB'), t)
still('astro', [(f'ring{i}', 1) for i in (1, 2, 3)], True); still('wave', [(f'band{i}', 1.25) for i in (1, 2, 3, 4)], True)
for f in sorted(os.listdir(O)): print(f, os.path.getsize(f'{O}/{f}') // 1024, 'KB')
