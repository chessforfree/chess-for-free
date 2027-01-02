import { describe, expect, it, vi } from 'vitest';
import {
  SpeechVoiceController,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
} from './voice';

function createMockSynthesis(initialVoices: SpeechSynthesisVoice[]) {
  let voices = initialVoices;
  const listeners = new Set<() => void>();
  const spoken: SpeechUtteranceLike[] = [];
  let cancelCount = 0;

  const synth: SpeechSynthesisLike = {
    getVoices: () => voices,
    speak: (utt) => {
      spoken.push(utt);
    },
    cancel: () => {
      cancelCount += 1;
    },
    addEventListener: (_type, fn) => {
      listeners.add(fn);
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn);
    },
  };

  return {
    synth,
    spoken,
    getCancelCount: () => cancelCount,
    triggerVoicesChanged: (nextVoices: SpeechSynthesisVoice[]) => {
      voices = nextVoices;
      for (const fn of listeners) {
        fn();
      }
    },
  };
}

function makeUtterance(text: string): SpeechUtteranceLike {
  return {
    text,
    lang: '',
    rate: 1,
    pitch: 1,
    voice: null,
    onstart: null,
    onend: null,
    onerror: null,
  };
}

describe('SpeechVoiceController (Android late voiceschanged + latest-only speech)', () => {
  it('waits for voiceschanged before marking voice available or unavailable', () => {
    const onAvailabilityChange = vi.fn();
    const mock = createMockSynthesis([]);

    const voice = new SpeechVoiceController({
      synthesis: mock.synth,
      createUtterance: makeUtterance,
      onAvailabilityChange,
    });

    // Empty initial getVoices() on Android MUST remain pending, not unavailable!
    expect(voice.getAvailability()).toBe('pending');
    expect(onAvailabilityChange).not.toHaveBeenCalledWith('unavailable');

    // Late voiceschanged with voices marks available
    mock.triggerVoicesChanged([
      { lang: 'en-US', name: 'Android English', localService: true } as SpeechSynthesisVoice,
    ]);
    expect(voice.getAvailability()).toBe('available');
    expect(onAvailabilityChange).toHaveBeenCalledWith('available');
    voice.dispose();

    // If voiceschanged arrives with empty list, THEN it marks unavailable
    const emptyMock = createMockSynthesis([]);
    const onChange2 = vi.fn();
    const voice2 = new SpeechVoiceController({
      synthesis: emptyMock.synth,
      createUtterance: makeUtterance,
      onAvailabilityChange: onChange2,
    });
    expect(voice2.getAvailability()).toBe('pending');
    emptyMock.triggerVoicesChanged([]);
    expect(voice2.getAvailability()).toBe('unavailable');
    expect(onChange2).toHaveBeenCalledWith('unavailable');
    voice2.dispose();
  });

  it('cancels older speech before speaking the latest move and ignores superseded errors', () => {
    const mock = createMockSynthesis([
      { lang: 'en-US', name: 'English', localService: true } as SpeechSynthesisVoice,
    ]);
    const voice = new SpeechVoiceController({
      synthesis: mock.synth,
      createUtterance: makeUtterance,
    });

    voice.speak('Move 1 commentary');
    expect(mock.getCancelCount()).toBe(1);
    expect(mock.spoken).toHaveLength(1);
    const firstUtterance = mock.spoken[0]!;

    voice.speak('Move 2 commentary');
    expect(mock.getCancelCount()).toBe(2);
    expect(mock.spoken).toHaveLength(2);
    expect(mock.spoken[1]!.text).toBe('Move 2 commentary');

    // Chrome/Android fires 'interrupted' on superseded firstUtterance; must not mark unavailable!
    firstUtterance.onerror?.({ error: 'synthesis-unavailable' });
    expect(voice.getAvailability()).toBe('available');

    // Muting cancels active speech cleanly
    voice.cancel();
    expect(mock.getCancelCount()).toBe(3);
    voice.dispose();
  });

  it('degrades gracefully when SpeechSynthesis API is absent', () => {
    const voice = new SpeechVoiceController({
      synthesis: null,
    });
    expect(voice.getAvailability()).toBe('unavailable');
    expect(() => voice.speak('Hello')).not.toThrow();
    expect(() => voice.cancel()).not.toThrow();
    voice.dispose();
  });
});
