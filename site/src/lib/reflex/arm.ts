/** What happens between linking a one-time key and throwing it away. The caller must drop the key when this returns. */
import type { Address, Hex } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import { accountId, call, market, position, trade, type Net, type Position } from './nado.ts'
import { readOrders } from './judge.ts'
import { flinchPrice, listOrders, PLAN, place, signFlinch, signPass, type Pass } from './plan.ts'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(what: string, f: () => Promise<T | false | undefined>, secs: number, every = 1500): Promise<T> {
  let last = ''
  for (const end = Date.now() + secs * 1000; Date.now() < end; await wait(every)) {
    try { const v = await f(); if (v) return v } catch (e: any) { last = ': ' + e.message }
  }
  throw new Error(`${what} took longer than ${secs} seconds${last}`)
}
const linked = async (net: Net, id: Hex) => String((await call(net, 'query', { type: 'linked_signer', subaccount: id })).linked_signer ?? '').toLowerCase()

/** Nado runs requests in order and the key is always linked last. Once it shows, everything sent before it has happened. */
export const waitForKey = (net: Net, loan: Address, key: Address) => until('Linking the key', async () => (await linked(net, accountId(loan))) === key.toLowerCase(), 240)

export type Armed = { digest: Hex; trigger: number; size: number; expires: number; pass: Pass }
export type Outcome = { armed: Armed } | { armed: null; why: 'no debt' | 'already flinched' | 'too small' }

/** Sign the short, hand it to Nado, and check Nado really has it. */
export async function arm(net: Net, key: PrivateKeyAccount, loan: Address): Promise<Outcome> {
  const id = accountId(loan)
  await waitForKey(net, loan, key.address)
  const m = await market(net), p = await position(net, id, m.oracle)
  if (p.owed <= 1) return { armed: null, why: 'no debt' }
  const size = p.btc - p.short
  if (size < p.btc * 0.05) return { armed: null, why: 'already flinched' }
  const trigger = flinchPrice(p.owed, p.btc)
  if (size * trigger * PLAN.floor < m.minUsd) return { armed: null, why: 'too small' }
  const pass = await signPass(net, key, id, Date.now() + PLAN.days * 86400_000)
  // Linking this key cancelled everything older. If an order is waiting, this key placed it and the page was interrupted.
  const before = readOrders(await listOrders(net, pass)).find((o) => o.status === 'waiting_price')
  if (before) return { armed: { digest: before.digest as Hex, trigger: before.trigger, size: before.size, expires: before.expires, pass } }
  const order = await signFlinch(net, key, id, size, trigger, m)
  await place(net, order.body)
  await until('Nado confirming the order', async () => {
    const o = readOrders(await listOrders(net, pass)).find((x) => x.digest === order.digest)
    if (o?.status === 'cancelled' || o?.status === 'internal_error') throw new Error(`Nado dropped it (${o.why ?? o.status})`)
    return !!o
  }, 30)
  return { armed: { digest: order.digest, trigger: order.trigger, size: order.size, expires: order.expires, pass } }
}

/** Close the short. Only ever done because the borrower asked. */
export async function letGo(net: Net, key: PrivateKeyAccount, loan: Address): Promise<Position> {
  const id = accountId(loan), look = async () => { const m = await market(net); return { m, p: await position(net, id, m.oracle) } }
  await waitForKey(net, loan, key.address)
  for (let i = 0; i < 4; i++) {
    const { m, p } = await look()
    if (p.short * m.oracle < 1) return p
    await trade(net, key, id, p.short, m, { reduceOnly: true, slippage: 0.02 })
    await wait(2000)
  }
  const { m, p } = await look()
  if (p.short * m.oracle >= 1) throw new Error(`Part of the short is still open: ${p.short} bitcoin`)
  return p
}
