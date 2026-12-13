// Kreslení, ovládání a zvuky. Herní logika je ve world.js.
import { VIEW_H, GROUND_Y, DOG_BASE, DIFFS, buildLevel, newState, step, restartPart, catPositions, dogX, platX } from './world.js'

const $ = id => document.getElementById(id)
let SPR, IMG
try {
  SPR = await (await fetch('assets/sprites.json')).json()
  IMG = Object.fromEntries(await Promise.all(Object.keys(SPR).filter(n => SPR[n].w).map(n => new Promise((ok, err) => {
    const im = new Image()
    im.onload = () => ok([n, im])
    im.onerror = () => err(new Error(`assets/${n}.png`))
    im.src = `assets/${n}.png`
  }))))
} catch (e) {
  $('diffs').textContent = 'Hru se nepodařilo načíst. Obnov stránku.'
  throw e
}

const SKY = new Image()                  // obloha se načte na pozadí; než dorazí, kreslí se přechod barev
SKY.src = 'assets/sky.jpg'

const cv = $('game'), ctx = cv.getContext('2d')
let scale = 1, viewW = 1000, safeTop = 0
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  cv.width = Math.round(innerWidth * dpr)
  cv.height = Math.round(innerHeight * dpr)
  scale = cv.height / VIEW_H
  viewW = cv.width / scale
  safeTop = $('safe').offsetHeight * VIEW_H / innerHeight   // jako aplikace na ploše: pod stavový řádek s hodinami
}
addEventListener('resize', resize)
resize()

// --- zvuky (vyrábí je prohlížeč, žádné soubory) ---
let ac = null
function unlockAudio() {
  ac ??= new (window.AudioContext || window.webkitAudioContext)()
  if (ac.state === 'suspended') ac.resume()
}
function tone(type, f0, f1, dur, vol, at = 0, lowpass = 0) {
  if (!ac) return
  const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  o.frequency.exponentialRampToValueAtTime(f1, t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  let out = o
  if (lowpass) { out = ac.createBiquadFilter(); out.frequency.value = lowpass; o.connect(out) }
  out.connect(g).connect(ac.destination)
  o.start(t)
  o.stop(t + dur + 0.05)
}
const meow = (at = 0, p = 1) => { tone('sawtooth', 700 * p, 1100 * p, 0.2, 0.08, at, 1800); tone('sawtooth', 1100 * p, 520 * p, 0.35, 0.08, at + 0.18, 1800) }
const SFX = {
  jump: () => tone('square', 330, 660, 0.12, 0.05, 0, 2000),
  milk: () => { tone('sine', 880, 880, 0.12, 0.2); tone('sine', 1320, 1320, 0.25, 0.2, 0.1) },
  fall: () => meow(),
  bite: () => { tone('square', 200, 120, 0.1, 0.15, 0, 900); tone('square', 210, 120, 0.12, 0.15, 0.17, 900); meow(0.35) },
  drive: (at = 0) => tone('sawtooth', 55, 170, 1.5, 0.12, at, 500),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.3, 0.18, i * 0.14)),
}

// --- ovládání: ťuknutí kamkoliv = skok, držení = vyšší skok ---
const input = { pressed: false, holding: false }
cv.addEventListener('pointerdown', e => { e.preventDefault(); unlockAudio(); input.pressed = input.holding = true })
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { input.holding = false })
const isJumpKey = e => e.code === 'Space' || e.code === 'ArrowUp'
addEventListener('keydown', e => { if (isJumpKey(e)) { e.preventDefault(); if (!e.repeat) input.pressed = input.holding = true } })
addEventListener('keyup', e => { if (isJumpKey(e)) input.holding = false })

// --- obrazovky ---
let level = null, s = null, fx = null
function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id
  $('home').hidden = id !== null
}
function start(di) {
  unlockAudio()
  document.activeElement?.blur()
  level = buildLevel(di, SPR)
  s = newState(level, di)
  farCity()
  fx = { flash: 0, banner: 2.5, pops: [], bite: -10, biteDog: -1 }
  s.timer += INTRO                      // kočky počkají, než jim dodávka ujede
  SFX.drive(0.6); meow(1)
  show(null)
}
const COLORS = ['green', 'yellow', 'orange', 'red']   // nakreslená tlačítka assets/btn_*.png
$('diffs').textContent = ''
DIFFS.forEach((d, i) => {
  const b = document.createElement('button')
  b.textContent = d.name
  b.className = 'b-' + COLORS[i]
  b.onclick = () => start(i)
  $('diffs').append(b)
})
$('retry').onclick = () => { restartPart(level, s); fx.banner = 2.5; show(null) }
for (const b of document.querySelectorAll('.home')) b.onclick = () => { s = null; show('menu') }

function handle(e) {
  if (e === 'jump') SFX.jump()
  else if (e === 'fall') { SFX.fall(); fx.flash = 0.35 }
  else if (e === 'bite') {
    SFX.bite()
    fx.flash = 0.5
    fx.bite = s.t
    fx.biteDog = level.dogs.reduce((best, g, i) => Math.abs(dogX(g, s.t) - s.L.x) < Math.abs(dogX(level.dogs[best], s.t) - s.L.x) ? i : best, 0)
  } else if (e === 'milk') { SFX.milk(); fx.pops.push({ x: s.L.x, y: s.L.y - 80, t: 0 }) }
  else if (e === 'part') fx.banner = 2.5
  else if (e === 'over') setTimeout(() => s && show('over'), 400)
  else if (e === 'win') fx.end = { t: 0, from: catPositions(s).map(c => ({ x: c.x, y: c.y })), meows: 0, drove: false }
}

// --- herní smyčka: fyzika v pevném kroku 1/120 s ---
const DT = 1 / 120, portrait = matchMedia('(orientation: portrait)')
let last = performance.now(), acc = 0
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (s && !portrait.matches) {
    acc = Math.min(acc + dt, 0.1)
    while (acc >= DT) { step(level, s, input, DT); input.pressed = false; acc -= DT }
    s.events.splice(0).forEach(handle)
    fx.flash = Math.max(0, fx.flash - dt)
    fx.banner = Math.max(0, fx.banner - dt)
    if (fx.end) updateEnd(dt)
    for (const p of fx.pops) p.t += dt
    fx.pops = fx.pops.filter(p => p.t < 1.2)
    draw()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

// --- kreslení ---
const CATS = ['cat_grey', 'cat_brown', 'cat_ginger', 'cat_white']
const FONT = '"Chalkboard SE", "Comic Sans MS", "Marker Felt", cursive'
const aspect = name => SPR[name].h / SPR[name].w

function sprite(name, x, y, w, h, flip, cropH = 1) {
  const im = IMG[name]
  ctx.save()
  ctx.translate(flip ? x + w : x, y)
  if (flip) ctx.scale(-1, 1)
  ctx.drawImage(im, 0, 0, im.width, im.height * cropH, 0, 0, w, h * cropH)
  ctx.restore()
}

function text(str, x, y, size, color) {
  ctx.font = `bold ${size}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  ctx.lineWidth = size / 6
  ctx.strokeStyle = '#2b2b2b'
  ctx.strokeText(str, x, y)
  ctx.fillStyle = color
  ctx.fillText(str, x, y)
}

// Kočka = tělo + 4 nohy (tools/cut_assets.py je oddělí z kresby).
const RIG = SPR.cat_rig, CAT_K = 92 / SPR.cat_grey_body.w
function drawCat(i, c, alpha) {
  const body = IMG[CATS[i] + '_body']
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(c.x, c.y)
  if (c.g) {  // běh: tělo srovnané, nohy pod břichem se střídavě kývají
    const ph = c.d / 11, run = s.mode === 'run' ? 1 : 0
    ctx.translate(0, -Math.abs(Math.sin(ph)) * 4 * run)
    ctx.scale(CAT_K, CAT_K)
    ctx.translate(0, -RIG.feet)
    RIG.legs.forEach((l, j) => {
      const swing = 0.6 * run * Math.sin(ph + (l.kind === 'back' ? Math.PI : 0) + (j % 2) * 0.7)
      ctx.save()
      ctx.translate(l.ax, l.ay)
      ctx.rotate(Math.PI / 2 - l.angle + swing)
      ctx.drawImage(IMG[l.name], -l.px, -l.py)
      ctx.restore()
    })
    ctx.rotate(RIG.level)
    ctx.drawImage(body, -RIG.cx, -RIG.cy)
  } else {  // skok: kočka natažená jako na kresbě
    ctx.rotate(c.r)
    ctx.scale(CAT_K, CAT_K)
    ctx.translate(-RIG.cx, -body.height)
    for (const l of RIG.legs) ctx.drawImage(IMG[l.name], l.ox, l.oy)
    ctx.drawImage(body, 0, 0)
  }
  ctx.restore()
}

// --- závěr: kočky jedna po druhé skočí do dodávky, pak dodávka odjede ---
const INTRO = 2.7
const END_HOP = 0.35, END_DRIVE = 2.1, END_DONE = 4.2
const endArrive = i => 0.5 + 0.35 * i                        // kdy je kočka i u dveří
const arc = (a, b, k, lift) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k - Math.sin(Math.PI * k) * lift })

function updateEnd(dt) {
  const e = fx.end
  e.t += dt
  while (e.meows < 4 && e.t >= endArrive(e.meows)) meow(0, 1 + 0.12 * e.meows++)
  if (!e.drove && e.t >= END_DRIVE) { e.drove = true; SFX.win() }
  if (e.t >= END_DONE && $('won').hidden) show('won')
}

function vanShift() {
  const t = fx.end.t
  const bump = [0, 1, 2, 3].some(i => t - endArrive(i) - END_HOP > 0 && t - endArrive(i) - END_HOP < 0.15)
  return [t > END_DRIVE ? 350 * (t - END_DRIVE) ** 2 : 0, bump ? 3 : 0]
}

function drawEndCats(van) {
  const e = fx.end, step = { x: van.x - 45, y: van.y + van.h * 0.9 }, door = { x: van.x + van.w * 0.35, y: van.y + van.h * 0.75 }
  for (let i = 3; i >= 0; i--) {
    const ta = endArrive(i), hop = (e.t - ta) / END_HOP
    if (hop >= 1) continue                                      // už je uvnitř
    const [a, b, k, lift] = hop < 0 ? [e.from[i], step, e.t / ta, 60] : [step, door, hop, 45]
    const p = arc(a, b, k, lift), q = arc(a, b, Math.min(1, k + 0.03), lift)
    drawCat(i, { x: p.x, y: p.y, g: false, r: Math.max(-0.45, Math.min(0.45, (q.y - p.y) * 0.03)), d: 0 }, 1)
  }
}

// Silnice ze synovy kresby: dílky se opakují po cyklech, v každém je přechod se semaforem a dvě věci na chodníku.
const ROAD_Y = GROUND_Y + 25, ROAD_H = VIEW_H - ROAD_Y
const TILES = ['road', 'road_zebra', 'road', 'road']
const tileW = n => ROAD_H * SPR[n].w / SPR[n].h
const CYCLE = TILES.reduce((w, n) => w + tileW(n), 0)
const PROPS = ['lamp', 'sign', 'lamp', 'bus_stop'], PROP_H = { lamp: 150, sign: 130, semafor: 110, bus_stop: 110 }

function drawRoad(a, b, rh = ROAD_H) {   // rh: výška silnice (vzdálená ulice je v perspektivě zploštělá)
  for (let c = Math.floor(a / CYCLE); c * CYCLE < b; c++) {
    let x = c * CYCLE
    for (const n of TILES) {
      const w = tileW(n)
      if (x + w > a && x < b) sprite(n, x, ROAD_Y, w + 1, rh)   // +1 px, ať mezi dílky není spára
      x += w
    }
  }
  drawSidewalk(a, b, GROUND_Y - 1.25, false)
  if (rh !== ROAD_H) drawSidewalk(a, b, ROAD_Y + rh - 1.25, true)  // vzdálená ulice má chodník i na naší straně
  const prop = (n, x) => {
    const h = PROP_H[n], w = h / aspect(n)
    if (x + w > a && x < b) sprite(n, x, GROUND_Y + 16 - h, w, h)
  }
  for (let c = Math.floor(a / CYCLE) - 1; c * CYCLE < b; c++) {
    const k = ((c % 2) + 2) % 2 * 2
    prop(PROPS[k], c * CYCLE + 250)
    prop('semafor', c * CYCLE + tileW('road') - 45)                 // u přechodu
    prop(PROPS[k + 1], c * CYCLE + 1300)
  }
}

// chodník (dokreslený v synově stylu): horní čára dílku leží na y + 1.25, hrana obrubníku o 20 níž;
// up = obrácený (obrubník nahoře), pro chodník na protější straně silnice
function drawSidewalk(a, b, y, up) {
  const sh = 27, sw = sh / aspect('sidewalk')
  ctx.save()
  if (up) { ctx.translate(0, 2 * y + sh); ctx.scale(1, -1) }
  for (let x = Math.floor(a / sw) * sw; x < b; x += sw) sprite('sidewalk', x, y, sw + 1, sh)
  ctx.restore()
}

// --- kopce (synova kresba): nejvzdálenější vrstva, opakuje se dokola a posouvá se nejpomaleji ---
const HILLS = 0.25, HILLS_Y = 220, HILLS_H = 412   // spodní okraj kopců je pod vzdáleným chodníkem
function drawHills(camX) {   // každý druhý dílek zrcadlově: na spoji se potkají stejné okraje, obrys navazuje
  const w = HILLS_H / aspect('hills')
  for (let i = Math.floor(camX * HILLS / w); i * w - camX * HILLS < viewW; i++) {
    sprite('hills', i * w - camX * HILLS, HILLS_Y, w + 1, HILLS_H, (i & 1) === 1)
  }
}

// --- pozadí: tytéž domy v dálce (poloviční, posouvají se pomaleji, v oparu) a odbočky do dálky ---
const FAR = 0.5, FAR_BASE = GROUND_Y - 50, FAR_ROAD = 50.5   // FAR_ROAD: bližší chodník vzdálené ulice končí na GROUND_Y
const SIDE_W = 150
const SIDE_Y = FAR_BASE + FAR * (ROAD_Y + FAR_ROAD - GROUND_Y)    // kde odbočka vjíždí do vzdálené silnice
let far = [], sides = []
function farCity() {
  const solids = level.plats.filter(p => p.kind === 'solid')
  let r = 7 + s.di
  const rnd = () => (r = r * 16807 % 2147483647) / 2147483647
  far = []
  for (let x = -600, j = 0; x < solids.at(-1).x + 1500;) {
    while (j < solids.length - 1 && solids[j].x < x) j++
    const p = solids[Math.min(solids.length - 1, j + Math.floor(rnd() * 5))]   // dům z okolí: v centru bloky, na předměstí domky
    const k = 0.9 + rnd() * 0.6, h = Math.min(600, p.h * k), w = Math.min(420, p.w * h / p.h)
    far.push({ sprite: p.sprite, x, y: GROUND_Y - h, w, h, flip: rnd() < 0.5 })
    x += w + 30 + rnd() * 150
  }
  sides = []                             // odbočka v každé třetí dost široké mezeře mezi domy
  for (let i = 1, n = 0; i < solids.length; i++) {
    const a = solids[i - 1].x + solids[i - 1].w, b = solids[i].x
    if (b - a >= SIDE_W + 20 && n++ % 3 === 0) sides.push((a + b - SIDE_W) / 2)
  }
}

function drawFar(camX) {
  const ox = (1 - FAR) * viewW / 2 - FAR * camX, a = -ox / FAR, b = (viewW - ox) / FAR
  ctx.setTransform(scale * FAR, 0, 0, scale * FAR, scale * ox, scale * (FAR_BASE - FAR * GROUND_Y))
  for (const p of far) if (p.x + p.w > a && p.x < b) sprite(p.sprite, p.x, p.y, p.w, p.h, p.flip)
  drawRoad(a, b, FAR_ROAD)               // vzdálená ulice
}

// Odbočka (synova kresba) vede z hlavní silnice přes oba chodníky do vzdálené silnice, rovně jako synovy kresby.
// Část za GROUND_Y patří k pozadí (kreslí se před oparem), část přes hlavní chodník až po něm.
// Okraje jsou obrubníky – tam chodníky končí.
function drawSide(camX, x, near) {
  const l = x - camX
  if (l > viewW || l + SIDE_W < 0) return
  const img = IMG.road_side, H = ROAD_Y + 1 - SIDE_Y, ya = near ? GROUND_Y : SIDE_Y, yb = near ? ROAD_Y + 1 : GROUND_Y
  const N = Math.ceil((yb - ya) / 1.5), dy = (yb - ya) / N
  for (let i = 0; i < N; i++) {
    const y = ya + dy * i
    ctx.globalAlpha = Math.min(1, (y - SIDE_Y + 1) / 5)   // nahoře se plynule slévá se vzdálenou silnicí
    ctx.drawImage(img, 0, img.height * (y - SIDE_Y) / H, img.width, img.height * dy / H, l, y, SIDE_W, dy + 0.5)
  }
  ctx.globalAlpha = 1
  ctx.strokeStyle = '#262626'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(l, ya); ctx.lineTo(l, yb)
  ctx.moveTo(l + SIDE_W, ya); ctx.lineTo(l + SIDE_W, yb)
  ctx.stroke()
}

// Ukazatel cesty (nakreslený, výplň fixou): jak daleko je vedoucí kočka od startu k dodávce; čárky = začátky částí.
const BAR_M = 8 / 800                    // okraj obrysu v obrázcích bar_empty / bar_full
function drawProgress() {
  const x0 = level.plats[level.parts[0].plat].x, x1 = level.plats[level.van].x
  const at = x => BAR_M + (1 - 2 * BAR_M) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0)))
  const w = Math.min(420, viewW * 0.36), h = w * aspect('bar_empty'), x = (viewW - w) / 2, y = 20 + safeTop
  const k = at(s.L.x), full = IMG.bar_full
  sprite('bar_empty', x, y, w, h)
  ctx.drawImage(full, 0, 0, full.width * k, full.height, x, y, w * k, h)
  ctx.strokeStyle = '#262626'
  ctx.lineWidth = 2
  ctx.beginPath()
  for (const p of level.parts.slice(1)) {
    const px = x + w * at(p.x)
    ctx.moveTo(px, y + h * 0.3); ctx.lineTo(px, y + h * 0.7)
  }
  ctx.stroke()
  const vw = h * 2.2
  sprite('van', x + w + 6, y + h - vw * aspect('van'), vw, vw * aspect('van'))
  const cw = h * 1.6
  sprite('cat_grey', x + w * k - cw * 0.7, y + h / 2 - cw * aspect('cat_grey') * 0.6, cw, cw * aspect('cat_grey'))
}

function drawLine(p) {
  ctx.strokeStyle = '#555'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(p.x0, p.y0)
  ctx.quadraticCurveTo((p.x0 + p.x2) / 2, p.y1, p.x2, p.y2)
  ctx.stroke()
  for (const c of p.clothes) {
    const t = c.t, y = (1 - t) * (1 - t) * p.y0 + 2 * t * (1 - t) * p.y1 + t * t * p.y2
    const w = c.sprite === 'tshirt' ? 56 : 24, h = w * aspect(c.sprite)
    sprite(c.sprite, p.x0 + t * (p.x2 - p.x0) - w / 2, y - 6, w, h)
  }
}

function draw() {
  const camX = s.L.x - viewW * 0.35, x1 = camX + viewW
  const vis = (a, b) => b > camX - 60 && a < x1 + 60
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, cv.width, cv.height)
  ctx.imageSmoothingQuality = 'high'
  const sky = ctx.createLinearGradient(0, 0, 0, cv.height)
  sky.addColorStop(0, '#7cc8f5')
  sky.addColorStop(1, '#e4f5ff')
  // Pozadí odzadu dopředu. Opar (barva oblohy) jde jen přes to, co už je nakreslené (source-atop);
  // obloha fixou a slunce se pak dokreslí až za to (destination-over), aby je opar nezakryl.
  const haze = a => {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'source-atop'
    ctx.globalAlpha = a
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, cv.width, GROUND_Y * scale)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  drawHills(camX)
  haze(0.25)                             // kopce jsou ještě dál než domy: opar navíc
  drawFar(camX)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  for (const x of sides) drawSide(camX, x, false)
  haze(0.55)
  ctx.globalCompositeOperation = 'destination-over'
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  sprite('sun', viewW * 0.3 - 75, 95, 150, 150 * aspect('sun'))
  if (SKY.naturalWidth) {                // obloha vybarvená fixou, dílky za sebou
    const w = VIEW_H * SKY.width / SKY.height
    for (let x = 0; x < viewW; x += w) ctx.drawImage(SKY, x, 0, w + 1, VIEW_H)
  } else {
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, viewW, VIEW_H)
  }
  ctx.globalCompositeOperation = 'source-over'

  ctx.setTransform(scale, 0, 0, scale, -camX * scale, 0)
  for (const p of level.plats) if (p.kind === 'solid' && vis(p.x, p.x + p.w)) sprite(p.sprite, p.x, p.y, p.w, p.h, p.flip)
  for (const p of level.plats) if (p.kind === 'line' && vis(p.x0, p.x2)) drawLine(p)
  drawRoad(camX - 10, x1 + 10)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  for (const x of sides) drawSide(camX, x, true)
  ctx.setTransform(scale, 0, 0, scale, -camX * scale, 0)

  const dw = 130
  level.dogs.forEach((g, i) => {
    const x = dogX(g, s.t), n = i % 2 ? 'dog2' : 'dog', dh = dw * aspect(n)   // psi se střídají s čoklem
    if (!vis(x - dw, x + dw)) return
    const since = s.t - fx.bite, hop = i === fx.biteDog && since < 1 ? Math.abs(Math.sin(since * 10)) * 30 : 0
    sprite(n, x - dw / 2, DOG_BASE - dh - hop, dw, dh, Math.cos(s.t * g.w + g.ph) < 0)
  })
  if (fx.end) drawEndCats(level.plats[level.van])
  if (s.t < INTRO) {                    // úvod: dodávka s pamlsky ujíždí kočkám
    const v = level.plats[level.van], k = Math.max(0, s.t - 0.6)
    sprite('van', s.L.x + 140 + 220 * k * k, v.y, v.w, v.h)
  }
  for (const p of level.plats) {
    if (p.kind !== 'car' && p.kind !== 'van') continue
    const [dx, dy] = p.kind === 'van' && fx.end ? vanShift() : [0, 0]
    const x = platX(s, p) + dx
    if (vis(x, x + p.w)) sprite(p.sprite, x, p.y + dy, p.w, p.h, p.flip)
  }

  const bw = 72, bh = bw * aspect('bird_milk')
  for (const b of s.birds) {
    if (b.mode !== 1 && b.mode !== 2) continue
    const flap = Math.sin(s.t * 18) * 3
    sprite('bird_milk', b.x - bw / 2, b.y - bh * 0.72 + flap, bw, bh, true, b.mode === 2 ? 0.52 : 1)
  }

  const cats = catPositions(s), blink = s.mode === 'ready' && s.t > INTRO && Math.sin(s.t * 30) > 0
  if (!fx.end) for (let i = 3; i >= 0; i--) drawCat(i, cats[i], blink ? 0.4 : 1)
  for (const p of fx.pops) {
    ctx.globalAlpha = Math.min(1, 1.2 - p.t)
    text('+1', p.x, p.y - p.t * 60, 40, '#ff6fa5')
    ctx.globalAlpha = 1
  }

  // --- HUD ---
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  const hw = 40, hh = hw * aspect('heart'), slots = Math.max(DIFFS[s.di].hearts, s.hearts)
  for (let i = 0; i < slots; i++) {
    ctx.globalAlpha = i < s.hearts ? 1 : 0.22
    ctx.drawImage(IMG.heart, 18 + i * (hw + 8), 14 + safeTop, hw, hh)
  }
  ctx.globalAlpha = 1
  drawProgress()
  if (fx.banner > 0) {
    ctx.globalAlpha = Math.min(1, fx.banner)
    text(`Část ${s.part + 1}: ${level.parts[s.part].name}`, viewW / 2, 108 + safeTop, 46, '#fff')   // pod ukazatelem cesty
    ctx.globalAlpha = 1
  }
  if (fx.flash > 0) {
    ctx.fillStyle = `rgba(255, 60, 60, ${fx.flash * 0.6})`
    ctx.fillRect(0, 0, viewW, VIEW_H)
  }
}
