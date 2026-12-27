<script setup lang="ts">
// The emulator has paused the board because a window does not keep up with it (F13, M33): why, and what now. It is shown as long as the state of the
// board has the question, so it is in every window and an answer in one of them closes it in all.
import { computed } from 'vue';
import { componentDesc } from '@ch32v003/core';
import type { OverloadCause } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { BUSY_HELP, openHelp } from '../lib/help';
import { busyText as T } from '../lib/strings';

const emu = useEmuStore();
const loud = computed(() => emu.overload?.some((c) => c.kind === 'console') === true);

function text(c: OverloadCause): string {
  if (c.kind === 'console') return T.console(c.chipId, c.lines, c.chars);
  if (c.kind === 'component') return T.component(c.id, componentDesc(c.component)?.name ?? c.component, c.changes);
  return T.warnings(c.count);
}
</script>

<template>
  <div v-if="emu.overload" class="busy-veil">
    <section class="card question" role="alertdialog" aria-modal="true" :aria-label="T.title" data-tour="busy-question" data-testid="busy-question">
      <strong>{{ T.title }}</strong>
      <p>{{ T.what }}</p>
      <template v-if="emu.overload.length > 0">
        <p>{{ T.causes }}</p>
        <ul data-tour="busy-causes" data-testid="busy-causes"><li v-for="c in emu.overload" :key="c.kind">{{ text(c) }}</li></ul>
      </template>
      <p v-else data-tour="busy-causes" data-testid="busy-causes">{{ T.noCause }}</p>
      <p class="muted">{{ T.notAgain }}</p>
      <div class="row">
        <button type="button" data-tour="busy-continue" data-testid="busy-continue" @click="emu.answerOverload('continue')">{{ T.continue }}</button>
        <button v-if="loud" type="button" class="secondary" :title="T.lessOutputTitle" data-tour="busy-less-output" data-testid="busy-less-output" @click="emu.answerOverload('lessOutput')">{{ T.lessOutput }}</button>
        <button type="button" class="secondary" data-tour="busy-leave" data-testid="busy-leave" @click="emu.answerOverload('pause')">{{ T.leave }}</button>
        <button type="button" class="secondary" data-tour="busy-help" data-testid="busy-help" @click="openHelp(BUSY_HELP)">{{ T.help }}</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* over the lessons panel (50) */
.busy-veil { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; padding: 12px; }
.question { padding: 14px 18px; max-width: 660px; }
.question p { margin: 8px 0; }
.question ul { margin: 8px 0; padding-left: 20px; }
</style>
