/**
 * Platform configuration via dotenv.
 *
 * Reads .env from the project root (firmware/boards/raspberry-pi-4/engine/.env)
 * and auto-detects platform if not specified.
 *
 * .env keys:
 *   LILYDECK_PLATFORM=linux|macos
 *   LILYDECK_SOUNDFONT=/path/to/sf2
 *   LILYDECK_AUDIO_DRIVER=alsa|coreaudio|pulseaudio|jack
 *   LILYDECK_SAMPLE_RATE=44100
 *   LILYDECK_BUFFER_SIZE=256
 *   LILYDECK_BUFFER_COUNT=2
 *   LILYDECK_GAIN=0.8
 *   LILYDECK_POLYPHONY=32
 */

import { existsSync } from 'node:fs'
import { platform as osPlatform } from 'node:os'
import dotenv from 'dotenv'

// Load .env from cwd (should be the engine directory)
dotenv.config()

// ── Platform detection ──────────────────────────────────────

export type Platform = 'linux' | 'macos'

function detectPlatform(): Platform {
  const os = osPlatform()
  if (os === 'darwin') return 'macos'
  return 'linux'
}

// ── Platform-specific defaults ──────────────────────────────

const SOUNDFONT_SEARCH_PATHS: Record<Platform, string[]> = {
  linux: [
    '/usr/share/sounds/sf2/FluidR3_GM.sf2',
    '/usr/share/soundfonts/FluidR3_GM.sf2',
    '/usr/share/sounds/sf2/default-GM.sf2',
  ],
  macos: [
    '/usr/local/share/soundfonts/FluidR3_GM.sf2',
    '/opt/homebrew/share/soundfonts/FluidR3_GM.sf2',
    '/usr/local/share/fluidsynth/FluidR3_GM.sf2',
    '/opt/homebrew/share/fluidsynth/FluidR3_GM.sf2',
  ],
}

const DEFAULT_AUDIO_DRIVER: Record<Platform, string> = {
  linux: 'alsa',
  macos: 'coreaudio',
}

// ── Resolved config ─────────────────────────────────────────

export interface PlatformConfig {
  platform: Platform
  audioDriver: string
  soundfont: string
  sampleRate: number
  bufferSize: number
  bufferCount: number
  gain: number
  polyphony: number
}

export function loadPlatformConfig(): PlatformConfig {
  const env = process.env

  const platform: Platform =
    (env.LILYDECK_PLATFORM as Platform) || detectPlatform()

  // Find soundfont: env override → search platform-specific paths
  let soundfont = env.LILYDECK_SOUNDFONT || ''
  if (!soundfont) {
    const paths = SOUNDFONT_SEARCH_PATHS[platform]
    for (const p of paths) {
      if (existsSync(p)) {
        soundfont = p
        break
      }
    }
  }
  if (!soundfont) {
    soundfont = SOUNDFONT_SEARCH_PATHS[platform][0]
  }

  const config: PlatformConfig = {
    platform,
    audioDriver: env.LILYDECK_AUDIO_DRIVER || DEFAULT_AUDIO_DRIVER[platform],
    soundfont,
    sampleRate: Number(env.LILYDECK_SAMPLE_RATE) || 44100,
    bufferSize: Number(env.LILYDECK_BUFFER_SIZE) || 256,
    bufferCount: Number(env.LILYDECK_BUFFER_COUNT) || 2,
    gain: Number(env.LILYDECK_GAIN) || 0.8,
    polyphony: Number(env.LILYDECK_POLYPHONY) || 32,
  }

  // Debug: log resolved config so we can see what's happening
  console.log(`[config] platform=${config.platform}`)
  console.log(`[config] audioDriver=${config.audioDriver}`)
  console.log(`[config] soundfont=${config.soundfont} (exists: ${existsSync(config.soundfont)})`)
  console.log(`[config] polyphony=${config.polyphony}, gain=${config.gain}`)

  return config
}
