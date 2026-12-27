/**
 * The loan replay. Deliberately simple and written to be checked:
 * one bitcoin of collateral, hourly prices, three ways to hold the same loan.
 *
 * "kept" = what the borrower still has: bitcoin minus debt, plus the cash they borrowed, plus or minus the short.
 */
export type Prices = { start: number; step: number; low: number[]; close: number[] }
export type Mode = 'kraken' | 'plain' | 'flinch'
export type LoanEvent = { hour: number; type: 'liquidated' | 'flinch'; price: number }
export type Run = { p0: number; debt: number; kept: number[]; ltv: number[]; events: LoanEvent[]; liquidated: boolean; end: number }

export const RULES = {
  krakenRate: 0.065, // Kraken Onchain Borrow, all-in, 14 Dec 2026
  krakenLiq: 0.87, // Tydro liquidation threshold for kBTC
  krakenPenalty: 0.05,
  nadoRate: 0.0285, // Nado USDT0 borrow rate, 26 Dec 2026
  fee: 0.01, // our planned yearly fee
  nadoLiq: 0.97, // Nado maintenance weight for kBTC
  nadoPenalty: 0.006,
  trigger: 0.78, // flinch when debt reaches this share of the collateral
  tradeFee: 0.00085,
}
const YEAR = 8760

export function runLoan(px: Prices, from: number, hours: number, borrow: number, mode: Mode): Run {
  const p0 = px.close[from], debt0 = borrow * p0
  const kept: number[] = [], ltv: number[] = [], events: LoanEvent[] = []
  let debt = debt0, coins = 1
  if (mode === 'kraken') {
    const r = RULES.krakenRate / YEAR
    for (let h = 0; h < hours; h++) {
      const lo = px.low[from + h], c = px.close[from + h]
      debt *= 1 + r
      while (coins > 1e-9 && debt > 1e-6 && debt / (coins * lo) > RULES.krakenLiq) {
        // Aave rule: half the debt, or all of it once health drops under 0.95
        const want = debt / (coins * lo) > RULES.krakenLiq / 0.95 ? debt : debt * 0.5
        const pay = Math.min(want, (coins * lo) / (1 + RULES.krakenPenalty))
        coins -= (pay * (1 + RULES.krakenPenalty)) / lo
        debt -= pay
        events.push({ hour: h, type: 'liquidated', price: lo })
      }
      kept.push(coins * c - debt + debt0)
      ltv.push(coins > 1e-9 ? debt / (coins * c) : 0)
    }
  } else {
    const r = (RULES.nadoRate + RULES.fee) / YEAR
    let short = 0, entry = 0, banked = 0, dead = false, frozen = 0
    for (let h = 0; h < hours; h++) {
      const lo = px.low[from + h], c = px.close[from + h]
      if (dead) { kept.push(frozen); ltv.push(0); continue }
      debt *= 1 + r
      const owed = (p: number) => debt - banked - short * (entry - p)
      if (owed(lo) / lo > RULES.nadoLiq) {
        // Worst case on purpose: we close the whole loan, though Nado may only close part of it
        dead = true
        frozen = lo - owed(lo) - RULES.nadoPenalty * debt + debt0
        events.push({ hour: h, type: 'liquidated', price: lo }); kept.push(frozen); ltv.push(0); continue
      }
      if (mode === 'flinch') {
        // The short stays open for the rest of the replay. Closing it is up to the borrower.
        if (!short && owed(c) / c >= RULES.trigger) { short = 1; entry = c; banked -= c * RULES.tradeFee; events.push({ hour: h, type: 'flinch', price: c }) }
      }
      kept.push(c - owed(c) + debt0)
      ltv.push(owed(c) / c)
    }
  }
  return { p0, debt: debt0, kept, ltv, events, liquidated: events.some((e) => e.type === 'liquidated'), end: kept[kept.length - 1] }
}

export const HOURS = 60 * 24
/** Weekly starts across the whole history: the 102 loans on the home page. */
export const weeklyStarts = (px: Prices) => { const s: number[] = []; for (let i = 0; i < px.close.length - HOURS; i += 168) s.push(i); return s }
export const dateAt = (px: Prices, i: number) => new Date((px.start + i * px.step) * 1000)
export const indexAt = (px: Prices, iso: string) => Math.round((Date.parse(iso) / 1000 - px.start) / px.step)
