/**
 * Chord builder: given a root note, chord type, and voicing offset,
 * produce the MIDI notes to play.
 *
 * This is the heart of the engine — pure functions, easily testable.
 */

import {
  CHORD_TEMPLATES,
  SCALES,
  type ChordTemplate,
  type EngineState,
  midiToNoteName,
} from './types'

export interface ChordResult {
  /** Display name like "Cmaj7" */
  name: string
  /** MIDI notes for the chord voicing */
  notes: number[]
  /** Bass note (root, potentially octave-shifted down) */
  bassNote: number
  /** The chord template used */
  template: ChordTemplate
}

/**
 * Snap a MIDI note to the nearest scale degree and return
 * the appropriate diatonic chord quality.
 */
export function snapToKey(
  midiNote: number,
  keyRoot: number,
  scaleKey: string,
): { snappedNote: number; chordType: string } {
  const scale = SCALES[scaleKey]
  if (!scale) {
    return { snappedNote: midiNote, chordType: 'major' }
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

  return {
    snappedNote,
    chordType: scale.chordQualities[bestDegree],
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
 */
export function buildChord(
  rootMidi: number,
  state: EngineState,
): ChordResult {
  let effectiveRoot = rootMidi
  let effectiveChordType = state.chordType

  // Key mode: snap to scale and pick diatonic chord quality
  if (state.keyMode.enabled) {
    const snapped = snapToKey(rootMidi, state.keyMode.root, state.keyMode.scale)
    effectiveRoot = snapped.snappedNote
    effectiveChordType = snapped.chordType
  }

  const template = CHORD_TEMPLATES[effectiveChordType] ?? CHORD_TEMPLATES.major

  // Build raw chord notes from intervals
  let chordNotes = template.intervals.map((interval) => effectiveRoot + interval)

  // Apply voicing inversion
  chordNotes = applyInversion(chordNotes, state.voicingOffset)

  // Clamp to valid MIDI range
  chordNotes = chordNotes
    .map((n) => Math.max(0, Math.min(127, n)))
    .filter((n, i, arr) => arr.indexOf(n) === i) // dedupe

  // Bass note: root dropped to a low octave
  const rootPitch = effectiveRoot % 12
  let bassNote = rootPitch + 36 // C2 region
  if (bassNote > effectiveRoot) {
    bassNote -= 12
  }
  bassNote = Math.max(24, Math.min(48, bassNote)) // keep bass in C1-C3

  // Display name
  const name = `${midiToNoteName(effectiveRoot)}${template.short}`

  return {
    name,
    notes: chordNotes,
    bassNote,
    template,
  }
}

/**
 * Get all chord type keys, useful for UI cycling.
 */
export function getChordTypeKeys(): string[] {
  return Object.keys(CHORD_TEMPLATES)
}

/**
 * Get all scale keys, useful for UI cycling.
 */
export function getScaleKeys(): string[] {
  return Object.keys(SCALES)
}
