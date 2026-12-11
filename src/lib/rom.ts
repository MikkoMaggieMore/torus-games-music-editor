/**
 * Locates the MUSC sound bank inside a Torus Games GBA ROM and writes an
 * edited bank back.
 *
 * Most games keep their assets in a "DPAK" archive:
 *   0x00  "DPAK"
 *   0x04  u16  entry count
 *   0x06  10 bytes ("Torus" + padding)
 *   0x10  entries of 16 bytes: u32 type, u32 offset (relative to the DPAK), u32 size, u32 0
 *
 * The game finds the MUSC chunk through this table, so a bank that grows can
 * be moved to the end of the ROM by updating its entry.
 */
import { looksLikeMusc, MuscError } from './musc'

export type Container =
  | { kind: 'dpak'; dpakOffset: number; entryOffset: number; muscOffset: number; muscSize: number; capacity: number }
  | { kind: 'loose'; muscOffset: number; muscSize: number; capacity: number }
  | { kind: 'raw'; muscOffset: 0; muscSize: number }

export interface LoadedFile {
  name: string
  bytes: Uint8Array
  container: Container
  /** Game title from the GBA header, if this is a ROM. */
  title: string
}

const MAX_ROM = 32 * 1024 * 1024

function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
}
function put32(b: Uint8Array, o: number, v: number) {
  b[o] = v & 255
  b[o + 1] = (v >> 8) & 255
  b[o + 2] = (v >> 16) & 255
  b[o + 3] = (v >>> 24) & 255
}

function findAll(b: Uint8Array, magic: string): number[] {
  const m = [...magic].map(c => c.charCodeAt(0))
  const out: number[] = []
  for (let i = 0; i + m.length <= b.length; i++) {
    if (b[i] === m[0] && b[i + 1] === m[1] && b[i + 2] === m[2] && b[i + 3] === m[3]) out.push(i)
  }
  return out
}

function gbaTitle(b: Uint8Array): string {
  if (b.length < 0xc0) return ''
  let s = ''
  for (let i = 0xa0; i < 0xac && b[i]; i++) s += String.fromCharCode(b[i])
  return s.trim()
}

/** Estimated byte size of a MUSC bank that has no size field (used for loose banks). */
function looseMuscSize(b: Uint8Array, o: number): number {
  const sfxTable = u32(b, o + 12)
  const n = u32(b, o + sfxTable)
  let end = sfxTable + 4 + n * 12
  for (let i = 0; i < n; i++) {
    const p = o + sfxTable + 4 + i * 12
    let rel = b[p + 1] | (b[p + 2] << 8) | (b[p + 3] << 16)
    if (rel & 0x800000) rel -= 0x1000000
    const len = (b[p + 4] | (b[p + 5] << 8)) * 2
    if (len) end = Math.max(end, p - o + rel + len)
  }
  return end
}

export function locateMusc(name: string, bytes: Uint8Array): LoadedFile {
  const title = gbaTitle(bytes)
  if (looksLikeMusc(bytes, 0)) {
    return { name, bytes, title: '', container: { kind: 'raw', muscOffset: 0, muscSize: bytes.length } }
  }
  for (const d of findAll(bytes, 'DPAK')) {
    const count = bytes[d + 4] | (bytes[d + 5] << 8)
    if (count === 0 || count > 4096 || d + 16 + count * 16 > bytes.length) continue
    for (let i = 0; i < count; i++) {
      const e = d + 16 + i * 16
      const off = d + u32(bytes, e + 4)
      const size = u32(bytes, e + 8)
      if (off + size > bytes.length) continue
      if (looksLikeMusc(bytes, off)) {
        return { name, bytes, title, container: { kind: 'dpak', dpakOffset: d, entryOffset: e, muscOffset: off, muscSize: size, capacity: size } }
      }
    }
  }
  for (const o of findAll(bytes, 'MUSC')) {
    if (looksLikeMusc(bytes, o)) {
      const size = looseMuscSize(bytes, o)
      return { name, bytes, title, container: { kind: 'loose', muscOffset: o, muscSize: size, capacity: size } }
    }
  }
  throw new MuscError(
    'No Torus MUSC sound bank was found in this file. The game may use a different sound driver (for example GAX).',
  )
}

export function extractMusc(f: LoadedFile): Uint8Array {
  const c = f.container
  return f.bytes.slice(c.muscOffset, c.muscOffset + c.muscSize)
}

export interface SaveResult {
  bytes: Uint8Array
  container: Container
  message: string
}

/** Puts a rebuilt bank back into the loaded file and returns the new file. */
export function replaceMusc(f: LoadedFile, musc: Uint8Array): SaveResult {
  const c = f.container
  if (c.kind === 'raw') {
    return { bytes: musc.slice(), container: { kind: 'raw', muscOffset: 0, muscSize: musc.length }, message: 'Saved sound bank.' }
  }
  if (musc.length <= c.capacity) {
    const out = f.bytes.slice()
    out.set(musc, c.muscOffset)
    out.fill(0, c.muscOffset + musc.length, c.muscOffset + c.capacity)
    if (c.kind === 'dpak') put32(out, c.entryOffset + 8, musc.length)
    return {
      bytes: out,
      container: { ...c, muscSize: musc.length },
      message: `Sound bank written in place (${musc.length} of ${c.capacity} bytes used).`,
    }
  }
  if (c.kind === 'loose') {
    throw new MuscError(
      `The edited sound bank is ${musc.length - c.capacity} bytes larger than the original, and this ROM has no DPAK table that would let it be moved. Shorten or remove some samples.`,
    )
  }
  // Move the bank to the end of the ROM (aligned) and repoint the DPAK entry.
  const newOff = Math.ceil(f.bytes.length / 0x100) * 0x100
  const newLen = newOff + musc.length
  if (newLen > MAX_ROM) throw new MuscError('The ROM would grow past the 32 MiB GBA limit.')
  const out = new Uint8Array(newLen)
  out.set(f.bytes)
  out.fill(0xff, f.bytes.length, newOff)
  out.set(musc, newOff)
  put32(out, c.entryOffset + 4, newOff - c.dpakOffset)
  put32(out, c.entryOffset + 8, musc.length)
  return {
    bytes: out,
    container: { ...c, muscOffset: newOff, muscSize: musc.length, capacity: musc.length },
    message: `Sound bank grew to ${musc.length} bytes, so it was moved to the end of the ROM (0x${newOff.toString(16)}).`,
  }
}
