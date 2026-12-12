// Generator of a board (ZADANI.md §6.9, M23): chip A (a CH32V003) sends bytes over USART1, chip B answers with the echo; the PART of chip B is a parameter, so one series
// runs the same test on different chips:
//   emu sweep --board docs/boards/mixed-ping.gen.mjs --param part=CH32V003F4P6,CH32V006F8P7 --seeds 1..5 --until 20ms \
//     --expect var:A.g_ok==5 --expect var:B.g_ok==5 --expect noerc --report ping.csv
// Parameters: part (the part of chip B, default CH32V006F8P7: USART2 with the remapping 3; any CH32V003 part: USART1), vddA, vddB (V, default 3.3).
const V003 = /^CH32V003/;

export default function board(params) {
  const part = String(params.part ?? 'CH32V006F8P7');
  const v003 = V003.test(part);
  const volts = (key) => (params[key] === undefined ? undefined : Number(params[key]));
  const num = (k, v) => {
    if (v !== undefined && !(v > 0)) throw new Error(`${k} must be a positive number of volts`);
    return v === undefined ? {} : { vdd: v };
  };
  return {
    formatVersion: 2,
    name: `A (CH32V003) and B (${part}) over a UART`,
    chips: [
      { id: 'A', part: 'CH32V003F4P6', firmware: '../../firmware/prebuilt/uart_ping_a.elf', ...num('vddA', volts('vddA')) },
      { id: 'B', part, firmware: `../../firmware/prebuilt/${v003 ? 'uart_ping_b' : 'uart_ping_v006_b'}.elf`, ...num('vddB', volts('vddB')) },
    ],
    // chip B on USART1 (PD5 TX, PD6 RX) or, as a CH32V005 / 006 / 007, on USART2 with the remapping 3 (PD2 TX, PD3 RX)
    nets: v003
      ? [{ id: 'AB', pins: ['A.PD5', 'B.PD6'] }, { id: 'BA', pins: ['B.PD5', 'A.PD6'] }]
      : [{ id: 'AB', pins: ['A.PD5', 'B.PD3'] }, { id: 'BA', pins: ['B.PD2', 'A.PD6'] }],
  };
}
