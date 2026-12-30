/**
 * One loan from open to close on the TEST network, against Nado's real test exchange, with the same code the page runs.
 * Uses the play wallet in .env. Run it after changing the contracts or anything in src/: `npm run rehearse`.
 */
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, parseEventLogs, type Abi, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { FACTORY_ABI, LOAN_ABI, TOKEN_ABI } from '../src/abi.ts'
import { arm, waitForKey } from '../src/arm.ts'
import { FACTORIES } from '../src/deployed.ts'
import { judge, readOrders } from '../src/judge.ts'
import { accountId, BTC, market, position, TESTNET as net } from '../src/nado.ts'
import { listOrders, type Pass } from '../src/plan.ts'

const FACTORY = FACTORIES.test!
const chain = defineChain({ id: net.chainId, name: net.chain, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [net.rpc] } } })
const me = privateKeyToAccount(process.env.BORROWER_KEY as Hex), none = '0x0000000000000000000000000000000000000000' as const
const link = http(net.rpc, { timeout: 20_000, retryCount: 6 }), pub = createPublicClient({ chain, transport: link, pollingInterval: 1000 }), wallet = createWalletClient({ chain, transport: link, account: me })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(), log = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`, ...a)
const must = (ok: unknown, what: string) => { if (!ok) throw new Error('FAILED: ' + what); log('ok', what) }
/** Tries a read again if the connection drops. Never used for anything that sends. */
async function again<T>(f: () => Promise<T>): Promise<T> { for (let i = 0; ; i++) try { return await f() } catch (e) { if (i === 5) throw e; await wait(2000) } }

const read = <T>(address: Address, abi: Abi, functionName: string, args: unknown[] = []) => again(() => pub.readContract({ address, abi, functionName, args })) as Promise<T>
async function send(address: Address, abi: Abi, functionName: string, args: unknown[]) {
  await again(() => pub.simulateContract({ address, abi, functionName, args, account: me })) // the server can lag a block behind us
  const r = await pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ address, abi, functionName, args }), timeout: 90_000 })
  if (r.status !== 'success') throw new Error(`${functionName} failed`)
  return r
}
const refused = async (address: Address, abi: Abi, functionName: string, args: unknown[]) => pub.simulateContract({ address, abi, functionName, args, account: me }).then(() => 'allowed', (e) => (e.shortMessage ?? '') + ' ' + (e.metaMessages ?? []).join(' '))
const call = (functionName: string, args: unknown[]) => encodeFunctionData({ abi: LOAN_ABI, functionName, args } as any), bal = (t: Address, who: Address) => read<bigint>(t, TOKEN_ABI, 'balanceOf', [who])
async function until(what: string, f: () => Promise<boolean>, secs = 240) { for (const end = Date.now() + secs * 1000; Date.now() < end; await wait(2500)) if (await again(f)) return log('ok', what); throw new Error('TOO SLOW: ' + what) }

const m = await again(() => market(net)), SIZE = 2_000_000n // 0.02 bitcoin
log(`bitcoin $${m.oracle.toFixed(0)}, wallet ${me.address}`)
await send(net.btc, TOKEN_ABI, 'mint', [me.address, 10_000_000n])
await send(net.usdt0, TOKEN_ABI, 'mint', [me.address, 1_000_000_000n])
const max = await read<bigint>(FACTORY, FACTORY_ABI, 'maxLoan'), before = await read<bigint>(FACTORY, FACTORY_ABI, 'opened')
must(/LoanTooBig/.test(await refused(FACTORY, FACTORY_ABI, 'open', [max + 1n, 1_000_000n, none])), 'a loan over the limit is refused')

for (const [t, n] of [[net.btc, SIZE], [net.usdt0, 2_000_000n]] as const) await send(t, TOKEN_ABI, 'approve', [FACTORY, n])
const btc0 = await bal(net.btc, me.address), borrow = BigInt(Math.floor(0.02 * m.oracle * 0.6)) * 1_000_000n
let key = privateKeyToAccount(generatePrivateKey())
const opened = await send(FACTORY, FACTORY_ABI, 'open', [SIZE, borrow, key.address])
const loan = (parseEventLogs({ abi: FACTORY_ABI, logs: opened.logs, eventName: 'Opened' })[0] as any).args.loan as Address
log('loan', loan)
// The server can answer from a block ago, so anything read straight after a transaction gets a few seconds to settle
await until('the limits are counted', async () => (await read<bigint>(FACTORY, FACTORY_ABI, 'opened')) === before + SIZE && (await read<bigint>(loan, LOAN_ABI, 'maxBitcoin')) === 2n * SIZE, 20)

const see = async (pass: Pass) => { const now = await market(net), p = await position(net, accountId(loan), now.oracle); return { p, v: judge(p, now.oracle, readOrders(await listOrders(net, pass))) } }
async function armed(what: string) {
  const r = await arm(net, key, loan)
  if (!r.armed) throw new Error('Not armed: ' + r.why)
  const { p, v } = await again(() => see(r.armed!.pass))
  must(v.state === 'armed', `${what}: owes $${p.owed.toFixed(2)} on ${p.btc.toFixed(4)} bitcoin, flinches at $${r.armed.trigger.toFixed(0)}`)
  return r.armed
}
const first = await armed('opened')
await until('the dollars arrive', async () => (await bal(net.usdt0, loan)) === borrow)
await send(loan, LOAN_ABI, 'collect', [net.usdt0])
await until('and go to the borrower', async () => (await bal(net.usdt0, loan)) === 0n, 20)
const feeTo = await read<Address>(FACTORY, FACTORY_ABI, 'feeTo'), fees0 = await bal(net.usdt0, feeTo), drawnAt = Date.now()

// Everything a borrower does later: add bitcoin, repay, and sign again with a new key
await send(net.btc, TOKEN_ABI, 'approve', [loan, SIZE + 1n]); await send(net.usdt0, TOKEN_ABI, 'approve', [loan, 101_000_000n])
key = privateKeyToAccount(generatePrivateKey())
await until('adding more than it opened with is refused', async () => /TooMuchBitcoin/.test(await refused(loan, LOAN_ABI, 'addBitcoin', [SIZE + 1n])), 20)
await send(loan, LOAN_ABI, 'multicall', [[call('addBitcoin', [SIZE]), call('repay', [100_000_000n]), call('setGuard', [key.address])]])
const second = await armed('added bitcoin and repaid $100')
const paid = Number((await bal(net.usdt0, feeTo)) - fees0) / 1e6, fair = (Number(borrow) / 1e6) * 0.01 * ((Date.now() - drawnAt) / 31_536_000_000)
must(paid > 0 && paid < fair * 1.2, `our 1% a year came out of the repayment: $${paid.toFixed(6)}, and by now it could be at most $${fair.toFixed(6)}`)
must(second.trigger < first.trigger * 0.6 && second.digest !== first.digest, 'the new order waits for a much lower price')
const old = readOrders(await again(() => listOrders(net, second.pass))).find((o) => o.digest === first.digest)
must(old?.status === 'cancelled', `the old order is gone (${old?.why})`)

const { p } = await again(() => see(second.pass)), owed = BigInt(Math.ceil((p.owed * 1.001 + 0.5) * 100)) * 10_000n
await send(net.usdt0, TOKEN_ABI, 'approve', [loan, owed + 2_000_000n])
await send(loan, LOAN_ABI, 'multicall', [[call('repay', [owed]), call('setGuard', [none]), call('withdraw', [BTC, BigInt(Math.floor(p.btc * 1e8 + 1e-6))])]])
await waitForKey(net, loan, none)
await until('the bitcoin comes back', async () => (await bal(net.btc, loan)) > 0n)
await send(loan, LOAN_ABI, 'collect', [net.btc])
await until('all of it, to the last hundred-millionth', async () => btc0 - (await bal(net.btc, me.address)) <= 1n, 20)
must(!readOrders(await again(() => listOrders(net, second.pass))).some((o) => o.status === 'waiting_price'), 'no order left behind')
log('Everything worked.')
