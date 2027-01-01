"""Картины к играм в меню: python -X utf8 tools/lobby/pictures.py [ключ…] → poker/assets/lobby/<ключ>.webp
Всё из картинок самого модуля. Снимает безголовый Edge; текста на картинах нет, язык не важен."""
import io, math, os, random, shutil, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
ROOT = Path(__file__).resolve().parents[2]; A = (ROOT / "poker/assets").as_uri() + "/"; OUT = ROOT / "poker/assets/lobby"
FONT = (ROOT.parent / "ru-ru/fonts/Modesto.woff2").as_uri() if (ROOT.parent / "ru-ru").exists() else "file:///E:/FoundryVTT/Data/modules/ru-ru/fonts/Modesto.woff2"
EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; S = 560; C = S / 2
CSS = f"""@font-face{{font-family:MC;src:url({FONT})}}*{{box-sizing:border-box;margin:0}}body{{width:{S}px;height:{S}px;overflow:hidden;background:#111}}
i,img{{position:absolute;translate:-50% -50%;display:block}}img,.c,.u{{filter:drop-shadow(5px 8px 5px rgba(0,0,0,.55))}}
.c{{width:var(--w);height:calc(var(--w)*1.39);border-radius:calc(var(--w)*.08);background:url({A}table/card-face.webp) center/100% 100%;font:normal 700 calc(var(--w)*.36)/.95 MC;color:#1f1a15}}.c.r{{color:#8a1c12}}
.c b{{position:absolute;left:9%;top:6%}}.c s{{position:absolute;left:50%;top:58%;translate:-50% -50%;font:calc(var(--w)*.6)/1 Georgia;text-decoration:none}}
.c em{{position:absolute;inset:0;display:grid;place-items:center;font:normal 700 calc(var(--w)*.86)/1 MC;color:#ffe2a0;text-shadow:0 4px 4px #000,0 0 14px #000}}
.u{{width:var(--w);height:calc(var(--w)*1.48);border-radius:calc(var(--w)*.14);border:calc(var(--w)*.05) solid #fff;background:radial-gradient(circle,#fff 0 36%,var(--k) 38%);color:var(--k);font:normal 900 calc(var(--w)*.46)/1 'Arial Black',Arial;display:grid;place-items:center}}
.u b{{position:absolute;left:6%;top:4%;font-size:calc(var(--w)*.2);color:#fff}}.u.k{{background:radial-gradient(circle,#1a1a1a 0 34%,#d32f2f 36%);color:#fff;font-style:italic;font-size:calc(var(--w)*.29)}}"""
def at(x, y, r, w): return f"left:{C + x:.1f}px;top:{C + y:.1f}px;rotate:{r:.1f}deg;--w:{w}px"
def card(k, m, x, y, r=0, w=62): return f'<i class="c {"r" if m in "♥♦" else ""}" style="{at(x, y, r, w)}"><b>{k}</b><s>{m}</s></i>'
def back(x, y, r=0, w=62, n="eclipse", q=""): return f'<i class="c" style="{at(x, y, r, w)};background-image:url({A}backs/{n}.webp)">{f"<em>{q}</em>" if q else ""}</i>'
def uno(k, n, x, y, r=0, w=60):
    if k == "k": return f'<i class="u k" style="{at(x, y, r, w)}">UNO</i>'
    return f'<i class="u" style="{at(x, y, r, w)};--k:{dict(r="#c62d2d", y="#e39a22", g="#2e7d32", b="#1565c0")[k]}">{n}<b>{n}</b></i>'
def thing(n, x, y, w, r=0, h=""): return f'<img src="{A}{n}.webp" style="{at(x, y, r, w)};width:{w}px;{f"height:{h}px" if h else ""}">'
def fan(make, items, y=178, step=52, turn=5, drop=3):
    m = (len(items) - 1) / 2; return "".join(make(*t, (i - m) * step, y + abs(i - m) ** 1.6 * drop, (i - m) * turn) for i, t in enumerate(items))
def table(body):
    k = 2.2 * S / 560 / 1.98 * 1344; h = k * 896 / 1344; bg = f"{C - k / 2}px {C - h / 2}px/{k}px {h}px"
    return f'<i style="translate:none;inset:0;background:url({A}table/floor.webp) {bg}"></i><i style="translate:none;inset:0;background:url({A}table/top-a.webp) {bg}"></i>{body}'
coins = lambda x, y, p: "".join(thing("table/coin", x + a, y + b, 32) for a, b in p)
mug = thing("table/mug", -168, 96, 66, 150); dagger = thing("table/dagger", 182, 92, 30, 60)
hand = lambda x, y, r, n=2, w=46: "".join(back(x + math.cos(math.radians(r)) * (i - (n - 1) / 2) * 20, y + math.sin(math.radians(r)) * (i - (n - 1) / 2) * 20, r + (i - (n - 1) / 2) * 9, w) for i in range(n))
def poker():
    return table(hand(-188, -118, 122) + hand(188, -118, -122) + "".join(card(k, m, -136 + i * 68, -36) for i, (k, m) in enumerate([("10", "♠"), ("J", "♠"), ("4", "♦"), ("Q", "♠"), ("2", "♥")]))
        + coins(0, 46, [(-30, 0), (2, 16), (28, -4), (8, -14), (-8, 30)]) + mug + dagger + card("K", "♠", -37, 162, -5, 76) + card("A", "♠", 37, 162, 5, 76))
def blackjack():
    return table(card("7", "♣", -42, -112, -3, 76) + back(42, -112, 4, 76) + card("9", "♦", -196, -26, 74, 52) + card("6", "♠", -184, 2, 84, 52) + card("10", "♣", 194, -28, -76, 52) + card("8", "♥", 184, 2, -84, 52)
        + coins(0, 26, [(-26, 4), (4, -8), (30, 8), (2, 20)]) + coins(118, 150, [(0, 0), (14, 16), (-12, 18)]) + mug + card("A", "♥", -40, 154, -6, 84) + card("J", "♠", 40, 154, 6, 84))
def durak():
    pairs = [("6", "♣", "9", "♣"), ("9", "♦", "Q", "♦"), ("Q", "♠", "7", "♥")]
    return table(hand(-186, -124, 122, 4) + hand(186, -124, -122, 3) + card("8", "♥", -146, -14, 90) + "".join(back(-166 - i, -14 - i * 1.5, 0) for i in range(5))
        + "".join(card(a, b, -52 + i * 92, -40, -6) + card(c, d, -34 + i * 92, -12, 10) for i, (a, b, c, d) in enumerate(pairs)) + fan(lambda k, m, x, y, r: card(k, m, x, y, r, 70), [("6", "♦"), ("10", "♣"), ("J", "♥"), ("K", "♠"), ("A", "♦")], 160))
def perevod():
    return table(hand(-186, -124, 122, 3) + hand(186, -124, -122, 4) + card("K", "♣", -146, -14, 90) + "".join(back(-166 - i, -14 - i * 1.5, 0) for i in range(5))
        + card("7", "♦", -38, -40, -12, 76) + card("7", "♥", 36, -48, 3, 76) + card("7", "♠", 112, -30, 17, 76) + fan(lambda k, m, x, y, r: card(k, m, x, y, r, 70), [("8", "♦"), ("10", "♠"), ("Q", "♥"), ("A", "♣")], 164))
def unos():
    back3 = lambda x, y, r, n: "".join(uno("k", "", x + math.cos(math.radians(r)) * (i - (n - 1) / 2) * 20, y + math.sin(math.radians(r)) * (i - (n - 1) / 2) * 20, r + (i - (n - 1) / 2) * 9, 44) for i in range(n))
    return table(back3(-186, -118, 122, 4) + back3(186, -118, -122, 2) + "".join(uno("k", "", -62 - i, -40 - i * 1.5, 0, 82) for i in range(4)) + uno("g", "5", 50, -36, -14, 82) + uno("r", "5", 62, -40, 6, 82)
        + mug + fan(lambda k, n, x, y, r: uno(k, n, x, y, r, 66), [("y", "7"), ("y", "1"), ("g", "8"), ("b", "4"), ("b", "6"), ("r", "2")], 166, 56))
def monster():
    random.seed(4); rows = ["nnyan", "ynyan", "yyyyn"]; t = dict(y="yes", a="near", n="no")
    grid = "".join(thing(f"dle/tile-{t[k]}", -142 + x * 71 + random.uniform(-1.5, 1.5), 62 + y * 60, 66, random.uniform(-1.4, 1.4), 54) for y, row in enumerate(rows) for x, k in enumerate(row))
    return table(back(-66, -108, -5, 150, "roots", "?") + thing("dle/envelope", 106, -116, 150, 7) + thing("dle/seal", 106, -106, 44, 7) + thing("dle/quill", 190, -22, 72, 14) + grid)
def picture():
    """Рыцарь с плюмажем, нарисованный пятнами и сведённый в крупные пиксели."""
    im = Image.new("RGB", (S, S), "#3a2a1c"); d = ImageDraw.Draw(im)
    for y in range(S): d.line([(0, y), (S, y)], fill=tuple(int(a + (b - a) * y / S) for a, b in zip((98, 74, 46), (34, 24, 18))))
    d.polygon([(60, 560), (110, 430), (210, 380), (360, 380), (460, 430), (510, 560)], fill="#5d1a16"); d.polygon([(190, 560), (215, 400), (355, 400), (385, 560)], fill="#8a8f98"); d.polygon([(285, 400), (355, 400), (385, 560), (285, 560)], fill="#565c68")
    d.ellipse((170, 120, 400, 420), fill="#8d939e"); d.pieslice((170, 120, 400, 420), -90, 90, fill="#59606d"); d.ellipse((205, 150, 270, 260), fill="#c9ced6")
    d.polygon([(180, 255), (392, 255), (380, 300), (285, 316), (190, 300)], fill="#14100e"); d.ellipse((222, 268, 250, 290), fill="#ffb34a"); d.ellipse((318, 268, 346, 290), fill="#ffb34a")
    d.polygon([(270, 250), (300, 250), (296, 410), (276, 410)], fill="#c79a45"); d.polygon([(285, 128), (240, 60), (300, 20), (420, 40), (500, 140), (505, 280), (440, 210), (380, 140)], fill="#a8231c"); d.polygon([(300, 110), (290, 60), (400, 70), (460, 150), (400, 130)], fill="#d84a30")
    n = 20; im = im.filter(ImageFilter.GaussianBlur(4)).resize((n, n), Image.BOX); rnd = random.Random(3)
    im.putdata([tuple(max(0, min(255, c + j)) for c in p) for p in list(im.getdata()) for j in [rnd.randint(-7, 7)]])
    return im.resize((S, S), Image.NEAREST)
PLAIN = lambda: Image.open(ROOT / "poker/assets/table/top-a.webp").convert("RGBA").crop((708, 308, 1692, 1292)).resize((760, 760), Image.LANCZOS)   # стол без фона: за ним рассаживают
JOBS = {"poker": poker, "blackjack": blackjack, "durak": durak, "durak-perev": perevod, "uno": unos, "dle-classic": monster, "dle-splash": picture, "table": PLAIN}
OUT.mkdir(parents=True, exist_ok=True); tmp = Path(tempfile.mkdtemp(dir=os.environ.get("SCRATCH")))
for k, f in JOBS.items():
    if sys.argv[1:] and k not in sys.argv[1:]: continue
    r = f()
    if isinstance(r, str):
        (tmp / "p.html").write_text(f"<!doctype html><meta charset=utf-8><style>{CSS}</style>{r}", encoding="utf-8")
        subprocess.run([EDGE, "--headless=new", "--disable-extensions", "--allow-file-access-from-files", "--hide-scrollbars", "--force-device-scale-factor=2", f"--window-size={S},{S}", "--virtual-time-budget=4000", f"--user-data-dir={tmp / 'profile'}", f"--screenshot={tmp / 'p.png'}", (tmp / "p.html").as_uri()], capture_output=True)
        r = Image.open(tmp / "p.png").convert("RGB").resize((S, S), Image.LANCZOS)
    r.save(OUT / f"{k}.webp", quality=86, method=6, lossless=k == "dle-splash"); print(k, (OUT / f"{k}.webp").stat().st_size)
shutil.rmtree(tmp, ignore_errors=True)
