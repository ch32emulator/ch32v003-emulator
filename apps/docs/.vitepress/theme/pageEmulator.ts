// The emulator of a page: the Worker behind the stores of the application, watched by the page (M18, M34). For the lessons (`LiveEmulator.vue`) and for the
// page with the editor (`EmulatorPage.vue`, M37).
import { ref, watch } from 'vue';
import { withBase } from 'vitepress';
import { setHelpBase } from '@desktop/renderer/src/lib/help';
import { useEmuStore } from '@desktop/renderer/src/stores/emu';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';
import { useSettingsStore } from '@desktop/renderer/src/stores/settings';
import { webAssets } from './webAssets';
import { EmulatorWorkerPort } from './workerPort';
import type { WorkerLike } from './workerPort';

export function usePageEmulator() {
  const emu = useEmuStore();
  /** The Worker does not answer: the user is asked (M34). */
  const stuck = ref(false);
  let worker: EmulatorWorkerPort | null = null;

  /** In the browser only, never during the build of the page. */
  async function start(): Promise<void> {
    setHelpBase(window.location.origin + withBase('/'));
    await useSettingsStore().load();
    const { default: EmulatorWorker } = await import('./emulator.worker?worker');
    worker = new EmulatorWorkerPort(
      () => new EmulatorWorker() as WorkerLike,
      (now) => (stuck.value = now),
    );
    emu.attach(worker.port());
    emu.send({ type: 'refresh' });
    useGuideStore().init(webAssets);
  }
  function restart(): void {
    emu.attach(worker!.restart(), 'restarted');
    emu.send({ type: 'refresh' });
  }
  return { stuck, start, restart, wait: () => worker?.wait(), stop: () => worker?.terminate() };
}

/** How much of the top of the window the bars of the site cover that stay there while the page scrolls (the navigation, on a narrow window also the local one). */
export function navBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll('.VPNav, .VPLocalNav')) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && /fixed|sticky/.test(getComputedStyle(el).position) && r.top <= bottom + 1) bottom = Math.max(bottom, r.bottom);
  }
  return bottom;
}

/** Wait until `ok()` holds (the answers of the Worker change the stores); without a limit when the user is waited for. */
export function until(ok: () => boolean, timeoutMs: number | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ok()) return resolve();
    const timer = timeoutMs === null ? undefined : setTimeout(() => {
      stopIt();
      reject(new Error('the board did not open in time'));
    }, timeoutMs);
    const stopIt = watch(ok, (v) => {
      if (!v) return;
      clearTimeout(timer);
      stopIt();
      resolve();
    });
  });
}
