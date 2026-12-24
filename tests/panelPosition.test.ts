import { describe, expect, it } from 'vitest';
import {
  clampPanelPosition,
  DRAG_THRESHOLD_PX,
  isDragGesture,
  PANEL_SAFE_MARGIN,
  PanelPositionRepo,
} from '../src/storage/panelPositionRepo';
import { MemoryStorageAdapter } from '../src/storage/storageAdapter';

describe('panelPosition', () => {
  it('clamps coordinates within viewport safe margins for both drag and resize', () => {
    const viewport = { width: 1280, height: 720 };
    const expandedSize = { width: 348, height: 500 };

    // Out of bounds top-left
    expect(clampPanelPosition({ left: -50, top: -20 }, expandedSize, viewport)).toEqual({
      left: PANEL_SAFE_MARGIN,
      top: PANEL_SAFE_MARGIN,
    });

    // Out of bounds bottom-right
    expect(clampPanelPosition({ left: 2000, top: 1000 }, expandedSize, viewport)).toEqual({
      left: 1280 - 348 - PANEL_SAFE_MARGIN,
      top: 720 - 500 - PANEL_SAFE_MARGIN,
    });

    // Capsule near right edge expands to 348px -> re-clamped inside viewport
    const capsulePos = { left: 1120, top: 650 };
    expect(clampPanelPosition(capsulePos, expandedSize, viewport)).toEqual({
      left: 1280 - 348 - PANEL_SAFE_MARGIN,
      top: 720 - 500 - PANEL_SAFE_MARGIN,
    });

    // Browser window shrinks -> re-clamped
    expect(clampPanelPosition({ left: 800, top: 400 }, expandedSize, { width: 900, height: 600 })).toEqual({
      left: 900 - 348 - PANEL_SAFE_MARGIN,
      top: 600 - 500 - PANEL_SAFE_MARGIN,
    });
  });

  it('distinguishes click vs drag using the 4px threshold', () => {
    expect(DRAG_THRESHOLD_PX).toBe(4);
    expect(isDragGesture(0, 0)).toBe(false);
    expect(isDragGesture(2, 2)).toBe(false); // hypot = 2.83 < 4
    expect(isDragGesture(3, 2)).toBe(false); // hypot = 3.60 < 4
    expect(isDragGesture(4, 0)).toBe(true);
    expect(isDragGesture(3, 3)).toBe(true); // hypot = 4.24 >= 4
  });

  it('persists and clears panel position cleanly', async () => {
    const repo = new PanelPositionRepo(new MemoryStorageAdapter());
    expect(await repo.load()).toBeNull();

    await repo.save({ left: 120.4, top: 88.6 });
    expect(await repo.load()).toEqual({ left: 120, top: 89 });

    await repo.clear();
    expect(await repo.load()).toBeNull();
  });
});
