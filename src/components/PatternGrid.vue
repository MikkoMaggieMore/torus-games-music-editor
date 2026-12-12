<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { getCell, ROWS, setCell, type Cell } from '../lib/musc'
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

/**
 * Clipboard holds only the column the cursor was in when copying, like
 * OpenMPT: the note column, the sample column, or the effect + parameter.
 */
let clipboard: Partial<Cell> | null = null

/** The part of a cell that belongs to the column under the cursor. */
function columnOf(cell: Cell, field: number): Partial<Cell> {
  if (field === 0) return { note: cell.note }
  if (field <= 2) return { sample: cell.sample }
  return { effect: cell.effect, param: cell.param }
}

/** An empty value for the column under the cursor. */
function clearedColumn(field: number): Partial<Cell> {
  if (field === 0) return { note: 0 }
  if (field <= 2) return { sample: 0 }
  return { effect: 0, param: 0 }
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

  if (ctrl && key.toLowerCase() === 'c') {
    clipboard = columnOf(cell, c.field)
  } else if (ctrl && key.toLowerCase() === 'x') {
    clipboard = columnOf(cell, c.field)
    update(c.row, c.ch, clearedColumn(c.field))
  } else if (ctrl && key.toLowerCase() === 'v') {
    if (clipboard) {
      update(c.row, c.ch, clipboard)
      advance()
    }
  } else if (ctrl) {
    handled = false // leave Ctrl+Z / Ctrl+Y etc. to the app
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

function clickCell(row: number, ch: number, field: number) {
  cursor.value = { row, ch, field }
  grid.value?.focus()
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
              :class="{ empty: !cell.note, cur: cursor.row === r && cursor.ch === ch && cursor.field === 0 }"
              @mousedown.prevent="clickCell(r, ch, 0)"
              >{{ noteName(cell.note) }}</span
            >
            <span class="f smp" :class="{ empty: !cell.sample }"
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 1 }"
                @mousedown.prevent="clickCell(r, ch, 1)"
                >{{ sampleText(cell.sample)[0] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 2 }"
                @mousedown.prevent="clickCell(r, ch, 2)"
                >{{ sampleText(cell.sample)[1] }}</span
              ></span
            >
            <span class="f fx" :class="{ empty: !cell.effect && !cell.param }"
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 3 }"
                @mousedown.prevent="clickCell(r, ch, 3)"
                >{{ effectText(cell.effect, cell.param)[0] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 4 }"
                @mousedown.prevent="clickCell(r, ch, 4)"
                >{{ effectText(cell.effect, cell.param)[1] }}</span
              ><span
                :class="{ cur: cursor.row === r && cursor.ch === ch && cursor.field === 5 }"
                @mousedown.prevent="clickCell(r, ch, 5)"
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
