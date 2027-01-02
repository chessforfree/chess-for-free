export const INTERACTION_IDLE_RESUME_MS = 2500;

export interface InteractionPauseController {
  notifyActivity(): void;
  notifyTouchStart(): void;
  notifyTouchEnd(): void;
  setTouching(isTouching: boolean): void;
  isPaused(): boolean;
  dispose(): void;
}

/**
 * Tracks active touch/scroll interaction so the background analysis queue
 * immediately pauses during scrolling/tapping and resumes after idleMs.
 */
export function createInteractionPauseController(params: {
  readonly onPausedChange: (paused: boolean) => void;
  readonly idleMs?: number;
}): InteractionPauseController {
  const idleMs = params.idleMs ?? INTERACTION_IDLE_RESUME_MS;
  let activeTouches = 0;
  let paused = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const setPaused = (next: boolean) => {
    if (disposed || paused === next) return;
    paused = next;
    params.onPausedChange(next);
  };

  const clearTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const scheduleIdleResume = () => {
    clearTimer();
    if (disposed || activeTouches > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!disposed && activeTouches === 0) {
        setPaused(false);
      }
    }, idleMs);
  };

  return {
    notifyActivity() {
      if (disposed) return;
      setPaused(true);
      scheduleIdleResume();
    },
    notifyTouchStart() {
      if (disposed) return;
      activeTouches += 1;
      clearTimer();
      setPaused(true);
    },
    notifyTouchEnd() {
      if (disposed) return;
      activeTouches = Math.max(0, activeTouches - 1);
      scheduleIdleResume();
    },
    setTouching(isTouching: boolean) {
      if (disposed) return;
      if (isTouching) {
        activeTouches = Math.max(1, activeTouches);
        clearTimer();
        setPaused(true);
      } else {
        activeTouches = 0;
        scheduleIdleResume();
      }
    },
    isPaused() {
      return paused;
    },
    dispose() {
      disposed = true;
      activeTouches = 0;
      clearTimer();
    },
  };
}
