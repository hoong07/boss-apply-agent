import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDraggablePosition } from '../src/content/ui/useDraggablePosition';
import { PanelPositionRepo } from '../src/storage/panelPositionRepo';
import { MemoryStorageAdapter } from '../src/storage/storageAdapter';

function dispatchPointerEvent(
  target: EventTarget,
  type: string,
  init: { pointerId?: number; clientX?: number; clientY?: number; button?: number },
): PointerEvent {
  // jsdom may not define PointerEvent globally in all versions; fall back cleanly
  const EventCtor =
    typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  const event = new EventCtor(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  }) as PointerEvent;
  if (!('pointerId' in event)) {
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  }
  target.dispatchEvent(event);
  return event;
}

describe('useDraggablePosition (window-level fallback & cleanup)', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('tracks drag via window listeners even when setPointerCapture throws NotFoundError and saves position', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    const repo = new PanelPositionRepo(new MemoryStorageAdapter());
    const saveSpy = vi.spyOn(repo, 'save');

    let latestState: ReturnType<typeof useDraggablePosition> | null = null;

    function TestHarness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      const drag = useDraggablePosition({
        positionRepo: repo,
        containerRef,
        expanded: true,
        visible: true,
      });
      latestState = drag;

      return createElement(
        'div',
        { ref: containerRef, className: 'drag-wrap', style: drag.wrapperStyle },
        createElement(
          'header',
          {
            className: 'baa-header',
            onPointerDown: (e) => drag.handlePointerDown(e, { ignoreInteractive: true }),
          },
          createElement('span', { className: 'title' }, 'Boss Apply Agent'),
          createElement('button', { type: 'button', className: 'close-btn' }, '×'),
        ),
      );
    }

    await act(async () => {
      root.render(createElement(TestHarness));
    });

    const wrap = host.querySelector<HTMLDivElement>('.drag-wrap')!;
    const header = host.querySelector<HTMLElement>('.baa-header')!;
    const closeBtn = host.querySelector<HTMLButtonElement>('.close-btn')!;

    wrap.getBoundingClientRect = () =>
      ({
        left: 900,
        top: 180,
        right: 1248,
        bottom: 680,
        width: 348,
        height: 500,
        x: 900,
        y: 180,
        toJSON: () => ({}),
      }) as DOMRect;

    // Simulate Chromium synthetic pointer / non-active capture error
    header.setPointerCapture = () => {
      throw new DOMException('No active pointer', 'NotFoundError');
    };

    // 1. Drag from header text, moving via window events (>4px)
    await act(async () => {
      dispatchPointerEvent(header, 'pointerdown', { pointerId: 1, clientX: 960, clientY: 200 });
    });
    await act(async () => {
      dispatchPointerEvent(window, 'pointermove', { pointerId: 1, clientX: 860, clientY: 140 });
    });
    expect(latestState!.isDragging).toBe(true);
    expect(latestState!.wrapperStyle.left).toBe('800px');
    expect(latestState!.wrapperStyle.top).toBe('120px');

    await act(async () => {
      dispatchPointerEvent(window, 'pointerup', { pointerId: 1, clientX: 860, clientY: 140 });
    });
    expect(latestState!.isDragging).toBe(false);
    expect(saveSpy).toHaveBeenCalledWith({ left: 800, top: 120 });

    // 2. Clicking interactive <button> inside header must NOT initiate drag
    saveSpy.mockClear();
    await act(async () => {
      dispatchPointerEvent(closeBtn, 'pointerdown', { pointerId: 2, clientX: 1200, clientY: 190 });
    });
    await act(async () => {
      dispatchPointerEvent(window, 'pointermove', { pointerId: 2, clientX: 1000, clientY: 100 });
      dispatchPointerEvent(window, 'pointerup', { pointerId: 2, clientX: 1000, clientY: 100 });
    });
    expect(latestState!.isDragging).toBe(false);
    expect(saveSpy).not.toHaveBeenCalled();

    // 3. window.blur and pointercancel reset isDragging cleanly and detach listeners
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    await act(async () => {
      dispatchPointerEvent(header, 'pointerdown', { pointerId: 3, clientX: 860, clientY: 140 });
      dispatchPointerEvent(window, 'pointermove', { pointerId: 3, clientX: 820, clientY: 110 });
    });
    expect(latestState!.isDragging).toBe(true);

    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(latestState!.isDragging).toBe(false);
    expect(removeSpy).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('pointerup', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('blur', expect.any(Function));

    await act(async () => {
      dispatchPointerEvent(header, 'pointerdown', { pointerId: 4, clientX: 820, clientY: 110 });
      dispatchPointerEvent(window, 'pointermove', { pointerId: 4, clientX: 780, clientY: 90 });
    });
    expect(latestState!.isDragging).toBe(true);

    await act(async () => {
      dispatchPointerEvent(window, 'pointercancel', { pointerId: 4, clientX: 780, clientY: 90 });
    });
    expect(latestState!.isDragging).toBe(false);

    // 4. Unmount during active drag detaches all window listeners cleanly
    removeSpy.mockClear();
    await act(async () => {
      dispatchPointerEvent(header, 'pointerdown', { pointerId: 5, clientX: 820, clientY: 110 });
      dispatchPointerEvent(window, 'pointermove', { pointerId: 5, clientX: 760, clientY: 80 });
    });
    expect(latestState!.isDragging).toBe(true);
    await act(async () => {
      root.unmount();
    });
    expect(removeSpy).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('pointerup', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('blur', expect.any(Function));
  });
});
