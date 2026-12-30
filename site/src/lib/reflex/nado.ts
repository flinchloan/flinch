import { concatHex, hashTypedData, numberToHex, padHex, stringToHex, type Address, type Hex } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'

export type Net = { name: 'test' | 'ink'; chain: string; explorer: string; chainId: number; rpc: string; gateway: string; trigger: string; endpoint: Address; usdt0: Address; btc: Address }
export const TESTNET: Net = {
  name: 'test', chain: 'Ink Sepolia', explorer: 'https://explorer-sepolia.inkonchain.com',
  chainId: 763373,
  rpc: 'https://rpc-gel-sepolia.inkonchain.com',
  gateway: 'https://gateway.test.nado.xyz/v1',
  trigger: 'https://trigger.test.nado.xyz/v1',
  endpoint: '0x698D87105274292B5673367DEC81874Ce3633Ac2',
  usdt0: '0x60F50F902b2E91aef7D6c700Eb22599e297fa86F',
  btc: '0x48C1dCfD50c2F19f1CF710Dd8e690ae900D0314A', // WBTC here, kBTC on mainnet
}
/** Real money. `npm run facts` checks every line of this against the chain and against Nado. */
export const MAINNET: Net = {
  name: 'ink', chain: 'Ink', explorer: 'https://explorer.inkonchain.com',
  chainId: 57073,
  rpc: 'https://rpc-gel.inkonchain.com',
  gateway: 'https://gateway.prod.nado.xyz/v1',
  trigger: 'https://trigger.prod.nado.xyz/v1',
  endpoint: '0x05ec92D78ED421f3D3Ada77FFdE167106565974E',
  usdt0: '0x0200C29006150606B650577BBE7B6248F58470c1',
  btc: '0x73E0C0d45E048D25Fc26Fa3159b0aA04BfA4Db98',
}
/** Leaving it out means the test network, so real money is never the default. A typo stops everything. */
export function netFor(name: string | undefined): Net {
  if (name === undefined || name === 'test') return TESTNET
  if (name === 'ink') return MAINNET
  throw new Error(`"${name}" isn't a network. Use "test" or "ink".`)
}
export const USDT0 = 0, BTC = 1, PERP = 2
const E18 = 10n ** 18n
export const num = (x18: string | bigint) => Number(BigInt(x18)) / 1e18

/** Nado's id for an account: the address, then a 12-byte name. */
export const accountId = (a: Address, name = 'default'): Hex => concatHex([a, padHex(stringToHex(name), { size: 12, dir: 'right' })])

export async function call<T = any>(net: Net, path: 'query' | 'execute', body: unknown): Promise<T> {
  const r = await fetch(`${net.gateway}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
  const text = await r.text()
  let j: any
  try { j = JSON.parse(text) } catch { throw new Error(`Nado ${r.status}: ${text.slice(0, 200)}`) }
  if (j.status !== 'success') throw Object.assign(new Error(`Nado said no: ${j.error ?? text.slice(0, 200)}`), { code: j.error_code })
  return j.data
}

export type Market = { oracle: number; bid: number; ask: number; tick: bigint; lot: bigint; minUsd: number }
export async function market(net: Net): Promise<Market> {
  const [all, book] = await Promise.all([call(net, 'query', { type: 'all_products' }), call(net, 'query', { type: 'market_liquidity', product_id: PERP, depth: 1 })])
  const p = all.perp_products.find((x: any) => x.product_id === PERP)
  if (!book.bids[0] || !book.asks[0]) throw new Error('The BTC-PERP order book is empty')
  return { oracle: num(p.oracle_price_x18), bid: num(book.bids[0][0]), ask: num(book.asks[0][0]), tick: BigInt(p.book_info.price_increment_x18), lot: BigInt(p.book_info.size_increment), minUsd: num(p.book_info.min_size) }
}

/** What a loan looks like on Nado. `owed` counts the short's profit or loss, `entry` is where it opened. */
export type Position = { btc: number; owed: number; short: number; entry: number; cash: number; health: number; exists: boolean }
/** What an account holds. `entry` is worked out from the open short, so it survives a restart. */
export async function position(net: Net, id: Hex, price: number): Promise<Position> {
  const d = await call(net, 'query', { type: 'subaccount_info', subaccount: id })
  const spot = (i: number) => num(d.spot_balances?.find((b: any) => b.product_id === i)?.balance.amount ?? '0')
  const perp = d.perp_balances?.find((b: any) => b.product_id === PERP)?.balance
  const size = num(perp?.amount ?? '0'), quote = num(perp?.v_quote_balance ?? '0'), cash = spot(USDT0)
  return { exists: !!d.exists, btc: spot(BTC), cash, short: Math.max(0, -size), entry: size < 0 ? quote / -size : 0, owed: -(cash + quote + size * price), health: num(d.healths?.[0]?.health ?? '0') }
}

const ORDER = [
  { name: 'sender', type: 'bytes32' }, { name: 'priceX18', type: 'int128' }, { name: 'amount', type: 'int128' },
  { name: 'expiration', type: 'uint64' }, { name: 'nonce', type: 'uint64' }, { name: 'appendix', type: 'uint128' },
] as const

/** Order options packed into one number: version 1, order type at bit 9, reduce-only at bit 11. */
export const appendix = (o: { ioc?: boolean; reduceOnly?: boolean }) => 1n | (o.ioc ? 1n << 9n : 0n) | (o.reduceOnly ? 1n << 11n : 0n)
export const snap = (v: bigint, step: bigint) => (v / step) * step
export const toX18 = (n: number) => (BigInt(Math.round(n * 1e9)) * E18) / 10n ** 9n

export type Order = { sender: Hex; priceX18: bigint; amount: bigint; expiration: bigint; nonce: bigint; appendix: bigint }
/** What gets signed. Nado uses the product number as the "contract address" for orders. */
export const typedOrder = (net: Net, message: Order) => ({
  domain: { name: 'Nado', version: '0.0.1', chainId: net.chainId, verifyingContract: padHex(numberToHex(PERP), { size: 20 }) as Address },
  types: { Order: ORDER }, primaryType: 'Order', message,
}) as const

/** Sign and send an order that fills what it can right away and drops the rest. Negative size sells. */
export async function trade(net: Net, key: PrivateKeyAccount, sender: Hex, size: number, m: Market, o: { slippage?: number; reduceOnly?: boolean } = {}) {
  const amount = snap(toX18(size), m.lot), slip = o.slippage ?? 0.01
  if (amount === 0n) throw new Error('Too small to trade')
  const priceX18 = snap(toX18(size < 0 ? m.bid * (1 - slip) : m.ask * (1 + slip)), m.tick)
  const now = Date.now()
  const order = {
    sender, priceX18, amount, expiration: BigInt(Math.floor(now / 1000) + 60),
    nonce: (BigInt(now + 10_000) << 20n) + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] & 0xfffff),
    appendix: appendix({ ioc: true, reduceOnly: o.reduceOnly }),
  }
  const typed = typedOrder(net, order)
  const signature = await key.signTypedData(typed)
  const wire = Object.fromEntries(Object.entries(order).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]))
  const data = await call(net, 'execute', { place_order: { product_id: PERP, order: wire, signature } })
  return { digest: hashTypedData(typed), data, price: num(priceX18), size: num(amount) }
}
