<script setup lang="ts">
// The emulator of the page does not answer (M34).
import { guardText } from '@desktop/shared/guardText';

const emit = defineEmits<{ wait: []; restart: [] }>();
</script>

<template>
  <div class="busy-veil">
    <section class="card question" role="alertdialog" aria-modal="true" :aria-label="guardText.emulatorStuck" data-tour="stuck-question" data-testid="stuck-question">
      <strong>{{ guardText.emulatorStuck }}</strong>
      <p>{{ guardText.emulatorStuckDetail }}</p>
      <div class="row">
        <button type="button" data-tour="stuck-wait" data-testid="stuck-wait" @click="emit('wait')">{{ guardText.wait }}</button>
        <button type="button" class="secondary" data-tour="stuck-restart" data-testid="stuck-restart" @click="emit('restart')">{{ guardText.restart }}</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* as BusyQuestion.vue */
.busy-veil { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; padding: 12px; }
.question { padding: 14px 18px; max-width: 660px; }
.question p { margin: 8px 0; }
</style>
