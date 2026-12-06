<script setup lang="ts">
// The steps of a lesson next to the live emulator (ZADANI.md §12.2): the same lesson data and the same guide store as the application. There are no
// anchors on a web page, so a step shows its text and tells whether its condition holds over the emulator ("Do it for me" does what the step says).
import { computed } from 'vue';
import { renderMarkdown } from '@desktop/lessons/markdown';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';

const guide = useGuideStore();
const html = computed(() => (guide.step ? renderMarkdown(guide.step.text) : ''));
const steps = computed(() => guide.lesson?.steps ?? []);
</script>

<template>
  <section v-if="guide.lesson" class="steps card" data-testid="lesson-steps">
    <ol class="list">
      <li v-for="(s, i) in steps" :key="s.id" :class="{ current: !guide.finished && i === guide.stepIndex, done: guide.finished || i < guide.stepIndex }" :data-step="s.id">
        <span class="mark">{{ guide.finished || i < guide.stepIndex ? '✓' : i + 1 }}</span>
        <span>{{ s.title }}</span>
      </li>
    </ol>
    <template v-if="guide.step">
      <h3 class="title" data-testid="lesson-step-title">{{ guide.step.title }}</h3>
      <!-- the Markdown renderer escapes everything of the source first -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="text" data-testid="lesson-step-text" v-html="html" />
      <div class="status" :class="{ ok: guide.stepDone }" data-testid="lesson-status">{{ guide.stepDone ? (guide.step.advance === 'manual' ? '✓ Done. Press Next when you are ready.' : '✓ Done') : guide.step.advance === 'manual' ? 'Wait for it in the emulator, or press “Do it for me”.' : 'Do this in the emulator, or press “Do it for me”.' }}</div>
      <div class="row buttons">
        <button type="button" class="secondary" :disabled="guide.stepIndex === 0" data-testid="lesson-back" @click="guide.back()">‹ Back</button>
        <button type="button" data-testid="lesson-do" @click="guide.doIt()">Do it for me</button>
        <button type="button" :class="{ secondary: !(guide.stepDone && guide.step.advance === 'manual') }" data-testid="lesson-next" @click="guide.next()">Next ›</button>
      </div>
    </template>
    <template v-else>
      <h3 class="title" data-testid="lesson-complete">Lesson complete</h3>
      <p>You have been through every step. The emulator is yours: try things out, or take the next lesson.</p>
      <div class="row buttons">
        <button type="button" class="secondary" @click="guide.back()">‹ Back</button>
        <button type="button" data-testid="lesson-restart" @click="guide.openLesson(guide.lesson!.id)">Start over</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.steps { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.list li { display: flex; gap: 8px; color: var(--muted); }
.list li.current { color: var(--fg); font-weight: 600; }
.list li.done { color: var(--ok); }
.mark { display: inline-block; min-width: 1.4em; text-align: center; }
.title { margin: 6px 0 0; font-size: 15px; border: 0; padding: 0; }
.text :deep(p) { margin: 4px 0; line-height: 1.5; }
.text :deep(ul), .text :deep(ol) { margin: 4px 0; padding-left: 20px; }
.text :deep(code) { font-family: var(--mono); font-size: 12px; background: var(--bg); padding: 0 3px; border-radius: 3px; }
.status { font-size: 12px; color: var(--muted); }
.status.ok { color: var(--ok); font-weight: 600; }
.buttons { gap: 6px; }
</style>
