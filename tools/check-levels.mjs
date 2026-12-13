// Ověří, že každá obtížnost jde dohrát: bot hraje ve skutečné fyzice hry (world.js).
// Spuštění: node tools/check-levels.mjs
import { readFileSync } from 'node:fs'
import { DIFFS, buildLevel, newState, step } from '../world.js'

const S = JSON.parse(readFileSync(new URL('../assets/sprites.json', import.meta.url)))
const DT = 1 / 120

// Počká `delay` kroků, skočí a drží `hold` kroků. Vrátí stav, když kočka stojí na jiné plošině (nebo vyhrála).
function trial(level, s0, delay, hold) {
  const s = structuredClone(s0), from = s.L.on
  for (let f = 0; f < 720; f++) {
    step(level, s, { pressed: f === delay, holding: f >= delay && f < delay + hold }, DT)
    s.events.length = 0
    if (s.mode === 'won') return s
    if (s.mode !== 'run') return null
    if (s.L.grounded && s.L.on !== from && f > Math.min(delay, 1e9)) return s
  }
  return null
}

function decide(level, s) {
  const idle = trial(level, s, Infinity, 0)
  if (idle) return idle
  const probe = structuredClone(s)
  let n = 0
  while (n < 720 && probe.mode === 'run' && (probe.L.grounded || probe.L.coyote > 0)) { step(level, probe, {}, DT); n++ }
  for (const hold of [40, 14, 4]) {
    for (let delay = n - 1; delay >= 0; delay -= 2) {
      const r = trial(level, s, delay, hold)
      if (r) return r
    }
  }
  return null
}

let fails = 0
for (let di = 0; di < DIFFS.length; di++) {
  const level = buildLevel(di, S)
  let s = newState(level, di)
  while (s.mode === 'ready') step(level, s, {}, DT)
  let next
  while (s.mode !== 'won' && (next = decide(level, s))) s = next
  const where = `x=${Math.round(s.L.x)}, část ${level.parts[s.part].name}`
  console.log(`${DIFFS[di].name.padEnd(26)} ${s.mode === 'won' ? 'OK' : 'NEJDE DOHRÁT u ' + where}  (${level.plats.length} plošin, ${level.cars.length} aut, ${level.dogs.length} psů, ${Math.round(s.t)} s)`)
  if (s.mode !== 'won') fails++
}
process.exit(fails ? 1 : 0)
