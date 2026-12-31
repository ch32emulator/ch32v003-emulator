// Interface of the board components (ZADANI.md §6.1): passive parts, parts with behaviour (generator, later
// I2C/SPI devices, analog sources) and pure visualisations (LED). A component has named terminals, each of
// which sits on a net; it may drive its terminals (it is a net driver like a pin), it has a key index of its own
// (N + order, §6.2), a serializable state and a description for the UI.
import type { NetDriver } from '../nets/driver';
import type { Stateful } from '../snapshot/state';

export interface ComponentEnv {
  /** Key index of this component: the number of chips + its order (§6.2). */
  readonly index: number;
  /** End of the running batch (ns): components that react only to the UI change at its boundaries (§6.6). */
  batchEnd(): number;
  /** Seed of the board, for what a component draws (`random/draw.ts`, §6.8); 0 when absent. */
  readonly seed?: number;
  /** What the wiring of the board says about this component (`board/wiring.ts`); absent for a component created on its own. */
  readonly wiring?: ComponentWiring;
}

/** What the wiring of the board makes of one component (`resolveWiring`); only what concerns its type is there. */
export interface ComponentWiring {
  /** Resistor to a supply symbol: the terminal on the signal, and where it is pulled. */
  readonly pull?: { readonly terminal: 'a' | 'b'; readonly to: 'gnd' | 'vdd' };
  /** Button: the terminal it drives while pressed, and the level; null: it is wired so that it does nothing. */
  readonly button?: { readonly terminal: 'a' | 'b'; readonly to: 'gnd' | 'vdd' } | null;
  /** Rotary encoder: the supply its common terminal is on; null: none, so its contacts do nothing. */
  readonly common?: 'gnd' | 'vdd' | null;
  /** LED: the cathode is on the ground (short form), on a net, or nowhere. */
  readonly cathode?: 'gnd' | 'net' | 'open';
  /** Voltage of a high level that the component gives to a terminal, where the wiring says it (ERC-005). */
  readonly volts?: Readonly<Record<string, number>>;
}

/** What the UI needs to draw a component. */
export interface ComponentView {
  readonly id: string;
  readonly type: string;
  /** Free-form properties for the UI (colour, pressed, …). */
  readonly props: Readonly<Record<string, string | number | boolean>>;
}

export interface Component extends Stateful {
  readonly id: string;
  readonly type: string;
  readonly terminals: readonly string[];
  /** The driver of a terminal, or null for a terminal that only reads the net (e.g. the LED's anode). */
  driver(terminal: string): NetDriver | null;
  view(): ComponentView;
  // `visitState` (Stateful): the state as named, typed fields (snapshot/state.ts). The histories of the drivers are not part of it: they
  // are truncated when the board goes back (§7.1).
}

/** One entry of `board.json` `components` (validated by `parseBoardJson`). */
export interface ComponentSpec {
  readonly id: string;
  readonly type: string;
  readonly [key: string]: unknown;
}
