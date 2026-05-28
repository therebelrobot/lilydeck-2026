/**
 * Generic config-driven MIDI device controller.
 *
 * Replaces the MPK Mini-specific MpkMiniMapper with a fully generic
 * controller driven by a DeviceProfile. Any MIDI controller can be
 * mapped by providing the appropriate profile.
 */

import type { MidiMessage } from './io.js'
import type {
  DeviceProfile,
  EncoderAction as ProfileEncoderAction,
  PadAssignment,
  PadRole,
  ModifierKey,
} from '../config/midi-devices.js'
import type { BaseQuality } from '../core/types.js'

// ── Control events ──────────────────────────────────────────

/**
 * A semantic control event produced by the DeviceController.
 *
 * Pad press events use baseQualitySelect and modifierPress.
 * Pad release events use baseQualityRelease and modifierRelease.
 */
export type ControlEvent =
  | { type: 'rootNote'; note: number; velocity: number }
  | { type: 'rootNoteOff'; note: number }
  | { type: 'baseQualitySelect'; quality: BaseQuality }
  | { type: 'baseQualityRelease'; quality: BaseQuality }
  | { type: 'modifierToggle'; modifier: ModifierKey }
  | { type: 'modifierRelease'; modifier: ModifierKey }
  | { type: 'encoder'; action: { type: string; value: number } }
  | { type: 'sustain'; on: boolean }
  | { type: 'unknown'; raw: MidiMessage }

// ── DeviceController ────────────────────────────────────────

export class DeviceController {
  private profile: DeviceProfile
  private padMap: Map<number, { role: PadRole; label: string }>
  private encoderMap: Map<number, { action: ProfileEncoderAction; label: string }>

  constructor(profile: DeviceProfile) {
    this.profile = profile
    this.padMap = new Map()
    this.encoderMap = new Map()
    this.buildMaps()
  }

  private buildMaps(): void {
    this.padMap.clear()
    this.encoderMap.clear()

    for (const pad of this.profile.pads) {
      this.padMap.set(pad.note, { role: pad.role, label: pad.label })
    }

    for (const enc of this.profile.encoders) {
      this.encoderMap.set(enc.cc, { action: enc.action, label: enc.label })
    }
  }

  /**
   * Map a raw MIDI message to a semantic control event.
   *
   * Uses MIDI channel to distinguish pads from keys:
   * - padChannel (default Ch10/index 9): pad hits → base quality / modifier events
   * - keyChannel (default Ch1/index 0): keyboard keys → root note events
   * - CC messages work on any channel (encoders and sustain)
   */
  map(msg: MidiMessage): ControlEvent {
    // ── Note On ──
    if (msg.type === 'noteon') {
      if (msg.channel === this.profile.padChannel) {
        // This is a pad hit — look up in pad map
        const pad = this.padMap.get(msg.data1)
        if (pad) {
          if (pad.role.type === 'baseQuality') {
            return { type: 'baseQualitySelect', quality: pad.role.quality }
          }
          if (pad.role.type === 'modifier') {
            return { type: 'modifierToggle', modifier: pad.role.modifier }
          }
        }
        // pad channel note not in pad map — ignore
        return { type: 'unknown', raw: msg }
      }

      if (msg.channel === this.profile.keyChannel) {
        // This is a keyboard key — check key zone
        if (this.isInKeyZone(msg.data1)) {
          return { type: 'rootNote', note: msg.data1, velocity: msg.data2 }
        }
        // key outside key zone — ignore
        return { type: 'unknown', raw: msg }
      }

      // unknown channel for note-on — ignore
      return { type: 'unknown', raw: msg }
    }

    // ── Note Off ──
    if (msg.type === 'noteoff') {
      if (msg.channel === this.profile.padChannel) {
        // Pad released — look up in pad map and emit release event
        const pad = this.padMap.get(msg.data1)
        if (pad) {
          if (pad.role.type === 'baseQuality') {
            return { type: 'baseQualityRelease', quality: pad.role.quality }
          }
          if (pad.role.type === 'modifier') {
            return { type: 'modifierRelease', modifier: pad.role.modifier }
          }
        }
        return { type: 'unknown', raw: msg }
      }

      if (msg.channel === this.profile.keyChannel) {
        if (this.isInKeyZone(msg.data1)) {
          return { type: 'rootNoteOff', note: msg.data1 }
        }
      }
      // out-of-zone note-offs are ignored
      return { type: 'unknown', raw: msg }
    }

    // ── CC (encoders + sustain — any channel) ──
    if (msg.type === 'cc') {
      // Sustain pedal
      if (msg.data1 === this.profile.sustainCC) {
        return { type: 'sustain', on: msg.data2 >= 64 }
      }

      // Encoder/knob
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
   * Check whether a MIDI note falls within the configured key zone.
   */
  isInKeyZone(note: number): boolean {
    return note >= this.profile.keyZone.lowNote && note <= this.profile.keyZone.highNote
  }

  /**
   * Get pad assignments for display purposes.
   */
  getPadAssignments(): PadAssignment[] {
    return this.profile.pads.map((p) => ({
      note: p.note,
      role: p.role,
      label: p.label,
      bank: p.bank,
    }))
  }

  /**
   * Get encoder assignments for display purposes.
   */
  getEncoderAssignments(): { cc: number; label: string; action: ProfileEncoderAction }[] {
    return this.profile.encoders.map((e) => ({
      cc: e.cc,
      label: e.label,
      action: e.action,
    }))
  }

  /**
   * Get the current profile.
   */
  getProfile(): DeviceProfile {
    return this.profile
  }

  /**
   * Get the key zone configuration.
   */
  getKeyZone(): { lowNote: number; highNote: number } {
    return { ...this.profile.keyZone }
  }

  /**
   * Update the profile at runtime (e.g., after re-calibration).
   * Rebuilds the internal lookup maps.
   */
  updateProfile(profile: DeviceProfile): void {
    this.profile = profile
    this.buildMaps()
  }
}
