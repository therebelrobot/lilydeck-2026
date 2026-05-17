#!/usr/bin/env node
/**
 * Orchid Engine — entry point.
 *
 * Usage:
 *   npx tsx src/index.ts              # auto-detect MPK Mini, mock if absent
 *   npx tsx src/index.ts --mock       # force mock MIDI (keyboard simulation)
 *   npx tsx src/index.ts --no-synth   # skip FluidSynth, MIDI output only
 *   npx tsx src/index.ts --list       # list available MIDI ports and exit
 */

import { createMidiIO } from './midi/io'
import { OrchidEngine } from './engine'
import { FluidSynthManager } from './synth/fluidsynth'
import {
  midiToLabel,
  midiToNoteName,
  NOTE_NAMES,
  CHORD_TEMPLATES,
  SCALES,
} from './core/types'

// ── Parse args ──────────────────────────────────────────────

const args = process.argv.slice(2)
const forceMock = args.includes('--mock')
const noSynth = args.includes('--no-synth')
const listPorts = args.includes('--list')

async function main() {
  console.log('╔══════════════════════════════════════╗')
  console.log('║        🌸 ORCHID ENGINE v0.1         ║')
  console.log('║   chord synth for Akai MPK Mini II   ║')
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

  // Try to find and open the MPK Mini
  const inputs = midi.listInputs()
  const mpkIndex = inputs.findIndex((n) =>
    n.toLowerCase().includes('mpk') || n.toLowerCase().includes('akai'),
  )

  if (mpkIndex >= 0) {
    midi.openInput(mpkIndex)
    console.log(`✓ MIDI input:  ${inputs[mpkIndex]}`)
  } else if (!forceMock) {
    console.log('⚠ MPK Mini not found. Available inputs:')
    inputs.forEach((n, i) => console.log(`    [${i}] ${n}`))
    console.log('  Falling back to mock MIDI (keyboard simulation)')
    console.log('  Keys a-k = C4-C5, like a piano row')
    console.log()
  }

  // Open a virtual MIDI output port
  const virtualPortName = 'Orchid Engine'
  midi.openVirtualOutput(virtualPortName)
  console.log(`✓ MIDI output: ${virtualPortName} (virtual)`)

  // ── FluidSynth ──────────────────────────────────────────
  let fluidsynth: FluidSynthManager | null = null

  if (!noSynth) {
    if (FluidSynthManager.isAvailable()) {
      fluidsynth = new FluidSynthManager()
      const started = fluidsynth.start()
      if (started) {
        console.log('✓ FluidSynth:  starting...')
        // Allow FluidSynth to boot, then connect MIDI ports
        setTimeout(() => {
          fluidsynth?.connectMidiPort(virtualPortName)
          console.log('✓ MIDI routing: connected')
        }, 2000)
      }
    } else {
      console.log('⚠ FluidSynth not installed — MIDI output only')
      console.log('  Install: sudo apt install fluidsynth fluid-soundfont-gm')
    }
  } else {
    console.log('⚠ Synth disabled (--no-synth)')
  }

  // ── Create engine ───────────────────────────────────────
  const engine = new OrchidEngine(midi)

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
  console.log('Ready! Play your MPK Mini or use keyboard:')
  console.log('  a s d f g h j k = C D E F G A B C')
  console.log('  w e   t y u     = C# D#  F# G# A#')
  console.log()
  console.log('Pad hits (Bank A) select chord type:')
  console.log('  Pad 1=Maj  2=Min  3=7  4=Maj7')
  console.log('  Pad 5=Min7 6=Sus2 7=Sus4 8=Dim')
  console.log()

  // ── Graceful shutdown ─────────────────────────────────────
  const shutdown = () => {
    console.log('\nShutting down...')
    engine.shutdown()
    fluidsynth?.stop()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
