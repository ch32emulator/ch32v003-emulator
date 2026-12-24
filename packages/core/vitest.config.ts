import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * Seconds of the slowest test files in CI (run 51414843248, the slower of Ubuntu and Windows). Only for the balance of the parts of
 * `vitest run --shard=i/n`: a file that is not here counts as DEFAULT_SECONDS and still runs in exactly one part.
 */
const SECONDS: Readonly<Record<string, number>> = {
  'twoboard-i2c-chip': 833,
  'twoboard-link-chip': 300,
  'flash-chip': 248,
  'twoboard-standby-chip': 238,
  'pwr-chip': 211,
  'rcc-chip': 142,
  'v00x-examples': 130,
  'retention-forward': 116,
  'twoboard-spi-chip': 97,
  'dma-adc-firmware': 87,
  'session': 85,
  'core-chip': 83,
  'pwr-multi': 79,
  'tim-multi': 72,
  'usart-chip': 61,
  'examples-smoke': 49,
  'm14-examples': 48,
  'tim-firmware': 44,
  'board-gpio': 42,
  'sleep-chip': 37,
  'flash-multi': 35,
  'v00x-usart2': 33,
  'causal-vs-lockstep': 30,
  'watchdog': 27,
};
const DEFAULT_SECONDS = 5;

const seconds = (spec: TestSpecification): number => SECONDS[path.basename(spec.moduleId, '.test.ts')] ?? DEFAULT_SECONDS;
/** Longest first; files of the same length by name, so that every part computes the same order. */
const longestFirst = (files: TestSpecification[]): TestSpecification[] =>
  [...files].sort((a, b) => seconds(b) - seconds(a) || (path.basename(a.moduleId) < path.basename(b.moduleId) ? -1 : 1));

/** Parts of about the same length (Vitest itself makes parts of the same number of files). Without `--shard` it is the order of Vitest. */
class BalancedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const parts = Array.from({ length: count }, () => ({ total: 0, files: [] as TestSpecification[] }));
    for (const file of longestFirst(files)) {
      const shortest = parts.reduce((a, b) => (b.total < a.total ? b : a));
      shortest.files.push(file);
      shortest.total += seconds(file);
    }
    return parts[index - 1]!.files;
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return this.ctx.config.shard ? longestFirst(files) : super.sort(files);
  }
}

export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node', sequence: { sequencer: BalancedSequencer } },
});
