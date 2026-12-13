# Рубашки карт из Blender

Шесть рубашек `poker/assets/backs/` в пропорции карты (5:7). Рендер только на видеокарте (HIP).

1. Основы и слои — `blender -b -P back.py -- <папка> <тема> [сэмплы]`:
   - `out`: `frame 128`;
   - `layers`: `eclipse 128`, ещё раз с `PASS=corona` и `PASS=gold`; `SEA_T=3.0` — `tide 96`;
   - `seq`: `SEA_SEQ="1.6,0.1,48"` — `tide 64` (48 кадров моря).
2. `blender -b -P back2.py -- r2 <тема> 96` для `astro`, `roots`, `wave`, `rose` с `PASS=base`, затем слои:
   `PASS=ring1..3` (astro), `PASS=roots` (roots), `PASS=glass OCCL=stone` (rose),
   `PASS=band1..4 WIDE=1.25` (wave).
3. `python layers.py layers l`, `python layers2.py r2 out/back-frame.png l` — готовые webp 480×672 в `l`.

Движение слоёв — в `poker.css`, раздел «Живые рубашки».
