<script setup lang="ts">
import { computed } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const emu = useEmuStore();
const chips = useChipsStore();
const list = computed(() => chips.views);
const comps = computed(() => chips.components);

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
</script>

<template>
  <section class="board card">
    <strong>Board</strong>
    <div class="row">
      <button v-for="v in list" :key="v.chipId" type="button" class="chip" :class="{ sel: chips.current?.chipId === v.chipId }" @click="chips.selected = v.chipId">
        <span class="name">{{ v.chipId }}</span>
        <span class="mono small">CH32V003</span>
        <span class="badge" :class="v.state?.state">{{ v.state?.state ?? '–' }}</span>
      </button>
      <div v-for="c in comps" :key="c.id" class="part" :data-component="c.id">
        <template v-if="c.type === 'led'">
          <span class="led" :style="{ background: ledColor(c), opacity: 0.15 + 0.85 * c.duty }" :data-duty="c.duty.toFixed(2)" data-testid="led" />
        </template>
        <template v-else-if="c.type === 'button'">
          <button
            type="button"
            class="push"
            :class="{ on: pressed(c) }"
            data-testid="button"
            @mousedown="emu.setButton(c.id, true)"
            @mouseup="emu.setButton(c.id, false)"
            @mouseleave="pressed(c) && emu.setButton(c.id, false)"
          >
            {{ pressed(c) ? 'pressed' : 'press' }}
          </button>
          <label class="small"><input type="checkbox" :checked="pressed(c)" @change="emu.setButton(c.id, ($event.target as HTMLInputElement).checked)" /> hold</label>
        </template>
        <span v-else class="mono small">{{ c.props['waveform'] ?? c.type }}</span>
        <span class="small muted">{{ c.id }}<template v-if="c.net"> → {{ c.net }}</template></span>
      </div>
    </div>
    <div v-if="wiring.length" class="mono small muted">
      <div v-for="w in wiring" :key="w.net">{{ w.net }}: {{ w.pins.join(', ') }} ⟷ {{ w.comps.join(', ') }} (level {{ w.level }})</div>
    </div>
  </section>
</template>

<style scoped>
.board { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
.chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; background: var(--card); color: var(--fg); border: 2px solid var(--border); border-radius: 6px; padding: 6px 12px; min-width: 120px; }
.chip.sel { border-color: var(--accent); }
.name { font-weight: 600; }
.small { font-size: 11px; }
.part { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 10px; border: 1px dashed var(--border); border-radius: 6px; }
.led { width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--muted); box-shadow: 0 0 6px currentColor; }
.push { min-width: 70px; }
.push.on { background: var(--bad); color: #fff; }
</style>
