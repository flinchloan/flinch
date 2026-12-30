import { parseEventLogs, zeroAddress, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { common } from './common'
import { eyeSVG, setMood, watch, type Mood } from './lib/eye'
import { $, $$, clamp, usd } from './lib/util'
import { allow, balance, call, chain, connect, FACTORY, FACTORY_ABI, findWallets, LOAN_ABI, me, net, plainError, pub, read, send, test, TOKEN_ABI } from './lib/chain'
import { arm, letGo, waitForKey } from './lib/reflex/arm.ts'
import { judge, readOrders, type State, type Verdict, type Waiting } from './lib/reflex/judge.ts'
import { accountId, BTC, market, position, USDT0, type Market, type Position } from './lib/reflex/nado.ts'
import { flinchPrice, listOrders, PLAN, type Pass } from './lib/reflex/plan.ts'

common()
const DOG = test ? 'https://watchdog-production-d72766fa.up.railway.app' : '' // no watchdog on the real network yet
const DOLLARS = test ? 'test dollars' : 'USDT0', MORE = test ? ' Get more from “Fill your pockets”.' : ''
const LEAST = 0.005, MOST = 0.5 // bitcoin. The contract may allow less
const CHANGE = 5 // dollars. Fetching less than this isn’t worth Nado’s $2
const MAX = 0.7, NADO = 0.97, REARM = 0.76 // letting go only re-arms if the reflex wouldn't fire again at once
const sats = (n: number) => BigInt(Math.round(n * 1e8)), cents = (n: number) => BigInt(Math.ceil(n * 100)) * 10_000n
const coin = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 5 }), pct = (n: number) => Math.round(n * 100) + '%'
const money = (n: number) => (n < 100 ? '$' + n.toFixed(2) : usd(n)), wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---- things this browser remembers ----
const store = {
  get: <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem('flinch:' + k)!) } catch { return null } },
  set: (k: string, v: unknown) => { try { localStorage.setItem('flinch:' + k, JSON.stringify(v)) } catch { /* private window: this visit only */ } },
  drop: (k: string) => { try { localStorage.removeItem('flinch:' + k) } catch { /* same */ } },
}
type Then = 'arm' | 'letgo' | 'close'
/** The one-time key is only stored so a refresh halfway through doesn't leave a loan without its reflex. */
function newKey(then: Then): PrivateKeyAccount { const pk = generatePrivateKey(), a = privateKeyToAccount(pk); store.set('key:' + a.address.toLowerCase(), { pk, then }); return a }
const dropKey = (a: Address) => store.drop('key:' + a.toLowerCase())

// ---- what we know ----
type View = { p: Position; v: Verdict; guard: Address; usd: number; btc: number; passes: boolean; space: number; fee: number }
type Dog = { at: number; loans: Record<string, { state: State; ltv: number; trigger?: number; expires?: number }> }
let eth = 0n, myBtc = 0, myUsd = 0, room = 0, m: Market | null = null, loans: Address[] = [], cur: Address | null = null, view: View | null = null, dog: Dog | null = null, busy = false, act = '', nadoRate = 0
const OURS = 0.01 // our 1% a year. The contract works it out; this is only for saying so
const orders = new Map<string, { at: number; list: Waiting[] | null }>(), views = new Map<string, View>()

async function pockets() {
  const who = me()
  const [e, b, u, l, r] = await Promise.all([pub.getBalance({ address: who }), balance(net.btc, who), balance(net.usdt0, who), read(FACTORY, FACTORY_ABI, 'loansOf', [who]) as Promise<Address[]>, read(FACTORY, FACTORY_ABI, 'room') as Promise<bigint>])
  eth = e; myBtc = Number(b) / 1e8; myUsd = Number(u) / 1e6; loans = [...l]; room = Number(r) / 1e8
}
async function look(loan: Address): Promise<View> {
  const [p, guard, u, b, top, used, fee] = await Promise.all([position(net, accountId(loan), m!.oracle), read(loan, LOAN_ABI, 'guard'), balance(net.usdt0, loan), balance(net.btc, loan), read(loan, LOAN_ABI, 'maxBitcoin') as Promise<bigint>, read(loan, LOAN_ABI, 'bitcoinIn') as Promise<bigint>, read(loan, LOAN_ABI, 'feeOwed') as Promise<bigint>])
  const pass = store.get<Pass>('pass:' + loan), had = orders.get(loan)
  if (pass && (!had || Date.now() - had.at > 12_000)) orders.set(loan, { at: Date.now(), list: await listOrders(net, pass).then(readOrders, () => null) })
  const list = orders.get(loan)?.list ?? null
  let v = judge(p, m!.oracle, list)
  const seen = dog?.loans[loan]
  if (guard === zeroAddress && v.state === 'unseen') v = { ...v, state: 'off' }
  else if (v.state === 'unseen' && seen && seen.state !== 'unseen') v = { ...v, state: seen.state, order: seen.trigger ? { digest: '', status: '', trigger: seen.trigger, size: p.btc, expires: seen.expires ?? 0, updated: 0 } : undefined }
  const out = { p, v, guard, usd: Number(u) / 1e6, btc: Number(b) / 1e8, passes: !!pass, space: Number(top - used) / 1e8, fee: Number(fee) / 1e6 }
  views.set(loan, out)
  return out
}
const done = (x?: View) => !!x && x.p.exists && x.p.btc < 1e-6 && x.p.cash < CHANGE && !x.usd && !x.btc
/** Bitcoin or dollars that have left Nado and haven't landed yet. For about two minutes no balance shows them, so this browser remembers. */
const dueTo = (loan: Address) => { const d = store.get<{ what: string; at: number }>('due:' + loan); return d && Date.now() - d.at < 86400_000 ? d : null }

let looking = false
async function refresh() {
  while (looking) await wait(100)
  looking = true
  try {
    [m] = await Promise.all([market(net), pockets()])
    if (!cur && loans.length) { // newest loan that isn't finished
      await Promise.all(loans.slice(-8).map(look))
      cur = [...loans].reverse().find((l) => !done(views.get(l)) || dueTo(l)) ?? null
    }
    view = cur ? await look(cur) : null
    net_ok(true)
  } catch (e) { console.warn(e); net_ok(false) } finally { looking = false }
  draw()
  if (cur && view && !busy) resume(cur, view.guard)
}
let fails = 0
const net_ok = (ok: boolean) => { fails = ok ? 0 : fails + 1 }
const askRate = () => fetch(new URL('/v2/apr', net.gateway), { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((rows: any[]) => { nadoRate = Number(rows.find((x) => x.product_id === USDT0)?.borrow_apr) || 0 }, () => {})
const askDog = async () => DOG && fetch(DOG + '/status', { signal: AbortSignal.timeout(6000) }).then((r) => r.json()).then((j) => { dog = { at: Date.now() - (j.now - j.checked), loans: j.loans } }, () => { if (dog && Date.now() - dog.at > 30_000) dog = null })

// ---- doing things ----
let step: (text: string) => void = () => {}
/** Shows a list of steps, ticking them off, and turns any error into a sentence. */
async function job(title: string, f: () => Promise<string | void>, retry?: () => void) {
  if (busy) return
  busy = true
  const box = $('#job'), list = $('ol', box), oops = $('.oops', box), again = $<HTMLButtonElement>('.btn', box)
  $('h2', box).textContent = title; list.innerHTML = ''; oops.hidden = again.hidden = true; box.hidden = false
  const settle = (mood: Mood) => { const e = $('li:last-child .eye', list); if (e) setMood(e, mood) }
  step = (text) => { settle('open'); const li = document.createElement('li'); li.innerHTML = eyeSVG(); li.append(text); list.append(li); setMood(li.firstElementChild!, 'wary'); watch([li.firstElementChild!]) }
  draw(); box.scrollIntoView({ behavior: 'smooth', block: 'start' })
  try {
    const last = await f()
    settle('open'); step = () => {}; orders.clear(); await refresh() // so the new numbers are there when this box goes
    if (last) { oops.textContent = last; oops.hidden = false; again.textContent = 'Got it'; again.hidden = false; again.onclick = () => { box.hidden = true } } else box.hidden = true
  } catch (e) {
    console.error(e); settle('dead'); oops.textContent = plainError(e); oops.hidden = false
    again.textContent = retry ? 'Try again' : 'Close this'; again.hidden = false; again.onclick = () => { box.hidden = true; retry?.() }
    orders.clear(); refresh()
  } finally { busy = false; step = () => {}; draw() }
}

const alone = <T>(loan: Address, f: () => Promise<T>): Promise<T> => (navigator.locks ? navigator.locks.request('flinch:' + loan, f) as Promise<T> : f())
/** Everything the one-time key does. It's deleted as soon as this works. */
const finish = (loan: Address, key: PrivateKeyAccount, then: Then) => alone(loan, async (): Promise<string | void> => {
  step('Waiting for Nado to catch up')
  await waitForKey(net, loan, key.address)
  let note = ''
  if (then !== 'arm') {
    step('Closing the short')
    const p = await letGo(net, key, loan), price = (await market(net)).oracle, ltv = p.btc ? p.owed / (p.btc * price) : 0
    if (then === 'letgo' && ltv >= REARM) note = `The short is closed and the reflex is off, because your debt is ${pct(ltv)} of your bitcoin and it would fire again straight away. Repay some, then turn it back on.`
    if (then === 'close' || note) { dropKey(key.address); return note }
  }
  step('Signing the order, then deleting the key')
  const r = await arm(net, key, loan)
  dropKey(key.address)
  if (!r.armed) return r.why === 'too small' ? 'This loan is too small for Nado to short, so it has no reflex.' : undefined
  store.set('pass:' + loan, r.armed.pass)
  // Lets the watchdog look at the order. The order works without it.
  for (let i = 0; DOG && i < 3; i++) { if (await fetch(DOG + '/pass', { method: 'POST', body: JSON.stringify(r.armed.pass), signal: AbortSignal.timeout(8000) }).then((x) => x.ok, () => false)) break; await wait(1500) }
})
function resume(loan: Address, guard: Address) {
  const k = store.get<{ pk: Hex; then: Then }>('key:' + guard.toLowerCase())
  if (k && $('#job').hidden) job('Picking up where you left off', () => finish(loan, privateKeyToAccount(k.pk), k.then), refresh)
}

/** Changes a loan and gives it a fresh reflex, in one transaction. */
async function change(loan: Address, title: string, calls: Hex[], o: { usd?: number; btc?: number; then?: Then; fees?: number; due?: string }) {
  await job(title, async () => {
    const dollars = cents((o.usd ?? 0) + 1 + (o.fees ?? 0))
    if (Number(dollars) / 1e6 > myUsd) throw new Error(`That needs ${money(Number(dollars) / 1e6)} in ${DOLLARS} and you have ${money(myUsd)}.${MORE}`)
    step('Letting the loan take what it needs')
    if (o.btc) await allow(net.btc, loan, sats(o.btc))
    await allow(net.usdt0, loan, dollars)
    const key = newKey(o.then ?? 'arm')
    step('Confirm it in your wallet')
    await send(loan, LOAN_ABI as any, 'multicall', [[...calls, call('setGuard', [key.address])]])
    if (o.due) store.set('due:' + loan, { what: o.due, at: Date.now() })
    return finish(loan, key, o.then ?? 'arm')
  })
}

async function open(btc: number, share: number) {
  await job('Opening your loan', async () => {
    const borrow = Math.floor(btc * m!.oracle * share)
    step('Letting the contract take the bitcoin'); await allow(net.btc, FACTORY, sats(btc))
    step('And $2 for Nado’s fees'); await allow(net.usdt0, FACTORY, 2_000_000n)
    step('Opening the loan')
    const key = newKey('arm'), r = await send(FACTORY, FACTORY_ABI as any, 'open', [sats(btc), BigInt(borrow) * 1_000_000n, key.address])
    const loan = (parseEventLogs({ abi: FACTORY_ABI, logs: r.logs, eventName: 'Opened' })[0] as any).args.loan as Address
    cur = loan; view = null; store.set('due:' + loan, { what: 'dollars', at: Date.now() })
    return finish(loan, key, 'arm')
  }, refresh)
}

async function closeLoan(loan: Address, x: View) {
  // A little over, for the interest that builds up while this goes through. Nado turns away anything under $5.
  const due = (p: Position) => (p.owed > 0.01 ? Math.max(5, p.owed * 1.001 + 0.5 + p.short * m!.oracle * 0.01) : 0)
  let owed = due(x.p) && due(x.p) + x.fee
  if (x.p.short > 0) { // the short has to go first, and only a key can do that
    await change(loan, 'Closing your loan', owed ? [call('repay', [cents(owed)])] : [], { usd: owed, then: 'close' })
    if (!$('#job').hidden) return // it stopped with an error, which is on screen
    x = await look(loan); owed = due(x.p) && due(x.p) + x.fee
  }
  const sat = BigInt(Math.floor(x.p.btc * 1e8 + 1e-6)), pay = owed ? [call('repay', [cents(owed)])] : []
  await job('Closing your loan', async () => {
    const need = owed + 2
    if (need > myUsd) throw new Error(`Closing needs ${money(need)} in ${DOLLARS} and you have ${money(myUsd)}.${MORE}`)
    step('Letting the loan take what you owe'); await allow(net.usdt0, loan, cents(need))
    step(owed ? 'Paying it off and asking for your bitcoin' : 'Asking for your bitcoin')
    await send(loan, LOAN_ABI as any, 'multicall', [[...pay, call('setGuard', [zeroAddress]), call('withdraw', [BTC, sat])]])
    store.set('due:' + loan, { what: 'bitcoin', at: Date.now() })
    step('Waiting for Nado to let go of it')
    for (let i = 0; i < 40; i++) { await wait(2500); if ((await position(net, accountId(loan), m!.oracle)).btc < 1e-6) return }
    throw new Error('Nado hasn’t released the bitcoin. If you still owe a little, repay it and try again.')
  })
}

// ---- the actions under a loan ----
type Act = { label: string; say: string; button: string; range?: [min: number, max: number, start: number, step: number]; show?: (n: number) => string; go: (n: number) => void }
function actions(loan: Address, x: View): Record<string, Act> {
  const { p, v, fee } = x, ours = fee >= 0.01 ? ` Our ${money(fee)} fee comes out first.` : '', price = m!.oracle, worth = p.btc * price, room = MAX * worth - p.owed, out: Record<string, Act> = {}
  if (v.state === 'flinched' && p.short > 0) {
    const gain = (p.entry - price) * p.short, high = v.ltv >= REARM
    out.letgo = { label: 'Let go', button: 'Close the short', say: `Closes the short and takes ${gain >= 0 ? `its ${money(gain)} gain off` : `its ${money(-gain)} loss on to`} your debt. ${high ? `Your debt is ${pct(v.ltv)} of your bitcoin, so the reflex would fire again at once. It’ll stay off unless you repay ${usd(Math.max(5, p.owed - 0.7 * worth))} first.` : 'Then the reflex starts watching again.'}`, go: () => change(loan, 'Letting go', [], { then: 'letgo' }) }
  } else if (p.owed > 1) {
    const fix: Partial<Record<State, string>> = { off: 'Turn on the reflex', unseen: 'Sign a new order', stale: 'Sign a new order', late: 'Try again' }
    if (fix[v.state]) out.on = { label: fix[v.state]!, button: fix[v.state]!, say: 'Makes a one-time key, signs a fresh order with it and deletes it. Any older order is cancelled. Costs $1.', go: () => change(loan, 'Setting up the reflex', [], {}) }
  }
  const most = Math.min(p.owed * 1.001 + 1 + fee, myUsd - 1)
  if (p.owed > 1 && most > 5) out.repay = { label: 'Repay', button: 'Repay it', range: [5, most, Math.max(5, most * 0.25), 0.01], show: money, say: 'Less debt, so the price has further to fall before anything happens. The order gets signed again to match.' + ours, go: (n) => change(loan, 'Repaying', [call('repay', [cents(n)])], { usd: n }) }
  const spare = Math.floor(Math.min(myBtc, x.space) * 1000) / 1000
  if (p.owed > 1 && spare >= 0.001) out.add = { label: 'Add bitcoin', button: 'Add it', range: [0.001, spare, Math.min(0.01, spare), 0.001], show: (n) => coin(n) + ' bitcoin', say: 'More bitcoin behind the same debt.', go: (n) => change(loan, 'Adding bitcoin', [call('addBitcoin', [sats(n)])], { btc: n }) }
  if (room > 6 && p.btc > 0) out.more = { label: 'Borrow more', button: 'Borrow it', range: [5, Math.floor(room), Math.min(Math.floor(room), 50), 1], show: usd, say: `Up to ${pct(MAX)} of your bitcoin’s value. The order gets signed again, at a higher price.`, go: (n) => change(loan, 'Borrowing more', [call('withdraw', [USDT0, BigInt(Math.floor(n)) * 1_000_000n])], { fees: 1, due: 'dollars' }) }
  if (v.state === 'armed') out.off = { label: 'Turn off the reflex', button: 'Turn it off', say: `Cancels the waiting order. After that it’s an ordinary loan, and Nado starts selling at ${usd(p.owed / (NADO * p.btc))}. Costs $1.`, go: () => job('Turning off the reflex', async () => { step('Letting the loan take Nado’s $1 fee'); await allow(net.usdt0, loan, 1_000_000n); step('Confirm it in your wallet'); await send(loan, LOAN_ABI as any, 'setGuard', [zeroAddress]); step('Waiting for Nado to cancel the order'); await waitForKey(net, loan, zeroAddress) }) }
  if (p.btc > 1e-6) out.close = { label: p.owed > 1 ? 'Close the loan' : 'Take back the bitcoin', button: p.owed > 1 ? 'Pay it off' : 'Take it back', say: p.owed > 1 ? `Pays back ${money(p.owed + fee)}${p.short ? ', closes the short' : ''} and sends your bitcoin home. Costs $2 in Nado fees${p.short ? ', plus $1 for the key' : ''}.` : 'Nothing owed. It takes Nado about two minutes to send it.', go: () => closeLoan(loan, x) }
  else if (p.cash > CHANGE) out.left = { label: 'Take back the change', button: 'Take it', say: `You paid ${money(p.cash)} more than you owed. Nado keeps $1 for sending it, and $1 for asking.`, go: () => job('Fetching your change', async () => { step('Letting the loan take Nado’s $1 fee'); await allow(net.usdt0, loan, 1_000_000n); step('Confirm it in your wallet'); await send(loan, LOAN_ABI as any, 'withdraw', [USDT0, BigInt(Math.floor((p.cash - 1.01) * 100)) * 10_000n]); store.set('due:' + loan, { what: 'dollars', at: Date.now() }) }) }
  return out
}

// ---- drawing ----
$('#eye').innerHTML = eyeSVG(); watch([$('#eye .eye')])
const MOOD: Record<State, Mood> = { empty: 'open', off: 'shut', unseen: 'shut', armed: 'open', stale: 'wary', late: 'dead', flinched: 'flinch' }
function words(x: View): [title: string, say: string, more?: string] {
  const { p, v } = x, o = v.order, until = o?.expires ? new Date(o.expires * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
  if (!p.exists) return ['Opening.', 'Nado is picking up your bitcoin. This usually takes about ten seconds.']
  if (p.btc < 1e-6) return ['All closed.', p.cash > CHANGE ? 'Your bitcoin has left Nado. There’s some change to collect.' : x.btc > 0 || dueTo(cur!) ? 'Nothing owed, and your bitcoin has left Nado.' : 'Nothing owed, and nothing left behind worth the fee.']
  switch (v.state) {
    case 'armed': return ['It’s watching.', `Nado is holding a signed order: if bitcoin falls to ${usd(o!.trigger)}, short ${coin(p.btc)} of it. The key that signed it is gone, so nobody can use it for anything else.`, until && `The order runs out on ${until}. Sign a new one before then.`]
    case 'flinched': return ['It flinched.', `There’s a short open for ${coin(p.short)} bitcoin, from ${usd(p.entry)}. If the price keeps falling, most of the fall misses you. If it climbs back, you miss that too. It stays open until you say so.`]
    case 'off': return ['No reflex.', `This is an ordinary loan right now. If bitcoin falls to ${usd(p.owed / (NADO * p.btc))}, Nado starts selling yours.`, v.lost && `Nado cancelled the last order: ${v.lost.replace(/_/g, ' ')}.`]
    case 'stale': return ['The order doesn’t fit.', 'Your loan has changed, or the order is about to run out. Sign a new one.']
    case 'late': return ['It should have flinched.', 'The price got there and the short isn’t fully open. Nado may not have enough buyers right now. Repay some, or try again.']
    case 'unseen': return ['We can’t see its order.', 'The reflex was set up in another browser, so this one can’t check on it. Sign a new order and it’ll show up here.']
    case 'empty': return ['Paid off.', 'Nothing owed. Your bitcoin is yours to take back.']
  }
}
function drawLine(x: View) {
  const { p, v } = x, price = m!.oracle, el = $('#line')
  el.hidden = p.btc < 1e-6 || p.owed <= 1
  if (el.hidden) return
  const nado = p.owed / (NADO * p.btc), short = v.state === 'flinched', mark = short ? p.entry : v.order?.trigger, pts = [price, mark, short ? undefined : nado].filter((n): n is number => !!n)
  const lo = Math.min(...pts) * 0.94, hi = Math.max(...pts) * 1.06, at = (n: number) => (clamp((n - lo) / (hi - lo)) * 100).toFixed(2)
  const dot = (cls: string, n: number, t: string) => `<span class="${cls}${+at(n) > 78 ? ' end' : +at(n) < 22 ? ' start' : ''}" style="left:${at(n)}%"><i></i><b>${usd(n)}</b><em>${t}</em></span>`
  el.innerHTML = dot('here', price, 'bitcoin now') + (mark ? dot('fl', mark, short ? 'it flinched' : 'it flinches') : '') + (short ? '' : dot('sell', nado, 'Nado sells'))
  el.setAttribute('aria-label', $$('span', el).map((s) => `${$('b', s).textContent} ${$('em', s).textContent}`).join(', '))
}
let built = ''
function drawActs(loan: Address, x: View) {
  const all = actions(loan, x), names = Object.keys(all), form = $('.acts'), box = $('.act')
  form.hidden = busy || !names.length
  if (form.hidden) return
  if (!all[act]) act = names[0]
  const sig = loan + names.map((n) => n + all[n].label).join()
  if (sig !== built) { built = sig; $('#acts').innerHTML = names.map((n) => `<label><input type="radio" name="act" value="${n}"${n === act ? ' checked' : ''}><span>${all[n].label}</span></label>`).join(''); box.dataset.act = '' }
  const a = all[act], input = $<HTMLInputElement>('input', box), amt = $('.amt', box)
  $('.lead', box).textContent = a.say; $('.btn', box).textContent = a.button; amt.hidden = !a.range
  if (a.range) {
    const [min, max, start, st] = a.range
    input.min = String(min); input.max = String(max); input.step = String(st)
    if (box.dataset.act !== act) input.value = String(start)
    $('output', amt).textContent = a.show!(+input.value)
    input.oninput = () => { $('output', amt).textContent = a.show!(+input.value) }
  }
  box.dataset.act = act
  form.onsubmit = (e) => { e.preventDefault(); a.go(+input.value) }
}
function draw() {
  const on = !!m
  $('#pockets').hidden = !on
  $('#pockets').classList.toggle('full', eth > 0n && myBtc >= LEAST && myUsd >= 5)
  $('#p-eth b').textContent = (Number(eth) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 5 }); $('#p-btc b').textContent = coin(myBtc); $('#p-usd b').textContent = usd(myUsd)
  $$<HTMLButtonElement>('#pockets button').forEach((b) => { b.disabled = busy || eth === 0n })
  const x = view, fresh = !cur || done(x ?? undefined)
  $('#loan').hidden = !cur || !x
  $('.desk').classList.toggle('has', !fresh)
  $('#open').hidden = !on || busy || !fresh || eth === 0n || myBtc < LEAST || myUsd < 2
  if (!$('#open').hidden) drawOpen()
  if (!cur || !x) return
  const [t, say, more] = words(x), box = $('#loan')
  setMood($('#eye .eye'), !x.p.exists ? 'wary' : MOOD[x.v.state])
  $('.which', box).innerHTML = `Loan <a href="${chain.blockExplorers.default.url}/address/${cur}" target="_blank" rel="noopener">${cur.slice(0, 6)}…${cur.slice(-4)}</a>`
  $('.face h2').textContent = t; $('.face .say').textContent = say; $('.face .more').textContent = more ?? ''
  const due = dueTo(cur), pay = $('.due'), get = $<HTMLButtonElement>('.btn', pay)
  const token = x.btc > 0 ? net.btc : x.usd > 0 ? net.usdt0 : null
  pay.hidden = busy || (!token && !due); get.hidden = !token
  if (token) { const what = token === net.btc ? `${coin(x.btc)} bitcoin` : money(x.usd); $('p', pay).textContent = `${what} has arrived from Nado.${token === net.usdt0 && x.fee >= 0.01 ? ` Our ${money(x.fee)} fee comes out of it.` : ''}`; get.textContent = 'Put it in my wallet'; get.onclick = () => job('Collecting', async () => { step(`Sending you ${what}`); await send(cur!, LOAN_ABI as any, 'collect', [token]); store.drop('due:' + cur); for (let i = 0; i < 12 && (await balance(token, cur!)) > 0n; i++) await wait(1000) }) }
  else if (due) $('p', pay).textContent = Date.now() - due.at < 8 * 60_000 ? `Your ${due.what} ${due.what === 'dollars' ? 'are' : 'is'} on the way from Nado. It usually takes about two minutes.` : `Your ${due.what} should have arrived by now. ${x.p.btc < 1e-6 ? 'Nado has let go of it, so it’s just late. Leave it an hour, then tell us.' : 'Nado turns down a request, without saying so, if it would leave too much debt.'}`
  drawLine(x); drawActs(cur, x)
  $('#facts').innerHTML = x.p.btc < 1e-6 ? '' : [['Bitcoin locked', coin(x.p.btc)], ['You owe', money(Math.max(0, x.p.owed) + x.fee)], ['Debt against bitcoin', pct(Math.max(0, x.v.ltv))]].map(([a, b]) => `<div><dt>${a}</dt><dd class="num">${b}</dd></div>`).join('')
  $('#cost').textContent = x.p.owed <= 1 ? '' : `${nadoRate ? `Nado charges ${(nadoRate * 100).toFixed(2)}% a year right now, and that moves.` : 'Nado charges interest, and the rate moves.'} We charge 1% a year on top${x.fee >= 0.01 ? `, which comes to ${money(x.fee)} so far` : ''}.`
  const s = dog && Math.max(0, Math.round((Date.now() - dog.at) / 1000))
  $('#dog').textContent = !DOG && fails <= 2 ? 'No watchdog is checking this loan yet. The order on Nado works without one.' : fails > 2 ? 'We can’t reach Nado or Ink right now, so this may be out of date.' : s === null ? 'Our watchdog isn’t answering. The order on Nado works without it.' : `Our watchdog last checked ${s < 2 ? 'just now' : `${s} seconds ago`}. It can look, but it can’t trade.`
  const rest = loans.filter((l) => l !== cur)
  const row = $('#others'), sig = cur + rest.join() + fresh
  if (row.dataset.sig !== sig) { row.dataset.sig = sig; row.innerHTML = rest.slice(-6).reverse().map((l) => `<button type="button" class="lnk" data-l="${l}">Loan ${l.slice(0, 6)}…${l.slice(-4)}</button>`).join('') + (fresh ? '' : '<button type="button" class="lnk" data-l="new">Open another</button>') }
}
const oBtc = $<HTMLInputElement>('#o-btc'), oPct = $<HTMLInputElement>('#o-pct')
function drawOpen() {
  const top = Math.min(MOST, Math.floor(Math.min(myBtc, room) * 200 + 1e-6) / 200), go = $<HTMLButtonElement>('#open .btn')
  go.disabled = top < LEAST
  if (go.disabled) { $('#o-say').textContent = 'Flinch has taken in all the bitcoin it’s allowed for now, so no new loan can open.'; return }
  if (+oBtc.max !== top) { oBtc.max = String(top); oBtc.value = String(Math.min(0.05, top)) }
  const b = +oBtc.value, s = +oPct.value / 100, p = m!.oracle, owed = b * p * s
  $('#o-btc-out').textContent = `${coin(b)} bitcoin`; $('#o-pct-out').textContent = pct(s)
  // Nado won't hold an order this small, and a loan without a reflex is just a loan
  go.disabled = b * flinchPrice(owed, b) * PLAN.floor < m!.minUsd
  if (go.disabled) { $('#o-say').textContent = 'That’s too small for Nado to short, so it couldn’t flinch. Put up more bitcoin, or borrow more of its value.'; return }
  $('#o-say').textContent = `You get ${usd(Math.floor(owed))} in ${DOLLARS}. Bitcoin is at ${usd(p)}. If it falls to ${usd(flinchPrice(owed, b))}, the loan flinches. Without the reflex, Nado would start selling at ${usd(owed / (NADO * b))}. ${nadoRate ? `It costs about ${((nadoRate + OURS) * 100).toFixed(1)}% a year: ${(nadoRate * 100).toFixed(2)}% to Nado, which moves, and 1% to us.` : 'It costs Nado’s interest, which moves, plus 1% a year to us.'}`
}
oBtc.oninput = oPct.oninput = () => m && drawOpen()
$('#open').onsubmit = (e) => { e.preventDefault(); if (m) open(+oBtc.value, +oPct.value / 100) }
$('#acts').addEventListener('change', (e) => { act = (e.target as HTMLInputElement).value; draw() })
$('#others').addEventListener('click', (e) => { const l = (e.target as HTMLElement).dataset.l; if (!l || busy) return; if (l === 'new') { cur = null; view = null; draw(); $('#open').scrollIntoView({ behavior: 'smooth' }) } else { cur = l as Address; view = views.get(l) ?? null; refresh() } })
if (test) $('#p-btc button').onclick = () => job('Getting test bitcoin', async () => { step('Confirm it in your wallet'); await send(net.btc, TOKEN_ABI as any, 'mint', [me(), 10_000_000n]) })
if (test) $('#p-usd button').onclick = () => job('Getting test dollars', async () => { step('Confirm it in your wallet'); await send(net.usdt0, TOKEN_ABI as any, 'mint', [me(), 1_000_000_000n]) })

// ---- the wallet ----
async function start() {
  $('#wallet').hidden = true; m = null; cur = null; view = null; views.clear(); orders.clear()
  await Promise.all([askDog(), askRate().then(() => draw()), refresh()])
}
if (FACTORY === zeroAddress) $('#wallet').innerHTML = '<div><h2>Not open yet.</h2><p class="lead">There’s no Flinch contract on this network.</p></div>'
const wallets = FACTORY === zeroAddress ? [] : await findWallets(), row = $('#wallets')
if (row && !wallets.length) row.innerHTML = '<p class="lead"><b>We can’t find one in this browser.</b> Install one, then refresh.</p>'
for (const w of wallets) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'
  if (w.icon) { const i = new Image(24, 24); i.src = w.icon; i.alt = ''; b.append(i) }
  b.append(`Connect ${w.name}`); row.append(b)
  b.onclick = async () => { b.disabled = true; try { if (await connect(w.provider)) { store.set('wallet', w.name); listen(w.provider); await start() } } catch (e) { row.querySelector('.oops')?.remove(); const p = document.createElement('p'); p.className = 'lead oops'; p.textContent = plainError(e); row.append(p) } finally { b.disabled = false } }
  if (store.get('wallet') === w.name) connect(w.provider, false).then((a) => { if (a) { listen(w.provider); start() } }, () => {})
}
let timer = 0
function listen(p: any) {
  p.on?.('accountsChanged', () => location.reload())
  clearInterval(timer)
  let n = 0
  timer = window.setInterval(() => { if (document.hidden) return; n++; if (!busy) refresh(); if (n % 2) askDog() }, 5000)
}
