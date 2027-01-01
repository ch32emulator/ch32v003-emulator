<script setup lang="ts">
// The emulator itself (ZADANI.md §12): the bar of the board, the board, the panels of the chip shown, the logic analyzer and the warnings. The
// window of the application and the documentation site show the same view (M18), so that what a user learns on the web is what the application does.
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { useTimelineKeys } from '../lib/useTimelineKeys';
import BoardBar from './BoardBar.vue';
import BoardView from './BoardView.vue';
import ChipPanel from './ChipPanel.vue';
import LogicAnalyzer from './LogicAnalyzer.vue';
import WarningsPanel from './WarningsPanel.vue';

const emu = useEmuStore();
const chips = useChipsStore();
useTimelineKeys();
</script>

<template>
  <BoardBar />
  <BoardView />
  <template v-if="chips.current">
    <p v-if="emu.detached.includes(chips.current.chipId)" class="muted card pad" data-testid="detached-note">
      The panel of {{ chips.current.chipId }} is in its own window (close the window to bring it back).
    </p>
    <ChipPanel v-else :key="chips.current.chipId" :chip-id="chips.current.chipId" />
  </template>
  <p v-else class="muted">Waiting for the board…</p>
  <LogicAnalyzer />
  <WarningsPanel />
</template>

<style scoped>
.pad { padding: 8px 12px; }
</style>
