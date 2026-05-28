#!/usr/bin/env node
/**
 * Lilydeck Engine — entry point.
 *
 * Usage:
 *   npx tsx src/index.ts                                    # auto-detect device, mock if absent
 *   npx tsx src/index.ts --mock                             # force mock MIDI (keyboard simulation)
 *   npx tsx src/index.ts --no-synth                         # skip FluidSynth, MIDI output only
 *   npx tsx src/index.ts --list                             # list available MIDI ports and exit
 *   npx tsx src/index.ts --calibrate                        # run the interactive calibration wizard
 *   npx tsx src/index.ts --calibrate-as "My Controller"     # calibrate and save with a specific name
 *   npx tsx src/index.ts --profile "My Launchkey 49"        # use a specific saved device profile
 */

import { createMidiIO } from './midi/io.js'
import { LilydeckEngine } from './engine.js'
import { FluidSynthManager } from './synth/fluidsynth.js'
import { loadPlatformConfig } from './config/platform.js'
import {
  midiToLabel,
  midiToNoteName,
  NOTE_NAMES,
  CHORD_TEMPLATES,
  SCALES,
} from './core/types.js'
import {
  detectDeviceProfile,
  loadDeviceProfile,
  listDeviceProfiles,
} from './config/midi-devices.js'
import { runCalibration } from './midi/calibrate.js'

// ── Parse args ──────────────────────────────────────────────

const args = process.argv.slice(2)
const forceMock = args.includes('--mock')
const noSynth = args.includes('--no-synth')
const listPorts = args.includes('--list')
const calibrateFlag = args.includes('--calibrate')

// Extract --calibrate-as NAME
const calibrateAsIndex = args.indexOf('--calibrate-as')
const calibrateAsName = calibrateAsIndex >= 0 && args[calibrateAsIndex + 1]
  ? args[calibrateAsIndex + 1]
  : null

// Extract --profile NAME
const profileIndex = args.indexOf('--profile')
const profileName = profileIndex >= 0 && args[profileIndex + 1]
  ? args[profileIndex + 1]
  : null

async function main() {
  console.log('╔══════════════════════════════════════╗')
  console.log('║        🌸 Lilydeck ENGINE v0.1         ║')
  console.log('║   chord synth for MIDI controllers   ║')
  console.log('╚══════════════════════════════════════╝')
  console.log()

  // ── Initialize MIDI ─────────────────────────────────────
  const midi = await createMidiIO({ forceMock })

  if (listPorts) {
    console.log('MIDI Inputs:')
    for (const [i, name] of midi.listInputs().entries()) {
      console.log(`  [${i}] ${name}`)
    }
    console.log('\nMIDI Outputs:')
    for (const [i, name] of midi.listOutputs().entries()) {
      console.log(`  [${i}] ${name}`)
    }
    process.exit(0)
  }

  // ── Calibration mode ──────────────────────────────────────
  if (calibrateFlag || calibrateAsName) {
    if (forceMock) {
      console.error('[calibrate] Calibration requires real MIDI hardware. Cannot use --mock with --calibrate.')
      process.exit(1)
    }
    return await runCalibrationMode(midi)
  }

  // ── Open MIDI input ─────────────────────────────────────
  const inputs = midi.listInputs()
  let inputPortName: string | null = null
  let inputOpened = false

  if (inputs.length > 0 && !forceMock) {
    // Try to find a matching device by profile first, then fall back to port name
    inputOpened = midi.openInput(0)
    if (inputOpened) {
      inputPortName = inputs[0]
      console.log(`✓ MIDI input:  ${inputPortName}`)
    }
  }

  if (!inputOpened && !forceMock) {
    console.log('⚠ No MIDI input available. Available inputs:')
    inputs.forEach((n, i) => console.log(`    [${i}] ${n}`))
    console.log('  Falling back to mock MIDI (keyboard simulation)')
    console.log('  Keys a-k = C4-C5, like a piano row')
    console.log()
  }

  // ── Detect or load device profile ─────────────────────────
  const detectedProfile = profileName
    ? loadDeviceProfile(profileName)
    : inputPortName
      ? detectDeviceProfile(inputPortName)
      : null

  if (profileName && !detectedProfile) {
    console.log(`⚠ Profile "${profileName}" not found. Available profiles:`)
    const profiles = listDeviceProfiles()
    for (const p of profiles) {
      console.log(`    - ${p.name}`)
    }
    console.log('  Falling back to default MPK Mini MKII profile.')
  }

  if (detectedProfile) {
    console.log(`✓ Device:  ${detectedProfile.name}`)
    if (detectedProfile.pads.length > 0) {
      console.log(`  Pads:    ${detectedProfile.pads.length} mapped`)
    }
    if (detectedProfile.encoders.length > 0) {
      console.log(`  Encoders: ${detectedProfile.encoders.length} mapped`)
    }
  } else {
    console.log('✓ Device:  Default (MPK Mini MKII)')
  }

  // Open a virtual MIDI output port
  const virtualPortName = 'Lilydeck Engine'
  midi.openVirtualOutput(virtualPortName)
  console.log(`✓ MIDI output: ${virtualPortName} (virtual)`)

  // ── Platform config ────────────────────────────────────────
  const platformConfig = loadPlatformConfig()
  console.log(`✓ Platform:    ${platformConfig.platform}`)

  // ── FluidSynth ──────────────────────────────────────────
  let fluidsynth: FluidSynthManager | null = null

  if (!noSynth) {
    if (FluidSynthManager.isAvailable()) {
      fluidsynth = new FluidSynthManager(platformConfig)
      const started = await fluidsynth.start()
      if (started) {
        console.log('✓ FluidSynth:  ready')
      } else {
        console.log('⚠ FluidSynth:  failed to start, running without onboard sound')
        fluidsynth = null
      }
    } else {
      const installHint = platformConfig.platform === 'macos'
        ? 'brew install fluid-synth'
        : 'sudo apt install fluidsynth fluid-soundfont-gm'
      console.log(`⚠ FluidSynth not installed — MIDI output only`)
      console.log(`  Install: ${installHint}`)
    }
  } else {
    console.log('⚠ Synth disabled (--no-synth)')
  }

  // ── Create engine ───────────────────────────────────────
  const engine = new LilydeckEngine(midi, detectedProfile ?? undefined)

  // ── Wire engine output to FluidSynth ────────────────────
  if (fluidsynth?.isReady) {
    midi.on('send:noteon', (ch: number, note: number, vel: number) => {
      fluidsynth!.sendNoteOn(ch, note, vel)
    })
    midi.on('send:noteoff', (ch: number, note: number) => {
      fluidsynth!.sendNoteOff(ch, note)
    })
    midi.on('send:cc', (ch: number, cc: number, val: number) => {
      fluidsynth!.sendCC(ch, cc, val)
    })
    midi.on('send:allnotesoff', (ch: number) => {
      fluidsynth!.allNotesOff(ch)
    })

    // Test note to verify audio works
    console.log('🔊 Playing test note...')
    fluidsynth.sendNoteOn(0, 60, 100)
    setTimeout(() => fluidsynth!.sendNoteOff(0, 60), 1000)
  }

  // ── Console UI (temporary, before ink UI) ───────────────
  engine.on('chordPlayed', (chord) => {
    const noteNames = chord.notes.map(midiToLabel).join(' ')
    console.log(`♪ ${chord.name.padEnd(8)} │ ${noteNames}`)
  })

  engine.on('stateChange', (state) => {
    const parts: string[] = []

    parts.push(`mode:${state.performanceMode}`)
    parts.push(`chord:${state.chordType}`)
    parts.push(`inv:${state.voicingOffset}`)

    if (state.keyMode.enabled) {
      const keyName = NOTE_NAMES[state.keyMode.root]
      const scaleName = SCALES[state.keyMode.scale]?.name ?? state.keyMode.scale
      parts.push(`key:${keyName} ${scaleName}`)
    }

    if (state.performanceMode === 'arp') {
      parts.push(`bpm:${state.arp.bpm}`)
      parts.push(`oct:${state.arp.octaves}`)
    }

    // Only log on meaningful changes (not every tick)
    // For now, log all state changes; ink UI will replace this
  })

  console.log()
  if (detectedProfile) {
    console.log(`Ready! Profile: ${detectedProfile.name}`)
  } else {
    console.log('Ready! Play your MPK Mini or use keyboard:')
  }
  console.log('  a s d f g h j k = C D E F G A B C')
  console.log('  w e   t y u     = C# D#  F# G# A#')
  console.log()
  if (!detectedProfile) {
    console.log('Pad hits (Bank A) select chord type:')
    console.log('  Pad 1=Maj  2=Min  3=7  4=Maj7')
    console.log('  Pad 5=Min7 6=Sus2 7=Sus4 8=Dim')
    console.log()
  }

  // ── Graceful shutdown ─────────────────────────────────────
  let shuttingDown = false
  const shutdown = () => {
    if (shuttingDown) {
      // Second ctrl+c = force kill
      console.log('\nForce exit.')
      process.exit(1)
    }
    shuttingDown = true
    console.log('\nShutting down...')
    engine.shutdown()
    fluidsynth?.stop()

    // Force exit after 500ms if native bindings hold the event loop open
    setTimeout(() => process.exit(0), 500).unref()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

/**
 * Run the interactive calibration wizard in a standalone mode.
 */
async function runCalibrationMode(midi: import('./midi/io.js').MidiIO): Promise<void> {
  // Open the first available MIDI input port for calibration
  const inputs = midi.listInputs()
  if (inputs.length === 0) {
    console.log('⚠ No MIDI input ports found. Connect a MIDI controller and try again.')
    process.exit(1)
  }

  const opened = midi.openInput(0)
  if (!opened) {
    console.log(`⚠ Could not open MIDI input: ${inputs[0]}`)
    process.exit(1)
  }

  console.log(`✓ MIDI input: ${inputs[0]}`)
  console.log()

  // Pass the name override so calibrate.ts uses it directly and saves only once
  const profile = await runCalibration(midi, calibrateAsName ?? undefined)

  const filename = profile.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') + '.json'

  console.log()
  console.log('Calibration complete!')
  console.log(`  Profile: ${profile.name}`)
  console.log(`  File:    config/midi-devices/${filename}`)
  console.log()
  console.log(`Run again with --profile "${profile.name}" to use it.`)

  midi.close()
  process.exit(0)
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
