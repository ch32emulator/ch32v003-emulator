// Sensitive inputs (ZADANI.md §6.4 pravidlo 2): a net on which a chip reacts asynchronously, without a CPU read.
// The scheduler of M9 bounds how far a chip may run ahead of the drivers of such nets: its horizon is the minimum of
// "earliest possible change of the driver + semantic lookahead" over the sensitive inputs. The lookahead is a
// FUNCTION OF THE STATE of the peripheral (the shortest time in which a change of the input - or its absence - can
// influence anything visible to the CPU, DMA or another output); 0 is always correct, only slower.

export interface SensitiveInput {
  /** Id of the net that is watched. */
  readonly netId: number;
  /** Which peripheral watches it, e.g. `EXTI3`, `USART1.RX`. */
  readonly source: string;
  /**
   * Semantic lookahead in nanoseconds for the CURRENT state of the peripheral (a lower bound, ≥ 0; Infinity: no
   * asynchronous effect is enabled, only reads by the CPU (§6.4 pravidlo 1) depend on the input).
   */
  readonly lookaheadNs: number;
  /**
   * Board time before which this input cannot have any effect, whatever the driver does (0: no such bound): a frame that
   * is being received completes at a known time, an idle window ends at a known time. The scheduler of M9 limits the
   * chip to the horizon `max(notBeforeNs, E + lookaheadNs)` of every entry, E = earliest possible change of the driver.
   */
  readonly notBeforeNs: number;
}

/** A peripheral that watches nets. */
export interface SensitiveSource {
  /** The nets the peripheral reacts to NOW (disabled or idle peripherals return none). */
  sensitiveInputs(): readonly SensitiveInput[];
}
