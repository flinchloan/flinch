import { common } from './common'
import { $, $$, clamp, lerp, usd, day, skin, loadPrices, still } from './lib/util'
import { eyeSVG, setMood, watch, type Mood } from './lib/eye'
import { Ink, burst } from './lib/ink'
import { wordmark } from './lib/wordmark'
import { runLoan, weeklyStarts, dateAt, indexAt, HOURS, RULES, type Mode, type Prices, type Run } from './lib/model'

common()

/* ---------- hero + poking ---------- */
const word = wordmark($('#mark'))
const tittle = $('.tittle')
watch($$('.tittle .eye'))
addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return
  const b = tittle.getBoundingClientRect(), dx = b.left + b.width / 2 - e.clientX, dy = b.top + b.height / 2 - e.clientY, d = Math.hypot(dx, dy) || 1
  tittle.style.setProperty('--dx', (dx / d) * 9 + '%'); tittle.style.setProperty('--dy', (dy / d) * 9 + '%')
  setMood(tittle.firstElementChild!, d < b.width * 0.95 ? 'flinch' : 'open')
}, { passive: true })
const lines = ['Rude.', 'Still have your bitcoin?', 'That’s how it feels when price does it.', 'We could do this all day.', 'Fine. Once more.', 'Go on. Poke it.']
let pokes = 0
function poke(btn: HTMLElement) {
  const eye = btn.firstElementChild!, b = btn.getBoundingClientRect()
  setMood(eye, 'flinch'); word.startle()
  burst(b.left + b.width / 2, b.top + b.height / 2, () => { setMood(eye, 'wary'); $('#pokeText').textContent = lines[pokes++ % lines.length] }, () => setMood(eye, 'open'))
}
tittle.addEventListener('click', () => poke(tittle))
const big = $('#pokeEye'); big.innerHTML = eyeSVG(); watch([big.firstElementChild!]); big.addEventListener('click', () => poke(big))

/* ---------- rate ---------- */
let flinchRate = RULES.nadoRate + RULES.fee
const amt = $<HTMLInputElement>('#amt')
const rate = () => {
  const n = +amt.value, k = n * RULES.krakenRate, f = n * flinchRate
  $('#amtOut').textContent = usd(n); $('#kCost').textContent = usd(k); $('#fCost').textContent = usd(f)
  $('#fLab').textContent = `Flinch, ${(flinchRate * 100).toFixed(2)}% a year`
  $('#fBar').style.setProperty('--w', clamp(f / k) * 100 + '%')
  $('#save').textContent = f < k ? `You’d keep ${usd(k - f)} a year.` : 'Right now Kraken is the cheaper one. We’d rather tell you.'
}
amt.addEventListener('input', rate); rate()
fetch('https://gateway.prod.nado.xyz/v2/apr').then((r) => r.json()).then((rows: { product_id: number; borrow_apr: number }[]) => {
  const apr = rows.find((r) => r.product_id === 0)?.borrow_apr
  if (!apr || !isFinite(apr)) return
  flinchRate = apr + RULES.fee; rate()
  $('#src').textContent = `Nado’s rate is ${(apr * 100).toFixed(2)}%, checked live just now, plus the 1% we plan to charge. Nado’s rate moves with demand. Kraken’s rate is from its 14 December 2026 launch.`
}).catch(() => {})

loadPrices().then((px) => { crash(px); shoal(px) }).catch(() => { $('#crash').hidden = true; $('#shoal').textContent = 'The price history didn’t load. Refresh to try again.' })

/* ---------- the crash, driven by scroll ---------- */
function crash(px: Prices) {
  const from = indexAt(px, '2026-10-09T03:00:00Z'), N = HOURS
  const K = runLoan(px, from, N, 0.6, 'kraken'), F = runLoan(px, from, N, 0.6, 'flinch')
  const hF = F.events[0].hour, hK = K.events[0].hour
  const L = $('#L'), R = $('#R')
  for (const h of [L, R]) $('.eyebox', h).outerHTML = eyeSVG()
  const eL = $('.eye', L), eR = $('.eye', R); watch([eL, eR])
  const ink = new Ink($<HTMLCanvasElement>('canvas', R)); ink.y = 0.47
  // scroll progress -> hour, with pauses where something happens
  const keys: [number, number][] = [[0, 0], [0.06, 0], [0.36, hF], [0.5, hF], [0.66, hK], [0.76, hK], [0.93, N - 1], [1, N - 1]]
  const hourAt = (p: number) => { for (let i = 1; i < keys.length; i++) if (p <= keys[i][0]) { const [a, x] = keys[i - 1], [b, y] = keys[i]; return Math.round(lerp(x, y, (p - a) / (b - a || 1))) } return N - 1 }
  const svg = $<SVGSVGElement>('.plot svg'), W = { w: 0, h: 0 }, top = 90000, bot = 42000
  const X = (h: number) => (h / (N - 1)) * (W.w - 64), Y = (v: number) => ((top - v) / (top - bot)) * W.h
  let clip: SVGRectElement, head: SVGCircleElement, marks: SVGGElement[] = []
  const layout = () => {
    const b = svg.getBoundingClientRect(); W.w = b.width; W.h = b.height
    let d = ''; for (let h = 0; h < N; h += 3) d += (h ? 'L' : 'M') + X(h).toFixed(1) + ' ' + Y(px.close[from + h]).toFixed(1)
    const line = (v: number, c: string, t: string) => `<line x1="0" x2="${X(N - 1)}" y1="${Y(v)}" y2="${Y(v)}" stroke="${c}" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round"/><text x="0" y="${Y(v) - 8}">${t}</text>`
    const flag = (h: number, v: number, c: string) => `<g class="flag"><circle cx="${X(h)}" cy="${Y(v)}" r="9" fill="${c}" stroke="#160a22" stroke-width="3"/></g>`
    svg.innerHTML = line(F.events[0].price, '#ffc629', 'Flinch') + line(K.events[0].price, '#f0431e', 'Liquidation') +
      `<clipPath id="rv"><rect x="-4" y="-20" height="${W.h + 40}" width="0"/></clipPath><path clip-path="url(#rv)" d="${d}" fill="none" stroke="#ffa9bc" stroke-width="3" stroke-linejoin="round"/><circle r="7" fill="#fff0f2"/>` + flag(hF, F.events[0].price, '#ffc629') + flag(hK, K.events[0].price, '#f0431e')
    clip = $('rect', svg); head = svg.querySelector(':scope > circle')!; marks = $$<SVGGElement>('.flag', svg)
  }
  const caps = [
    'Day one. Two identical loans, 60% borrowed.',
    'Bitcoin slides. The debt starts to look big next to the coin behind it.',
    'Debt reaches 78% of the bitcoin. The Flinch loan flinches and opens a short.',
    'Now each dollar the coin loses, the short gains back. The other loan has no such luck.',
    'The Kraken-style loan hits 87%. Its bitcoin gets sold off, with a 5% penalty.',
    `Day 60. Same coin, same crash, ${usd(F.end - K.end)} apart.`,
  ]
  const say = (el: Element, t: string) => { if (el.textContent !== t) el.textContent = t }
  // the ink bursts on its own clock, so nobody can park the scroll halfway through it
  let g = 0, goal = 0, then = 0, flowing = false
  const spill = () => {
    ink.grow = 1 - (1 - g) ** 2; ink.x = innerWidth < 761 ? 0.8 : 0.5; ink.draw()
    R.classList.toggle('inky', g > 0.1); R.classList.toggle('under', g > 0.45)
  }
  const flow = (t: number) => {
    const dt = Math.min(50, t - (then || t)); then = t
    g = goal > g ? Math.min(goal, g + dt / 650) : Math.max(goal, g - dt / 420)
    spill(); flowing = g !== goal
    if (flowing) requestAnimationFrame(flow); else then = 0
  }
  const paint = () => {
    const box = $('#crash').getBoundingClientRect(), p = clamp(-box.top / (box.height - innerHeight)), h = hourAt(p)
    const price = px.close[from + h], shot = h >= hK && p >= 0.665, fl = h >= hF && p >= 0.37
    say($('.date'), day(dateAt(px, from + h))); say($('#btc'), usd(price))
    say($('.num', L), usd(K.kept[h])); say($('.num', R), usd(F.kept[h]))
    const lt = 0.6 + (K.debt / price - 0.6), sk = skin(shot ? 1 : lt), sr = skin(fl ? 0.78 : lt)
    L.style.background = sk; L.style.setProperty('--skin', sk); R.style.background = sr; R.style.setProperty('--skin', sr)
    const mood: Mood = lt > 0.7 ? 'wary' : 'open'
    setMood(eL, shot ? 'dead' : mood); say($('.mood', L), shot ? 'Liquidated' : lt > 0.76 ? 'Panicking' : lt > 0.68 ? 'Nervous' : 'Calm')
    setMood(eR, fl ? (p < 0.47 ? 'flinch' : p > 0.9 ? 'open' : 'wary') : mood); say($('.mood', R), fl ? (p > 0.9 ? 'Calm again' : 'Flinched') : lt > 0.68 ? 'Nervous' : 'Calm')
    goal = fl ? 1 : 0
    if (still) { g = goal; spill() } else if (g !== goal && !flowing) { flowing = true; requestAnimationFrame(flow) }
    say($('.cap'), caps[p < 0.06 ? 0 : p < 0.37 ? 1 : p < 0.5 ? 2 : p < 0.665 ? 3 : p < 0.9 ? 4 : 5])
    clip.setAttribute('width', String(X(h) + 4)); head.setAttribute('cx', String(X(h))); head.setAttribute('cy', String(Y(price)))
    marks[0].style.opacity = fl ? '1' : '0'; marks[1].style.opacity = shot ? '1' : '0'
  }
  let q = 0
  const ask = () => { if (!q) q = requestAnimationFrame(() => { q = 0; paint() }) }
  layout(); paint(); addEventListener('scroll', ask, { passive: true }); addEventListener('resize', () => { layout(); paint() })
  document.fonts.ready.then(() => { layout(); paint() })
}

/* ---------- 102 loans ---------- */
function shoal(px: Prices) {
  const starts = weeklyStarts(px), modes: Mode[] = ['kraken', 'plain', 'flinch']
  const runs = Object.fromEntries(modes.map((m) => [m, starts.map((i) => runLoan(px, i, HOURS, 0.6, m))])) as Record<Mode, Run[]>
  const host = $('#shoal'), tip = $('#tip')
  host.innerHTML = starts.map((i) => { const iso = dateAt(px, i).toISOString().slice(0, 10); return `<a href="/replay/?d=${iso}&b=60">${eyeSVG()}</a>` }).join('')
  const as = $$<HTMLAnchorElement>('a', host), es = as.map((a) => a.firstElementChild!)
  watch(es)
  let mode: Mode = 'kraken'
  const fate = (r: Run): Mood => (r.liquidated ? 'dead' : r.events.length ? 'flinch' : 'open')
  const words = (r: Run) => (r.liquidated ? 'Liquidated' : r.events.length ? 'Flinched' : 'Nothing happened')
  const show = () => {
    const rs = runs[mode], n = rs.filter((r) => r.liquidated).length
    rs.forEach((r, i) => { const go = () => setMood(es[i], fate(r)); still ? go() : setTimeout(go, (i % 17) * 16 + Math.floor(i / 17) * 26); as[i].setAttribute('aria-label', `${day(dateAt(px, starts[i]))}: ${words(r)}. Kept ${Math.round((100 * r.end) / r.p0)}%.`) })
    $('#dead').textContent = String(n); $('#deadline').textContent = 'of 102 loans got liquidated.' + (mode === 'flinch' ? ` ${rs.filter((r) => r.events.length).length} flinched.` : '')
    $('#key').innerHTML = [['open', 'Rode it out'], ...(mode === 'flinch' ? [['flinch', 'Flinched']] : []), ...(n ? [['dead', 'Liquidated']] : [])].map(([m, t]) => `<span>${eyeSVG()}${t}</span>`.replace('class="eye ', `data-mood="${m}" class="eye `)).join('')
  }
  $$<HTMLInputElement>('input[name=mode]').forEach((i) => i.addEventListener('change', () => { mode = i.value as Mode; show() }))
  show()
  const over = (i: number, x: number, y: number) => {
    const r = runs[mode][i]; tip.innerHTML = `<b>${day(dateAt(px, starts[i]))}</b><br>${words(r)}. Ended with ${Math.round((100 * r.end) / r.p0)}% of the starting value.`
    tip.style.left = clamp(x + 18, 10, innerWidth - 290) + 'px'; tip.style.top = clamp(y + 18, 10, innerHeight - 110) + 'px'; tip.classList.add('on')
  }
  as.forEach((a, i) => { a.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && over(i, e.clientX, e.clientY)); a.addEventListener('focus', () => { const b = a.getBoundingClientRect(); if (a.matches(':focus-visible')) over(i, b.right, b.bottom) }); for (const ev of ['pointerleave', 'blur']) a.addEventListener(ev, () => tip.classList.remove('on')) })
}
