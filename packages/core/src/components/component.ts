// Interface of the board components (ZADANI.md §6.1): passive parts, parts with behaviour (generator, later
// I2C/SPI devices, analog sources) and pure visualisations (LED). A component has named terminals, each of
// which sits on a net; it may drive its terminals (it is a net driver like a pin), it has a key index of its own
// (N + order, §6.2), a serializable state and a description for the UI.
import type { NetDriver } from '../nets/driver';

export interface ComponentEnv {
  /** Key index of this component: the number of chips + its order (§6.2). */
  readonly index: number;
  /** End of the running batch (ns): components that react only to the UI change at its boundaries (§6.6). */
  batchEnd(): number;
}

/** What the UI needs to draw a component. */
export interface ComponentView {
  readonly id: string;
  readonly type: string;
  /** Free-form properties for the UI (colour, pressed, …). */
  readonly props: Readonly<Record<string, string | number | boolean>>;
}

export interface Component {
  readonly id: string;
  readonly type: string;
  readonly terminals: readonly string[];
  /** The driver of a terminal, or null for a terminal that only reads the net (e.g. the LED's anode). */
  driver(terminal: string): NetDriver | null;
  view(): ComponentView;
  /** Plain data (components with a history save it here). */
  saveState(): unknown;
  loadState(state: unknown): void;
}

/** One entry of `board.json` `components` (validated by `parseBoardJson`). */
export interface ComponentSpec {
  readonly id: string;
  readonly type: string;
  readonly [key: string]: unknown;
}
