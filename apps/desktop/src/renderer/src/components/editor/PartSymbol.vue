<script setup lang="ts">
// The picture of a chip or a component in the board editor: the body turned with the part, every text upright. One step of the grid is `STEP` pixels.
import { computed } from 'vue';
import type { LayoutRotation } from '@ch32v003/core';
import { OUTWARD, isBoxed } from '../../../../editor/geometry';
import type { PinShape, Shape } from '../../../../editor/geometry';
import { STEP } from '../../lib/editorView';
import { freeRoom } from '../../lib/segments';
import SegmentDigits from '../SegmentDigits.vue';

const props = withDefaults(
  defineProps<{
    /** The shape as it stands on the board (already turned). */
    shape: Shape;
    rotate?: LayoutRotation;
    /** Name above the part, and lines in or under it (the value, the program). */
    name?: string;
    lines?: readonly string[];
    color?: string;
    /** Where a terminal that is not wired is ("GND"). */
    marks?: Readonly<Record<string, string>>;
    /** On the board that runs: how much the LED is lit (0 to 1), and the button is pressed. */
    lit?: number;
    pressed?: boolean;
    /** How much the segments of a display are lit (`SevenSegment.observe`), and a buzzer sounds. */
    segments?: string;
    sounding?: boolean;
    /** How far a knob is turned (degrees). */
    angle?: number;
  }>(),
  { rotate: 0, name: '', lines: () => [], color: undefined, marks: () => ({}), lit: undefined, pressed: false, segments: undefined, sounding: false, angle: 0 },
);

const w = computed(() => props.shape.w * STEP);
const h = computed(() => props.shape.h * STEP);
/** Size before the turn. */
const own = computed(() => (props.rotate % 180 === 0 ? { w: w.value, h: h.value } : { w: h.value, h: w.value }));
const body = computed(() => {
  const { w: a, h: b } = own.value;
  return { 0: '', 90: `matrix(0 1 -1 0 ${b} 0)`, 180: `matrix(-1 0 0 -1 ${a} ${b})`, 270: `matrix(0 -1 1 0 0 ${a})` }[props.rotate];
});
const boxed = computed(() => isBoxed(props.shape));
const upright = computed(() => props.shape.h > props.shape.w);

const knob = computed(() => {
  const a = freeRoom(props.shape, STEP);
  return { x: a.x + a.width / 2, y: a.y + a.height / 2, r: Math.min(a.width, a.height) / 2 - 2 };
});

/** The mark at pin 1: inside the body, on the side away from pin 2. */
const first = computed(() => {
  const [p, q] = [props.shape.pins[0]!, props.shape.pins[1] ?? props.shape.pins[0]!];
  const o = OUTWARD[p.side];
  return { x: p.x - o.x * 0.9 - Math.sign(q.x - p.x) * 1.1, y: p.y - o.y * 0.9 - Math.sign(q.y - p.y) * 1.1 };
});
/** Numbers of the pins stand between the body and the name. */
const numbered = computed(() => props.shape.kind === 'chip' && props.shape.pins.some((p) => p.side === 'top'));

/** Text of a pin inside the body; above and below it runs along the pin. */
function label(p: PinShape): { x: number; y: number; anchor: 'start' | 'end'; turn: string } {
  const o = OUTWARD[p.side];
  const x = (p.x - o.x * 0.7) * STEP;
  const y = (p.y - o.y * 0.7) * STEP;
  return { x, y, anchor: p.side === 'left' || p.side === 'bottom' ? 'start' : 'end', turn: p.side === 'top' || p.side === 'bottom' ? `rotate(-90 ${x} ${y})` : '' };
}
const outside = (p: PinShape, far: number): { x: number; y: number; anchor: 'start' | 'end' | 'middle' } => {
  const o = OUTWARD[p.side];
  return { x: (p.x + o.x * far + (o.y !== 0 ? 0.5 : 0)) * STEP, y: (p.y + o.y * far - (o.x !== 0 ? 0.45 : 0)) * STEP, anchor: p.side === 'left' ? 'end' : 'start' };
};
</script>

<template>
  <g class="symbol">
    <rect v-if="boxed" class="body" :class="shape.kind" :width="w" :height="h" rx="4" />
    <circle v-if="shape.kind === 'chip'" class="first" :cx="first.x * STEP" :cy="first.y * STEP" r="2.5" />
    <g v-else :transform="body" class="lines">
      <template v-if="shape.kind === 'gnd'"><path d="M8 0V8M1 8H15M4 11.5H12M6.5 15H9.5" /></template>
      <template v-else-if="shape.kind === 'vdd'"><path d="M8 16V4M3 8L8 2L13 8" /></template>
      <template v-else-if="shape.kind === 'resistor'"><path d="M0 8H9M39 8H48" /><rect x="9" y="3.5" width="30" height="9" /></template>
      <template v-else-if="shape.kind === 'button'"><path d="M0 8H14M34 8H48" /><path d="M12 1.5H36M24 1.5V-4M19 -4H29" :transform="pressed ? 'translate(0 4.5)' : undefined" /><circle cx="16" cy="8" r="2" /><circle cx="32" cy="8" r="2" /></template>
      <template v-else-if="shape.kind === 'led'"><path d="M0 8H10M22 8H32M22 1V15M17 0L21 -5M18.5 -5H21V-2.5M23 0L27 -5M24.5 -5H27V-2.5" /><path class="fill" :style="{ fill: color, fillOpacity: lit === undefined ? 1 : 0.12 + 0.88 * lit }" d="M10 1V15L22 8Z" /></template>
      <template v-else-if="shape.kind === 'buzzer'"><path d="M0 16H10M38 16H48" /><circle cx="24" cy="16" r="14" /><circle cx="24" cy="16" r="3" /><path d="M13 16H18M15.5 13.5V18.5" /></template>
      <template v-else-if="shape.kind === 'pull'">
        <template v-if="shape.pins[0]!.y > 0"><path d="M8 48V38M8 14V4M3 9L8 3L13 9" /><rect x="3.5" y="14" width="9" height="24" /></template>
        <template v-else><path d="M8 0V8M8 32V40M1 40H15M4 43.5H12M6.5 47H9.5" /><rect x="3.5" y="8" width="9" height="24" /></template>
      </template>
    </g>
    <path v-if="sounding" class="waves" :transform="`translate(${w / 2} ${h / 2})`" d="M10.3 -14.7A18 18 0 0 1 16.3 -7.6M12.6 -18A22 22 0 0 1 19.9 -9.3" />
    <g v-if="shape.kind === 'knob'" class="knob" :class="{ down: pressed }" :transform="`translate(${knob.x} ${knob.y})`">
      <circle :r="knob.r" />
      <circle class="cap" :r="knob.r * 0.72" />
      <path :d="`M0 ${-knob.r * 0.25}V${-knob.r * 0.95}`" :transform="`rotate(${angle})`" />
    </g>
    <SegmentDigits v-if="shape.digits !== undefined" :digits="shape.digits" :lit="segments" :color="color" v-bind="freeRoom(shape, STEP)" />
    <template v-if="boxed">
      <text v-for="p in shape.pins" :key="p.number ?? p.names[0]" class="pin-label" :x="label(p).x" :y="label(p).y" :text-anchor="label(p).anchor" :transform="label(p).turn" dominant-baseline="central">{{ p.label }}</text>
      <template v-if="shape.kind === 'chip'">
        <text v-for="p in shape.pins" :key="p.number" class="number" :x="outside(p, 0.7).x" :y="outside(p, 0.7).y" :text-anchor="outside(p, 0.7).anchor">{{ p.number }}</text>
      </template>
    </template>
    <text v-for="(m, terminal) in marks" :key="terminal" class="mark" v-bind="{ x: outside(shape.pins.find((p) => p.names[0] === terminal)!, 0.6).x, y: outside(shape.pins.find((p) => p.names[0] === terminal)!, 0.6).y + 7, 'text-anchor': outside(shape.pins.find((p) => p.names[0] === terminal)!, 0.6).anchor }">{{ m }}</text>
    <!-- the name above; beside a part that stands upright -->
    <text v-if="name" class="name" :x="upright && !boxed ? w + 5 : w / 2" :y="upright && !boxed ? h / 2 - 2 : numbered ? -16 : shape.kind === 'led' || shape.kind === 'button' ? -8 : -5" :text-anchor="upright && !boxed ? 'start' : 'middle'">{{ name }}</text>
    <text v-for="(line, k) in lines" :key="k" class="value" :x="upright && !boxed ? w + 5 : w / 2" :y="upright && !boxed ? h / 2 + 9 + k * 11 : h + (shape.kind === 'chip' || shape.pins.some((p) => p.side === 'bottom') ? 18 : 10) + k * 11" :text-anchor="upright && !boxed ? 'start' : 'middle'">{{ line }}</text>
  </g>
</template>

<style scoped>
text { font-family: var(--mono); font-size: 9px; fill: var(--fg); user-select: none; pointer-events: none; }
.body { fill: var(--card); stroke: var(--fg); stroke-width: 1.4; }
.body.chip { fill: var(--bg); }
.first { fill: none; stroke: var(--fg); }
.lines { fill: none; stroke: var(--fg); stroke-width: 1.5; stroke-linejoin: round; }
.lines rect, .lines circle { fill: var(--card); }
.knob circle { fill: var(--card); stroke: var(--fg); stroke-width: 1.4; }
.knob path { stroke: var(--accent); stroke-width: 3; stroke-linecap: round; }
.knob.down .cap { fill: var(--border); }
.waves { fill: none; stroke: var(--accent); stroke-width: 1.5; }
.name { font-weight: 600; font-size: 10px; }
.value, .number, .mark { fill: var(--muted); font-size: 8px; }
</style>
