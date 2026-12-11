import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { buildMusc, emptyPattern, parseMusc, setCell, type Musc } from '../src/lib/musc'
import { extractMusc, locateMusc, replaceMusc } from '../src/lib/rom'

function sample(len: number, flags = 0) {
  const pcm = new Int8Array(len)
  for (let i = 0; i < len; i++) pcm[i] = (i * 7) % 100 - 50
  return { flags, pcm, finetune: 3, volume: 50, loopStart: 4, loopLength: len - 4 }
}

function synthetic(): Musc {
  const s1 = sample(100)
  const p0 = emptyPattern(4)
  setCell(p0, 4, 0, 0, { note: 25, sample: 2, effect: 0xc, param: 0x20, extra: 3 })
  return {
    musicTableHeader: 0x47,
    samples: [{ ...sample(0), loopLength: 0, loopStart: 0 }, s1, { ...s1, pcm: s1.pcm.slice(0, 50) }],
    sfx: [sample(30, 1), sample(31, 1)],
    songs: [
      { version: 1, channels: 4, pad: 0, orders: [0, 1, 0], patterns: [p0, emptyPattern(4)] },
      { version: 1, channels: 8, pad: 0, orders: [0], patterns: [emptyPattern(8)] },
    ],
  }
}

describe('MUSC format', () => {
  it('round-trips a synthetic bank', () => {
    const m = synthetic()
    const bin = buildMusc(m)
    const back = parseMusc(bin)
    expect(back.songs[0].orders).toEqual([0, 1, 0])
    expect(back.songs[0].patterns[0].data).toEqual(m.songs[0].patterns[0].data)
    expect(back.samples[1].pcm).toEqual(m.samples[1].pcm)
    // Odd-length PCM is padded to whole words.
    expect(back.sfx[1].pcm.length).toBe(32)
    expect(back.samples[2].pcm).toEqual(m.samples[2].pcm)
    expect(back.musicTableHeader).toBe(0x47)
    // Rebuilding the parsed bank is stable.
    expect(buildMusc(back)).toEqual(buildMusc(parseMusc(buildMusc(back))))
  })

  it('shares PCM storage for duplicate and prefix samples', () => {
    const m = synthetic()
    const size = buildMusc(m).length
    m.samples[2] = { ...m.samples[2], pcm: m.samples[2].pcm.map(v => v + 1) as Int8Array }
    expect(buildMusc(m).length).toBeGreaterThan(size)
  })
})

const romPath = process.env.TORUS_ROM
describe.skipIf(!romPath || !existsSync(romPath))('real ROM', () => {
  const rom = () => new Uint8Array(readFileSync(romPath!))

  it('parses and rebuilds the bank losslessly', () => {
    const f = locateMusc('rom.gba', rom())
    const orig = extractMusc(f)
    const m = parseMusc(orig)
    expect(m.songs.length).toBeGreaterThan(0)
    const rebuilt = buildMusc(m)
    expect(rebuilt.length).toBeLessThanOrEqual(orig.length)
    expect(parseMusc(rebuilt)).toEqual(m)
    // Header, PCM up to the first duplicated sample, and the songs' bytes are unchanged.
    expect(rebuilt.subarray(16, 0x1000)).toEqual(orig.subarray(16, 0x1000))
  })

  it('writes in place and relocates when the bank grows', () => {
    const f = locateMusc('rom.gba', rom())
    const m = parseMusc(extractMusc(f))
    const same = replaceMusc(f, buildMusc(m))
    expect(same.bytes.length).toBe(f.bytes.length)
    expect(parseMusc(extractMusc(locateMusc('x', same.bytes)))).toEqual(m)

    const big = new Int8Array(120000).map((_, i) => (i % 64) - 32)
    m.samples[0] = { ...m.samples[0], pcm: big }
    m.samples[1] = { ...m.samples[1], pcm: big.map(v => -v) as Int8Array }
    const grown = replaceMusc(f, buildMusc(m))
    expect(grown.bytes.length).toBeGreaterThan(f.bytes.length)
    const again = locateMusc('x', grown.bytes)
    expect(again.container.muscOffset).toBeGreaterThanOrEqual(f.bytes.length)
    expect(parseMusc(extractMusc(again))).toEqual(m)
  })
})
