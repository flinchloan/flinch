import type { Address } from 'viem'
/** Where our factory lives on each network. `limits` is false for the first test factory, which had none. */
export const FACTORIES: Record<'test' | 'ink', { address: Address; limits: boolean } | null> = {
  test: { address: '0xc9386f08825df01f6bf5d0da0a639a758ab0389a', limits: true },
  ink: null, // not deployed
}
