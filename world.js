// Herní logika bez kreslení: stavba levelu a fyzika koček.
// Používá ji game.js (hra) i tools/check-levels.mjs (kontrola, že jde level dohrát).

export const VIEW_H = 720       // výška obrazovky v herních jednotkách
export const GROUND_Y = 600     // spodek domů = horní hrana chodníku
export const CAR_BASE = 650     // kola aut na silnici
export const FALL_Y = 655       // sem kočky spadnou
export const DOG_BASE = 640     // tlapky psů
export const CAT_SPACING = 62   // rozestup koček v řadě
export const MAX_HEARTS = 5

export const DIFFS = [
  { name: 'Lehká', speed: 250, gap: 0.5, dog: 0.15, birds: 4, hearts: 5 },
  { name: 'Střední', speed: 310, gap: 0.65, dog: 0.3, birds: 3, hearts: 3 },
  { name: 'Těžká', speed: 370, gap: 0.78, dog: 0.45, birds: 2, hearts: 3 },
  { name: 'Hustodémonsky krutopřísná', speed: 440, gap: 0.9, dog: 0.7, birds: 1, hearts: 2 },
]

const PARTS = [
  { name: 'Centrum', n: 28, roof: [240, 380], sprites: ['block', 'grey', 'block', 'house_red', 'house_blue'], stretch: [0.9, 1.35], line: 0.2, car: 0 },
  { name: 'Ulice', n: 22, roof: [400, 450], sprites: ['block', 'house_red', 'house_yellow', 'house_blue'], stretch: [1.1, 1.6], line: 0, car: 0.6 },
  { name: 'Předměstí', n: 28, roof: [320, 450], sprites: ['house_red', 'house_yellow', 'house_blue', 'house_family', 'tree', 'tree'], stretch: [0.9, 1.3], line: 0.2, car: 0 },
  { name: 'Cíl', n: 3, roof: [390, 430], sprites: ['house_yellow', 'house_red', 'house_blue'], stretch: [1, 1.3], line: 0, car: 0 },
]

const G = 2400, HOLD_G = 0.5, HOLD_MAX = 0.18, JUMP_V = 900, CUT_V = 350  // skok: držení = vyšší skok
const COYOTE = 0.1, BUFFER = 0.12      // tolerance: skok kousek po okraji / ťuknutí kousek před dopadem
const WALL = 30, MANTLE = 45, STEP_DOWN = 30, FRONT = 22, FOOT = 16
const LINE_BOOST = 1.5, BIRD_V = 90, BIRD_AHEAD = 800, DOG_REACH = 170

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Plný skok: za jak dlouho kočka klesne na `depth` pod místo odrazu (záporné = výš). 0 = nedoskočí.
function airTime(depth) {
  let y = 0, vy = -JUMP_V, top = 0
  for (let t = 0, dt = 1 / 240; t < 3; t += dt) {
    vy += (vy < 0 && t < HOLD_MAX ? G * HOLD_G : G) * dt
    y += vy * dt
    top = Math.min(top, y)
    if (vy > 0 && y >= depth) return top < depth ? t : 0
  }
  return 0
}
export const JUMP_PEAK = (() => { let y = 0, vy = -JUMP_V; for (let t = 0, dt = 1 / 240; vy < 0; t += dt) { vy += (t < HOLD_MAX ? G * HOLD_G : G) * dt; y += vy * dt } return -y })()

function profile(p, x, wx) {
  let u = (wx - x) / p.w
  if (u < 0 || u > 1) return null
  if (p.flip) u = 1 - u
  const a = p.top, f = u * (a.length - 1), i = Math.min(a.length - 2, Math.floor(f))
  const v = a[i] + (a[i + 1] - a[i]) * (f - i)
  return v > 0.97 ? null : p.y + v * p.h
}

export const platX = (s, p) => (p.kind === 'car' ? s.carX[p.car] : p.x)

export function topAt(level, s, i, wx) {
  const p = level.plats[i]
  if (p.kind === 'line') {
    if (wx < p.x0 || wx > p.x2) return null
    const t = (wx - p.x0) / (p.x2 - p.x0)
    return (1 - t) * (1 - t) * p.y0 + 2 * t * (1 - t) * p.y1 + t * t * p.y2
  }
  return profile(p, platX(s, p), wx)
}

function surfaceAt(level, s, wx, lines) {
  let y = null, i = -1
  for (let k = 0; k < level.plats.length; k++) {
    if (!lines && level.plats[k].kind === 'line') continue
    const t = topAt(level, s, k, wx)
    if (t !== null && (y === null || t < y)) { y = t; i = k }
  }
  return i < 0 ? null : { y, i }
}

export const dogX = (g, t) => g.x + g.amp * Math.sin(t * g.w + g.ph)

export function buildLevel(di, S) {
  const d = DIFFS[di], rnd = rng(1234 + di * 977)
  const R = (a, b) => a + rnd() * (b - a), pick = a => a[Math.floor(rnd() * a.length)]
  const plats = [], cars = [], dogs = [], birds = [], parts = []
  const reach = depth => d.speed * airTime(depth)

  const solid = (sprite, roofY, stretch, flip) => {
    const sp = S[sprite], h = GROUND_Y - roofY
    return { kind: 'solid', sprite, x: 0, y: roofY, h, w: clamp(h * sp.w / sp.h * stretch, 110, 360), flip, top: sp.top, stretch }
  }
  const edge = (p, right) => profile(p, p.x, right ? p.x + p.w - 3 : p.x + 3) ?? p.y
  const withLeftTop = (p, want) => solid(p.sprite, p.y + want - edge(p, false), p.stretch, p.flip)  // posune dům, aby levý okraj byl ve výšce `want`

  let prev = null, gaps = 0
  PARTS.forEach((P, pi) => {
    const first = plats.length
    for (let k = 0; k < P.n; k++) {
      const sprite = k === 0 ? P.sprites[0] : pick(P.sprites)
      let roofY = prev ? clamp(prev.y + R(-110, 110), ...P.roof) : 330
      if (sprite === 'tree') roofY = Math.max(roofY, 380)
      let p = solid(sprite, roofY, k === 0 ? P.stretch[1] * 1.3 : R(...P.stretch), rnd() < 0.5)
      if (k === 0) p.w = Math.max(p.w, START_W(d.speed))   // na startu části stojí všechny 4 kočky za sebou
      if (!prev) { plats.push(p); prev = p; parts.push({ name: P.name, x: 0, plat: 0 }); continue }

      const from = edge(prev, true), right = prev.x + prev.w
      if (edge(p, false) - from < -JUMP_PEAK * 0.7) p = withLeftTop(p, from - JUMP_PEAK * 0.7)
      const type = k === 0 || gaps < 3 ? 'easy' : rnd() < P.car ? 'car' : rnd() < P.line && from < 520 ? 'line' : 'jump'
      gaps++

      if (type === 'line') {  // prádelní šňůra přes širokou mezeru, kočky po ní kloužou
        p = withLeftTop(p, clamp(from + R(-40, 40), 250, 480))
        p.x = right + R(330, 460) * d.speed / 310
        const y0 = from + 36, y2 = edge(p, false) - 4
        const clothes = [0.3, 0.5, 0.7].map(t => ({ t: t + R(-0.06, 0.06), sprite: pick(['tshirt', 'sock_blue', 'sock_green']) }))
        plats.push({ kind: 'line', x0: right - 4, y0, x2: p.x + 4, y2, y1: Math.min(560, Math.max(y0, y2) + R(35, 70)), clothes })
      } else if (type === 'car') {  // auto (každé třetí autobus) jede po silnici: kočky na něj seskočí a z něj vyskočí na další střechu
        const sp = cars.length % 3 === 1 ? 'bus' : ['car', 'car_red', 'car_blue', 'car_yellow'][cars.length % 4]   // barva bez rnd(), levely se nemění
        const cw = sp === 'bus' ? 280 : 190, ch = cw * S[sp].h / S[sp].w, cy = CAR_BASE - ch, hood = cy + ch * (sp === 'bus' ? 0.12 : 0.45)
        const vx = (rnd() < 0.5 ? -1 : 1) * R(30, 60)
        const tAir = Math.sqrt(2 * Math.max(10, cy - from) / G)
        const x0 = right + d.speed * tAir - vx * tAir - 70         // kočka dopadne 70 od zadku auta
        const front = x0 + vx * (tAir + (cw - FRONT - 70) / d.speed) + cw
        // z auta musí stačit i krátké ťuknutí: když je střecha moc vysoko, místo domu je nízká garáž
        if (edge(p, false) - hood < -JUMP_PEAK * 0.45) p = withLeftTop(solid('garage', p.y, p.stretch, p.flip), hood - JUMP_PEAK * 0.45)
        p.x = front + Math.max(40, d.gap * reach(edge(p, false) - hood))
        cars.push({ plat: plats.length, x0, vx, tieX: right })
        plats.push({ kind: 'car', sprite: sp, car: cars.length - 1, x: x0, y: cy, w: cw, h: ch, flip: vx < 0, top: S[sp].top })
      } else {
        const f = type === 'easy' ? d.gap * 0.7 : d.gap * R(0.85, 1)
        p.x = right + Math.max(50, f * reach(edge(p, false) - from))
      }
      if (type !== 'line' && gaps > 3 && rnd() < d.dog) {
        const w = p.x - right
        dogs.push({ x: right + w / 2, amp: Math.max(30, w / 2), w: R(0.6, 1.1), ph: R(0, 6.28) })
      }
      plats.push(p)
      prev = p
      if (k === 0) parts.push({ name: P.name, x: p.x, plat: plats.length - 1 })
    }
    if (pi === PARTS.length - 1) return
    const part = parts[pi], end = prev.x + prev.w
    for (let j = 0; j < d.birds; j++) {  // ptáci s mlékem
      const meet = part.x + (j + 0.6) / d.birds * (end - part.x)
      const near = plats.slice(first).filter(q => q.kind === 'solid' && q.x < meet + 150 && q.x + q.w > meet - 150)
      const top = near.length ? Math.min(...near.map(q => q.y)) : 420
      birds.push({ trigger: meet - BIRD_AHEAD * d.speed / (d.speed + BIRD_V), y: clamp(top - R(130, 185), 110, 470) })
    }
  })
  const vw = 280, vh = vw * S.van.h / S.van.w
  plats.push({ kind: 'van', sprite: 'van', x: prev.x + prev.w + 30, y: CAR_BASE + 6 - vh, w: vw, h: vh, flip: false, top: S.van.top })
  return { plats, cars, dogs, birds, parts, van: plats.length - 1 }
}

export function newState(level, di) {
  const s = {
    di, t: 0, mode: 'ready', timer: 1, hearts: DIFFS[di].hearts, part: 0, safe: 0, dist: 0, hist: [], events: [],
    L: { x: 0, y: 0, vy: 0, grounded: true, on: 0, coyote: 0, buffer: 0, held: false, holdT: 0, rot: 0 },
    carX: level.cars.map(c => c.x0), carFree: level.cars.map(() => false),
    birds: level.birds.map(b => ({ mode: 0, x: 0, y: b.y, t: 0, caught: false })),
  }
  placeAt(level, s, level.parts[0].plat)
  return s
}

// vedoucí kočka stojí tak, aby se za ni na střechu vešly ostatní (na úzké se namačkají) a před ní zbyl rozběh
const BACK = 3 * CAT_SPACING + 35, RUNWAY = 0.45   // s
const START_W = speed => BACK + RUNWAY * speed

function placeAt(level, s, i) {
  const p = level.plats[i], L = s.L
  L.x = p.x + Math.max(p.w * 0.2, Math.min(BACK, p.w - RUNWAY * DIFFS[s.di].speed))
  L.y = topAt(level, s, i, L.x) ?? p.y
  Object.assign(L, { vy: 0, grounded: true, on: i, coyote: 0, buffer: 0, held: false, rot: 0 })
  const x0 = Math.min(L.x, Math.max(p.x + 35, L.x - 3 * CAT_SPACING))
  s.hist = [3, 2, 1, 0].map(k => {
    const x = L.x - (L.x - x0) * k / 3
    return { x, y: topAt(level, s, i, x) ?? L.y, r: 0, g: true, d: s.dist - k * CAT_SPACING }
  })
  level.cars.forEach((c, k) => { if (c.tieX > L.x) s.carFree[k] = false })
  updateCars(level, s, 0)
  level.birds.forEach((b, k) => { if (!s.birds[k].caught && b.trigger > L.x) s.birds[k].mode = 0 })
  s.mode = 'ready'
  s.timer = 0.8
}

export function restartPart(level, s) {
  const part = level.parts[s.part]
  s.hearts = DIFFS[s.di].hearts
  level.birds.forEach((b, k) => { if (b.trigger >= part.x) s.birds[k] = { mode: 0, x: 0, y: b.y, t: 0, caught: false } })
  s.safe = part.plat
  placeAt(level, s, part.plat)
}

// Auto stojí "přivázané" ke kočce, dokud k němu nedoběhne – tak je vždy tam, kde má být, i po pádu.
function updateCars(level, s, dt) {
  const v = DIFFS[s.di].speed
  level.cars.forEach((c, k) => {
    if (!s.carFree[k] && s.L.x >= c.tieX) s.carFree[k] = true
    s.carX[k] = s.carFree[k] ? s.carX[k] + c.vx * dt : c.x0 + c.vx * (s.L.x - c.tieX) / v
  })
}

export function catPositions(s) {
  const h = s.hist, out = [{ x: s.L.x, y: s.L.y, r: s.L.rot, g: s.L.grounded, d: s.dist }]
  for (let i = 1; i < 4; i++) {
    const d = s.dist - i * CAT_SPACING
    let j = h.length - 1
    while (j > 0 && h[j - 1].d > d) j--
    if (j === 0 || d >= h[h.length - 1].d) { out.push(d >= h[h.length - 1].d ? h[h.length - 1] : h[0]); continue }
    const a = h[j - 1], b = h[j], k = (d - a.d) / (b.d - a.d)
    out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, r: a.r + (b.r - a.r) * k, g: a.g && b.g, d })
  }
  return out
}

export function step(level, s, input, dt) {
  const ev = s.events, d = DIFFS[s.di], L = s.L
  s.t += dt
  if (s.mode === 'fall') s.dist = Math.min(s.dist + d.speed * dt, s.hist[s.hist.length - 1].d + 3 * CAT_SPACING)
  if (s.mode === 'ready' || s.mode === 'fall') {
    if ((s.timer -= dt) > 0) return
    if (s.mode === 'ready') s.mode = 'run'
    else if (s.hearts <= 0) { s.mode = 'over'; ev.push('over') }
    else { placeAt(level, s, s.safe); ev.push('respawn') }
    return
  }
  if (s.mode !== 'run') return

  updateCars(level, s, dt)
  const land = i => {
    L.grounded = true; L.vy = 0; L.held = false; L.on = i
    const k = level.plats[i].kind
    if (k === 'solid') s.safe = i
    if (k === 'van') { s.mode = 'won'; ev.push('win') }
  }

  if (input.pressed) L.buffer = BUFFER
  if (L.buffer > 0 && (L.grounded || L.coyote > 0)) {
    Object.assign(L, { vy: -JUMP_V, grounded: false, coyote: 0, buffer: 0, held: true, holdT: 0 })
    ev.push('jump')
  }
  L.buffer -= dt
  if (L.held && !input.holding) { L.held = false; if (L.vy < -CUT_V) L.vy = -CUT_V }

  // vodorovně: běh, náraz do zdi, vyšplhání na hranu
  const on = L.grounded ? level.plats[L.on] : null
  let vx = d.speed
  if (on?.kind === 'line') vx *= LINE_BOOST
  if (on?.kind === 'car') vx += level.cars[on.car].vx
  let nx = L.x + vx * dt
  const wall = surfaceAt(level, s, nx + FRONT, false)
  if (wall && level.plats[wall.i].kind === 'van') { L.x = nx; land(wall.i); return }
  if (wall && wall.y < L.y - WALL) {
    if (wall.y >= L.y - MANTLE) { nx += FRONT; L.y = wall.y; land(wall.i) }
    else nx = L.x
  }
  L.x = nx

  // svisle: chůze po střeše, pád, dopad
  if (L.grounded) {
    const sf = surfaceAt(level, s, L.x, true)
    if (sf && sf.y > L.y - WALL && sf.y < L.y + STEP_DOWN) { L.y = sf.y; land(sf.i) }
    else { L.grounded = false; L.coyote = COYOTE; L.vy = 0 }
  }
  if (!L.grounded) {
    if (L.held) L.holdT += dt
    L.vy += (L.held && L.vy < 0 && L.holdT < HOLD_MAX ? G * HOLD_G : G) * dt
    const py = L.y
    L.y += L.vy * dt
    L.coyote -= dt
    if (L.vy >= 0) {
      let best = null
      for (const fx of [L.x - FOOT, L.x, L.x + FOOT]) {
        for (let i = 0; i < level.plats.length; i++) {
          const t = topAt(level, s, i, fx)
          if (t !== null && py <= t + 2 && L.y >= t && (!best || t < best.y)) best = { y: t, i }
        }
      }
      if (best) { L.y = best.y; land(best.i); ev.push('land') }
    }
  }
  if (s.mode === 'won') return

  if (L.y >= FALL_Y) {
    const dog = level.dogs.some(g => Math.abs(dogX(g, s.t) - L.x) < DOG_REACH)
    s.hearts = Math.max(0, s.hearts - (dog ? 2 : 1))
    L.y = FALL_Y
    s.mode = 'fall'
    s.timer = 1
    ev.push(dog ? 'bite' : 'fall')
  }

  while (s.part + 1 < level.parts.length && L.x >= level.parts[s.part + 1].x) { s.part++; ev.push('part') }

  L.rot = L.grounded ? 0 : clamp(L.vy / 2200, -0.4, 0.4)
  const last = s.hist[s.hist.length - 1], moved = Math.hypot(L.x - last.x, L.y - last.y)
  if (moved > 1.5) { s.dist += moved; s.hist.push({ x: L.x, y: L.y, r: L.rot, g: L.grounded, d: s.dist }) }
  while (s.hist.length > 2 && s.hist[1].d < s.dist - 3 * CAT_SPACING - 20) s.hist.shift()

  const cats = catPositions(s)
  level.birds.forEach((b, k) => {
    const sb = s.birds[k]
    if (sb.mode === 0 && L.x >= b.trigger) Object.assign(sb, { mode: 1, x: L.x + BIRD_AHEAD, t: 0 })
    if (sb.mode === 1) {
      sb.t += dt
      sb.x -= BIRD_V * dt
      sb.y = b.y + Math.sin(sb.t * 3) * 14
      if (cats.some(c => Math.hypot(c.x - sb.x, c.y - 28 - sb.y) < 55)) {
        Object.assign(sb, { mode: 2, caught: true, t: 0 })
        s.hearts = Math.min(MAX_HEARTS, s.hearts + 1)
        ev.push('milk')
      } else if (sb.x < L.x - 900) sb.mode = 3
    } else if (sb.mode === 2) {
      sb.t += dt
      sb.x -= 160 * dt
      sb.y -= 220 * dt
      if (sb.t > 3) sb.mode = 3
    }
  })
}
