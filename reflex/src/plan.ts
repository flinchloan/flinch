/**
 * The one-time key. It signs the loan's flinch in advance, as an order Nado holds until the price gets there,
 * plus a pass that can look at that order but not touch it. Then the key is thrown away, so there's nothing to steal.
 * Works in a browser as well as in Node.
 */
import { hashTypedData, recoverTypedDataAddress, type Address, type Hex } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import { PERP, call, num, snap, toX18, typedOrder, type Market, type Net, type Order } from './nado.ts'

export const PLAN = {
  flinchAt: 0.78, // short when debt reaches this share of the bitcoin's value
  days: 60, // how long the order lasts
  growth: 0.006, // room for 60 days of interest, so the order isn't late as the debt grows
  floor: 0.82, // sell down to this share of the trigger price. Lower than that, Nado would be liquidating anyway
}
/** The price at which debt becomes 78% of the bitcoin. */
export const flinchPrice = (owed: number, btc: number, growth = PLAN.growth) => (owed * (1 + growth)) / (PLAN.flinchAt * btc)

const PRICE_TRIGGER = 1n << 12n
export type Armed = { digest: Hex; trigger: number; floor: number; size: number; expires: number; pass: Pass }
export type Pass = { sender: Hex; recvTime: string; signature: Hex }

export async function signFlinch(net: Net, key: PrivateKeyAccount, sender: Hex, size: number, trigger: number, m: Market, o: { days?: number; floor?: number } = {}) {
  const expires = Math.floor(Date.now() / 1000) + (o.days ?? PLAN.days) * 86400
  const order: Order = {
    sender, priceX18: snap(toX18(trigger * (o.floor ?? PLAN.floor)), m.tick), amount: -snap(toX18(size), m.lot), expiration: BigInt(expires),
    nonce: (BigInt(Date.now() + 60_000) << 20n) + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] & 0xfffff), appendix: 1n | PRICE_TRIGGER,
  }
  const typed = typedOrder(net, order), signature = await key.signTypedData(typed)
  const wire = Object.fromEntries(Object.entries(order).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]))
  const body = { place_order: { product_id: PERP, order: wire, signature, trigger: { price_trigger: { price_requirement: { oracle_price_below: snap(toX18(trigger), m.tick).toString() } } } } }
  return { body, digest: hashTypedData(typed), trigger, floor: num(order.priceX18), size: -num(order.amount), expires }
}

const trig = (net: Net) => ({ ...net, gateway: net.trigger })
export const place = (net: Net, body: unknown) => call(trig(net), 'execute', body)

const typedPass = (net: Net, sender: Hex, until: string) => ({
  domain: { name: 'Nado', version: '0.0.1', chainId: net.chainId, verifyingContract: net.endpoint },
  types: { ListTriggerOrders: [{ name: 'sender', type: 'bytes32' }, { name: 'recvTime', type: 'uint64' }] }, primaryType: 'ListTriggerOrders', message: { sender, recvTime: BigInt(until) },
}) as const
/** Signed permission to list this account's waiting orders until `until` (ms). It can't trade, cancel or withdraw. */
export const signPass = async (net: Net, key: PrivateKeyAccount, sender: Hex, until: number): Promise<Pass> =>
  ({ sender, recvTime: String(until), signature: await key.signTypedData(typedPass(net, sender, String(until))) })
/** Who signed a pass, so the watchdog can check it came from the key the borrower linked. */
export const passSigner = (net: Net, p: Pass): Promise<Address> => recoverTypedDataAddress({ ...typedPass(net, p.sender, p.recvTime), signature: p.signature })
export const listOrders = (net: Net, p: Pass) => call(trig(net), 'query', { type: 'list_trigger_orders', tx: { sender: p.sender, recvTime: p.recvTime }, signature: p.signature, product_ids: [PERP], limit: 50 })
