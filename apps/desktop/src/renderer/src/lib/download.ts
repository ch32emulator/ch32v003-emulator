// Save something as a file: the browser's download (Electron shows the "Save as" dialog), no main-process code is needed.

/** Offer `data` for download under `name`; does nothing outside a browser (a test without a document). */
export function saveFile(name: string, data: BlobPart, type: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const saveTextFile = (name: string, text: string): void => saveFile(name, text, 'application/json');
