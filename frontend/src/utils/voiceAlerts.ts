export interface SpeechSynthesisLike {
  speaking: boolean;
  pending?: boolean;
  speak: (utterance: SpeechSynthesisUtterance) => void;
  cancel: () => void;
}

export interface VoiceAlertOptions {
  minIntervalMs?: number;
  samePhraseCooldownMs?: number;
  rate?: number;
  pitch?: number;
  synthesis?: SpeechSynthesisLike | null;
}

export class DriverVoiceAlertController {
  private readonly minIntervalMs: number;
  private readonly samePhraseCooldownMs: number;
  private readonly rate: number;
  private readonly pitch: number;
  private readonly injectedSynth: SpeechSynthesisLike | null | undefined;

  private enabled = true;
  private muted = false;
  private lastSpokenAt: number | null = null;
  private lastPhrase = '';
  private lastPhraseAt: number | null = null;

  constructor(options: VoiceAlertOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 3500;
    this.samePhraseCooldownMs = options.samePhraseCooldownMs ?? 6000;
    this.rate = options.rate ?? 1.05;
    this.pitch = options.pitch ?? 1.0;
    this.injectedSynth = options.synthesis;
  }

  private getSynth(): SpeechSynthesisLike | null {
    if (this.injectedSynth !== undefined) {
      return this.injectedSynth;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return null;
    }
    return window.speechSynthesis;
  }

  isSupported(): boolean {
    if (this.injectedSynth !== undefined) {
      return this.injectedSynth !== null;
    }
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) {
      this.stop();
    }
  }

  setMuted(value: boolean): void {
    this.muted = value;
    if (value) {
      this.stop();
    }
  }

  /** Must be called from a user gesture (Start Drive Mode click) to unlock audio cleanly. */
  unlockFromUserGesture(): boolean {
    const synth = this.getSynth();
    if (!synth) return false;
    try {
      synth.cancel();
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    const synth = this.getSynth();
    if (!synth) return;
    try {
      synth.cancel();
    } catch {
      // Ignore browser speech teardown exceptions
    }
  }

  reset(): void {
    this.stop();
    this.lastSpokenAt = null;
    this.lastPhrase = '';
    this.lastPhraseAt = null;
  }

  speak(
    phrase: string,
    options: { nowMs?: number; priority?: 'normal' | 'high' } = {}
  ): boolean {
    if (!this.enabled || this.muted || !phrase.trim()) {
      return false;
    }

    const synth = this.getSynth();
    if (!synth) {
      return false;
    }

    const nowMs = options.nowMs ?? Date.now();
    const priority = options.priority ?? 'normal';

    if (
      this.lastSpokenAt !== null &&
      nowMs - this.lastSpokenAt < this.minIntervalMs
    ) {
      return false;
    }

    if (
      phrase === this.lastPhrase &&
      this.lastPhraseAt !== null &&
      nowMs - this.lastPhraseAt < this.samePhraseCooldownMs
    ) {
      return false;
    }

    if (synth.speaking || synth.pending) {
      if (priority === 'high') {
        try {
          synth.cancel();
        } catch {
          return false;
        }
      } else {
        return false;
      }
    }

    try {
      const utterance =
        typeof SpeechSynthesisUtterance !== 'undefined'
          ? new SpeechSynthesisUtterance(phrase)
          : ({ text: phrase, rate: this.rate, pitch: this.pitch } as unknown as SpeechSynthesisUtterance);

      utterance.rate = this.rate;
      utterance.pitch = this.pitch;
      utterance.volume = 1.0;

      synth.speak(utterance);
      this.lastSpokenAt = nowMs;
      this.lastPhrase = phrase;
      this.lastPhraseAt = nowMs;
      return true;
    } catch {
      return false;
    }
  }
}
