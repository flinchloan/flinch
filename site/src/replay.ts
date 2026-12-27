import { common } from './common'
import { $, clamp, usd, day, loadPrices } from './lib/util'
import { eyeSVG, setMood, watch } from './lib/eye'
import { runLoan, dateAt, HOURS, type Prices, type Run } from './lib/model'
common()
const C = { kraken: '#f0431e', ours: '#ffa9bc' }
loadPrices().then(start).catch(() => { $('#verdict').textContent = 'The price history didn’t load. Refresh to try again.' })

function start(px: Prices) {
  const d = $<HTMLInputElement>('#d'), b = $<HTMLInputElement>('#b'), r = $<HTMLInputElement>('#r'), q = new URLSearchParams(location.search)
  // loans start at 7am UTC, like the 102 on the home page. ?h= picks another hour, which the home page's story uses.
  const first = Math.floor(px.start / 86400), last = first + Math.floor((px.close.length - HOURS - 1) / 24), base = (px.start % 86400) / 3600
  const hq = q.get('h') ?? (q.get('d') ? null : '3')
  let shift = hq !== null && /^\d{1,2}$/.test(hq) && +hq < 24 ? +hq - base : 0
  const idx = (n: number) => clamp(n * 24 + shift, 0, px.close.length - HOURS - 1)
  d.max = String(last - first)
  const want = Date.parse((q.get('d') || '2026-10-09') + 'T00:00:00Z') / 86400000
  d.value = String(clamp((isFinite(want) ? want : last) - first, 0, last - first)); b.value = String(clamp(Number(q.get('b')) || 60, 30, 80)); r.checked = q.get('r') !== '0'
  $('#rEye').innerHTML = eyeSVG(); const eye = $('#rEye .eye'); watch([eye])
  const svg = $<SVGSVGElement>('#chart svg'), tip = $('#tip'), mobile = () => innerWidth < 761
  let K!: Run, F!: Run, from = 0, geo = { w: 0, h: 0, l: 62, r: 150, lo: 0, hi: 0 }
  const X = (h: number) => geo.l + (h / (HOURS - 1)) * (geo.w - geo.l - geo.r), Y = (v: number) => ((geo.hi - v) / (geo.hi - geo.lo)) * (geo.h - 34) + 4

  const draw = () => {
    from = idx(+d.value); const borrow = +b.value / 100
    K = runLoan(px, from, HOURS, borrow, 'kraken'); F = runLoan(px, from, HOURS, borrow, r.checked ? 'flinch' : 'plain')
    const flinches = F.events.filter((e) => e.type === 'flinch').length, name = r.checked ? 'Flinch' : 'Nado, no reflex'
    $('#dOut').textContent = day(dateAt(px, from)); $('#bOut').textContent = `${b.value}%, ${usd(F.debt)}`
    $('#rOut').textContent = r.checked ? 'Reflex is on' : 'Reflex is off'; setMood(eye, F.liquidated ? 'dead' : !r.checked ? 'shut' : flinches ? 'flinch' : 'open')
    const gap = F.end - K.end, more = Math.abs(gap) < 25 ? 'and it made no real difference.' : gap > 0 ? `and you’d keep ${usd(gap)} more than on a Kraken-style loan.` : `and you’d end ${usd(-gap)} worse off than on a Kraken-style loan.`
    $('#verdict').textContent = F.liquidated ? `Liquidated anyway, ${more}` : flinches ? `It flinched, ${more}` : K.liquidated ? `Rode it out, ${more}` : r.checked ? `Never needed to flinch, ${more}` : `Nothing broke, ${more}`
    const card = (c: string, t: string, v: string, s: string) => `<div><span><i class="dot" style="--c:${c}"></i>${t}</span><span class="num">${v}</span><span class="small">${s}</span></div>`
    const pct = (x: Run) => `${Math.round((100 * x.end) / x.p0)}% of what you started with.`
    $('#res').innerHTML = card(C.kraken, 'Kraken-style loan', usd(K.end), pct(K) + (K.liquidated ? ` First liquidated on ${day(dateAt(px, from + K.events[0].hour), false)}.` : '')) + card(C.ours, name, usd(F.end), pct(F) + (flinches ? ` First flinched on ${day(dateAt(px, from + F.events[0].hour), false)}.` : '')) + card('var(--foam)', 'Bitcoin itself', `${px.close[from + HOURS - 1] >= F.p0 ? '+' : '−'}${Math.abs(Math.round(100 * (px.close[from + HOURS - 1] / F.p0 - 1)))}%`, `From ${usd(F.p0)} to ${usd(px.close[from + HOURS - 1])}.`)
    plot(name)
    $('#tbl').innerHTML = `<thead><tr><th>Date</th><th>Bitcoin</th><th>Kraken-style</th><th>${name}</th></tr></thead><tbody>` + Array.from({ length: 13 }, (_, i) => Math.min(HOURS - 1, i * 120)).map((h) => `<tr><td>${day(dateAt(px, from + h))}</td><td>${usd(px.close[from + h])}</td><td>${usd(K.kept[h])}</td><td>${usd(F.kept[h])}</td></tr>`).join('') + '</tbody>'
    history.replaceState(null, '', `?d=${dateAt(px, from).toISOString().slice(0, 10)}&b=${b.value}${shift ? '&h=' + (base + shift) : ''}${r.checked ? '' : '&r=0'}`)
  }
  const plot = (name: string) => {
    const bx = svg.getBoundingClientRect(), all = [...K.kept, ...F.kept]; const lo = Math.min(...all), hi = Math.max(...all), step = [1000, 2000, 5000, 10000, 20000].find((s) => (hi - lo) / s < 5.5) || 25000
    geo = { w: bx.width, h: bx.height, l: 58, r: mobile() ? 14 : 150, lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step }
    const path = (a: number[]) => { let s = ''; for (let h = 0; h < HOURS; h += 2) s += (h ? 'L' : 'M') + X(h).toFixed(1) + ' ' + Y(a[h]).toFixed(1); return s }
    let g = ''; for (let v = geo.lo; v <= geo.hi; v += step) g += `<line x1="${geo.l}" x2="${geo.w - geo.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#4a3557" stroke-width="1"/><text class="mut" x="0" y="${Y(v) + 5}">$${v / 1000}K</text>`
    for (const n of mobile() ? [0, 30, 59] : [0, 15, 30, 45, 59]) g += `<text class="mut" text-anchor="${n === 0 ? 'start' : n === 59 ? 'end' : 'middle'}" x="${X(n * 24)}" y="${geo.h - 2}">${dateAt(px, from + n * 24).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</text>`
    let y1 = Y(K.end) + 5, y2 = Y(F.end) + 5; if (Math.abs(y1 - y2) < 20) { const m = (y1 + y2) / 2, s = y1 > y2 ? 1 : -1; y1 = m + s * 10; y2 = m - s * 10 }
    const dot = (h: number, v: number, c: string) => `<circle cx="${X(h)}" cy="${Y(v)}" r="7" fill="${c}" stroke="#160a22" stroke-width="3"/>`
    const k0 = K.events[0]
    svg.innerHTML = g + `<path d="${path(K.kept)}" fill="none" stroke="${C.kraken}" stroke-width="2.5" stroke-linejoin="round"/><path d="${path(F.kept)}" fill="none" stroke="${C.ours}" stroke-width="3" stroke-linejoin="round"/>` + (k0 ? dot(k0.hour, K.kept[k0.hour], C.kraken) : '') + F.events.map((e) => dot(e.hour, F.kept[e.hour], e.type === 'flinch' ? '#ffc629' : C.ours)).join('') +
      (mobile() ? '' : `<text x="${geo.w - geo.r + 12}" y="${y1}">Kraken-style</text><text x="${geo.w - geo.r + 12}" y="${y2}">${name}</text>`) + `<line id="cx" y1="0" y2="${geo.h - 28}" stroke="#fff0f2" stroke-width="1.5" opacity="0"/>`
  }
  const hover = (e: PointerEvent) => {
    const bx = svg.getBoundingClientRect(), h = Math.round(clamp((e.clientX - bx.left - geo.l) / (geo.w - geo.l - geo.r)) * (HOURS - 1)), cx = $('#cx', svg)
    cx.setAttribute('x1', String(X(h))); cx.setAttribute('x2', String(X(h))); cx.setAttribute('opacity', '.6')
    const ev = [...K.events.slice(0, 1).map((x) => ({ ...x, t: 'Kraken-style loan liquidated' })), ...F.events.map((x) => ({ ...x, t: x.type === 'flinch' ? 'Flinched' : 'Liquidated' }))].find((x) => Math.abs(x.hour - h) < 10)
    tip.innerHTML = `<b>${day(dateAt(px, from + h))}</b><br>Bitcoin ${usd(px.close[from + h])}<br><i class="dot" style="--c:${C.kraken}"></i>${usd(K.kept[h])}<br><i class="dot" style="--c:${C.ours}"></i>${usd(F.kept[h])}${ev ? `<br><b>${ev.t}</b>` : ''}`
    tip.style.left = clamp(e.clientX + 18, 10, innerWidth - 270) + 'px'; tip.style.top = clamp(e.clientY - 60, 10, innerHeight - 170) + 'px'; tip.classList.add('on')
  }
  const out = () => { tip.classList.remove('on'); $('#cx', svg)?.setAttribute('opacity', '0') }
  $('#chart').addEventListener('pointermove', hover); $('#chart').addEventListener('pointerdown', hover); $('#chart').addEventListener('pointerleave', out)
  let raf = 0; const ask = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw() }) }
  d.addEventListener('input', () => { shift = 0 })
  for (const i of [d, b, r]) i.addEventListener('input', ask)
  addEventListener('resize', ask); draw(); document.fonts.ready.then(draw)
}
