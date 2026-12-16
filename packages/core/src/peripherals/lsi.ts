// The LSI as a signal: the clock that TIM1_IREMAP (AFIO_PCFR1 bit 23, TRM 7.3.2.1) puts on the input of TIM1 CH1 instead of the pin, so that a program can measure it against HCLK.
// Like the MCO it is not made of events: its edges follow from the time at which the LSI was switched on (`ClockDriver`). It lies on a net of its own, which no pin and no other chip
// can reach and which is not in the list of the nets of the board.
//
// Measured on two chips (docs/GPIO.md, firmware/probe_gpio_a lsi.*, val.lsi.*): 116.6 and 122.0 kHz, duty cycle 50 %; the emulator has the typical 128 kHz of the datasheet
// (table 3-12) like the IWDG and the auto-wakeup.
import { Net } from '../nets/netset';
import type { StateArchive, Stateful } from '../snapshot/state';
import type { ChipContext } from './context';
import { ClockDriver } from './mco';
import type { Rcc } from './rcc';

/** Typical frequency of the LSI (datasheet table 3-12, TRM 3.3.3). */
export const LSI_HZ = 128_000;
/** Id of the net of the LSI: none of the nets of a board. */
const LSI_NET = 0x7fff_ffff;

export class LsiSignal implements Stateful {
  readonly net: Net;
  private readonly driver: ClockDriver;

  constructor(
    ctx: ChipContext,
    private readonly rcc: Rcc,
  ) {
    this.driver = new ClockDriver(ctx, ctx.index, 'LSI');
    this.net = new Net(LSI_NET, `chip${ctx.index}.LSI`, [this.driver]);
    rcc.mcoListeners.push(() => this.refresh());
  }

  /** The LSI started or stopped: LSIRDY. */
  refresh(): void {
    this.driver.setHz(this.rcc.lsiReady ? LSI_HZ : 0);
  }

  visitState(a: StateArchive): void {
    this.driver.visitState(a);
  }
}
