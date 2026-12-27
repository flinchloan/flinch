/** Says what state a loan's reflex is in. Used by the page and by the watchdog, so they can't disagree. */
import type { Position } from './nado.ts'

export type State =
  | 'empty' // no debt, so nothing to protect
  | 'off' // debt, but no order waiting
  | 'unseen' // there may be an order, but we have no pass to look
  | 'armed' // the order is waiting on Nado
  | 'stale' // it's waiting, but it's the wrong size, too low, or about to run out
  | 'late' // the price got there and the short didn't open
  | 'flinched' // the short is open
export type Waiting = { digest: string; status: string; why?: string; trigger: number; size: number; expires: number; updated: number }
export type Verdict = { state: State; ltv: number; order?: Waiting; lost?: string }

const n18 = (s: string) => Number(BigInt(s)) / 1e18
/** Nado's answer to "list the waiting orders", boiled down. Newest first. */
export const readOrders = (d: any): Waiting[] => (d.orders as any[]).filter((o) => o.order?.trigger?.price_trigger?.price_requirement?.oracle_price_below).map((o) => {
  const status = typeof o.status === 'string' ? o.status : Object.keys(o.status)[0]
  return {
    digest: o.order.digest, status, why: typeof o.status === 'string' ? undefined : JSON.stringify(o.status[status]).replace(/"/g, ''),
    trigger: n18(o.order.trigger.price_trigger.price_requirement.oracle_price_below), size: -n18(o.order.order.amount), expires: Number(o.order.order.expiration), updated: Number(o.updated_at),
  }
}).sort((a, b) => b.updated - a.updated)

export const LATE = 0.785, STALE = 0.8, WEEK = 7 * 86400

export function judge(p: Pick<Position, 'btc' | 'owed' | 'short'>, price: number, orders: Waiting[] | null, now = Date.now() / 1000): Verdict {
  const ltv = p.btc > 0 ? p.owed / (p.btc * price) : p.owed > 1 ? 1 : 0
  if (p.btc < 1e-6 || p.owed <= 1) return { state: p.short > 0 ? 'flinched' : 'empty', ltv }
  if (p.short >= p.btc * 0.95) return { state: 'flinched', ltv }
  if (!orders) return { state: 'unseen', ltv }
  const all = orders.filter((o) => o.status === 'waiting_price').sort((a, b) => b.trigger - a.trigger), waiting = all[0]
  const firing = orders.find((o) => o.status === 'triggering' || (o.status === 'triggered' && now - o.updated < 600))
  if (ltv >= LATE && (waiting || firing)) return { state: 'late', ltv, order: waiting ?? firing }
  if (waiting) {
    const need = p.btc - p.short, total = all.reduce((n, o) => n + o.size, 0) // two orders at once would short twice the bitcoin
    const size = total < need * 0.95 || total > need * 1.05, low = waiting.trigger < p.owed / (STALE * p.btc), old = waiting.expires - now < WEEK
    return { state: size || low || old ? 'stale' : 'armed', ltv, order: waiting }
  }
  // The borrower swapping the key cancels the order on purpose. Anything else took it away without being asked.
  const last = orders[0], lost = last && now - last.updated < 86400 && ((last.status === 'cancelled' && last.why !== 'linked_signer_changed') || last.status === 'internal_error') ? last.why ?? last.status : undefined
  return { state: 'off', ltv, lost }
}
