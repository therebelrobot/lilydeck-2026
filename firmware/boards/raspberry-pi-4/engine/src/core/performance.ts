/**
 * Performance modes: transform a held chord into rhythmic patterns.
 *
 * Each mode is a generator-like class that, given a set of chord notes,
 * produces timed MIDI events via callbacks.
 */

import type { ArpConfig, StrumConfig } from './types.js'

export interface NoteEvent {
  note: number
  velocity: number
  channel: number
  /** Duration in ms (0 = use note-off from release) */
  durationMs: number
}

export type NoteOnCallback = (event: NoteEvent) => void
export type NoteOffCallback = (note: number, channel: number) => void

// ── Arpeggiator ─────────────────────────────────────────────

export class Arpeggiator {
  private timer: ReturnType<typeof setInterval> | null = null
  private position = 0
  private direction: 1 | -1 = 1
  private currentNotes: number[] = []
  private config: ArpConfig

  constructor(
    private onNoteOn: NoteOnCallback,
    private onNoteOff: NoteOffCallback,
    private channel: number,
  ) {
    this.config = {
      direction: 'up',
      bpm: 120,
      subdivision: 2,
      octaves: 1,
    }
  }

  updateConfig(config: Partial<ArpConfig>): void {
    this.config = { ...this.config, ...config }
    // If running, restart with new timing
    if (this.timer && this.currentNotes.length > 0) {
      this.start(this.currentNotes)
    }
  }

  start(chordNotes: number[]): void {
    this.stop()

    if (chordNotes.length === 0) return

    // Expand notes across octaves
    this.currentNotes = []
    for (let oct = 0; oct < this.config.octaves; oct++) {
      for (const note of chordNotes) {
        this.currentNotes.push(note + oct * 12)
      }
    }

    // Sort ascending
    this.currentNotes.sort((a, b) => a - b)

    this.position = 0
    this.direction = 1

    const intervalMs = (60_000 / this.config.bpm) / this.config.subdivision
    const noteDuration = intervalMs * 0.8 // 80% gate

    this.timer = setInterval(() => {
      this.tick(noteDuration)
    }, intervalMs)

    // Play first note immediately
    this.tick(noteDuration)
  }

  private tick(durationMs: number): void {
    const notes = this.currentNotes
    if (notes.length === 0) return

    const note = notes[this.position]

    this.onNoteOn({
      note,
      velocity: 100,
      channel: this.channel,
      durationMs,
    })

    // Schedule note-off
    setTimeout(() => {
      this.onNoteOff(note, this.channel)
    }, durationMs)

    // Advance position
    switch (this.config.direction) {
      case 'up':
        this.position = (this.position + 1) % notes.length
        break
      case 'down':
        this.position = this.position - 1
        if (this.position < 0) this.position = notes.length - 1
        break
      case 'updown':
        this.position += this.direction
        if (this.position >= notes.length - 1) {
          this.position = notes.length - 1
          this.direction = -1
        } else if (this.position <= 0) {
          this.position = 0
          this.direction = 1
        }
        break
      case 'random':
        this.position = Math.floor(Math.random() * notes.length)
        break
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    // Send note-offs for any lingering notes
    for (const note of this.currentNotes) {
      this.onNoteOff(note, this.channel)
    }
    this.currentNotes = []
    this.position = 0
  }

  get isRunning(): boolean {
    return this.timer !== null
  }
}

// ── Strum ────────────────────────────────────────────────────

export class Strummer {
  private timeouts: ReturnType<typeof setTimeout>[] = []

  constructor(
    private onNoteOn: NoteOnCallback,
    private onNoteOff: NoteOffCallback,
    private channel: number,
  ) { }

  /**
   * Fire a single strum of the given chord notes.
   * Unlike the arp, this is a one-shot: call it on each note-on.
   */
  strum(chordNotes: number[], config: StrumConfig, baseVelocity: number): void {
    this.cancel()

    const notes = config.direction === 'up'
      ? [...chordNotes].sort((a, b) => a - b)
      : [...chordNotes].sort((a, b) => b - a)

    const holdMs = 800 // how long the strummed chord rings

    notes.forEach((note, i) => {
      const delay = i * config.spreadMs
      const velocity = Math.max(
        30,
        Math.round(baseVelocity * (1 - config.velocityDecay * i)),
      )

      const onTimeout = setTimeout(() => {
        this.onNoteOn({
          note,
          velocity,
          channel: this.channel,
          durationMs: holdMs,
        })
      }, delay)
      this.timeouts.push(onTimeout)

      const offTimeout = setTimeout(() => {
        this.onNoteOff(note, this.channel)
      }, delay + holdMs)
      this.timeouts.push(offTimeout)
    })
  }

  cancel(): void {
    for (const t of this.timeouts) clearTimeout(t)
    this.timeouts = []
  }
}

// ── Harp (slow bidirectional cascade) ───────────────────────

export class HarpCascade {
  private timeouts: ReturnType<typeof setTimeout>[] = []

  constructor(
    private onNoteOn: NoteOnCallback,
    private onNoteOff: NoteOffCallback,
    private channel: number,
  ) { }

  /**
   * Play a harp-like cascade: notes spread out with longer gaps,
   * ascending then descending.
   */
  cascade(chordNotes: number[], baseVelocity: number): void {
    this.cancel()

    const sorted = [...chordNotes].sort((a, b) => a - b)
    // Build up-then-down sequence
    const sequence = [
      ...sorted,
      ...sorted.slice(1, -1).reverse(),
    ]

    const spreadMs = 80
    const holdMs = 600

    sequence.forEach((note, i) => {
      const delay = i * spreadMs
      const velocity = Math.max(40, baseVelocity - i * 5)

      const onT = setTimeout(() => {
        this.onNoteOn({
          note,
          velocity,
          channel: this.channel,
          durationMs: holdMs,
        })
      }, delay)
      this.timeouts.push(onT)

      const offT = setTimeout(() => {
        this.onNoteOff(note, this.channel)
      }, delay + holdMs)
      this.timeouts.push(offT)
    })
  }

  cancel(): void {
    for (const t of this.timeouts) clearTimeout(t)
    this.timeouts = []
  }
}
