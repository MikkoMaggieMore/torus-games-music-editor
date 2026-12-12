import { describe, expect, it } from 'vitest'
import { emptyPattern, getCell, setCell } from '../src/lib/musc'
import { clearRect, copyBlock, pasteBlock, toRect, transposeRect } from '../src/lib/selection'

const CH = 4
function filled() {
  const p = emptyPattern(CH)
  for (let r = 0; r < 64; r++)
    for (let c = 0; c < CH; c++) setCell(p, CH, r, c, { note: 10 + r, sample: c + 1, effect: 0xc, param: r, extra: 5 })
  return p
}

describe('block selection', () => {
  it('normalises a selection dragged up and to the left', () => {
    expect(toRect({ anchor: { row: 5, col: 7 }, head: { row: 2, col: 1 } })).toEqual({ row0: 2, row1: 5, col0: 1, col1: 7 })
  })

  it('copies only the selected columns and pastes them into the same kinds of column', () => {
    const src = filled()
    // Rows 2-4, sample column of channel 0 through note column of channel 1.
    const b = copyBlock(src, CH, { row0: 2, row1: 4, col0: 1, col1: 3 })
    expect(b.width).toBe(3)
    const dst = emptyPattern(CH)
    setCell(dst, CH, 10, 2, { note: 99, effect: 1, param: 1 })
    pasteBlock(dst, CH, b, 10, 2)
    // Channel 2 gets sample + effect, its note untouched; channel 3 gets the note only.
    expect(getCell(dst, CH, 10, 2)).toEqual({ note: 99, sample: 1, effect: 0xc, param: 2, extra: 0 })
    expect(getCell(dst, CH, 10, 3)).toEqual({ note: 12, sample: 0, effect: 0, param: 0, extra: 0 })
    expect(getCell(dst, CH, 12, 3).note).toBe(14)
    expect(getCell(dst, CH, 13, 2).sample).toBe(0)
  })

  it('drops data past the pattern edges', () => {
    const b = copyBlock(filled(), CH, { row0: 0, row1: 9, col0: 0, col1: 11 })
    const dst = emptyPattern(CH)
    const w = pasteBlock(dst, CH, b, 60, 2)
    expect(w).toEqual({ row0: 60, row1: 63, col0: 6, col1: 11 })
    expect(getCell(dst, CH, 63, 3).note).toBe(13)
    expect(getCell(dst, CH, 60, 0).note).toBe(0)
  })

  it('clears and transposes only inside the selection', () => {
    const p = filled()
    clearRect(p, CH, { row0: 0, row1: 0, col0: 2, col1: 3 })
    expect(getCell(p, CH, 0, 0)).toMatchObject({ note: 10, sample: 1, effect: 0, param: 0, extra: 5 })
    expect(getCell(p, CH, 0, 1)).toMatchObject({ note: 0, sample: 2 })
    transposeRect(p, CH, { row0: 1, row1: 1, col0: 0, col1: 2 }, 12, 72)
    expect(getCell(p, CH, 1, 0).note).toBe(23)
    expect(getCell(p, CH, 1, 1).note).toBe(11)
  })
})
