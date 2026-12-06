<script setup lang="ts">
// A value the emulator produced when the site was built (`scripts/outputs.ts` → `generated/outputs.json`): `<EmuOutput name="blinkPeriodMs" />`, or
// `<EmuOutput name="blinkConsole" block />` for several lines of output.
import outputs from './generated/outputs.json';

const props = defineProps<{ name: string; block?: boolean }>();
const value = (outputs as Record<string, string | number>)[props.name];
if (value === undefined) throw new Error(`no generated output named "${props.name}"`);
</script>

<template>
  <pre v-if="block" class="out-block"><code>{{ value }}</code></pre>
  <span v-else class="out-value">{{ value }}</span>
</template>

<style scoped>
.out-value { font-weight: 600; }
.out-block { margin: 12px 0; padding: 12px 16px; background: var(--vp-code-block-bg); border-radius: 8px; overflow-x: auto; }
</style>
