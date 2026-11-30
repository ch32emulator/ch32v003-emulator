// SSD1306 OLED controller (ZADANI.md §8.5, M13): the command set and the display RAM (GDDRAM 128 × 64, 8 pages of 128 bytes), shared by
// the I2C and the SPI variant of the component. Only what the protocol and the picture need (SSD1306 datasheet rev 1.1, chapter 9 "Command
// table", 10.1.3 addressing modes): addressing modes, column / page windows, page addressing, display on / off, inversion, entire display on,
// segment remap, COM scan direction, multiplex ratio, display offset and start line (they change the picture), contrast. Timing,
// charge pump, oscillator and pre-charge are stored and have no effect; scrolling is not emulated (warning).

/** Number of argument bytes that follow a command byte (datasheet chapter 9). */
function argCount(cmd: number): number {
  switch (cmd) {
    case 0x81: // contrast
    case 0x20: // memory addressing mode
    case 0xa8: // multiplex ratio
    case 0xd3: // display offset
    case 0xd5: // clock divide
    case 0xd9: // pre-charge
    case 0xda: // COM pins
    case 0xdb: // VCOMH
    case 0x8d: // charge pump
    case 0xa3: // vertical scroll area
      return 1;
    case 0x21: // column address
    case 0x22: // page address
      return 2;
    case 0x26:
    case 0x27: // horizontal scroll setup
      return 6;
    case 0x29:
    case 0x2a: // vertical and horizontal scroll setup
      return 5;
    default:
      return 0;
  }
}

export interface Ssd1306State {
  readonly ram: number[];
  readonly regs: number[];
  readonly cmd: number[];
}

export class Ssd1306Core {
  readonly ram = new Uint8Array(1024);
  // registers (reset values, datasheet chapter 9 and 10)
  mode = 2; // page addressing
  colStart = 0;
  colEnd = 127;
  pageStart = 0;
  pageEnd = 7;
  col = 0;
  page = 0;
  on = false;
  invert = false;
  allOn = false;
  segRemap = false;
  comRemap = false;
  mux = 63;
  offset = 0;
  startLine = 0;
  contrast = 0x7f;
  comPins = 0x12;
  /** Command being collected: the command byte and its arguments. */
  private pend: number[] = [];
  /** Commands that are not emulated (scrolling), reported once by the component. */
  unsupported: number[] = [];

  reset(): void {
    this.mode = 2;
    this.colStart = 0;
    this.colEnd = 127;
    this.pageStart = 0;
    this.pageEnd = 7;
    this.col = 0;
    this.page = 0;
    this.on = false;
    this.invert = false;
    this.allOn = false;
    this.segRemap = false;
    this.comRemap = false;
    this.mux = 63;
    this.offset = 0;
    this.startLine = 0;
    this.contrast = 0x7f;
    this.comPins = 0x12;
    this.pend = [];
  }

  /** One byte of the command stream. */
  command(b: number): void {
    const p = this.pend;
    p.push(b & 0xff);
    if (p.length < 1 + argCount(p[0]!)) return;
    this.pend = [];
    this.execute(p[0]!, p.slice(1));
  }

  private execute(c: number, a: number[]): void {
    if (c <= 0x0f) {
      this.col = (this.col & 0xf0) | c; // lower column start (page addressing)
      return;
    }
    if (c <= 0x1f) {
      this.col = (this.col & 0x0f) | ((c & 7) << 4);
      return;
    }
    if (c >= 0x40 && c <= 0x7f) {
      this.startLine = c & 0x3f;
      return;
    }
    if (c >= 0xb0 && c <= 0xb7) {
      this.page = c & 7;
      return;
    }
    switch (c) {
      case 0x20:
        this.mode = a[0]! & 3;
        if (this.mode === 3) this.mode = 2; // invalid → page mode
        return;
      case 0x21:
        this.colStart = a[0]! & 0x7f;
        this.colEnd = a[1]! & 0x7f;
        this.col = this.colStart;
        return;
      case 0x22:
        this.pageStart = a[0]! & 7;
        this.pageEnd = a[1]! & 7;
        this.page = this.pageStart;
        return;
      case 0x81:
        this.contrast = a[0]!;
        return;
      case 0xa0:
      case 0xa1:
        this.segRemap = c === 0xa1;
        return;
      case 0xa4:
      case 0xa5:
        this.allOn = c === 0xa5;
        return;
      case 0xa6:
      case 0xa7:
        this.invert = c === 0xa7;
        return;
      case 0xa8:
        this.mux = Math.max(15, a[0]! & 0x3f);
        return;
      case 0xae:
      case 0xaf:
        this.on = c === 0xaf;
        return;
      case 0xc0:
      case 0xc8:
        this.comRemap = c === 0xc8;
        return;
      case 0xd3:
        this.offset = a[0]! & 0x3f;
        return;
      case 0xda:
        this.comPins = a[0]!;
        return;
      case 0xd5:
      case 0xd9:
      case 0xdb:
      case 0x8d:
      case 0xe3:
        return; // timing, charge pump, NOP: no effect on the picture
      case 0x26:
      case 0x27:
      case 0x29:
      case 0x2a:
      case 0x2e:
      case 0x2f:
      case 0xa3:
        if (!this.unsupported.includes(c)) this.unsupported.push(c);
        return;
      default:
        return;
    }
  }

  /** One byte of display data at the current address; the address moves by the addressing mode (datasheet 10.1.3). */
  data(b: number): void {
    this.ram[this.page * 128 + this.col] = b & 0xff;
    switch (this.mode) {
      case 0: // horizontal
        if (this.col >= this.colEnd) {
          this.col = this.colStart;
          this.page = this.page >= this.pageEnd ? this.pageStart : this.page + 1;
        } else this.col++;
        return;
      case 1: // vertical
        if (this.page >= this.pageEnd) {
          this.page = this.pageStart;
          this.col = this.col >= this.colEnd ? this.colStart : this.col + 1;
        } else this.page++;
        return;
      default: // page: the column wraps within the page
        this.col = this.col >= 127 ? 0 : this.col + 1;
        return;
    }
  }

  /**
   * The picture as rows of pixels (row r, column x; 1 = lit): COM scan direction, segment remap, display offset, start line, multiplex ratio,
   * inversion, entire display on, display off. Rows beyond the multiplex ratio stay dark.
   */
  pixels(): Uint8Array {
    const out = new Uint8Array(128 * 64);
    if (!this.on) return out;
    const rows = this.mux + 1;
    for (let r = 0; r < rows; r++) {
      // the row is driven by COM r (or COM mux − r with C8), which shows RAM row (r + offset + start) mod 64
      const com = this.comRemap ? rows - 1 - r : r;
      const ramRow = (com + this.startLine + this.offset) & 63;
      for (let x = 0; x < 128; x++) {
        const seg = this.segRemap ? 127 - x : x;
        let v = (this.ram[(ramRow >> 3) * 128 + seg]! >> (ramRow & 7)) & 1;
        if (this.allOn) v = 1;
        if (this.invert) v ^= 1;
        out[r * 128 + x] = v;
      }
    }
    return out;
  }

  saveState(): Ssd1306State {
    return {
      ram: Array.from(this.ram),
      regs: [this.mode, this.colStart, this.colEnd, this.pageStart, this.pageEnd, this.col, this.page, this.on ? 1 : 0, this.invert ? 1 : 0, this.allOn ? 1 : 0, this.segRemap ? 1 : 0, this.comRemap ? 1 : 0, this.mux, this.offset, this.startLine, this.contrast, this.comPins],
      cmd: [...this.pend],
    };
  }

  loadState(s: Ssd1306State): void {
    this.ram.set(s.ram);
    const r = s.regs;
    this.mode = r[0]!;
    this.colStart = r[1]!;
    this.colEnd = r[2]!;
    this.pageStart = r[3]!;
    this.pageEnd = r[4]!;
    this.col = r[5]!;
    this.page = r[6]!;
    this.on = r[7] === 1;
    this.invert = r[8] === 1;
    this.allOn = r[9] === 1;
    this.segRemap = r[10] === 1;
    this.comRemap = r[11] === 1;
    this.mux = r[12]!;
    this.offset = r[13]!;
    this.startLine = r[14]!;
    this.contrast = r[15]!;
    this.comPins = r[16]!;
    this.pend = [...s.cmd];
  }

  /** The picture for the UI: width, height (= multiplex ratio) and the rows packed 8 pixels per byte, as base64-free hex. */
  viewProps(): Record<string, string | number | boolean> {
    const px = this.pixels();
    const rows = this.mux + 1;
    let hex = '';
    for (let r = 0; r < rows; r++) {
      for (let x = 0; x < 128; x += 8) {
        let b = 0;
        for (let k = 0; k < 8; k++) b = (b << 1) | px[r * 128 + x + k]!;
        hex += b.toString(16).padStart(2, '0');
      }
    }
    return { width: 128, height: rows, on: this.on, contrast: this.contrast, pixels: hex };
  }
}
