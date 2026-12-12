// M24 (ZADANI.md §5.11.6): the chip panel says which timing table a chip uses; the chip information carries its origin and fingerprint.
import { describe, expect, it } from 'vitest';
import { defaultTimingTable, timingTableHash } from '@ch32v003/core';
import { loadBoardData } from '../src/utility/boardData';
import { createHarness } from './lessonHarness';

const board = (timing: unknown): string => JSON.stringify({ formatVersion: 2, chips: [{ id: 'A', part: 'CH32V003F4P6', timing }], nets: [] });
const info = async (timing: unknown): Promise<unknown> => {
  const h = createHarness();
  h.host.install(loadBoardData(board(timing), []));
  await h.run(20);
  return h.chips.views.find((v) => v.chipId === 'A')?.info?.timing;
};

describe('the timing table of a chip in the window', () => {
  it('built in, own, not valid, none', async () => {
    const base = defaultTimingTable('ch32v003');
    expect(await info('calibrated')).toMatchObject({ custom: false, valid: true, tableHash: timingTableHash(base), origin: base.header.origin });
    expect(await info({ table: { ...base, header: { ...base.header, origin: 'my chip', part: 'CH32V003F4P6' } } })).toMatchObject({ custom: true, valid: true, origin: 'my chip', part: 'CH32V003F4P6' });
    expect(await info({ table: { ...base, header: { ...base.header, valid: false } } })).toMatchObject({ valid: false });
    expect(await info('instruction')).toBeNull();
  });
});
