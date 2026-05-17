# AGENTS.md — Lilydeck 2026

An open source, portable, chord-generating synthesizer and musical ideas machine inspired by the [Telepathic Instruments Orchid](https://telepathicinstruments.com/products/lilydeck-orc-1). Built around a Raspberry Pi 4 and standard MIDI input (currently an Akai MPK Mini MKII).

## Project overview

Lilydeck takes a single note from a MIDI keyboard and expands it into full chord voicings, arpeggios, strums, and bass lines — then plays them through an onboard synth engine. One finger, full harmonic control. It is not a DAW, not a traditional keyboard, and not a MIDI controller — it is an ideas machine for getting musical thoughts out of your head quickly.

The project spans hardware (enclosure, circuits, wiring) and software (a TypeScript chord engine running on a Pi 4 with FluidSynth for audio synthesis). The repo is generated from the [microcontroller-base](https://github.com/therebelrobot/microcontroller-base) template.

## Repository structure

```
.
├── AGENTS.md                      ← you are here
├── firmware/
│   ├── boards/
│   │   └── raspberry-pi-4/
│   │       └── engine/            ← TypeScript chord engine (Node.js)
│   │           ├── src/
│   │           │   ├── core/      ← music theory, chord builder, performance modes
│   │           │   ├── midi/      ← MIDI I/O and MPK Mini control mapping
│   │           │   ├── synth/     ← FluidSynth process management
│   │           │   ├── ui/        ← terminal UI (planned, ink-based)
│   │           │   ├── engine.ts  ← main coordinator
│   │           │   └── index.ts   ← entry point and CLI
│   │           ├── package.json
│   │           └── tsconfig.json
│   ├── shared/                    ← shared firmware libraries (if needed)
│   └── protocols/                 ← inter-board communication (if needed)
├── circuits/                      ← PCB design (atopile)
├── models/                        ← 3D-printable enclosure and parts
│   ├── enclosures/
│   ├── mounts/
│   └── _source/
├── config/
│   ├── project.yaml               ← board manifest
│   └── pins/                      ← pin mapping references
├── scripts/                       ← build, flash, utility scripts
├── tests/                         ← test files
├── docs/
│   ├── ARCHITECTURE.md
│   ├── WIRING.md
│   └── BOM.md
└── .roo/skills/                   ← AI agent skills (board + accessory references)
```

## Tech stack and languages

The chord engine is TypeScript (Node.js), targeting a Raspberry Pi 4 running Raspberry Pi OS. The primary language across the project is TypeScript in strict mode with ESM modules.

Key dependencies:
- `@julusian/midi` — native MIDI I/O via N-API (ALSA sequencer on Linux)
- `ink` + `react` — terminal UI framework (React for CLIs)
- `FluidSynth` — external audio synthesis daemon, controlled via virtual MIDI and managed as a child process
- `tsx` — TypeScript execution for development

Audio path: MPK Mini → USB MIDI → Node chord engine → virtual ALSA MIDI → FluidSynth → audio out.

## Dev environment setup

On the Pi 4 (or any Linux dev machine with ALSA):

```bash
# Node.js 20+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# ALSA headers (required for @julusian/midi native build)
sudo apt install -y libasound2-dev alsa-utils

# FluidSynth + GM soundfont (for onboard audio)
sudo apt install -y fluidsynth fluid-soundfont-gm

# Install project dependencies
cd firmware/boards/raspberry-pi-4/engine
npm install
```

On macOS or other non-ALSA systems, the engine falls back to mock MIDI automatically. You can also force it:

```bash
npx tsx src/index.ts --mock --no-synth
```

## Running and testing

```bash
cd firmware/boards/raspberry-pi-4/engine

# Run with auto-detect (finds MPK Mini, starts FluidSynth)
npx tsx src/index.ts

# Run in mock mode (keyboard simulation, no hardware needed)
npx tsx src/index.ts --mock

# Run without FluidSynth (MIDI output only, for external synths/DAW)
npx tsx src/index.ts --no-synth

# List available MIDI ports
npx tsx src/index.ts --list

# Build TypeScript
npx tsc

# Run tests (when added)
npm test
```

Mock mode maps terminal keys to MIDI notes: `a s d f g h j k` = C D E F G A B C, `w e t y u` = sharps/flats. Ctrl-C to exit.

## Architecture of the chord engine

The engine is a MIDI-in → transform → MIDI-out pipeline with state:

1. **Input layer** (`midi/io.ts`): Listens for MIDI from the MPK Mini (or mock keyboard). Wraps `@julusian/midi` with a fallback mock that simulates notes from terminal keypresses.

2. **Control mapper** (`midi/mpk-mini.ts`): Translates raw MIDI messages into semantic events — `rootNote`, `chordTypeSelect`, `encoder` actions. This is the only file that knows about the MPK Mini's specific layout. All 25 keys map to chord roots; 8 pads (Bank A) select chord type; 8 encoders control voicing, arp rate, key, scale, performance mode, strum speed, arp octaves, and volume.

3. **Chord builder** (`core/chords.ts`): Pure functions. Given a root MIDI note and engine state, produces chord voicings. Handles chord template lookup, Key Mode (diatonic snap with auto chord quality), and voicing inversions. This is the core algorithm and should remain side-effect-free for testability.

4. **Performance modes** (`core/performance.ts`): Stateful classes (Arpeggiator, Strummer, HarpCascade) that transform held chords into rhythmic patterns over time. Each takes note-on/note-off callbacks and manages its own timers.

5. **Engine coordinator** (`engine.ts`): Wires everything together. Handles state transitions, re-triggering on parameter changes, sustain pedal, note tracking, and MIDI output routing across three channels (chord=ch1, performance=ch2, bass=ch3).

6. **FluidSynth manager** (`synth/fluidsynth.ts`): Spawns and manages a FluidSynth child process. Connects via `aconnect` to wire the engine's virtual MIDI port to FluidSynth's ALSA input.

7. **Music theory types** (`core/types.ts`): All shared types, chord templates, scale definitions, and the engine state shape. This is the source of truth for musical constants.

## Code conventions

- TypeScript strict mode, ESM modules (`"type": "module"` in package.json)
- `.js` extensions in import paths (required for ESM resolution)
- Pure functions preferred in `core/` — no side effects, no MIDI I/O
- Stateful classes are acceptable in `midi/` and `core/performance.ts` where timers and event handling require it
- The engine state shape is defined in `core/types.ts` as `EngineState` — all state mutations happen in `engine.ts`
- MIDI channels are 0-indexed internally, displayed 1-indexed to the user
- Chord templates are interval arrays from root (semitones): `[0, 4, 7]` = major triad
- Scale definitions include a `chordQualities` array mapping each scale degree to a chord type key

## MIDI output channel assignments

- Channel 1 (index 0): Chord voicing — held notes
- Channel 2 (index 1): Performance output — arp, strum, harp cascade
- Channel 3 (index 2): Bass — root note, octave-dropped

## MPK Mini MKII default mapping

Pads (Bank A, note numbers 36–43): Major, Minor, Dom7, Maj7, Min7, Sus2, Sus4, Dim.
Pads (Bank B, note numbers 44–51): Aug, Dim7, ø7, 9, Maj9, Min9, Add9, 7#9.
Encoders (CC 1–8): Voicing, Arp Rate, Key Root, Scale Select, Performance Mode, Strum Speed, Arp Octaves, Volume.

These defaults assume the MPK Mini's factory CC/note assignments. If the user has reconfigured via the Akai editor, the constants in `midi/mpk-mini.ts` need to match.

## Key Mode (diatonic lock)

When enabled, any root note input snaps to the nearest degree of the selected scale, and the chord quality is automatically chosen to match diatonic harmony. For example, in C Major: pressing D produces Dm, pressing E produces Em, pressing G produces G7. This is implemented in `core/chords.ts` → `snapToKey()`.

## Hardware context

- **Compute**: Raspberry Pi 4 Model B (any RAM config)
- **MIDI input**: Akai Professional MPK Mini MKII (25 mini keys, 8 pads, 8 encoders, USB MIDI)
- **Audio output**: FluidSynth rendering through Pi's audio jack or USB audio interface
- **Power**: USB-C power bank or wall adapter (PiSugar 3 Plus is Pi Zero form factor — does not fit Pi 4)
- **Enclosure**: TBD — 3D printed, design files will go in `models/`

## Planned work

- `ink` terminal UI showing chord name, key/scale indicator, mode status, and a keyboard visualization
- Pattern sequencer performance mode (step sequencer over chord tones)
- Soundfont preset selection via encoder or config file
- MIDI loop recording (MIDI events, not audio)
- Config file (`config/`) for custom pad/encoder mappings so users don't need to edit source
- 3D-printed enclosure design in the Orchid's retro aesthetic
- Unit tests for chord builder and scale snapping (pure functions, easy to test with vitest)
- Potential v2: port chord logic to TinyGo on a XIAO for instant-on embedded operation

## Things to watch out for

- `@julusian/midi` requires `libasound2-dev` to compile on Linux. If `npm install` fails with native build errors, that's almost always the missing package.
- FluidSynth's ALSA port takes ~1–2 seconds to register after launch. The engine uses a `setTimeout` before calling `aconnect`. If MIDI routing fails silently, run `aconnect -l` to debug port visibility.
- The MPK Mini sends note-on with velocity 0 for note-off on some firmware versions. The MIDI parser handles this (`type === 0x90 && data2 === 0` → noteoff).
- Pad note numbers and encoder CCs depend on the MPK Mini's internal preset. Bank A defaults (36–43) and CC 1–8 are standard factory values but can be changed in the Akai editor.
- FluidSynth polyphony should be kept modest on Pi 4 (32 is the default). Higher values may cause audio glitches under load, especially with large soundfonts.
- The `ink` terminal UI is not yet implemented — the current output is console.log based.

## License

Unlicense (public domain). See `LICENSE`.