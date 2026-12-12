/**
 * Block selection and clipboard for the pattern editor, modelled on OpenMPT.
 *
 * Each channel has three columns: note, sample and effect (effect letter +
 * parameter). Columns are numbered left to right across the pattern:
 * column = channel * 3 + kind. A selection is a rectangle of rows and columns,
 * so it can cover e.g. just the notes and samples of one channel, or the
 * effects of channel 2 through the notes of channel 4.
 */
import { getCell, ROWS, setCell, type Cell, type Pattern } from './musc'

export const NOTE = 0
export const SAMPLE = 1
export const EFFECT = 2
export const KINDS = 3

export interface GridPos {
  row: number
  /** channel * 3 + kind */
  col: number
}

export interface Selection {
  anchor: GridPos
  head: GridPos
}

export interface Rect {
  row0: number
  row1: number
  col0: number
  col1: number
}

export interface Block {
  rows: number
  /** Column of the left edge when copied; its kind is kept when pasting. */
  startCol: number
  width: number
  /** cells[row][i] holds the values of column startCol + i. */
  cells: Partial<Cell>[][]
}

/** Column kind for a cursor field (0 note, 1-2 sample digits, 3-5 effect digits). */
export function fieldKind(field: number): number {
  return field === 0 ? NOTE : field <= 2 ? SAMPLE : EFFECT
}

/** First cursor field of a column kind. */
export function kindField(kind: number): number {
  return kind === NOTE ? 0 : kind === SAMPLE ? 1 : 3
}

export function toRect(s: Selection): Rect {
  return {
    row0: Math.min(s.anchor.row, s.head.row),
    row1: Math.max(s.anchor.row, s.head.row),
    col0: Math.min(s.anchor.col, s.head.col),
    col1: Math.max(s.anchor.col, s.head.col),
  }
}

export function inRect(r: Rect | null, row: number, col: number): boolean {
  return !!r && row >= r.row0 && row <= r.row1 && col >= r.col0 && col <= r.col1
}

function columnValue(cell: Cell, kind: number): Partial<Cell> {
  if (kind === NOTE) return { note: cell.note }
  if (kind === SAMPLE) return { sample: cell.sample }
  return { effect: cell.effect, param: cell.param }
}

function columnEmpty(kind: number): Partial<Cell> {
  if (kind === NOTE) return { note: 0 }
  if (kind === SAMPLE) return { sample: 0 }
  return { effect: 0, param: 0 }
}

export function copyBlock(p: Pattern, channels: number, r: Rect): Block {
  const cells: Partial<Cell>[][] = []
  for (let row = r.row0; row <= r.row1; row++) {
    const line: Partial<Cell>[] = []
    for (let col = r.col0; col <= r.col1; col++) {
      line.push(columnValue(getCell(p, channels, row, Math.floor(col / KINDS)), col % KINDS))
    }
    cells.push(line)
  }
  return { rows: r.row1 - r.row0 + 1, startCol: r.col0, width: r.col1 - r.col0 + 1, cells }
}

export function clearRect(p: Pattern, channels: number, r: Rect): void {
  for (let row = r.row0; row <= r.row1; row++) {
    for (let col = r.col0; col <= r.col1; col++) {
      setCell(p, channels, row, Math.floor(col / KINDS), columnEmpty(col % KINDS))
    }
  }
}

/**
 * Pastes a block with its top-left at the given row and channel. Data keeps
 * its column kind (notes go to note columns, effects to effect columns), so
 * only the channel offset changes. Anything past the pattern edge is dropped.
 * Returns the rectangle that was written.
 */
export function pasteBlock(p: Pattern, channels: number, b: Block, row: number, ch: number): Rect | null {
  const shift = (ch - Math.floor(b.startCol / KINDS)) * KINDS
  let written: Rect | null = null
  for (let r = 0; r < b.rows; r++) {
    const tr = row + r
    if (tr >= ROWS) break
    for (let i = 0; i < b.width; i++) {
      const col = b.startCol + i + shift
      const tch = Math.floor(col / KINDS)
      if (col < 0 || tch >= channels) continue
      setCell(p, channels, tr, tch, b.cells[r][i])
      if (!written) written = { row0: tr, row1: tr, col0: col, col1: col }
      written.row1 = Math.max(written.row1, tr)
      written.col0 = Math.min(written.col0, col)
      written.col1 = Math.max(written.col1, col)
    }
  }
  return written
}

/** Transposes every note inside the rectangle's note columns. */
export function transposeRect(p: Pattern, channels: number, r: Rect, semis: number, maxNote: number): void {
  for (let row = r.row0; row <= r.row1; row++) {
    for (let col = r.col0; col <= r.col1; col++) {
      if (col % KINDS !== NOTE) continue
      const ch = Math.floor(col / KINDS)
      const n = getCell(p, channels, row, ch).note
      if (n) setCell(p, channels, row, ch, { note: Math.max(1, Math.min(maxNote, n + semis)) })
    }
  }
}

/** Shared clipboard, so blocks can be pasted into other patterns and songs. */
export const clipboard: { block: Block | null } = { block: null }
