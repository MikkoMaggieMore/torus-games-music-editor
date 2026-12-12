<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getCell, ROWS, setCell, type Cell, type Pattern } from '../lib/musc'
import {
  clearRect,
  clipboard,
  copyBlock,
  fieldKind,
  inRect,
  kindField,
  KINDS,
  pasteBlock,
  toRect,
  type GridPos,
  type Rect,
  type Selection,
} from '../lib/selection'
import { effectText, hex, MAX_NOTE, noteName, PIANO_KEYS } from '../lib/notes'
import { edit, musc, rev } from '../store'

export interface Cursor {
  row: number
  ch: number
  /** 0 note, 1-2 sample digits, 3 effect, 4-5 parameter digits */
  field: number
}

const props = defineProps<{
  songIndex: number
  patternIndex: number
  octave: number
  currentSample: number
  step: number
  playRow: number | null
  muted: boolean[]
}>()
const cursor = defineModel<Cursor>('cursor', { required: true })
/** Block selection, or null when only the cursor is active. */
const selection = defineModel<Selection | null>('selection', { default: null })
const emit = defineEmits<{
  (e: 'toggle-mute', ch: number): void
  (e: 'octave', delta: number): void
  (e: 'preview', note: number, sample: number): void
}>()

const grid = ref<HTMLElement | null>(null)

const song = computed(() => (rev.value, musc.value!.songs[props.songIndex]))
const channels = computed(() => song.value.channels)
const pattern = computed(() => (rev.value, song.value.patterns[props.patternIndex]))

const rows = computed(() => {
  void rev.value
  const p = pattern.value
  const out: Cell[][] = []
  if (!p) return out
  for (let r = 0; r < ROWS; r++) {
    const line: Cell[] = []
    for (let c = 0; c < channels.value; c++) line.push(getCell(p, channels.value, r, c))
    out.push(line)
  }
  return out
})

const rect = computed<Rect | null>(() => (selection.value ? toRect(selection.value) : null))

function cursorPos(c: Cursor = cursor.value): GridPos {
  return { row: c.row, col: c.ch * KINDS + fieldKind(c.field) }
}

function posToCursor(p: GridPos): Cursor {
  return { row: p.row, ch: Math.floor(p.col / KINDS), field: kindField(p.col % KINDS) }
}

/** The selected block, or just the cursor's column when nothing is selected. */
function activeRect(): Rect {
  if (rect.value) return rect.value
  const p = cursorPos()
  return { row0: p.row, row1: p.row, col0: p.col, col1: p.col }
}

function editPattern(fn: (p: Pattern, channels: number) => void) {
  const si = props.songIndex
  const pi = props.patternIndex
  edit(m => fn(m.songs[si].patterns[pi], m.songs[si].channels))
}

function copy() {
  clipboard.block = copyBlock(pattern.value!, channels.value, activeRect())
}

function cut() {
  const r = activeRect()
  copy()
  editPattern((p, n) => clearRect(p, n, r))
}

function paste() {
  const b = clipboard.block
  if (!b) return
  const c = cursor.value
  let written: Rect | null = null
  editPattern((p, n) => (written = pasteBlock(p, n, b, c.row, c.ch)))
  // Select what was pasted, as OpenMPT does, so it can be moved or deleted at once.
  const w = written as Rect | null
  if (w && (w.row0 !== w.row1 || w.col0 !== w.col1)) {
    selection.value = { anchor: { row: w.row0, col: w.col0 }, head: { row: w.row1, col: w.col1 } }
  } else {
    selection.value = null
    advance()
  }
}

/** Moves the selection head (creating a selection from the cursor if needed). */
function extend(dr: number, dcol: number) {
  const s = selection.value ?? { anchor: cursorPos(), head: cursorPos() }
  const maxCol = channels.value * KINDS - 1
  const head = {
    row: Math.max(0, Math.min(ROWS - 1, s.head.row + dr)),
    col: Math.max(0, Math.min(maxCol, s.head.col + dcol)),
  }
  selection.value = { anchor: s.anchor, head }
  cursor.value = posToCursor(head)
}

function update(row: number, ch: number, change: Partial<Cell>) {
  const si = props.songIndex
  const pi = props.patternIndex
  edit(m => setCell(m.songs[si].patterns[pi], m.songs[si].channels, row, ch, change))
}

function move(dr: number, dc = 0) {
  const c = cursor.value
  let row = c.row + dr
  if (row < 0) row = 0
  if (row >= ROWS) row = ROWS - 1
  let ch = c.ch + dc
  if (ch < 0) ch = 0
  if (ch >= channels.value) ch = channels.value - 1
  cursor.value = { ...c, row, ch }
}

function moveField(d: number) {
  const c = cursor.value
  let field = c.field + d
  let ch = c.ch
  if (field > 5) {
    if (ch < channels.value - 1) {
      ch++
      field = 0
    } else field = 5
  } else if (field < 0) {
    if (ch > 0) {
      ch--
      field = 5
    } else field = 0
  }
  cursor.value = { ...c, ch, field }
}

function advance() {
  if (props.step > 0) move(props.step)
}

function setNibble(cell: Cell, field: number, v: number): Partial<Cell> {
  switch (field) {
    case 1:
      return { sample: (v << 4) | (cell.sample & 15) }
    case 2:
      return { sample: (cell.sample & 0xf0) | v }
    case 3:
      return { effect: v }
    case 4:
      return { param: (v << 4) | (cell.param & 15) }
    default:
      return { param: (cell.param & 0xf0) | v }
  }
}

function onKey(e: KeyboardEvent) {
  if (!pattern.value) return
  const c = cursor.value
  const cell = rows.value[c.row][c.ch]
  const key = e.key
  const ctrl = e.ctrlKey || e.metaKey
  let handled = true

  const lower = key.toLowerCase()
  const navigating = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(key)

  if (ctrl && lower === 'c') copy()
  else if (ctrl && lower === 'x') cut()
  else if (ctrl && lower === 'v') paste()
  else if (ctrl && lower === 'a') {
    // First press selects the cursor's channel, a second press the whole pattern.
    const r = rect.value
    const chCols = { col0: c.ch * KINDS, col1: c.ch * KINDS + KINDS - 1 }
    const wholeChannel = r && r.row0 === 0 && r.row1 === ROWS - 1 && r.col0 === chCols.col0 && r.col1 === chCols.col1
    const cols = wholeChannel ? { col0: 0, col1: channels.value * KINDS - 1 } : chCols
    selection.value = { anchor: { row: 0, col: cols.col0 }, head: { row: ROWS - 1, col: cols.col1 } }
  } else if (ctrl) {
    handled = false // leave Ctrl+Z / Ctrl+Y etc. to the app
  } else if (e.shiftKey && navigating) {
    const head = selection.value?.head ?? cursorPos()
    if (key === 'ArrowUp') extend(-1, 0)
    else if (key === 'ArrowDown') extend(1, 0)
    else if (key === 'ArrowLeft') extend(0, -1)
    else if (key === 'ArrowRight') extend(0, 1)
    else if (key === 'PageUp') extend(-16, 0)
    else if (key === 'PageDown') extend(16, 0)
    else if (key === 'Home') extend(-head.row, 0)
    else extend(ROWS - 1 - head.row, 0)
  } else if (key === 'Escape') {
    if (selection.value) selection.value = null
    else handled = false
  } else if ((key === 'Delete' || key === 'Backspace') && selection.value) {
    const r = rect.value!
    editPattern((p, n) => clearRect(p, n, r))
  } else if (key === 'ArrowUp') move(-1)
  else if (key === 'ArrowDown') move(1)
  else if (key === 'ArrowLeft') moveField(-1)
  else if (key === 'ArrowRight') moveField(1)
  else if (key === 'PageUp') move(-16)
  else if (key === 'PageDown') move(16)
  else if (key === 'Home') cursor.value = { ...c, row: 0 }
  else if (key === 'End') cursor.value = { ...c, row: ROWS - 1 }
  else if (key === 'Tab') {
    const ch = (c.ch + (e.shiftKey ? channels.value - 1 : 1)) % channels.value
    cursor.value = { ...c, ch, field: 0 }
  } else if (key === 'Delete' || key === 'Backspace') {
    if (c.field === 0) update(c.row, c.ch, { note: 0, sample: 0 })
    else if (c.field <= 2) update(c.row, c.ch, { sample: 0 })
    else update(c.row, c.ch, { effect: 0, param: 0 })
    advance()
  } else if (key === '+' || key === '*') emit('octave', 1)
  else if (key === '-') emit('octave', -1)
  else if (c.field === 0) {
    handled = pianoKey(key.toLowerCase(), cell)
  } else if (/^[0-9a-fA-F]$/.test(key)) {
    update(c.row, c.ch, setNibble(cell, c.field, parseInt(key, 16)))
    advance()
  } else handled = false

  if (handled) {
    e.preventDefault()
    e.stopPropagation()
    if (navigating && !e.shiftKey) selection.value = null
  }
}

function pianoKey(key: string, cell: Cell): boolean {
  const semis = PIANO_KEYS[key]
  if (semis === undefined) return false
  const note = (props.octave - 1) * 12 + semis + 1
  if (note < 1 || note > MAX_NOTE) return true
  const c = cursor.value
  const sample = props.currentSample || cell.sample
  update(c.row, c.ch, { note, sample })
  emit('preview', note, sample)
  advance()
  return true
}

let dragging = false

function onDown(e: MouseEvent, row: number, ch: number, field: number) {
  if (e.button !== 0) return
  const pos = { row, col: ch * KINDS + fieldKind(field) }
  if (e.shiftKey) {
    // Shift+click extends from the current selection start (or the cursor).
    const anchor = selection.value?.anchor ?? cursorPos()
    selection.value = { anchor, head: pos }
  } else {
    selection.value = { anchor: pos, head: pos }
  }
  cursor.value = { row, ch, field }
  dragging = true
  grid.value?.focus()
}

function onEnter(row: number, ch: number, field: number) {
  if (!dragging || !selection.value) return
  const head = { row, col: ch * KINDS + fieldKind(field) }
  const h = selection.value.head
  if (h.row === head.row && h.col === head.col) return
  selection.value = { anchor: selection.value.anchor, head }
  cursor.value = posToCursor(head)
}

function onUp() {
  if (!dragging) return
  dragging = false
  // A plain click (no drag) leaves no selection.
  const s = selection.value
  if (s && s.anchor.row === s.head.row && s.anchor.col === s.head.col) selection.value = null
}

onMounted(() => window.addEventListener('mouseup', onUp))
onBeforeUnmount(() => window.removeEventListener('mouseup', onUp))

watch(
  () => [props.songIndex, props.patternIndex],
  () => (selection.value = null),
)

function sel(row: number, ch: number, kind: number) {
  return inRect(rect.value, row, ch * KINDS + kind)
}

function scrollToRow(row: number) {
  const el = grid.value?.querySelector<HTMLElement>(`[data-row="${row}"]`)
  const box = grid.value
  if (!el || !box) return
  const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight
  if (el.offsetTop < box.scrollTop + 30 || el.offsetTop > box.scrollTop + box.clientHeight - 30) {
    box.scrollTop = Math.max(0, top)
  }
}

watch(
  () => cursor.value.row,
  r => nextTick(() => scrollToRow(r)),
)
watch(
  () => props.playRow,
  r => {
    if (r !== null) nextTick(() => scrollToRow(r))
  },
)

function sampleText(s: number) {
  return s ? hex(s) : '..'
}

defineExpose({ focus: () => grid.value?.focus() })
</script>

<template>
  <div v-if="pattern" ref="grid" class="pattern-grid" tabindex="0" @keydown="onKey">
    <table>
      <thead>
        <tr>
          <th class="rownum">Row</th>
          <th v-for="ch in channels" :key="ch" :class="{ muted: muted[ch - 1] }">
            <button class="chan-btn" :title="muted[ch - 1] ? 'Unmute channel' : 'Mute channel'" @click="emit('toggle-mute', ch - 1)">
              Ch {{ ch }} {{ muted[ch - 1] ? '(muted)' : '' }}
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(line, r) in rows"
          :key="r"
          :data-row="r"
          :class="{ beat: r % 4 === 0, bar: r % 16 === 0, playing: playRow === r, currow: cursor.row === r }"
        >
          <td class="rownum">{{ hex(r) }}</td>
          <td v-for="(cell, ch) in line" :key="ch" class="cell" :class="{ muted: muted[ch] }">
            <span
              class="f note"
              :class="{ sel: sel(r, ch, 0), empty: !cell.note, cur: cursor.row === r && cursor.ch === ch && cursor.field === 0 }"
              @mousedown.prevent="onDown($event, r, ch, 0)"
                @mouseenter="onEnter(r, ch, 0)"
              >{{ noteName(cell.note) }}</span
            >
            <span class="f smp" :class="{ sel: sel(r, ch, 1), empty: !cell.sample }"
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 1 }"
                @mousedown.prevent="onDown($event, r, ch, 1)"
                @mouseenter="onEnter(r, ch, 1)"
                >{{ sampleText(cell.sample)[0] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 2 }"
                @mousedown.prevent="onDown($event, r, ch, 2)"
                @mouseenter="onEnter(r, ch, 2)"
                >{{ sampleText(cell.sample)[1] }}</span
              ></span
            >
            <span class="f fx" :class="{ sel: sel(r, ch, 2), empty: !cell.effect && !cell.param }"
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 3 }"
                @mousedown.prevent="onDown($event, r, ch, 3)"
                @mouseenter="onEnter(r, ch, 3)"
                >{{ effectText(cell.effect, cell.param)[0] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 4 }"
                @mousedown.prevent="onDown($event, r, ch, 4)"
                @mouseenter="onEnter(r, ch, 4)"
                >{{ effectText(cell.effect, cell.param)[1] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 5 }"
                @mousedown.prevent="onDown($event, r, ch, 5)"
                @mouseenter="onEnter(r, ch, 5)"
                >{{ effectText(cell.effect, cell.param)[2] }}</span
              ></span
            >
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-else class="muted">This order refers to a pattern that does not exist.</div>
</template>
