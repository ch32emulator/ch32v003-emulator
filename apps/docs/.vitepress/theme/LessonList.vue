<script setup lang="ts">
// The list of the lessons (the same data as the application, desktop `lessons/*/lesson.json`) with links to their pages.
import { withBase } from 'vitepress';
import { allLessons } from '@desktop/lessons/registry';

const lessons = allLessons();
</script>

<template>
  <ol class="lesson-list">
    <li v-for="l in lessons" :key="l.id">
      <a :href="withBase(`/lessons/${l.id}`)"><strong>{{ l.title }}</strong></a>
      <div>{{ l.summary }}</div>
      <div class="meta">{{ l.steps.length }} steps · {{ l.board.chips.length === 1 ? '1 chip' : `${l.board.chips.length} chips` }}</div>
    </li>
  </ol>
</template>

<style scoped>
.lesson-list { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 16px; }
.meta { color: var(--vp-c-text-2); font-size: 13px; }
</style>
