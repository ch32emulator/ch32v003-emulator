<script setup lang="ts">
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed } from 'vue';
import { componentDesc } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { netText, ohmsText, partText } from '../lib/strings';
import OledDisplay from './OledDisplay.vue';
import DeviceValueInput from './DeviceValueInput.vue';

const emu = useEmuStore();
const chips = useChipsStore();
const list = computed(() => chips.views);
/** Supply symbols are part of the wiring, there is nothing to see or to set on them. */
const comps = computed(() => chips.components.filter((c) => componentDesc(c.type)?.group !== 'power'));

/** Nets that join something: chip pins that share a net with a component (the board's wiring in text form). */
const wiring = computed(() => {
  const byNet = new Map<string, string[]>();
  for (const c of comps.value) if (c.net) (byNet.get(c.net) ?? byNet.set(c.net, []).get(c.net)!).push(c.id);
  const out: Array<{ net: string; pins: string[]; comps: string[]; level: number }> = [];
  for (const chip of chips.pins) {
    for (const p of chip.pins) {
      const members = byNet.get(p.net);
      if (members) {
        const existing = out.find((o) => o.net === p.net);
        if (existing) existing.pins.push(`${chip.chipId}.${p.name}`);
        else out.push({ net: p.net, pins: [`${chip.chipId}.${p.name}`], comps: members, level: p.level });
      }
    }
  }
  return out;
});

const ledColor = (c: { props: Readonly<Record<string, string | number | boolean>> }): string => String(c.props['color'] ?? 'red');
const pressed = (c: { props: Readonly<Record<string, string | number | boolean>> }): boolean => c.props['pressed'] === true;
/** Value sources of a generic I2C / SPI device (props `value:<name>`, M13). */
const deviceValues = (c: { props: Readonly<Record<string, string | number | boolean>> }): Array<{ name: string; value: number }> =>
  Object.entries(c.props)
    .filter(([k]) => k.startsWith('value:'))
    .map(([k, v]) => ({ name: k.slice(6), value: Number(v) }));
const open = usePanelOpen('board');
</script>

<template>
  <section class="board card" data-tour="board">
    <PanelToggle id="board" label="the board" />
    <strong>Board</strong>
    <div v-show="open" class="board-body">
    <div class="row" :class="{ dense: list.length > 6 }" data-testid="chips">
      <button v-for="v in list" :key="v.chipId" type="button" class="chip" :class="{ sel: chips.current?.chipId === v.chipId, dense: list.length > 6 }" :data-chip="v.chipId" data-tour="chip-tab" :data-tour-id="v.chipId" @click="chips.selected = v.chipId">
        <span class="name">{{ v.chipId }}</span>
        <span class="mono small">{{ v.info?.firmware ?? 'no firmware' }}</span>
        <span v-if="v.info" class="mono small muted" data-testid="chip-part" data-tour="chip-part" :data-tour-id="v.chipId" :title="partText.package(v.info.part, v.info.package)">{{ v.info.part }}<template v-if="list.length <= 6"> · {{ v.info.package }}</template></span>
        <span class="badge" :class="v.state?.state">{{ v.state?.state ?? '–' }}</span>
        <span v-if="emu.detached.includes(v.chipId)" class="small muted">⧉ own window</span>
        <span v-if="list.length <= 6 || v.state?.heldBy" class="mono small muted">t {{ v.state ? (v.state.timeNs / 1e6).toFixed(3) + ' ms' : '–' }}</span>
      </button>
      <div v-for="c in comps" :key="c.id" class="part" :data-component="c.id" data-tour="component" :data-tour-id="c.id">
        <template v-if="c.type === 'led'">
          <span class="led" :style="{ background: ledColor(c), opacity: 0.15 + 0.85 * c.duty }" :data-duty="c.duty.toFixed(2)" data-testid="led" />
        </template>
        <template v-else-if="c.type === 'button'">
          <button
            type="button"
            class="push"
            :class="{ on: pressed(c) }"
            data-testid="button"
            data-tour="push-button"
            :data-tour-id="c.id"
            @mousedown="emu.setButton(c.id, true)"
            @mouseup="emu.setButton(c.id, false)"
            @mouseleave="pressed(c) && emu.setButton(c.id, false)"
          >
            {{ pressed(c) ? 'pressed' : 'press' }}
          </button>
          <label class="small"><input type="checkbox" :checked="pressed(c)" @change="emu.setButton(c.id, ($event.target as HTMLInputElement).checked)" /> hold</label>
        </template>
        <template v-else-if="c.type === 'analog'">
          <input
            type="range"
            class="slider"
            :min="Number(c.props['min'])"
            :max="Number(c.props['max'])"
            step="0.01"
            :value="Number(c.props['volts'])"
            data-testid="analog-slider"
            @input="emu.setAnalog(c.id, Number(($event.target as HTMLInputElement).value))"
          />
          <span class="mono small" data-testid="analog-volts">{{ Number(c.props['volts']).toFixed(2) }} V</span>
        </template>
        <template v-else-if="c.type === 'touch-pad'">
          <button
            type="button"
            class="push"
            :class="{ on: c.props['touched'] === true }"
            data-testid="touch-pad"
            @mousedown="emu.setTouch(c.id, true)"
            @mouseup="emu.setTouch(c.id, false)"
            @mouseleave="c.props['touched'] === true && emu.setTouch(c.id, false)"
          >
            {{ c.props['touched'] === true ? 'touched' : 'touch' }}
          </button>
          <label class="small"><input type="checkbox" :checked="c.props['touched'] === true" @change="emu.setTouch(c.id, ($event.target as HTMLInputElement).checked)" /> hold</label>
        </template>
        <template v-else-if="c.type === 'ssd1306-i2c' || c.type === 'ssd1306-spi'">
          <OledDisplay :pixels="String(c.props['pixels'] ?? '')" :width="Number(c.props['width'] ?? 128)" :height="Number(c.props['height'] ?? 64)" :on="c.props['on'] === true" :contrast="Number(c.props['contrast'] ?? 127)" />
        </template>
        <template v-else-if="deviceValues(c).length > 0">
          <span class="mono small">{{ c.type }}<template v-if="c.props['address'] !== undefined"> 0x{{ Number(c.props['address']).toString(16) }}</template></span>
          <DeviceValueInput v-for="v in deviceValues(c)" :key="v.name" :name="v.name" :value="v.value" @apply="(x: number) => emu.setDeviceValue(c.id, v.name, x)" />
        </template>
        <template v-else-if="c.type === 'i2c-master' || c.type === 'spi-master'">
          <span class="mono small">{{ c.type }}: {{ c.props['transactions'] }} ×</span>
          <span class="mono small" data-testid="master-last">{{ c.props['last'] }}</span>
        </template>
        <span v-else-if="c.type === 'resistor'" class="mono small">{{ ohmsText(Number(c.props['ohms'])) }}</span>
        <span v-else class="mono small">{{ c.props['waveform'] ?? c.type }}</span>
        <span class="small muted">{{ c.id }}<template v-if="c.net"> → {{ c.net }}</template></span>
      </div>
    </div>
    <div v-if="chips.wires.length" class="mono small" data-testid="wires">
      <div v-for="w in chips.wires" :key="w.name" class="wire">
        <span class="muted">{{ netText.name(w) }}:</span> {{ w.pins.join(' ⟷ ') }}<template v-if="w.others.length"> ⟷ {{ w.others.join(', ') }}</template>
      </div>
    </div>
    <div v-if="wiring.length" class="mono small muted">
      <div v-for="w in wiring" :key="w.net">{{ w.net }}: {{ w.pins.join(', ') }} ⟷ {{ w.comps.join(', ') }} (level {{ w.level }})</div>
    </div>
    </div>
  </section>
</template>

<style scoped>
.board { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
.board-body { display: flex; flex-direction: column; gap: 6px; }
.chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; background: var(--card); color: var(--fg); border: 2px solid var(--border); border-radius: 6px; padding: 6px 12px; min-width: 120px; }
.chip.sel { border-color: var(--accent); }
.name { font-weight: 600; }
.dense { gap: 3px; }
.chip.dense { min-width: 78px; padding: 3px 6px; font-size: 11px; }
.wire { line-height: 1.4; }
.small { font-size: 11px; }
.part { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 10px; border: 1px dashed var(--border); border-radius: 6px; }
.led { width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--muted); box-shadow: 0 0 6px currentColor; }
.push { min-width: 70px; }
.push.on { background: var(--bad); color: #fff; }
</style>
