export type ScaleId = 'pentatonic' | 'lydian' | 'hirajoshi' | 'minor';

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const SCALES: Record<ScaleId, readonly number[]> = {
  // C4 major pentatonic spanning ~2.5 octaves (13 notes)
  pentatonic: [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88],
  // C4 lydian spanning 2 octaves (15 notes)
  lydian: [60, 62, 64, 66, 67, 69, 71, 72, 74, 76, 78, 79, 81, 83, 84],
  // C4 Hirajoshi (Japanese pentatonic) spanning ~2.5 octaves (13 notes)
  hirajoshi: [60, 62, 63, 67, 68, 72, 74, 75, 79, 80, 84, 86, 87],
  // C4 natural minor spanning 2 octaves (15 notes)
  minor: [60, 62, 63, 65, 67, 68, 70, 72, 74, 75, 77, 79, 80, 82, 84],
};

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToLabel(midi: number): string {
  const rounded = Math.round(midi);
  const note = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${note}${octave}`;
}

export function noteForIndex(
  scaleId: ScaleId,
  index: number
): { freq: number; label: string; midi: number } {
  const notes = SCALES[scaleId];
  const len = notes.length;
  const wrapped = ((Math.trunc(index) % len) + len) % len;
  const midi = notes[wrapped];
  return {
    midi,
    freq: midiToFreq(midi),
    label: midiToLabel(midi),
  };
}

export function panFromWorldX(x: number, halfWidth = 10): number {
  if (halfWidth <= 0) return 0;
  const normalized = x / halfWidth;
  return Math.max(-0.85, Math.min(0.85, normalized));
}

export const MIN_IMPACT_SPEED = 0.85;

export function velocityToGain(speed: number): number {
  if (!Number.isFinite(speed) || speed < MIN_IMPACT_SPEED) {
    return 0;
  }
  const normalized = Math.min(1, (speed - MIN_IMPACT_SPEED) / (18 - MIN_IMPACT_SPEED));
  // Smooth ease-out curve so light taps are clearly audible without harshness
  return Math.min(1, Math.pow(normalized, 0.72) * 0.92 + 0.08);
}

export class CollisionCooldownTracker {
  private readonly lastTriggerByPair = new Map<string, number>();
  private cleanupCounter = 0;

  shouldTrigger(
    idA: number,
    idB: number,
    speed: number,
    nowMs: number,
    cooldownMs = 45
  ): boolean {
    if (!Number.isFinite(speed) || speed < MIN_IMPACT_SPEED) {
      return false;
    }

    const lo = idA < idB ? idA : idB;
    const hi = idA < idB ? idB : idA;
    const key = `${lo}:${hi}`;

    const prev = this.lastTriggerByPair.get(key);
    if (prev !== undefined && nowMs - prev < cooldownMs) {
      return false;
    }

    this.lastTriggerByPair.set(key, nowMs);

    this.cleanupCounter += 1;
    if (this.cleanupCounter >= 120) {
      this.cleanupCounter = 0;
      this.pruneStale(nowMs, Math.max(cooldownMs * 10, 1000));
    }

    return true;
  }

  pruneStale(nowMs: number, maxAgeMs: number): void {
    for (const [key, timestamp] of this.lastTriggerByPair) {
      if (nowMs - timestamp > maxAgeMs) {
        this.lastTriggerByPair.delete(key);
      }
    }
  }

  clear(): void {
    this.lastTriggerByPair.clear();
  }
}
