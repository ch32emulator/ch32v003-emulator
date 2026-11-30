// Generator of a board (ZADANI.md §6.9, M13): one I2C master and `n` slave chips on one bus (firmware/multi/i2c_master_slave.c).
//   emu run --board docs/boards/i2c-bus.gen.mjs --param n=10 --until 60ms --expect var:m.g_done==1 --expect var:m.g_found==10 --expect var:m.g_ok==10
// Slave k has the address 0x10 + k: its strap pins PD0, PD2, PD3, PD4 (bits 0..3) are joined to its own PC0 for the bits that are 1.
// Parameters: n (number of slaves, 1…16, default 10), hz (not used by the firmware, kept for sweeps).
const STRAPS = ['PD0', 'PD2', 'PD3', 'PD4'];
export default function board(params) {
  const n = Number(params.n ?? 10);
  if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('n must be an integer 1…16');
  const chips = [{ id: 'm', firmware: '../../firmware/prebuilt/i2c_master_slave_a.elf' }];
  for (let k = 0; k < n; k++) chips.push({ id: `s${k}`, firmware: '../../firmware/prebuilt/i2c_master_slave_b.elf' });
  const ids = chips.map((c) => c.id);
  const nets = [
    { id: 'SDA', pins: [...ids.map((id) => `${id}.PC1`), 'pu_sda.a'] },
    { id: 'SCL', pins: [...ids.map((id) => `${id}.PC2`), 'pu_scl.a'] },
  ];
  for (let k = 0; k < n; k++) {
    const straps = STRAPS.filter((_, b) => ((k >> b) & 1) === 1).map((p) => `s${k}.${p}`);
    if (straps.length > 0) nets.push({ id: `ADDR${k}`, pins: [`s${k}.PC0`, ...straps] });
  }
  const components = [
    { id: 'pu_sda', type: 'pullup', ohms: 4700 },
    { id: 'pu_scl', type: 'pullup', ohms: 4700 },
  ];
  return { formatVersion: 1, name: `I2C bus: 1 master, ${n} slaves`, chips, nets, components };
}
