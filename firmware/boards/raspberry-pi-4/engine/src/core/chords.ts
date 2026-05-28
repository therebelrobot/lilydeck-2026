/**
 * Chord builder: given a root note, chord type, and voicing offset,
 * produce the MIDI notes to play.
 *
 * This is the heart of the engine — pure functions, easily testable.
 */

import {
  BASE_INTERVALS,
  MODIFIER_INTERVALS,
  SCALES,
  DENSITY_DEFAULT,
  type BaseQuality,
  type ChordModifiers,
  type EngineState,
  midiToNoteName,
} from './types.js'

export interface ChordResult {
  /** Display name like "Cmaj7" */
  name: string
  /** MIDI notes for the chord voicing */
  notes: number[]
  /** Bass note (root, potentially octave-shifted down) */
  bassNote: number
  /** Resolved intervals from root in semitones */
  intervals: number[]
  /** Display suffix (e.g. "m7", "maj7") */
  displaySuffix: string
}

// ── Resolved chord from composable base + modifiers ─────────
export interface ResolvedChord {
  /** Intervals from root in semitones, sorted ascending */
  intervals: number[]
  /** Display name suffix (e.g. 'm7', 'maj7', 'ø7', '6/9') */
  displaySuffix: string
}

// ── Display suffix lookup for base qualities with no modifiers ──
const BASE_SUFFIX: Record<BaseQuality, string> = {
  major: '',
  minor: 'm',
  sus: 'sus4',
  dim: 'dim',
  aug: 'aug',
}

/**
 * Resolve the current base quality + modifiers + density into a concrete
 * set of intervals and a display name.
 *
 * Density controls octave spread/doubling:
 *   0 = root only, 1 = power chord (root + 5th), 2 = triad (default),
 *   3 = triad + root doubled up octave, 4 = root + 5th doubled up octave,
 *   5 = full spread (all chord tones doubled up octave).
 *
 * Flow: base intervals → thin by density → add modifiers → dedupe/sort
 *       → thicken by density (octave doublings) → final intervals.
 */
export function resolveChord(
  base: BaseQuality | null,
  modifiers: ChordModifiers,
  density: number = DENSITY_DEFAULT,
): ResolvedChord {
  const quality: BaseQuality = base ?? 'major'
  const baseIntervals = BASE_INTERVALS[quality]

  // ── Step 1: Thin base intervals by density ──
  let thinned: number[]
  if (density <= 0) {
    // Root only from base
    thinned = [0]
  } else if (density === 1) {
    // Power chord: root + 5th from base (3rd element is the 5th
    // for most qualities; fall back to 7 semitones for safety)
    const fifth = baseIntervals.length >= 3 ? baseIntervals[2] : 7
    thinned = [0, fifth]
  } else {
    // Density >= 2: keep all base intervals
    thinned = [...baseIntervals]
  }

  // ── Step 2: Add modifier intervals (always applied regardless of density) ──
  if (modifiers.sixth) {
    thinned.push(MODIFIER_INTERVALS.sixth) // 9
  }

  // m7 and M7 are mutually exclusive (enforced at toggle time,
  // but double-check here — M7 wins if both somehow set)
  if (modifiers.majorSeventh) {
    thinned.push(MODIFIER_INTERVALS.majorSeventh) // 11
  } else if (modifiers.minorSeventh) {
    thinned.push(MODIFIER_INTERVALS.minorSeventh) // 10
  }

  if (modifiers.ninth) {
    thinned.push(MODIFIER_INTERVALS.ninth) // 14

    // 9th implies a 7th if no 7th or 6th is explicitly active
    if (!modifiers.minorSeventh && !modifiers.majorSeventh && !modifiers.sixth) {
      thinned.push(MODIFIER_INTERVALS.minorSeventh) // implied m7
    }
  }

  // ── Step 3: Deduplicate and sort ──
  const coreIntervals = [...new Set(thinned)].sort((a, b) => a - b)

  // ── Step 4: Thicken by density (octave doublings) ──
  const intervals = [...coreIntervals]
  if (density >= 3) {
    // Double the root up one octave (+12)
    intervals.push(0 + 12)
  }
  if (density >= 4) {
    // Double the 5th up one octave (+12)
    // Use the 5th from the base intervals (3rd element), fall back to 7
    const fifth = baseIntervals.length >= 3 ? baseIntervals[2] : 7
    intervals.push(fifth + 12)
  }
  if (density >= 5) {
    // Double ALL core chord tones up one octave
    // (root and 5th already added at density 3–4, add the rest)
    const fifth = baseIntervals.length >= 3 ? baseIntervals[2] : 7
    for (const interval of coreIntervals) {
      if (interval !== 0 && interval !== fifth) {
        intervals.push(interval + 12)
      }
    }
  }

  // Final deduplicate and sort
  const uniqueIntervals = [...new Set(intervals)].sort((a, b) => a - b)

  // ── Step 5: Generate display suffix ──
  const displaySuffix = buildDisplaySuffix(quality, modifiers)

  return {
    intervals: uniqueIntervals,
    displaySuffix,
  }
}

/**
 * Build the display suffix for a chord based on its base quality
 * and active modifiers.
 *
 * Examples: '', 'm', '7', 'maj7', 'm7', 'ø7', 'dim7', '6/9', 'm9'
 */
function buildDisplaySuffix(
  quality: BaseQuality,
  modifiers: ChordModifiers,
): string {
  const has6 = modifiers.sixth
  const hasM7 = modifiers.majorSeventh
  const hasm7 = modifiers.minorSeventh
  const has9 = modifiers.ninth

  // ── No modifiers ──
  if (!has6 && !hasM7 && !hasm7 && !has9) {
    return BASE_SUFFIX[quality]
  }

  // ── Special named chords ──
  // These are conventional names that override the generic pattern
  if (quality === 'dim' && hasm7 && !has9 && !has6) return 'ø7'
  if (quality === 'dim' && !hasm7 && !hasM7 && !has9 && has6) return 'dim7' // enharmonic dim6 = dim7
  if (quality === 'major' && has6 && has9 && !hasm7 && !hasM7) return '6/9'
  if (quality === 'minor' && has6 && has9 && !hasm7 && !hasM7) return 'm6/9'

  // ── Generic pattern: baseShort + extension ──
  let suffix = BASE_SUFFIX[quality]

  if (has6) suffix += '6'
  if (hasM7) {
    suffix += 'maj7'
  } else if (hasm7) {
    // For major base, m7 = "7" (dominant convention)
    suffix += quality === 'major' ? '7' : '7'
  }
  if (has9) {
    // If 9 with a 7th, use "9" shorthand
    if (hasm7 || hasM7) {
      // Replace trailing "7" with "9" for common voicings
      suffix = suffix.replace(/7$/, '9')
      if (hasM7) suffix = suffix.replace(/maj9$/, 'maj9') // no-op but explicit
    } else if (has6) {
      // 6/9 handled above as special case; if we get here, append
      suffix += '/9'
    } else {
      // 9 alone implies m7, show as "9"
      suffix += '9'
    }
  }

  return suffix
}

/**
 * Snap a MIDI note to the nearest scale degree and return
 * the appropriate diatonic base quality.
 */
export function snapToKey(
  midiNote: number,
  keyRoot: number,
  scaleKey: string,
): { snappedNote: number; baseQuality: BaseQuality } {
  const scale = SCALES[scaleKey]
  if (!scale) {
    return { snappedNote: midiNote, baseQuality: 'major' }
  }

  const noteInOctave = midiNote % 12
  const keyRootMod = keyRoot % 12

  // Find the closest scale degree
  let bestDegree = 0
  let bestDistance = 12

  for (let i = 0; i < scale.intervals.length; i++) {
    const scalePitch = (keyRootMod + scale.intervals[i]) % 12
    const distance = Math.min(
      Math.abs(noteInOctave - scalePitch),
      12 - Math.abs(noteInOctave - scalePitch),
    )
    if (distance < bestDistance) {
      bestDistance = distance
      bestDegree = i
    }
  }

  const snappedPitch = (keyRootMod + scale.intervals[bestDegree]) % 12
  // Preserve the original octave
  const originalOctave = Math.floor(midiNote / 12)
  const snappedNote = originalOctave * 12 + snappedPitch

  // Map the scale's chord quality string to a BaseQuality
  const baseQuality = mapScaleQualityToBase(scale.chordQualities[bestDegree])

  return {
    snappedNote,
    baseQuality,
  }
}

/**
 * Map a scale chord quality string (e.g. 'dom7', 'min7', 'dim7')
 * to a BaseQuality. Key Mode only sets the base quality —
 * user-selected modifiers are preserved.
 */
function mapScaleQualityToBase(quality: string): BaseQuality {
  switch (quality) {
    case 'major':
    case 'dom7':
    case 'maj7':
    case 'dom9':
    case 'maj9':
    case 'add9':
    case 'dom7s9':
      return 'major'
    case 'minor':
    case 'min7':
    case 'min9':
      return 'minor'
    case 'dim':
    case 'dim7':
    case 'min7b5':
      return 'dim'
    case 'aug':
      return 'aug'
    case 'sus2':
    case 'sus4':
      return 'sus'
    default:
      return 'major'
  }
}

/**
 * Apply voicing inversion: rotate chord tones up by octave.
 *
 * offset=0: root position [C3, E3, G3]
 * offset=1: 1st inversion [E3, G3, C4]
 * offset=2: 2nd inversion [G3, C4, E4]
 * Negative offsets drop notes down an octave (drop voicings).
 */
export function applyInversion(notes: number[], offset: number): number[] {
  if (notes.length === 0 || offset === 0) return [...notes]

  const result = [...notes]
  const len = result.length

  if (offset > 0) {
    // Move bottom notes up by octave
    for (let i = 0; i < offset; i++) {
      const idx = i % len
      result[idx] += 12
    }
  } else {
    // Move top notes down by octave
    for (let i = 0; i < Math.abs(offset); i++) {
      const idx = len - 1 - (i % len)
      result[idx] -= 12
    }
  }

  // Sort so notes are in ascending pitch order
  result.sort((a, b) => a - b)
  return result
}

/**
 * Build a chord from the current engine state and a root MIDI note.
 *
 * Uses the composable base + modifiers system via resolveChord().
 */
export function buildChord(
  rootMidi: number,
  state: EngineState,
): ChordResult {
  let effectiveRoot = rootMidi
  let effectiveBase: BaseQuality = state.baseQuality ?? 'major'
  const effectiveModifiers: ChordModifiers = { ...state.modifiers }

  // Key mode: snap to scale and set diatonic quality
  if (state.keyMode.enabled) {
    const snapped = snapToKey(rootMidi, state.keyMode.root, state.keyMode.scale)
    // Quality-only snapping: the user's pressed note is always the chord root.
    // Key Mode only affects which chord quality is auto-selected based on the
    // nearest scale degree — it does NOT replace the root note.
    effectiveRoot = rootMidi
    effectiveBase = snapped.baseQuality
  }

  // Resolve intervals from base + modifiers + density
  const resolved = resolveChord(effectiveBase, effectiveModifiers, state.chordDensity)

  // Build raw chord notes from intervals
  let chordNotes = resolved.intervals.map((interval) => effectiveRoot + interval)

  // Apply voicing inversion
  chordNotes = applyInversion(chordNotes, state.voicingOffset)

  // Clamp to valid MIDI range and deduplicate
  chordNotes = chordNotes
    .map((n) => Math.max(0, Math.min(127, n)))
    .filter((n, i, arr) => arr.indexOf(n) === i)

  // Bass note: root dropped to a low octave
  const rootPitch = effectiveRoot % 12
  let bassNote = rootPitch + 36 // C2 region
  if (bassNote > effectiveRoot) {
    bassNote -= 12
  }
  bassNote = Math.max(24, Math.min(48, bassNote)) // keep bass in C1-C3

  // Display name
  const name = `${midiToNoteName(effectiveRoot)}${resolved.displaySuffix}`

  return {
    name,
    notes: chordNotes,
    bassNote,
    intervals: resolved.intervals,
    displaySuffix: resolved.displaySuffix,
  }
}

/**
 * Get all scale keys, useful for UI cycling.
 */
export function getScaleKeys(): string[] {
  return Object.keys(SCALES)
}
