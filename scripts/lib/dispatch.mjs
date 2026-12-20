// The hot-loop functions from the template (ZADANI.md §5.6, §5.7, §5.13): one pair (instruction / calibrated timing model) for every
// core of the chip descriptions, so that a chip never pays for the extensions or the timing rules of another one.
//
// Markers in the template, at the end of a line (the line exists only in some variants) or alone on a line (begin / end of a block):
//   //@cal                  //@cal-begin … //@cal-end                          only in the calibrated model
//   //@isa:zmmul            //@isa-begin:zmmul … //@isa-end:zmmul              only for cores with the extension
//   //@rule:busData         //@rule-begin:busData … //@rule-end:busData        only for cores whose chip description has the timing rule
//                                                                              (`core.timingRules`); `rule:!x` without it, `rule:x|y` with one of them
// A line may carry several markers (`//@cal @rule:busData`): it exists when all of them hold.

/** Does the condition of one marker hold (`cal`, `isa:<ext>`, `rule:<r>`, `rule:!<r>`, `rule:<r>|<r>`)? */
function holds(cond, { withCal, extensions, rules }) {
  if (cond === 'cal') return withCal;
  const m = /^(isa|rule):(!?)([\w|]+)$/.exec(cond);
  if (!m) throw new Error(`template: unknown marker //@${cond}`);
  const names = m[3].split('|');
  const on = m[1] === 'isa' ? names.some((n) => extensions.includes(n)) : names.some((n) => rules[n] === true);
  if (m[1] === 'rule') for (const n of names) if (!(n in rules)) throw new Error(`template: unknown timing rule ${n}`);
  return m[2] === '!' ? !on : on;
}

/** The template for one variant. */
export function expand(template, { withCal, extensions, rules = {}, replace }) {
  const ctx = { withCal, extensions, rules };
  const out = [];
  const open = []; // markers of the blocks we are in, with their condition
  for (const line of template.split('\n')) {
    const block = /\/\/@(cal|isa|rule)-(begin|end)(?::(!?[\w|]+))?\s*$/.exec(line);
    if (block) {
      const id = block[1] === 'cal' ? 'cal' : `${block[1]}:${block[3]}`;
      if (block[2] === 'begin') open.push({ id, on: holds(id, ctx) });
      else if (open.pop()?.id !== id) throw new Error(`template: unbalanced block ${id}`);
      continue;
    }
    if (!open.every((b) => b.on)) continue;
    const tag = /\s*\/\/((?:\s*@(?:cal|isa:!?[\w|]+|rule:!?[\w|]+))+)\s*$/.exec(line);
    if (tag && !tag[1].trim().split(/\s+/).every((c) => holds(c.slice(1), ctx))) continue;
    out.push(tag ? line.slice(0, tag.index) : line);
  }
  if (open.length > 0) throw new Error(`template: block ${open[0].id} does not end`);
  return Object.entries(replace).reduce((text, [k, v]) => text.replaceAll(k, v), out.join('\n'));
}

/** Variants of the hot loop the chips need, by the name of their core; chips with the same core must agree in what the code contains as numbers and rules. */
export function variantsOf(chips) {
  const out = new Map();
  for (const c of chips) {
    const { ref: _ref, ...rules } = c.core.timingRules;
    const v = { core: c.core.name, extensions: c.core.isa.extensions, rules, flashBase: c.memory.flash.base, ramBase: c.memory.sram.base };
    if (c.memory.flash.alias !== '0x00000000') throw new Error(`${c.family}: the hot loop expects the flash alias at 0`);
    const other = out.get(v.core);
    if (other && JSON.stringify(other) !== JSON.stringify(v)) throw new Error(`${c.family}: core ${v.core} differs from another chip with the same core`);
    out.set(v.core, v);
  }
  return [...out.values()];
}
