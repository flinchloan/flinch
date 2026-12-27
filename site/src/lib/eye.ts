import { clamp, still } from './util'
export type Mood = 'open' | 'wary' | 'flinch' | 'dead' | 'shut'
let uid = 0
/** The cuttlefish eye. Its W-shaped pupil is real anatomy, and it happens to look like a crash and a recovery. */
export const eyeSVG = (cls = '') => {
  const id = 'e' + uid++
  return `<svg class="eye ${cls}" viewBox="-52 -52 104 104" aria-hidden="true"><clipPath id="${id}"><circle r="42"/></clipPath>
<circle class="rim" r="50"/><g clip-path="url(#${id})"><circle class="iris" r="43"/><g class="pupil"><path d="M-27-8C-24 13-12 17-6 5-3-1 3-1 6 5 12 17 24 13 27-8"/></g>
<path class="lid top" d="M-60-70H60V-4Q0 12-60-4Z"/><path class="lid bot" d="M-60 70H60V4Q0 14-60 4Z"/></g><path class="cross" d="M-19-19 19 19M19-19-19 19"/></svg>`
}
export const setMood = (el: Element, m: Mood) => { if (el.getAttribute('data-mood') !== m) el.setAttribute('data-mood', m) }

type Watcher = { el: SVGSVGElement; pupil: SVGGElement; x: number; y: number; r: number; gx: number; gy: number; on: boolean }
const eyes: Watcher[] = []
const ptr = { x: innerWidth * 0.6, y: innerHeight * 0.4, t: -1e9 }
let running = false
const measure = () => eyes.forEach((e) => { const b = e.el.getBoundingClientRect(); e.x = b.left + b.width / 2 + scrollX; e.y = b.top + b.height / 2 + scrollY; e.r = b.width / 2; e.on = b.bottom > -80 && b.top < innerHeight + 80 })
/** Make eyes follow the pointer. On touch, or when nothing moves, they wander on their own. */
export function watch(els: Iterable<Element>) {
  for (const el of els) { const s = el as SVGSVGElement; eyes.push({ el: s, pupil: s.querySelector('.pupil')!, x: 0, y: 0, r: 0, gx: 0, gy: 0, on: true }) }
  measure()
  if (running || still) return
  running = true
  addEventListener('pointermove', (e) => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = performance.now() }, { passive: true })
  let last = 0
  const tick = (t: number) => {
    if (t - last > 220) { measure(); last = t }
    const idle = t - ptr.t > 2600
    eyes.forEach((e, i) => {
      if (!e.on) return
      let dx: number, dy: number
      if (idle) { const k = Math.floor(t / 1700 + i * 0.37); dx = Math.sin(k * 12.9898 + i) * 0.9; dy = Math.sin(k * 78.233 + i * 2) * 0.6 }
      else { const vx = ptr.x + scrollX - e.x, vy = ptr.y + scrollY - e.y, d = Math.hypot(vx, vy) || 1, m = clamp(d / (e.r * 3)); dx = (vx / d) * m; dy = (vy / d) * m }
      e.gx += (dx - e.gx) * 0.18; e.gy += (dy - e.gy) * 0.18
      e.pupil.setAttribute('transform', `translate(${(e.gx * 6).toFixed(1)} ${(e.gy * 8).toFixed(1)})`)
    })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
export const remeasure = measure
