/**
 * MIDI I/O layer.
 *
 * Input:  Akai MPK Mini MKII (USB MIDI)
 * Output: Virtual MIDI port → FluidSynth (or any MIDI consumer)
 *
 * Uses @julusian/midi which is a maintained fork of node-midi
 * with N-API bindings (works on Pi 4 + Node 18+).
 *
 * If @julusian/midi isn't available (e.g. dev on macOS without
 * ALSA), falls back to a mock that logs to console.
 */

import { EventEmitter } from 'node:events'

// ── Types ───────────────────────────────────────────────────

export interface MidiMessage {
  /** Raw status byte */
  status: number
  /** Message type extracted from status */
  type: 'noteon' | 'noteoff' | 'cc' | 'pitchbend' | 'other'
  /** MIDI channel (0-15) */
  channel: number
  /** Data byte 1 (note number or CC number) */
  data1: number
  /** Data byte 2 (velocity or CC value) */
  data2: number
}

export interface MidiIO extends EventEmitter {
  listInputs(): string[]
  listOutputs(): string[]
  openInput(nameOrIndex: string | number): boolean
  openOutput(nameOrIndex: string | number): boolean
  openVirtualOutput(name: string): boolean
  sendNoteOn(channel: number, note: number, velocity: number): void
  sendNoteOff(channel: number, note: number): void
  sendCC(channel: number, cc: number, value: number): void
  allNotesOff(channel: number): void
  close(): void
}

// ── Parse raw MIDI bytes ────────────────────────────────────

function parseMessage(deltaTime: number, bytes: number[]): MidiMessage {
  const status = bytes[0]
  const channel = status & 0x0f
  const type = status & 0xf0
  const data1 = bytes[1] ?? 0
  const data2 = bytes[2] ?? 0

  let msgType: MidiMessage['type'] = 'other'
  if (type === 0x90 && data2 > 0) msgType = 'noteon'
  else if (type === 0x80 || (type === 0x90 && data2 === 0)) msgType = 'noteoff'
  else if (type === 0xb0) msgType = 'cc'
  else if (type === 0xe0) msgType = 'pitchbend'

  return { status, type: msgType, channel, data1, data2 }
}

// ── Real MIDI implementation ────────────────────────────────

async function createRealMidi(): Promise<MidiIO> {
  // Dynamic import so we can fall back gracefully
  const midi = await import('@julusian/midi')

  const input = new midi.Input()
  const output = new midi.Output()
  const emitter = new EventEmitter() as MidiIO

  emitter.listInputs = () => {
    const names: string[] = []
    for (let i = 0; i < input.getPortCount(); i++) {
      names.push(input.getPortName(i))
    }
    return names
  }

  emitter.listOutputs = () => {
    const names: string[] = []
    for (let i = 0; i < output.getPortCount(); i++) {
      names.push(output.getPortName(i))
    }
    return names
  }

  emitter.openInput = (nameOrIndex) => {
    const index = typeof nameOrIndex === 'number'
      ? nameOrIndex
      : emitter.listInputs().findIndex((n) =>
          n.toLowerCase().includes(String(nameOrIndex).toLowerCase()),
        )
    if (index < 0) return false
    input.openPort(index)
    input.on('message', (deltaTime: number, message: number[]) => {
      const msg = parseMessage(deltaTime, message)
      emitter.emit('message', msg)
      emitter.emit(msg.type, msg)
    })
    return true
  }

  emitter.openOutput = (nameOrIndex) => {
    const index = typeof nameOrIndex === 'number'
      ? nameOrIndex
      : emitter.listOutputs().findIndex((n) =>
          n.toLowerCase().includes(String(nameOrIndex).toLowerCase()),
        )
    if (index < 0) return false
    output.openPort(index)
    return true
  }

  emitter.openVirtualOutput = (name) => {
    output.openVirtualPort(name)
    return true
  }

  emitter.sendNoteOn = (ch, note, vel) => {
    output.sendMessage([0x90 | ch, note, vel])
    emitter.emit('send:noteon', ch, note, vel)
  }

  emitter.sendNoteOff = (ch, note) => {
    output.sendMessage([0x80 | ch, note, 0])
    emitter.emit('send:noteoff', ch, note)
  }

  emitter.sendCC = (ch, cc, val) => {
    output.sendMessage([0xb0 | ch, cc, val])
    emitter.emit('send:cc', ch, cc, val)
  }

  emitter.allNotesOff = (ch) => {
    // CC 123 = All Notes Off
    output.sendMessage([0xb0 | ch, 123, 0])
    emitter.emit('send:allnotesoff', ch)
  }

  emitter.close = () => {
    input.closePort()
    output.closePort()
  }

  return emitter
}

// ── Mock MIDI (for development without hardware) ────────────

function createMockMidi(): MidiIO {
  const emitter = new EventEmitter() as MidiIO

  emitter.listInputs = () => ['Mock Input (no hardware)']
  emitter.listOutputs = () => ['Mock Output (console)']
  emitter.openInput = () => {
    console.log('[mock-midi] Input opened (use keyboard simulation)')
    return true
  }
  emitter.openOutput = () => true
  emitter.openVirtualOutput = () => true
  emitter.sendNoteOn = (ch, note, vel) => {
    emitter.emit('send:noteon', ch, note, vel)
  }
  emitter.sendNoteOff = (ch, note) => {
    emitter.emit('send:noteoff', ch, note)
  }
  emitter.sendCC = (ch, cc, val) => {
    emitter.emit('send:cc', ch, cc, val)
  }
  emitter.allNotesOff = (ch) => {
    emitter.emit('send:allnotesoff', ch)
  }
  emitter.close = () => {
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }

  /**
   * Simulate note input from terminal keypresses for dev/testing.
   * Keys a-l map to C4-B4 (MIDI 60-71).
   */
  const keyMap: Record<string, number> = {
    a: 60, w: 61, s: 62, e: 63, d: 64, f: 65,
    t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72,
  }

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('data', (data) => {
      const key = data.toString()
      if (key === '\u0003') {
        // Restore terminal before exiting so the shell isn't broken
        process.stdin.setRawMode(false)
        // Emit SIGINT so the shutdown handler in index.ts runs
        // (cleaning up FluidSynth, MIDI ports, etc.)
        process.emit('SIGINT')
        return
      }
      const note = keyMap[key.toLowerCase()]
      if (note !== undefined) {
        const msg: MidiMessage = {
          status: 0x90,
          type: 'noteon',
          channel: 0,
          data1: note,
          data2: 100,
        }
        emitter.emit('message', msg)
        emitter.emit('noteon', msg)

        // Auto note-off after 300ms for key simulation
        setTimeout(() => {
          const off: MidiMessage = {
            status: 0x80,
            type: 'noteoff',
            channel: 0,
            data1: note,
            data2: 0,
          }
          emitter.emit('message', off)
          emitter.emit('noteoff', off)
        }, 300)
      }
    })
  }

  return emitter
}

// ── Factory ─────────────────────────────────────────────────

export async function createMidiIO(options?: {
  forceMock?: boolean
}): Promise<MidiIO> {
  if (options?.forceMock) {
    return createMockMidi()
  }
  try {
    return await createRealMidi()
  } catch {
    console.warn(
      '[midi] @julusian/midi not available, using mock MIDI.\n' +
      '       Install it with: npm install @julusian/midi',
    )
    return createMockMidi()
  }
}
