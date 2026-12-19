// DMA1 (TRM chapter 8; ZADANI.md §8.4). Registers (AHB, 0x40020000): INTFR +0, INTFCR +4, then per channel n = 1…7 at 0x08 + 0x14 · (n − 1):
// CFGRn +0, CNTRn +4, PADDRn +8, MADDRn +0xC.
//   CFGR: EN 0, TCIE 1, HTIE 2, TEIE 3, DIR 4 (1 = memory → peripheral), CIRC 5, PINC 6, MINC 7, PSIZE [9:8], MSIZE [11:10], PL [13:12], MEM2MEM 14.
//   INTFR: per channel GIF (4(n−1)), TCIF (+1), HTIF (+2), TEIF (+3); INTFCR clears them by writing 1.
//
// MODEL. A channel is READY when it is enabled, has data to transfer (CNTR > 0) and a request: mem2mem is always requested, a peripheral channel is
// requested by a pulse (`request`: timers, ADC, USART TXE / RXNE, TRM table 8-2) or by a level of the peripheral (`levels`: I2C, SPI). The DMA controller serves
// ONE transfer of one data unit at a time (TRM 8.2.2: the arbitration is per transfer, priority PL then the lower channel number): it reads the source and writes the
// destination on the bus (`bus.read` / `bus.write`: the same side effects as for the CPU) and is busy for `dma.transfer` cycles (A-026); with the calibrated model the CPU is
// delayed by `dma.cpu.stall` cycles per transfer. The writes of a transfer get the time of the transfer (`ChipContext.busTimeNs`), not of the instruction under way.
// Flags: HTIF when CNTR passes half of the count, TCIF at the end; circular mode reloads CNTR and the addresses; a bus error sets TEIF and disables the channel (strict faults).
// TIMES (Q7, decided 2026-12-19, measured C5.* of calibration stage 4, docs/TIMING.md): the first transfer of a pulse request, and of a memory-to-memory channel from the write of
// EN, comes `dma.req.delay` cycles after it (C5.TS.P2M.LAT, C5.TS.M2M.FIRST); HTIF and TCIF are set `dma.tc.delay` cycles after their transfer (C5.M2M.TC.K, C5.TS.*.TCIRQ).
// A level request (I2C, SPI) is served without the delay: not measured (A-026).
// The interrupt of channel n (IRQ 22 + n − 1) is a level (flag ∧ enable), requested again after `mret`.
//
// REGISTERS AND REQUESTS as measured on the chip (`firmware/dma_probe`, calibration/2026-12-13/dma-probe-e8f1abcd5331be73.log; A-026):
// - The end of a transfer in normal mode leaves EN = 1; CNTR reads 0 (TRM 8.2.1: only a transfer error clears EN).
// - CNTR reads the transfers outstanding, enabled or not. Enabling takes the addresses from PADDR / MADDR and keeps the count.
// - CNTR, PADDR and MADDR accept a write while EN = 1 (TRM 8.2.2 says they cannot): a count is also the reload value and keeps the current
//   addresses, an address replaces the current one. The end of a count (both modes) takes the addresses from the registers again.
// - A pulse request (timer, ADC, USART) waits until a transfer serves it, one per channel, also when the channel is off; the peripheral reset of the
//   peripheral that made it drops it (`dropRequests`).
//
// SLEEP of the CH32V003 as measured on two chips (`RCCPROBE sramen.sleep` of firmware/probe_rcc_a, docs/RCC.md): while the core sleeps (`wfi`, WFE) the DMA transfers nothing, whatever its source or
// target is and whatever RCC_AHBPCENR.SRAMEN says. Of the requests of 2 ms only the last one is left when the core wakes up. The manual lets the peripherals run on in the sleep (TRM 2.3).
// The CH32V00x (variant `v00x`, not measured) transfers in the sleep as before.
//
// A transfer waits for the other chips like an instruction (`waits`, docs/CAUSAL.md rules 1 and 5): when it reads a register whose value depends on a net that another chip has not written
// up to the time of the transfer (GPIOx_INDR, the flags and the data of a receiver), or writes one that depends on the input nets.
import { BusStatus } from '../bus/bus';
import { flashOffset, ramOffset } from '../bus/memmap';
import { CpuState } from '../cpu/cpu';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

const EN = 1 << 0;
const TCIE = 1 << 1;
const HTIE = 1 << 2;
const TEIE = 1 << 3;
const DIR = 1 << 4;
const CIRC = 1 << 5;
const PINC = 1 << 6;
const MINC = 1 << 7;
const MEM2MEM = 1 << 14;
const CFGR_MASK = 0x7fff;
const GIF = 1;
const TCIF = 2;
const HTIF = 4;
const TEIF = 8;
/** Who made a pulse request (a bit of `pending`): the ADC, a timer by its unit number (TIM1 = 1, TIM2 = 2, TIM3 = 3), a USART by its instance (0, 1). */
export const DMA_SOURCE_ADC = 1;
export const dmaSourceTimer = (unit: number): number => 1 << unit;
export const dmaSourceUsart = (instance: number): number => 16 << instance;

export class Dma extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private intfr = 0;
  private readonly cfgr: number[];
  private readonly cntr: number[];
  private readonly paddr: number[];
  private readonly maddr: number[];
  /** Current pointers and the remaining count (CNTR reads `curN`; `cntr` is the value written last, which the circular mode reloads). */
  private readonly curP: number[];
  private readonly curM: number[];
  private readonly curN: number[];
  /** Pulse requests waiting for the channel: the bits of the sources that made them (`DMA_SOURCE_ADC`, `dmaSourceTimer`). */
  private readonly pending: number[];
  private busyUntil = 0;
  /** The cycle from which the pulse request (or the enabled memory-to-memory channel) may be served (`dma.req.delay`, Q7). */
  private readonly due: number[];
  /** Flags of a finished transfer that are set at `flagAt` (−1: none; `dma.tc.delay`, Q7). */
  private readonly flagAt: number[];
  private readonly flagBits: number[];
  private readonly high: number[];
  /** Level requests of the peripherals per channel (SPI TXE / RXNE, …): called when the DMA looks for work. */
  readonly levels: Array<Array<() => boolean>>;
  /** Number of channels. */
  private readonly n: number;
  /** The controller stands while the core sleeps. */
  private readonly sleeps: boolean;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    const n = (this.n = def.params['channels']!);
    const zeros = (): number[] => new Array<number>(n).fill(0);
    this.cfgr = zeros();
    this.cntr = zeros();
    this.paddr = zeros();
    this.maddr = zeros();
    this.curP = zeros();
    this.curM = zeros();
    this.curN = zeros();
    this.pending = zeros();
    this.due = zeros();
    this.flagAt = new Array<number>(n).fill(-1);
    this.flagBits = zeros();
    this.high = zeros();
    this.sleeps = def.variant !== 'v00x';
    this.levels = Array.from({ length: n }, () => []);
    ctx.sched.setHandler(EventKind.DMA_RUN, (cycle) => this.run(cycle));
    ctx.sched.setSyncCheck(EventKind.DMA_RUN, (cycle) => this.waits(cycle));
    ctx.sched.setHandler(EventKind.DMA_FLAG, (cycle) => this.landFlags(cycle));
  }

  private reqDelay(): number {
    return this.ctx.cpu.getTimingModel().dmaReqDelay;
  }

  // ---------------------------------------------------------------- requests

  /** The peripheral `source` requests one transfer of channel `ch` (0…6), at `cycle` (of its event, which may lie within the instruction under way). */
  request(ch: number, source: number, cycle = this.ctx.cpu.cycles): void {
    if (this.pending[ch] === 0) this.due[ch] = cycle + this.reqDelay();
    this.pending[ch] = this.pending[ch]! | source;
    this.arm(cycle);
  }

  /** The peripheral `source` was reset: its requests that nobody served are gone. */
  dropRequests(source: number): void {
    for (let ch = 0; ch < this.n; ch++) this.pending[ch] = this.pending[ch]! & ~source;
    this.arm();
  }

  /** Transfers left on channel `ch` (0…6) while it is enabled, else 0 (I2C1 CTLR2.LAST looks at it). */
  remaining(ch: number): number {
    return (this.cfgr[ch]! & EN) !== 0 ? this.curN[ch]! : 0;
  }

  /** The level request of a peripheral may have risen (a flag was set, an enable bit written). */
  poke(): void {
    this.arm();
  }

  /** The cycle from which channel `ch` has a transfer to make (a pulse request and a memory-to-memory channel after `dma.req.delay`, a level at once), −1: none. */
  private readyAt(ch: number): number {
    const c = this.cfgr[ch]!;
    if ((c & EN) === 0 || this.curN[ch]! <= 0) return -1;
    if ((c & MEM2MEM) !== 0 || this.pending[ch] !== 0) return this.due[ch]!;
    for (const f of this.levels[ch]!) if (f()) return 0;
    return -1;
  }

  /** Schedule the next transfer when some channel is ready. */
  private arm(from = this.ctx.cpu.cycles): void {
    const s = this.ctx.sched;
    s.cancel(EventKind.DMA_RUN);
    let at = Infinity;
    for (let ch = 0; ch < this.n; ch++) {
      const r = this.readyAt(ch);
      if (r >= 0 && r < at) at = r;
    }
    if (at === Infinity) return;
    if (this.asleep()) {
      this.ctx.warn('W-DMA-SLEEP', 'a DMA request while the core sleeps: the DMA of this chip stands until the core wakes up (docs/RCC.md)');
      return;
    }
    s.schedule(Math.max(this.busyUntil, from, at), EventKind.DMA_RUN);
  }

  private asleep(): boolean {
    return this.sleeps && this.ctx.cpu.state === CpuState.SLEEP && !this.ctx.cpu.flashWait; // a core that waits for the flash does not stop the DMA (`dma.stalled`)
  }

  /** The core woke up: the requests that wait are served. */
  onWake(): void {
    this.arm();
  }

  /** The next transfer reads the flash while its controller works: it waits (CH32V003, `dma.*`). */
  private flashBlocks(ch: number): boolean {
    const { bus } = this.ctx;
    if (bus.flashClosed === 0) return false;
    const c = this.cfgr[ch]!;
    return flashOffset(bus.mem, (c & (MEM2MEM | DIR)) === DIR ? this.curM[ch]! : this.curP[ch]!) >= 0;
  }

  /** The flash answers again. */
  onFlashReady(): void {
    this.arm();
  }

  /** The channel ready at `cycle` with the highest priority (PL, then the lower number), -1: none. */
  private next(cycle: number): number {
    let best = -1;
    let bestPl = -1;
    for (let ch = 0; ch < this.n; ch++) {
      const r = this.readyAt(ch);
      if (r < 0 || r > cycle) continue;
      const pl = (this.cfgr[ch]! >>> 12) & 3;
      if (pl > bestPl) { best = ch; bestPl = pl; }
    }
    return best;
  }

  /** Does the next transfer read or write a register that depends on nets whose other drivers are behind (docs/CAUSAL.md rules 1 and 5)? A sync check: no state is changed. */
  private waits(cycle: number): boolean {
    if (this.asleep()) return false;
    const ch = this.next(cycle);
    if (ch < 0 || this.flashBlocks(ch)) return false;
    const { ctx } = this;
    const c = this.cfgr[ch]!;
    const fromMem = (c & (MEM2MEM | DIR)) === DIR;
    const source = fromMem ? this.curM[ch]! : this.curP[ch]!;
    const target = fromMem ? this.curP[ch]! : this.curM[ch]!;
    const { bus } = ctx;
    const sourceSize = 1 << ((c >>> (fromMem ? 10 : 8)) & 3);
    ctx.busTimeNs = ctx.time.timeOf(cycle);
    try {
      if (ramOffset(bus.mem, source) < 0 && bus.readWaits(source, sourceSize)) return true;
      return ramOffset(bus.mem, target) < 0 && bus.writeWaits(target, 1 << ((c >>> (fromMem ? 8 : 10)) & 3), bus.peek(source, sourceSize));
    } finally {
      ctx.busTimeNs = null;
    }
  }

  /** One transfer of the next channel. */
  private run(cycle: number): void {
    if (this.asleep()) return; // the core fell asleep before the transfer
    const best = this.next(cycle);
    if (best < 0 || this.flashBlocks(best)) return;
    const usedSram = this.transfer(best, cycle);
    const tm = this.ctx.cpu.getTimingModel();
    this.busyUntil = cycle + Math.max(1, tm.dmaTransferCycles);
    // the CPU waits only when it runs from SRAM while the transfer uses the SRAM (measured 2026-12-12: an ALU loop in flash beside a
    // SRAM-to-SRAM transfer is not delayed, docs/ANALYZA-Q024.md J5; data accesses of the CPU to SRAM are not modelled yet)
    if (tm.dmaCpuStallCycles > 0 && this.ctx.cpu.state === CpuState.RUNNING && usedSram && ramOffset(this.ctx.bus.mem, this.ctx.cpu.pc) >= 0) {
      this.ctx.cpu.cycles += tm.dmaCpuStallCycles;
    }
    this.arm();
  }

  /** One transfer of channel `ch`; true when it read or wrote the SRAM. */
  private transfer(ch: number, cycle: number): boolean {
    const ctx = this.ctx;
    const c = this.cfgr[ch]!;
    const psize = 1 << ((c >>> 8) & 3);
    const msize = 1 << ((c >>> 10) & 3);
    const m2m = (c & MEM2MEM) !== 0;
    if (!m2m) this.pending[ch] = 0;
    const fromMem = !m2m && (c & DIR) !== 0;
    const srcAddr = fromMem ? this.curM[ch]! : this.curP[ch]!;
    const dstAddr = fromMem ? this.curP[ch]! : this.curM[ch]!;
    const srcSize = fromMem ? msize : psize;
    const dstSize = fromMem ? psize : msize;
    const bus = ctx.bus;
    ctx.busTimeNs = ctx.time.timeOf(cycle);
    let fault = false;
    try {
      const v = bus.read(srcAddr, srcSize);
      if (bus.status === BusStatus.FAULT) fault = true;
      else {
        bus.write(dstAddr, dstSize, srcSize === 4 && dstSize < 4 ? v & (dstSize === 2 ? 0xffff : 0xff) : v, true);
        if (bus.status === BusStatus.FAULT) fault = true;
      }
    } finally {
      ctx.busTimeNs = null;
    }
    if (fault) {
      this.intfr |= (TEIF | GIF) << (4 * ch);
      this.cfgr[ch] = c & ~EN; // a transfer error disables the channel (TRM 8.3.1 TEIF)
      this.updateIrq();
      return false;
    }
    const mem = bus.mem;
    const usedSram = ramOffset(mem, srcAddr) >= 0 || ramOffset(mem, dstAddr) >= 0;
    // addresses advance by the size of the unit (PINC / MINC)
    if ((c & PINC) !== 0) this.curP[ch] = (this.curP[ch]! + psize) >>> 0;
    if ((c & MINC) !== 0) this.curM[ch] = (this.curM[ch]! + msize) >>> 0;
    const total = this.cntr[ch]!;
    const n = this.curN[ch]! - 1;
    this.curN[ch] = n;
    const half = total >> 1;
    let flags = 0;
    if (half > 0 && n === total - half) flags |= HTIF; // the first half of the units has been transferred
    if (n === 0) {
      flags |= TCIF;
      // circular mode reloads the count and goes on (TRM 8.2.1); in normal mode the channel stays enabled with nothing left (measured)
      if ((c & CIRC) !== 0) this.curN[ch] = total;
      this.curP[ch] = this.paddr[ch]!;
      this.curM[ch] = this.maddr[ch]!;
    }
    if (flags !== 0) {
      const delay = this.ctx.cpu.getTimingModel().dmaTcDelay;
      if (delay <= 0) {
        this.intfr |= (flags | GIF) << (4 * ch);
        this.updateIrq();
      } else {
        // the flags come `dma.tc.delay` after the transfer (Q7); flags of an earlier transfer of the channel that are still on their way land now
        if (this.flagAt[ch]! >= 0) this.intfr |= (this.flagBits[ch]! | GIF) << (4 * ch);
        this.flagBits[ch] = flags;
        this.flagAt[ch] = cycle + delay;
        this.armFlags();
      }
    }
    return usedSram;
  }

  private armFlags(): void {
    const s = this.ctx.sched;
    s.cancel(EventKind.DMA_FLAG);
    let at = Infinity;
    for (let ch = 0; ch < this.n; ch++) if (this.flagAt[ch]! >= 0 && this.flagAt[ch]! < at) at = this.flagAt[ch]!;
    if (at !== Infinity) s.schedule(at, EventKind.DMA_FLAG);
  }

  /** The delayed flags of the transfers due at `cycle` are set. */
  private landFlags(cycle: number): void {
    for (let ch = 0; ch < this.n; ch++) {
      if (this.flagAt[ch]! < 0 || this.flagAt[ch]! > cycle) continue;
      this.intfr |= (this.flagBits[ch]! | GIF) << (4 * ch);
      this.flagAt[ch] = -1;
      this.flagBits[ch] = 0;
    }
    this.updateIrq();
    this.armFlags();
  }

  // ------------------------------------------------------------ interrupts

  private irqLevel(ch: number): number {
    const f = (this.intfr >>> (4 * ch)) & 0xf;
    const c = this.cfgr[ch]!;
    return ((f & TCIF) !== 0 && (c & TCIE) !== 0) || ((f & HTIF) !== 0 && (c & HTIE) !== 0) || ((f & TEIF) !== 0 && (c & TEIE) !== 0) ? 1 : 0;
  }

  private updateIrq(): void {
    for (let ch = 0; ch < this.n; ch++) {
      const h = this.irqLevel(ch);
      if (h === 1 && this.high[ch] === 0) this.pfic.setPending(this.def.irq['CH1']! + ch);
      this.high[ch] = h;
    }
  }

  onInterruptReturn(irq: number): void {
    const ch = irq - this.def.irq['CH1']!;
    if (ch < 0 || ch >= this.n) return;
    this.high[ch] = 0;
    this.updateIrq();
  }

  // ------------------------------------------------------------------- bus

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return;
    this.ctx.warn('W-CLK', 'DMA1 accessed while its clock is disabled (RCC_AHBPCENR.DMA1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    if (off === 0x00) return this.intfr;
    if (off === 0x04) return 0;
    const ch = Math.floor((off - 0x08) / 0x14);
    if (ch < 0 || ch >= this.n) return 0;
    switch ((off - 0x08) % 0x14) {
      case 0: return this.cfgr[ch]!;
      case 4: return this.curN[ch]!; // CNTR: the transfers outstanding (TRM 8.2.1), also with the channel off
      case 8: return this.paddr[ch]!;
      case 12: return this.maddr[ch]!;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    if (off === 0x04) {
      // INTFCR: CGIFx clears the three flags of the channel, CTCIFx, CHTIFx, CTEIFx one each
      for (let ch = 0; ch < this.n; ch++) {
        const m = (v >>> (4 * ch)) & 0xf;
        this.intfr &= ~((m & GIF ? 0xf : m) << (4 * ch));
      }
      this.updateIrq();
      return;
    }
    if (off === 0x00) return; // read only
    const ch = Math.floor((off - 0x08) / 0x14);
    if (ch < 0 || ch >= this.n) return;
    switch ((off - 0x08) % 0x14) {
      case 0: {
        const was = this.cfgr[ch]!;
        this.cfgr[ch] = v & CFGR_MASK;
        if ((was & EN) === 0 && (v & EN) !== 0) this.start(ch);
        this.updateIrq();
        this.arm();
        break;
      }
      case 4:
        // TRM 8.2.2 calls CNTR read only while EN = 1; the chip takes the write (measured; examples/tim1_capture_dma relies on it, A-026)
        this.cntr[ch] = this.curN[ch] = v & 0xffff;
        if ((this.cfgr[ch]! & EN) !== 0) this.due[ch] = Math.max(this.due[ch]!, this.ctx.cpu.cycles + this.reqDelay()); // a new count of an enabled channel starts like the enable (assumed, A-026)
        this.arm();
        break;
      case 8: this.paddr[ch] = this.curP[ch] = v; break;
      case 12: this.maddr[ch] = this.curM[ch] = v; break;
      default: break;
    }
  }

  /** The channel was enabled: the addresses start from the registers, the count is what is left; the first transfer comes `dma.req.delay` later (Q7, C5.TS.M2M.FIRST). */
  private start(ch: number): void {
    this.curP[ch] = this.paddr[ch]!;
    this.curM[ch] = this.maddr[ch]!;
    this.due[ch] = Math.max(this.due[ch]!, this.ctx.cpu.cycles + this.reqDelay());
  }

  reset(): void {
    this.intfr = 0;
    for (let i = 0; i < this.n; i++) {
      this.cfgr[i] = this.cntr[i] = this.paddr[i] = this.maddr[i] = this.curP[i] = this.curM[i] = this.curN[i] = this.pending[i] = this.high[i] = 0;
      this.due[i] = this.flagBits[i] = 0;
      this.flagAt[i] = -1;
    }
    this.busyUntil = 0;
    this.ctx.sched.cancel(EventKind.DMA_RUN);
    this.ctx.sched.cancel(EventKind.DMA_FLAG);
  }

  visitState(a: StateArchive): void {
    this.intfr = a.num('intfr', this.intfr);
    this.busyUntil = a.num('busyUntil', this.busyUntil);
    a.f64s('cfgr', this.cfgr);
    a.f64s('cntr', this.cntr);
    a.f64s('paddr', this.paddr);
    a.f64s('maddr', this.maddr);
    a.f64s('curP', this.curP);
    a.f64s('curM', this.curM);
    a.f64s('curN', this.curN);
    a.f64s('pending', this.pending);
    a.f64s('due', this.due);
    a.f64s('flagAt', this.flagAt);
    a.f64s('flagBits', this.flagBits);
    a.u8s('high', this.high);
  }
}
