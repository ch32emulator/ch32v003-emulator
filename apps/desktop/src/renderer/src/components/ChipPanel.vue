<script setup lang="ts">
import { computed, ref } from 'vue';
import { partNames } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { useSettingsStore } from '../stores/settings';
import { isMeasuredPart, offeredParts } from '../../../shared/measured';
import { chipControl } from '../lib/chipControl';
import { inApplication } from '../lib/host';
import { barText, chipBarText, measuredText, partText, timingText } from '../lib/strings';
import ConsolePanel from './ConsolePanel.vue';
import DisasmPanel from './DisasmPanel.vue';
import MemoryPanel from './MemoryPanel.vue';
import PeripheralPanel from './PeripheralPanel.vue';
import PinsPanel from './PinsPanel.vue';
import SerialPanel from './SerialPanel.vue';
import SourcePanel from './SourcePanel.vue';
import RegistersPanel from './RegistersPanel.vue';

const props = defineProps<{ chipId: string; inWindow?: boolean }>();
const emu = useEmuStore();
const chips = useChipsStore();
const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const st = computed(() => view.value?.state ?? null);
/** A halted chip, or a sleeping one while the board stands, can be stepped; Halt is for a board that runs (lib/chipControl.ts). */
const control = computed(() => chipControl(st.value?.state, emu.board?.running === true));
/** The board stands at the beginning of the recording: there is no earlier step. */
const atStart = computed(() => {
  const t = emu.board?.timeline;
  return t === undefined || t.nowNs <= t.startNs;
});
/** GDB servers and windows of their own exist only in the application. */
const app = inApplication();
const settings = useSettingsStore();
/**
 * The parts a chip can be given (the board is built again with the same firmware, M23): the measured CH32V003 in every package, every family with
 * the setting "Show unmeasured chips" (ZADANI.md §1.1, P30 a); the part the chip has is always there.
 */
const allParts = partNames();
const parts = computed(() => offeredParts(allParts, settings.showUnmeasured, view.value?.info?.part ?? null).map((p) => ({ name: p, label: isMeasuredPart(p) ? p : measuredText.option(p) })));
/** The part of the chip was not measured on a chip: a warning beside it, whatever the setting. */
const unmeasured = computed(() => {
  const part = view.value?.info?.part;
  return part !== undefined && !isMeasuredPart(part);
});
const onPart = (part: string): void => emu.setPart(props.chipId, part);
/** Open ELF…: the button is in the bar of the chip that gets the firmware. */
const elfInput = ref<HTMLInputElement | null>(null);
async function onElf(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  // where the file is (the application only): `Save board…` then refers to it
  const path = app ? window.emuHost!.pathForFile(file) : '';
  emu.loadElf(props.chipId, await file.arrayBuffer(), file.name, path);
  input.value = '';
}
/** Which timing table the chip counts with and where it comes from (§5.11.6). */
const table = computed(() => {
  const t = view.value?.info?.timing;
  if (!t) return { label: timingText.none, title: timingText.noneTitle, warn: false };
  const label = !t.valid ? timingText.invalid : t.custom ? timingText.own : timingText.builtIn;
  return { label, title: timingText.title(t.origin, t.date, t.part, t.tableHash.slice(0, 12)), warn: !t.valid };
});
/** The program was built again; "Not now" hides the offer until the next build. */
const notNow = ref<number | null>(null);
const newer = computed(() => (st.value?.newerFirmware !== undefined && st.value.newerFirmware !== notNow.value ? st.value.newerFirmware : null));
const mhz = computed(() => (st.value ? (st.value.hclkHz / 1e6).toFixed(3) + ' MHz' : '–'));
</script>

<template>
  <section class="chip" data-tour="chip-panel">
    <div class="card top">
      <!-- the buttons stay where they are: every one is always shown, only enabled or disabled (a button that moves under the pointer is clicked by mistake) -->
      <div class="row buttons" data-testid="chip-buttons">
        <button type="button" class="secondary" :disabled="!emu.board?.timeline?.enabled || atStart" data-tour="step-back" data-testid="step-back" title="Step back (F8): the board goes into the cut right before the last instruction of this chip, the other chips stand in the same cut" @click="emu.stepBack(chipId)">◀︎ Step back</button>
        <button type="button" :disabled="!control.canStep" data-tour="step" data-testid="step" title="Step: execute one instruction (F11)" @click="emu.step(chipId)">Step</button>
        <button type="button" :disabled="!control.canStep" data-tour="step-over" data-testid="step-over" title="Step over (F10): a call runs until it returns, any other instruction is one step" @click="emu.stepOver(chipId)">Step over</button>
        <button type="button" :disabled="!control.canStep" data-tour="step-out" data-testid="step-out" title="Step out (Shift+F11): run until the function returns to its caller" @click="emu.stepOut(chipId)">Step out</button>
        <button type="button" :disabled="!control.canHalt" data-tour="halt" data-testid="halt" title="Halt (F6)" @click="emu.pause()">Halt</button>
        <button type="button" :disabled="!control.canStep || emu.heldByDebugger.length > 0" data-tour="continue" data-testid="continue" :title="emu.heldByDebugger.length > 0 ? barText.heldByDebugger(emu.heldByDebugger) : 'Continue (F5)'" @click="emu.run()">Continue</button>
        <button type="button" class="secondary" data-tour="reset-chip" title="Reset the chip (SYSRESET)" @click="emu.resetChip(chipId, false)">Reset chip</button>
        <button type="button" class="secondary" title="Reset and stop before the first instruction" @click="emu.resetChip(chipId, true)">Reset &amp; halt</button>
        <button v-if="app" type="button" class="secondary" data-testid="detach" :disabled="inWindow || emu.detached.includes(chipId)" title="Open the panel of this chip in a window of its own" @click="emu.detachChip(chipId)">⧉ detach</button>
      </div>
      <!-- above the line of the program, where the smallest window shows it, too; the buttons above it stay -->
      <div v-if="newer !== null" class="row newer" data-testid="newer-firmware">
        <span class="grow-text">{{ chipBarText.newer(view?.info?.firmware ?? '') }}</span>
        <button type="button" data-testid="reload-firmware" :disabled="!emu.connected" @click="emu.reloadFirmware(chipId)">{{ chipBarText.reload }}</button>
        <button type="button" class="secondary" data-testid="reload-later" @click="notNow = newer">{{ chipBarText.notNow }}</button>
      </div>
      <div class="row info">
        <strong>{{ chipId }}</strong>
        <select v-if="view?.info" class="part-select" data-testid="part-select" data-tour="part-select" :value="view.info.part" :disabled="!emu.connected" :title="partText.selectTitle" @change="onPart(($event.target as HTMLSelectElement).value)">
          <option v-for="p in parts" :key="p.name" :value="p.name">{{ p.label }}</option>
        </select>
        <span v-if="unmeasured" class="badge warn" data-tour="unmeasured-chip" data-testid="unmeasured-chip" :title="measuredText.warning">{{ measuredText.badge }}</span>
        <span class="badge" :class="st?.state" data-tour="chip-state" data-testid="chip-state">
          {{ st ? st.state + (st.haltReason ? ` (${st.haltReason})` : '') : '–' }}
        </span>
        <span v-if="st?.heldBy" class="badge">held by {{ st.heldBy === 'gdb' ? 'GDB session' : 'UI' }}</span>
        <span class="muted" data-testid="firmware-name">{{ view?.info?.firmware ?? 'no firmware' }}</span>
        <button type="button" class="secondary" :disabled="!emu.connected" data-testid="open-elf" :title="chipBarText.openElfTitle(chipId)" @click="elfInput?.click()">{{ chipBarText.openElf }}</button>
        <input ref="elfInput" type="file" accept=".elf,application/x-elf" hidden data-testid="elf-input" @change="onElf" />
        <span v-if="view?.info" class="badge" :class="{ halted: table.warn }" :title="table.title" data-tour="timing-table" data-testid="timing-table">{{ table.label }}</span>
        <span v-if="view?.info?.flashModified" class="badge halted" title="The flash no longer holds the loaded ELF (a load from GDB, a debugger write): symbols and line information may not match the code">flash differs from ELF</span>
        <span v-if="app" class="badge" :title="view?.info?.gdbPort ? 'GDB server of this chip (target extended-remote)' : 'The GDB server is not listening (port taken?)'" data-testid="gdb-port">
          GDB {{ view?.info?.gdbPort ? '127.0.0.1:' + view.info.gdbPort : 'off' }}
        </span>
        <span class="grow" />
        <span class="mono muted" data-testid="chip-time" title="Board time of the next instruction of this chip: at a stop of the board all chips stand in the same cut">t {{ st ? (st.timeNs / 1e6).toFixed(4) + ' ms' : '–' }}</span>
        <span class="mono muted">HCLK {{ mhz }} · {{ st?.cycles ?? 0 }} cycles</span>
      </div>
    </div>
    <div class="cols">
      <div class="col">
        <ConsolePanel :chip-id="chipId" />
        <SerialPanel v-for="m in chips.monitorsOf(chipId)" :key="m.id" :monitor="m" />
        <SourcePanel :chip-id="chipId" />
        <DisasmPanel :chip-id="chipId" />
      </div>
      <div class="col side">
        <RegistersPanel :chip-id="chipId" />
        <PinsPanel :chip-id="chipId" />
        <PeripheralPanel :chip-id="chipId" />
        <MemoryPanel :chip-id="chipId" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.chip { display: flex; flex-direction: column; gap: 8px; container-type: inline-size; }
.top { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
.buttons { gap: 6px; }
.grow { flex: 1; }
/* it must be noticed: the program on the chip is not the one that was built last */
.newer { padding: 5px 8px; border: 1px solid var(--bad); border-radius: 6px; background: color-mix(in srgb, var(--bad) 14%, var(--card)); }
.cols { display: grid; grid-template-columns: minmax(360px, 1.3fr) minmax(300px, 1fr); gap: 8px; align-items: start; }
.col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
/* a narrow place (a page of the documentation, a small window): one column */
@container (max-width: 720px) {
  .cols { grid-template-columns: minmax(0, 1fr); }
}
</style>
