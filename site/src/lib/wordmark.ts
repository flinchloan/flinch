import { clamp, still } from './util'
import { eyeSVG } from './eye'
type L = { el: HTMLElement; w: number[]; cur: number; vel: number; goal: number; cx: number }
const STOPS = [50, 75, 100, 125, 150]
const at = (l: L, wd: number) => { const i = clamp(Math.floor((wd - 50) / 25), 0, 3), f = (wd - STOPS[i]) / 25; return l.w[i] + (l.w[i + 1] - l.w[i]) * f }
/**
 * The word "flinch", set so it always fills its row. Letters near the pointer squash to a third of their width
 * and the others take up the slack, so the word recoils but never changes size.
 */
export function wordmark(host: HTMLElement) {
  const rows = ['flınch']
  // narrow screens start condensed, so the word can stand tall
  const calm = () => clamp(64 + (innerWidth - 390) * 0.075, 64, 112)
  host.innerHTML = rows.map((r) => `<span class="row">${[...r].map((c) => `<span class="ch${c === 'ı' ? ' i' : ''}">${c}${c === 'ı' ? `<button class="tittle" type="button" aria-label="Poke the eye">${eyeSVG()}</button>` : ''}</span>`).join('')}</span>`).join('')
  const lines = [...host.querySelectorAll<HTMLElement>('.row')].map((row) => ({ row, size: 100, ls: [...row.querySelectorAll<HTMLElement>('.ch')].map((el) => ({ el, w: [], cur: 110, vel: 0, goal: 110, cx: 0 }) as L) }))
  const ptr = { x: -1e5, y: -1e5 }
  let scare = 0, raf = 0
  const set = (l: L) => { l.el.style.fontVariationSettings = `"wdth" ${l.cur.toFixed(1)},"wght" 900` }
  const fit = () => lines.forEach((ln) => {
    ln.row.style.fontSize = '100px'
    ln.ls.forEach((l) => { l.w = STOPS.map((s) => { l.el.style.fontVariationSettings = `"wdth" ${s},"wght" 900`; return l.el.getBoundingClientRect().width / 100 }) })
    ln.size = host.clientWidth / ln.ls.reduce((a, l) => a + at(l, calm()), 0)
    ln.row.style.fontSize = ln.size + 'px'
    ln.ls.forEach((l) => { l.cur = l.goal = calm(); l.vel = 0; set(l) })
  })
  const frame = () => {
    raf = 0
    let moving = false
    const box = host.getBoundingClientRect()
    for (const ln of lines) {
      const total = host.clientWidth / ln.size
      const rb = ln.row.getBoundingClientRect(); let x = box.left
      const fear = ln.ls.map((l) => { const w = at(l, l.cur) * ln.size, cx = x + w / 2; x += w; const dx = (ptr.x - cx) / (ln.size * 0.62), dy = (ptr.y - (rb.top + rb.height / 2)) / (rb.height * 0.75); return Math.exp(-(dx * dx + dy * dy)) })
      // find the calm width that makes squashed + calm letters add up to the full row
      let lo = 50, hi = 260
      let nerve = 1.15
      const want = (base: number) => ln.ls.map((_, i) => clamp(base - fear[i] * (base - 50) * nerve - scare * 40 * (i % 2), 50, 150))
      const sum = (base: number) => want(base).reduce((a, g, i) => a + at(ln.ls[i], g), 0)
      // letters can only stretch so far: squash less when the rest can't fill the gap
      while (nerve > 0 && sum(hi) < total) nerve -= 0.05
      for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; sum(m) < total ? (lo = m) : (hi = m) }
      want(lo).forEach((g, i) => { const l = ln.ls[i]; l.goal = g; l.vel = (l.vel + (g - l.cur) * 0.2) * 0.68; l.cur = clamp(l.cur + l.vel, 50, 150); if (Math.abs(g - l.cur) > 0.15 || Math.abs(l.vel) > 0.15) moving = true; set(l) })
    }
    scare *= 0.86; if (scare > 0.01) moving = true; else scare = 0
    if (moving) kick()
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame) }
  document.fonts.load('900 100px Anybody').then(() => { fit(); host.classList.add('ready') })
  let wide = innerWidth
  addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; fit() } })
  if (!still) {
    addEventListener('pointermove', (e) => { ptr.x = e.clientX; ptr.y = e.clientY; if (host.getBoundingClientRect().bottom > 0) kick() }, { passive: true })
    addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') setTimeout(() => { ptr.x = ptr.y = -1e5; kick() }, 500) }, { passive: true })
    document.documentElement.addEventListener('pointerleave', () => { ptr.x = ptr.y = -1e5; kick() })
  }
  return { startle() { scare = 1; kick() } }
}
