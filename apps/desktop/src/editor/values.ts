// Text of a field of the properties ↔ value of a parameter of the catalog (M29). A wrong text is a problem to show at the field, never a value.
import { paramProblem } from '@ch32v003/core';
import type { ParamDesc } from '@ch32v003/core';
import { editorErrors } from '../shared/editorText';

export type Read = { readonly value: unknown } | { readonly problem: string };

const SUFFIX: Readonly<Record<string, number>> = { k: 1e3, K: 1e3, M: 1e6 };

/** An empty text takes the parameter out. A resistance may be written as `4.7k`, a number in hexadecimal as `0x3C`. */
export function readParam(p: ParamDesc, text: string): Read {
  const t = text.trim();
  let value: unknown = t;
  if (t === '') value = undefined;
  else if (p.kind === 'number' || p.kind === 'numberChoice') {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([kKM]?)$/.exec(t.replace(',', '.'));
    if (/^0x[0-9a-f]+$/i.test(t)) value = Number(t);
    else if (m !== null && (m[2] === '' || (p.kind === 'number' && p.unit === 'Ω'))) value = Number((Number(m[1]) * (SUFFIX[m[2]!] ?? 1)).toPrecision(15));
    else return { problem: editorErrors.notNumber };
  } else if (p.kind === 'data') {
    try {
      value = JSON.parse(t);
    } catch {
      return { problem: editorErrors.notJson };
    }
  } else if (p.kind === 'boolean') value = t === 'true';
  const problem = paramProblem(p, value);
  return problem === null ? { value } : { problem };
}

export function showParam(p: ParamDesc, value: unknown): string {
  if (value === undefined) return '';
  if (p.kind === 'data') return JSON.stringify(value);
  if ((p.kind === 'number' || p.kind === 'numberChoice') && 'hex' in p && p.hex === true && typeof value === 'number') return `0x${value.toString(16).toUpperCase()}`;
  return String(value);
}
