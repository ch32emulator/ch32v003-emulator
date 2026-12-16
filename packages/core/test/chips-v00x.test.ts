// M21 (faze/F10): the descriptions of the CH32V00x family (chips/ch32v00x.chip.json, one file with a description per die): memory, interrupts and bases against the headers of ch32fun,
// the parts and packages against the datasheets, the remapping against RM CH32V00x 7.2.11, a Machine for every part, peripherals that are listed but not emulated yet.
import { describe, expect, it } from 'vitest';
import { WarningLog } from '../src/assumptions';
import { BusStatus } from '../src/bus/bus';
import { CHIPS, partNames, partOf, validateChip } from '../src/chips';
import { splitDies } from '../src/chips/chip';
import ch32v00xRaw from '../src/chips/ch32v00x.chip.json';
import type { ChipContext } from '../src/peripherals/context';
import { Unsupported } from '../src/peripherals/unsupported';
import { Machine } from '../src/machine';
import f002 from './vectors/ch32fun-ch32v002.json';
import f004 from './vectors/ch32fun-ch32v004.json';
import f006 from './vectors/ch32fun-ch32v006.json';

const DIES = ['CH32V002', 'CH32V004', 'CH32V005', 'CH32V006', 'CH32V006F4', 'CH32V007'];
const die = (name: string) => CHIPS.find((c) => c.family === name)!;
/** Names of the header (`X_BASE`) → names of the peripherals of the description. */
const HEADER_NAMES: Record<string, string> = { FLASH_R: 'FLASH', EXTEN: 'EXTEN', OPA: 'OPA' };

describe('the dies of the family', () => {
  it('six dies after the CH32V003, each with its own memory (datasheets 1.1)', () => {
    expect(CHIPS.map((c) => c.family)).toEqual(['CH32V003', ...DIES]);
    const mem = (n: string) => [die(n).memory.flash.size / 1024, die(n).memory.sram.size / 1024];
    expect(mem('CH32V002')).toEqual([16, 4]);
    expect(mem('CH32V004')).toEqual([32, 6]);
    expect(mem('CH32V005')).toEqual([32, 6]);
    expect(mem('CH32V006')).toEqual([62, 8]);
    expect(mem('CH32V006F4')).toEqual([16, 4]);
    expect(mem('CH32V007')).toEqual([62, 8]);
  });

  it('memory against ch32fun.ld (TARGET_MCU_LD 5, 6, 7), the instruction set against ch32fun.mk, the core of every die', () => {
    for (const [f, d] of [[f002, 'CH32V002'], [f004, 'CH32V004'], [f006, 'CH32V006']] as const) {
      expect(f.memory.flash).toEqual({ origin: die(d).memory.flash.alias, size: die(d).memory.flash.size === 63488 ? 62 * 1024 : die(d).memory.flash.size });
      expect(f.memory.ram).toEqual({ origin: die(d).memory.sram.base, size: die(d).memory.sram.size });
      expect(f.march).toBe('rv32ec_zmmul');
    }
    for (const c of CHIPS.filter((x) => x.family !== 'CH32V003')) {
      expect(c.core.name).toBe('V2C');
      expect(c.core.registers).toBe(16);
      expect(c.core.extensions).toEqual(expect.arrayContaining(['c', 'zmmul']));
      expect(c.timingTable).toBe('ch32v00x');
      expect(c.memory.flash.pageSize).toBe(256);
      expect(c.memory.flash.sectorSize).toBe(1024);
    }
  });

  it('base addresses and interrupt numbers are those of ch32x00xhw.h', () => {
    const c = die('CH32V006');
    const memories = new Set(['FLASH', 'SRAM', 'PERIPH', 'CORE_PERIPH', 'APB1PERIPH', 'APB2PERIPH', 'AHBPERIPH']); // memories and buses, not peripherals
    for (const [name, base] of Object.entries(f006.bases).filter(([n]) => !memories.has(n))) {
      const p = c.peripherals.find((x) => x.name === (HEADER_NAMES[name] ?? name));
      if (p !== undefined) expect(p.base, name).toBe(base);
    }
    for (const n of ['TIM2', 'TIM3', 'WWDG', 'IWDG', 'USART2', 'I2C1', 'PWR', 'AFIO', 'EXTI', 'GPIOA', 'GPIOB', 'GPIOC', 'GPIOD', 'ADC1', 'TIM1', 'SPI1', 'USART1', 'DMA1', 'RCC', 'FLASH', 'EXTEN', 'OPA']) {
      expect(c.peripherals.some((p) => p.name === n), n).toBe(true);
    }
    for (const [name, n] of Object.entries(f006.irqs)) expect(c.irq[name], name).toBe(n);
  });
});

describe('parts and packages (datasheets)', () => {
  it('the parts of every die', () => {
    const names = partNames();
    for (const p of ['CH32V002F4P6', 'CH32V002F4U6', 'CH32V002A4M6', 'CH32V002D4U6', 'CH32V002J4M6', 'CH32V004F6P1', 'CH32V004F6U1', 'CH32V005E6R6', 'CH32V005F6U6', 'CH32V005F6P6', 'CH32V005D6U6',
      'CH32V006K8U7', 'CH32V006E8R6', 'CH32V006E8R7', 'CH32V006F8U7', 'CH32V006F8P7', 'CH32V006D8U7', 'CH32V006F4U6', 'CH32V007E8R6', 'CH32V007E8R7', 'CH32V007K8U6', 'CH32V007K8U7']) expect(names).toContain(p);
    expect(partOf('CH32V006F4U6').chip.memory.flash.size).toBe(16384);
    expect(partOf('CH32V006F8P7').chip.memory.flash.size).toBe(62 * 1024);
    expect(partOf('CH32V002J4M6').package.name).toBe('SOP8');
  });

  it('the GPIO of every package are those of the die and each is on one pin only; the supply pins are there', () => {
    for (const name of partNames().filter((n) => !n.startsWith('CH32V003'))) {
      const part = partOf(name);
      const seen = new Set<string>();
      for (const lead of part.package.pins) for (const g of lead.gpio) {
        expect(part.hasGpio(g), `${name} ${g}`).toBe(true);
        expect(seen.has(g), `${name} ${g}`).toBe(false);
        seen.add(g);
      }
      expect(part.package.pins.some((p) => p.supply === 'VDD'), name).toBe(true);
      expect(part.package.pins.some((p) => p.supply === 'VSS'), name).toBe(true);
    }
  });

  it('numbers of pins with a GPIO (the "GPIO" column of the datasheets): 18 (V002 F4, V004, F8U7, F8P7, F6), 14 (A4M6), 11 (D4U6, D8U7), 6 (J4M6), 31 (K8U7, K8U), 22 (E8R)', () => {
    const n = (p: string): number => partOf(p).package.pins.filter((l) => l.gpio.length > 0).length;
    const want: Record<string, number> = { CH32V002F4P6: 18, CH32V002F4U6: 18, CH32V002A4M6: 14, CH32V002D4U6: 11, CH32V002J4M6: 6, CH32V004F6P1: 18, CH32V004F6U1: 18, CH32V005E6R6: 22, CH32V005F6U6: 18, CH32V005F6P6: 18, CH32V005D6U6: 11,
      CH32V006K8U7: 31, CH32V006E8R6: 22, CH32V006E8R7: 22, CH32V006F8U7: 18, CH32V006F8P7: 18, CH32V006D8U7: 11, CH32V006F4U6: 18, CH32V007E8R6: 22, CH32V007K8U6: 31, CH32V007K8U7: 31 };
    for (const [part, count] of Object.entries(want)) expect(n(part), part).toBe(count);
  });

  it('the shared pins of the datasheet notes', () => {
    expect(partOf('CH32V006F8P7').pinOf('PA4')?.gpio).toEqual(['PD7', 'PA4']);
    expect(partOf('CH32V006E8R6').pinOf('PA6')?.gpio).toEqual(['PA1', 'PA6']);
    expect(partOf('CH32V002J4M6').pinOf('PD4')?.number).toBe('8');
    expect(partOf('CH32V002J4M6').pinOf('PD6')?.gpio).toEqual(['PD6', 'PA1']);
  });
});

describe('remapping (RM CH32V00x 7.2.11, 7.3.2.2)', () => {
  const pins = (die: string, name: string, signal: string): string[] => die === '' ? [] : die32(die).find((p) => p.name === name)!.pins[signal]!.map(([p, n]) => `P${p}${n}`);
  const die32 = (name: string) => die(name).peripherals;

  it('TIM1: ten codes, the reserved ones are the default mapping', () => {
    const ch1 = pins('CH32V006', 'TIM1', 'CH1');
    expect(ch1).toHaveLength(16);
    expect(ch1.slice(0, 10)).toEqual(['PD2', 'PD2', 'PC6', 'PC4', 'PA3', 'PA3', 'PA3', 'PC4', 'PC4', 'PA0']);
    expect(ch1.slice(10)).toEqual(Array(6).fill('PD2'));
    expect(pins('CH32V006', 'TIM1', 'ETR').slice(0, 10)).toEqual(['PC5', 'PD4', 'PC5', 'PC2', 'PD4', 'PD4', 'PD4', 'PB4', 'PB4', 'PB4']);
  });

  it('TIM2 (V007: CH2 of code 010 is PB3), USART1, USART2, SPI1, I2C1 (V007: SDA of code 010 is PC4)', () => {
    expect(pins('CH32V006', 'TIM2', 'CH2')).toEqual(['PD3', 'PD3', 'PC2', 'PC7', 'PC1', 'PA1', 'PA1', 'PD4']);
    expect(pins('CH32V007', 'TIM2', 'CH2')[2]).toBe('PB3');
    expect(pins('CH32V006', 'USART1', 'TX').slice(0, 10)).toEqual(['PD5', 'PD6', 'PD0', 'PC0', 'PD1', 'PB3', 'PC5', 'PB5', 'PA0', 'PA0']);
    expect(pins('CH32V006', 'USART1', 'RX').slice(8, 10)).toEqual(['PA1', 'PC4']);
    expect(pins('CH32V006', 'USART2', 'TX')).toEqual(['PA7', 'PA4', 'PA2', 'PD2', 'PB0', 'PC4', 'PA6', 'PA7']);
    expect(pins('CH32V006', 'USART2', 'RX')).toEqual(['PB3', 'PA5', 'PA3', 'PD3', 'PB1', 'PD1', 'PA5', 'PB3']);
    expect(pins('CH32V006', 'SPI1', 'SCK')).toEqual(['PC5', 'PC5', 'PD2', 'PB1', 'PD4', 'PA1', 'PB5', 'PC5']);
    expect(pins('CH32V006', 'I2C1', 'SDA')).toEqual(['PC1', 'PD0', 'PC6', 'PB6', 'PD1', 'PD1', 'PD1', 'PD1']);
    expect(pins('CH32V007', 'I2C1', 'SDA')[2]).toBe('PC4');
  });

  it('a die without the pin of a mapping keeps the default pin (A-050); AFIO_PCFR1 is at +0x0C', () => {
    const lite = pins('CH32V002', 'TIM1', 'CH1');
    expect(lite.every((p) => /^P[CD]/.test(p))).toBe(true);
    expect(lite[4]).toBe('PD2'); // code 0100 = PA3 on the larger dies
    const afio = new Machine({ part: 'CH32V006F8P7' }).afio;
    afio.write32(0x0c, 0x5);
    expect(afio.peek32(0x0c)).toBe(5);
    expect(afio.peek32(0x04)).toBe(0);
  });
});

describe('a Machine of every part', () => {
  it.each(partNames().filter((n) => !n.startsWith('CH32V003')))('%s: builds, has the memory and the clock of its die, runs 1000 cycles', (name) => {
    const m = new Machine({ part: name });
    expect(m.part.name).toBe(name);
    expect(m.bus.flash8.length).toBe(m.part.chip.memory.flash.size);
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    m.cpu.reset();
    m.runUntil(m.cpu.cycles + 1000);
    expect(m.warnings.saveState().map((w) => w.id)).toEqual([]);
  });

  it('the registers that are the same on every die', () => {
    const m = new Machine({ part: 'CH32V006F8P7' });
    expect(m.bus.read(0x40021000, 4) >>> 0).toBe(0x00500083 | (0x80 << 8)); // RCC_CTLR 0x0050XX83
    expect(m.bus.read(0x40021014, 4)).toBe(4); // RCC_HBPCENR
    expect(m.bus.read(0x40007000, 4)).toBe(0x408); // PWR_CTLR
    expect(m.bus.read(0x40023800, 4)).toBe(0x40); // EXTEN_CTR
    m.bus.write(0x40021018, 4, 1 << 11); // the clocks of the timers: without them a read gives the last value read (A-040)
    m.bus.write(0x4002101c, 4, 1);
    expect(m.bus.read(0x40012c2c, 4)).toBe(0xffff); // TIM1_ATRLR
    expect(m.bus.read(0x40000000 + 0x2c, 4)).toBe(0xffff); // TIM2_ATRLR
  });
});

describe('peripherals that are listed but not emulated (supported: false, §8.8)', () => {
  const def = { type: 'x', name: 'PERIPH', key: 'periph', base: 0x40004400, size: 1024, variant: 'v', irq: {}, clock: null, reset: null, remap: [], pins: {}, dma: {}, params: {}, supported: false } as const;
  const make = (strict: boolean) => {
    const warnings = new WarningLog();
    const bus = { status: 0 };
    const ctx = { warnings, strict, chipId: 'chip0', cpu: { pc: 0x100 }, bus } as unknown as ChipContext;
    return { unit: new Unsupported(ctx, def), warnings, bus };
  };

  it('tolerant mode: a warning per peripheral (W-UNSUPPORTED), reads give 0, writes change nothing', () => {
    const { unit, warnings, bus } = make(false);
    unit.write32(8, 0x1234);
    expect(unit.read32(8)).toBe(0);
    expect(unit.peek32(8)).toBe(0);
    const w = warnings.saveState().filter((x) => x.id === 'W-UNSUPPORTED');
    expect(w).toHaveLength(1);
    expect(w[0]!.subject).toBe('PERIPH');
    expect(w[0]!.count).toBe(2);
    expect(bus.status).toBe(0);
  });

  it('strict mode: an access fault', () => {
    const { unit, bus } = make(true);
    unit.read32(0);
    expect(bus.status).toBe(BusStatus.FAULT);
  });

  it('the description format knows the flag (default: supported)', () => {
    expect(die('CH32V006').peripherals.every((p) => p.supported)).toBe(true);
    const raw = JSON.parse(JSON.stringify(ch32v00xRaw)) as { peripherals: Array<{ name: string; supported?: boolean }> };
    expect(raw.peripherals.length).toBeGreaterThan(10);
    const d = splitDies(raw)[0] as { peripherals: Array<{ name: string; supported?: boolean }> };
    d.peripherals.find((p) => p.name === 'DMA1')!.supported = false;
    expect(validateChip(d).peripherals.find((p) => p.name === 'DMA1')!.supported).toBe(false);
  });

  it('a die without USART2, TIM3 and OPA does not map them', () => {
    const m = new Machine({ part: 'CH32V002F4P6' });
    m.bus.read(0x40004400, 4);
    expect(m.warnings.saveState().some((w) => w.id === 'W-UNSUPPORTED')).toBe(false);
    expect(die('CH32V002').peripherals.some((p) => p.name === 'GPIOB')).toBe(false);
    expect(die('CH32V005').peripherals.some((p) => p.name === 'TIM3')).toBe(false);
    expect(die('CH32V005').peripherals.some((p) => p.name === 'OPA')).toBe(true); // OPA without polling (RM 17)
    expect(die('CH32V006F4').peripherals.some((p) => p.name === 'OPA')).toBe(false);
  });
});
