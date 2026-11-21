/// <reference types="vite/client" />

interface EmuHostApi {
  readonly smoke: boolean;
  reportSmoke(result: { ok: boolean; detail: string }): void;
}
interface Window {
  emuHost?: EmuHostApi;
}
