import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { PanelPosition } from '../../shared/filterTypes';
import {
  clampPanelPosition,
  DRAG_THRESHOLD_PX,
  isDragGesture,
  PANEL_DEFAULT_EDGE_MARGIN,
  PANEL_SAFE_MARGIN,
  type PanelPositionRepo,
} from '../../storage/panelPositionRepo';

interface UseDraggablePositionOptions {
  positionRepo?: PanelPositionRepo;
  containerRef: RefObject<HTMLElement | null>;
  expanded: boolean;
  visible: boolean;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  originLeft: number;
  originTop: number;
  dragging: boolean;
  target: HTMLElement;
}

function getViewportSize() {
  return {
    width: window.innerWidth || document.documentElement.clientWidth || 1280,
    height: window.innerHeight || document.documentElement.clientHeight || 720,
  };
}

function measureElement(el: HTMLElement | null, expanded: boolean) {
  if (el) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
  }
  return expanded ? { width: 348, height: 520 } : { width: 196, height: 42 };
}

export function useDraggablePosition({
  positionRepo,
  containerRef,
  expanded,
  visible,
}: UseDraggablePositionOptions) {
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const positionRef = useRef<PanelPosition | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  // Restore saved position clamped to current viewport
  useEffect(() => {
    if (!positionRepo) {
      return;
    }
    let cancelled = false;
    void positionRepo.load().then((saved) => {
      if (cancelled || !saved) {
        return;
      }
      const clamped = clampPanelPosition(
        saved,
        measureElement(containerRef.current, expanded),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    });
    return () => {
      cancelled = true;
    };
  }, [positionRepo]);

  // Re-clamp when expanding/collapsing or changing visibility
  useEffect(() => {
    if (!visible || !positionRef.current) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (!positionRef.current) {
        return;
      }
      const clamped = clampPanelPosition(
        positionRef.current,
        measureElement(containerRef.current, expanded),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expanded, visible, containerRef]);

  // Re-clamp on browser window resize
  useEffect(() => {
    const handleResize = () => {
      if (!positionRef.current) {
        return;
      }
      const clamped = clampPanelPosition(
        positionRef.current,
        measureElement(containerRef.current, expanded),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [expanded, containerRef]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, options?: { ignoreInteractive?: boolean }) => {
      if (event.button !== 0) {
        return;
      }
      if (options?.ignoreInteractive) {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, input, select, textarea, a, [role="switch"]')) {
          return;
        }
      }

      const el = containerRef.current;
      if (!el) {
        return;
      }

      const rect = el.getBoundingClientRect();
      const targetEl = event.currentTarget;
      suppressClickRef.current = false;

      dragStateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        dragging: false,
        target: targetEl,
      };

      if (typeof targetEl.setPointerCapture === 'function') {
        try {
          targetEl.setPointerCapture(event.pointerId);
        } catch {
          // Ignore environments where synthetic pointer capture is unavailable
        }
      }
    },
    [containerRef],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== event.pointerId) {
        return;
      }

      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;

      if (!state.dragging) {
        if (!isDragGesture(dx, dy, DRAG_THRESHOLD_PX)) {
          return;
        }
        state.dragging = true;
        suppressClickRef.current = true;
        setIsDragging(true);
      }

      event.preventDefault();
      event.stopPropagation();

      const clamped = clampPanelPosition(
        {
          left: state.originLeft + dx,
          top: state.originTop + dy,
        },
        measureElement(containerRef.current, expanded),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    },
    [containerRef, expanded],
  );

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== event.pointerId) {
        return;
      }

      if (typeof state.target.releasePointerCapture === 'function') {
        try {
          if (state.target.hasPointerCapture?.(event.pointerId)) {
            state.target.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore synthetic pointer capture errors
        }
      }

      const didDrag = state.dragging;
      dragStateRef.current = null;
      setIsDragging(false);

      if (didDrag) {
        event.preventDefault();
        event.stopPropagation();
        if (positionRef.current && positionRepo) {
          void positionRepo.save(positionRef.current);
        }
      }
    },
    [positionRepo],
  );

  const consumeDragClick = useCallback(() => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return true;
    }
    return false;
  }, []);

  const resetPosition = useCallback(async () => {
    positionRef.current = null;
    setPosition(null);
    if (positionRepo) {
      await positionRepo.clear();
    }
  }, [positionRepo]);

  const wrapperStyle = position
    ? {
        position: 'fixed' as const,
        left: `${position.left}px`,
        top: `${position.top}px`,
        right: 'auto',
        bottom: 'auto',
        pointerEvents: 'auto' as const,
        userSelect: isDragging ? ('none' as const) : undefined,
      }
    : {
        position: 'fixed' as const,
        right: `${PANEL_DEFAULT_EDGE_MARGIN}px`,
        bottom: `${PANEL_DEFAULT_EDGE_MARGIN}px`,
        left: 'auto',
        top: 'auto',
        pointerEvents: 'auto' as const,
        userSelect: isDragging ? ('none' as const) : undefined,
      };

  return {
    position,
    isDragging,
    wrapperStyle,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp: finishDrag,
    handlePointerCancel: finishDrag,
    consumeDragClick,
    resetPosition,
  };
}
