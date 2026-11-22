// Parsing of CAL v1 protocols and derivation of timing parameters (docs/TIMING.md, ZADANI.md §5.11.3).
// Pure functions without I/O, so that they can be tested.

/** Parse a protocol log; returns { header, cases[], hwchecks[], problems[] }. */
export function parseProtocol(text) {
  const problems = [];
  const header = {};
  const cases = [];
  const hwchecks = [];
  let seenHeader = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('CAL v')) {
      const v = /^CAL v(\d+)\s+(.*)$/.exec(line);
      if (!v) {
        problems.push(`bad header: ${line}`);
        continue;
      }
      if (v[1] !== '1') throw new Error(`unsupported protocol version v${v[1]} (this importer reads v1)`);
      seenHeader = true;
      for (const kv of v[2].split(/\s+/)) {
        const m = /^(\w+)=(.*)$/.exec(kv);
        if (m) header[m[1]] = m[2];
      }
      continue;
    }
    const c = /^CAL (\S+) (\S+) n=(\d+) min=(\d+) med=(\d+) max=(\d+)$/.exec(line);
    if (c) {
      // 0xffff = "not measured in this configuration" (JALR.PAIR does not fit into the SRAM buffer for N = 64)
      if (Number(c[5]) === 0xffff) continue;
      cases.push({ id: c[1], config: c[2], n: Number(c[3]), min: Number(c[4]), med: Number(c[5]), max: Number(c[6]) });
      continue;
    }
    if (line.startsWith('HWCHECK')) {
      hwchecks.push(line);
      continue;
    }
    if (line.startsWith('CAL done')) continue;
    // anything else (terminal noise) is ignored
  }
  if (!seenHeader) throw new Error('no "CAL v1 …" header line found: not a calibration protocol');
  for (const k of ['uid', 'fw']) if (!header[k]) problems.push(`header lacks ${k}=`);
  return { header, cases, hwchecks, problems };
}

/** Index cases by `${id}|${config}|${n}` → median. */
function index(cases) {
  const m = new Map();
  for (const c of cases) m.set(`${c.id}|${c.config}|${c.n}`, c);
  return m;
}

/**
 * Derive parameters. Returns { params: { id: {value, tolerance, ref} }, notes[], mismatches[] }.
 * Formulas: docs/TIMING.md. u(case, config) = (T(64) − T(8)) / 56 with T = median.
 */
export function deriveParameters(cases) {
  const idx = index(cases);
  const notes = [];
  const mismatches = [];
  const params = {};

  const T = (id, config, n) => idx.get(`${id}|${config}|${n}`);
  const unit = (id, config) => {
    let a = T(id, config, 8);
    let b = T(id, config, 64);
    let span = 56;
    if (a && !b) {
      // N = 64 was not measured (SRAM buffer too small): use the 1 → 8 slope
      b = a;
      a = T(id, config, 1);
      span = 7;
    }
    if (!a || !b) return null;
    const u = (b.med - a.med) / span;
    // linearity: the 1 → 8 slope must agree with the 8 → 64 slope within 5 % (or 0.25 cycle)
    const one = span === 56 ? T(id, config, 1) : null;
    if (one) {
      const u2 = (a.med - one.med) / 7;
      if (Math.abs(u - u2) > Math.max(0.25, 0.05 * u)) {
        mismatches.push(`${id} ${config}: not linear in N (slope N=1→8 ${u2.toFixed(2)} vs N=8→64 ${u.toFixed(2)})`);
      }
    }
    return { u, spread: Math.ceil((b.max - b.min) / span), cfg: config, id };
  };
  const set = (pid, value, tolerance, ref) => {
    params[pid] = { value: Math.max(0, Math.round(value)), tolerance, ref };
  };
  const checkInteger = (pid, raw) => {
    if (Math.abs(raw - Math.round(raw)) > 0.2) mismatches.push(`${pid}: derived value ${raw.toFixed(2)} is not close to an integer number of cycles`);
  };

  const RAM = '48M.ACTLR1.RAM';
  const FLASH = '48M.ACTLR1.FLASH';
  const ref = (u) => `CAL ${u.id} ${u.cfg} (T64-T8)/56`;
  const take = (pid, u, offset = 0, tol = u?.spread ?? 0) => {
    if (!u) {
      notes.push(`${pid}: no data`);
      return null;
    }
    const raw = u.u - offset;
    checkInteger(pid, raw);
    set(pid, raw, tol, ref(u) + (offset ? ` − ${offset.toFixed(2)}` : ''));
    return raw;
  };

  const alu16 = take('exec.alu.c16', unit('ALU.C16', RAM));
  const alu32 = take('exec.alu.c32', unit('ALU.C32', RAM));
  take('exec.shift.c32', unit('SHIFT.C32', RAM));
  take('exec.upper.c32', unit('UPPER.C32', RAM));
  take('exec.csr.c32', unit('CSR.C32', RAM));
  take('exec.fence.c32', unit('FENCE.C32', RAM));
  const nt = take('exec.branch.nt.c32', unit('BRANCH.NT.C32', RAM));
  const uT = unit('BRANCH.T.C32', RAM);
  if (uT && nt !== null) {
    // assumption: exec.branch.t = exec.branch.nt, the whole difference is the pipeline refill
    const flush = uT.u - nt;
    checkInteger('ctrl.flush', flush);
    set('ctrl.flush', flush, uT.spread, `CAL BRANCH.T.C32 ${RAM} minus BRANCH.NT.C32`);
    set('exec.branch.t.c32', nt, uT.spread, 'assumed equal to exec.branch.nt.c32');
    const uJ = unit('JAL.C32', RAM);
    if (uJ && alu32 !== null) {
      const f2 = uJ.u - alu32;
      if (Math.abs(f2 - flush) > 0.5) mismatches.push(`ctrl.flush from JAL.C32 (${f2.toFixed(2)}) differs from BRANCH.T.C32 (${flush.toFixed(2)})`);
      set('exec.jal.c32', alu32, uJ.spread, 'assumed equal to exec.alu.c32 (jal minus refill)');
    }
    const uUp = unit('UPPER.C32', RAM);
    const uPair = unit('JALR.PAIR.C32', RAM);
    if (uPair && uUp) set('exec.jalr.c32', uPair.u - uUp.u - flush, uPair.spread, 'CAL JALR.PAIR.C32 minus UPPER.C32 minus ctrl.flush');
  }
  const uBt16 = unit('BRANCH.T.C16', RAM);
  const flushParam = params['ctrl.flush']?.value;
  if (uBt16 && alu16 !== null && flushParam !== undefined) {
    const f16 = uBt16.u - alu16;
    if (Math.abs(f16 - flushParam) > 0.5) mismatches.push(`ctrl.flush from BRANCH.T.C16 (${f16.toFixed(2)}) differs from the 32-bit value (${flushParam})`);
    set('exec.branch.t.c16', alu16, uBt16.spread, 'assumed equal to exec.alu.c16');
  }

  // data accesses: the issue cycle equals an ALU instruction (assumption), the rest is the wait state
  const execLoad = alu32;
  if (execLoad !== null) {
    set('exec.load.c32', execLoad, 0, 'assumed equal to exec.alu.c32');
    set('exec.store.c32', execLoad, 0, 'assumed equal to exec.alu.c32');
    const w = (pid, id, config, base = execLoad) => {
      const u = unit(id, config);
      if (u) take(pid, u, base);
      else notes.push(`${pid}: no data`);
    };
    w('data.sram.load', 'LOAD.SRAM.W32', RAM);
    w('data.sram.store', 'STORE.SRAM.W32', RAM);
    w('data.flash.load.l1', 'LOAD.FLASH.W32', RAM);
    w('data.flash.load.l0', 'LOAD.FLASH.W32', '24M.ACTLR0.RAM');
    w('data.apb.load', 'LOAD.GPIO.W32', RAM);
    w('data.apb.store', 'STORE.GPIO.W32', RAM);
    w('data.core.load', 'LOAD.SYSTICK.W32', RAM);
    w('data.core.store', 'STORE.SYSTICK.W32', RAM);
  }
  // fetch: steady-state cycles per 32-bit instruction from flash = cycles per word
  const uF1 = unit('ALU.C32', FLASH);
  if (uF1) take('fetch.flash.word.l1', uF1, 0);
  const uF0 = unit('ALU.C32', '24M.ACTLR0.FLASH');
  if (uF0) take('fetch.flash.word.l0', uF0, 0);
  const uS = unit('ALU.C32', RAM);
  if (uS && alu32 !== null && uS.u > alu32 + 0.5) take('fetch.sram.word', uS, 0);
  notes.push('fetch.depth is not derived automatically (needs the first-series behaviour; see ALU.C32.COLD)');
  return { params, notes, mismatches };
}

/** Apply derived parameters to a table object (plain data); returns the new table. */
export function proposeTable(baseTable, derived, header, logName, today) {
  const t = JSON.parse(JSON.stringify(baseTable));
  for (const p of t.params) {
    const d = derived.params[p.id];
    if (!d) continue;
    p.value = d.value;
    p.source = 'measured';
    p.ref = `${d.ref}; protocol ${logName}`;
    if (d.tolerance > 0) p.tolerance = d.tolerance;
    else delete p.tolerance;
  }
  t.header = {
    version: baseTable.header.version,
    date: today,
    origin: `measured on the requester's chip, protocol ${logName}; parameters without measurement keep their previous source`,
    chipUid: header.uid ?? null,
    calibrationFirmware: header.fw ?? null,
  };
  return t;
}
