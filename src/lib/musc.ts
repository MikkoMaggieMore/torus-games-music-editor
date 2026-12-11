/**
 * Parser and builder for the Torus Games "MUSC" sound bank.
 *
 * Layout (all values little-endian), as found in Curious George (GBA):
 *
 *   0x00  "MUSC"
 *   0x04  u32  offset of the song table
 *   0x08  u32  offset of the music sample table
 *   0x0C  u32  offset of the sound-effect sample table
 *   ....  sample PCM data (signed 8-bit, mono)
 *
 * Sample table:   u32 header value, then 12-byte entries
 *   +0  u8   flags (0 for music samples, 1 for sound effects; meaning unknown, preserved)
 *   +1  s24  offset of the PCM data, relative to the start of this entry
 *   +4  u16  length in 16-bit words
 *   +6  u8   finetune (low nibble, MOD-style signed -8..7)
 *   +7  u8   volume (0..64)
 *   +8  u16  loop start in words
 *   +10 u16  loop length in words (0 or 1 = no loop)
 *
 * The music table has no explicit entry count: it fills the space up to the
 * song table. Its header value is not the entry count and is preserved as-is.
 * The SFX table's header value is its entry count.
 *
 * Song table:     u32 count, then u32 offsets relative to the song table.
 *
 * Song:
 *   +0  u32  version (1)
 *   +4  u8   order count
 *   +5  u8   pattern count
 *   +6  u8   channel count
 *   +7  u8   padding
 *   +8  u16  order list: byte offset of each order's pattern, relative to the song
 *   ...      patterns: 64 rows x channels x 4-byte cells
 *
 * Pattern cell: [effect<<4 | extra, sample (1-based, 0 = none), note (0 = none), param]
 * The low nibble of the first byte ("extra") has no known purpose; it is kept untouched.
 */

export const ROWS = 64
export const CELL_SIZE = 4
export const SAMPLE_ENTRY_SIZE = 12
export const MAX_SAMPLE_BYTES = 0xffff * 2

export interface Sample {
  /** First byte of the table entry, preserved as-is. */
  flags: number
  /** Signed 8-bit PCM. An empty slot has length 0. */
  pcm: Int8Array
  /** Raw finetune byte; only the low nibble is used by the format. */
  finetune: number
  volume: number
  /** Loop start in bytes (always even). */
  loopStart: number
  /** Loop length in bytes (always even; < 4 means "no loop"). */
  loopLength: number
}

export interface Pattern {
  /** ROWS * channels * 4 raw bytes. */
  data: Uint8Array
}

export interface Song {
  version: number
  channels: number
  /** Byte 7 of the song header, preserved. */
  pad: number
  /** Pattern index for each order position. */
  orders: number[]
  patterns: Pattern[]
}

export interface Musc {
  musicTableHeader: number
  samples: Sample[]
  sfx: Sample[]
  songs: Song[]
}

export interface Cell {
  note: number
  sample: number
  effect: number
  param: number
  extra: number
}

export function patternSize(channels: number): number {
  return ROWS * channels * CELL_SIZE
}

export function getCell(p: Pattern, channels: number, row: number, ch: number): Cell {
  const o = (row * channels + ch) * CELL_SIZE
  const d = p.data
  return { effect: d[o] >> 4, extra: d[o] & 15, sample: d[o + 1], note: d[o + 2], param: d[o + 3] }
}

export function setCell(p: Pattern, channels: number, row: number, ch: number, c: Partial<Cell>): void {
  const cur = getCell(p, channels, row, ch)
  const n = { ...cur, ...c }
  const o = (row * channels + ch) * CELL_SIZE
  p.data[o] = ((n.effect & 15) << 4) | (n.extra & 15)
  p.data[o + 1] = n.sample & 255
  p.data[o + 2] = n.note & 255
  p.data[o + 3] = n.param & 255
}

export function emptyPattern(channels: number): Pattern {
  return { data: new Uint8Array(patternSize(channels)) }
}

export function emptySample(flags = 0): Sample {
  return { flags, pcm: new Int8Array(0), finetune: 0, volume: 64, loopStart: 0, loopLength: 0 }
}

export function hasLoop(s: Sample): boolean {
  return s.loopLength > 2
}

/** Signed finetune (-8..7) from the raw byte. */
export function finetuneValue(s: Sample): number {
  const f = s.finetune & 15
  return f >= 8 ? f - 16 : f
}

// ---------------------------------------------------------------------------
// Parsing

export class MuscError extends Error {}

function u8(b: Uint8Array, o: number): number {
  if (o < 0 || o >= b.length) throw new MuscError(`Read past end of data at 0x${o.toString(16)}`)
  return b[o]
}
function u16(b: Uint8Array, o: number): number {
  return u8(b, o) | (u8(b, o + 1) << 8)
}
function u32(b: Uint8Array, o: number): number {
  return (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0
}
function s24(b: Uint8Array, o: number): number {
  const v = u8(b, o) | (u8(b, o + 1) << 8) | (u8(b, o + 2) << 16)
  return v & 0x800000 ? v - 0x1000000 : v
}

function readSampleEntry(b: Uint8Array, p: number): Sample {
  const flags = u8(b, p)
  const rel = s24(b, p + 1)
  const words = u16(b, p + 4)
  const len = words * 2
  const s: Sample = {
    flags,
    pcm: new Int8Array(0),
    finetune: u8(b, p + 6),
    volume: u8(b, p + 7),
    loopStart: u16(b, p + 8) * 2,
    loopLength: u16(b, p + 10) * 2,
  }
  if (len > 0) {
    const start = p + rel
    if (start < 0 || start + len > b.length) {
      throw new MuscError(`Sample at table offset 0x${p.toString(16)} points outside the bank`)
    }
    s.pcm = new Int8Array(b.slice(start, start + len).buffer)
  }
  return s
}

/** Quick structural check used when searching a ROM for a MUSC bank. */
export function looksLikeMusc(b: Uint8Array, o = 0): boolean {
  if (o + 16 > b.length) return false
  if (b[o] !== 0x4d || b[o + 1] !== 0x55 || b[o + 2] !== 0x53 || b[o + 3] !== 0x43) return false
  const st = u32(b, o + 4)
  const sa = u32(b, o + 8)
  const sfx = u32(b, o + 12)
  return sa >= 16 && st > sa && sfx > st && o + sfx < b.length && (st - sa - 4) % SAMPLE_ENTRY_SIZE === 0
}

export function parseMusc(b: Uint8Array): Musc {
  if (!looksLikeMusc(b)) throw new MuscError('Data does not start with a valid MUSC header')
  const songTable = u32(b, 4)
  const sampleTable = u32(b, 8)
  const sfxTable = u32(b, 12)

  const musicTableHeader = u32(b, sampleTable)
  const sampleCount = (songTable - sampleTable - 4) / SAMPLE_ENTRY_SIZE
  const samples: Sample[] = []
  for (let i = 0; i < sampleCount; i++) samples.push(readSampleEntry(b, sampleTable + 4 + i * SAMPLE_ENTRY_SIZE))

  const sfxCount = u32(b, sfxTable)
  if (sfxCount > 4096) throw new MuscError(`Implausible sound effect count ${sfxCount}`)
  const sfx: Sample[] = []
  for (let i = 0; i < sfxCount; i++) sfx.push(readSampleEntry(b, sfxTable + 4 + i * SAMPLE_ENTRY_SIZE))

  const songCount = u32(b, songTable)
  if (songCount > 1024) throw new MuscError(`Implausible song count ${songCount}`)
  const songs: Song[] = []
  for (let i = 0; i < songCount; i++) {
    const so = songTable + u32(b, songTable + 4 + i * 4)
    songs.push(parseSong(b, so, i))
  }
  return { musicTableHeader, samples, sfx, songs }
}

function parseSong(b: Uint8Array, so: number, index: number): Song {
  const version = u32(b, so)
  const orderCount = u8(b, so + 4)
  const patternCount = u8(b, so + 5)
  const channels = u8(b, so + 6)
  const pad = u8(b, so + 7)
  if (channels < 1 || channels > 32) throw new MuscError(`Song ${index}: unsupported channel count ${channels}`)
  const psize = patternSize(channels)
  const offsets: number[] = []
  for (let k = 0; k < orderCount; k++) offsets.push(u16(b, so + 8 + k * 2))
  // Pattern data starts right after the order list (possibly padded to 4 bytes).
  const head = 8 + orderCount * 2
  const fits = (start: number) => offsets.every(off => off >= start && (off - start) % psize === 0)
  const dataStart = [head, head + (head % 4)].find(fits)
  if (dataStart === undefined) {
    throw new MuscError(`Song ${index}: order offsets do not line up with pattern boundaries`)
  }
  const orders: number[] = []
  let maxIndex = patternCount - 1
  for (const off of offsets) {
    const idx = (off - dataStart) / psize
    orders.push(idx)
    if (idx > maxIndex) maxIndex = idx
  }
  const patterns: Pattern[] = []
  for (let p = 0; p <= maxIndex; p++) {
    const start = so + dataStart + p * psize
    if (start + psize > b.length) throw new MuscError(`Song ${index}: pattern ${p} runs past the end of the bank`)
    patterns.push({ data: b.slice(start, start + psize) })
  }
  return { version, channels, pad, orders, patterns }
}

// ---------------------------------------------------------------------------
// Building

class Writer {
  buf: Uint8Array
  len = 0
  constructor(cap = 1 << 20) {
    this.buf = new Uint8Array(cap)
  }
  ensure(n: number) {
    if (this.len + n <= this.buf.length) return
    let cap = this.buf.length * 2
    while (cap < this.len + n) cap *= 2
    const nb = new Uint8Array(cap)
    nb.set(this.buf.subarray(0, this.len))
    this.buf = nb
  }
  align(a: number) {
    while (this.len % a) this.u8(0)
  }
  u8(v: number) {
    this.ensure(1)
    this.buf[this.len++] = v & 255
  }
  u16(v: number) {
    this.u8(v)
    this.u8(v >> 8)
  }
  u32(v: number) {
    this.u16(v & 0xffff)
    this.u16(v >>> 16)
  }
  bytes(d: Uint8Array) {
    this.ensure(d.length)
    this.buf.set(d, this.len)
    this.len += d.length
  }
  put32(o: number, v: number) {
    this.buf[o] = v & 255
    this.buf[o + 1] = (v >> 8) & 255
    this.buf[o + 2] = (v >> 16) & 255
    this.buf[o + 3] = (v >>> 24) & 255
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len)
  }
}

function asBytes(pcm: Int8Array): Uint8Array {
  return new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
}

function evenPcm(pcm: Int8Array): Uint8Array {
  const b = asBytes(pcm)
  if (b.length % 2 === 0) return b
  const out = new Uint8Array(b.length + 1)
  out.set(b)
  return out
}

/**
 * Writes the PCM of several samples, sharing storage when one sample's data is
 * identical to (or a prefix of) another's, as the original banks do.
 * Returns the absolute offset of each sample's data (or -1 for empty ones).
 */
function writePcmBlock(w: Writer, list: Sample[]): number[] {
  // Table order matches the original layout, so an unedited bank is rebuilt byte-for-byte.
  const order = list.map((_, i) => i).filter(i => list[i].pcm.length > 0)
  const written: { off: number; data: Uint8Array }[] = []
  const pos: number[] = list.map(() => -1)
  for (const i of order) {
    const data = evenPcm(list[i].pcm)
    let found = -1
    for (const wd of written) {
      if (wd.data.length < data.length) continue
      let same = true
      for (let k = 0; k < data.length; k++) {
        if (wd.data[k] !== data[k]) {
          same = false
          break
        }
      }
      if (same) {
        found = wd.off
        break
      }
    }
    if (found < 0) {
      found = w.len
      w.bytes(data)
      written.push({ off: found, data })
    }
    pos[i] = found
  }
  return pos
}

function writeSampleTable(w: Writer, list: Sample[], pos: number[], header: number) {
  w.u32(header)
  list.forEach((s, i) => {
    const entry = w.len
    const words = Math.ceil(s.pcm.length / 2)
    if (words > 0xffff) throw new MuscError(`Sample is too long (${s.pcm.length} bytes, max ${MAX_SAMPLE_BYTES})`)
    const rel = words > 0 ? pos[i] - entry : 0
    w.u8(s.flags)
    w.u8(rel)
    w.u8(rel >> 8)
    w.u8(rel >> 16)
    w.u16(words)
    w.u8(s.finetune)
    w.u8(s.volume)
    w.u16(Math.min(0xffff, s.loopStart >> 1))
    w.u16(Math.min(0xffff, s.loopLength >> 1))
  })
}

export function songByteSize(song: Song): number {
  const head = 8 + song.orders.length * 2
  return head + (head % 4) + song.patterns.length * patternSize(song.channels)
}

/** Problems that would make a song impossible to store. Empty when valid. */
export function validateSong(song: Song): string[] {
  const errs: string[] = []
  if (song.orders.length === 0) errs.push('The order list is empty.')
  if (song.orders.length > 255) errs.push('More than 255 orders.')
  if (song.patterns.length > 255) errs.push('More than 255 patterns.')
  for (const o of song.orders) {
    if (o < 0 || o >= song.patterns.length) {
      errs.push(`Order refers to pattern ${o}, which does not exist.`)
      break
    }
  }
  // Order entries are 16-bit offsets, so the last pattern must start below 64 KiB.
  const head = 8 + song.orders.length * 2
  const lastStart = head + (head % 4) + (song.patterns.length - 1) * patternSize(song.channels)
  if (lastStart > 0xffff) {
    errs.push(`Too many patterns: song data would exceed the 64 KiB limit of the order table.`)
  }
  return errs
}

function writeSong(w: Writer, song: Song) {
  const errs = validateSong(song)
  if (errs.length) throw new MuscError(errs.join(' '))
  const so = w.len
  const psize = patternSize(song.channels)
  w.u32(song.version)
  w.u8(song.orders.length)
  w.u8(song.patterns.length)
  w.u8(song.channels)
  w.u8(song.pad)
  let dataStart = 8 + song.orders.length * 2
  dataStart += dataStart % 4
  for (const o of song.orders) w.u16(dataStart + o * psize)
  while (w.len - so < dataStart) w.u8(0)
  for (const p of song.patterns) w.bytes(p.data)
}

export function buildMusc(m: Musc): Uint8Array {
  const w = new Writer(2 << 20)
  // Header (filled in later)
  w.u32(0x4353554d) // "MUSC"
  w.u32(0)
  w.u32(0)
  w.u32(0)

  const musicPos = writePcmBlock(w, m.samples)
  w.align(4)
  const sampleTable = w.len
  writeSampleTable(w, m.samples, musicPos, m.musicTableHeader)

  w.align(4)
  const songTable = w.len
  w.u32(m.songs.length)
  for (let i = 0; i < m.songs.length; i++) w.u32(0)
  m.songs.forEach((song, i) => {
    w.align(4)
    w.put32(songTable + 4 + i * 4, w.len - songTable)
    writeSong(w, song)
  })

  w.align(4)
  const sfxTable = w.len
  // The SFX data follows its table, so reserve the table first.
  const tableBytes = 4 + m.sfx.length * SAMPLE_ENTRY_SIZE
  for (let i = 0; i < tableBytes; i++) w.u8(0)
  const sfxPos = writePcmBlock(w, m.sfx)
  const end = w.len
  w.len = sfxTable
  writeSampleTable(w, m.sfx, sfxPos, m.sfx.length)
  w.len = end
  w.align(4)

  w.put32(4, songTable)
  w.put32(8, sampleTable)
  w.put32(12, sfxTable)
  return w.result()
}

export function cloneMusc(m: Musc): Musc {
  const cs = (s: Sample): Sample => ({ ...s, pcm: s.pcm.slice() })
  return {
    musicTableHeader: m.musicTableHeader,
    samples: m.samples.map(cs),
    sfx: m.sfx.map(cs),
    songs: m.songs.map(s => ({
      ...s,
      orders: [...s.orders],
      patterns: s.patterns.map(p => ({ data: p.data.slice() })),
    })),
  }
}
