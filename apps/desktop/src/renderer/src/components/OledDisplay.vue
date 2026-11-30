<script setup lang="ts">
// Picture of an SSD1306 component (M13): the props of the component carry the rows of pixels as hex (8 pixels per byte, MSB = left pixel),
// the size and the display state (packages/core/src/components/ssd1306.ts `viewProps`).
import { onMounted, ref, watch } from 'vue';

const props = defineProps<{ pixels: string; width: number; height: number; on: boolean; contrast: number }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const SCALE = 2;

function draw(): void {
  const c = canvas.value;
  if (!c) return;
  const g = c.getContext('2d');
  if (!g) return;
  const w = props.width;
  const h = props.height;
  const img = g.createImageData(w * SCALE, h * SCALE);
  const lit = [140 + Math.round((115 * props.contrast) / 255), 210, 255];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = 2 * (y * (w >> 3) + (x >> 3)); // two hex digits per byte of 8 pixels
      const byte = parseInt(props.pixels.slice(at, at + 2), 16) || 0;
      const on = props.on && ((byte >> (7 - (x & 7))) & 1) === 1;
      for (let dy = 0; dy < SCALE; dy++) {
        for (let dx = 0; dx < SCALE; dx++) {
          const o = ((y * SCALE + dy) * w * SCALE + x * SCALE + dx) * 4;
          img.data[o] = on ? lit[0]! : 8;
          img.data[o + 1] = on ? lit[1]! : 10;
          img.data[o + 2] = on ? lit[2]! : 14;
          img.data[o + 3] = 255;
        }
      }
    }
  }
  g.putImageData(img, 0, 0);
}

onMounted(draw);
watch(() => [props.pixels, props.on, props.contrast, props.height], draw);
</script>

<template>
  <canvas ref="canvas" class="oled" :width="width * SCALE" :height="height * SCALE" data-testid="oled" :data-on="on ? '1' : '0'" />
</template>

<style scoped>
.oled { border: 1px solid var(--border); border-radius: 3px; image-rendering: pixelated; background: #080a0e; }
</style>
