// Register maps of the peripherals for the UI panels (ZADANI.md §12: decoded registers, read through `peek`) and for the tests that check
// the emulated registers against `ch32v003hw.h`. Pure data: names, offsets and bit fields of TRM chapters; no behaviour.

import type { ChipDesc } from '../chips/chip';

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

/** Registers of a type of peripheral (and of one variant, when the variants differ). */
interface PeriphRegs {
  readonly type: string;
  readonly variant?: string;
  /** Chapter of the TRM. */
  readonly trm: string;
  readonly regs: readonly RegDef[];
}

/** Register map of one peripheral of a chip. */
export interface PeriphDef {
  readonly id: string;
  readonly name: string;
  readonly base: number;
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

function tim(advanced: boolean, trm: string): PeriphRegs {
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
  return { type: 'tim', variant: advanced ? 'advanced' : 'general', trm, regs };
}

const TIM_ADVANCED = tim(true, '10 Advanced-control timer');
const TIM_GENERAL = tim(false, '11 General-purpose timer');

const EXTI_MAP: PeriphRegs = {
  type: 'exti', trm: '6 EXTI',
  regs: ['INTENR', 'EVENR', 'RTENR', 'FTENR', 'SWIEVR', 'INTFR'].map((n, i) => r32(n, i * 4, Array.from({ length: 10 }, (_, k) => f(`${k}`, k)))),
};

const AFIO_MAP: PeriphRegs = {
  type: 'afio', variant: 'v003', trm: '7.3 AFIO',
  regs: [
    r32('PCFR1', 0x04, [f('SPI1_RM', 0), f('I2C1_RM', 1), f('USART1_RM', 2), f('TIM1_RM', 6, 2), f('TIM2_RM', 8, 2), f('PA12_RM', 15), f('ADC_ETRGINJ_RM', 17), f('ADC_ETRGREG_RM', 18), f('USART1_RM1', 21), f('I2C1_RM1', 22), f('SWCFG', 24, 3)]),
    r32('EXTICR', 0x08, Array.from({ length: 8 }, (_, k) => f(`EXTI${k}`, 2 * k, 2, { 0: 'PA', 2: 'PC', 3: 'PD' }))),
  ],
};

const dmaCfg = [f('EN', 0), f('TCIE', 1), f('HTIE', 2), f('TEIE', 3), f('DIR', 4), f('CIRC', 5), f('PINC', 6), f('MINC', 7), f('PSIZE', 8, 2, { 0: '8 bit', 1: '16 bit', 2: '32 bit' }), f('MSIZE', 10, 2, { 0: '8 bit', 1: '16 bit', 2: '32 bit' }), f('PL', 12, 2, { 0: 'low', 1: 'medium', 2: 'high', 3: 'very high' }), f('MEM2MEM', 14)];

const DMA_MAP: PeriphRegs = {
  type: 'dma', trm: '8 DMA',
  regs: [
    r32('INTFR', 0x00, Array.from({ length: 7 }, (_, c) => [f(`GIF${c + 1}`, 4 * c), f(`TCIF${c + 1}`, 4 * c + 1), f(`HTIF${c + 1}`, 4 * c + 2), f(`TEIF${c + 1}`, 4 * c + 3)]).flat()),
    ...Array.from({ length: 7 }, (_, c) => [
      r32(`CFGR${c + 1}`, 0x08 + 0x14 * c, dmaCfg),
      r32(`CNTR${c + 1}`, 0x0c + 0x14 * c, [f('NDT', 0, 16)]),
      r32(`PADDR${c + 1}`, 0x10 + 0x14 * c, [f('PA', 0, 32)]),
      r32(`MADDR${c + 1}`, 0x14 + 0x14 * c, [f('MA', 0, 32)]),
    ]).flat(),
  ],
};

const ADC_MAP: PeriphRegs = {
  type: 'adc', variant: 'v003', trm: '9 ADC',
  regs: [
    r32('STATR', 0x00, [f('AWD', 0), f('EOC', 1), f('JEOC', 2), f('JSTRT', 3), f('STRT', 4)]),
    r32('CTLR1', 0x04, [f('AWDCH', 0, 5), f('EOCIE', 5), f('AWDIE', 6), f('JEOCIE', 7), f('SCAN', 8), f('AWDSGL', 9), f('JAUTO', 10), f('DISCEN', 11), f('JDISCEN', 12), f('DISCNUM', 13, 3), f('JAWDEN', 22), f('AWDEN', 23), f('CALVOL', 25, 2, { 0: 'invalid (a calibration is wrong)', 1: '2/4 AVDD', 2: '3/4 AVDD', 3: 'invalid' })]),
    r32('CTLR2', 0x08, [f('ADON', 0), f('CONT', 1), f('CAL', 2), f('RSTCAL', 3), f('DMA', 8), f('ALIGN', 11), f('JEXTSEL', 12, 3), f('JEXTTRIG', 15), f('EXTSEL', 17, 3), f('EXTTRIG', 20), f('JSWSTART', 21), f('SWSTART', 22)]),
    r32('SAMPTR1', 0x0c, Array.from({ length: 8 }, (_, k) => f(`SMP${10 + k}`, 3 * k, 3))),
    r32('SAMPTR2', 0x10, Array.from({ length: 10 }, (_, k) => f(`SMP${k}`, 3 * k, 3))),
    ...[1, 2, 3, 4].map((k) => r32(`IOFR${k}`, 0x14 + 4 * (k - 1), [f('JOFFSET', 0, 10)])),
    r32('WDHTR', 0x24, [f('HT', 0, 10)]),
    r32('WDLTR', 0x28, [f('LT', 0, 10)]),
    r32('RSQR1', 0x2c, [f('SQ13', 0, 5), f('SQ14', 5, 5), f('SQ15', 10, 5), f('SQ16', 15, 5), f('RLEN', 20, 4)]),
    r32('RSQR2', 0x30, Array.from({ length: 6 }, (_, k) => f(`SQ${7 + k}`, 5 * k, 5))),
    r32('RSQR3', 0x34, Array.from({ length: 6 }, (_, k) => f(`SQ${1 + k}`, 5 * k, 5))),
    r32('ISQR', 0x38, [f('JSQ1', 0, 5), f('JSQ2', 5, 5), f('JSQ3', 10, 5), f('JSQ4', 15, 5), f('JL', 20, 2)]),
    ...[1, 2, 3, 4].map((k) => r32(`IDATAR${k}`, 0x3c + 4 * (k - 1), [f('IDATA', 0, 16)])),
    r32('RDATAR', 0x4c, [f('DATA', 0, 16)]),
    r32('DLYR', 0x50, [f('DLYVLU', 0, 9), f('DLYSRC', 9, 1, { 0: 'regular', 1: 'injected' })]),
  ],
};

const IWDG_MAP: PeriphRegs = {
  type: 'iwdg', trm: '4 IWDG',
  regs: [
    r32('CTLR', 0x00, [f('KEY', 0, 16)], 'write only: 0x5555 unlock, 0xAAAA load RLDR, 0xCCCC start (from 0xFFF without 0xAAAA before)'),
    r32('PSCR', 0x04, [f('PR', 0, 3, { 0: '/4', 1: '/8', 2: '/16', 3: '/32', 4: '/64', 5: '/128', 6: '/256', 7: '/256' })]),
    r32('RLDR', 0x08, [f('RL', 0, 12)]),
    r32('STATR', 0x0c, [f('PVU', 0), f('RVU', 1)]),
  ],
};

const WWDG_MAP: PeriphRegs = {
  type: 'wwdg', trm: '5 WWDG',
  regs: [
    r32('CTLR', 0x00, [f('T', 0, 7), f('WDGA', 7)]),
    r32('CFGR', 0x04, [f('W', 0, 7), f('WDGTB', 7, 2, { 0: '/1', 1: '/2', 2: '/4', 3: '/8' }), f('EWI', 9)]),
    r32('STATR', 0x08, [f('EWIF', 0)]),
  ],
};

const FLASH_MAP: PeriphRegs = {
  type: 'flash', variant: 'v003', trm: '16 Flash',
  regs: [
    r32('ACTLR', 0x00, [f('LATENCY', 0, 2)]),
    r32('STATR', 0x0c, [f('BSY', 0), f('WRPRTERR', 4), f('EOP', 5), f('MODE', 14), f('LOCK', 15)]),
    r32('CTLR', 0x10, [f('PG', 0), f('PER', 1), f('MER', 2), f('OBPG', 4), f('OBER', 5), f('STRT', 6), f('LOCK', 7), f('OBWRE', 9), f('ERRIE', 10), f('EOPIE', 12), f('FLOCK', 15), f('FTPG', 16), f('FTER', 17), f('BUFLOAD', 18), f('BUFRST', 19)]),
    r32('ADDR', 0x14, [f('FAR', 0, 32)]),
    r32('OBR', 0x1c, [f('OBERR', 0), f('RDPRT', 1), f('IWDG_SW', 2, 1, { 0: 'hardware IWDG', 1: 'software IWDG' }), f('STOP_RST', 3), f('STANDBY_RST', 4), f('RST_MODE', 5, 2, { 0: 'PD7 reset 128 µs', 1: 'PD7 reset 1 ms', 2: 'PD7 reset 12 ms', 3: 'PD7 is I/O' }), f('START_MODE', 7, 1, { 0: 'user flash', 1: 'boot loader' }), f('DATA0', 10, 8), f('DATA1', 18, 8)], 'loaded from the option bytes at the reset'),
    r32('WPR', 0x20, [f('WPR', 0, 32)], 'bit = 0: the 1 KB sector is write protected; loaded at the reset'),
  ],
};

const PWR_MAP: PeriphRegs = {
  type: 'pwr', variant: 'v003', trm: '2 PWR',
  regs: [
    r32('CTLR', 0x00, [f('PDDS', 1, 1, { 0: 'stop (a wfi with SLEEPDEEP resets the chip)', 1: 'standby' }), f('PVDE', 4), f('PLS', 5, 3, { 0: '2.85 / 2.7 V', 1: '3.05 / 2.9 V', 2: '3.3 / 3.15 V', 3: '3.5 / 3.3 V', 4: '3.7 / 3.5 V', 5: '3.9 / 3.7 V', 6: '4.1 / 3.9 V', 7: '4.4 / 4.2 V' })]),
    r32('CSR', 0x04, [f('PVD0', 2, 1, { 0: 'VDD above', 1: 'VDD below' })]),
    r32('AWUCSR', 0x08, [f('AWUEN', 1)]),
    r32('AWUWR', 0x0c, [f('AWUWR', 0, 6)]),
    r32('AWUPSC', 0x10, [f('AWUPSC', 0, 4, { 0: '÷1', 1: '÷1', 2: '÷2', 3: '÷4', 4: '÷8', 5: '÷16', 6: '÷32', 7: '÷64', 8: '÷128', 9: '÷256', 10: '÷512', 11: '÷1024', 12: '÷2048', 13: '÷4096', 14: '÷0x2800', 15: '÷0xF000' })]),
  ],
};

const I2C_MAP: PeriphRegs = {
  type: 'i2c', trm: '13 I2C',
  regs: [
    r16('CTLR1', 0x00, [f('PE', 0), f('SMBUS', 1), f('ENPEC', 5), f('ENGC', 6), f('NOSTRETCH', 7), f('START', 8), f('STOP', 9), f('ACK', 10), f('POS', 11), f('PEC', 12), f('SWRST', 15)]),
    r16('CTLR2', 0x04, [f('FREQ', 0, 6), f('ITERREN', 8), f('ITEVTEN', 9), f('ITBUFEN', 10), f('DMAEN', 11), f('LAST', 12)]),
    r16('OADDR1', 0x08, [f('ADD0', 0), f('ADD7_1', 1, 7), f('ADD9_8', 8, 2), f('ADDMODE', 15, 1, { 0: '7-bit', 1: '10-bit' })]),
    r16('OADDR2', 0x0c, [f('ENDUAL', 0), f('ADD2', 1, 7)]),
    r16('DATAR', 0x10, [f('DR', 0, 8)], 'read: the received byte (peek: no side effect)'),
    r16('STAR1', 0x14, [f('SB', 0), f('ADDR', 1), f('BTF', 2), f('ADD10', 3), f('STOPF', 4), f('RxNE', 6), f('TxE', 7), f('BERR', 8), f('ARLO', 9), f('AF', 10), f('OVR', 11), f('PECERR', 12)]),
    r16('STAR2', 0x18, [f('MSL', 0), f('BUSY', 1), f('TRA', 2), f('GENCALL', 4), f('DUALF', 7)]),
    r16('CKCFGR', 0x1c, [f('CCR', 0, 12), f('DUTY', 14, 1, { 0: '2:1', 1: '16:9' }), f('F/S', 15, 1, { 0: 'standard', 1: 'fast' })]),
  ],
};

const SPI_MAP: PeriphRegs = {
  type: 'spi', trm: '14 SPI',
  regs: [
    r16('CTLR1', 0x00, [f('CPHA', 0), f('CPOL', 1), f('MSTR', 2, 1, { 0: 'slave', 1: 'master' }), f('BR', 3, 3, { 0: '/2', 1: '/4', 2: '/8', 3: '/16', 4: '/32', 5: '/64', 6: '/128', 7: '/256' }), f('SPE', 6), f('SSI', 8), f('SSM', 9), f('RXONLY', 10), f('DFF', 11, 1, { 0: '8 bit', 1: '16 bit' }), f('CRCNEXT', 12), f('CRCEN', 13), f('BIDIOE', 14), f('BIDIMODE', 15)]),
    r16('CTLR2', 0x04, [f('RXDMAEN', 0), f('TXDMAEN', 1), f('SSOE', 2), f('ERRIE', 5), f('RXNEIE', 6), f('TXEIE', 7)]),
    r16('STATR', 0x08, [f('RXNE', 0), f('TXE', 1), f('CRCERR', 4), f('MODF', 5), f('OVR', 6), f('BSY', 7)]),
    r16('DATAR', 0x0c, [f('DR', 0, 16)], 'read: the receive buffer (peek: no side effect)'),
    r16('CRCR', 0x10, [f('CRCPOLY', 0, 16)]),
    r16('RCRCR', 0x14, [f('RXCRC', 0, 16)]),
    r16('TCRCR', 0x18, [f('TXCRC', 0, 16)]),
  ],
};

const AFIO_V00X_MAP: PeriphRegs = {
  type: 'afio', variant: 'v00x', trm: 'RM CH32V00x 7.3 AFIO',
  regs: [
    r32('EXTICR', 0x08, Array.from({ length: 8 }, (_, k) => f(`EXTI${k}`, 2 * k, 2, { 0: 'PA', 1: 'PB', 2: 'PC', 3: 'PD' }))),
    r32('PCFR1', 0x0c, [f('SPI1_RM', 0, 3), f('I2C1_RM', 3, 3), f('USART1_RM', 6, 4), f('TIM1_RM', 10, 4), f('TIM2_RM', 14, 3), f('PA1PA2_RM', 17), f('ADC_ETRGINJ_RM', 18), f('ADC_ETRGREG_RM', 19), f('USART2_RM', 20, 3), f('SWCFG', 24, 3)]),
  ],
};

const ADC_V00X_MAP: PeriphRegs = {
  type: 'adc', variant: 'v00x', trm: 'RM CH32V00x 9 ADC',
  regs: [
    r32('STATR', 0x00, [f('AWD', 0), f('EOC', 1), f('JEOC', 2), f('JSTRT', 3), f('STRT', 4)]),
    r32('CTLR1', 0x04, [f('AWDCH', 0, 5), f('EOCIE', 5), f('AWDIE', 6), f('JEOCIE', 7), f('SCAN', 8), f('AWDSGL', 9), f('JAUTO', 10), f('DISCEN', 11), f('JDISCEN', 12), f('DISCNUM', 13, 3), f('JAWDEN', 22), f('AWDEN', 23), f('TKENABLE', 24), f('TKITUNE', 25), f('BUFEN', 26)]),
    r32('CTLR2', 0x08, [f('ADON', 0), f('CONT', 1), f('TGREGU', 4), f('TGINJE', 5), f('DMA', 8), f('ALIGN', 11), f('JEXTSEL', 12, 3), f('JEXTTRIG', 15), f('EXTSEL', 17, 3), f('EXTTRIG', 20), f('JSWSTART', 21), f('SWSTART', 22)]),
    r32('SAMPTR2', 0x10, Array.from({ length: 10 }, (_, k) => f(`SMP${k}`, 3 * k, 3))),
    ...[1, 2, 3, 4].map((k) => r32(`IOFR${k}`, 0x14 + 4 * (k - 1), [f('JOFFSET', 0, 12)])),
    r32('WDHTR', 0x24, [f('HT', 0, 12)]),
    r32('WDLTR', 0x28, [f('LT', 0, 12)]),
    r32('RSQR1', 0x2c, [f('SQ13', 0, 5), f('SQ14', 5, 5), f('SQ15', 10, 5), f('SQ16', 15, 5), f('RLEN', 20, 4)]),
    r32('RSQR2', 0x30, Array.from({ length: 6 }, (_, k) => f(`SQ${7 + k}`, 5 * k, 5))),
    r32('RSQR3', 0x34, Array.from({ length: 6 }, (_, k) => f(`SQ${1 + k}`, 5 * k, 5))),
    r32('ISQR', 0x38, [f('JSQ1', 0, 5), f('JSQ2', 5, 5), f('JSQ3', 10, 5), f('JSQ4', 15, 5), f('JL', 20, 2)]),
    ...[1, 2, 3, 4].map((k) => r32(`IDATAR${k}`, 0x3c + 4 * (k - 1), [f('IDATA', 0, 16)], k === 1 ? 'a write is TKEY_CHG (charge time, TKEY)' : undefined)),
    r32('RDATAR', 0x4c, [f('DATA', 0, 16)], 'a write is TKEY_DISCHG (discharge time) and starts a touch key conversion'),
    r32('CTLR3', 0x50, [f('ADC_LP', 0), f('DUTYEN', 1), f('DRVEN', 2), f('AWD_SCAN', 3), f('AWD0_RST_EN', 4), f('AWD1_RST_EN', 5), f('AWD2_RST_EN', 6), f('AWD0_RES', 8), f('AWD1_RES', 9), f('AWD2_RES', 10), f('DRV_OUTEN', 16, 8)]),
    r32('WDTR1', 0x54, [f('LTR1', 0, 12), f('HTR1', 16, 12)]),
    r32('WDTR2', 0x58, [f('LTR2', 0, 12), f('HTR2', 16, 12)]),
  ],
};

const FLASH_V00X_MAP: PeriphRegs = {
  type: 'flash', variant: 'v00x', trm: 'RM CH32V00x 18 Flash',
  regs: [
    r32('ACTLR', 0x00, [f('LATENCY', 0, 2, { 0: '0 wait states', 1: '1 wait state', 2: '2 wait states' })]),
    r32('STATR', 0x0c, [f('BSY', 0), f('WRPRTERR', 4), f('EOP', 5), f('MODE', 14), f('LOCK', 15)]),
    r32('CTLR', 0x10, [f('PG', 0), f('PER', 1), f('MER', 2), f('OBPG', 4), f('OBER', 5), f('STRT', 6), f('LOCK', 7), f('OBWRE', 9), f('ERRIE', 10), f('EOPIE', 12), f('FLOCK', 15), f('FTPG', 16), f('FTER', 17), f('BUFLOAD', 18), f('BUFRST', 19), f('BER32', 23)]),
    r32('ADDR', 0x14, [f('FAR', 0, 32)]),
    r32('OBR', 0x1c, [f('OBERR', 0), f('RDPRT', 1), f('IWDG_SW', 2, 1, { 0: 'hardware IWDG', 1: 'software IWDG' }), f('STANDBY_RST', 4), f('RST_MODE', 5, 2), f('START_MODE', 7), f('DATA0', 10, 8), f('DATA1', 18, 8)]),
    r32('WPR', 0x20, [f('WPR', 0, 32)], 'bit = 0: the 2 KB (8 pages) are write protected; loaded at the reset'),
  ],
};

const PWR_V00X_MAP: PeriphRegs = {
  type: 'pwr', variant: 'v00x', trm: 'RM CH32V00x 2 PWR',
  regs: [
    r32('CTLR', 0x00, [f('PDDS', 1, 1, { 0: 'sleep', 1: 'standby' }), f('LDO_MODE', 2, 2, { 1: 'low power 1.0 V', 2: 'normal 1.2 V', 3: 'energy saving 1.0 V' }), f('PVDE', 4), f('PLS', 5, 2, { 0: '1.86 / 1.85 V', 1: '2.22 / 2.21 V', 2: '2.42 / 2.40 V', 3: '2.64 / 2.59 V' }), f('FLASH_LP_REG', 9), f('FLASH_LP', 10, 2)]),
    r32('CSR', 0x04, [f('PVD0', 2, 1, { 0: 'VDD above', 1: 'VDD below' })]),
    r32('AWUCSR', 0x08, [f('AWUEN', 1)]),
    r32('AWUWR', 0x0c, [f('AWUWR', 0, 6)]),
    r32('AWUPSC', 0x10, [f('AWUPSC', 0, 4)]),
  ],
};

const TIM3_MAP: PeriphRegs = {
  type: 'sltm', trm: 'RM CH32V00x 13 Streamlined timer',
  regs: [
    r16('CTLR', 0x00, [f('CEN', 0), f('UDIS', 1), f('DIR', 4), f('CMS', 5, 2, CMS), f('ARPE', 7), f('SMS', 8, 3, { 0: 'internal clock', 4: 'reset', 5: 'gated', 6: 'trigger', 7: 'external clock 1' })], 'the slave modes are not emulated'),
    r16('DMAINTENR', 0x04, [f('OC1PE', 0), f('OC2PE', 1), f('OC3PE', 2), f('OC4PE', 3), f('CC3DE', 11), f('CC4DE', 12)]),
    r16('CNT', 0x08, [f('CNT', 0, 16)]),
    r16('ATRLR', 0x0c, [f('ATRLR', 0, 16)]),
    r32('CH1CVR', 0x10, [f('CH1CVR', 0, 16)]),
    r32('CH2CVR', 0x14, [f('CH2CVR', 0, 16)]),
    r32('CH3CVR', 0x18, [f('CH3CVR', 0, 16)]),
    r32('CH4CVR', 0x1c, [f('CH4CVR', 0, 16)]),
  ],
};

const OPA_MAP: PeriphRegs = {
  type: 'opa', trm: 'RM CH32V00x 17 OPA and CMP',
  regs: [
    r32('CFGR1', 0x00, [f('POLL_EN', 0), f('POLL1_NUM', 2, 2), f('RST_EN1', 4), f('SETUP_CFG', 5, 2), f('AUTO_ADC_CFG', 7), f('IE_OUT1', 8), f('NMI_EN', 10), f('POLL_CH1', 16, 2), f('POLL_CH2', 18, 2), f('POLL_CH3', 20, 2), f('POLL_SEL', 25, 3)], 'polling is not emulated: the bits are stored'),
    r32('CTLR1', 0x04, [f('OPA_EN1', 0), f('MODE1', 1, 2, { 0: 'PD4', 1: 'PA5', 2: 'internal', 3: 'internal' }), f('PSEL1', 4, 2, { 0: 'PA2', 1: 'PD7', 2: 'PD3', 3: 'PD1' }), f('NSEL1', 8, 3, { 0: 'PA1', 1: 'PD0', 2: 'off', 3: 'PGA ×4', 4: 'PGA ×8', 5: 'PGA ×16', 6: 'PGA ×32', 7: 'off' }), f('FB_EN1', 11), f('PGADIF', 12), f('VBEN', 16), f('VBSEL', 17, 1, { 0: 'VDD/2', 1: 'VDD/4' }), f('VBCMPSEL', 18, 2), f('OPA_HS1', 20), f('OPA_LOCK', 31)]),
    r32('CFGR2', 0x08, [f('POLL_EN1', 0), f('POLL1_NUM', 2, 2), f('RST_EN1', 4), f('RST_EN2', 5), f('IE_OUT1', 8), f('IE_CNT', 9), f('POLL_VLU', 16, 9)]),
    r32('CTLR2', 0x0c, [f('CMP_EN1', 0), f('MODE1', 1, 2, { 0: 'PC0', 1: 'TIM1_CH4', 2: 'TIM2_CH4' }), f('NSEL1', 3, 2, { 0: 'PC2', 1: 'PD5', 2: 'PA6' }), f('PSEL1', 5, 2, { 0: 'PC5', 1: 'PB3', 2: 'PD2' }), f('HYEN1', 7), f('RMID1', 8), f('CMP_EN2', 16), f('FILT_EN', 24), f('FILT_SEL', 25), f('BKIN_CFG', 26, 2, { 0: 'IO', 1: 'CMP1', 2: 'CMP2', 3: 'OPA' }), f('CMP_LOCK', 31)]),
  ],
};

/** What the panels can show, in the order of the list in the UI. */
const REGS: readonly PeriphRegs[] = [TIM_ADVANCED, TIM_GENERAL, TIM3_MAP, DMA_MAP, ADC_MAP, ADC_V00X_MAP, I2C_MAP, SPI_MAP, PWR_MAP, PWR_V00X_MAP, IWDG_MAP, WWDG_MAP, FLASH_MAP, FLASH_V00X_MAP, EXTI_MAP, AFIO_MAP, AFIO_V00X_MAP, OPA_MAP];

/** Register maps of the peripherals of `chip`: addresses and names from its description (ZADANI.md §5.13.1). */
export function registerMaps(chip: ChipDesc): PeriphDef[] {
  return REGS.flatMap((r) =>
    chip.peripherals
      .filter((d) => d.type === r.type && (r.variant === undefined || d.variant === r.variant))
      .map((d) => ({ id: d.key, name: d.name, base: d.base, trm: r.trm, regs: r.regs })));
}

/** Decode `value` of `reg` into `[field name, field value, name of the value]`. */
export function decodeReg(reg: RegDef, value: number): Array<readonly [string, number, string | undefined]> {
  return reg.fields.map((fl) => {
    const v = Math.floor(value / 2 ** fl.lsb) % 2 ** fl.width;
    return [fl.name, v, fl.values?.[v]] as const;
  });
}
