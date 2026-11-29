// Register maps of the peripherals for the UI panels (ZADANI.md §12: decoded registers, read through `peek`) and for the tests that check
// the emulated registers against `ch32v003hw.h`. Pure data: names, offsets and bit fields of TRM chapters; no behaviour.

export interface RegField {
  readonly name: string;
  readonly lsb: number;
  readonly width: number;
  /** Names of the values (e.g. OCxM modes). */
  readonly values?: Readonly<Record<number, string>>;
}

export interface RegDef {
  readonly name: string;
  readonly offset: number;
  /** Width of the register in bits (16 or 32). */
  readonly bits: 16 | 32;
  readonly fields: readonly RegField[];
  readonly note?: string;
}

export interface PeriphDef {
  readonly id: string;
  readonly name: string;
  readonly base: number;
  /** Chapter of the TRM. */
  readonly trm: string;
  readonly regs: readonly RegDef[];
}

const f = (name: string, lsb: number, width = 1, values?: Readonly<Record<number, string>>): RegField => (values ? { name, lsb, width, values } : { name, lsb, width });
const r16 = (name: string, offset: number, fields: readonly RegField[], note?: string): RegDef => (note ? { name, offset, bits: 16, fields, note } : { name, offset, bits: 16, fields });
const r32 = (name: string, offset: number, fields: readonly RegField[], note?: string): RegDef => (note ? { name, offset, bits: 32, fields, note } : { name, offset, bits: 32, fields });

const OCM = { 0: 'frozen', 1: 'active on match', 2: 'inactive on match', 3: 'toggle', 4: 'force inactive', 5: 'force active', 6: 'PWM 1', 7: 'PWM 2' } as const;
const SMS = { 0: 'internal clock', 1: 'encoder 1 (TI2)', 2: 'encoder 2 (TI1)', 3: 'encoder 3 (TI1+TI2)', 4: 'reset', 5: 'gated', 6: 'trigger', 7: 'external clock 1' } as const;
const TS = { 0: 'ITR0', 1: 'ITR1', 2: 'ITR2', 3: 'ITR3', 4: 'TI1F_ED', 5: 'TI1FP1', 6: 'TI2FP2', 7: 'ETRF' } as const;
const MMS = { 0: 'reset (UG)', 1: 'enable', 2: 'update', 3: 'compare pulse', 4: 'OC1REF', 5: 'OC2REF', 6: 'OC3REF', 7: 'OC4REF' } as const;
const CMS = { 0: 'edge-aligned', 1: 'center 1', 2: 'center 2', 3: 'center 3' } as const;
const CCS = { 0: 'output', 1: 'input TIx', 2: 'input TIy', 3: 'input TRC' } as const;

function chctlr(name: string, offset: number, a: number, b: number): RegDef {
  return r16(name, offset, [
    f(`CC${a}S`, 0, 2, CCS), f(`OC${a}FE`, 2), f(`OC${a}PE`, 3), f(`OC${a}M | IC${a}F[3:1]`, 4, 3, OCM), f(`OC${a}CE | IC${a}F[0]`, 7),
    f(`CC${b}S`, 8, 2, CCS), f(`OC${b}FE`, 10), f(`OC${b}PE`, 11), f(`OC${b}M | IC${b}F[3:1]`, 12, 3, OCM), f(`OC${b}CE | IC${b}F[0]`, 15),
  ], `capture mode: IC${a}PSC = bits [3:2], IC${a}F = bits [7:4], IC${b}PSC = [11:10], IC${b}F = [15:12]`);
}

function tim(id: string, name: string, base: number, advanced: boolean, trm: string): PeriphDef {
  const ccer = advanced
    ? [f('CC1E', 0), f('CC1P', 1), f('CC1NE', 2), f('CC1NP', 3), f('CC2E', 4), f('CC2P', 5), f('CC2NE', 6), f('CC2NP', 7), f('CC3E', 8), f('CC3P', 9), f('CC3NE', 10), f('CC3NP', 11), f('CC4E', 12), f('CC4P', 13), f('CC4NP', 15)]
    : [f('CC1E', 0), f('CC1P', 1), f('CC2E', 4), f('CC2P', 5), f('CC3E', 8), f('CC3P', 9), f('CC4E', 12), f('CC4P', 13)];
  const regs: RegDef[] = [
    r16('CTLR1', 0x00, [f('CEN', 0), f('UDIS', 1), f('URS', 2), f('OPM', 3), f('DIR', 4), f('CMS', 5, 2, CMS), f('ARPE', 7), f('CKD', 8, 2), f('TMR_CAP_OV_EN', 14), f('CAPLVL', 15)]),
    r16('CTLR2', 0x04, advanced
      ? [f('CCPC', 0), f('CCUS', 2), f('CCDS', 3), f('MMS', 4, 3, MMS), f('TI1S', 7), f('OIS1', 8), f('OIS1N', 9), f('OIS2', 10), f('OIS2N', 11), f('OIS3', 12), f('OIS3N', 13), f('OIS4', 14)]
      : [f('CCDS', 3), f('MMS', 4, 3, MMS), f('TI1S', 7)]),
    r16('SMCFGR', 0x08, [f('SMS', 0, 3, SMS), f('TS', 4, 3, TS), f('MSM', 7), f('ETF', 8, 4), f('ETPS', 12, 2), f('ECE', 14), f('ETP', 15)]),
    r16('DMAINTENR', 0x0c, [f('UIE', 0), f('CC1IE', 1), f('CC2IE', 2), f('CC3IE', 3), f('CC4IE', 4), ...(advanced ? [f('COMIE', 5)] : []), f('TIE', 6), ...(advanced ? [f('BIE', 7)] : []), f('UDE', 8), f('CC1DE', 9), f('CC2DE', 10), f('CC3DE', 11), f('CC4DE', 12), ...(advanced ? [f('COMDE', 13)] : []), f('TDE', 14)]),
    r16('INTFR', 0x10, [f('UIF', 0), f('CC1IF', 1), f('CC2IF', 2), f('CC3IF', 3), f('CC4IF', 4), ...(advanced ? [f('COMIF', 5)] : []), f('TIF', 6), ...(advanced ? [f('BIF', 7)] : []), f('CC1OF', 9), f('CC2OF', 10), f('CC3OF', 11), f('CC4OF', 12)], 'a flag clears by writing 0'),
    r16('SWEVGR', 0x14, [f('UG', 0), f('CC1G', 1), f('CC2G', 2), f('CC3G', 3), f('CC4G', 4), ...(advanced ? [f('COMG', 5)] : []), f('TG', 6), ...(advanced ? [f('BG', 7)] : [])], 'write only: reads 0'),
    chctlr('CHCTLR1', 0x18, 1, 2),
    chctlr('CHCTLR2', 0x1c, 3, 4),
    r16('CCER', 0x20, ccer),
    r16('CNT', 0x24, [f('CNT', 0, 16)]),
    r16('PSC', 0x28, [f('PSC', 0, 16)]),
    r16('ATRLR', 0x2c, [f('ATRLR', 0, 16)]),
    ...(advanced ? [r16('RPTCR', 0x30, [f('RPTCR', 0, 8)])] : []),
    r32('CH1CVR', 0x34, [f('CH1CVR', 0, 16)]),
    r32('CH2CVR', 0x38, [f('CH2CVR', 0, 16)]),
    r32('CH3CVR', 0x3c, [f('CH3CVR', 0, 16)]),
    r32('CH4CVR', 0x40, [f('CH4CVR', 0, 16)]),
    ...(advanced ? [r16('BDTR', 0x44, [f('DTG', 0, 8), f('LOCK', 8, 2), f('OSSI', 10), f('OSSR', 11), f('BKE', 12), f('BKP', 13), f('AOE', 14), f('MOE', 15)])] : []),
    r16('DMACFGR', 0x48, [f('DBA', 0, 5), f('DBL', 8, 5)]),
    r16('DMAADR', 0x4c, [f('DMAB', 0, 16)]),
  ];
  return { id, name, base, trm, regs };
}

export const TIM1_MAP: PeriphDef = tim('tim1', 'TIM1', 0x40012c00, true, '10 Advanced-control timer');
export const TIM2_MAP: PeriphDef = tim('tim2', 'TIM2', 0x40000000, false, '11 General-purpose timer');

export const EXTI_MAP: PeriphDef = {
  id: 'exti', name: 'EXTI', base: 0x40010400, trm: '6 EXTI',
  regs: ['INTENR', 'EVENR', 'RTENR', 'FTENR', 'SWIEVR', 'INTFR'].map((n, i) => r32(n, i * 4, Array.from({ length: 10 }, (_, k) => f(`${k}`, k)))),
};

export const AFIO_MAP: PeriphDef = {
  id: 'afio', name: 'AFIO', base: 0x40010000, trm: '7.3 AFIO',
  regs: [
    r32('PCFR1', 0x04, [f('SPI1_RM', 0), f('I2C1_RM', 1), f('USART1_RM', 2), f('TIM1_RM', 6, 2), f('TIM2_RM', 8, 2), f('PA12_RM', 15), f('ADC_ETRGINJ_RM', 17), f('ADC_ETRGREG_RM', 18), f('USART1_RM1', 21), f('I2C1_RM1', 22), f('SWCFG', 24, 3)]),
    r32('EXTICR', 0x08, Array.from({ length: 8 }, (_, k) => f(`EXTI${k}`, 2 * k, 2, { 0: 'PA', 2: 'PC', 3: 'PD' }))),
  ],
};

export const PERIPH_MAPS: readonly PeriphDef[] = [TIM1_MAP, TIM2_MAP, EXTI_MAP, AFIO_MAP];

/** Decode `value` of `reg` into `[field name, field value, name of the value]`. */
export function decodeReg(reg: RegDef, value: number): Array<readonly [string, number, string | undefined]> {
  return reg.fields.map((fl) => {
    const v = Math.floor(value / 2 ** fl.lsb) % 2 ** fl.width;
    return [fl.name, v, fl.values?.[v]] as const;
  });
}
