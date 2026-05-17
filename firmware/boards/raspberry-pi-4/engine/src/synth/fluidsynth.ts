/**
 * FluidSynth integration.
 *
 * Manages a FluidSynth process for onboard sound synthesis.
 * The chord engine sends MIDI to a virtual ALSA port;
 * FluidSynth listens on that port and renders audio.
 *
 * Prerequisites on the Pi:
 *   sudo apt install fluidsynth fluid-soundfont-gm
 *
 * Default GM soundfont lives at:
 *   /usr/share/sounds/sf2/FluidR3_GM.sf2
 */

import { spawn, execSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

export interface FluidSynthConfig {
  /** Path to soundfont file */
  soundfont: string
  /** Audio driver: 'alsa', 'pulseaudio', 'jack' */
  audioDriver: string
  /** Sample rate */
  sampleRate: number
  /** Audio buffer size */
  bufferSize: number
  /** Buffer count (periods) */
  bufferCount: number
  /** Gain (0.0 - 5.0) */
  gain: number
  /** Polyphony limit (keep low on Pi) */
  polyphony: number
  /** Virtual MIDI port name to listen on */
  midiPortName: string
}

const DEFAULT_SOUNDFONT_PATHS = [
  '/usr/share/sounds/sf2/FluidR3_GM.sf2',
  '/usr/share/soundfonts/FluidR3_GM.sf2',
  '/usr/share/sounds/sf2/default-GM.sf2',
]

function findSoundfont(): string {
  for (const p of DEFAULT_SOUNDFONT_PATHS) {
    if (existsSync(p)) return p
  }
  return DEFAULT_SOUNDFONT_PATHS[0] // will fail with a clear error
}

const DEFAULT_CONFIG: FluidSynthConfig = {
  soundfont: findSoundfont(),
  audioDriver: 'alsa',
  sampleRate: 44100,
  bufferSize: 256,
  bufferCount: 2,
  gain: 0.8,
  polyphony: 32,
  midiPortName: 'orchid-engine',
}

export class FluidSynthManager {
  private process: ChildProcess | null = null
  private config: FluidSynthConfig

  constructor(config?: Partial<FluidSynthConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config }
  }

  /**
   * Check if FluidSynth is installed.
   */
  static isAvailable(): boolean {
    try {
      execSync('which fluidsynth', { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }

  /**
   * Start the FluidSynth daemon.
   * It will create a MIDI input port that our engine connects to.
   */
  start(): boolean {
    if (this.process) {
      console.warn('[fluidsynth] Already running')
      return true
    }

    if (!FluidSynthManager.isAvailable()) {
      console.error(
        '[fluidsynth] Not installed. Run:\n' +
        '  sudo apt install fluidsynth fluid-soundfont-gm',
      )
      return false
    }

    if (!existsSync(this.config.soundfont)) {
      console.error(
        `[fluidsynth] Soundfont not found: ${this.config.soundfont}\n` +
        '  Install with: sudo apt install fluid-soundfont-gm',
      )
      return false
    }

    const args = [
      '--server',                               // run as server (no interactive shell)
      '--no-shell',                              // no command prompt
      '--audio-driver', this.config.audioDriver,
      '--midi-driver', 'alsa_seq',               // ALSA sequencer for MIDI input
      '--sample-rate', String(this.config.sampleRate),
      '--audio-bufsize', String(this.config.bufferSize),
      '--audio-bufcount', String(this.config.bufferCount),
      '--gain', String(this.config.gain),
      '--polyphony', String(this.config.polyphony),
      '-o', `midi.alsa_seq.id=${this.config.midiPortName}`,
      this.config.soundfont,
    ]

    console.log(`[fluidsynth] Starting: fluidsynth ${args.join(' ')}`)

    this.process = spawn('fluidsynth', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    this.process.stdout?.on('data', (data: Buffer) => {
      const line = data.toString().trim()
      if (line) console.log(`[fluidsynth] ${line}`)
    })

    this.process.stderr?.on('data', (data: Buffer) => {
      const line = data.toString().trim()
      if (line) console.error(`[fluidsynth] ${line}`)
    })

    this.process.on('exit', (code) => {
      console.log(`[fluidsynth] Exited with code ${code}`)
      this.process = null
    })

    return true
  }

  /**
   * Stop the FluidSynth process.
   */
  stop(): void {
    if (this.process) {
      this.process.kill('SIGTERM')
      this.process = null
      console.log('[fluidsynth] Stopped')
    }
  }

  /**
   * Get the ALSA MIDI port name to connect to.
   * Use `aconnect` to wire the engine's virtual output to FluidSynth's input.
   */
  getMidiPortName(): string {
    return this.config.midiPortName
  }

  /**
   * Connect a virtual MIDI output port to FluidSynth's input
   * using aconnect. Call after both ports are open.
   */
  connectMidiPort(sourcePortName: string): boolean {
    try {
      // Give FluidSynth a moment to register its ALSA port
      execSync(
        `sleep 1 && aconnect "${sourcePortName}" "${this.config.midiPortName}"`,
        { stdio: 'ignore' },
      )
      console.log(
        `[fluidsynth] Connected "${sourcePortName}" → "${this.config.midiPortName}"`,
      )
      return true
    } catch (err) {
      console.error(
        `[fluidsynth] Failed to connect MIDI ports. ` +
        `Run 'aconnect -l' to debug.\n`,
        err,
      )
      return false
    }
  }

  get isRunning(): boolean {
    return this.process !== null
  }
}
