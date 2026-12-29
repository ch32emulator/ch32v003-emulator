<script setup lang="ts">
// The board: its chips (a click shows the panels of one), its wiring as text, and beside them its drawing, where the parts are operated (M36).
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed } from 'vue';
import { componentDesc } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { netText, partText } from '../lib/strings';
import LiveBoard from './LiveBoard.vue';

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

const open = usePanelOpen('board');
</script>

<template>
  <section class="board card" data-tour="board">
    <PanelToggle id="board" label="the board" />
    <strong>Board</strong>
    <div v-show="open" class="board-body" :class="{ many: list.length > 6 }">
    <div class="side">
    <div class="row" :class="{ dense: list.length > 6 }" data-testid="chips">
      <button v-for="v in list" :key="v.chipId" type="button" class="chip" :class="{ sel: chips.current?.chipId === v.chipId, dense: list.length > 6 }" :data-chip="v.chipId" data-tour="chip-tab" :data-tour-id="v.chipId" @click="chips.selected = v.chipId">
        <span class="name">{{ v.chipId }}</span>
        <span class="mono small">{{ v.info?.firmware ?? 'no firmware' }}</span>
        <span v-if="v.info" class="mono small muted" data-testid="chip-part" data-tour="chip-part" :data-tour-id="v.chipId" :title="partText.package(v.info.part, v.info.package)">{{ v.info.part }}<template v-if="list.length <= 6"> · {{ v.info.package }}</template></span>
        <span class="badge" :class="v.state?.state">{{ v.state?.state ?? '–' }}</span>
        <span v-if="emu.detached.includes(v.chipId)" class="small muted">⧉ own window</span>
        <span v-if="list.length <= 6 || v.state?.heldBy" class="mono small muted">t {{ v.state ? (v.state.timeNs / 1e6).toFixed(3) + ' ms' : '–' }}</span>
      </button>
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
    <LiveBoard class="drawing" />
    </div>
  </section>
</template>

<style scoped>
.board { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; container-type: inline-size; }
.board-body { display: flex; align-items: flex-start; gap: 12px; }
.side { flex: 0 1 auto; min-width: 180px; max-width: 42%; display: flex; flex-direction: column; gap: 6px; }
.drawing { flex: 1 1 0; }
/* many chips: they go over the whole width, else their column would be longer than the window */
.many { flex-wrap: wrap; }
.many .side { display: contents; }
.many .side .row { flex: 0 0 100%; }
.many .drawing { flex-basis: 420px; }
/* a narrow place (a small window, a page of the documentation): the drawing under the chips */
@container (max-width: 760px) {
  .board-body { flex-direction: column; align-items: stretch; }
  .side { max-width: none; }
  .drawing, .many .drawing { flex: none; }
}
.chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; background: var(--card); color: var(--fg); border: 2px solid var(--border); border-radius: 6px; padding: 6px 12px; min-width: 120px; }
.chip.sel { border-color: var(--accent); }
.name { font-weight: 600; }
.dense { gap: 3px; }
.chip.dense { min-width: 78px; padding: 3px 6px; font-size: 11px; }
.wire { line-height: 1.4; }
.small { font-size: 11px; }
</style>
