<script setup lang="ts">
// The table of the page "Arduino IDE": the sketches of the application (`arduinoExamples.ts`), each with its source. Nothing of it is written twice.
import { ARDUINO_EXAMPLES } from '@desktop/lessons/arduinoExamples';

const texts = import.meta.glob('../../../../firmware/arduino/*/*.ino', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sketch = (name: string): string => Object.entries(texts).find(([file]) => file.endsWith(`/${name}.ino`))![1];
</script>

<template>
  <div v-for="a in ARDUINO_EXAMPLES" :key="a.sketch" class="arduino-example" :data-sketch="a.sketch">
    <p><strong>{{ a.name }}</strong> (<code>{{ a.uses }}</code>). {{ a.result }}</p>
    <details>
      <summary>The sketch</summary>
      <pre><code>{{ sketch(a.sketch) }}</code></pre>
    </details>
  </div>
</template>

<style scoped>
pre { overflow: auto; padding: 12px 16px; border-radius: 8px; background: var(--vp-code-block-bg); font-size: 13px; line-height: 1.5; }
summary { cursor: pointer; color: var(--vp-c-text-2); }
</style>
