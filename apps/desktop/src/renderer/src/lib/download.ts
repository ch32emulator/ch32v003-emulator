// Save a text as a file: the browser's download (Electron shows the "Save as" dialog), no main-process code is needed.

/** Offer `text` for download under `name`; does nothing outside a browser (a test without a document). */
export function saveTextFile(name: string, text: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
