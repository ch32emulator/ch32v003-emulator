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
export function deriveParameters(cases, baseTable = null) {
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

  // CH32V00x (core V2C): the full speed uses LATENCY 2, there is the MUL.C32 case (M21); the CH32V003 has LATENCY 1 at 48 MHz
  const v2c = idx.has('MUL.C32|48M.ACTLR2.RAM|8') || cases.some((c) => c.config === '48M.ACTLR2.RAM');
  const FULL = v2c ? 'ACTLR2' : 'ACTLR1';
  const RAM = `48M.${FULL}.RAM`;
  const FLASH = `48M.${FULL}.FLASH`;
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
  if (v2c) take('exec.mul.c32', unit('MUL.C32', RAM));
  take('exec.shift.c32', unit('SHIFT.C32', RAM));
  take('exec.upper.c32', unit('UPPER.C32', RAM));
  take('exec.csr.c32', unit('CSR.C32', RAM));
  // every taken jump and a fence restart the fetch (docs/ANALYZA-Q024.md J1): in SRAM the first word of the target costs fetch.sram.word
  const sramWord = baseTable?.params.find((x) => x.id === 'fetch.sram.word')?.value ?? 1;
  const nt = take('exec.branch.nt.c32', unit('BRANCH.NT.C32', RAM));
  const uT = unit('BRANCH.T.C32', RAM);
  if (uT && nt !== null) {
    // assumption: exec.branch.t = exec.branch.nt; the rest is the pipeline refill and the first word of the target
    const flush = uT.u - nt - sramWord;
    checkInteger('ctrl.flush', flush);
    set('ctrl.flush', flush, uT.spread, `CAL BRANCH.T.C32 ${RAM} minus BRANCH.NT.C32 minus fetch.sram.word`);
    const uFe = unit('FENCE.C32', RAM);
    if (uFe) {
      checkInteger('exec.fence.c32', uFe.u - flush - sramWord);
      set('exec.fence.c32', uFe.u - flush - sramWord, uFe.spread, `CAL FENCE.C32 ${RAM} minus ctrl.flush minus fetch.sram.word (a fence restarts the fetch)`);
    }
    set('exec.branch.t.c32', nt, uT.spread, 'assumed equal to exec.branch.nt.c32');
    const uJ = unit('JAL.C32', RAM);
    if (uJ && alu32 !== null) {
      const f2 = uJ.u - alu32 - sramWord;
      if (Math.abs(f2 - flush) > 0.5) mismatches.push(`ctrl.flush from JAL.C32 (${f2.toFixed(2)}) differs from BRANCH.T.C32 (${flush.toFixed(2)})`);
      set('exec.jal.c32', alu32, uJ.spread, 'assumed equal to exec.alu.c32 (jal minus refill)');
    }
    const uUp = unit('UPPER.C32', RAM);
    const uPair = unit('JALR.PAIR.C32', RAM);
    if (uPair && uUp) set('exec.jalr.c32', uPair.u - uUp.u - flush - sramWord, uPair.spread, 'CAL JALR.PAIR.C32 minus UPPER.C32 minus ctrl.flush minus fetch.sram.word');
  }
  const uBt16 = unit('BRANCH.T.C16', RAM);
  const flushParam = params['ctrl.flush']?.value;
  if (uBt16 && alu16 !== null && flushParam !== undefined) {
    const f16 = uBt16.u - alu16 - sramWord;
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
    // SRAM and flash: the wait from code in the OTHER memory (no contention of data and fetch); the bus share in the same memory below
    // (Q1). LATENCY 0 at 24 MHz: one cycle per word, the instruction is not fetch-bound.
    const F0 = '24M.ACTLR0.FLASH';
    for (const [pid, id] of [['data.sram.load', 'LOAD.SRAM.W32'], ['data.sram.store', 'STORE.SRAM.W32']]) {
      if (unit(id, F0)) w(pid, id, F0);
      else {
        // a protocol without the case from flash at LATENCY 0: from SRAM, the contention with the fetch is then part of the value
        w(pid, id, RAM);
        notes.push(`${pid}: from code in SRAM (no ${id} ${F0}), the contention with the fetch is not separated`);
      }
    }
    w(`data.flash.load.l${v2c ? 2 : 1}`, 'LOAD.FLASH.W32', RAM);
    if (v2c) w('data.flash.load.l1', 'LOAD.FLASH.W32', '24M.ACTLR1.RAM');
    w('data.flash.load.l0', 'LOAD.FLASH.W32', '24M.ACTLR0.RAM');
    w('data.apb.load', 'LOAD.GPIO.W32', RAM);
    w('data.apb.store', 'STORE.GPIO.W32', RAM);
    w('data.core.load', 'LOAD.SYSTICK.W32', RAM);
    w('data.core.store', 'STORE.SYSTICK.W32', RAM);
  }
  // fetch: steady-state cycles per 32-bit instruction from flash = cycles per word
  const uF1 = unit('ALU.C32', FLASH);
  if (uF1) take(`fetch.flash.word.l${v2c ? 2 : 1}`, uF1, 0);
  const uF1b = v2c ? unit('ALU.C32', '24M.ACTLR1.FLASH') : null;
  if (uF1b) take('fetch.flash.word.l1', uF1b, 0);
  const uF0 = unit('ALU.C32', '24M.ACTLR0.FLASH');
  if (uF0) take('fetch.flash.word.l0', uF0, 0);
  const uS = unit('ALU.C32', RAM);
  if (uS && alu32 !== null && uS.u > alu32 + 0.5) take('fetch.sram.word', uS, 0);
  // Q1 (docs/TIMING.md, 2026-12-19): a data access to the memory the code runs from holds its bus for `same` cycles, and a block of such
  // accesses is bound by that bus: one word and one access per instruction, u = word time + same. (A load whose own time u = exec + wait
  // is not longer gives the same number; the formula then assumes that the bus is held for the whole wait.)
  const wordOf = (pid) => params[pid]?.value ?? baseTable?.params.find((x) => x.id === pid)?.value;
  const same = (pid, id, cfg, wordPid) => {
    const a = unit(id, cfg);
    const word = wordPid === 'fetch.sram.word' ? sramWord : wordOf(wordPid);
    if (!a || word === undefined) return notes.push(`${pid}: no data`);
    checkInteger(pid, a.u - word);
    set(pid, a.u - word, a.spread, `CAL ${id} ${cfg} (T64-T8)/56 minus ${wordPid} (the code in the same memory holds the bus: a word and the access per instruction)`);
  };
  // the core V2C (CH32V00x, nothing measured) keeps the rule of 2026-12-13 (J2, chip description `core.timingRules.busData` false): the extra
  // cycles per code word the instruction starts, from code in the same memory minus code in the other one
  const sameJ2 = (pid, id, sameCfg, otherCfg) => {
    const a = unit(id, sameCfg);
    const b = unit(id, otherCfg);
    if (!a || !b) return notes.push(`${pid}: no data`);
    checkInteger(pid, a.u - b.u);
    set(pid, a.u - b.u, Math.max(a.spread, b.spread), `CAL ${id} ${sameCfg} minus ${otherCfg} (code in the same memory as the data)`);
  };
  if (execLoad !== null && v2c) {
    const F0 = '24M.ACTLR0.FLASH';
    sameJ2('data.sram.load.same', 'LOAD.SRAM.W32', RAM, F0);
    sameJ2('data.sram.store.same', 'STORE.SRAM.W32', RAM, F0);
    sameJ2('data.flash.load.same.l2', 'LOAD.FLASH.W32', FLASH, RAM);
    sameJ2('data.flash.load.same.l1', 'LOAD.FLASH.W32', '24M.ACTLR1.FLASH', '24M.ACTLR1.RAM');
    sameJ2('data.flash.load.same.l0', 'LOAD.FLASH.W32', F0, '24M.ACTLR0.RAM');
  } else if (execLoad !== null) {
    same('data.sram.load.same', 'LOAD.SRAM.W32', RAM, 'fetch.sram.word');
    same('data.sram.store.same', 'STORE.SRAM.W32', RAM, 'fetch.sram.word');
    same('data.flash.load.same.l1', 'LOAD.FLASH.W32', FLASH, 'fetch.flash.word.l1');
    same('data.flash.load.same.l0', 'LOAD.FLASH.W32', '24M.ACTLR0.FLASH', 'fetch.flash.word.l0');
  }
  if (!idx.has(`FETCH.AFTERSLOW|${FLASH}|0`)) notes.push('fetch.depth is not derived automatically (needs the first-series behaviour; see ALU.C32.COLD)');
  // fetch.sram.enter (decided 2026-12-20, Q-039): the call of a block of compressed ALU instructions in SRAM minus the same block in flash at
  // 24 MHz, LATENCY 0 (ALU.C16, N = 8: one cycle per word in both memories); 1 on the chip and in the model, so the emulator measuring itself
  // gives the value back. Known deviation: the empty block (EMPTY 24M.ACTLR0) gives 2, and C1.*.IN at 48 MHz takes 6 cycles on the chip, 7 in the
  // model (docs/ukoly/U4-nalezy.md section 9, packages/core/test/vectors/calibration-residuals.json)
  const e0 = T('ALU.C16', '24M.ACTLR0.RAM', 8);
  const e1 = T('ALU.C16', '24M.ACTLR0.FLASH', 8);
  if (e0 && e1 && !v2c) {
    const enter = e0.med - e1.med + (params['fetch.flash.word.l0']?.value ?? 1) - sramWord;
    set(
      'fetch.sram.enter',
      enter,
      0,
      'CAL ALU.C16 24M.ACTLR0.RAM minus ALU.C16 24M.ACTLR0.FLASH (N = 8) plus fetch.flash.word.l0 minus fetch.sram.word (the jump from flash into SRAM, J1; decided 2026-12-20, Q-039; known deviation: EMPTY 24M.ACTLR0 gives 2, C1.*.IN at 48 MHz 6 on the chip, 7 in the model)',
    );
  } else if (!v2c) notes.push('fetch.sram.enter: no ALU.C16 24M.ACTLR0 (stage 1), the value is kept');
  else {
    // the core V2C (CH32V00x, nothing measured): as before the final measurement of the CH32V003, the empty block at 24 MHz, LATENCY 0
    const z0 = T('EMPTY', '24M.ACTLR0.RAM', 8);
    const z1 = T('EMPTY', '24M.ACTLR0.FLASH', 8);
    if (z0 && z1) {
      const enter = z0.med - z1.med + (params['fetch.flash.word.l0']?.value ?? 1) - sramWord;
      set('fetch.sram.enter', enter, 0, 'CAL EMPTY 24M.ACTLR0.RAM minus EMPTY 24M.ACTLR0.FLASH (the jump from flash into SRAM, docs/ANALYZA-Q024.md J1)');
    }
  }
  deriveStage2(idx, params, notes, mismatches, baseTable);
  deriveStage3(idx, params, notes, mismatches);
  deriveStage4(idx, params, notes, mismatches, baseTable, unit, RAM);
  return { params, notes, mismatches };
}

/**
 * Stage 2 (docs/TIMING.md "Etapa 2"): interrupt entry, return, wake-up and the input synchronizer. The fixed costs of the
 * measured sequence (the CNT read, the trigger store, the first fetch) come from the parameters derived in the same
 * protocol (stage 1) or, when the protocol has stage 2 only, from `baseTable`.
 */
function deriveStage2(idx, params, notes, mismatches, baseTable) {
  const C = '48M.ACTLR1';
  const med = (id) => idx.get(`${id}|${C}|1`)?.med;
  const spread = (id) => {
    const c = idx.get(`${id}|${C}|1`);
    return c ? c.max - c.min : 0;
  };
  if (med('IRQ.SW.DIRECT.RAM') === undefined) return; // no stage 2 data
  const known = (pid) => {
    if (params[pid]) return params[pid].value;
    const p = baseTable?.params.find((x) => x.id === pid);
    if (!p) throw new Error(`stage 2 needs ${pid}: pass the base table or import stage 1 in the same protocol`);
    return p.value;
  };
  const set = (pid, raw, tolerance, ref) => {
    if (raw < 0) mismatches.push(`${pid}: derived value ${raw} is negative (the structure of the model does not explain it)`);
    params[pid] = { value: Math.max(0, Math.round(raw)), tolerance, ref };
  };
  // the sequence: lw a0,8(t0) ; sw a1,0(a2) ; interrupt ; first instruction of the handler reads CNT
  const pre = known('exec.load.c32') + known('data.core.load') + known('exec.store.c32') + known('data.core.store');
  const E = (m) => med(`IRQ.SW.${m}`);
  const R = (m) => med(`IRQ.RET.${m}`);
  // the fetch of the handler runs during the entry (docs/ANALYZA-Q024.md J3); the instructions that run while the request is not yet takeable
  // (SYNC.NOPS.SW, J4) are nops of one cycle each (already in the prefetch buffer)
  const nops = med('SYNC.NOPS.SW') ?? 0;
  const base = E('DIRECT.FLASH') - pre - nops;
  set('irq.entry.base', base, spread('IRQ.SW.DIRECT.FLASH'), `CAL IRQ.SW.DIRECT.FLASH ${C} minus the CNT read, the trigger store and the SYNC.NOPS.SW nops`);
  if (E('DIRECT.RAM') !== E('DIRECT.FLASH')) mismatches.push(`IRQ.SW.DIRECT.RAM (${E('DIRECT.RAM')}) differs from IRQ.SW.DIRECT.FLASH (${E('DIRECT.FLASH')}): the fetch of the handler does not hide in the entry (structure)`);
  set('irq.entry.vector.abs', E('TABLE_ABS.FLASH') - E('DIRECT.FLASH'), spread('IRQ.SW.TABLE_ABS.FLASH'), 'CAL IRQ.SW.TABLE_ABS.FLASH minus IRQ.SW.DIRECT.FLASH');
  set('irq.entry.vtf', E('VTF.FLASH') - E('DIRECT.FLASH'), spread('IRQ.SW.VTF.FLASH'), 'CAL IRQ.SW.VTF.FLASH minus IRQ.SW.DIRECT.FLASH');
  // HPE stacking overlaps the read of the vector table; a handler in SRAM waits for the end of the stacking (J3)
  const push = E('DIRECT.FLASH.HPE') - E('DIRECT.FLASH');
  set('irq.hpe.push', push, spread('IRQ.SW.DIRECT.FLASH.HPE'), 'CAL IRQ.SW.DIRECT.FLASH.HPE minus IRQ.SW.DIRECT.FLASH');
  const vec = E('TABLE_ABS.FLASH') - E('DIRECT.FLASH');
  const tableHpe = E('DIRECT.FLASH') + Math.max(vec, push);
  if (E('TABLE_ABS.FLASH.HPE') !== tableHpe) mismatches.push(`IRQ.SW.TABLE_ABS.FLASH.HPE (${E('TABLE_ABS.FLASH.HPE')}) is not the entry with the larger of the table read and the stacking (${tableHpe}) (structure)`);
  const ramHpe = E('DIRECT.FLASH.HPE') + known('fetch.sram.word');
  if (E('DIRECT.RAM.HPE') !== ramHpe) mismatches.push(`IRQ.SW.DIRECT.RAM.HPE (${E('DIRECT.RAM.HPE')}) is not the entry with HPE plus the first word from SRAM (${ramHpe}) (structure)`);
  const pop = R('TABLE_ABS.FLASH.HPE') - R('TABLE_ABS.FLASH');
  set('irq.hpe.pop', pop, spread('IRQ.RET.TABLE_ABS.FLASH.HPE'), 'CAL IRQ.RET.TABLE_ABS.FLASH.HPE minus IRQ.RET.TABLE_ABS.FLASH');
  const pop2 = R('DIRECT.RAM.HPE') - R('DIRECT.RAM');
  if (pop2 !== pop) mismatches.push(`irq.hpe.pop differs between handler in flash (${pop}) and in SRAM (${pop2})`);
  // IRQ.TICK.WFI is one length of sleep: it checks the model (the validation test) but cannot tell irq.wake and the three wake.* parameters apart
  if (med('IRQ.TICK.WFI') !== undefined) notes.push('irq.wake, wake.*: not determined (one length of sleep is not enough, see firmware/wake_edge); the table values are kept, IRQ.TICK.WFI is checked by the validation test');
  if (med('SYNC.NOPS.SW') !== undefined) notes.push(`irq.pend.delay: not determined (SYNC.NOPS.SW = ${med('SYNC.NOPS.SW')} nop(s) ran after the triggering store; cycles or instructions: docs/ukoly/U2A); the table value is kept`);
  // sync.exti: the EXTI entry (a store to GPIO, the synchronizer, the flag) against the software entry (a store to PFIC) through the same
  // table: both requests wait irq.pend.delay, the difference is the synchronizer (docs/ANALYZA-Q024.md J4)
  if (med('IRQ.EXTI.TABLE_ABS.FLASH') !== undefined && E('TABLE_ABS.FLASH') !== undefined) {
    set('sync.exti', med('IRQ.EXTI.TABLE_ABS.FLASH') - E('TABLE_ABS.FLASH'), spread('IRQ.EXTI.TABLE_ABS.FLASH'), 'CAL IRQ.EXTI.TABLE_ABS.FLASH minus IRQ.SW.TABLE_ABS.FLASH');
  }
  // sync.gpio.indr: the first k whose read sees the new level, k nops after the store (the read starts storeDur + k cycles after the store)
  const first = [0, 1, 2, 3, 4, 5, 6].find((k) => med(`SYNC.GPIO.INDR.K${k}`) === 1);
  if (first !== undefined) {
    const storeDur = known('exec.store.c32') + known('data.apb.store');
    if (first === 0) notes.push(`sync.gpio.indr: not determined (INDR already shows the new level right behind the store, ≤ ${storeDur} cycles); the table value is kept`);
    else set('sync.gpio.indr', storeDur + first, 0, `CAL SYNC.GPIO.INDR: first k = ${first} nops after the store`);
  }
}

/**
 * Stage 3 (DMA, docs/TIMING.md): the time of one transfer is the slope between N = 8 and N = 64; every data size must give the same. The delay
 * of the CPU is not derived: the measured loop runs from flash and is not delayed at all (docs/ANALYZA-Q024.md J5).
 */
function deriveStage3(idx, params, notes, mismatches) {
  const C = '48M.ACTLR1';
  const med = (id) => idx.get(`${id}|${C}|1`)?.med;
  if (med('DMA.M2M.W.N64') === undefined || med('DMA.M2M.W.N8') === undefined) return;
  const per = (u) => (med(`DMA.M2M.${u}.N64`) - med(`DMA.M2M.${u}.N8`)) / 56;
  const w = per('W');
  for (const u of ['B', 'H']) if (med(`DMA.M2M.${u}.N64`) !== undefined && per(u) !== w) mismatches.push(`dma.transfer: data size ${u} gives ${per(u).toFixed(2)} cycles per transfer, the word ${w.toFixed(2)} (structure)`);
  if (Math.abs(w - Math.round(w)) > 0.2) mismatches.push(`dma.transfer: derived value ${w.toFixed(2)} is not close to an integer number of cycles`);
  params['dma.transfer'] = { value: Math.max(1, Math.round(w)), tolerance: 0, ref: `CAL DMA.M2M.W.N64 minus DMA.M2M.W.N8 ${C}, / 56` };
  if (med('DMA.STALL.ON') !== undefined && med('DMA.STALL.SRAM.ALU.ON') === undefined) notes.push(`dma.cpu.stall: not derived (the loop in flash: DMA.STALL.ON ${med('DMA.STALL.ON')} vs OFF ${med('DMA.STALL.OFF')}; the CPU is delayed only on the SRAM, J5); the table value is kept`);
}

/**
 * Stage 4 (firmware/calibration4, docs/TIMING.md "Parametry z etapy 4"): the parameters stage 1 does not measure, the exception entry (Q4) and the
 * delay of a DMA request (Q7). `u` is per unit (blocks) or per iteration (loops) in `ram` (48M, full latency, code in SRAM).
 */
function deriveStage4(idx, params, notes, mismatches, baseTable, unit, ram) {
  if (!unit('SHIFT.C16', ram) && idx.get('EXC.ILLEGAL.DIRECT.RAM.E|48M.ACTLR1|1') === undefined) return; // no stage 4 data
  const known = (pid) => params[pid]?.value ?? baseTable?.params.find((x) => x.id === pid)?.value;
  const set = (pid, raw, tolerance, ref) => {
    if (Math.abs(raw - Math.round(raw)) > 0.2) mismatches.push(`${pid}: derived value ${raw.toFixed(2)} is not close to an integer number of cycles`);
    if (raw < -0.2) mismatches.push(`${pid}: derived value ${raw} is negative (the structure of the model does not explain it)`);
    params[pid] = { value: Math.max(0, Math.round(raw)), tolerance, ref };
  };
  const take = (pid, id, minus, what) => {
    const u = unit(id, ram);
    if (!u) return notes.push(`${pid}: no data (${id})`);
    set(pid, u.u - minus, u.spread, `CAL ${id} ${ram} (T64-T8)/56${what ? ` minus ${what}` : ''}`);
  };
  const alu16 = known('exec.alu.c16');
  const alu32 = known('exec.alu.c32');
  const flush = known('ctrl.flush');
  const w = known('fetch.sram.word');
  const execLoad = known('exec.load.c32');
  const execStore = known('exec.store.c32');
  take('exec.shift.c16', 'SHIFT.C16', 0, '');
  take('exec.upper.c16', 'UPPER.C16', 0, '');
  take('exec.branch.nt.c16', 'BRANCH.NT.C16', 0, '');
  // a unit is `c.addi t1,4; c.jr t1`: the jump goes to the next unit and restarts the fetch (J1)
  take('exec.jalr.c16', 'JALR.CJR.C16', alu16 + flush + w, 'exec.alu.c16, ctrl.flush, fetch.sram.word');
  const cjr = unit('JALR.CJR.C16', ram);
  const cjalr = unit('JALR.CJALR.C16', ram);
  if (cjr && cjalr && Math.abs(cjr.u - cjalr.u) > 0.2) mismatches.push(`exec.jalr.c16: JALR.CJALR.C16 (${cjalr.u.toFixed(2)}) differs from JALR.CJR.C16 (${cjr.u.toFixed(2)})`);
  take('data.ahb.load', 'LOAD.AHB.W32', execLoad, 'exec.load.c32');
  const ahb = unit('LOAD.AHB.W32', ram);
  const ahbIf = unit('LOAD.AHB.FLASHIF.W32', ram);
  if (ahb && ahbIf && Math.abs(ahb.u - ahbIf.u) > 0.2) mismatches.push(`data.ahb.load: LOAD.AHB.FLASHIF.W32 (${ahbIf.u.toFixed(2)}) differs from LOAD.AHB.W32 (${ahb.u.toFixed(2)})`);
  take('data.ahb.store', 'STORE.AHB.W32', execStore, 'exec.store.c32');
  take('data.debug.load', 'LOAD.DEBUG.W32', execLoad, 'exec.load.c32');
  // four units per iteration: `mret` in place of a 32-bit nop, every mret restarts the fetch
  const loop = unit('MRET.LOOP', ram);
  const ref = unit('MRET.REF', ram);
  if (loop && ref) set('exec.mret.c32', (loop.u - ref.u) / 4 + alu32 - flush - w, Math.max(loop.spread, ref.spread), `CAL (MRET.LOOP minus MRET.REF) ${ram} per iteration / 4 + exec.alu.c32 minus ctrl.flush and fetch.sram.word`);
  // exceptions (Q4): stamp in the handler − CNT before = the CNT read + ctrl.trap, the first word of the handler comes during the entry; ecall costs
  // nothing besides the entry; the vector table adds the table read as for an interrupt
  const C = '48M.ACTLR1';
  const med = (id) => idx.get(`${id}|${C}|1`)?.med;
  const spread = (id) => {
    const c = idx.get(`${id}|${C}|1`);
    return c ? c.max - c.min : 0;
  };
  const eIll = med('EXC.ILLEGAL.DIRECT.RAM.E');
  if (eIll !== undefined) {
    const pre = execLoad + known('data.core.load');
    set('ctrl.trap', eIll - pre, spread('EXC.ILLEGAL.DIRECT.RAM.E'), `CAL EXC.ILLEGAL.DIRECT.RAM.E ${C} minus the CNT read (the first word of the handler comes during the entry, Q4)`);
    const eEcall = med('EXC.ECALL.DIRECT.RAM.E');
    if (eEcall !== undefined && eEcall !== eIll) mismatches.push(`EXC.ECALL.DIRECT.RAM.E (${eEcall}) differs from EXC.ILLEGAL.DIRECT.RAM.E (${eIll}): ecall costs more than its entry (structure)`);
    const vec = known('irq.entry.vector.abs');
    for (const x of ['ECALL', 'ILLEGAL']) {
      const t = med(`EXC.${x}.TABLE.FLASH.E`);
      if (t !== undefined && vec !== undefined && t !== eIll + vec) mismatches.push(`EXC.${x}.TABLE.FLASH.E (${t}) is not the unified entry plus the table read (${eIll + vec}) (structure)`);
    }
  }
  // DMA (Q7): from the request of TIM2 to the read of TIM2->CNT by the transfer; the flags (dma.tc.delay) follow the last transfer by a time no
  // case shows on its own (TCIF behind the polling loop, the interrupt behind its entry): the validation test checks them (C5.M2M.TC.K, C5.TS.*.TCIRQ)
  const lat = [1, 2, 3, 4].map((n) => idx.get(`C5.TS.P2M.LAT|${C}|${n}`)).filter((c) => c !== undefined);
  if (lat.length > 0) {
    const meds = lat.map((c) => c.med);
    if (Math.max(...meds) !== Math.min(...meds)) mismatches.push(`dma.req.delay: C5.TS.P2M.LAT differs between the transfers (${meds.join(', ')})`);
    set('dma.req.delay', Math.min(...meds), Math.max(...lat.map((c) => c.max - c.min)), `CAL C5.TS.P2M.LAT ${C} n=1..4 (request of TIM2 → read of TIM2->CNT)`);
    notes.push('dma.tc.delay: not derived (no case shows it on its own); the table value is kept, C5.M2M.TC.K and C5.TS.*.TCIRQ check it in the validation test');
  }
  // J5 (Q6): an ALU loop in SRAM beside a SRAM-to-SRAM transfer
  const on = med('DMA.STALL.SRAM.ALU.ON');
  const off = med('DMA.STALL.SRAM.ALU.OFF');
  if (on !== undefined && off !== undefined) {
    if (on === off) set('dma.cpu.stall', 0, 0, `CAL DMA.STALL.SRAM.ALU.ON = DMA.STALL.SRAM.ALU.OFF ${C} (code in SRAM beside a SRAM-to-SRAM transfer, J5)`);
    else notes.push(`dma.cpu.stall: not derived (DMA.STALL.SRAM.ALU.ON ${on} vs OFF ${off}: the number of transfers during the loop is not known); the table value is kept`);
  }
  notes.push('fetch.depth is not derived (FETCH.AFTERSLOW is irregular on the chip, docs/TIMING.md)');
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
    core: baseTable.header.core ?? 'V2A',
    chipUid: header.uid ?? null,
    calibrationFirmware: header.fw ?? null,
    // one log of one chip (M24; `emu calibrate --merge` writes its own header)
    protocols: 1,
    pieces: 1,
  };
  return t;
}
