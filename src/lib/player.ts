/**
 * A small ProTracker-style renderer used to preview songs. The Torus driver is
 * derived from MOD, so pattern effects follow MOD semantics. This is a
 * preview, not a cycle-accurate emulation of the game's mixer.
 */
import { finetuneValue, getCell, hasLoop, ROWS, type Musc, type Sample, type Song } from './musc'

/** Note 25 ("C-3" in this editor) plays a sample at this rate, as in the XM ripper. */
export const BASE_RATE = 8363
const BASE_NOTE = 25
const BASE_PERIOD = 428

export function notePeriod(note: number, finetune: number): number {
  return BASE_PERIOD * Math.pow(2, -(note - BASE_NOTE) / 12 - finetune / 96)
}

export function noteRate(note: number, finetune = 0): number {
  return (BASE_RATE * BASE_PERIOD) / notePeriod(note, finetune)
}

const SINE = Array.from({ length: 64 }, (_, i) => Math.round(255 * Math.sin((i * Math.PI) / 32)))

interface Chan {
  sample: Sample | null
  sampleNum: number
  pos: number
  playing: boolean
  note: number
  period: number
  outPeriod: number
  targetPeriod: number
  volume: number
  outVolume: number
  pan: number
  portaSpeed: number
  vibSpeed: number
  vibDepth: number
  vibPos: number
  tremSpeed: number
  tremDepth: number
  tremPos: number
  lastOffset: number
  loopRow: number
  loopCount: number
  effect: number
  param: number
  delayedNote: { note: number; sample: number } | null
}

export interface RowMark {
  time: number
  order: number
  row: number
}

export interface Render {
  sampleRate: number
  left: Float32Array
  right: Float32Array
  rows: RowMark[]
}

export interface RenderOptions {
  sampleRate?: number
  startOrder?: number
  /** Only play this pattern (once), instead of following the order list. */
  pattern?: number
  /** Channels that should be silent. */
  muted?: boolean[]
  maxSeconds?: number
}

export function renderSong(musc: Musc, song: Song, opts: RenderOptions = {}): Render {
  const rate = opts.sampleRate ?? 32768
  const maxFrames = Math.floor(rate * (opts.maxSeconds ?? 600))
  const nch = song.channels
  const muted = opts.muted ?? []
  const chans: Chan[] = Array.from({ length: nch }, (_, i) => ({
    sample: null,
    sampleNum: 0,
    pos: 0,
    playing: false,
    note: 0,
    period: 0,
    outPeriod: 0,
    targetPeriod: 0,
    volume: 0,
    outVolume: 0,
    // Classic Amiga L R R L layout, softened so headphones are comfortable.
    pan: (i & 3) === 0 || (i & 3) === 3 ? 0.3 : 0.7,
    portaSpeed: 0,
    vibSpeed: 0,
    vibDepth: 0,
    vibPos: 0,
    tremSpeed: 0,
    tremDepth: 0,
    tremPos: 0,
    lastOffset: 0,
    loopRow: 0,
    loopCount: 0,
    effect: 0,
    param: 0,
    delayedNote: null,
  }))

  let L = new Float32Array(rate * 30)
  let R = new Float32Array(rate * 30)
  let frames = 0
  const rows: RowMark[] = []

  let speed = 6
  let tempo = 125
  const single = opts.pattern !== undefined
  let order = single ? 0 : Math.max(0, Math.min(opts.startOrder ?? 0, song.orders.length - 1))
  let row = 0
  const visited = new Set<string>()

  const patternAt = (o: number) => (single ? song.patterns[opts.pattern!] : song.patterns[song.orders[o]])

  function triggerNote(c: Chan, note: number, sampleNum: number) {
    if (sampleNum > 0) {
      const s = musc.samples[sampleNum - 1] ?? null
      c.sample = s
      c.sampleNum = sampleNum
      if (s) c.volume = Math.min(64, s.volume)
    }
    if (note > 0 && c.sample) {
      c.note = note
      c.period = notePeriod(note, finetuneValue(c.sample))
      c.pos = 0
      c.playing = c.sample.pcm.length > 0
      c.vibPos = 0
      c.tremPos = 0
    }
  }

  function mix(n: number) {
    if (frames + n > L.length) {
      const cap = Math.max(L.length * 2, frames + n)
      const nl = new Float32Array(cap)
      nl.set(L)
      L = nl
      const nr = new Float32Array(cap)
      nr.set(R)
      R = nr
    }
    for (let ci = 0; ci < nch; ci++) {
      const c = chans[ci]
      if (!c.playing || !c.sample || muted[ci] || c.outPeriod <= 0) continue
      const s = c.sample
      const pcm = s.pcm
      const loop = hasLoop(s)
      const loopEnd = loop ? Math.min(pcm.length, s.loopStart + s.loopLength) : pcm.length
      const loopStart = Math.min(s.loopStart, loopEnd - 1)
      const step = (BASE_RATE * BASE_PERIOD) / c.outPeriod / rate
      const vol = c.outVolume / 64 / 128 / 4
      const vl = vol * (1 - c.pan) * 2
      const vr = vol * c.pan * 2
      let pos = c.pos
      for (let i = 0; i < n; i++) {
        if (pos >= loopEnd) {
          if (loop && loopEnd > loopStart) {
            pos = loopStart + ((pos - loopStart) % (loopEnd - loopStart))
          } else {
            c.playing = false
            break
          }
        }
        const ip = pos | 0
        const fr = pos - ip
        let nx = ip + 1
        if (nx >= loopEnd) nx = loop ? loopStart : ip
        const v = pcm[ip] + (pcm[nx] - pcm[ip]) * fr
        L[frames + i] += v * vl
        R[frames + i] += v * vr
        pos += step
      }
      c.pos = pos
    }
    frames += n
  }

  function volSlide(c: Chan, p: number) {
    const up = p >> 4
    const down = p & 15
    c.volume = Math.max(0, Math.min(64, c.volume + (up ? up : -down)))
  }

  function tonePorta(c: Chan) {
    if (!c.targetPeriod || !c.period) return
    if (c.period < c.targetPeriod) c.period = Math.min(c.targetPeriod, c.period + c.portaSpeed)
    else if (c.period > c.targetPeriod) c.period = Math.max(c.targetPeriod, c.period - c.portaSpeed)
  }

  function vibrato(c: Chan) {
    const d = (SINE[c.vibPos & 63] * c.vibDepth) / 128
    c.outPeriod = c.period + (c.vibPos & 32 ? -d : d)
    c.vibPos = (c.vibPos + c.vibSpeed) & 63
  }

  let patternDelay = 0
  outer: while (frames < maxFrames) {
    if (!single && order >= song.orders.length) break
    const pat = patternAt(order)
    if (!pat) break
    const key = `${order}:${row}:${chans.map(c => c.loopCount).join(',')}`
    if (!single) {
      if (visited.has(key)) break // song loops back: stop after one pass
      visited.add(key)
    }
    rows.push({ time: frames / rate, order, row })

    let jumpOrder = -1
    let breakRow = -1
    let loopTo = -1

    // Row start (tick 0)
    for (let ci = 0; ci < nch; ci++) {
      const c = chans[ci]
      const cell = getCell(pat, nch, row, ci)
      const eff = cell.effect
      const p = cell.param
      c.effect = eff
      c.param = p
      c.delayedNote = null
      const isDelay = eff === 0xe && p >> 4 === 0xd && (p & 15) > 0
      if (isDelay) {
        c.delayedNote = { note: cell.note, sample: cell.sample }
      } else if (eff === 3 || eff === 5) {
        if (cell.sample) triggerNote(c, 0, cell.sample)
        if (cell.note && c.sample) c.targetPeriod = notePeriod(cell.note, finetuneValue(c.sample))
        if (eff === 3 && p) c.portaSpeed = p
      } else {
        triggerNote(c, cell.note, cell.sample)
      }
      switch (eff) {
        case 0x4:
          if (p >> 4) c.vibSpeed = p >> 4
          if (p & 15) c.vibDepth = p & 15
          break
        case 0x7:
          if (p >> 4) c.tremSpeed = p >> 4
          if (p & 15) c.tremDepth = p & 15
          break
        case 0x8:
          c.pan = p / 255
          break
        case 0x9:
          if (p) c.lastOffset = p * 256
          if (cell.note) c.pos = c.lastOffset
          break
        case 0xb:
          jumpOrder = p
          break
        case 0xc:
          c.volume = Math.min(64, p)
          break
        case 0xd:
          breakRow = (p >> 4) * 10 + (p & 15)
          if (breakRow >= ROWS) breakRow = 0
          break
        case 0xe: {
          const x = p & 15
          switch (p >> 4) {
            case 0x1:
              c.period = Math.max(1, c.period - x)
              break
            case 0x2:
              c.period += x
              break
            case 0x6:
              if (x === 0) c.loopRow = row
              else if (c.loopCount === 0) {
                c.loopCount = x
                loopTo = c.loopRow
              } else if (--c.loopCount > 0) loopTo = c.loopRow
              break
            case 0xa:
              c.volume = Math.min(64, c.volume + x)
              break
            case 0xb:
              c.volume = Math.max(0, c.volume - x)
              break
            case 0xe:
              patternDelay = x
              break
          }
          break
        }
        case 0xf:
          if (p === 0) break
          if (p < 0x20) speed = p
          else tempo = p
          break
      }
      c.outPeriod = c.period
      c.outVolume = c.volume
    }

    const totalTicks = speed * (1 + patternDelay)
    patternDelay = 0
    for (let tick = 0; tick < totalTicks; tick++) {
      const t = tick % speed
      if (tick > 0) {
        for (let ci = 0; ci < nch; ci++) {
          const c = chans[ci]
          const p = c.param
          c.outPeriod = c.period
          c.outVolume = c.volume
          switch (c.effect) {
            case 0x0:
              if (p && c.sample) {
                const semis = [0, p >> 4, p & 15][tick % 3]
                c.outPeriod = c.period * Math.pow(2, -semis / 12)
              }
              break
            case 0x1:
              if (t) c.period = Math.max(28, c.period - p)
              c.outPeriod = c.period
              break
            case 0x2:
              if (t) c.period = Math.min(6848, c.period + p)
              c.outPeriod = c.period
              break
            case 0x3:
              if (t) tonePorta(c)
              c.outPeriod = c.period
              break
            case 0x4:
              vibrato(c)
              break
            case 0x5:
              if (t) {
                tonePorta(c)
                volSlide(c, p)
              }
              c.outPeriod = c.period
              c.outVolume = c.volume
              break
            case 0x6:
              if (t) volSlide(c, p)
              c.outVolume = c.volume
              vibrato(c)
              break
            case 0x7: {
              const d = (SINE[c.tremPos & 63] * c.tremDepth) / 64
              c.outVolume = Math.max(0, Math.min(64, c.volume + (c.tremPos & 32 ? -d : d)))
              c.tremPos = (c.tremPos + c.tremSpeed) & 63
              break
            }
            case 0xa:
              if (t) volSlide(c, p)
              c.outVolume = c.volume
              break
            case 0xe: {
              const x = p & 15
              const sub = p >> 4
              if (sub === 0x9 && x && t % x === 0) c.pos = 0
              if (sub === 0xc && t === x) {
                c.volume = 0
                c.outVolume = 0
              }
              if (sub === 0xd && t === x && c.delayedNote) {
                triggerNote(c, c.delayedNote.note, c.delayedNote.sample)
                c.outPeriod = c.period
                c.outVolume = c.volume
                c.delayedNote = null
              }
              break
            }
          }
        }
      }
      const tickFrames = Math.round((rate * 2.5) / tempo)
      mix(tickFrames)
      if (frames >= maxFrames) break outer
    }

    // Advance position
    if (loopTo >= 0) {
      row = loopTo
      continue
    }
    if (single) {
      if (breakRow >= 0 || jumpOrder >= 0 || ++row >= ROWS) break
      continue
    }
    if (jumpOrder >= 0 || breakRow >= 0) {
      order = jumpOrder >= 0 ? jumpOrder : order + 1
      row = breakRow >= 0 ? breakRow : 0
      for (const c of chans) c.loopRow = 0
    } else if (++row >= ROWS) {
      row = 0
      order++
      for (const c of chans) c.loopRow = 0
    }
  }

  // Soft limiter: transparent at normal levels, avoids harsh clipping on peaks.
  for (let i = 0; i < frames; i++) {
    L[i] = Math.tanh(L[i])
    R[i] = Math.tanh(R[i])
  }
  // Short fade-out tail so a looping sample does not end with a click.
  const tail = Math.floor(rate * 0.05)
  for (let i = 0; i < tail && frames - 1 - i >= 0; i++) {
    const g = i / tail
    L[frames - 1 - i] *= g
    R[frames - 1 - i] *= g
  }
  return { sampleRate: rate, left: L.subarray(0, frames), right: R.subarray(0, frames), rows }
}
