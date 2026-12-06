// Anchors of the user interface (ZADANI.md §1.2 bod 4, §12.1): an element that a lesson points at carries `data-tour="name"`, and, when there
// are several of them (the blocks of the chips, the lines of the source), `data-tour-id="id"`. A lesson names `name` or `name@id`.
import { anchorId, anchorName } from '../../../lessons/format';

/** The element of an anchor in the document, or null. */
export function findAnchor(anchor: string): HTMLElement | null {
  const id = anchorId(anchor);
  const list = document.querySelectorAll<HTMLElement>(`[data-tour="${anchorName(anchor)}"]`);
  for (const el of list) if (id === null || el.dataset['tourId'] === id) return el;
  return null;
}
