<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { partText } from '../lib/strings';
import type { PinInfo } from '@ch32v003/core';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();

const pins = computed(() => chips.pins.find((c) => c.chipId === props.chipId)?.pins ?? []);
const MODE_TEXT: Record<string, string> = {
  input: 'input', 'input-pull': 'input, pull', analog: 'analog', output: 'output', 'output-od': 'output, open-drain', af: 'alternate', 'af-od': 'alternate, open-drain', unavailable: '–',
};
const isInput = (mode: string): boolean => mode === 'input' || mode === 'input-pull' || mode === 'analog';
const levelText = (p: { level: number; floating: boolean; short: boolean }): string => (p.short ? 'short' : p.floating ? `${p.level} (floating)` : String(p.level));
/** An output has nothing to force; one that was forced while it was an input keeps the field, so that it can be let go. */
const canForce = (p: PinInfo): boolean => p.lead !== null && (isInput(p.mode) || p.forced !== 'z');
const forceTitle = (p: PinInfo): string => (p.lead === null ? partText.notOutTitle : isInput(p.mode) ? partText.forceTitle(p.name) : p.forced === 'z' ? partText.forceOutput(p.name) : partText.forcedOutput(p.name));
const open = usePanelOpen('pins', props.chipId);
</script>

<template>
  <section class="pins card" data-tour="pins">
    <PanelToggle id="pins" :chip-id="chipId" label="the pins" />
    <div class="head"><strong>Pins</strong> <ChipBadge :chip-id="chipId" /> <span class="muted">{{ partText.forceHint }}</span></div>
    <table v-show="open" class="mono" data-testid="pins">
      <thead>
        <tr><th>pin</th><th :title="partText.pinHeadTitle">{{ partText.pinHead }}</th><th>mode</th><th>level</th><th>net</th><th>force</th></tr>
      </thead>
      <tbody>
        <tr v-for="p in pins" :key="p.name" :data-pin="p.name">
          <td :class="{ muted: p.lead === null }">{{ p.name }}</td>
          <td class="lead" :data-lead="p.name" data-tour="pin-number" :data-tour-id="p.name">
            <span v-if="p.lead === null" class="muted" :title="partText.notOutTitle">{{ partText.notOut }}</span>
            <span v-else-if="p.shared.length > 0" class="shared" :title="partText.sharedTitle(p.lead, p.shared)">{{ p.lead }} = {{ [p.name, ...p.shared].join(' + ') }}</span>
            <template v-else>{{ p.lead }}</template>
          </td>
          <td class="muted">{{ MODE_TEXT[p.mode] }}</td>
          <td>
            <span class="dot" :class="{ hi: p.level === 1, fl: p.floating, sh: p.short }" :data-level="p.level" />
            {{ levelText(p) }}
          </td>
          <td class="muted">{{ /^chip\d+\./.test(p.net) ? '' : p.net }}</td>
          <td :title="forceTitle(p)">
            <select :disabled="!canForce(p)" :value="p.forced" :data-force="p.name" @change="emu.setPin(chipId, p.name, ($event.target as HTMLSelectElement).value as 'z' | '0' | '1')">
              <option value="z">–</option>
              <option value="0">0</option>
              <option value="1">1</option>
            </select>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; color: var(--muted); font-weight: normal; padding: 2px 8px; }
td { padding: 1px 8px; }
.lead { white-space: nowrap; }
.shared { color: var(--warn); }
.dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 1px solid var(--muted); margin-right: 4px; vertical-align: middle; }
.dot.hi { background: var(--ok); border-color: var(--ok); }
.dot.fl { border-style: dotted; }
.dot.sh { background: var(--bad); border-color: var(--bad); }
select { padding: 0 2px; font-size: 12px; }
select:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
