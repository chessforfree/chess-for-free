import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInteractionPauseController } from './interactionPause';

describe('createInteractionPauseController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pauses immediately during touch or scroll and resumes only after idle delay', () => {
    const changes: boolean[] = [];
    const ctrl = createInteractionPauseController({
      idleMs: 2500,
      onPausedChange: (p) => changes.push(p),
    });

    // Touch down stays paused even past 2500ms until touch ends + idle elapses
    ctrl.notifyTouchStart();
    expect(ctrl.isPaused()).toBe(true);
    expect(changes).toEqual([true]);

    vi.advanceTimersByTime(4000);
    expect(ctrl.isPaused()).toBe(true);

    ctrl.notifyTouchEnd();
    vi.advanceTimersByTime(2000);
    expect(ctrl.isPaused()).toBe(true);

    // Another scroll resets the idle timer
    ctrl.notifyActivity();
    vi.advanceTimersByTime(2000);
    expect(ctrl.isPaused()).toBe(true);

    vi.advanceTimersByTime(500);
    expect(ctrl.isPaused()).toBe(false);
    expect(changes).toEqual([true, false]);

    ctrl.dispose();
  });
});
