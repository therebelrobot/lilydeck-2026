/**
 * Core music theory types for the Lilydeck chord engine.
 */

// ── Base chord quality ──────────────────────────────────────
/**
 * The four pad-selectable base chord qualities, plus 'aug' which
 * is only set programmatically by Key Mode diatonic resolution.
 */
export type BaseQuality = 'major' | 'minor' | 'sus' | 'dim' | 'aug'

// ── Chord modifiers ─────────────────────────────────────────
/**
 * Extension modifiers that layer on top of a base quality.
 * Each field is independently togglable via modifier pads.
 */
export interface ChordModifiers {
  sixth: boolean       // adds major 6th (interval 9)
  minorSeventh: boolean // adds minor 7th (interval 10)
  majorSeventh: boolean // adds major 7th (interval 11)
  ninth: boolean        // adds major 9th (interval 14)
}

export function createDefaultModifiers(): ChordModifiers {
  return {
    sixth: false,
    minorSeventh: false,
    majorSeventh: false,
    ninth: false,
  }
}

// ── Base quality interval map ───────────────────────────────
export const BASE_INTERVALS: Record<BaseQuality, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  sus: [0, 5, 7],   // sus4 by default
  dim: [0, 3, 6],
  aug: [0, 4, 8],
}

// ── Modifier interval values ────────────────────────────────
export const MODIFIER_INTERVALS = {
  sixth: 9,
  minorSeventh: 10,
  majorSeventh: 11,
  ninth: 14,
} as const

// ── Chord density levels ────────────────────────────────────
/**
 * Density controls octave spread/doubling of the chord voicing.
 * Levels 0–1 thin the base chord (fewer notes);
 * level 2 is the standard triad (default);
 * levels 3–5 thicken the voicing by doubling chord tones up an octave.
 */
export const DENSITY_LABELS = [
  'Root only',       // 0
  'Power chord',     // 1
  'Triad',           // 2
  'Octave root',     // 3
  'Octave root+5th', // 4
  'Full spread',     // 5
] as const

export const DENSITY_MIN = 0
export const DENSITY_MAX = 5
export const DENSITY_DEFAULT = 2

// ── Pad action types ────────────────────────────────────────
/** Pad group in device profile */
export type PadGroup = 'base' | 'modifier'

/** Pad action types */
export type BasePadAction = BaseQuality
export type ModifierPadAction = 'sixth' | 'minorSeventh' | 'majorSeventh' | 'ninth'
export type PadAction = BasePadAction | ModifierPadAction

// ── Note names ──────────────────────────────────────────────
export const NOTE_NAMES = [
  'C', 'C#', 'D', 'D#', 'E', 'F',
  'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const

export type NoteName = (typeof NOTE_NAMES)[number]

export function midiToNoteName(midi: number): NoteName {
  return NOTE_NAMES[midi % 12]
}

export function midiToOctave(midi: number): number {
  return Math.floor(midi / 12) - 1
}

export function midiToLabel(midi: number): string {
  return `${midiToNoteName(midi)}${midiToOctave(midi)}`
}

// ── Chord definitions ───────────────────────────────────────
// Intervals are semitones above the root
export interface ChordTemplate {
  name: string
  short: string
  intervals: number[]
}

/**
 * Named chord templates used by scale chord qualities and
 * for reference/display purposes.
 */
export const CHORD_TEMPLATES: Record<string, ChordTemplate> = {
  major: { name: 'Major', short: '', intervals: [0, 4, 7] },
  minor: { name: 'Minor', short: 'm', intervals: [0, 3, 7] },
  dom7: { name: 'Dominant 7', short: '7', intervals: [0, 4, 7, 10] },
  maj7: { name: 'Major 7', short: 'maj7', intervals: [0, 4, 7, 11] },
  min7: { name: 'Minor 7', short: 'm7', intervals: [0, 3, 7, 10] },
  dim: { name: 'Diminished', short: 'dim', intervals: [0, 3, 6] },
  aug: { name: 'Augmented', short: 'aug', intervals: [0, 4, 8] },
  sus2: { name: 'Suspended 2', short: 'sus2', intervals: [0, 2, 7] },
  sus4: { name: 'Suspended 4', short: 'sus4', intervals: [0, 5, 7] },
  min9: { name: 'Minor 9', short: 'm9', intervals: [0, 3, 7, 10, 14] },
  maj9: { name: 'Major 9', short: 'maj9', intervals: [0, 4, 7, 11, 14] },
  dom9: { name: 'Dominant 9', short: '9', intervals: [0, 4, 7, 10, 14] },
  add9: { name: 'Add 9', short: 'add9', intervals: [0, 4, 7, 14] },
  dim7: { name: 'Diminished 7', short: 'dim7', intervals: [0, 3, 6, 9] },
  min7b5: { name: 'Half-diminished', short: 'ø7', intervals: [0, 3, 6, 10] },
  dom7s9: { name: '7#9 (Hendrix)', short: '7#9', intervals: [0, 4, 7, 10, 15] },
}

// ── Scale definitions ───────────────────────────────────────
export interface ScaleDefinition {
  name: string
  intervals: number[] // semitones from root
  // chord quality for each scale degree (keys into CHORD_TEMPLATES)
  chordQualities: string[]
}

export const SCALES: Record<string, ScaleDefinition> = {
  major: {
    name: 'Major (Ionian)',
    intervals: [0, 2, 4, 5, 7, 9, 11],
    chordQualities: ['major', 'minor', 'minor', 'major', 'dom7', 'minor', 'dim'],
  },
  naturalMinor: {
    name: 'Natural Minor (Aeolian)',
    intervals: [0, 2, 3, 5, 7, 8, 10],
    chordQualities: ['minor', 'dim', 'major', 'minor', 'minor', 'major', 'dom7'],
  },
  harmonicMinor: {
    name: 'Harmonic Minor',
    intervals: [0, 2, 3, 5, 7, 8, 11],
    chordQualities: ['minor', 'dim', 'aug', 'minor', 'major', 'major', 'dim7'],
  },
  dorian: {
    name: 'Dorian',
    intervals: [0, 2, 3, 5, 7, 9, 10],
    chordQualities: ['minor', 'minor', 'major', 'dom7', 'minor', 'dim', 'major'],
  },
  mixolydian: {
    name: 'Mixolydian',
    intervals: [0, 2, 4, 5, 7, 9, 10],
    chordQualities: ['dom7', 'minor', 'dim', 'major', 'minor', 'minor', 'major'],
  },
  pentatonicMajor: {
    name: 'Pentatonic Major',
    intervals: [0, 2, 4, 7, 9],
    chordQualities: ['major', 'minor', 'minor', 'major', 'minor'],
  },
}

// ── Performance modes ───────────────────────────────────────
export type PerformanceMode = 'held' | 'arp' | 'strum' | 'harp' | 'pattern'

export type ArpDirection = 'up' | 'down' | 'updown' | 'random'

export interface ArpConfig {
  direction: ArpDirection
  /** BPM for arp rate */
  bpm: number
  /** Subdivisions: 1 = quarter, 2 = eighth, 4 = sixteenth */
  subdivision: number
  /** Number of octaves to span */
  octaves: number
}

export interface StrumConfig {
  /** Milliseconds between each note in the strum */
  spreadMs: number
  /** Direction of strum */
  direction: 'up' | 'down'
  /** Velocity curve falloff (0-1, higher = more decay) */
  velocityDecay: number
}

// ── MIDI channels (0-indexed internally, displayed 1-indexed) ──
export const MIDI_CHANNELS = {
  chord: 0,       // Channel 1: chord voicing
  performance: 1, // Channel 2: arp/strum/pattern output
  bass: 2,        // Channel 3: bass root note
} as const

// ── Engine state ────────────────────────────────────────────
export interface EngineState {
  /** Currently held root note (MIDI number), null if no key held */
  currentRoot: number | null
  /** Display string for current chord type (e.g. "Major", "m7", "sus4") */
  chordType: string
  /** Active base chord quality. null means default (major). */
  baseQuality: BaseQuality | null
  /** Active chord extension modifiers */
  modifiers: ChordModifiers
  /** Key mode: lock to diatonic chords in a key */
  keyMode: {
    enabled: boolean
    /** Root of the key (0-11, C=0) */
    root: number
    /** Scale type key */
    scale: string
  }
  /** Voicing inversion offset (0 = root position) */
  voicingOffset: number
  /** Performance mode */
  performanceMode: PerformanceMode
  /** Arp settings */
  arp: ArpConfig
  /** Strum settings */
  strum: StrumConfig
  /** Chord density level (0-5, default 2 = triad) */
  chordDensity: number
  /** Whether bass note is enabled */
  bassEnabled: boolean
  /** Currently sounding MIDI notes (for note-off tracking) */
  activeNotes: Map<number, number> // note -> channel
}

export function createDefaultState(): EngineState {
  return {
    currentRoot: null,
    chordType: 'Major',
    baseQuality: null,           // null = default Major
    modifiers: createDefaultModifiers(),
    keyMode: {
      enabled: false,
      root: 0, // C
      scale: 'major',
    },
    voicingOffset: 0,
    performanceMode: 'held',
    arp: {
      direction: 'up',
      bpm: 120,
      subdivision: 2,
      octaves: 1,
    },
    strum: {
      spreadMs: 25,
      direction: 'down',
      velocityDecay: 0.15,
    },
    chordDensity: DENSITY_DEFAULT,
    bassEnabled: true,
    activeNotes: new Map(),
  }
}
