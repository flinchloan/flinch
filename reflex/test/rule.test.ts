import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { flinchPrice, PLAN } from '../src/plan.ts'
import { HOURS, RULES, runLoan, weeklyStarts } from '../../site/src/lib/model.ts'
const px = JSON.parse(readFileSync(new URL('../../site/public/data/btc.json', import.meta.url), 'utf8'))

/** One loan where the short's price is fixed on day one, the way Nado really holds it. The site's replay rechecks the debt every hour. */
function signedOnce(from: number, borrow: number) {
  const p0 = px.close[from], debt0 = borrow * p0, at = flinchPrice(debt0, 1)
  let debt = debt0, entry = 0, fired = -1
  for (let h = 0; h < HOURS; h++) {
    const lo = px.low[from + h], c = px.close[from + h]
    debt *= 1 + (RULES.nadoRate + RULES.fee) / 8760
    const owed = (p: number) => debt + (entry ? entry * RULES.tradeFee - (entry - p) : 0)
    if (owed(lo) / lo > RULES.nadoLiq) return { liquidated: true, end: 0, fired }
    if (!entry && c <= at) { entry = c; fired = h }
  }
  const c = px.close[from + HOURS - 1]
  return { liquidated: false, end: c - debt - (entry ? entry * RULES.tradeFee - (entry - c) : 0) + debt0, fired }
}
test('signing the short on day one works as well as rechecking every hour, for all 102 loans', () => {
  for (const [borrow, flinches] of [[0.5, 3], [0.6, 30], [0.7, 47]]) {
    let fired = 0, worst = 0, gap = 0
    const starts = weeklyStarts(px)
    for (const s of starts) {
      const real = signedOnce(s, borrow), site = runLoan(px, s, HOURS, borrow, 'flinch')
      assert.equal(real.liquidated, false)
      fired += +(real.fired >= 0); const d = (real.end - site.end) / site.p0; gap += d / starts.length; worst = Math.min(worst, d)
    }
    console.log(`borrow ${borrow * 100}%: ${fired} flinched (site says ${flinches}), average difference ${(gap * 100).toFixed(2)}%, worst ${(worst * 100).toFixed(2)}%`)
    assert.ok(Math.abs(fired - flinches) <= 3 && Math.abs(gap) < 0.003)
  }
})
test('the price it waits for', () => {
  assert.ok(Math.abs(flinchPrice(39000, 1, 0) - 50000) < 1e-9)
  assert.ok(flinchPrice(39000, 1) > 50000 && flinchPrice(39000, 1) < 50000 * 1.01) // a little early, so interest can't make it late
  assert.ok((PLAN.flinchAt / PLAN.floor) < 0.97 && PLAN.floor < 1) // the lowest price it'll sell at is still above where Nado liquidates
})
