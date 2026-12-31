<script setup lang="ts">
// The digits of a seven-segment display inside its symbol (M39): dark in the editor and in the pictures, lit on the board that runs.
import { computed } from 'vue';
import { CELL, POINT, SEGMENT_PATHS, segmentLooks } from '../lib/segments';

const props = withDefaults(defineProps<{ digits: number; lit?: string; color?: string; x: number; y: number; width: number; height: number }>(), { lit: '', color: 'red' });
const scale = computed(() => Math.min(props.width / (props.digits * CELL.w), props.height / CELL.h));
const face = computed(() => ({ w: props.digits * CELL.w * scale.value, h: CELL.h * scale.value }));
const looks = computed(() => segmentLooks(props.lit, props.digits));
</script>

<template>
  <g class="digits" :transform="`translate(${x + (width - face.w) / 2} ${y + (height - face.h) / 2})`" data-testid="digits">
    <rect class="face" :width="face.w" :height="face.h" rx="3" />
    <g v-for="(d, k) in looks" :key="k" :transform="`scale(${scale}) translate(${k * CELL.w} 0)`">
      <template v-for="(path, s) in SEGMENT_PATHS" :key="s">
        <path class="off" :d="path" />
        <path v-if="d[s]! > 0" :d="path" :style="{ fill: color, opacity: d[s] }" />
      </template>
      <circle class="off" :cx="POINT.x" :cy="POINT.y" :r="POINT.r" />
      <circle v-if="d[7]! > 0" :cx="POINT.x" :cy="POINT.y" :r="POINT.r" :style="{ fill: color, opacity: d[7] }" />
    </g>
  </g>
</template>

<style scoped>
.digits { pointer-events: none; }
.face { fill: #14161b; }
.off { fill: #2c3038; }
</style>
