/// <reference types="vite/client" />

interface EmuHostApi {
  readonly smoke: boolean;
  reportSmoke(result: { ok: boolean; detail: string }): void;
  pathForFile(file: File): string;
}
interface Window {
  emuHost?: EmuHostApi;
}
