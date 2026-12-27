/**
 * Runs every 5 minutes, apart from the watchdog. When something's wrong it fails on purpose, and Railway emails about the failure.
 * One email when a problem starts, then one an hour, so a long outage doesn't bury the inbox.
 */
export const shouldRing = (seconds: number, every = 300) => seconds % 3600 < every

if (import.meta.main) {
  const url = process.env.HEALTH_URL
  if (!url) throw new Error('Set HEALTH_URL')
  let said: { problems: { what: string; seconds: number }[] } | undefined, why = ''
  for (let i = 0; i < 4 && !said; i++) {
    if (i) await new Promise((r) => setTimeout(r, 15_000)) // it might just be restarting
    try {
      const j: any = await (await fetch(url, { signal: AbortSignal.timeout(10_000) })).json()
      if (Array.isArray(j?.problems)) said = j
      else why = JSON.stringify(j).slice(0, 200)
    } catch (e: any) { why = e.message }
  }
  if (!said) { console.error('The watchdog is not answering:', why); process.exit(1) }
  for (const p of said.problems) console.error(`${p.what} (for ${Math.round(p.seconds / 60)} min)`)
  if (said.problems.some((p) => shouldRing(p.seconds))) process.exit(1)
  console.log(said.problems.length ? 'Still wrong. Already rang about it this hour.' : 'All good.')
}
