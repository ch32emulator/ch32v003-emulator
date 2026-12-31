import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import { createPinia } from 'pinia';
import { defineAsyncComponent } from 'vue';
import ArduinoExamples from './ArduinoExamples.vue';
import LessonList from './LessonList.vue';
import LiveEmulator from './LiveEmulator.vue';
import EmuOutput from './EmuOutput.vue';
import PartGuide from './PartGuide.vue';
import UnmeasuredNote from './UnmeasuredNote.vue';
import './widget.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    // the stores of the application (emu, chips, analyzer, guide, settings) drive the live emulator
    app.use(createPinia());
    app.component('LiveEmulator', LiveEmulator);
    // (the editor is loaded with its page only)
    app.component('EmulatorPage', defineAsyncComponent(() => import('./EmulatorPage.vue')));
    app.component('ArduinoExamples', ArduinoExamples);
    app.component('LessonList', LessonList);
    app.component('EmuOutput', EmuOutput);
    app.component('PartGuide', PartGuide);
    app.component('UnmeasuredNote', UnmeasuredNote);
  },
} satisfies Theme;
