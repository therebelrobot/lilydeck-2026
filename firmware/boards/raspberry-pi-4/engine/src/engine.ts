/**
 * Lilydeck Engine: the main coordinator.
 *
 * Wires MIDI input → control mapper → chord builder → performance modes → MIDI output.
 */

import { EventEmitter } from 'node:events'
import {
  type EngineState,
  type PerformanceMode,
  MIDI_CHANNELS,
  SCALES,
  createDefaultState,
  midiToLabel,
  midiToNoteName,
  NOTE_NAMES,
} from './core/types'
import { buildChord, getChordTypeKeys, getScaleKeys, type ChordResult } from './core/chords'
import { Arpeggiator, Strummer, HarpCascade } from './core/performance'
import type { MidiIO } from './midi/io'
import { MpkMiniMapper, type ControlEvent } from './midi/mpk-mini'

// ── Engine events ───────────────────────────────────────────

export interface EngineEvents {
  /** Fired whenever state changes (for UI updates) */
  stateChange: [state: Readonly<EngineState>]
  /** Fired when a chord is played */
  chordPlayed: [chord: ChordResult]
  /** Fired when a note is sent to output */
  noteOutput: [note: number, velocity: number, channel: number]
  /** Fired on errors */
  error: [message: string]
}

export class LilydeckEngine extends EventEmitter {
  private state: EngineState
  private midi: MidiIO
  private mapper: MpkMiniMapper
  private arp: Arpeggiator
  private strummer: Strummer
  private harp: HarpCascade
  private lastChord: ChordResult | null = null
  private sustainHeld = false

  constructor(midi: MidiIO) {
    super()
    this.state = createDefaultState()
    this.midi = midi
    this.mapper = new MpkMiniMapper()

    // Performance mode instances — all output on the performance channel
    const perfChannel = MIDI_CHANNELS.performance

    this.arp = new Arpeggiator(
      (event) => {
        this.midi.sendNoteOn(event.channel, event.note, event.velocity)
        this.emit('noteOutput', event.note, event.velocity, event.channel)
      },
      (note, ch) => this.midi.sendNoteOff(ch, note),
      perfChannel,
    )

    this.strummer = new Strummer(
      (event) => {
        this.midi.sendNoteOn(event.channel, event.note, event.velocity)
        this.emit('noteOutput', event.note, event.velocity, event.channel)
      },
      (note, ch) => this.midi.sendNoteOff(ch, note),
      perfChannel,
    )

    this.harp = new HarpCascade(
      (event) => {
        this.midi.sendNoteOn(event.channel, event.note, event.velocity)
        this.emit('noteOutput', event.note, event.velocity, event.channel)
      },
      (note, ch) => this.midi.sendNoteOff(ch, note),
      perfChannel,
    )

    // Listen for MIDI input
    this.midi.on('message', (msg) => this.handleMidi(msg))
  }

  // ── MIDI message handler ──────────────────────────────────

  private handleMidi(raw: import('./midi/io').MidiMessage): void {
    const event = this.mapper.map(raw)
    this.handleControl(event)
  }

  private handleControl(event: ControlEvent): void {
    switch (event.type) {
      case 'rootNote':
        this.onRootNote(event.note, event.velocity)
        break
      case 'rootNoteOff':
        this.onRootNoteOff(event.note)
        break
      case 'chordTypeSelect':
        this.state.chordType = event.chordType
        this.emitState()
        // Re-trigger if a note is held
        if (this.state.currentRoot !== null) {
          this.onRootNote(this.state.currentRoot, 100)
        }
        break
      case 'encoder':
        this.handleEncoder(event.action)
        break
      case 'sustain':
        this.sustainHeld = event.on
        if (!event.on && this.state.currentRoot === null) {
          this.allOff()
        }
        break
      case 'unknown':
        break
    }
  }

  // ── Note handling ─────────────────────────────────────────

  private onRootNote(note: number, velocity: number): void {
    // Clear previous chord
    this.clearActiveNotes()

    this.state.currentRoot = note
    const chord = buildChord(note, this.state)
    this.lastChord = chord

    switch (this.state.performanceMode) {
      case 'held':
        // Play all chord notes simultaneously
        for (const n of chord.notes) {
          this.midi.sendNoteOn(MIDI_CHANNELS.chord, n, velocity)
          this.state.activeNotes.set(n, MIDI_CHANNELS.chord)
          this.emit('noteOutput', n, velocity, MIDI_CHANNELS.chord)
        }
        break
      case 'arp':
        this.arp.updateConfig(this.state.arp)
        this.arp.start(chord.notes)
        break
      case 'strum':
        this.strummer.strum(chord.notes, this.state.strum, velocity)
        break
      case 'harp':
        this.harp.cascade(chord.notes, velocity)
        break
      case 'pattern':
        // TODO: step sequencer pattern mode
        // For now, fall back to arp
        this.arp.start(chord.notes)
        break
    }

    // Bass note
    if (this.state.bassEnabled) {
      this.midi.sendNoteOn(MIDI_CHANNELS.bass, chord.bassNote, Math.min(velocity, 100))
      this.state.activeNotes.set(chord.bassNote, MIDI_CHANNELS.bass)
      this.emit('noteOutput', chord.bassNote, velocity, MIDI_CHANNELS.bass)
    }

    this.emit('chordPlayed', chord)
    this.emitState()
  }

  private onRootNoteOff(note: number): void {
    // Only release if this is the currently held root
    // (ignore if a new root has already been pressed)
    if (this.state.currentRoot === note && !this.sustainHeld) {
      this.state.currentRoot = null
      this.allOff()
      this.emitState()
    }
  }

  private clearActiveNotes(): void {
    for (const [note, channel] of this.state.activeNotes) {
      this.midi.sendNoteOff(channel, note)
    }
    this.state.activeNotes.clear()
    this.arp.stop()
    this.strummer.cancel()
    this.harp.cancel()
  }

  private allOff(): void {
    this.clearActiveNotes()
    this.midi.allNotesOff(MIDI_CHANNELS.chord)
    this.midi.allNotesOff(MIDI_CHANNELS.performance)
    this.midi.allNotesOff(MIDI_CHANNELS.bass)
  }

  // ── Encoder handling ──────────────────────────────────────

  private handleEncoder(action: { type: string; value: number }): void {
    const v = action.value

    switch (action.type) {
      case 'voicing': {
        // Map 0-127 to -4..+4
        this.state.voicingOffset = Math.round((v / 127) * 8) - 4
        break
      }
      case 'arpRate': {
        // Map 0-127 to 40-240 BPM
        this.state.arp.bpm = Math.round(40 + (v / 127) * 200)
        if (this.arp.isRunning) {
          this.arp.updateConfig(this.state.arp)
        }
        break
      }
      case 'keyRoot': {
        // Map 0-127 to 0-11 (chromatic root)
        const root = Math.round((v / 127) * 11)
        this.state.keyMode.root = root
        break
      }
      case 'scaleSelect': {
        const keys = getScaleKeys()
        const idx = Math.round((v / 127) * (keys.length - 1))
        this.state.keyMode.scale = keys[idx]
        break
      }
      case 'performanceMode': {
        const modes: PerformanceMode[] = ['held', 'arp', 'strum', 'harp', 'pattern']
        const idx = Math.round((v / 127) * (modes.length - 1))
        this.setPerformanceMode(modes[idx])
        break
      }
      case 'strumSpeed': {
        // Map 0-127 to 10-80ms spread
        this.state.strum.spreadMs = Math.round(10 + (v / 127) * 70)
        break
      }
      case 'arpOctaves': {
        // Map 0-127 to 1-4 octaves
        this.state.arp.octaves = Math.round(1 + (v / 127) * 3)
        break
      }
      case 'volume': {
        // Pass through as CC7 on all channels
        this.midi.sendCC(MIDI_CHANNELS.chord, 7, v)
        this.midi.sendCC(MIDI_CHANNELS.performance, 7, v)
        this.midi.sendCC(MIDI_CHANNELS.bass, 7, v)
        break
      }
    }

    this.emitState()

    // Re-trigger chord if one is held
    if (this.state.currentRoot !== null && action.type === 'voicing') {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  // ── Public API ────────────────────────────────────────────

  setPerformanceMode(mode: PerformanceMode): void {
    this.allOff()
    this.state.performanceMode = mode
    this.emitState()

    // Re-trigger if note held
    if (this.state.currentRoot !== null) {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  toggleKeyMode(): void {
    this.state.keyMode.enabled = !this.state.keyMode.enabled
    this.emitState()
  }

  toggleBass(): void {
    this.state.bassEnabled = !this.state.bassEnabled
    if (!this.state.bassEnabled) {
      this.midi.allNotesOff(MIDI_CHANNELS.bass)
    }
    this.emitState()
  }

  cycleChordType(direction: 1 | -1 = 1): void {
    const keys = getChordTypeKeys()
    const current = keys.indexOf(this.state.chordType)
    const next = (current + direction + keys.length) % keys.length
    this.state.chordType = keys[next]
    this.emitState()
  }

  getState(): Readonly<EngineState> {
    return this.state
  }

  getLastChord(): ChordResult | null {
    return this.lastChord
  }

  shutdown(): void {
    this.allOff()
    this.midi.close()
  }

  // ── Internal ──────────────────────────────────────────────

  private emitState(): void {
    this.emit('stateChange', this.state)
  }
}
