"""Vyřízne herní grafiku z fotky kresby a uloží ji jako průhledné PNG do assets/.

Použití:  python3 tools/cut_assets.py ~/Downloads/IMG_8124.HEIC ~/Downloads/IMG_8126.HEIC ~/Downloads/IMG_8127.HEIC \
          ~/Downloads/IMG_8128.HEIC
          (fotky v pořadí listů v SHEETS)
Potřebuje: pip install pillow numpy scipy   (HEIC převádí přes macOS `sips`)

Souřadnice v BOXES jsou v náhledu zmenšeném na šířku 2000 px.
"""
import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

OUT = Path(__file__).resolve().parent.parent / 'assets'
PREVIEW_W = 2000

# name: (box, max_size_px, options)
#   erase: obdélníky (x0,y0,x1,y1) v náhledu, které se vybílí (šipky, popisky)
#   keep: 'largest' = jen největší souvislý kus, 'all' = všechny kusy nad min. velikostí
#   seal_bottom: kresba končí u kraje papíru, spodní okraj se bere jako obrys
#   no_pencil: bere jen fixu (barvu a černou), tužku ignoruje
#   rect=jas: obdélník bez průhlednosti, barvy vynásobené jasem (silnice je fixou jen světle šedá)
#   top_erase: obdélníky, které jsou vidět, ale kočky po nich neběhají (anténa) – vynechají se jen z profilu
#   silhouette=práh: obrys jen tužkou (čím vyšší práh, tím slabší čáru najde) – tvar = mezi krajními čarami v každém řádku a pod nejvyšší čarou ve sloupci
ASSETS = {
    'sun':        ((55, 75, 400, 400), 360, dict(keep='all', no_pencil=True, erase=[(352, 120, 410, 168)])),
    'cat':        ((530, 150, 1195, 590), 420, dict(erase=[(780, 140, 836, 243)], cat_tail=True)),
    'heart':      ((118, 590, 210, 725), 120, {}),
    'car':        ((172, 800, 490, 985), 400, dict(erase=[(330, 770, 400, 802.5)])),
    'bird_milk':  ((818, 647, 1015, 890), 260, dict(erase=[(815, 712, 833, 732), (815, 736, 843, 802)])),
    'dog':        ((1050, 612, 1615, 915), 520, dict(erase=[(1035, 650, 1125, 744)])),
    'van':        ((1618, 545, 1958, 770), 520, {}),
    'house_red':  ((395, 1025, 690, 1458), 520, dict(seal_bottom=True)),
    'block':      ((691, 1025, 976, 1458), 520, dict(silhouette=0.90)),
    'grey':       ((114, 1131, 268, 1458), 400, dict(silhouette=0.80)),
    'tshirt':     ((1078, 1070, 1228, 1220), 180, {}),
    'sock_blue':  ((1246, 1101, 1308, 1192), 110, {}),
    'sock_green': ((1311.5, 1093, 1365, 1186), 110, {}),
    'tree':       ((1392, 1094, 1705, 1458), 520, dict(seal_bottom=True, no_pencil=True, erase=[(1530, 1085, 1580, 1096.5)])),
}
# druhý list (IMG_8126): ulice
STREET = {
    'bus':        ((84, 684, 553, 970), 520, dict(erase=[(492, 680, 510, 716)])),
    'sign':       ((446, 399, 578, 706), 300, {}),
    'lamp':       ((688, 390, 772, 706), 300, {}),
    'semafor':    ((962, 420, 1066, 866), 360, dict(erase=[(1060, 470, 1100, 540)])),
    'dog2':       ((1398, 270, 1852, 538), 520, dict(erase=[(1480, 255, 1515, 287)])),
    'road':       ((430, 1112, 1900, 1320), 1400, dict(rect=0.75, white=[[(1014, 1223), (1109, 1221), (1109, 1237), (1014, 1237)]])),
    # odbočka: dva šedé pruhy, mezi nimi bílá dělicí čára, vlevo dole bílá čára „stop“ (zadané ručně, automatika
    # by jeden ze šedých pruhů vybělila); dole oříznutá, aby čára „stop“ byla užší
    'road_side':  ((1590, 962, 1892, 1051), 300, dict(rect=0.75, auto_white=False,
                                                     white=[[(1727, 958), (1762, 956), (1762, 1046), (1727, 1038)],
                                                            [(1592, 1047), (1762, 1046), (1762, 1051), (1592, 1058)]])),
    'road_zebra': ((45, 1112, 430, 1320), 367, dict(rect=0.75, white=[[(264, 1112), (395, 1112), (395, 1125), (264, 1127)],
                                                                    [(265, 1201), (390, 1198), (388, 1217), (265, 1218)],
                                                                    [(259, 1252), (388, 1244), (386, 1259), (257, 1263)],
                                                                    [(253, 1292), (384, 1290), (380, 1318), (248, 1316)]])),
}
# třetí list (IMG_8127): předměstí
SUBURB = {
    'house_family': ((735, 335, 1210, 785), 520, dict(erase=[(735, 630, 749, 790)],     # bez tahu vedle levé stěny
                                                      top_erase=[(1028, 360, 1080, 400), (1044, 360, 1060, 432)])),
    'garage':       ((1284, 501, 1622, 772), 400, dict(silhouette=0.80)),
    'bus_stop':     ((192, 1108, 412, 1362), 300, {}),
}
# čtvrtý list (IMG_8128): kopce do nejvzdálenější vrstvy (ve hře se opakují, každý druhý dílek zrcadlově)
HILLS = {
    'hills': ((4, 380, 1985, 1440), 1600, dict(erase=[(860, 405, 1016, 516)])),   # bez nápisu „KOPCE“ a šipky
}
SHEETS = [ASSETS, STREET, SUBURB, HILLS]

# Ocas kočky leží přes oblak nakreslený tužkou: vlevo od těla se nechá jen pás kolem ocasu.
TAIL = [(545, 527), (580, 505), (620, 485), (660, 468), (700, 458)]
TAIL_R, BODY_LEFT = 26, 695

# Kde na kočce jsou nohy (podíl šířky/výšky kočky): x0, y0, x1, y1
LEG_BOXES = {'front': (0.84, 0.40, 1.0, 0.68), 'back': (0.25, 0.78, 0.42, 1.0)}
CAT_LEVEL_DEG = 20   # o kolik se tělo při běhu srovná (na kresbě je kočka nakloněná ve skoku)
CAT_COLORS = {'grey': (0.62, 0.63, 0.66), 'brown': (0.55, 0.36, 0.22), 'ginger': (0.98, 0.62, 0.28), 'white': (0.98, 0.97, 0.94)}
HOUSE_HUES = {'yellow': 0.12, 'blue': 0.58}   # přebarvené varianty červeného domu
CAR_HUES = {'red': (0.0, 2.0), 'yellow': (0.13, 2.7), 'blue': (0.65, 1.5)}   # zelené auto: odstín, zesvětlení


def load(path):
    path = Path(path)
    if path.suffix.lower() in ('.heic', '.heif'):
        tmp = Path(tempfile.mkdtemp()) / 'photo.png'
        subprocess.run(['sips', '-s', 'format', 'png', str(path), '--out', str(tmp)], check=True, capture_output=True)
        path = tmp
    return np.asarray(Image.open(path).convert('RGB'), dtype=np.float32) / 255


def paper_model(img):
    """Proloží jas bílého papíru hladkou plochou (polynom 3. stupně) – srovná stíny a barvu světla."""
    small = img[::16, ::16]
    h, w, _ = small.shape
    yy, xx = np.mgrid[0:h, 0:w]
    X = np.stack([(xx / w) ** i * (yy / h) ** j for i in range(4) for j in range(4 - i)], -1).reshape(-1, 10)
    lum, sat = small.mean(2).ravel(), np.ptp(small, 2).ravel()
    mask = (lum > np.percentile(lum, 40)) & (sat < 0.12)
    coefs = []
    for c in range(3):
        v = small[..., c].ravel()
        m = mask.copy()
        for _ in range(3):  # robustní fit: zahodí pixely, které nejsou papír
            k, *_ = np.linalg.lstsq(X[m], v[m], rcond=None)
            m &= np.abs(X @ k - v) < 0.06
        coefs.append(k)
    return coefs


def paper_at(coefs, x0, y0, x1, y1, H, W):
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    xs, ys = xx / W, yy / H
    basis = [xs ** i * ys ** j for i in range(4) for j in range(4 - i)]
    return np.stack([sum(k[n] * b for n, b in enumerate(basis)) for k in coefs], -1)


def cut(img, coefs, box, opt):
    H, W, _ = img.shape
    s = W / PREVIEW_W
    x0, y0, x1, y1 = (int(round(v * s)) for v in box)
    crop = img[y0:y1, x0:x1] / paper_at(coefs, x0, y0, x1, y1, H, W)
    crop = np.clip((crop - 0.10) / 0.85, 0, 1)          # papír -> čistě bílá, barvy sytější
    if opt.get('rect'):
        # fixu ztmavit; čáry a přechod jsou obtažené tužkou (tmavší než okolí): uzavřené plochy kromě největší
        # (= silnice) nechat bílé. Kde má obrys díry, je plocha zadaná ručně čtyřúhelníkem `white`.
        lum = crop.mean(2)
        pencil = lum < ndi.uniform_filter(lum, 41) - 0.12
        closed = ndi.binary_closing(pencil, iterations=10)
        lab, n = ndi.label(~closed)
        sizes = ndi.sum(~closed, lab, range(1, n + 1))
        white = np.isin(lab, 1 + np.nonzero((sizes > 3000) & (sizes < sizes.max()))[0]) & opt.get('auto_white', True)
        for quad in opt.get('white', []):
            m = Image.new('1', (crop.shape[1], crop.shape[0]))
            ImageDraw.Draw(m).polygon([(qx * s - x0, qy * s - y0) for qx, qy in quad], fill=1)
            white |= np.asarray(m, bool)
        white = ndi.binary_dilation(white, iterations=10) & ~pencil      # až k tužkové čáře
        return np.dstack([np.where(white[..., None], 1.0, crop * opt['rect']), np.ones(crop.shape[:2], np.float32)])
    lum, sat = crop.mean(2), np.ptp(crop, 2)
    ink = ((lum < 0.40) | (sat > 0.14)) if opt.get('no_pencil') else ((lum < 0.80) | (sat > 0.14))
    yy, xx = np.mgrid[0:crop.shape[0], 0:crop.shape[1]]
    for ex0, ey0, ex1, ey1 in opt.get('erase', []):
        ink &= ~((xx >= ex0 * s - x0) & (xx < ex1 * s - x0) & (yy >= ey0 * s - y0) & (yy < ey1 * s - y0))
    if opt.get('cat_tail'):
        px, py = xx / s + box[0], yy / s + box[1]
        near = np.zeros_like(ink)
        for (ax, ay), (bx, by) in zip(TAIL, TAIL[1:]):
            t = np.clip(((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1)
            near |= np.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)) < TAIL_R
        ink &= (px >= BODY_LEFT) | near
    if opt.get('seal_bottom'):
        ink[-3:, :] = True
    if opt.get('silhouette'):
        ink = (lum < opt['silhouette']) | (sat > 0.14)
        lab, n = ndi.label(ink, structure=np.ones((3, 3)))
        ink = np.isin(lab, 1 + np.nonzero(ndi.sum(ink, lab, range(1, n + 1)) > 300)[0])   # bez smítek
        # stěny hledat jen ve svislých tazích a střechu ve vodorovných: přetažené šikmé šrafy se nepočítají
        vert = ndi.binary_opening(ink, structure=np.ones((int(8 * s), 1)))
        horiz = ndi.binary_opening(ink, structure=np.ones((1, int(8 * s))))
        rows, cols = vert.any(1), horiz.any(0)
        left = np.where(rows, vert.argmax(1), ink.shape[1])
        right = np.where(rows, ink.shape[1] - 1 - vert[:, ::-1].argmax(1), -1)
        top = np.where(cols, horiz.argmax(0), ink.shape[0])
        tol = 4 * s
        left, right, top = (wall_edge(e, tol) for e in (left, right, top))
        fg = (xx >= left[:, None]) & (xx <= right[:, None]) & (yy >= top[None, :])
        ys, xs = np.nonzero(fg)                                   # oříznout na obsah, jinak má okraj průhledné sloupce
        crop, fg = crop[ys.min():ys.max() + 1, xs.min():xs.max() + 1], fg[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        return np.dstack([crop, ndi.gaussian_filter(fg.astype(np.float32), 0.8)])
    r = max(2, int(1.5 * s))
    closed = ndi.binary_dilation(ink, iterations=r)
    free = ~closed
    seeds = np.zeros_like(free)
    seeds[0, :] = seeds[:, 0] = seeds[:, -1] = True
    if not opt.get('seal_bottom'):
        seeds[-1, :] = True
    lab, _ = ndi.label(free)
    bg = np.isin(lab, np.unique(lab[seeds & free]))
    bg = ndi.binary_dilation(bg, iterations=r) & ~ink
    fg = ~bg
    if opt.get('seal_bottom'):
        fg[-3:, :] = fg[-4:-3, :]                        # umělý spodní obrys nahradí řádkem nad ním
    lab, n = ndi.label(fg, structure=np.ones((3, 3)))
    sizes = ndi.sum(fg, lab, range(1, n + 1))
    if opt.get('keep') == 'all':
        keep = [i + 1 for i, v in enumerate(sizes) if v > sizes.max() * 0.0002]
    else:
        keep = [int(np.argmax(sizes)) + 1]
    fg = np.isin(lab, keep)
    ys, xs = np.nonzero(fg)
    crop, fg = crop[ys.min():ys.max() + 1, xs.min():xs.max() + 1], fg[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    alpha = ndi.gaussian_filter(fg.astype(np.float32), 0.8)
    return np.dstack([crop, alpha])


def wall_edge(e, tol):
    """Hrana zdi: kde je čára vidět, drží se jí (i nerovně); kde chybí nebo ji přebije šrafování, doplní přímku.
    Přímka se vybírá z náhodných dvojic bodů (RANSAC): vyhraje ta, na které leží nejvíc bodů. Čára zdi
    jich má víc než okna (vidět tam, kde je zeď slabá) i přetažené šrafy, takže ji nestáhnou ani nevytáhnou."""
    i = np.arange(len(e), dtype=np.float64)
    a, b = np.random.default_rng(0).integers(0, len(e), (2, 3000))
    a, b = a[a != b], b[a != b]
    k = (e[b] - e[a]) / (i[b] - i[a])
    q = e[a] - k * i[a]
    inl = np.abs(e[None, :] - (k[:, None] * i + q[:, None])) < tol
    inl = inl[np.argmax(inl.sum(1))]
    line = np.polyval(np.polyfit(i[inl], e[inl], 1), i)
    return np.where(np.abs(e - line) < tol, e, line)


def cat_rig(rgba, f):
    """Rozdělí kočku na tělo a 4 nohy, aby šla animovat. Vrátí masku těla, nohy a popis kostry (px výsledných obrázků)."""
    H, W = rgba.shape[:2]
    alpha, lum = rgba[..., 3], rgba[..., :3].mean(2)
    yy, xx = np.mgrid[0:H, 0:W]
    legmask, legs = np.zeros((H, W), bool), []
    for kind, (x0, y0, x1, y1) in LEG_BOXES.items():
        box = (xx >= x0 * W) & (xx < x1 * W) & (yy >= y0 * H) & (yy < y1 * H)
        dark = box & (alpha > 0.5) & (lum < 0.3)
        core = ndi.binary_erosion(dark, iterations=int(0.006 * W))   # jádra nohou: dotýkající se nohy se rozpojí
        lab, n = ndi.label(core)
        keep = 1 + np.argsort(ndi.sum(core, lab, range(1, n + 1)))[::-1][:2]
        _, (iy, ix) = ndi.distance_transform_edt(~np.isin(lab, keep), return_indices=True)
        owner = lab[iy, ix]                                          # každý pixel patří nejbližšímu jádru
        region = ndi.binary_dilation(dark, iterations=4) & box & (alpha > 0.02)   # i se světlým okrajem tahu
        for k in keep:
            m = region & (owner == k)
            legs.append((kind, m))
            legmask |= m
    body = (alpha > 0.5) & ~legmask
    lab, n = ndi.label(body)
    body = lab == 1 + np.argmax(ndi.sum(body, lab, range(1, n + 1)))   # jen hlavní tělo, bez úlomků
    body = ndi.binary_opening(body, iterations=int(0.004 * W))         # bez tenkých čar po obrysu nohou
    keep = ndi.binary_dilation(body, iterations=2) & ~legmask          # + měkký okraj těla
    by, bx = np.nonzero(body & (xx > 0.27 * W))                 # tělo bez ocasu
    level = np.radians(CAT_LEVEL_DEG)
    cx, cy = bx.mean(), by.mean()
    c, sn = np.cos(level), np.sin(level)
    ally, allx = np.nonzero(body)
    lx = (allx - cx) * c - (ally - cy) * sn                     # souřadnice srovnaného těla
    ly = (allx - cx) * sn + (ally - cy) * c
    a, b = lx[allx > 0.27 * W].min(), lx[allx > 0.27 * W].max()
    dist = ndi.distance_transform_edt(~body)
    rig, out = {'level': float(level), 'cx': cx * f, 'cy': cy * f, 'legs': []}, []
    pair = {'front': 0, 'back': 0}
    for n, (kind, m) in enumerate(legs):
        u = a + (0.80 if kind == 'front' else 0.24) * (b - a) - pair[kind] * 0.06 * (b - a)
        pair[kind] += 1
        ay = ly[np.abs(lx - u) < 0.01 * W].max() - 0.012 * W     # kousek nad spodkem břicha, spoj schová tělo
        ys, xs = np.nonzero(m)
        d = dist[ys, xs]
        near = d <= d.min() + 3
        py, px = ys[near].mean(), xs[near].mean()
        tip = np.argmax(np.hypot(xs - px, ys - py))
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        leg = rgba[y0:y1, x0:x1].copy()
        leg[..., 3] *= m[y0:y1, x0:x1]
        name = f'cat_leg{n}'
        out.append((name, leg))
        rig['legs'].append({'name': name, 'kind': kind, 'ox': x0 * f, 'oy': y0 * f, 'px': (px - x0) * f, 'py': (py - y0) * f,
                            'angle': float(np.arctan2(ys[tip] - py, xs[tip] - px)), 'len': float(np.hypot(xs[tip] - px, ys[tip] - py)) * f,
                            'ax': u * f, 'ay': ay * f})
    rig['feet'] = max(l['ay'] + l['len'] for l in rig['legs'])
    for k in ('cx', 'cy', 'feet'):
        rig[k] = float(rig[k])
    for l in rig['legs']:
        for k in ('ox', 'oy', 'px', 'py', 'ax', 'ay'):
            l[k] = float(l[k])
    return keep, out, rig


def recolor_cat(rgba, color):
    rgb, a = rgba[..., :3].copy(), rgba[..., 3]
    lum, sat = rgb.mean(2), np.ptp(rgb, 2)
    fur = (sat < 0.12) & (lum > 0.40) & (a > 0.5)
    shade = np.clip(lum / np.median(lum[fur]), 0.6, 1.25)[..., None]
    rgb[fur] = np.clip(np.array(color) * shade, 0, 1)[fur]
    return np.dstack([rgb, a])


def shift_hue(rgba, hue, src=lambda h: (h < 0.08) | (h > 0.9), gain=1.0, min_sat=0.35):
    """Přebarví sytou barvu s odstínem `src` (výchozí červená) na `hue`; gain zesvětlí (tmavá fixa -> světlá barva)."""
    rgb, a = rgba[..., :3], rgba[..., 3]
    hsv = np.asarray(Image.fromarray((rgb * 255).astype(np.uint8)).convert('HSV'), dtype=np.float32) / 255
    red = (hsv[..., 1] > min_sat) & src(hsv[..., 0])
    hsv[..., 0][red] = hue
    hsv[..., 2][red] = np.minimum(1, hsv[..., 2][red] * gain)
    out = np.asarray(Image.fromarray((hsv * 255).astype(np.uint8), 'HSV').convert('RGB'), dtype=np.float32) / 255
    return np.dstack([out, a])


SPRITES = {}   # rozměry + horní hrana obrázku (po čem kočky běhají), ukládá se do sprites.json


def save(rgba, name, size, scale=None, top_from=None):
    im = Image.fromarray((rgba * 255).astype(np.uint8), 'RGBA')
    if scale:
        im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    else:
        im.thumbnail((size, size), Image.LANCZOS)
    im.save(OUT / f'{name}.png', optimize=True)
    a = np.asarray(im)[..., 3] > 128
    if top_from is not None:   # profil z jiné alfy stejného rozměru (bez antény)
        assert top_from.shape == rgba.shape[:2], name
        a = np.asarray(Image.fromarray((top_from * 255).astype(np.uint8)).resize(im.size, Image.LANCZOS)) > 128
    cols = np.linspace(0, im.width - 1, 64).round().astype(int)
    top = [round(float(np.argmax(a[:, c])) / im.height, 3) if a[:, c].any() else 1.0 for c in cols]
    top[0], top[-1] = top[1], top[-2]   # krajní sloupec často chytí jen přetaženou čáru podlahy nebo okraj rozmazání
    SPRITES[name] = {'w': im.width, 'h': im.height, 'top': top}
    return im


def draw_sidewalk(W=1600, H=108, seed=7):
    """Chodník syn nenakreslil: dílek „fixou a perem“ v jeho stylu (šrafy přes sebe, roztřesené čáry), dá se řadit za sebe."""
    rng = np.random.default_rng(seed)
    img = np.ones((H, W, 3), np.float32)

    def paint(pts, width, color, alpha):
        layer = Image.new('L', (W, H))
        d = ImageDraw.Draw(layer)
        for dx in (-W, 0, W):                                    # přes kraj dílku, ať navazuje
            d.line([(x + dx, y) for x, y in pts], fill=255, width=width, joint='curve')
        a = np.asarray(layer, np.float32)[..., None] / 255 * alpha
        img[:] = img * (1 - a * (1 - np.array(color, np.float32)))   # fixa se při překrytí sytí

    def fill(xa, xb, ya, yb, color):                # vybarví plochu tahy tam a zpět, jako dítě fixou
        pts, y, r = [], ya, 0
        while y <= yb:
            a, b = (xa, xb) if r % 2 == 0 else (xb, xa)
            pts += [(a + rng.normal(0, 4), y + rng.normal(0, 1.5)), (b + rng.normal(0, 4), y + 2 + rng.normal(0, 1.5))]
            y, r = y + 10 + rng.normal(0, 1.5), r + 1
        paint(pts, 10, color, 0.6)

    def pen(x0, y0, x1, y1):
        t = np.linspace(0, 1, max(3, int(abs(x1 - x0) / 40) + 2))
        paint([(x0 + (x1 - x0) * u + rng.normal(0, 1), y0 + (y1 - y0) * u + rng.normal(0, 1.2)) for u in t], 7, (0.15, 0.15, 0.15), 1)

    joints = np.arange(100, W, 200) + rng.uniform(-15, 15, W // 200)       # spáry mezi dlaždicemi
    for xa, xb in zip(joints, np.r_[joints[1:], joints[0] + W]):
        fill(xa + 3, xb - 3, 10, 80, np.array((0.74, 0.70, 0.62)) + rng.uniform(-0.03, 0.03))   # dlažba
    for xa in range(0, W, 400):
        fill(xa, xa + 410, 90, 104, (0.55, 0.54, 0.51))                     # obrubník
    for x in joints:
        pen(x, 8, x + rng.uniform(-8, 8), 82)
    pen(-10, 5, W + 10, 5)                          # horní hrana (sem stojí domy)
    pen(-10, 85, W + 10, 85)                        # hrana obrubníku
    return np.dstack([img, np.ones((H, W), np.float32)])


def marker(img, strokes, width, color, opacity, wrap=False, clip=None):
    """Tahy fixou (seznam lomených čar) do RGBA obrázku naráz: barva se násobí s tím, co už tam je
    (s dřívějšími tahy se sytí), průhlednost se doplní."""
    H, W = img.shape[:2]
    layer = Image.new('L', (W, H))
    d = ImageDraw.Draw(layer)
    for pts in strokes:
        for dx in ((-W, 0, W) if wrap else (0,)):                   # wrap: přes kraj, ať dílek navazuje
            d.line([(x + dx, y) for x, y in pts], fill=255, width=width, joint='curve')
            for x, y in (pts[0], pts[-1]):                              # kulaté konce jako u fixy
                d.ellipse([x + dx - width / 2, y - width / 2, x + dx + width / 2, y + width / 2], fill=255)
    a = np.asarray(layer, np.float32) / 255
    if clip is not None:
        a = a * clip
    img[..., :3] *= 1 - (a * opacity)[..., None] * (1 - np.array(color, np.float32))
    img[..., 3] = np.maximum(img[..., 3], a)


def zigzag(rng, x0, x1, y0, y1, step):
    """Body tahu tam a zpět přes obdélník, jak dítě vybarvuje plochu."""
    pts, y, r = [], y0, 0
    while y <= y1:
        a, b = (x0, x1) if r % 2 == 0 else (x1, x0)
        pts += [(a + rng.normal(0, 4), y + rng.normal(0, 1.5)), (b + rng.normal(0, 4), y + step / 3 + rng.normal(0, 1.5))]
        y, r = y + step + rng.normal(0, 1), r + 1
    return pts


def draw_sky(W=1600, H=900, seed=3):
    """Obloha vybarvená modrou fixou: nahoře sytější, dole světlejší; dílek se dá řadit za sebe.
    Podklad je souvislý (žádný bílý papír), tahy fixy ho jen jemně ztmavují."""
    rng = np.random.default_rng(seed)
    top, bottom = np.array((0.55, 0.79, 0.96)), np.array((0.84, 0.94, 1.0))
    k = np.clip(np.arange(H) / H, 0, 1)[:, None, None]
    img = np.ones((H, W, 4), np.float32)
    img[..., :3] = top + (bottom - top) * k                              # podklad: plynulý přechod
    for y in np.arange(-6, H + 10, 12.0):                              # řádek vodorovných tahů naráz: v řádku
        x, row = rng.uniform(-200, 0), []                               # se nepřekrývají, ztmaví jen styk řádků
        while x < W:
            L, yy = rng.uniform(150, 500), y + rng.normal(0, 2)
            row.append([(x, yy), (x + L / 2, yy + rng.normal(0, 1.5)), (x + L, yy + rng.normal(0, 2))])
            x += L + rng.uniform(0, 14)                                 # mezi tahy občas kousek podkladu
        marker(img, row, 16, np.clip(top + (bottom - top) * np.clip(y / H, 0, 1) - 0.08, 0, 1), 0.22, wrap=True)
    return img


def draw_button(color, seed, W=360, H=130, R=40, m=10):
    """Tlačítko „nakreslené“: papír, vybarvený fixou (trochu přes čáru) a roztřeseně obtažený perem."""
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    img[..., :3] = 1
    corners = ((W - m - R, m + R, -90), (W - m - R, H - m - R, 0), (m + R, H - m - R, 90), (m + R, m + R, 180))
    outline = [(cx + R * np.cos(a), cy + R * np.sin(a)) for cx, cy, a0 in corners for a in np.radians(np.linspace(a0, a0 + 90, 7))]
    inside = Image.new('L', (W, H))
    ImageDraw.Draw(inside).polygon(outline, fill=255)
    img[..., 3] = np.asarray(inside, np.float32) / 255                # papír uvnitř obrysu
    fill = zigzag(rng, m - 6, W - m + 6, m + 2, H - m, 10)            # i bez barvy, ať je obrys stejný (ukazatel cesty)
    if color:
        over = np.asarray(inside.filter(ImageFilter.MaxFilter(7)), np.float32) / 255
        marker(img, [fill], 13, color, 0.8, clip=over)
    pts = []                                                           # obrys perem, hustě a roztřeseně
    for (x0, y0), (x1, y1) in zip(outline, outline[1:] + outline[:2]):
        n = max(1, int(np.hypot(x1 - x0, y1 - y0) / 20))
        pts += [(x0 + (x1 - x0) * t + rng.normal(0, 1.2), y0 + (y1 - y0) * t + rng.normal(0, 1.2)) for t in np.arange(n) / n]
    marker(img, [pts + pts[:2]], 7, (0.15, 0.15, 0.15), 1)                # konec přetáhnout přes začátek
    return img


BUTTONS = {'green': (0.55, 0.85, 0.42), 'yellow': (1.0, 0.85, 0.25), 'orange': (1.0, 0.62, 0.25),
           'red': (0.98, 0.38, 0.38), 'white': None}


def main(*photos):
    OUT.mkdir(exist_ok=True)
    for photo, sheet in zip(photos, SHEETS):
        img = load(photo)
        cut_sheet(img, paper_model(img), sheet)
    save(draw_sidewalk(), 'sidewalk', 1600)
    Image.fromarray((draw_sky()[..., :3] * 255).astype(np.uint8)).save(OUT / 'sky.jpg', quality=85)
    for i, (name, color) in enumerate(BUTTONS.items()):                 # tlačítka v menu (CSS border-image)
        Image.fromarray((draw_button(color, i) * 255).astype(np.uint8), 'RGBA').save(OUT / f'btn_{name}.png', optimize=True)
    bar = dict(W=800, H=64, R=24, m=8)                               # ukazatel cesty: prázdný a vybarvený fixou
    save(draw_button(None, 9, **bar), 'bar_empty', 800)
    save(draw_button((1.0, 0.62, 0.25), 9, **bar), 'bar_full', 800)
    (OUT / 'sprites.json').write_text(json.dumps(SPRITES))
    big = draw_icon(1024)                                           # ikona aplikace: iPad (180), manifest (192, 512)
    for size, name in ((180, 'icon.png'), (192, 'icon-192.png'), (512, 'icon-512.png')):
        big.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)


def draw_icon(n):
    """Ikona ze synových kreseb: obloha fixou, slunce, kopce a dvě kočky. Neprůhledná (iPad rohy zakulatí sám)."""
    icon = Image.open(OUT / 'sky.jpg').convert('RGBA').crop((0, 0, 900, 900)).resize((n, n), Image.LANCZOS)
    hills = Image.open(OUT / 'hills.png')
    hills = hills.resize((int(n * 1.5), int(n * 1.5 * hills.height / hills.width)), Image.LANCZOS)
    icon.alpha_composite(hills, (-int(n * 0.12), int(n * 0.42)))
    for name, w, x, y in (('sun', 0.30, 0.06, 0.05), ('cat_ginger', 0.56, 0.42, 0.14), ('cat_grey', 0.72, 0.04, 0.46)):
        im = Image.open(OUT / f'{name}.png')
        im = im.resize((int(n * w), int(n * w * im.height / im.width)), Image.LANCZOS)
        icon.alpha_composite(im, (int(n * x), int(n * y)))
    return icon.convert('RGB')


def cut_sheet(img, coefs, sheet):
    for name, (box, size, opt) in sheet.items():
        rgba = cut(img, coefs, box, opt)
        if name == 'cat':
            f = size / max(rgba.shape[:2])
            body, legs, rig = cat_rig(rgba, f)
            for cname, color in CAT_COLORS.items():
                col = recolor_cat(rgba, color)
                save(col, f'cat_{cname}', size)                       # celá kočka (menu)
                col[..., 3] *= body
                save(col, f'cat_{cname}_body', size, scale=f)         # tělo bez nohou (hra)
            for lname, leg in legs:
                save(leg, lname, size, scale=f)
            SPRITES['cat_rig'] = rig
        elif name == 'car':
            save(rgba, name, size)
            for cname, (hue, gain) in CAR_HUES.items():
                save(shift_hue(rgba, hue, lambda h: (h > 0.25) & (h < 0.55), gain, min_sat=0.1), f'car_{cname}', size)
        elif name == 'house_red':
            save(rgba, name, size)
            for hname, hue in HOUSE_HUES.items():
                save(shift_hue(rgba, hue), f'house_{hname}', size)
        elif 'top_erase' in opt:
            prof = cut(img, coefs, box, {**opt, 'erase': opt.get('erase', []) + opt['top_erase']})
            save(rgba, name, size, top_from=prof[..., 3])
        else:
            save(rgba, name, size)
        print('ok', name)


if __name__ == '__main__':
    main(*sys.argv[1:])
