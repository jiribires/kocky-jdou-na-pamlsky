// Ověří, že každá obtížnost jde dohrát: bot hraje ve skutečné fyzice hry (world.js).
// U každé mezery změří okno pro skok (jak dlouho skok vyjde) a hlídá, aby ho zvládl i člověk.
// Spuštění: node tools/check-levels.mjs
import { readFileSync } from 'node:fs'
import { DIFFS, buildLevel, newState, step } from '../world.js'

const S = JSON.parse(readFileSync(new URL('../assets/sprites.json', import.meta.url)))
const DT = 1 / 120
const MIN_WINDOW = 0.15                      // s: nejkratší chvíle, kdy musí skok vyjít
const HOLDS = { 'podržení': 40, 'ťuknutí': 12 }  // snímky držení (ťuknutí ≈ 0,1 s)

// Počká `delay` kroků, skočí a drží `hold` kroků. Vrátí stav, když kočka stojí na jiné plošině (nebo vyhrála).
function trial(level, s0, delay, hold) {
  const s = structuredClone(s0), from = s.L.on
  for (let f = 0; f < 720; f++) {
    step(level, s, { pressed: f === delay, holding: f >= delay && f < delay + hold }, DT)
    s.events.length = 0
    if (s.mode === 'won') return s
    if (s.mode !== 'run') return null
    if (s.L.grounded && s.L.on !== from) return s
  }
  return null
}

// Najde nejdelší souvislé okno odrazu (po 2 snímcích) a skočí doprostřed, jak by skákal člověk.
function decide(level, s) {
  const idle = trial(level, s, Infinity, 0)
  if (idle) return { next: idle, window: Infinity }
  const probe = structuredClone(s)
  let n = 0
  while (n < 720 && probe.mode === 'run' && (probe.L.grounded || probe.L.coyote > 0)) { step(level, probe, {}, DT); n++ }
  let best = null
  for (const [how, hold] of Object.entries(HOLDS)) {
    let run = 0
    for (let d = 0; d < n + 2; d += 2) {
      if (d < n && trial(level, s, d, hold)) run++
      else if (run) {
        if (!best || run > best.run) best = { run, d: d - run - (run & 1), hold, how }
        run = 0
      }
    }
  }
  if (!best) return null
  return { next: trial(level, s, best.d, best.hold), window: best.run * 2 * DT, how: best.how }
}

let fails = 0
for (let di = 0; di < DIFFS.length; di++) {
  const level = buildLevel(di, S)
  let s = newState(level, di)
  while (s.mode === 'ready') step(level, s, {}, DT)
  let r, tight = { window: Infinity }
  while (s.mode !== 'won' && (r = decide(level, s))) {
    if (r.window < tight.window) tight = { ...r, x: Math.round(s.L.x), part: level.parts[s.part].name }
    s = r.next
  }
  const where = `x=${Math.round(s.L.x)}, část ${level.parts[s.part].name}`
  const narrow = tight.window < MIN_WINDOW
  console.log(`${DIFFS[di].name.padEnd(26)} ${s.mode !== 'won' ? 'NEJDE DOHRÁT u ' + where : narrow ? 'MOC TĚSNÝ SKOK' : 'OK'}  (${level.plats.length} plošin, ${level.cars.length} aut, ${level.dogs.length} psů, ${Math.round(s.t)} s; nejtěsnější skok ${tight.window.toFixed(2)} s ${tight.how}, x=${tight.x}, ${tight.part})`)
  if (s.mode !== 'won' || narrow) fails++
}
process.exit(fails ? 1 : 0)
