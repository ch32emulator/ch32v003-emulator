// Context help (ZADANI.md §12.2): the **?** in the corner of a panel opens its page of the documentation. The table is data so that a test can check
// that every panel has a page and that every page exists in `apps/docs`.

/** The page of the documentation for a panel (the id of its fold arrow, `toolbar` the top bar); a `#fragment` names a section of the page. */
export const HELP_PAGES: Readonly<Record<string, string>> = {
  toolbar: '/reference/panels#toolbar',
  board: '/reference/panels#board',
  console: '/reference/panels#console',
  serial: '/reference/panels#serial',
  source: '/reference/panels#source',
  disasm: '/reference/panels#disasm',
  registers: '/reference/panels#registers',
  pins: '/reference/panels#pins',
  peripherals: '/reference/panels#peripherals',
  memory: '/reference/panels#memory',
  analyzer: '/reference/panels#analyzer',
  warnings: '/reference/panels#warnings',
};

/** What to do with a board that is too busy for the window (`BusyQuestion.vue`). */
export const BUSY_HELP = '/reference/panels#too-busy';

/** The guide of the board editor (its **?**). */
export const EDITOR_GUIDE = '/guides/draw-a-board';

/** The section about a component (its type in the catalog) or about the chip. */
export const partHelp = (type: string): string => `/reference/parts#${type}`;

/** Where the documentation lives when the application is a plain page (development: `pnpm --filter @ch32v003/docs preview`). */
const DEV_DOCS_URL: string = (import.meta.env['VITE_DOCS_URL'] as string | undefined) ?? 'http://localhost:4173';

/** Where a plain page opens the documentation; the documentation site itself sets it to its own address (`setHelpBase`). */
let helpBase: string = DEV_DOCS_URL;

/** The documentation site: the `?` opens its own pages (in a new tab, so that the emulator on the page keeps its state). */
export function setHelpBase(base: string): void {
  helpBase = base.replace(/\/$/, '');
}

/** Open a page of the documentation: the application opens its own window on the copy that is shipped with it, a plain page opens a tab. */
export function openHelp(page: string): void {
  const host = window.emuHost;
  if (host?.openDocs) host.openDocs(page);
  else window.open(helpBase + page, '_blank', 'noopener');
}
