// A serial monitor put on a board by one click (faze/F16-arduino.md, R4; M42): the description of the board with the monitor on the serial line of a chip.
import { componentDesc, partOf, pinName } from '@ch32v003/core';
import type { BoardSpec, NetSpec } from '@ch32v003/core';

export interface SerialPlace {
  /** Pins of the chip; absent: those of its USART1 after a reset. */
  readonly tx?: string;
  readonly rx?: string;
  /** Pins of the chip that its program drives now. */
  readonly driven?: readonly string[];
}

/**
 * RX of the monitor joins the net of the TX pin of the chip. TX of the monitor is wired only when nothing else is on the RX pin and the program does not use it
 * as an output: the monitor would work against it (an LED on PD6, for example).
 */
export function withSerialMonitor(spec: BoardSpec, chipId: string, place: SerialPlace = {}): BoardSpec {
  const chip = spec.chips.find((c) => c.id === chipId);
  if (chip === undefined) throw new Error(`no chip "${chipId}"`);
  const part = partOf(chip.part);
  const usart = part.chip.peripherals.find((p) => p.type === 'usart');
  const pinOf = (signal: string): string | undefined => {
    const pin = usart?.pins[signal]?.[0];
    return pin === undefined ? undefined : pinName(pin);
  };
  const tx = place.tx ?? pinOf('TX');
  const rx = place.tx !== undefined ? place.rx : pinOf('RX');
  if (tx === undefined || part.pinOf(tx) === null) throw new Error(`${part.name} has no pin for a serial line: ${tx ?? 'TX'} is not brought out in its package`);

  const taken = new Set([...spec.chips.map((c) => c.id), ...spec.components.map((c) => c.id)]);
  const { prefix } = componentDesc('serial-monitor')!;
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  const id = `${prefix}${n}`;

  const nets: NetSpec[] = spec.nets.map((x) => ({ ...x, pins: [...x.pins] }));
  const netIds = new Set(nets.map((x) => x.id));
  const join = (pin: string, terminal: string): void => {
    // (GPIO that share a lead of the package are one pin of the board: any of their names may be in the net)
    const names = new Set([pin, ...(part.pinOf(pin)?.gpio ?? [])].map((p) => `${chipId}.${p}`));
    const k = nets.findIndex((x) => x.pins.some((p) => names.has(p)));
    if (k >= 0) {
      nets[k] = { ...nets[k]!, pins: [...nets[k]!.pins, `${id}.${terminal}`] };
      return;
    }
    let name = spec.chips.length > 1 ? `${chipId}_${pin}` : pin;
    while (netIds.has(name)) name += '_';
    netIds.add(name);
    nets.push({ id: name, pins: [`${chipId}.${pin}`, `${id}.${terminal}`] });
  };
  join(tx, 'rx');
  if (rx !== undefined && part.pinOf(rx) !== null) {
    const lead = part.pinOf(rx)!.gpio;
    const used = spec.nets.some((x) => x.pins.some((p) => lead.some((g) => p === `${chipId}.${g}`))) || lead.some((g) => place.driven?.includes(g) === true) || lead.includes(tx);
    if (!used) join(rx, 'tx');
  }
  return { ...spec, components: [...spec.components, { id, type: 'serial-monitor' }], nets };
}
