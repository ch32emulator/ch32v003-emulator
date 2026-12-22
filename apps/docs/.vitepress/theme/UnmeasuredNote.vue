<script setup lang="ts">
// The note at the top of the page of a lesson whose board has a chip that was not measured on a real chip (ZADANI.md §1.1, P31 a): the lesson is not
// in the list of lessons, and the page says why. The text of the warning is the one of the application (`measuredText`).
import { withBase } from 'vitepress';
import { allLessons } from '@desktop/lessons/registry';
import { boardIsMeasured } from '@desktop/shared/measured';
import { measuredText } from '@desktop/renderer/src/lib/strings';

const props = defineProps<{ lesson: string }>();
const l = allLessons().find((x) => x.id === props.lesson);
const unmeasured = l !== undefined && !boardIsMeasured(l.board);
</script>

<template>
  <div v-if="unmeasured" class="custom-block warning" data-testid="unmeasured-lesson">
    <p class="custom-block-title">Experimental</p>
    <p>
      This lesson uses a chip that has not been measured on a real chip ({{ measuredText.warning }}). It is not in the list of lessons, and the
      application shows it only with the setting <em>{{ measuredText.setting }}</em>. See <a :href="withBase('/concepts/experimental-chips')">Experimental: other chips</a>.
    </p>
  </div>
</template>
