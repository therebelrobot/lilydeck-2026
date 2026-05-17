/**
 * FluidSynth integration via stdin shell commands.
 *
 * We spawn FluidSynth and send commands directly through its stdin shell.
 * No TCP server, no virtual MIDI ports, no aconnect, no CoreMIDI routing.
 *
 * Commands: `noteon <chan> <note> <vel>`, `noteoff <chan> <note>`,
 *           `cc <chan> <cc> <val>`, `prog <chan> <program>`
 *
 * The stdin pipe stays open for the lifetime of the engine, which also
 * keeps the FluidSynth process alive.
 *
 * Prerequisites:
 *   macOS:  brew install fluid-synth
 *   Linux:  sudo apt install fluidsynth fluid-soundfont-gm
 */

import { spawn, execSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { PlatformConfig } from '../config/platform'

export class FluidSynthManager {
  private process: ChildProcess | null = null
  private config: PlatformConfig
  private ready = false

  constructor(config: PlatformConfig) {
    this.config = config
  }

  static isAvailable(): boolean {
    try {
      execSync('which fluidsynth', { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }

  /**
   * Start FluidSynth and wait for it to be ready.
   */
  start(): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.process) {
        console.warn('[fluidsynth] Already running')
        resolve(true)
        return
      }

      if (!FluidSynthManager.isAvailable()) {
        const installCmd = this.config.platform === 'macos'
          ? 'brew install fluid-synth'
          : 'sudo apt install fluidsynth fluid-soundfont-gm'
        console.error(`[fluidsynth] Not installed. Run:\n  ${installCmd}`)
        resolve(false)
        return
      }

      if (!existsSync(this.config.soundfont)) {
        const hint = this.config.platform === 'macos'
          ? 'Download FluidR3_GM.sf2 and set LILYDECK_SOUNDFONT in .env'
          : 'Install with: sudo apt install fluid-soundfont-gm'
        console.error(`[fluidsynth] Soundfont not found: ${this.config.soundfont}\n  ${hint}`)
        resolve(false)
        return
      }

      const args = [
        '-n',                                            // no MIDI input
        '-a', this.config.audioDriver,                   // audio driver
        '-r', String(this.config.sampleRate),             // sample rate
        '-g', String(this.config.gain),                   // gain
        '-z', String(this.config.bufferSize),             // audio buffer size
        '-c', String(this.config.bufferCount),            // audio buffer count
        '-o', `synth.polyphony=${this.config.polyphony}`, // polyphony
        this.config.soundfont,
      ]

      console.log(`[fluidsynth] Starting: fluidsynth ${args.join(' ')}`)

      this.process = spawn('fluidsynth', args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      this.process.stdin?.on('error', () => { })

      // Wait for the ">" prompt which means FluidSynth is ready
      let resolved = false
      this.process.stdout?.on('data', (data: Buffer) => {
        const text = data.toString()
        if (!resolved && text.includes('>')) {
          resolved = true
          this.ready = true
          resolve(true)
        }
        // Log non-prompt lines
        for (const line of text.split('\n')) {
          const trimmed = line.trim()
          if (trimmed && trimmed !== '>' && !trimmed.startsWith('>')) {
            console.log(`[fluidsynth] ${trimmed}`)
          }
        }
      })

      this.process.stderr?.on('data', (data: Buffer) => {
        const line = data.toString().trim()
        if (line) console.error(`[fluidsynth] ${line}`)
      })

      this.process.on('exit', (code) => {
        console.log(`[fluidsynth] Exited with code ${code}`)
        this.process = null
        this.ready = false
        if (!resolved) {
          resolved = true
          resolve(false)
        }
      })

      // Timeout if FluidSynth never becomes ready
      setTimeout(() => {
        if (!resolved) {
          resolved = true
          // It might still work — the prompt detection could have missed
          this.ready = this.process !== null
          resolve(this.ready)
        }
      }, 5000)
    })
  }

  /**
   * Send a command to FluidSynth via stdin.
   */
  private send(cmd: string): void {
    if (this.process?.stdin?.writable) {
      this.process.stdin.write(cmd + '\n')
    }
  }

  // ── MIDI output ───────────────────────────────────────────

  sendNoteOn(channel: number, note: number, velocity: number): void {
    this.send(`noteon ${channel} ${note} ${velocity}`)
  }

  sendNoteOff(channel: number, note: number): void {
    this.send(`noteoff ${channel} ${note}`)
  }

  sendCC(channel: number, cc: number, value: number): void {
    this.send(`cc ${channel} ${cc} ${value}`)
  }

  allNotesOff(channel: number): void {
    this.send(`cc ${channel} 123 0`)
  }

  programChange(channel: number, program: number): void {
    this.send(`prog ${channel} ${program}`)
  }

  /**
   * Stop FluidSynth.
   */
  stop(): void {
    if (this.process) {
      this.send('quit')
      setTimeout(() => {
        if (this.process) {
          this.process.kill('SIGTERM')
          this.process = null
        }
      }, 500)
      this.ready = false
      console.log('[fluidsynth] Stopped')
    }
  }

  get isReady(): boolean {
    return this.ready
  }

  get isRunning(): boolean {
    return this.process !== null
  }
}
