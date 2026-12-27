import { $$, still } from './lib/util'
import { setMood, eyeSVG, watch, type Mood } from './lib/eye'
/** Shared by every page: marks the current link, fills [data-eye] slots, and lets eyes blink now and then. */
export function common() {
  $$<HTMLAnchorElement>('.nav nav a').forEach((a) => { if (a.pathname === location.pathname) a.setAttribute('aria-current', 'page') })
  $$('[data-eye]').forEach((el) => { el.innerHTML = eyeSVG(); setMood(el.firstElementChild!, el.dataset.eye as never); watch([el.firstElementChild!]) })
  $$('.ledger ul').forEach((ul) => $$('li', ul).forEach((li) => { li.innerHTML = eyeSVG() + `<span>${li.innerHTML}</span>`; setMood(li.firstElementChild!, ul.dataset.mood as Mood) }))
  if (!still) setInterval(() => { const e = $$('.eye:not([data-mood=dead],[data-mood=flinch],[data-mood=shut])'); const x = e[Math.floor(Math.random() * e.length)]; if (!x) return; x.classList.add('blink'); setTimeout(() => x.classList.remove('blink'), 150) }, 900)
}
