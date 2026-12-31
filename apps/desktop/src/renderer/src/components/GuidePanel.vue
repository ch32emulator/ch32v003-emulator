<script setup lang="ts">
// The guide (ZADANI.md §12.1): the list of lessons, the gallery of examples and the lesson in progress. It shows what the guide store holds and
// calls its actions; the conditions are evaluated there, nothing here talks to the board.
import { computed } from 'vue';
import { renderMarkdown } from '../../../lessons/markdown';
import { guideText as T } from '../lib/strings';
import { useGuideStore } from '../stores/guide';

const guide = useGuideStore();
const stepHtml = computed(() => (guide.step ? renderMarkdown(guide.step.text) : ''));
const total = computed(() => guide.lesson?.steps.length ?? 0);

/** What the list says about the progress of a lesson. */
function progressText(id: string, steps: number): string {
  const p = guide.progressOf(id);
  if (p === null) return '';
  return p.done ? T.finished : T.progress(Math.min(p.step + 1, steps), steps);
}
const canContinue = (id: string): boolean => {
  const p = guide.progressOf(id);
  return p !== null && !p.done && p.step > 0;
};
</script>

<template>
  <aside v-if="guide.visible" class="guide card" data-testid="guide" aria-label="Lessons">
    <header class="row top">
      <strong>{{ T.panelTitle }}</strong>
      <span class="grow" />
      <button type="button" class="secondary small" data-testid="guide-close" :title="T.close" @click="guide.visible = false">✕</button>
    </header>

    <div v-if="guide.message" class="msg" data-testid="guide-message">{{ guide.message }}</div>
    <div v-if="guide.loading" class="muted pad">{{ T.loading }}</div>

    <!-- the lesson in progress -->
    <section v-else-if="guide.view === 'lesson' && guide.lesson" class="lesson" data-testid="guide-lesson">
      <div class="row">
        <button type="button" class="secondary small" data-testid="guide-all" @click="guide.closeLesson()">{{ T.allLessons }}</button>
        <span class="muted small grow right">{{ guide.lesson.title }}</span>
      </div>
      <template v-if="guide.step">
        <div class="muted small" data-testid="guide-step-no">{{ T.stepOf(guide.stepIndex + 1, total) }}</div>
        <h3 class="title" data-testid="guide-step-title">{{ guide.step.title }}</h3>
        <!-- the Markdown renderer escapes everything of the source first (lessons/markdown.ts) -->
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="text" data-testid="guide-step-text" v-html="stepHtml" />
        <div class="status" :class="{ ok: guide.stepDone }" data-testid="guide-status">
          {{ guide.stepDone ? (guide.step.advance === 'manual' ? T.doneManual : T.done) : guide.step.advance === 'manual' ? T.waitingManual : T.waiting }}
        </div>
        <div class="row buttons">
          <button type="button" class="secondary" :disabled="guide.stepIndex === 0" data-testid="guide-back" @click="guide.back()">{{ T.back }}</button>
          <!-- a switch: on by default, the step lights up its part of the window as soon as it starts -->
          <button v-if="!guide.highlightOn" type="button" class="secondary" data-testid="guide-show" :title="T.showMeTitle" @click="guide.showMe()">{{ T.showMe }}</button>
          <button v-else type="button" class="secondary" data-testid="guide-hide" :title="T.hideTitle" @click="guide.hideHighlight()">{{ T.hide }}</button>
          <button type="button" data-testid="guide-do" @click="guide.doIt()">{{ T.doIt }}</button>
          <button type="button" :class="{ secondary: !(guide.stepDone && guide.step.advance === 'manual') }" data-testid="guide-next" @click="guide.next()">{{ T.next }}</button>
        </div>
      </template>
      <template v-else>
        <h3 class="title" data-testid="guide-complete">{{ T.lessonComplete }}</h3>
        <p>{{ T.lessonCompleteText }}</p>
        <div class="row buttons">
          <button type="button" class="secondary" @click="guide.back()">{{ T.back }}</button>
          <button type="button" @click="guide.closeLesson()">{{ T.allLessons }}</button>
        </div>
      </template>
    </section>

    <!-- the lists -->
    <section v-else class="lists">
      <div class="row tabs">
        <button type="button" :class="guide.view === 'lessons' ? '' : 'secondary'" data-testid="guide-tab-lessons" @click="guide.view = 'lessons'">{{ T.lessonsTab }}</button>
        <button type="button" :class="guide.view === 'examples' ? '' : 'secondary'" data-testid="guide-tab-examples" data-tour="open-example" @click="guide.view = 'examples'">{{ T.examplesTab }}</button>
      </div>
      <ul v-if="guide.view === 'lessons'" class="list" data-testid="guide-lessons">
        <li v-if="guide.shownLessons.length === 0" class="muted">{{ T.noLessons }}</li>
        <li v-for="l in guide.shownLessons" :key="l.id" :data-lesson="l.id">
          <div class="row">
            <strong class="grow">{{ l.title }}</strong>
            <span v-if="progressText(l.id, l.steps.length)" class="badge" :class="{ running: guide.progressOf(l.id)?.done }">{{ progressText(l.id, l.steps.length) }}</span>
          </div>
          <div class="muted small">{{ l.summary }}</div>
          <div class="row">
            <button type="button" :data-testid="`start-${l.id}`" @click="guide.openLesson(l.id)">{{ canContinue(l.id) || guide.progressOf(l.id)?.done ? T.startOver : T.start }}</button>
            <button v-if="canContinue(l.id)" type="button" class="secondary" :data-testid="`continue-${l.id}`" @click="guide.openLesson(l.id, guide.progressOf(l.id)!.step)">{{ T.continueAt(guide.progressOf(l.id)!.step + 1) }}</button>
          </div>
        </li>
        <li><button type="button" class="secondary small" data-testid="guide-reset" @click="guide.resetProgress()">{{ T.resetProgress }}</button></li>
      </ul>
      <template v-else>
        <p class="muted small">{{ T.examplesIntro }}</p>
        <h3 class="group">{{ T.onePart }}</h3>
        <ul class="list" data-testid="guide-parts">
          <li v-for="p in guide.partExamples" :key="p.type" :data-part-example="p.type">
            <div class="row">
              <strong class="grow">{{ p.name }}</strong>
              <button type="button" class="secondary" :data-testid="`open-part-${p.type}`" @click="guide.openExample(p.example)">{{ T.openExample }}</button>
            </div>
            <div class="muted small">{{ p.wiring }} {{ p.result }}</div>
          </li>
        </ul>
        <h3 class="group">{{ T.arduino }}</h3>
        <p class="muted small">{{ T.arduinoIntro }}</p>
        <ul class="list" data-testid="guide-arduino">
          <li v-for="a in guide.arduinoExamples" :key="a.board" :data-arduino-example="a.sketch">
            <div class="row">
              <strong class="grow">{{ a.name }}</strong>
              <button type="button" class="secondary" :data-testid="`open-arduino-${a.sketch}`" @click="guide.openExample(a.example)">{{ T.openExample }}</button>
            </div>
            <div class="muted small mono">{{ a.uses }}</div>
            <div class="muted small">{{ a.result }}</div>
          </li>
        </ul>
        <h3 class="group">{{ T.wholeBoards }}</h3>
        <ul class="list" data-testid="guide-examples">
          <li v-for="ex in guide.boardExamples" :key="ex.id" :data-example="ex.id">
            <div class="row">
              <span class="grow">{{ ex.title }}</span>
              <button type="button" class="secondary" :data-testid="`open-${ex.id}`" @click="guide.openExample(ex)">{{ T.openExample }}</button>
            </div>
            <div class="muted small mono">{{ ex.id }}</div>
          </li>
        </ul>
      </template>
    </section>
  </aside>
</template>

<style scoped>
.guide { position: fixed; right: 12px; bottom: 12px; width: 380px; max-width: calc(100vw - 24px); max-height: 72vh; overflow: auto; z-index: 50; padding: 10px 12px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.3); display: flex; flex-direction: column; gap: 6px; }
.top { padding-bottom: 4px; border-bottom: 1px solid var(--border); }
.grow { flex: 1; }
.right { text-align: right; }
.small { font-size: 11px; }
.pad { padding: 8px 0; }
.title { margin: 2px 0; font-size: 15px; }
.text :deep(p) { margin: 4px 0; }
.text :deep(ul), .text :deep(ol) { margin: 4px 0; padding-left: 20px; }
.text :deep(code) { font-family: var(--mono); font-size: 12px; background: var(--bg); padding: 0 3px; border-radius: 3px; }
.status { font-size: 12px; color: var(--muted); }
.status.ok { color: var(--ok); font-weight: 600; }
.buttons { gap: 6px; }
.msg { color: var(--bad); font-size: 12px; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.list li { display: flex; flex-direction: column; gap: 3px; }
.tabs { gap: 6px; }
.group { margin: 6px 0; font-size: 13px; }
</style>
