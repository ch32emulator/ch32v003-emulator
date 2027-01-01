<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useGuideStore } from '../stores/guide';
import { BOARD_PAGE, inApplication } from '../lib/host';
import { barText as T, busyText, measuredText } from '../lib/strings';
import { useChipsStore } from '../stores/chips';
import { useSettingsStore } from '../stores/settings';
import { parseTheme, THEMES } from '../../../shared/theme';
import { editorText } from '../../../shared/editorText';
import { webBoardText } from '../../../shared/webBoardText';
import PanelToggle from './PanelToggle.vue';

const emu = useEmuStore();
const guide = useGuideStore();
const settings = useSettingsStore();
const chips = useChipsStore();
const boardInput = ref<HTMLInputElement | null>(null);

const sessionInput = ref<HTMLInputElement | null>(null);
/** Position of the slider while it is dragged (the board goes there when the slider is released). */
const dragNs = ref<number | null>(null);
const NO_TIMELINE = { enabled: false, startNs: 0, endNs: 0, nowNs: 0, checkpoints: 0, bytes: 0, inPast: false } as const;
/** The recording; its row is always there (with the controls off when there is none) so that nothing moves when it appears. */
const tl = computed(() => emu.board?.timeline ?? NO_TIMELINE);
const sliderNs = computed(() => dragNs.value ?? tl.value.nowNs);
const atStart = computed(() => tl.value.nowNs <= tl.value.startNs);
const mib = (bytes: number): string => (bytes / 1048576).toFixed(1);

function onSlider(e: Event): void {
  dragNs.value = Number((e.target as HTMLInputElement).value);
}
function onSliderRelease(e: Event): void {
  const ns = Number((e.target as HTMLInputElement).value);
  dragNs.value = null;
  emu.seek(ns);
}
async function onSessionFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  emu.importSession(await file.text());
  input.value = '';
}

/** The application: GDB servers and files of this computer (a plain page, the documentation, hides what needs them). */
const windowHasHost = inApplication();
const running = computed(() => emu.board?.running === true);
const held = computed(() => (emu.heldByDebugger.length > 0 ? T.heldByDebugger(emu.heldByDebugger) : null));
const stateText = computed(() => {
  const b = emu.board;
  if (!b) return '–';
  if (b.running) return 'running';
  if (b.overload) return busyText.state;
  if (b.stopped === 'held' || b.holds.length > 0) return `stopped, waiting for ${emu.waitingFor.join(', ')}`;
  if (b.stopped) return `stopped (${b.stopped})`;
  return 'paused';
});

/** The page of the site with the editor (M37); on the other pages boards are only looked at. */
const page = inject(BOARD_PAGE, null);
const openEditor = (mode: 'edit' | 'new'): void => (page ?? window.emuHost)?.openEditor(mode);

function onBoardFile(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  if (files.length === 0) return;
  if (page) page.openFiles(files);
  else if (window.emuHost) emu.loadBoard(window.emuHost.pathForFile(files[0]!));
  input.value = '';
}
</script>

<template>
  <header class="bar card">
    <PanelToggle id="toolbar" :label="T.helpLabel" :fold="false" />
    <div class="row">
      <strong>CH32V003 emulator</strong>
      <button type="button" class="secondary" data-tour="help-lessons" data-testid="help-lessons" title="Lessons: learn the emulator on ready-made boards" @click="guide.visible = !guide.visible">? Lessons</button>
      <span class="badge" data-tour="profile" data-testid="profile" title="Profile (ZADANI.md §6.8)">profile: {{ emu.board?.profile ?? '–' }}</span>
      <span class="badge" data-tour="seed" data-testid="seed" title="Board seed">seed: {{ emu.board?.seed ?? '–' }}</span>
      <span class="badge" data-tour="scheduler" data-testid="scheduler" title="Scheduler of the board: the result is the same, lockstep is the slow reference (docs/CAUSAL.md)">
        scheduler:
        <select :value="emu.board?.scheduler ?? 'causal'" :disabled="!emu.connected" data-testid="scheduler-select" @change="emu.setScheduler(($event.target as HTMLSelectElement).value === 'lockstep' ? 'lockstep' : 'causal')">
          <option value="causal">causal</option>
          <option value="lockstep">lockstep</option>
        </select>
      </span>
      <label v-if="windowHasHost" class="badge" data-testid="stop-all" title="Mode of the GDB servers: the stop of one chip sends a stop reply to every waiting session (docs/GDB.md, A-014)">
        <input type="checkbox" :checked="emu.board?.stopAll === true" :disabled="!emu.connected" @change="emu.setStopAll(($event.target as HTMLInputElement).checked)" /> stop all GDB sessions
      </label>
      <label v-if="windowHasHost" class="badge" data-testid="theme" :title="T.themeTitle">
        {{ T.theme }}
        <select :value="settings.theme" data-testid="theme-select" @change="settings.setTheme(parseTheme(($event.target as HTMLSelectElement).value))">
          <option v-for="t in THEMES" :key="t" :value="t">{{ T.themes[t] }}</option>
        </select>
      </label>
      <label v-if="windowHasHost" class="badge" data-tour="show-unmeasured" data-testid="show-unmeasured" :title="measuredText.settingTitle">
        <input type="checkbox" :checked="settings.showUnmeasured" data-testid="show-unmeasured-input" @change="settings.setShowUnmeasured(($event.target as HTMLInputElement).checked)" /> {{ measuredText.setting }}
      </label>
      <label class="badge" data-tour="ask-when-busy" data-testid="ask-when-busy" :title="busyText.settingTitle">
        <input type="checkbox" :checked="settings.askWhenBusy" data-testid="ask-when-busy-input" @change="settings.setAskWhenBusy(($event.target as HTMLInputElement).checked)" /> {{ busyText.setting }}
      </label>
      <span class="muted">{{ emu.status }}</span>
    </div>
    <div v-if="chips.unmeasured.length > 0" class="row">
      <span class="badge warn" data-tour="unmeasured-board" data-testid="unmeasured-board">{{ measuredText.board(chips.unmeasured) }}</span>
    </div>
    <details v-if="emu.board?.drawn?.length" class="drawn" data-testid="drawn">
      <summary class="muted">values drawn by the variation mode ({{ emu.board.drawn.length }})</summary>
      <div v-for="line in emu.board.drawn" :key="line" class="mono small">{{ line }}</div>
    </details>
    <div class="row">
      <button type="button" :disabled="!emu.connected || running" data-tour="run" data-testid="run" :title="held ?? undefined" @click="emu.run()">Run</button>
      <button type="button" :disabled="!emu.connected || !running" data-tour="pause" data-testid="pause" @click="emu.pause()">Pause</button>
      <button type="button" class="secondary" :disabled="!emu.connected" data-tour="reset" title="Reset the board (SRAM survives)" @click="emu.reset(false)">Reset</button>
      <button type="button" class="secondary" :disabled="!emu.connected" title="Power cycle: SRAM and registers get the start-up pattern" @click="emu.reset(true)">Cold start</button>
      <select :disabled="!emu.connected" :value="emu.board?.mode ?? 'realtime'" data-tour="speed" data-testid="speed-select" title="Speed" @change="emu.setSpeed(($event.target as HTMLSelectElement).value === 'max' ? 'max' : 'realtime')">
        <option value="realtime">real time</option>
        <option value="max">max speed</option>
      </select>
      <button v-if="windowHasHost || page" type="button" class="secondary" :disabled="!emu.connected || !boardInput" data-testid="open-board" :title="page ? webBoardText.openBoardTitle : 'Open a board.json (chips, components, nets)'" @click="boardInput?.click()">Open board…</button>
      <input ref="boardInput" type="file" :accept="page ? '.zip,.json,.elf,application/zip,application/json' : '.json,application/json'" :multiple="page !== null" hidden data-testid="board-input" @change="onBoardFile" />
      <button type="button" class="secondary" :disabled="!emu.connected" data-testid="save-board" :title="windowHasHost ? T.saveBoardTitle : webBoardText.saveBoardTitle" @click="emu.saveBoard()">{{ T.saveBoard }}</button>
      <template v-if="windowHasHost || page">
        <button type="button" class="secondary" :disabled="!emu.connected" data-tour="edit-board" data-testid="edit-board" :title="editorText.editBoardTitle" @click="openEditor('edit')">{{ editorText.editBoard }}</button>
        <button type="button" class="secondary" :disabled="!emu.connected" data-tour="new-board" data-testid="new-board" :title="editorText.newBoardTitle" @click="openEditor('new')">{{ editorText.newBoard }}</button>
      </template>
      <!-- the last thing in the row: the buttons stay where they are when it comes and goes -->
      <span v-if="held" class="badge warn" data-testid="held-by-debugger" :title="T.heldByDebuggerTitle">{{ held }}</span>
    </div>
    <div class="row line" data-testid="timeline-row">
      <button type="button" class="secondary" :disabled="!emu.connected || !tl.enabled || atStart" data-tour="reverse-continue" data-testid="reverse-continue" title="Continue back (Shift+F8): go back to the last hit of a breakpoint of any chip (or to the beginning of the recording)" @click="emu.reverseContinue()">◀︎◀︎ Continue back</button>
      <input
        type="range"
        class="timeline"
        data-tour="timeline"
        data-testid="timeline"
        :min="tl.startNs"
        :max="Math.max(tl.endNs, tl.startNs + 1)"
        :value="sliderNs"
        step="1"
        :disabled="!emu.connected || !tl.enabled"
        :title="T.timelineTitle"
        @input="onSlider"
        @change="onSliderRelease"
      />
    </div>
    <!-- what grows while the board runs has a row of its own and a place of a fixed width: neither the slider nor the buttons move -->
    <div class="row" data-testid="timeline-info">
      <span class="mono small tltext" data-testid="timeline-text">{{ (sliderNs / 1e6).toFixed(3) }} ms of {{ (tl.startNs / 1e6).toFixed(1) }} … {{ (tl.endNs / 1e6).toFixed(3) }} ms</span>
      <span class="badge halted" :class="{ ghost: !tl.inPast }" data-testid="in-past" title="The board stands in the past of the recording: Run replays it, an input (button, console, a write) starts another future">in the past</span>
      <span class="muted small memory" data-testid="timeline-memory" :title="`${tl.checkpoints} checkpoints and the net histories kept for them`">{{ tl.checkpoints }} checkpoints, {{ mib(tl.bytes) }} MiB</span>
      <button type="button" class="secondary" :disabled="!emu.connected || !tl.enabled" data-tour="export-session" data-testid="export-session" title="Save the recording (configuration, firmware, start snapshot, inputs) as a session file" @click="emu.exportSession()">Export session…</button>
      <button type="button" class="secondary" :disabled="!emu.connected" data-testid="import-session" title="Open a session file: the board replays the recording" @click="sessionInput?.click()">Import session…</button>
      <input ref="sessionInput" type="file" accept=".json,application/json" hidden data-testid="session-input" @change="onSessionFile" />
    </div>
    <div class="row mono">
      <span data-testid="board">{{ stateText }}</span>
      <span class="muted">board time</span>
      <span data-testid="boardtime">{{ emu.board ? (emu.board.timeNs / 1e6).toFixed(3) + ' ms' : '–' }}</span>
      <span class="muted">emulated / real</span>
      <span data-testid="ratio">{{ emu.board ? emu.board.ratio.toFixed(2) + '×' : '–' }}</span>
      <span class="muted small keys" :title="T.timelineTitle" data-testid="timeline-keys">{{ T.timelineKeys }}</span>
    </div>
    <div class="row errline">
      <span style="color: var(--bad)" data-testid="last-error">{{ emu.lastError ?? '' }}</span>
      <span v-if="!emu.lastError && emu.notice" class="muted" data-testid="notice">{{ emu.notice }}</span>
    </div>
  </header>
</template>

<style scoped>
.bar { display: flex; flex-direction: column; gap: 6px; padding: 8px 36px 8px 12px; }
.timeline { flex: 1 1 200px; min-width: 120px; }
.line { flex-wrap: nowrap; }
.line button { flex: none; }
/* enough for a recording of a day */
.tltext { min-width: 46ch; white-space: nowrap; }
.keys { margin-left: auto; font-family: system-ui, sans-serif; }
.memory { margin-left: auto; min-width: 27ch; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.errline { min-height: 1.5em; }
</style>
