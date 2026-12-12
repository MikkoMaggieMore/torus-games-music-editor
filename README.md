# Notice from MikkoMaggieMore

As of now, this project is 100% vibe-coded. If you are a fellow meat creature and hate this fact, please consider opening pull requests. The UI and UX could use some touchups for example.

Some logic of this project is based on [BLiNXthetimesweeperGOD/torus-XM-ripper](https://github.com/BLiNXthetimesweeperGOD/torus-XM-ripper/) (really cool project by the way)

# Torus Games Music Editor

A browser-based editor for the music and sound samples in Game Boy Advance games
made by **Torus Games** that use their MOD-based sound driver (Curious George,
Pitfall: The Lost Expedition, Shrek Smash n' Crash Racing, Fantastic 4, Backyard
Football, …).

Everything runs locally in your browser. ROMs are never uploaded anywhere.

## Features

- **Songs**: tracker-style pattern editor (notes, sample numbers, effects),
  order list editing, new/duplicate/clear/delete patterns, transpose, channel
  mute, undo/redo, playback with row highlighting, render to WAV.
- **Music samples**: waveform view, preview at any note, replace with any audio
  file the browser can decode (WAV, MP3, OGG, FLAC…), export to WAV, edit volume,
  finetune and loop points, halve the sample rate to save space.
- **Sound effects**: the same tools for the game's sound effect bank.
- **Save ROM**: writes the edited sound bank back into the ROM. If it still fits
  in its original space it is written in place; if it grew, it is moved to the
  end of the ROM and the game's asset table is updated to point to it.

Tested with *Curious George (USA)*. Other games listed as working by the
torus-XM-ripper should work too but have not been tested. Space Invaders uses
an older driver version and is not supported; games using GAX (Jackie Chan
Adventures, Planet of the Apes) are not supported.

## Running it

Requires Node.js 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints (usually http://localhost:5173).

To produce a static build you can host anywhere (GitHub Pages, Netlify, any web
server):

```bash
npm run build
```

The site is written to `dist/`. Browsers do not run module scripts from
`file://` pages, so serve that folder over HTTP (for example with
`npm run preview`) rather than opening `index.html` directly.

## Using the editor

1. Click **Open ROM…** (or drop a `.gba` file on the page).
2. Pick a song on the left, click an entry in the order list, and edit the
   pattern. Click a cell to place the cursor, then type:
   - in the note column, the computer keyboard is a piano: `Z S X D C V…` is
     the lower octave and `Q 2 W 3 E R…` the upper one. `+`/`-` change octave.
   - in the sample and effect columns, type hex digits.
   - `Delete` clears, arrows/PgUp/PgDn/Tab move, `Ctrl+Z`/`Ctrl+Y` undo/redo.
   - select a block OpenMPT-style by dragging with the mouse, Shift+clicking,
     or Shift+arrows. A block can cover any mix of note, sample and effect
     columns across rows and channels. `Ctrl+A` selects the channel (press
     again for the whole pattern), `Esc` clears the selection.
   - `Ctrl+C/X/V` copy/cut/paste the selection (or just the column under the
     cursor). Paste puts the block at the cursor's row and channel; notes stay in
     note columns and effects in effect columns. `Delete` clears the selection,
     and the Transpose buttons act on it.
   The panel on the right shows the selected cell with plain-language effect
   descriptions, and lets you edit it with drop-downs instead.
3. Use the **Music samples** tab to listen to or replace samples. Sample numbers
   there are the numbers used in the patterns.
4. Click **Save ROM** to download the edited ROM. The bar at the top shows the
   bank size; if it says the bank will be moved, the ROM file will grow.

Playback in the editor is a MOD-style approximation of the game's driver, good
for checking your edits, not a bit-exact emulation.

## Development

```bash
npm test
```

```bash
npm run typecheck
```

Tests that need a real ROM are skipped unless you point `TORUS_ROM` at one
(never commit ROMs; `*.gba` is git-ignored):

```bash
TORUS_ROM=/path/to/curiousgeorge.gba npm test
```

Code layout:

| File | Purpose |
| --- | --- |
| `src/lib/musc.ts` | Parse and rebuild the MUSC sound bank |
| `src/lib/rom.ts` | Find the bank in a ROM (DPAK archive) and write it back |
| `src/lib/player.ts` | Offline song renderer for previews and WAV export |
| `src/lib/audio.ts` | Web Audio playback |
| `src/lib/wav.ts` | WAV export, audio import and conversion |
| `src/store.ts` | Loaded file, edit/undo history, saving |
| `src/components/` | Vue UI: song view, pattern grid, sample view |

## File format notes

All values are little-endian. This was worked out from Curious George and the
torus-XM-ripper Python script; corrections welcome.

### DPAK archive

Torus games store assets in a `DPAK` archive. The game finds the sound bank
through this table (it has no hard-coded pointer to the bank), which is why
the bank can be relocated.

| Offset | Type | Meaning |
| --- | --- | --- |
| 0x00 | char[4] | `DPAK` |
| 0x04 | u16 | number of entries |
| 0x06 | 10 bytes | `Torus` + padding |
| 0x10 | entries | 16 bytes each: u32 type, u32 offset (from DPAK start), u32 size, u32 0 |

The sound bank is the entry whose data starts with `MUSC` (type 5 in Curious
George).

### MUSC sound bank

| Offset | Type | Meaning |
| --- | --- | --- |
| 0x00 | char[4] | `MUSC` |
| 0x04 | u32 | offset of the song table |
| 0x08 | u32 | offset of the music sample table |
| 0x0C | u32 | offset of the sound-effect table |

In Curious George the layout is: header, music sample PCM, music sample table,
song table, songs, sound-effect table, sound-effect PCM.

**Sample tables** start with a u32 (the entry count for sound effects; an
unknown value for music samples, whose table fills the space up to the song
table), followed by 12-byte entries:

| Offset | Type | Meaning |
| --- | --- | --- |
| +0 | u8 | flags (0 = music, 1 = sound effect; preserved) |
| +1 | s24 | PCM offset relative to the start of this entry |
| +4 | u16 | length in 16-bit words |
| +6 | u8 | finetune (low nibble, -8..7 as in MOD) |
| +7 | u8 | volume 0–64 |
| +8 | u16 | loop start in words |
| +10 | u16 | loop length in words (≤ 1 = no loop) |

PCM is signed 8-bit mono. Several entries may share the same data.

**Song table**: u32 song count, then u32 offsets relative to the song table.

**Song**:

| Offset | Type | Meaning |
| --- | --- | --- |
| +0 | u32 | version (1) |
| +4 | u8 | number of orders |
| +5 | u8 | number of patterns |
| +6 | u8 | number of channels |
| +7 | u8 | 0 |
| +8 | u16[orders] | byte offset (from the song start) of each order's pattern |
| … | | patterns: 64 rows × channels × 4-byte cells |

Because order entries are 16-bit offsets, a song's data is limited to 64 KB.

**Pattern cell**: `[effect << 4 | unknown, sample, note, parameter]`.
Sample numbers are 1-based (0 = none). Notes run 1–72 (0 = none); the driver
has 16 ProTracker period tables of 72 entries (one per finetune) at ROM offset
0x65CF8 in Curious George, starting at period 1712. Note 25 is period 428
(ProTracker C-2), shown as C-3 here and played at 8363 Hz. Effects use the
ProTracker numbering. The low nibble of the first byte has no known purpose
and is preserved.
