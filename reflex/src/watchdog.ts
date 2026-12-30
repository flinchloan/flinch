/**
 * Checks every loan, all day. It holds no keys and can't trade: Nado is already holding each loan's order.
 * Its job is to notice when something's wrong. The page reads /status, and alarm.ts reads /health.
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createPublicClient, http, isAddressEqual, type Address } from 'viem'
import { FACTORY_ABI, LOAN_ABI } from './abi.ts'
import { FACTORIES } from './deployed.ts'
import { judge, readOrders, type Verdict, type Waiting } from './judge.ts'
import { accountId, market, netFor, position, type Position } from './nado.ts'
import { listOrders, passSigner, type Pass } from './plan.ts'

const net = netFor(process.env.NET), FACTORY = (process.env.FACTORY ?? FACTORIES[net.name]?.address) as Address
if (!FACTORY) throw new Error(`There is no factory on ${net.chain} yet`)
const EVERY = 4000, FILE = `${process.env.DATA_DIR ?? './state'}/passes.json`, PORT = Number(process.env.PORT ?? 8080)
type Loan = { address: Address; pass?: Pass; orders: Waiting[] | null; ordersAt: number; seenAt: number; since: number; v?: Verdict; p?: Position }
const loans = new Map<string, Loan>(), chain = createPublicClient({ transport: http(net.rpc, { timeout: 8000 }) })
const saved: Record<string, Pass> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
const started = Date.now()
let price = 0, lastGood = 0, listed = 0, error = '', pause = EVERY
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)

async function findLoans() {
  for (;;) {
    const [page, total] = await chain.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'allLoans', args: [BigInt(loans.size), 200n] })
    for (const address of page) { const k = address.toLowerCase(); loans.set(k, { address, pass: saved[k], orders: null, ordersAt: 0, seenAt: 0, since: Date.now() }) }
    if (!page.length || loans.size >= Number(total)) break
  }
  listed = Date.now()
}

async function check(l: Loan) {
  const now = Date.now()
  l.p = await position(net, accountId(l.address), price)
  if (l.pass && l.p.owed > 1 && (l.v?.state !== 'armed' || now - l.ordersAt > 20_000)) { l.orders = readOrders(await listOrders(net, l.pass)); l.ordersAt = now }
  const v = judge(l.p, price, l.orders)
  if (v.state !== l.v?.state) { log(l.address.slice(0, 8), `${l.v?.state ?? 'new'} -> ${v.state}`, `debt ${(v.ltv * 100).toFixed(1)}%`, `bitcoin $${price.toFixed(0)}`, v.lost ?? ''); l.since = now }
  l.v = v; l.seenAt = now
}

async function round() {
  if (Date.now() - listed > 20_000) await findLoans()
  price = (await market(net)).oracle
  // Loans with nothing borrowed only get a look once a minute
  const due = [...loans.values()].filter((l) => l.v?.state !== 'empty' || Date.now() - l.seenAt > 60_000), failed: string[] = []
  pause = Math.max(EVERY, due.length * 60 + 200) // Nado allows about 1,000 of these lookups a minute
  const worker = async () => { for (let l = due.pop(); l; l = due.pop()) await check(l).catch((e) => failed.push(`${l!.address.slice(0, 8)}: ${e.message}`)) }
  await Promise.all(Array.from({ length: 6 }, worker))
  if (failed.length) throw new Error(failed.slice(0, 3).join(' | '))
}

export function problems(now = Date.now()) {
  const out: { what: string; seconds: number }[] = [], quiet = (now - (lastGood || started)) / 1000
  if (quiet > 60) out.push({ what: `No complete check. ${error}`, seconds: Math.round(quiet - 60) })
  for (const l of loans.values()) {
    const s = (now - l.since) / 1000
    if (l.v?.state === 'late' && s > 30) out.push({ what: `${l.address} should have flinched and hasn't`, seconds: Math.round(s - 30) })
    if (l.v?.lost && l.v.lost !== 'expired') out.push({ what: `${l.address} lost its order: ${l.v.lost}`, seconds: Math.round(s) })
  }
  return out
}

const status = () => ({
  now: Date.now(), checked: lastGood, price,
  loans: Object.fromEntries([...loans.values()].filter((l) => l.v && l.v.state !== 'empty').map((l) => [l.address, { state: l.v!.state, ltv: +l.v!.ltv.toFixed(4), since: l.since, checked: l.seenAt, trigger: l.v!.order?.trigger, expires: l.v!.order?.expires }])),
})

let posts: number[] = []
/** The page hands over a pass after arming. It can only look at one loan's orders, and it's kept off /status. */
async function takePass(body: string) {
  const { sender, recvTime, signature } = JSON.parse(body) as Pass
  if (!/^0x[0-9a-f]{64}$/i.test(sender) || !/^\d{13}$/.test(recvTime) || !/^0x[0-9a-f]{130}$/i.test(signature)) throw new Error('That isn’t a pass')
  const k = sender.slice(0, 42).toLowerCase()
  if (accountId(k as Address).toLowerCase() !== sender.toLowerCase()) throw new Error('Wrong account')
  if (!loans.has(k)) await findLoans()
  const l = loans.get(k)
  if (!l) throw new Error('Not one of our loans')
  const pass = { sender, recvTime, signature }
  // Only the key the borrower linked can hand one over. Otherwise anyone could swap in a dud and blind us to this loan.
  const [signer, guard] = await Promise.all([passSigner(net, pass), chain.readContract({ address: l.address, abi: LOAN_ABI, functionName: 'guard' })])
  if (!isAddressEqual(signer, guard)) throw new Error('Signed by the wrong key')
  if (Number(recvTime) < Date.now() + 86400_000) throw new Error('That pass runs out too soon')
  l.orders = readOrders(await listOrders(net, pass))
  l.ordersAt = Date.now(); l.pass = pass; saved[k] = pass
  writeFileSync(FILE + '.new', JSON.stringify(saved)); renameSync(FILE + '.new', FILE)
  await check(l)
}

export const server = createServer((req, res) => {
  const send = (code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }).end(JSON.stringify(body))
  const path = req.url?.split('?')[0]
  if (req.method === 'OPTIONS') return send(204, '')
  if (req.method === 'GET' && path === '/up') return send(200, { up: true })
  if (req.method === 'GET' && path === '/health') { const p = problems(); return send(p.length ? 503 : 200, { ok: !p.length, loans: loans.size, problems: p }) }
  if (req.method === 'GET' && path === '/status') return send(200, status())
  if (req.method === 'POST' && path === '/pass') {
    posts = posts.filter((t) => Date.now() - t < 60_000)
    if (posts.push(Date.now()) > 60) return send(429, { error: 'Too many at once. Try again in a minute.' })
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 1000) { send(413, { error: 'Too big' }); req.destroy() } })
    req.on('end', () => { if (body.length <= 1000) takePass(body).then(() => send(200, { ok: true }), (e) => send(400, { error: String(e.message).slice(0, 200) })) })
    return
  }
  send(404, { error: 'Nothing here' })
})

if (import.meta.main) {
  server.listen(PORT, () => log(`Watching ${FACTORY} on ${net.chain}, port ${PORT}`))
  process.on('SIGTERM', () => process.exit(0))
  for (;;) {
    const t = Date.now()
    try { await round(); lastGood = Date.now(); if (error) log('checking again'); error = '' }
    catch (e: any) { if (error !== e.message) log('CHECK FAILED', e.message); error = e.message }
    await new Promise((r) => setTimeout(r, Math.max(500, pause - (Date.now() - t))))
  }
}
