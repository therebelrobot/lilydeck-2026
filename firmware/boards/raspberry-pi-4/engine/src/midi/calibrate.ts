/**
 * Interactive CLI calibration wizard for MIDI controllers.
 *
 * Walks the user through mapping their MIDI controller's keys, pads,
 * encoders, and sustain pedal, then saves a DeviceProfile to disk.
 *
 * Uses MIDI channel to distinguish pads from keys:
 * - Key channel (default Ch1/index 0): keyboard keys
 * - Pad channel (default Ch10/index 9): pads
 */

import * as readline from 'node:readline'
import type { MidiIO, MidiMessage } from './io.js'
import type {
  DeviceProfile,
  EncoderAction,
  PadAssignment,
  ModifierKey,
} from '../config/midi-devices.js'
import { saveDeviceProfile, ensureProfilesDir } from '../config/midi-devices.js'
import { midiToLabel, type BaseQuality } from '../core/types.js'

// ── Constants ───────────────────────────────────────────────

const BASE_QUALITY_OPTIONS: { value: BaseQuality; label: string }[] = [
  { value: 'major', label: 'Major' },
  { value: 'minor', label: 'Minor' },
  { value: 'sus', label: 'Suspended 4' },
  { value: 'dim', label: 'Diminished' },
]

const MODIFIER_OPTIONS: { value: ModifierKey; label: string }[] = [
  { value: 'sixth', label: '6th' },
  { value: 'minorSeventh', label: 'Minor 7th (m7)' },
  { value: 'majorSeventh', label: 'Major 7th (M7)' },
  { value: 'ninth', label: '9th' },
]

const ENCODER_ACTION_OPTIONS: { action: EncoderAction; label: string }[] = [
  { action: 'voicing', label: 'Voicing (inversion)' },
  { action: 'arpRate', label: 'Arp Rate (BPM)' },
  { action: 'keyRoot', label: 'Key Root' },
  { action: 'scaleSelect', label: 'Scale Select' },
  { action: 'performanceMode', label: 'Performance Mode' },
  { action: 'strumSpeed', label: 'Strum Speed' },
  { action: 'arpOctaves', label: 'Arp Octaves' },
  { action: 'volume', label: 'Volume' },
]

// ── Helpers ─────────────────────────────────────────────────

function createPrompt(): readline.Interface {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })
}

function question(rl: readline.Interface, query: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(query, resolve)
  })
}

/**
 * Wait for a MIDI message of a specific type from the input port.
 * Returns the message, or null if the user pressed Enter to skip.
 */
function waitForMidiMessage(
  midi: MidiIO,
  rl: readline.Interface,
  filterType: 'noteon' | 'cc',
  timeoutMs = 30000,
): Promise<MidiMessage | null> {
  return new Promise((resolve) => {
    let resolved = false

    const handler = (msg: MidiMessage) => {
      if (msg.type === filterType && !resolved) {
        resolved = true
        midi.removeListener('message', handler)
        clearTimeout(timer)
        resolve(msg)
      }
    }

    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true
        midi.removeListener('message', handler)
        resolve(null)
      }
    }, timeoutMs)

    midi.on('message', handler)

    // Also allow Enter to skip
    rl.once('line', () => {
      if (!resolved) {
        resolved = true
        midi.removeListener('message', handler)
        clearTimeout(timer)
        resolve(null)
      }
    })
  })
}

/**
 * Wait for a MIDI note-on on a specific channel.
 * If a note-on arrives on a different channel, warn and re-prompt.
 * Returns the message, or null if the user pressed Enter to skip.
 */
async function waitForNoteOnChannel(
  midi: MidiIO,
  rl: readline.Interface,
  expectedChannel: number,
  otherChannelLabel: string,
  timeoutMs = 30000,
): Promise<MidiMessage | null> {
  while (true) {
    const msg = await waitForMidiMessage(midi, rl, 'noteon', timeoutMs)
    if (!msg) return null // user skipped or timeout

    if (msg.channel !== expectedChannel) {
      console.log(`  ⚠ That was on Ch${msg.channel + 1}, not Ch${expectedChannel + 1}. That looks like a ${otherChannelLabel}. Try again.`)
      continue
    }

    return msg
  }
}

/**
 * Prompt the user to select from a numbered list.
 */
async function selectFromList<T extends string>(
  rl: readline.Interface,
  prompt: string,
  options: { value: T; label: string }[],
): Promise<T | null> {
  console.log()
  console.log(prompt)
  for (const [i, opt] of options.entries()) {
    console.log(`  [${i + 1}] ${opt.label}`)
  }

  const answer = await question(rl, 'Enter number (or press Enter to skip): ')
  const trimmed = answer.trim()

  if (!trimmed) return null

  const idx = parseInt(trimmed, 10) - 1
  if (idx >= 0 && idx < options.length) {
    return options[idx].value
  }

  console.log('Invalid selection, skipping.')
  return null
}

// ── Calibration wizard ──────────────────────────────────────

/**
 * Run the interactive calibration wizard.
 *
 * @param midi - An already-opened MIDI input connection
 * @returns A fully populated DeviceProfile
 */
export async function runCalibration(midi: MidiIO, nameOverride?: string): Promise<DeviceProfile> {
  const rl = createPrompt()

  console.log()
  console.log('╔══════════════════════════════════════════════╗')
  console.log('║      🌸 Lilydeck MIDI Calibration Wizard     ║')
  console.log('╚══════════════════════════════════════════════╝')
  console.log()

  // ── Step 1: Name ──────────────────────────────────────────
  let deviceName: string
  if (nameOverride) {
    deviceName = nameOverride
    console.log(`Step 1a: Device name (from --calibrate-as): ${deviceName}`)
  } else {
    console.log('Step 1a: Name your device')
    const name = await question(rl, '> Enter a name for this MIDI controller: ')
    deviceName = name.trim() || 'My MIDI Controller'
    console.log(`  Device name: ${deviceName}`)
  }
  console.log()

  // ── Step 1b: Detect key channel ───────────────────────────
  console.log('Step 1b: Press any KEY on your keyboard')
  console.log('  (Press Enter to skip and use default Ch1)')
  const keyChannelMsg = await waitForMidiMessage(midi, rl, 'noteon')
  const keyChannel = keyChannelMsg?.channel ?? 0
  console.log(`  Detected: Channel ${keyChannel + 1} (index ${keyChannel}) — this will be your key channel.`)
  console.log()

  // ── Step 1c: Detect pad channel ───────────────────────────
  console.log('Step 1c: Hit any PAD on your controller')
  console.log('  (Press Enter to skip and use default Ch10)')
  const padChannelMsg = await waitForMidiMessage(midi, rl, 'noteon')
  const padChannel = padChannelMsg?.channel ?? 9
  if (padChannel === keyChannel) {
    console.log(`  ⚠ Pad channel (${padChannel + 1}) is the same as key channel (${keyChannel + 1}).`)
    console.log(`    Channel-based discrimination won't work — pad/key separation will rely on note ranges.`)
  }
  console.log(`  Detected: Channel ${padChannel + 1} (index ${padChannel}) — this will be your pad channel.`)
  console.log()

  // ── Step 2: Low key ───────────────────────────────────────
  console.log('Step 2: Play the lowest melody key on your keyboard')
  console.log(`  (Listening on Ch${keyChannel + 1}. Press Enter to skip and use default C3=48)`)
  const lowMsg = await waitForNoteOnChannel(midi, rl, keyChannel, 'pad', 30000)
  const lowNote = lowMsg?.data1 ?? 48
  console.log(`  Detected note: ${lowNote} (${midiToLabel(lowNote)}). Confirmed.`)
  console.log()

  // ── Step 3: High key ──────────────────────────────────────
  console.log('Step 3: Play the highest melody key on your keyboard')
  console.log(`  (Listening on Ch${keyChannel + 1}. Press Enter to skip and use default C5=72)`)
  const highMsg = await waitForNoteOnChannel(midi, rl, keyChannel, 'pad', 30000)
  const highNote = highMsg?.data1 ?? 72
  console.log(`  Detected note: ${highNote} (${midiToLabel(highNote)}). Confirmed.`)
  console.log()

  // ── Step 4a: Base quality pad mapping ─────────────────────
  console.log('Step 4a: Base quality pads')
  console.log('  Map pads for base chord qualities (Major, Minor, Sus4, Dim).')
  console.log(`  For each quality, hit the pad you want to assign (Ch${padChannel + 1}).`)
  console.log('  Press Enter to skip any quality.')
  console.log()

  const pads: PadAssignment[] = []

  for (const opt of BASE_QUALITY_OPTIONS) {
    console.log(`  Hit the pad for ${opt.label.toUpperCase()} (or Enter to skip)...`)
    const padMsg = await waitForNoteOnChannel(midi, rl, padChannel, `keyboard key (Ch${keyChannel + 1})`, 30000)

    if (padMsg) {
      const note = padMsg.data1
      const noteLabel = midiToLabel(note)
      // Check for duplicate note
      const existing = pads.findIndex((p) => p.note === note)
      if (existing >= 0) {
        console.log(`  ⚠ Note ${note} was already mapped to "${pads[existing].label}". Remapping.`)
        pads.splice(existing, 1)
      }
      pads.push({
        note,
        role: { type: 'baseQuality', quality: opt.value },
        label: opt.label,
        bank: 'A',
      })
      console.log(`  → Pad ${note} (${noteLabel}) = ${opt.label}`)
    } else {
      console.log(`  Skipped ${opt.label}.`)
    }
    console.log()
  }

  // ── Step 4b: Modifier pad mapping ─────────────────────────
  console.log('Step 4b: Modifier pads')
  console.log('  Map pads for chord modifiers (6th, m7, M7, 9th).')
  console.log(`  For each modifier, hit the pad you want to assign (Ch${padChannel + 1}).`)
  console.log('  Press Enter to skip any modifier.')
  console.log()

  for (const opt of MODIFIER_OPTIONS) {
    console.log(`  Hit the pad for ${opt.label.toUpperCase()} modifier (or Enter to skip)...`)
    const padMsg = await waitForNoteOnChannel(midi, rl, padChannel, `keyboard key (Ch${keyChannel + 1})`, 30000)

    if (padMsg) {
      const note = padMsg.data1
      const noteLabel = midiToLabel(note)
      // Check for duplicate note
      const existing = pads.findIndex((p) => p.note === note)
      if (existing >= 0) {
        console.log(`  ⚠ Note ${note} was already mapped to "${pads[existing].label}". Remapping.`)
        pads.splice(existing, 1)
      }
      pads.push({
        note,
        role: { type: 'modifier', modifier: opt.value },
        label: opt.label,
        bank: 'A',
      })
      console.log(`  → Pad ${note} (${noteLabel}) = ${opt.label}`)
    } else {
      console.log(`  Skipped ${opt.label}.`)
    }
    console.log()
  }

  // Warnings for incomplete pad mapping
  const baseCount = pads.filter((p) => p.role.type === 'baseQuality').length
  const modCount = pads.filter((p) => p.role.type === 'modifier').length
  if (baseCount < 4) {
    console.log(`  ⚠ Only ${baseCount}/4 base quality pads mapped.`)
  }
  if (modCount < 4) {
    console.log(`  ⚠ Only ${modCount}/4 modifier pads mapped.`)
  }
  console.log(`  Total pads mapped: ${pads.length}`)
  console.log()

  // ── Step 5: Encoder mapping ───────────────────────────────
  console.log('Step 5: Encoder mapping')
  console.log('  Twist each encoder/knob you want to map.')
  console.log('  For each, choose the parameter it controls.')
  console.log('  Press Enter without twisting when done.')
  console.log()

  const encoders: { cc: number; action: EncoderAction; label: string }[] = []
  let encDone = false

  while (!encDone) {
    console.log(`  Waiting for encoder ${encoders.length + 1}... (or press Enter to finish)`)
    const encMsg = await waitForMidiMessage(midi, rl, 'cc')

    if (!encMsg) {
      encDone = true
      break
    }

    const cc = encMsg.data1
    const value = encMsg.data2
    console.log(`  Encoder detected: CC ${cc} with value ${value}`)

    const action = await selectFromList(
      rl,
      '  Assign parameter:',
      ENCODER_ACTION_OPTIONS.map((ea) => ({ value: ea.action, label: ea.label })),
    )

    if (action) {
      const label = ENCODER_ACTION_OPTIONS.find((ea) => ea.action === action)?.label ?? action
      const existingIndex = encoders.findIndex((e) => e.cc === cc)
      if (existingIndex >= 0) {
        console.log(`  ⚠ CC ${cc} was already mapped to "${encoders[existingIndex].action}". Remapping.`)
        encoders[existingIndex] = { cc, action: action as EncoderAction, label }
      } else {
        encoders.push({ cc, action: action as EncoderAction, label })
      }
      console.log(`  → CC ${cc} = ${label}`)
    } else {
      console.log('  Skipped this encoder.')
    }

    console.log()
  }

  console.log(`  Total encoders mapped: ${encoders.length}`)
  console.log()

  // ── Step 6: Sustain pedal ─────────────────────────────────
  console.log('Step 6: Sustain pedal')
  console.log('  Press your sustain pedal. (Press Enter to skip if none.)')
  const sustainMsg = await waitForMidiMessage(midi, rl, 'cc')
  const sustainCC = sustainMsg?.data1 ?? 64
  console.log(`  Sustain CC: ${sustainCC}. Confirmed.`)
  console.log()

  // ── Step 7: Review and save ───────────────────────────────
  // Derive portMatch from the actual MIDI port name in addition to user-typed name
  const portMatchSet = new Set<string>([deviceName.toLowerCase()])
  try {
    const inputNames = midi.listInputs()
    if (inputNames.length > 0) {
      // Add the first input port name (the one opened for calibration)
      portMatchSet.add(inputNames[0].toLowerCase())
    }
  } catch {
    // listInputs may fail in edge cases; proceed with user-typed name only
  }

  const profile: DeviceProfile = {
    profileVersion: 2,
    name: deviceName,
    portMatch: [...portMatchSet],
    keyZone: { lowNote, highNote },
    pads,
    encoders: encoders.map((e) => ({
      cc: e.cc,
      action: e.action,
      label: e.label,
    })),
    sustainCC,
    midiChannel: null,
    keyChannel,
    padChannel,
  }

  console.log('Step 7: Review and save')
  console.log(`  Profile: ${profile.name}`)
  console.log(`  Key channel: Ch${keyChannel + 1} (index ${keyChannel})`)
  console.log(`  Pad channel: Ch${padChannel + 1} (index ${padChannel})`)
  console.log(`  Key zone: ${midiToLabel(lowNote)} to ${midiToLabel(highNote)} (${lowNote}-${highNote})`)
  console.log(`  Base quality pads: ${baseCount} mapped`)
  for (const pad of pads.filter((p) => p.role.type === 'baseQuality')) {
    const role = pad.role as { type: 'baseQuality'; quality: BaseQuality }
    console.log(`    note ${pad.note} (${midiToLabel(pad.note)}) → ${role.quality}`)
  }
  console.log(`  Modifier pads: ${modCount} mapped`)
  for (const pad of pads.filter((p) => p.role.type === 'modifier')) {
    const role = pad.role as { type: 'modifier'; modifier: ModifierKey }
    console.log(`    note ${pad.note} (${midiToLabel(pad.note)}) → ${role.modifier}`)
  }
  console.log(`  Encoders: ${encoders.length} mapped`)
  console.log(`  Sustain: CC ${sustainCC}`)
  console.log()

  const saveAnswer = await question(rl, '  Save? [Y/n]: ')
  const shouldSave = saveAnswer.trim().toLowerCase() !== 'n'

  if (shouldSave) {
    ensureProfilesDir()
    saveDeviceProfile(profile)
    const filename = profile.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') + '.json'
    console.log(`  ✓ Saved to config/midi-devices/${filename}`)
  } else {
    console.log('  Calibration cancelled. Profile not saved.')
  }

  rl.close()
  console.log()

  return profile
}
