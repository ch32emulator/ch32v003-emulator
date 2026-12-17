// The LSI as a signal: the clock that TIM1_IREMAP (AFIO_PCFR1 bit 23, TRM 7.3.2.1) puts on the input of TIM1 CH1 instead of the pin, so that a program can measure it against HCLK.
// Like the MCO it is not made of events: its edges follow from the time at which the LSI was switched on (`ClockDriver`). It lies on a net of its own, which no pin and no other chip
// can reach and which is not in the list of the nets of the board.
//
// Measured on two chips (docs/GPIO.md, firmware/probe_gpio_a lsi.*, val.lsi.*; docs/RCC.md): about 116 and 121 kHz, duty cycle 50 %. The frequency of a chip is `clock.lsiHz` of its
// configuration (P11 a): typically 128 kHz (datasheet table 3-12), the variation mode draws 100 to 150 kHz. The IWDG and the auto-wakeup count the same edges (`count`, `timeOfEdge`).
import { Net } from '../nets/netset';
import type { StateArchive, Stateful } from '../snapshot/state';
import type { ChipContext } from './context';
import { ClockDriver } from './mco';
import type { Rcc } from './rcc';

/** Id of the net of the LSI: none of the nets of a board. */
const LSI_NET = 0x7fff_ffff;

export class LsiSignal implements Stateful {
  readonly net: Net;
  private readonly driver: ClockDriver;
  /**
   * The same rising edges as numbers for the IWDG and the auto-wakeup of the CH32V003 (docs/PWR.md): the first edge of the chip is 1, the count stands while the LSI is off and goes on
   * with the next edge. `base`: the edges before the present run of the LSI, which began at `t0` with `hz` (0: it does not run).
   */
  private base = 0;
  private t0 = 0;
  private hz = 0;
  /** Told when the LSI starts or stops. */
  readonly listeners: Array<() => void> = [];

  constructor(
    private readonly ctx: ChipContext,
    private readonly rcc: Rcc,
  ) {
    this.driver = new ClockDriver(ctx, ctx.index, 'LSI');
    this.net = new Net(LSI_NET, `chip${ctx.index}.LSI`, [this.driver]);
    rcc.mcoListeners.push(() => this.refresh());
  }

  /** The LSI started or stopped: LSIRDY. */
  refresh(): void {
    const hz = this.rcc.lsiReady ? this.rcc.clock.lsiHz : 0;
    this.driver.setHz(hz);
    if (hz === this.hz) return;
    const t = this.ctx.keyTimeNs();
    this.base = this.count(t);
    this.t0 = t;
    this.hz = hz;
    for (const f of this.listeners) f();
  }

  /** Does it run? */
  get running(): boolean {
    return this.hz > 0;
  }

  /** The number of the last rising edge at or before `t` (now or a moment ago). */
  count(t: number): number {
    if (this.hz === 0 || t < this.t0) return this.base;
    let k = Math.floor(((t - this.t0) * this.hz) / 1e9) + 1;
    while (this.edge(k + 1) <= t) k++;
    while (k > 1 && this.edge(k) > t) k--;
    return this.base + k;
  }

  /** Board time of the `k`-th rising edge of the present run: the odd half periods begin there (see `ClockDriver`). */
  private edge(k: number): number {
    return this.t0 + Math.ceil(((k - 1) * 1e9) / this.hz);
  }

  /** Board time of edge `n` (Infinity: the LSI stands). */
  timeOfEdge(n: number): number {
    return this.hz === 0 ? Infinity : this.edge(Math.max(1, n - this.base));
  }

  visitState(a: StateArchive): void {
    this.driver.visitState(a);
    this.base = a.num('base', this.base);
    this.t0 = a.num('t0', this.t0);
    this.hz = a.num('hz', this.hz);
  }
}
