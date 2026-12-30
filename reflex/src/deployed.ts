import type { Address } from 'viem'
/** Where our factory lives on each network. */
export const FACTORIES: Record<'test' | 'ink', Address | null> = {
  test: '0x46429954117baf430a65b5782fcd7a62206ef4b4',
  ink: null, // not deployed
}
