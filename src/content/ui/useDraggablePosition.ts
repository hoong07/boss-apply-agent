import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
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
  const expandedRef = useRef(expanded);
  const dragStateRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const windowCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  const cleanupDragSession = useCallback((saveIfDragged: boolean) => {
    if (windowCleanupRef.current) {
      windowCleanupRef.current();
      windowCleanupRef.current = null;
    }

    const state = dragStateRef.current;
    if (!state) {
      return;
    }

    if (typeof state.target.releasePointerCapture === 'function') {
      try {
        if (state.target.hasPointerCapture?.(state.pointerId)) {
          state.target.releasePointerCapture(state.pointerId);
        }
      } catch {
        // Ignore synthetic pointer capture release errors
      }
    }

    const didDrag = state.dragging;
    dragStateRef.current = null;
    setIsDragging(false);

    if (saveIfDragged && didDrag && positionRef.current && positionRepo) {
      void positionRepo.save(positionRef.current);
    }
  }, [positionRepo]);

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
        measureElement(containerRef.current, expandedRef.current),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    });
    return () => {
      cancelled = true;
    };
  }, [positionRepo, containerRef]);

  // Re-clamp when expanding/collapsing or changing visibility; cancel active drag if hidden
  useEffect(() => {
    if (!visible) {
      cleanupDragSession(false);
      return;
    }
    if (!positionRef.current) {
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
  }, [expanded, visible, containerRef, cleanupDragSession]);

  // Re-clamp on browser window resize
  useEffect(() => {
    const handleResize = () => {
      if (!positionRef.current) {
        return;
      }
      const clamped = clampPanelPosition(
        positionRef.current,
        measureElement(containerRef.current, expandedRef.current),
        getViewportSize(),
        PANEL_SAFE_MARGIN,
      );
      positionRef.current = clamped;
      setPosition(clamped);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [containerRef]);

  // Always detach window listeners & reset drag state on unmount
  useEffect(() => {
    return () => {
      cleanupDragSession(false);
    };
  }, [cleanupDragSession]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, options?: { ignoreInteractive?: boolean }) => {
      if (event.button !== 0) {
        return;
      }
      if (options?.ignoreInteractive) {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('button, input, select, textarea, a, [role="switch"]')) {
          return;
        }
      }

      const el = containerRef.current;
      if (!el) {
        return;
      }

      // Prevent native text selection / drag-and-drop during the initial <4px movement
      event.preventDefault();

      cleanupDragSession(false);

      const rect = el.getBoundingClientRect();
      const targetEl = event.currentTarget;
      const pointerId = event.pointerId;
      suppressClickRef.current = false;

      dragStateRef.current = {
        pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        dragging: false,
        target: targetEl,
      };

      const onWindowPointerMove = (moveEvent: PointerEvent) => {
        const state = dragStateRef.current;
        if (!state || state.pointerId !== moveEvent.pointerId) {
          return;
        }

        const dx = moveEvent.clientX - state.startX;
        const dy = moveEvent.clientY - state.startY;

        if (!state.dragging) {
          if (!isDragGesture(dx, dy, DRAG_THRESHOLD_PX)) {
            return;
          }
          state.dragging = true;
          suppressClickRef.current = true;
          setIsDragging(true);
        }

        moveEvent.preventDefault();
        moveEvent.stopPropagation();

        const clamped = clampPanelPosition(
          {
            left: state.originLeft + dx,
            top: state.originTop + dy,
          },
          measureElement(containerRef.current, expandedRef.current),
          getViewportSize(),
          PANEL_SAFE_MARGIN,
        );
        positionRef.current = clamped;
        setPosition(clamped);
      };

      const onWindowPointerUp = (upEvent: PointerEvent) => {
        const state = dragStateRef.current;
        if (!state || state.pointerId !== upEvent.pointerId) {
          return;
        }
        const didDrag = state.dragging;
        cleanupDragSession(true);
        if (didDrag) {
          upEvent.preventDefault();
          upEvent.stopPropagation();
        }
      };

      const onWindowPointerCancel = (cancelEvent: PointerEvent) => {
        const state = dragStateRef.current;
        if (!state || state.pointerId !== cancelEvent.pointerId) {
          return;
        }
        cleanupDragSession(false);
      };

      const onWindowBlur = () => {
        cleanupDragSession(false);
      };

      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
      window.addEventListener('blur', onWindowBlur);

      windowCleanupRef.current = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
        window.removeEventListener('blur', onWindowBlur);
      };

      // Optional capture enhancement for dragging beyond the browser viewport; window listeners act as primary fallback
      if (typeof targetEl.setPointerCapture === 'function') {
        try {
          targetEl.setPointerCapture(pointerId);
        } catch {
          // Safe to ignore: window-level pointer listeners handle movement & release
        }
      }
    },
    [containerRef, cleanupDragSession],
  );

  const consumeDragClick = useCallback(() => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return true;
    }
    return false;
  }, []);

  const resetPosition = useCallback(async () => {
    cleanupDragSession(false);
    positionRef.current = null;
    setPosition(null);
    if (positionRepo) {
      await positionRepo.clear();
    }
  }, [positionRepo, cleanupDragSession]);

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
    consumeDragClick,
    resetPosition,
  };
}
