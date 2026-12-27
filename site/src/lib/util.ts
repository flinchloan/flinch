import type { Prices } from './model'
export const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!
export const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)]
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
export const day = (d: Date, year = true) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
export const still = matchMedia('(prefers-reduced-motion: reduce)').matches
let cache: Promise<Prices> | null = null
export const loadPrices = () => (cache ??= fetch('/data/btc.json').then((r) => { if (!r.ok) throw new Error('prices ' + r.status); return r.json() }))
const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], t))).join(' ')})`
const MANTLE = [255, 169, 188], HOT = [240, 67, 30]
/** Skin colour for a loan: calm pink at 60% borrowed, alarm red at 87%. */
export const skin = (ltv: number) => mix(MANTLE, HOT, clamp((ltv - 0.6) / 0.27))
