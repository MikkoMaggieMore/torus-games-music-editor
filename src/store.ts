/**
 * Application state. The bank is held in a shallowRef because it is full of
 * typed arrays; every mutation goes through `edit()`, which records undo
 * history and bumps `rev` so views re-render.
 */
import { ref, shallowRef } from 'vue'
import { buildMusc, parseMusc, type Musc } from './lib/musc'
import { extractMusc, locateMusc, replaceMusc, type LoadedFile } from './lib/rom'

export const file = shallowRef<LoadedFile | null>(null)
export const musc = shallowRef<Musc | null>(null)
export const rev = ref(0)
export const dirty = ref(false)
/** Increments on every file load so views can reset their selection. */
export const loadId = ref(0)
export const status = ref<{ text: string; kind: 'info' | 'error' } | null>(null)

/**
 * Undo snapshot. Pattern data is copied; sample PCM arrays are shared because
 * the editor never mutates PCM in place (it always assigns a new array).
 */
function snapshot(m: Musc): Musc {
  return {
    musicTableHeader: m.musicTableHeader,
    samples: m.samples.map(s => ({ ...s })),
    sfx: m.sfx.map(s => ({ ...s })),
    songs: m.songs.map(s => ({ ...s, orders: [...s.orders], patterns: s.patterns.map(p => ({ data: p.data.slice() })) })),
  }
}

const undoStack: Musc[] = []
const redoStack: Musc[] = []
const MAX_UNDO = 60

export function say(text: string, kind: 'info' | 'error' = 'info') {
  status.value = { text, kind }
}

export function load(name: string, bytes: Uint8Array) {
  const f = locateMusc(name, bytes)
  const m = parseMusc(extractMusc(f))
  file.value = f
  musc.value = m
  undoStack.length = 0
  redoStack.length = 0
  dirty.value = false
  rev.value++
  loadId.value++
  const where = f.container.kind === 'raw' ? 'file' : `ROM offset 0x${f.container.muscOffset.toString(16).toUpperCase()}`
  say(`Loaded ${m.songs.length} songs, ${m.samples.length} sample slots and ${m.sfx.length} sound effects (sound bank at ${where}).`)
}

/** Runs a mutation of the bank with undo support. */
export function edit(fn: (m: Musc) => void) {
  const m = musc.value
  if (!m) return
  undoStack.push(snapshot(m))
  if (undoStack.length > MAX_UNDO) undoStack.shift()
  redoStack.length = 0
  fn(m)
  dirty.value = true
  rev.value++
}

export function undo() {
  const m = musc.value
  const prev = undoStack.pop()
  if (!m || !prev) return
  redoStack.push(snapshot(m))
  musc.value = prev
  dirty.value = true
  rev.value++
}

export function redo() {
  const m = musc.value
  const next = redoStack.pop()
  if (!m || !next) return
  undoStack.push(snapshot(m))
  musc.value = next
  dirty.value = true
  rev.value++
}

export const canUndo = () => (rev.value, undoStack.length > 0)
export const canRedo = () => (rev.value, redoStack.length > 0)

/** Rebuilds the bank and writes it into the loaded file. Returns the new file bytes. */
export function save(): Uint8Array {
  const f = file.value
  const m = musc.value
  if (!f || !m) throw new Error('Nothing loaded')
  const bank = buildMusc(m)
  const res = replaceMusc(f, bank)
  file.value = { ...f, bytes: res.bytes, container: res.container }
  dirty.value = false
  say(res.message)
  return res.bytes
}

/** Size of the rebuilt bank compared with the space available in place. */
export function bankUsage(): { size: number; capacity: number } | null {
  const f = file.value
  const m = musc.value
  if (!f || !m) return null
  const size = buildMusc(m).length
  const capacity = f.container.kind === 'raw' ? size : f.container.capacity
  return { size, capacity }
}
