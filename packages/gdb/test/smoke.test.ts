import { describe, expect, it } from 'vitest';
import { GDB_PACKAGE } from '../src';

describe('gdb package', () => {
  it('is wired into the workspace', () => {
    expect(GDB_PACKAGE).toBe('@ch32v003/gdb');
  });
});
