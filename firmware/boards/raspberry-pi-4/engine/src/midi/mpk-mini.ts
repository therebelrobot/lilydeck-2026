/**
 * Akai MPK Mini MKII control mapping.
 *
 * The MPK Mini MKII layout:
 *   - 25 mini keys (notes, velocity-sensitive)
 *   - 8 backlit pads (send notes or CCs depending on bank)
 *   - 8 rotary encoders (send CCs)
 *   - Sustain pedal input
 *   - Joystick (pitch bend + modulation)
 *
 * Default CC assignments for encoders (Bank A):
 *   K1=CC1, K2=CC2, K3=CC3, K4=CC4,
 *   K5=CC5, K6=CC6, K7=CC7, K8=CC8
 *
 * Pad Bank A (notes): 36-43 (or configurable via MPK editor)
 * Pad Bank B (notes): 44-51
 *
 * We split the 25 keys into zones:
 *   - Lower 13 keys (C1-C2 on MPK = MIDI 48-60): chord root input
 *   - Upper 12 keys (C#2-C3 on MPK = MIDI 61-72): reserved / chromatic play
 *
 * Everything here is configurable — these are just sensible defaults
 * for the Lilydeck-style workflow.
 */

import type { MidiMessage } from './io'

// ── Key zones ───────────────────────────────────────────────

export interface KeyZoneConfig {
  /** Lowest MIDI note for chord root zone */
  rootZoneLow: number
  /** Highest MIDI note for chord root zone */
  rootZoneHigh: number
}

const DEFAULT_KEY_ZONES: KeyZoneConfig = {
  rootZoneLow: 48,  // C3 (MPK Mini's lowest key in default octave)
  rootZoneHigh: 72,  // C5 (MPK Mini's highest key)
}

// ── Pad assignments ─────────────────────────────────────────
// Map pad MIDI notes to chord types
// Default pad notes on MPK Mini Bank A: 36-43

export interface PadMapping {
  note: number
  chordType: string
  label: string
}

const DEFAULT_PAD_MAP: PadMapping[] = [
  { note: 36, chordType: 'major', label: 'Maj' },
  { note: 37, chordType: 'minor', label: 'Min' },
  { note: 38, chordType: 'dom7', label: '7' },
  { note: 39, chordType: 'maj7', label: 'Maj7' },
  { note: 40, chordType: 'min7', label: 'Min7' },
  { note: 41, chordType: 'sus2', label: 'Sus2' },
  { note: 42, chordType: 'sus4', label: 'Sus4' },
  { note: 43, chordType: 'dim', label: 'Dim' },
]

// Bank B pads: extended chords
const BANK_B_PAD_MAP: PadMapping[] = [
  { note: 44, chordType: 'aug', label: 'Aug' },
  { note: 45, chordType: 'dim7', label: 'Dim7' },
  { note: 46, chordType: 'min7b5', label: 'ø7' },
  { note: 47, chordType: 'dom9', label: '9' },
  { note: 48, chordType: 'maj9', label: 'Maj9' },
  { note: 49, chordType: 'min9', label: 'Min9' },
  { note: 50, chordType: 'add9', label: 'Add9' },
  { note: 51, chordType: 'dom7s9', label: '7#9' },
]

// ── Encoder assignments ─────────────────────────────────────

export type EncoderAction =
  | { type: 'voicing'; value: number }
  | { type: 'arpRate'; value: number }
  | { type: 'keyRoot'; value: number }
  | { type: 'scaleSelect'; value: number }
  | { type: 'performanceMode'; value: number }
  | { type: 'strumSpeed'; value: number }
  | { type: 'arpOctaves'; value: number }
  | { type: 'volume'; value: number }

interface EncoderMapping {
  cc: number
  action: EncoderAction['type']
  label: string
}

const DEFAULT_ENCODER_MAP: EncoderMapping[] = [
  { cc: 1, action: 'voicing', label: 'Voicing' },
  { cc: 2, action: 'arpRate', label: 'Arp Rate' },
  { cc: 3, action: 'keyRoot', label: 'Key Root' },
  { cc: 4, action: 'scaleSelect', label: 'Scale' },
  { cc: 5, action: 'performanceMode', label: 'Perf Mode' },
  { cc: 6, action: 'strumSpeed', label: 'Strum Spd' },
  { cc: 7, action: 'arpOctaves', label: 'Arp Oct' },
  { cc: 8, action: 'volume', label: 'Volume' },
]

// ── Controller mapper ───────────────────────────────────────

export type ControlEvent =
  | { type: 'rootNote'; note: number; velocity: number }
  | { type: 'rootNoteOff'; note: number }
  | { type: 'chordTypeSelect'; chordType: string }
  | { type: 'encoder'; action: EncoderAction }
  | { type: 'sustain'; on: boolean }
  | { type: 'unknown'; raw: MidiMessage }

export class MpkMiniMapper {
  private keyZones: KeyZoneConfig
  private padMap: Map<number, string> // note -> chordType
  private encoderMap: Map<number, EncoderMapping> // cc -> mapping

  constructor(config?: {
    keyZones?: Partial<KeyZoneConfig>
    customPads?: PadMapping[]
  }) {
    this.keyZones = { ...DEFAULT_KEY_ZONES, ...config?.keyZones }

    this.padMap = new Map()
    for (const pad of [...DEFAULT_PAD_MAP, ...BANK_B_PAD_MAP]) {
      this.padMap.set(pad.note, pad.chordType)
    }
    if (config?.customPads) {
      for (const pad of config.customPads) {
        this.padMap.set(pad.note, pad.chordType)
      }
    }

    this.encoderMap = new Map()
    for (const enc of DEFAULT_ENCODER_MAP) {
      this.encoderMap.set(enc.cc, enc)
    }
  }

  /**
   * Map a raw MIDI message to a semantic control event.
   */
  map(msg: MidiMessage): ControlEvent {
    // ── Note On ──
    if (msg.type === 'noteon') {
      // Check if it's a pad hit
      const chordType = this.padMap.get(msg.data1)
      if (chordType) {
        return { type: 'chordTypeSelect', chordType }
      }

      // Otherwise it's a keyboard key in the root zone
      if (msg.data1 >= this.keyZones.rootZoneLow && msg.data1 <= this.keyZones.rootZoneHigh) {
        return { type: 'rootNote', note: msg.data1, velocity: msg.data2 }
      }
    }

    // ── Note Off ──
    if (msg.type === 'noteoff') {
      if (msg.data1 >= this.keyZones.rootZoneLow && msg.data1 <= this.keyZones.rootZoneHigh) {
        return { type: 'rootNoteOff', note: msg.data1 }
      }
    }

    // ── CC (encoders + sustain) ──
    if (msg.type === 'cc') {
      // Sustain pedal
      if (msg.data1 === 64) {
        return { type: 'sustain', on: msg.data2 >= 64 }
      }

      const encoder = this.encoderMap.get(msg.data1)
      if (encoder) {
        return {
          type: 'encoder',
          action: { type: encoder.action, value: msg.data2 },
        }
      }
    }

    return { type: 'unknown', raw: msg }
  }

  /**
   * Get the pad layout for display purposes.
   */
  getPadLabels(): { note: number; label: string; chordType: string }[] {
    return DEFAULT_PAD_MAP.map((p) => ({
      note: p.note,
      label: p.label,
      chordType: p.chordType,
    }))
  }

  /**
   * Get encoder layout for display purposes.
   */
  getEncoderLabels(): { cc: number; label: string }[] {
    return DEFAULT_ENCODER_MAP.map((e) => ({
      cc: e.cc,
      label: e.label,
    }))
  }
}
