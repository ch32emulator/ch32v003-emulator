// The hot-loop functions from the template (ZADANI.md §5.6, §5.7, §5.13): one pair (instruction / calibrated timing model) for every
// instruction set of the chip descriptions, so that a chip never pays for the extensions of another one.
//
// Markers in the template, at the end of a line (the line exists only in some variants) or alone on a line (begin / end of a block):
//   //@cal          //@cal-begin … //@cal-end                  only in the calibrated model
//   //@isa:zmmul    //@isa-begin:zmmul … //@isa-end:zmmul      only for cores with the extension

/** The template for one variant. */
export function expand(template, { withCal, extensions, replace }) {
  const out = [];
  const open = []; // markers of the blocks we are in, with their condition
  for (const line of template.split('\n')) {
    const block = /\/\/@(cal|isa)-(begin|end)(?::(\w+))?\s*$/.exec(line);
    if (block) {
      const id = block[1] === 'cal' ? 'cal' : `isa:${block[3]}`;
      if (block[2] === 'begin') open.push({ id, on: block[1] === 'cal' ? withCal : extensions.includes(block[3]) });
      else if (open.pop()?.id !== id) throw new Error(`template: unbalanced block ${id}`);
      continue;
    }
    if (!open.every((b) => b.on)) continue;
    const tag = /\s*\/\/@(?:(cal)|isa:(\w+))\s*$/.exec(line);
    if (tag && !(tag[1] ? withCal : extensions.includes(tag[2]))) continue;
    out.push(tag ? line.slice(0, tag.index) : line);
  }
  if (open.length > 0) throw new Error(`template: block ${open[0].id} does not end`);
  return Object.entries(replace).reduce((text, [k, v]) => text.replaceAll(k, v), out.join('\n'));
}

/** Variants of the hot loop the chips need, by the name of their core; chips with the same core must agree in what the code contains as numbers. */
export function variantsOf(chips) {
  const out = new Map();
  for (const c of chips) {
    const v = { core: c.core.name, extensions: c.core.isa.extensions, flashBase: c.memory.flash.base, ramBase: c.memory.sram.base };
    if (c.memory.flash.alias !== '0x00000000') throw new Error(`${c.family}: the hot loop expects the flash alias at 0`);
    const other = out.get(v.core);
    if (other && JSON.stringify(other) !== JSON.stringify(v)) throw new Error(`${c.family}: core ${v.core} differs from another chip with the same core`);
    out.set(v.core, v);
  }
  return [...out.values()];
}
