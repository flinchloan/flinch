/**
 * Checks everything we believe about a network against the chain and against Nado. Reads only: no wallet, no orders.
 * Run it before deploying, and again before anyone uses real money: `npm run facts` (or `npm run facts -- test`).
 */
import { createPublicClient, hashTypedData, http, isAddressEqual, parseAbi, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { accountId, BTC, call, market, netFor, num, PERP, typedOrder, USDT0 } from '../src/nado.ts'
import { listOrders, signPass } from '../src/plan.ts'

const net = netFor(process.argv[2] ?? 'ink'), c = createPublicClient({ transport: http(net.rpc, { retryCount: 4 }) })
const abi = parseAbi([
  'struct Order { bytes32 sender; int128 priceX18; int128 amount; uint64 expiration; uint64 nonce; uint128 appendix; }',
  'function getDigest(uint32, Order) view returns (bytes32)', 'function getOffchainExchange() view returns (address)', 'function clearinghouse() view returns (address)',
  'function getEndpoint() view returns (address)', 'function getQuote() view returns (address)', 'function getPriceX18(uint32) view returns (int128)',
  'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
])
const ask = <T>(address: Address, functionName: string, args: unknown[] = []) => c.readContract({ address, abi, functionName, args } as any) as Promise<T>
let bad = 0
const check = (what: string, ok: boolean, saw: unknown) => { console.log(ok ? 'ok   ' : 'WRONG', what, '|', String(saw)); if (!ok) bad++ }
const same = (a: string, b: string) => isAddressEqual(a as Address, b as Address)

const [id, theirs, all, house, exchange, m] = await Promise.all([
  c.getChainId(), call(net, 'query', { type: 'contracts' }), call(net, 'query', { type: 'all_products' }),
  ask<Address>(net.endpoint, 'clearinghouse'), ask<Address>(net.endpoint, 'getOffchainExchange'), market(net),
])
const spot = (i: number) => all.spot_products.find((p: any) => p.product_id === i), btc = spot(BTC), usd = spot(USDT0), perp = all.perp_products.find((p: any) => p.product_id === PERP)
const [back, quote, sym, dec, usdDec, onchain] = await Promise.all([
  ask<Address>(house, 'getEndpoint'), ask<Address>(house, 'getQuote'), ask<string>(net.btc, 'symbol'), ask<number>(net.btc, 'decimals'), ask<number>(net.usdt0, 'decimals'), ask<bigint>(net.endpoint, 'getPriceX18', [BTC]),
])

console.log(net.chain)
check('chain number', id === net.chainId && Number(theirs.chain_id) === net.chainId, id)
check('Nado gives the same endpoint', same(theirs.endpoint_addr, net.endpoint), theirs.endpoint_addr)
check('the Clearinghouse points back at it', same(back, net.endpoint), back)
check('its dollar is our dollar', same(quote, net.usdt0) && same(usd.config.token, net.usdt0) && usdDec === 6, quote)
check('its bitcoin is our bitcoin', same(btc.config.token, net.btc) && dec === 8, `${sym} ${btc.config.token}`)
check('the chain and the exchange agree on the price, within 1%', Math.abs(num(onchain) / m.oracle - 1) < 0.01, `${num(onchain).toFixed(0)} and ${m.oracle.toFixed(0)}`)
check('Nado sells at 97% debt, as the page says', num(btc.risk.long_weight_maintenance_x18) === 0.97, num(btc.risk.long_weight_maintenance_x18))
check('Nado lends well past our 70%', num(btc.risk.long_weight_initial_x18) >= 0.9, num(btc.risk.long_weight_initial_x18))
check('the smallest order is $100', m.minUsd === 100, m.minUsd)
for (const o of [
  { priceX18: 48000n * 10n ** 18n, amount: -(10n ** 16n), expiration: 1800000000n, nonce: 123n << 20n, appendix: 513n },
  { priceX18: 51234n * 10n ** 18n, amount: 10n ** 18n, expiration: 1900000000n, nonce: (1n << 63n) + 7n, appendix: 4097n },
]) {
  const order = { sender: accountId('0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb6'), ...o }
  const a = await ask<string>(exchange, 'getDigest', [PERP, order]), b = hashTypedData(typedOrder(net, order))
  check('we sign orders the way Nado reads them', a === b, b.slice(0, 18))
}
// A key made up on the spot, for an account that holds nothing
const key = privateKeyToAccount(generatePrivateKey()), pass = await signPass(net, key, accountId(key.address), Date.now() + 60_000)
const mine = await listOrders(net, pass).then((d: any) => `${d.orders.length} orders`, (e: Error) => e.message)
check('Nado takes the watchdog’s pass', mine === '0 orders', mine)

const total = (s: any, k: string) => num(s.state[`total_${k}_normalized`]) * num(s.state[`cumulative_${k}_multiplier_x18`])
const lent = total(usd, 'borrows') / total(usd, 'deposits'), k = usd.config, bend = num(k.interest_inflection_util_x18)
const rate = num(k.interest_floor_x18) + (lent < bend ? (num(k.interest_small_cap_x18) * lent) / bend : num(k.interest_small_cap_x18) + (num(k.interest_large_cap_x18) * (lent - bend)) / (1 - bend))
console.log(`\nBorrowing dollars costs about ${(rate * 100).toFixed(2)}% a year, by our reading of the formula. ${(lent * 100).toFixed(1)}% of the dollars are lent out.`)
console.log(`Nado holds ${total(btc, 'deposits').toFixed(1)} bitcoin of deposits. Open interest in bitcoin futures: ${num(perp.state.open_interest).toFixed(1)}.`)
for (const s of [0.5, 0.6, 0.7]) {
  const share = ((s * 1.006) / 0.78) * 0.82 // the lowest price the order would sell at, as a share of today's
  console.log(`Borrow ${s * 100}%: the reflex needs at least ${(m.minUsd / (share * m.oracle)).toFixed(4)} bitcoin, about $${(m.minUsd / share).toFixed(0)}`)
}
console.log(bad ? `\n${bad} WRONG` : '\nEverything matches.')
process.exit(bad ? 1 : 0)
