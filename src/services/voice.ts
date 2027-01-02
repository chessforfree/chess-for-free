export type VoiceAvailability = 'pending' | 'available' | 'unavailable';

export interface SpeechUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice: SpeechSynthesisVoice | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event?: { readonly error?: string }) => void) | null;
}

export interface SpeechSynthesisLike {
  getVoices(): SpeechSynthesisVoice[];
  speak(utterance: SpeechUtteranceLike): void;
  cancel(): void;
  addEventListener?: (type: 'voiceschanged', listener: () => void) => void;
  removeEventListener?: (type: 'voiceschanged', listener: () => void) => void;
  onvoiceschanged?: (() => void) | null;
}

export interface VoiceServiceOptions {
  readonly synthesis?: SpeechSynthesisLike | null;
  readonly createUtterance?: (text: string) => SpeechUtteranceLike;
  readonly onAvailabilityChange?: (availability: VoiceAvailability) => void;
}

function getDefaultSynthesis(): SpeechSynthesisLike | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  return window.speechSynthesis as unknown as SpeechSynthesisLike;
}

function defaultCreateUtterance(text: string): SpeechUtteranceLike {
  return new SpeechSynthesisUtterance(text) as unknown as SpeechUtteranceLike;
}

function canUseDefaultUtteranceCtor(): boolean {
  return typeof SpeechSynthesisUtterance !== 'undefined';
}

export class SpeechVoiceController {
  private readonly synth: SpeechSynthesisLike | null;
  private readonly createUtterance: ((text: string) => SpeechUtteranceLike) | null;
  private readonly onAvailabilityChange?: (availability: VoiceAvailability) => void;

  private availability: VoiceAvailability;
  private speechEpoch = 0;
  private disposed = false;
  private readonly handleVoicesChanged: () => void;

  constructor(options: VoiceServiceOptions = {}) {
    this.synth =
      options.synthesis !== undefined ? options.synthesis : getDefaultSynthesis();
    this.createUtterance =
      options.createUtterance ??
      (canUseDefaultUtteranceCtor() ? defaultCreateUtterance : null);
    this.onAvailabilityChange = options.onAvailabilityChange;

    this.handleVoicesChanged = () => {
      if (this.disposed || !this.synth) return;
      const voices = this.safeGetVoices();
      if (voices.length > 0) {
        this.setAvailability('available');
      } else {
        // voiceschanged explicitly fired with empty list -> truly unavailable
        this.setAvailability('unavailable');
      }
    };

    if (!this.synth || !this.createUtterance) {
      this.availability = 'unavailable';
    } else {
      const initialVoices = this.safeGetVoices();
      if (initialVoices.length > 0) {
        this.availability = 'available';
      } else {
        // Wait for voiceschanged (critical on Android where getVoices() loads lazily)
        this.availability = 'pending';
        if (typeof this.synth.addEventListener === 'function') {
          this.synth.addEventListener('voiceschanged', this.handleVoicesChanged);
        } else {
          this.synth.onvoiceschanged = this.handleVoicesChanged;
        }
      }
    }
  }

  getAvailability(): VoiceAvailability {
    return this.availability;
  }

  private safeGetVoices(): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    try {
      return this.synth.getVoices() ?? [];
    } catch {
      return [];
    }
  }

  private setAvailability(next: VoiceAvailability): void {
    if (this.availability === next) return;
    this.availability = next;
    this.onAvailabilityChange?.(next);
  }

  /**
   * Speaks only the latest text, immediately cancelling any older speech.
   */
  speak(text: string): void {
    if (this.disposed) return;
    const trimmed = text.trim();
    this.cancel();

    if (
      !trimmed ||
      !this.synth ||
      !this.createUtterance ||
      this.availability === 'unavailable'
    ) {
      return;
    }

    const epoch = this.speechEpoch;
    try {
      const utterance = this.createUtterance(trimmed);
      utterance.lang = 'en-US';
      utterance.rate = 1.02;
      utterance.pitch = 1.0;

      const voices = this.safeGetVoices();
      if (voices.length > 0) {
        const preferred =
          voices.find((v) => v.lang.toLowerCase().startsWith('en') && v.localService) ??
          voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
          voices[0] ??
          null;
        if (preferred) {
          utterance.voice = preferred;
        }
      }

      utterance.onstart = () => {
        if (this.disposed || epoch !== this.speechEpoch) return;
        this.setAvailability('available');
      };

      utterance.onerror = (event) => {
        if (this.disposed || epoch !== this.speechEpoch) {
          return; // Ignore 'canceled'/'interrupted' triggered by superseding speak() or cancel()
        }
        const errCode = event?.error;
        if (
          errCode === 'synthesis-unavailable' ||
          errCode === 'language-unavailable' ||
          errCode === 'audio-hardware'
        ) {
          this.setAvailability('unavailable');
        }
      };

      this.synth.speak(utterance);
    } catch {
      this.setAvailability('unavailable');
    }
  }

  cancel(): void {
    this.speechEpoch += 1;
    if (!this.synth) return;
    try {
      this.synth.cancel();
    } catch {
      // Ignore cancel errors
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancel();
    this.disposed = true;
    if (this.synth) {
      if (typeof this.synth.removeEventListener === 'function') {
        this.synth.removeEventListener('voiceschanged', this.handleVoicesChanged);
      } else if (this.synth.onvoiceschanged === this.handleVoicesChanged) {
        this.synth.onvoiceschanged = null;
      }
    }
  }
}
