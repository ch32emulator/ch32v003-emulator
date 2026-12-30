<script setup lang="ts">
// The list of the lessons (the same data as the application, desktop `lessons/*/lesson.json`) with links to their pages. As in the application with
// its default settings, a lesson with a chip that was not measured on a real chip is not listed (ZADANI.md §1.1, P31 a): the site has no setting,
// so its page is linked from the page "Experimental: other chips" (concepts/experimental-chips.md) and says so at its top (UnmeasuredNote.vue).
import { withBase } from 'vitepress';
import { allLessons } from '@desktop/lessons/registry';
import { boardIsMeasured } from '@desktop/shared/measured';

const lessons = allLessons().filter((l) => boardIsMeasured(l.board));
/** A lesson with the board editor runs on the page that has it. */
const pageOf = (l: { readonly id: string; readonly editor: boolean }): string => withBase(l.editor ? `/emulator?lesson=${l.id}` : `/lessons/${l.id}`);
</script>

<template>
  <ol class="lesson-list">
    <li v-for="l in lessons" :key="l.id">
      <a :href="pageOf(l)"><strong>{{ l.title }}</strong></a>
      <div>{{ l.summary }}</div>
      <div class="meta">{{ l.steps.length }} steps · {{ l.board.chips.length === 1 ? '1 chip' : `${l.board.chips.length} chips` }}</div>
    </li>
  </ol>
</template>

<style scoped>
.lesson-list { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 16px; }
.meta { color: var(--vp-c-text-2); font-size: 13px; }
</style>
