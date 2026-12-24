"""raw/*.png → webp: живописная обработка (Кувахара), потемневшие края бумаги, общий тон, размер ×2 к экранному."""
import sys, os, numpy as np; from PIL import Image; from scipy import ndimage as nd
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
W = {"tile-yes":300,"tile-near":300,"tile-no":300,"bead-yes":44,"bead-near":44,"bead-no":44,"plaque":480,"rim":1000,"frame":760,"bezel":240,"medal":176,"paper":700,"strip":1000,"envelope":440,"seal":150,"scroll":1100,"leather":520,"button":360,"quill":300,"lens":280}
def kuwahara(a, r):
    if r < 1: return a
    n = r + 1; m = nd.uniform_filter(a, (n, n, 0)); l = a[..., :3].mean(-1); ml = nd.uniform_filter(l, n); v = nd.uniform_filter(l * l, n) - ml * ml
    best = None; o = r // 2 + r % 2
    for dy in (-o, o):
        for dx in (-o, o):
            vv = np.roll(v, (dy, dx), (0, 1)); mm = np.roll(m, (dy, dx), (0, 1))
            if best is None: best, res = vv, mm
            else: k = vv < best; res = np.where(k[..., None], mm, res); best = np.minimum(best, vv)
    return res
tot = 0
for n, w in W.items():
    im = Image.open(f"raw/{n}.png").convert("RGBA"); a = np.asarray(im, float) / 255; al = a[..., 3:]
    c = np.concatenate([a[..., :3] * al, al], -1); c = kuwahara(np.pad(c, ((8, 8), (8, 8), (0, 0))), 3 if n not in ("tile-yes","tile-near","tile-no") else 2)[8:-8, 8:-8]
    al2 = np.clip(c[..., 3:], 1e-4, 1); rgb = c[..., :3] / al2; A = a[..., 3]
    if n in ("paper", "strip", "envelope", "scroll"):
        d = nd.distance_transform_edt(np.pad(A > .5, 1))[1:-1, 1:-1]; e = np.exp(-d / (26 if n == "paper" else 12))[..., None]; rgb = rgb * (1 - e * np.array([.45, .58, .72]))
        rgb = rgb * np.array([1.0, .955, .84])
    g = rgb.mean(-1, keepdims=True); rgb = np.clip(g + (rgb - g) * 1.22, 0, 1) ** (1.12 if n not in ("paper","strip","envelope","scroll") else 1.05)
    o = Image.fromarray((np.concatenate([np.clip(rgb, 0, 1), a[..., 3:]], -1) * 255).round().astype("uint8"), "RGBA"); o = o.resize((w, round(o.height * w / o.width)), Image.LANCZOS)
    f = f"{OUT}/{n}.webp"; o.save(f, quality=84, method=6, alpha_quality=90); tot += os.path.getsize(f); print(n, o.size, os.path.getsize(f))
# сукно без шва: цвет берём у круглых столов модуля
rng = np.random.default_rng(3); S = 512; fx = np.fft.fftfreq(S)[:, None]; fy = np.fft.fftfreq(S)[None]
def noise(k0, k1, sx=1, sy=1): f = np.hypot(fx * sy, fy * sx) * S; z = np.fft.ifft2(np.fft.fft2(rng.normal(size=(S, S))) * ((f > k0) & (f < k1)) / np.maximum(f, 1)).real; return z / z.std()
for k, src in (("green", "top-a"), ("bordo", "top-b")):
    t = np.asarray(Image.open(f"../mod/poker/assets/table/{src}.webp").convert("RGB"), float) / 255; h, w_ = t.shape[:2]; col = np.median(t[int(h*.3):int(h*.7), int(w_*.38):int(w_*.62)].reshape(-1, 3), 0)
    v = 1 + .10 * noise(0, 5) + .055 * noise(4, 24) + .07 * noise(60, 200, 1, 5) + .07 * noise(60, 200, 5, 1); im = Image.fromarray((np.clip(col * v[..., None], 0, 1) * 255).astype("uint8")); f = f"{OUT}/felt-{k}.webp"; im.save(f, quality=70, method=6); tot += os.path.getsize(f); print(k, (col * 255).round(), os.path.getsize(f))
print("всего КБ", tot // 1024)
