// The end of a text that grows (the Console and the Serial monitor). A firmware that prints a lot (examples/input_capture: two lines per period of the PWM) must
// not slow the whole UI down: the cost of laying out a long `<pre>` at every update is what did that (M11 manual check, Q-011), so only the TAIL of the output is
// shown (`SHOW_CHARS`, "show all" lifts the limit), the text is updated at most every `REFRESH_MS` and the view scrolls only when it is already at the bottom.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';

export const SHOW_CHARS = 8_000;
const REFRESH_MS = 150;

export interface TextTail {
  /** For `:ref` of the element that shows the text and scrolls. */
  readonly attach: (el: unknown) => void;
  readonly shown: ComputedRef<string>;
  /** Older output is left out. */
  readonly hidden: ComputedRef<boolean>;
}

export function useTextTail(full: () => string, showAll: Ref<boolean>): TextTail {
  let out: HTMLElement | null = null;
  const attach = (el: unknown): void => void (out = el as HTMLElement | null);
  /** The text as of the last refresh (a copy that follows `full` at a limited rate). */
  const latest = ref('');
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  function refresh(): void {
    timer = null;
    if (!dirty) return;
    dirty = false;
    latest.value = full();
    timer = setTimeout(refresh, REFRESH_MS);
  }

  watch(
    full,
    (v) => {
      if (v === '' || latest.value === '') {
        // a cleared console and the first text show at once
        latest.value = v;
        return;
      }
      dirty = true;
      if (timer === null) refresh();
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    if (timer !== null) clearTimeout(timer);
  });

  const hidden = computed(() => !showAll.value && latest.value.length > SHOW_CHARS);
  const shown = computed(() => {
    let t = latest.value;
    if (!showAll.value && t.length > SHOW_CHARS) {
      t = t.slice(t.length - SHOW_CHARS);
      const nl = t.indexOf('\n');
      if (nl >= 0) t = t.slice(nl + 1); // start at a line boundary
    }
    return t.replace(/\0/g, '␀');
  });

  watch(shown, async () => {
    const el = out;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    await nextTick();
    if (atBottom) el.scrollTop = el.scrollHeight;
  });

  return { attach, shown, hidden };
}
