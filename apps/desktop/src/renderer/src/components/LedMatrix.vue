<script setup lang="ts">
// The LEDs of a strip or a matrix (WS2812, M38): inside the part in the drawing of the board (a group of an SVG), and larger in its small panel, where the
// number and the colour of the LED under the pointer are written.
import { computed, ref } from 'vue';
import { ledHex, ledLook, placeLeds } from '../lib/ledMatrix';
import { liveText as T } from '../lib/strings';

const props = defineProps<{ pixels: string; count: number; columns: number; serpentine: boolean; width: number; height: number; large?: boolean }>();
// (the places do not change while the colours do)
const placed = computed(() => placeLeds({ count: props.count, columns: props.columns, serpentine: props.serpentine }, props.width, props.height));
const looks = computed(() => placed.value.cells.map((c) => ledLook(ledHex(props.pixels, c.index))));
const at = ref(0);
</script>

<template>
  <g v-if="!large" class="leds" data-testid="live-leds">
    <template v-for="(c, k) in placed.cells" :key="k">
      <circle class="off" :cx="c.x" :cy="c.y" :r="placed.size * 0.42" />
      <circle v-if="looks[k]!.opacity > 0" :cx="c.x" :cy="c.y" :r="placed.size * 0.42" :fill="looks[k]!.fill" :opacity="looks[k]!.opacity" />
    </template>
  </g>
  <div v-else class="large">
    <svg :width="width" :height="height" role="img" :aria-label="T.ledsPicture(count)" data-testid="leds">
      <g v-for="(c, k) in placed.cells" :key="k" @pointerenter="at = k">
        <rect class="cell" :class="{ at: at === k }" :x="c.x - placed.size / 2" :y="c.y - placed.size / 2" :width="placed.size" :height="placed.size" />
        <circle class="off" :cx="c.x" :cy="c.y" :r="placed.size * 0.4" />
        <circle v-if="looks[k]!.opacity > 0" :cx="c.x" :cy="c.y" :r="placed.size * 0.4" :fill="looks[k]!.fill" :opacity="looks[k]!.opacity" />
      </g>
    </svg>
    <label class="mono line">{{ T.led }} <input v-model.number="at" type="number" min="0" :max="count - 1" :aria-label="T.led" data-testid="led-number" /> <span data-testid="led-colour">#{{ ledHex(pixels, Math.max(0, Math.min(count - 1, Number(at) || 0))) }}</span></label>
  </div>
</template>

<style scoped>
.off { fill: #14161b; stroke: #5b6270; stroke-width: 0.5; }
.leds { pointer-events: none; }
.large svg { display: block; background: #080a0e; border-radius: 4px; }
.cell { fill: transparent; stroke: none; }
.cell.at { stroke: var(--accent); stroke-width: 1; }
.line { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 12px; }
.line input { width: 56px; }
</style>
