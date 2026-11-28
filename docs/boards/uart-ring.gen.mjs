// Generator of a board (ZADANI.md §6.9): `n` chips in a ring on USART1, chip 0 is the head that starts the token.
//   emu sweep --board docs/boards/uart-ring.gen.mjs --param n=2,5,10,20 --profile standalone --seeds 1..3 --until 40ms \
//     --expect var:c0.g_done==1 --expect var:c0.g_chips==... (the head learns the size of the ring itself: var:c0.g_rounds==3)
// Parameters: n (number of chips, default 4), hsiSpread (ppm: the deviation of the HSI of chip k is k·hsiSpread, default: from the seed).
export default function board(params) {
  const n = Number(params.n ?? 4);
  if (!Number.isInteger(n) || n < 2) throw new Error('n must be an integer ≥ 2');
  const spread = params.hsiSpread === undefined ? undefined : Number(params.hsiSpread);
  const chips = Array.from({ length: n }, (_, k) => ({
    id: `c${k}`,
    firmware: `../../firmware/prebuilt/${k === 0 ? 'uart_ring_head' : 'uart_ring_node'}.elf`,
    ...(spread !== undefined ? { clock: { hsiHz: 24_000_000 + Math.round((24_000_000 * k * spread) / 1e6) } } : {}),
  }));
  const nets = Array.from({ length: n }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] }));
  return { formatVersion: 1, name: `ring of ${n} chips`, chips, nets };
}
