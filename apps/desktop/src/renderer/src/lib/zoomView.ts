import { shallowRef } from 'vue';
import type { Ref } from 'vue';
import type { Box, Point } from '../../../editor/geometry';
import { STEP } from './editorView';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 5;

/** How much room the names and numbers around the parts need beside the drawing itself (steps). */
export interface Room {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

/** The part of a drawing an SVG shows: a point of the board (steps) `p` is drawn at `p * STEP * zoom + (x, y)`. For the editor and the Board panel. */
export function useZoomView(svg: Ref<SVGSVGElement | null>) {
  const view = shallowRef({ x: 40, y: 40, zoom: 1 });

  const toBoard = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.value!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.value.x) / (STEP * view.value.zoom), y: (e.clientY - r.top - view.value.y) / (STEP * view.value.zoom) };
  };

  /** Zoom about a point of the window (its middle when none is given). */
  function zoomBy(factor: number, at?: Point): void {
    const { x, y, zoom } = view.value;
    const c = at ?? { x: svg.value!.clientWidth / 2, y: svg.value!.clientHeight / 2 };
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    view.value = { zoom: next, x: c.x - ((c.x - x) * next) / zoom, y: c.y - ((c.y - y) * next) / zoom };
  }

  function onWheel(e: WheelEvent): void {
    const r = svg.value!.getBoundingClientRect();
    zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0015)), { x: e.clientX - r.left, y: e.clientY - r.top });
  }

  /** The whole drawing in the middle. */
  function fit(b: Box | null, room: Room = { x: 6, top: 6, bottom: 6 }): void {
    const el = svg.value;
    if (el === null || b === null || el.clientWidth === 0) return;
    const [w, h] = [(b.w + 2 * room.x) * STEP, (b.h + room.top + room.bottom) * STEP];
    const zoom = Math.min(2, Math.max(MIN_ZOOM, Math.min(el.clientWidth / w, el.clientHeight / h)));
    view.value = { zoom, x: (el.clientWidth - w * zoom) / 2 - (b.x - room.x) * STEP * zoom, y: (el.clientHeight - h * zoom) / 2 - (b.y - room.top) * STEP * zoom };
  }

  return { view, toBoard, zoomBy, onWheel, fit };
}
