import { describe, expect, it } from 'vitest'
import { emptyPattern, setCell, type Musc } from '../src/lib/musc'
import { noteRate, renderSong } from '../src/lib/player'

function bank(): Musc {
  const pcm = new Int8Array(64).map((_, i) => (i < 32 ? 100 : -100))
  const p = emptyPattern(4)
  setCell(p, 4, 0, 0, { note: 25, sample: 1 })
  setCell(p, 4, 0, 1, { effect: 0xf, param: 3 })
  setCell(p, 4, 8, 0, { effect: 0xd, param: 0 })
  return {
    musicTableHeader: 0,
    samples: [{ flags: 0, pcm, finetune: 0, volume: 64, loopStart: 0, loopLength: 64 }],
    sfx: [],
    songs: [{ version: 1, channels: 4, pad: 0, orders: [0, 0], patterns: [p] }],
  }
}

describe('player', () => {
  it('maps note 25 to 8363 Hz and octaves to doubling', () => {
    expect(noteRate(25)).toBeCloseTo(8363, 3)
    expect(noteRate(37) / noteRate(25)).toBeCloseTo(2, 6)
  })

  it('renders rows with speed and pattern break', () => {
    const m = bank()
    const r = renderSong(m, m.songs[0], { sampleRate: 8000 })
    // Two orders, each broken after row 8 => 18 rows at speed 3.
    expect(r.rows.length).toBe(18)
    const rowSeconds = (3 * 2.5) / 125
    expect(r.left.length).toBeCloseTo(18 * rowSeconds * 8000, -2)
    let peak = 0
    for (const v of r.left) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeGreaterThan(0.05)
  })
})
