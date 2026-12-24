import { STORAGE_KEYS } from '../shared/constants';
import type { PanelPosition } from '../shared/filterTypes';
import type { StorageAdapter } from './storageAdapter';

export const PANEL_DEFAULT_EDGE_MARGIN = 20;
export const PANEL_SAFE_MARGIN = 8;
export const DRAG_THRESHOLD_PX = 4;

export interface ElementSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export function isDragGesture(dx: number, dy: number, threshold = DRAG_THRESHOLD_PX): boolean {
  return Math.hypot(dx, dy) >= threshold;
}

export function clampPanelPosition(
  pos: PanelPosition,
  size: ElementSize,
  viewport: ViewportSize,
  margin: number = PANEL_SAFE_MARGIN,
): PanelPosition {
  const maxLeft = Math.max(margin, viewport.width - size.width - margin);
  const maxTop = Math.max(margin, viewport.height - size.height - margin);
  const safeLeft = Number.isFinite(pos.left) ? pos.left : margin;
  const safeTop = Number.isFinite(pos.top) ? pos.top : margin;

  return {
    left: Math.round(Math.min(maxLeft, Math.max(margin, safeLeft))),
    top: Math.round(Math.min(maxTop, Math.max(margin, safeTop))),
  };
}

export class PanelPositionRepo {
  constructor(private readonly storage: StorageAdapter) {}

  async load(): Promise<PanelPosition | null> {
    const raw = await this.storage.get<Partial<PanelPosition>>(STORAGE_KEYS.PANEL_POSITION);
    if (
      !raw ||
      typeof raw.left !== 'number' ||
      !Number.isFinite(raw.left) ||
      typeof raw.top !== 'number' ||
      !Number.isFinite(raw.top)
    ) {
      return null;
    }
    return { left: raw.left, top: raw.top };
  }

  async save(position: PanelPosition): Promise<void> {
    await this.storage.set(STORAGE_KEYS.PANEL_POSITION, {
      left: Math.round(position.left),
      top: Math.round(position.top),
    });
  }

  async clear(): Promise<void> {
    await this.storage.remove(STORAGE_KEYS.PANEL_POSITION);
  }
}
