<script setup lang="ts">
// The menu of the right button in the board editor: the same commands as the keys, for the selection.
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { CSSProperties } from 'vue';
import { useEditorStore } from '../../stores/editor';
import { editorText as T } from '../../../../shared/editorText';
import type { AlignTo } from '../../../../editor/groups';

const props = defineProps<{ x: number; y: number }>();
const emit = defineEmits<{ close: []; run: [command: 'cut' | 'copy' | 'paste'] }>();
const editor = useEditorStore();
const root = ref<HTMLElement | null>(null);
/** It stays inside the window. */
const place = ref<CSSProperties>({ left: '0px', top: '0px', visibility: 'hidden' });
onMounted(() => {
  const r = root.value!.getBoundingClientRect();
  place.value = { left: `${Math.max(0, Math.min(props.x, window.innerWidth - r.width - 4))}px`, top: `${Math.max(0, Math.min(props.y, window.innerHeight - r.height - 4))}px`, visibility: 'visible' };
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('blur', close);
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', outside, true);
  window.removeEventListener('blur', close);
});
const close = (): void => emit('close');
const outside = (e: Event): void => void (root.value?.contains(e.target as Node) !== true && close());

interface Entry {
  readonly id: string;
  readonly text: string;
  readonly key?: string;
  readonly off?: boolean;
  readonly run: () => void;
}
const groups = computed((): Entry[][] => {
  const parts = editor.selection.parts.length;
  return [
    [
      { id: 'cut', text: T.cut, key: 'Ctrl+X', off: parts === 0, run: () => emit('run', 'cut') },
      { id: 'copy', text: T.copy, key: 'Ctrl+C', off: parts === 0, run: () => emit('run', 'copy') },
      { id: 'paste', text: T.paste, key: 'Ctrl+V', run: () => emit('run', 'paste') },
      { id: 'duplicate', text: T.duplicate, key: 'Ctrl+D', off: parts === 0, run: () => editor.duplicate() },
    ],
    [
      { id: 'rotate', text: T.rotate, key: 'R', off: parts === 0, run: () => editor.rotate() },
      { id: 'delete', text: T.remove, key: 'Del', off: editor.count === 0, run: () => void editor.remove() },
      { id: 'all', text: T.selectAll, key: 'Ctrl+A', run: () => editor.selectAll() },
    ],
    ...(parts > 1 ? [(Object.keys(T.align) as AlignTo[]).map((to): Entry => ({ id: `align-${to}`, text: T.align[to], run: () => void editor.align(to) }))] : []),
    ...(parts > 2 ? [[{ id: 'spread-x', text: T.spreadX, run: () => void editor.spread('x') }, { id: 'spread-y', text: T.spreadY, run: () => void editor.spread('y') }]] : []),
  ];
});
function choose(e: Entry): void {
  close();
  e.run();
}
</script>

<template>
  <div ref="root" class="menu card" role="menu" :style="place" data-testid="editor-menu" @contextmenu.prevent>
    <div v-for="(g, k) in groups" :key="k" class="group">
      <button v-for="e in g" :key="e.id" type="button" role="menuitem" :disabled="e.off" :data-menu="e.id" @click="choose(e)">
        <span>{{ e.text }}</span><span class="key muted">{{ e.key }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.menu { position: fixed; z-index: 8; min-width: 190px; padding: 4px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.3); }
.group + .group { border-top: 1px solid var(--border); margin-top: 4px; padding-top: 4px; }
button { display: flex; justify-content: space-between; gap: 20px; width: 100%; background: transparent; color: var(--fg); padding: 3px 8px; }
button:not(:disabled):hover, button:focus-visible { background: var(--accent); color: var(--accent-fg); }
button:not(:disabled):hover .key { color: inherit; }
.key { font-size: 11px; }
</style>
