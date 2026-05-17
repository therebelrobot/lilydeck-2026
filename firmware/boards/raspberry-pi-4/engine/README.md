# 🌸 Lilydeck Engine

A chord synth engine inspired by [Telepathic Instruments Orchid](https://telepathicinstruments.com/products/lilydeck-orc-1), built for the **Akai MPK Mini MKII** and a **Raspberry Pi 4**.

Press a key, get a chord. Tap a pad, change the chord type. Turn a knob, shift the voicing. One finger, full harmonic control.

## Architecture

```
MPK Mini MKII ──USB──▶ Node.js Chord Engine ──virtual MIDI──▶ FluidSynth ──▶ Audio Out
                              │
                              ├── core/types.ts       Music theory: scales, chords, state
                              ├── core/chords.ts      Chord builder (root + type → MIDI notes)
                              ├── core/performance.ts Arp, strum, harp cascade generators
                              ├── midi/io.ts          MIDI I/O (real or mock)
                              ├── midi/mpk-mini.ts    MPK Mini control mapping
                              ├── synth/fluidsynth.ts FluidSynth process manager
                              ├── engine.ts           Main coordinator
                              └── index.ts            Entry point
```

## MPK Mini Mapping

### Keys
All 25 keys → chord root selection (chromatic). In **Key Mode**, roots snap to the nearest scale degree with auto-selected diatonic chord quality.

### Pads (Bank A)
| Pad | Chord Type |
|-----|-----------|
| 1   | Major     |
| 2   | Minor     |
| 3   | Dom 7     |
| 4   | Maj 7     |
| 5   | Min 7     |
| 6   | Sus2      |
| 7   | Sus4      |
| 8   | Dim       |

### Encoders
| Knob | Function       |
|------|---------------|
| K1   | Voicing/Inversion |
| K2   | Arp Rate (BPM)   |
| K3   | Key Root         |
| K4   | Scale Select     |
| K5   | Performance Mode |
| K6   | Strum Speed      |
| K7   | Arp Octaves      |
| K8   | Volume           |

### MIDI Output Channels
- **Ch 1**: Chord voicing (held notes)
- **Ch 2**: Performance output (arp/strum/harp)
- **Ch 3**: Bass (root note, octave-dropped)

## Setup

### Prerequisites (Raspberry Pi 4)

```bash
# Node.js 18+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# FluidSynth + GM soundfont
sudo apt install -y fluidsynth fluid-soundfont-gm

# ALSA MIDI utilities
sudo apt install -y alsa-utils
```

### Install & Run

```bash
git clone <this-repo>
cd lilydeck-engine
npm install
npx tsx src/index.ts
```

### CLI Flags

```
--mock       Force mock MIDI (keyboard simulation, no hardware needed)
--no-synth   Skip FluidSynth, output MIDI only (for external synths/DAW)
--list       List available MIDI ports and exit
```

### Mock Mode (no hardware)

Without an MPK Mini connected, the engine falls back to keyboard simulation:

```
a s d f g h j k  =  C D E F G A B C
w e   t y u      =  C# D#   F# G# A#
```

## Roadmap

- [ ] `ink` terminal UI (chord display, key/scale indicator, mode status)
- [ ] Pattern sequencer performance mode
- [ ] Soundfont preset selection via encoders
- [ ] Loop recording (MIDI loop, not audio)
- [ ] Config file for custom pad/encoder mappings
- [ ] Enclosure design (3D printed, Orchid-inspired aesthetic)

## License

MIT
