/**
 * MIDI device calibration profile system.
 *
 * Defines the DeviceProfile schema and provides utilities for saving,
 * loading, and detecting device profiles from JSON files stored in
 * config/midi-devices/.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BaseQuality, PadGroup } from '../core/types.js'

// ── Types ───────────────────────────────────────────────────

/** Keys matching ChordModifiers field names */
export type ModifierKey = 'sixth' | 'minorSeventh' | 'majorSeventh' | 'ninth'

/** What a pad does — either selects a base quality or toggles a modifier */
export type PadRole =
  | { type: 'baseQuality'; quality: BaseQuality }
  | { type: 'modifier'; modifier: ModifierKey }

/**
 * Pad assignment — uses pad groups with composable roles.
 */
export interface PadAssignment {
  /** MIDI note number for this pad */
  note: number
  /** What this pad does */
  role: PadRole
  /** Human-readable label (e.g. "Min", "m7") */
  label: string
  /** Optional bank label (e.g. "A", "B") */
  bank?: string
}

/**
 * A saved calibration profile for a specific MIDI controller.
 * Stored as JSON in config/midi-devices/<name>.json
 */
export interface DeviceProfile {
  /** Schema version (always 2) */
  profileVersion: 2
  /** User-given name for this device (e.g. "My MPK Mini") */
  name: string
  /** Substring or exact match for auto-detection from port name */
  portMatch: string[]
  /** Optional USB vendor/product IDs for precise detection */
  usbVidPid?: { vendorId: string; productId: string }[]
  /** Root note key zone (melody keys) */
  keyZone: {
    lowNote: number  // e.g. 48 (C3)
    highNote: number // e.g. 72 (C5)
  }
  /** Chord-type selector pads with roles */
  pads: PadAssignment[]
  /** Encoder/knob/fader mappings */
  encoders: EncoderAssignment[]
  /** Sustain pedal CC (default 64) */
  sustainCC: number
  /** Tracked MIDI channel (0-15). null = all channels */
  midiChannel: number | null
  /** MIDI channel for keyboard keys (0-indexed, default 0 = Ch1) */
  keyChannel: number
  /** MIDI channel for pads (0-indexed, default 9 = Ch10) */
  padChannel: number
}

export interface EncoderAssignment {
  /** MIDI CC number */
  cc: number
  /** Which parameter this controls */
  action: EncoderAction
  /** Human-readable label (e.g. "Voicing") */
  label: string
}

/**
 * The semantic parameter an encoder controls.
 * Matches the action type discriminator used in ControlEvent.
 */
export type EncoderAction =
  | 'voicing'
  | 'arpRate'
  | 'keyRoot'
  | 'scaleSelect'
  | 'performanceMode'
  | 'strumSpeed'
  | 'arpOctaves'
  | 'volume'
  | 'chordDensity'
  | 'custom' // reserved for future expansion

// ── Paths ───────────────────────────────────────────────────

export const DEVICE_PROFILES_DIR = 'config/midi-devices'

export function getProfilesDir(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(__dirname, '../../config/midi-devices')
}

export function ensureProfilesDir(): void {
  const dir = getProfilesDir()
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

// ── Default pad assignments ─────────────────────────────────

/**
 * Default pad layout for the composable base+modifier system.
 * Bank A pads 1–4: base qualities (Major, Minor, Sus4, Dim)
 * Bank A pads 5–8: modifiers (6th, m7, M7, 9th)
 */
function getDefaultPads(): PadAssignment[] {
  return [
    // Bank A — Base qualities (pads 1-4)
    { note: 36, role: { type: 'baseQuality', quality: 'major' }, label: 'Maj', bank: 'A' },
    { note: 37, role: { type: 'baseQuality', quality: 'minor' }, label: 'Min', bank: 'A' },
    { note: 38, role: { type: 'baseQuality', quality: 'sus' }, label: 'Sus4', bank: 'A' },
    { note: 39, role: { type: 'baseQuality', quality: 'dim' }, label: 'Dim', bank: 'A' },
    // Bank A — Modifiers (pads 5-8)
    { note: 40, role: { type: 'modifier', modifier: 'sixth' }, label: '6', bank: 'A' },
    { note: 41, role: { type: 'modifier', modifier: 'minorSeventh' }, label: 'm7', bank: 'A' },
    { note: 42, role: { type: 'modifier', modifier: 'majorSeventh' }, label: 'M7', bank: 'A' },
    { note: 43, role: { type: 'modifier', modifier: 'ninth' }, label: '9', bank: 'A' },
  ]
}

// ── CRUD ────────────────────────────────────────────────────

/**
 * List all saved device profiles.
 */
export function listDeviceProfiles(): DeviceProfile[] {
  const dir = getProfilesDir()
  if (!fs.existsSync(dir)) return []

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  const profiles: DeviceProfile[] = []

  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(dir, file), 'utf-8')
      const parsed = JSON.parse(content) as DeviceProfile
      profiles.push(parsed)
    } catch {
      // Skip unparseable files
      console.warn(`[midi-devices] Could not parse ${file}, skipping.`)
    }
  }

  return profiles
}

/**
 * Load a specific device profile by name (case-insensitive, matches
 * either the name field or the file stem).
 */
export function loadDeviceProfile(name: string): DeviceProfile | null {
  const profiles = listDeviceProfiles()
  const lower = name.toLowerCase()

  // Try exact name match first
  const byName = profiles.find((p) => p.name.toLowerCase() === lower)
  if (byName) {
    const errors = validateProfile(byName)
    for (const err of errors) {
      console.warn(`[profile] Warning: ${err}`)
    }
    return byName
  }

  // Try file stem match
  const stem = name.replace(/\.json$/i, '').toLowerCase()
  const byStem = profiles.find((p) => {
    const fileStem = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    return fileStem === stem
  })
  if (byStem) {
    const errors = validateProfile(byStem)
    for (const err of errors) {
      console.warn(`[profile] Warning: ${err}`)
    }
    return byStem
  }

  return null
}

/**
 * Save a device profile to disk. The filename is derived from the
 * profile name: lowercase, kebab-case, alphanumeric only.
 */
export function saveDeviceProfile(profile: DeviceProfile): void {
  const errors = validateProfile(profile)
  for (const err of errors) {
    console.warn(`[profile] Warning: ${err}`)
  }
  ensureProfilesDir()
  const filename = profile.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') + '.json'
  const filePath = path.join(getProfilesDir(), filename)
  fs.writeFileSync(filePath, JSON.stringify(profile, null, 2), 'utf-8')
}

/**
 * Auto-detect a device profile from a MIDI port name.
 * Matches by checking if portMatch substrings appear in the port name.
 */
export function detectDeviceProfile(portName: string): DeviceProfile | null {
  const profiles = listDeviceProfiles()
  const lowerName = portName.toLowerCase()

  for (const profile of profiles) {
    for (const match of profile.portMatch) {
      if (lowerName.includes(match.toLowerCase())) {
        return profile
      }
    }
  }

  return null
}

// ── Default profile ─────────────────────────────────────────

/**
 * Return the default MPK Mini MKII profile.
 */
export function getDefaultProfile(): DeviceProfile {
  return {
    profileVersion: 2,
    name: 'MPK Mini MKII',
    portMatch: ['mpk', 'akai'],
    keyZone: { lowNote: 48, highNote: 72 },
    pads: getDefaultPads(),
    encoders: [
      { cc: 1, action: 'voicing', label: 'Voicing' },
      { cc: 2, action: 'arpRate', label: 'Arp Rate' },
      { cc: 3, action: 'keyRoot', label: 'Key Root' },
      { cc: 4, action: 'scaleSelect', label: 'Scale' },
      { cc: 5, action: 'performanceMode', label: 'Performance' },
      { cc: 6, action: 'strumSpeed', label: 'Strum Speed' },
      { cc: 7, action: 'arpOctaves', label: 'Arp Octaves' },
      { cc: 8, action: 'volume', label: 'Volume' },
    ],
    sustainCC: 64,
    midiChannel: null,
    keyChannel: 0,
    padChannel: 9,
  }
}

// ── Validation ──────────────────────────────────────────────

/** Valid base quality values for pad role validation */
const VALID_BASE_QUALITIES: readonly string[] = ['major', 'minor', 'sus', 'dim', 'aug']
/** Valid modifier key values for pad role validation */
const VALID_MODIFIER_KEYS: readonly string[] = ['sixth', 'minorSeventh', 'majorSeventh', 'ninth']

/**
 * Validate a DeviceProfile and return an array of error messages.
 * An empty array means the profile is valid.
 */
export function validateProfile(profile: DeviceProfile): string[] {
  const errors: string[] = []

  // Required fields
  if (!profile.name) errors.push('Profile must have a name.')
  if (!profile.portMatch || profile.portMatch.length === 0) {
    errors.push('Profile must have at least one portMatch pattern.')
  }

  // Key zone range
  if (profile.keyZone == null) {
    errors.push('Profile must have a keyZone definition.')
  } else {
    if (profile.keyZone.lowNote < 0 || profile.keyZone.lowNote > 127) {
      errors.push(`keyZone.lowNote (${profile.keyZone.lowNote}) must be 0-127.`)
    }
    if (profile.keyZone.highNote < 0 || profile.keyZone.highNote > 127) {
      errors.push(`keyZone.highNote (${profile.keyZone.highNote}) must be 0-127.`)
    }
    if (profile.keyZone.lowNote >= profile.keyZone.highNote) {
      errors.push('keyZone.lowNote must be less than keyZone.highNote.')
    }
  }

  // Pad assignments
  if (!profile.pads || profile.pads.length === 0) {
    errors.push('Profile must have at least one pad assignment.')
  } else {
    const seenNotes = new Set<number>()
    for (const [i, pad] of profile.pads.entries()) {
      if (pad.note < 0 || pad.note > 127) {
        errors.push(`Pad ${i}: note (${pad.note}) must be 0-127.`)
      }
      if (!pad.role) {
        errors.push(`Pad ${i} (note ${pad.note}): role is required.`)
      } else if (pad.role.type === 'baseQuality') {
        if (!VALID_BASE_QUALITIES.includes(pad.role.quality)) {
          errors.push(`Pad ${i} (note ${pad.note}): invalid base quality '${pad.role.quality}'.`)
        }
      } else if (pad.role.type === 'modifier') {
        if (!VALID_MODIFIER_KEYS.includes(pad.role.modifier)) {
          errors.push(`Pad ${i} (note ${pad.note}): invalid modifier key '${pad.role.modifier}'.`)
        }
      } else {
        errors.push(`Pad ${i} (note ${pad.note}): role.type must be 'baseQuality' or 'modifier'.`)
      }
      if (!pad.label) {
        errors.push(`Pad ${i} (note ${pad.note}): label is required.`)
      }
      if (seenNotes.has(pad.note)) {
        errors.push(`Pad ${i}: duplicate note number ${pad.note}.`)
      }
      seenNotes.add(pad.note)
    }

    // Note: pad/key overlap by note number is allowed because pads and keys
    // are distinguished by MIDI channel (keyChannel vs padChannel), not note number.
  }

  // Encoder assignments
  if (!profile.encoders || profile.encoders.length === 0) {
    errors.push('Profile must have at least one encoder assignment.')
  } else {
    const seenCCs = new Set<number>()
    for (const [i, enc] of profile.encoders.entries()) {
      if (enc.cc < 0 || enc.cc > 127) {
        errors.push(`Encoder ${i}: CC (${enc.cc}) must be 0-127.`)
      }
      if (!enc.action) {
        errors.push(`Encoder ${i} (CC ${enc.cc}): action is required.`)
      }
      if (!enc.label) {
        errors.push(`Encoder ${i} (CC ${enc.cc}): label is required.`)
      }
      if (seenCCs.has(enc.cc)) {
        errors.push(`Encoder ${i}: duplicate CC number ${enc.cc}.`)
      }
      seenCCs.add(enc.cc)
    }
  }

  // Sustain CC
  if (profile.sustainCC < 0 || profile.sustainCC > 127) {
    errors.push(`sustainCC (${profile.sustainCC}) must be 0-127.`)
  }

  return errors
}
