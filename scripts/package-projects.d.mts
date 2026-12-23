// Types of the functions of package-projects.mjs that the tests use.
export function installedSettings(text: string): string;
export function installedTasks(text: string): string;
export function projectFiles(): Map<string, Buffer>;
export function zip(files: ReadonlyMap<string, Buffer>, date?: Date): Buffer;
