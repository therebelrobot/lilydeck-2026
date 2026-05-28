/**
 * Lilydeck Engine: the main coordinator.
 *
 * Wires MIDI input → control mapper → chord builder → performance modes → MIDI output.
 */

import { EventEmitter } from 'node:events'
import {
  type EngineState,
  type PerformanceMode,
  type BaseQuality,
  MIDI_CHANNELS,
  SCALES,
  DENSITY_LABELS,
  DENSITY_MAX,
  createDefaultState,
  createDefaultModifiers,
  midiToLabel,
  midiToNoteName,
  NOTE_NAMES,
} from './core/types.js'
import { buildChord, getScaleKeys, resolveChord, type ChordResult } from './core/chords.js'
import { Arpeggiator, Strummer, HarpCascade } from './core/performance.js'
import type { MidiIO } from './midi/io.js'
import { DeviceController } from './midi/device-controller.js'
import type { DeviceProfile } from './config/midi-devices.js'
import type { ModifierKey } from './config/midi-devices.js'
import { getDefaultProfile } from './config/midi-devices.js'
import type { ControlEvent } from './midi/device-controller.js'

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
  private mapper: DeviceController
  private arp: Arpeggiator
  private strummer: Strummer
  private harp: HarpCascade
  private lastChord: ChordResult | null = null
  private sustainHeld = false

  constructor(midi: MidiIO, profile?: DeviceProfile) {
    super()
    this.state = createDefaultState()
    this.midi = midi
    this.mapper = new DeviceController(profile ?? getDefaultProfile())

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

    // Print initial pad status so the user sees the default state on startup
    this.printPadStatus()
  }

  // ── MIDI message handler ──────────────────────────────────

  private handleMidi(raw: import('./midi/io.js').MidiMessage): void {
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
      case 'baseQualitySelect':
        this.onBaseQualitySelect(event.quality)
        break
      case 'baseQualityRelease':
        this.onBaseQualityRelease(event.quality)
        break
      case 'modifierToggle':
        this.onModifierPress(event.modifier)
        break
      case 'modifierRelease':
        this.onModifierRelease(event.modifier)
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

  // ── Base quality pad handling ─────────────────────────────

  /**
   * Handle a base quality pad press (momentary — active while held).
   *
   * Always activates the pressed quality. No toggle logic.
   */
  private onBaseQualitySelect(quality: BaseQuality): void {
    this.state.baseQuality = quality

    // Update chordType display string from resolved chord
    this.syncChordTypeDisplay()
    this.printPadStatus('press')
    this.emitState()

    // Re-trigger chord if a note is currently held
    if (this.state.currentRoot !== null) {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  /**
   * Handle a base quality pad release (momentary — deactivate on release).
   *
   * Only deactivates if the released quality matches the current state.
   * If a different pad was pressed in the meantime, the release is ignored.
   */
  private onBaseQualityRelease(quality: BaseQuality): void {
    if (this.state.baseQuality !== quality) {
      // A different pad is active — ignore this release
      return
    }

    this.state.baseQuality = null

    // Update chordType display string from resolved chord
    this.syncChordTypeDisplay()
    this.printPadStatus('release')
    this.emitState()

    // Re-trigger chord if a note is currently held
    if (this.state.currentRoot !== null) {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  // ── Modifier pad handling ─────────────────────────────────

  /**
   * Handle a modifier pad press (momentary — active while held).
   *
   * Always activates the modifier. m7/M7 mutual exclusion still applies.
   */
  private onModifierPress(modifier: ModifierKey): void {
    const mods = this.state.modifiers

    // Activate the modifier
    mods[modifier] = true

    // m7/M7 mutual exclusion: last-pressed wins
    if (modifier === 'minorSeventh') {
      mods.majorSeventh = false
    } else if (modifier === 'majorSeventh') {
      mods.minorSeventh = false
    }

    // Update chordType display string from resolved chord
    this.syncChordTypeDisplay()
    this.printPadStatus('press')
    this.emitState()

    // Re-trigger chord if a note is currently held
    if (this.state.currentRoot !== null) {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  /**
   * Handle a modifier pad release (momentary — deactivate on release).
   *
   * Deactivates the modifier and re-triggers the held chord.
   */
  private onModifierRelease(modifier: ModifierKey): void {
    this.state.modifiers[modifier] = false

    // Update chordType display string from resolved chord
    this.syncChordTypeDisplay()
    this.printPadStatus('release')
    this.emitState()

    // Re-trigger chord if a note is currently held
    if (this.state.currentRoot !== null) {
      this.onRootNote(this.state.currentRoot, 100)
    }
  }

  /**
   * Update state.chordType display string to reflect the current
   * base + modifiers (for console output and UI status bar).
   */
  private syncChordTypeDisplay(): void {
    const resolved = resolveChord(this.state.baseQuality, this.state.modifiers)
    this.state.chordType = resolved.displaySuffix || 'Major'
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
        if (!this.state.keyMode.enabled) {
          this.state.keyMode.enabled = true
          console.log('[key-mode] Auto-enabled Key Mode (keyRoot encoder used)')
        }
        break
      }
      case 'scaleSelect': {
        const keys = getScaleKeys()
        const idx = Math.round((v / 127) * (keys.length - 1))
        this.state.keyMode.scale = keys[idx]
        if (!this.state.keyMode.enabled) {
          this.state.keyMode.enabled = true
          console.log('[key-mode] Auto-enabled Key Mode (scaleSelect encoder used)')
        }
        break
      }
      case 'performanceMode': {
        const modes: PerformanceMode[] = ['held', 'arp', 'strum', 'harp', 'pattern']
        const idx = Math.round((v / 127) * (modes.length - 1))
        this.setPerformanceMode(modes[idx])
        break
      }
      case 'strumSpeed': {
        if (this.state.performanceMode === 'strum') {
          // Map 0-127 to 10-80ms spread
          this.state.strum.spreadMs = Math.round(10 + (v / 127) * 70)
        } else {
          // Context-sensitive: density control in non-strum modes
          this.state.chordDensity = Math.round((v / 127) * DENSITY_MAX)
        }
        break
      }
      case 'arpOctaves': {
        if (this.state.performanceMode === 'arp') {
          // Map 0-127 to 1-4 octaves
          this.state.arp.octaves = Math.round(1 + (v / 127) * 3)
        } else {
          // Context-sensitive: density control in non-arp modes
          this.state.chordDensity = Math.round((v / 127) * DENSITY_MAX)
        }
        break
      }
      case 'chordDensity': {
        // Direct density control (if ever mapped explicitly)
        this.state.chordDensity = Math.round((v / 127) * DENSITY_MAX)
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

    this.printEncoderStatus(action)
    this.emitState()

    // Re-trigger chord if one is held
    // Determine the effective action for re-trigger purposes
    const effectiveAction = this.getEffectiveEncoderAction(action.type)
    if (this.state.currentRoot !== null && ['voicing', 'keyRoot', 'scaleSelect', 'chordDensity'].includes(effectiveAction)) {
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

  /**
   * Cycle through base qualities.
   */
  cycleBaseQuality(direction: 1 | -1 = 1): void {
    const qualities: BaseQuality[] = ['major', 'minor', 'sus', 'dim', 'aug']
    const current = this.state.baseQuality ?? 'major'
    const currentIdx = qualities.indexOf(current)
    const nextIdx = (currentIdx + direction + qualities.length) % qualities.length
    const next = qualities[nextIdx]
    // If cycling back to major, set to null (default)
    this.state.baseQuality = next === 'major' ? null : next
    this.syncChordTypeDisplay()
    this.emitState()
  }

  /**
   * Reset all modifiers to defaults (all off).
   */
  resetModifiers(): void {
    this.state.modifiers = createDefaultModifiers()
    this.syncChordTypeDisplay()
    this.emitState()
  }

  getState(): Readonly<EngineState> {
    return this.state
  }

  getLastChord(): ChordResult | null {
    return this.lastChord
  }

  /**
   * Update the device profile at runtime (e.g., after re-calibration).
   */
  updateDeviceProfile(profile: DeviceProfile): void {
    this.mapper.updateProfile(profile)
  }

  shutdown(): void {
    this.allOff()
    this.midi.close()
  }

  // ── Internal ──────────────────────────────────────────────

  /**
   * Determine what an encoder action effectively controls given the
   * current performance mode. CC6 (strumSpeed) and CC7 (arpOctaves)
   * are remapped to chordDensity when their native mode is not active.
   */
  private getEffectiveEncoderAction(actionType: string): string {
    if (actionType === 'strumSpeed' && this.state.performanceMode !== 'strum') {
      return 'chordDensity'
    }
    if (actionType === 'arpOctaves' && this.state.performanceMode !== 'arp') {
      return 'chordDensity'
    }
    return actionType
  }

  /**
   * Print the current pad status (base quality + active modifiers)
   * to the terminal whenever pad state changes.
   */
  private printPadStatus(action: 'press' | 'release' = 'press'): void {
    const BASE_LABELS: Record<string, string> = {
      major: 'Maj',
      minor: 'Min',
      sus: 'Sus',
      dim: 'Dim',
      aug: 'Aug',
    }

    const base = this.state.baseQuality ?? 'major'
    const baseLabel = BASE_LABELS[base] ?? base

    const mods: string[] = []
    if (this.state.modifiers.sixth) mods.push('6')
    if (this.state.modifiers.minorSeventh) mods.push('m7')
    if (this.state.modifiers.majorSeventh) mods.push('M7')
    if (this.state.modifiers.ninth) mods.push('9')

    const actionIcon = action === 'press' ? '▼' : '▲'
    let line = `[chord] ${actionIcon} ${baseLabel}`
    if (mods.length > 0) {
      line += ` | ${mods.join(' ')}`
    }

    // Show resolved chord name when modifiers compose into a named chord
    if (mods.length > 0) {
      const resolved = resolveChord(this.state.baseQuality, this.state.modifiers)
      if (resolved.displaySuffix) {
        line += `  →  ${resolved.displaySuffix}`
      }
    }

    console.log(line)
  }

  /**
   * Render a visual bar using block characters.
   */
  private renderBar(value: number, max: number, width: number = 10): string {
    const filled = Math.round((value / max) * width)
    return '█'.repeat(Math.max(0, Math.min(filled, width))) + '░'.repeat(Math.max(0, width - filled))
  }

  /**
   * Print encoder status to the terminal when an encoder value changes.
   * Format varies by encoder type: value-based, selection-based, or timing-based.
   */
  private printEncoderStatus(action: { type: string; value: number }): void {
    const v = action.value

    switch (action.type) {
      case 'voicing': {
        const offset = this.state.voicingOffset
        // Map offset from -4..+4 to 0..8 for bar display
        const displayVal = offset + 4
        const sign = offset >= 0 ? '+' : ''
        console.log(`[encoder] Voicing: ${this.renderBar(displayVal, 8)} ${sign}${offset}`)
        break
      }
      case 'arpRate': {
        const bpm = this.state.arp.bpm
        const active = this.state.performanceMode === 'arp' ? '  ♪ active' : ''
        console.log(`[encoder] Arp Rate: ${this.renderBar(bpm - 40, 200)} ${bpm} BPM${active}`)
        break
      }
      case 'keyRoot': {
        const noteName = NOTE_NAMES[this.state.keyMode.root]
        const keyStatus = this.state.keyMode.enabled ? '🔑 active' : 'inactive'
        console.log(`[encoder] Key: ${noteName}  (${keyStatus})`)
        break
      }
      case 'scaleSelect': {
        const scale = SCALES[this.state.keyMode.scale]
        const scaleName = scale ? scale.name : this.state.keyMode.scale
        const keyStatus = this.state.keyMode.enabled ? '🔑 active' : 'inactive'
        console.log(`[encoder] Scale: ${scaleName}  (${keyStatus})`)
        break
      }
      case 'performanceMode': {
        const MODE_LABELS: Record<PerformanceMode, string> = {
          held: 'Off',
          arp: 'Arpeggio',
          strum: 'Strum',
          harp: 'Harp Cascade',
          pattern: 'Pattern',
        }
        const label = MODE_LABELS[this.state.performanceMode]
        console.log(`[encoder] Perf Mode: ${label}`)
        break
      }
      case 'strumSpeed': {
        if (this.state.performanceMode === 'strum') {
          const spreadMs = this.state.strum.spreadMs
          // spreadMs ranges 10–80
          console.log(`[encoder] Strum Speed: ${this.renderBar(spreadMs - 10, 70)} ${spreadMs}ms  ♪ active`)
        } else {
          this.printDensityStatus()
        }
        break
      }
      case 'arpOctaves': {
        if (this.state.performanceMode === 'arp') {
          const octaves = this.state.arp.octaves
          // octaves ranges 1–4
          console.log(`[encoder] Arp Octaves: ${this.renderBar(octaves - 1, 3)} ${octaves}  ♪ active`)
        } else {
          this.printDensityStatus()
        }
        break
      }
      case 'chordDensity': {
        this.printDensityStatus()
        break
      }
      case 'volume': {
        console.log(`[encoder] Volume: ${this.renderBar(v, 127)} ${v}/127`)
        break
      }
    }
  }

  /**
   * Print chord density status to the terminal.
   */
  private printDensityStatus(): void {
    const d = this.state.chordDensity
    const label = DENSITY_LABELS[d] ?? `Level ${d}`
    console.log(`[encoder] Density: ${this.renderBar(d, DENSITY_MAX, 5)} ${d}/${DENSITY_MAX} (${label})`)
  }

  private emitState(): void {
    this.emit('stateChange', this.state)
  }
}
