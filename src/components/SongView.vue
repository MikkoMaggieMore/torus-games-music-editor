<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import PatternGrid, { type Cursor } from './PatternGrid.vue'
import { emptyPattern, finetuneValue, getCell, setCell, songByteSize, validateSong, type Cell } from '../lib/musc'
import { EFFECTS, hex, MAX_NOTE, noteName } from '../lib/notes'
import { noteRate, renderSong, type RowMark } from '../lib/player'
import { playbackTime, playRender, playSample, stop } from '../lib/audio'
import { encodeWav16Stereo, download } from '../lib/wav'
import { toRect, transposeRect, type Selection } from '../lib/selection'
import { edit, file, musc, rev, say } from '../store'

const songIndex = ref(0)
const orderIndex = ref(0)
const patternIndex = ref(0)
const cursor = ref<Cursor>({ row: 0, ch: 0, field: 0 })
const selection = ref<Selection | null>(null)
const octave = ref(3)
const currentSample = ref(0)
const step = ref(1)
const muted = ref<boolean[]>([])
const follow = ref(true)
const playing = ref<null | 'song' | 'pattern'>(null)
const playPos = ref<RowMark | null>(null)

const m = computed(() => (rev.value, musc.value!))
const song = computed(() => (rev.value, m.value.songs[songIndex.value]))
const errors = computed(() => (rev.value, validateSong(song.value)))

const songList = computed(() =>
  (rev.value, m.value).songs.map((s, i) => ({
    i,
    label: `Song ${i}`,
    info: `${s.channels} ch · ${s.orders.length} orders · ${s.patterns.length} patterns`,
  })),
)

const sampleOptions = computed(() =>
  (rev.value, m.value).samples.map((s, i) => ({
    value: i + 1,
    label: `${hex(i + 1)}${s.pcm.length ? ` — ${s.pcm.length} bytes` : ' — (empty)'}`,
  })),
)

const patternUse = computed(() => {
  void rev.value
  const count = new Map<number, number>()
  for (const o of song.value.orders) count.set(o, (count.get(o) ?? 0) + 1)
  return count
})

function selectSong(i: number) {
  stopPlayback()
  songIndex.value = i
}

watch(
  songIndex,
  () => {
    orderIndex.value = 0
    patternIndex.value = song.value.orders[0] ?? 0
    cursor.value = { row: 0, ch: 0, field: 0 }
    muted.value = Array(song.value.channels).fill(false)
  },
  { immediate: true },
)

function selectOrder(i: number) {
  orderIndex.value = i
  const p = song.value.orders[i]
  if (p !== undefined) patternIndex.value = p
}

// ---- order list editing
function setOrderPattern(i: number, value: number) {
  const si = songIndex.value
  const v = Math.max(0, Math.min(song.value.patterns.length - 1, value | 0))
  edit(mm => (mm.songs[si].orders[i] = v))
  if (i === orderIndex.value) patternIndex.value = v
}
function insertOrder() {
  const si = songIndex.value
  const at = Math.min(orderIndex.value + 1, song.value.orders.length)
  if (song.value.orders.length >= 255) return say('A song can have at most 255 orders.', 'error')
  edit(mm => mm.songs[si].orders.splice(at, 0, patternIndex.value))
  selectOrder(at)
}
function removeOrder() {
  if (song.value.orders.length <= 1) return say('A song needs at least one order.', 'error')
  const si = songIndex.value
  const at = orderIndex.value
  edit(mm => mm.songs[si].orders.splice(at, 1))
  selectOrder(Math.min(at, song.value.orders.length - 1))
}
function moveOrder(d: number) {
  const si = songIndex.value
  const a = orderIndex.value
  const b = a + d
  if (b < 0 || b >= song.value.orders.length) return
  edit(mm => {
    const o = mm.songs[si].orders
    ;[o[a], o[b]] = [o[b], o[a]]
  })
  orderIndex.value = b
}

// ---- pattern management
function addPattern(copyFrom: number | null) {
  const si = songIndex.value
  const s = song.value
  const next = { ...s, patterns: [...s.patterns, emptyPattern(s.channels)] }
  const errs = validateSong(next)
  if (errs.length) return say(errs.join(' '), 'error')
  edit(mm => {
    const ss = mm.songs[si]
    const p = emptyPattern(ss.channels)
    if (copyFrom !== null) p.data.set(ss.patterns[copyFrom].data)
    ss.patterns.push(p)
  })
  const idx = song.value.patterns.length - 1
  patternIndex.value = idx
  say(`Created pattern ${idx}. Use "Insert order" or change an order's pattern number to place it in the song.`)
}
function deletePattern() {
  const si = songIndex.value
  const pi = patternIndex.value
  if (song.value.patterns.length <= 1) return say('A song needs at least one pattern.', 'error')
  if (patternUse.value.get(pi)) return say(`Pattern ${pi} is still used in the order list.`, 'error')
  edit(mm => {
    const ss = mm.songs[si]
    ss.patterns.splice(pi, 1)
    ss.orders = ss.orders.map(o => (o > pi ? o - 1 : o))
  })
  patternIndex.value = Math.min(pi, song.value.patterns.length - 1)
}
function clearPattern() {
  const si = songIndex.value
  const pi = patternIndex.value
  if (!confirm(`Clear every note and effect in pattern ${pi}?`)) return
  edit(mm => mm.songs[si].patterns[pi].data.fill(0))
}
function transpose(semis: number) {
  const si = songIndex.value
  const pi = patternIndex.value
  const sel = selection.value
  if (sel) {
    // A block selection takes priority: transpose only the notes inside it.
    const r = toRect(sel)
    edit(mm => transposeRect(mm.songs[si].patterns[pi], mm.songs[si].channels, r, semis, MAX_NOTE))
    return
  }
  const ch = transposeAll.value ? -1 : cursor.value.ch
  edit(mm => {
    const ss = mm.songs[si]
    const p = ss.patterns[pi]
    for (let r = 0; r < 64; r++) {
      for (let c = 0; c < ss.channels; c++) {
        if (ch >= 0 && c !== ch) continue
        const cell = getCell(p, ss.channels, r, c)
        if (cell.note) setCell(p, ss.channels, r, c, { note: Math.max(1, Math.min(MAX_NOTE, cell.note + semis)) })
      }
    }
  })
}
const transposeAll = ref(false)

// ---- cell inspector
const cell = computed<Cell | null>(() => {
  void rev.value
  const p = song.value.patterns[patternIndex.value]
  if (!p) return null
  return getCell(p, song.value.channels, cursor.value.row, cursor.value.ch)
})
function updateCell(change: Partial<Cell>) {
  const si = songIndex.value
  const pi = patternIndex.value
  const { row, ch } = cursor.value
  edit(mm => setCell(mm.songs[si].patterns[pi], mm.songs[si].channels, row, ch, change))
}
function onHex(field: 'param' | 'effect' | 'sample' | 'extra', e: Event) {
  const v = parseInt((e.target as HTMLInputElement).value, 16)
  if (Number.isNaN(v)) return
  const max = field === 'effect' || field === 'extra' ? 15 : 255
  updateCell({ [field]: Math.max(0, Math.min(max, v)) })
}
const noteOptions = Array.from({ length: MAX_NOTE + 1 }, (_, n) => ({ value: n, label: n ? noteName(n) : '(none)' }))

// ---- playback
let raf = 0
let marks: RowMark[] = []

function play(mode: 'song' | 'pattern', fromStart = false) {
  stop()
  if (errors.value.length) return say(errors.value.join(' '), 'error')
  const r = renderSong(m.value, song.value, {
    startOrder: fromStart ? 0 : orderIndex.value,
    pattern: mode === 'pattern' ? patternIndex.value : undefined,
    muted: muted.value,
  })
  marks = r.rows
  playing.value = mode
  playRender(r, () => {
    if (playing.value === mode) stopPlayback()
  })
  cancelAnimationFrame(raf)
  const tickFn = () => {
    if (!playing.value) return
    const t = playbackTime()
    let lo = 0
    let hi = marks.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (marks[mid].time <= t) lo = mid
      else hi = mid - 1
    }
    const mk = marks[lo]
    if (mk && (playPos.value?.row !== mk.row || playPos.value?.order !== mk.order)) {
      playPos.value = mk
      if (follow.value && playing.value === 'song' && mk.order !== orderIndex.value) selectOrder(mk.order)
    }
    raf = requestAnimationFrame(tickFn)
  }
  raf = requestAnimationFrame(tickFn)
}

function stopPlayback() {
  stop()
  playing.value = null
  playPos.value = null
  cancelAnimationFrame(raf)
}

function exportWav() {
  if (errors.value.length) return say(errors.value.join(' '), 'error')
  const r = renderSong(m.value, song.value, { sampleRate: 44100, muted: muted.value })
  const base = (file.value?.name ?? 'song').replace(/\.[^.]+$/, '')
  download(encodeWav16Stereo(r.left, r.right, r.sampleRate), `${base}-song${songIndex.value}.wav`)
}

const playRow = computed(() => {
  const p = playPos.value
  if (!p || !playing.value) return null
  if (playing.value === 'pattern') return p.row
  return song.value.orders[p.order] === patternIndex.value && p.order === orderIndex.value ? p.row : null
})

function preview(note: number, sample: number) {
  if (playing.value) return
  const s = m.value.samples[sample - 1]
  if (s) playSample(s, noteRate(note, finetuneValue(s)))
}

function toggleMute(ch: number) {
  const a = [...muted.value]
  a[ch] = !a[ch]
  muted.value = a
}

onBeforeUnmount(stopPlayback)
</script>

<template>
  <div class="song-view" :data-rev="rev">
    <aside class="panel left">
      <h3>Songs</h3>
      <ul class="list">
        <li v-for="s in songList" :key="s.i" :class="{ active: s.i === songIndex }" @click="selectSong(s.i)">
          <b>{{ s.label }}</b>
          <small>{{ s.info }}</small>
        </li>
      </ul>

      <h3>Order list</h3>
      <p class="hint">The sequence of patterns the song plays. Click an entry to edit its pattern.</p>
      <ol class="orders">
        <li
          v-for="(p, i) in song.orders"
          :key="i"
          :class="{ active: i === orderIndex, playing: playing === 'song' && playPos?.order === i }"
          @click="selectOrder(i)"
        >
          <span class="ordnum">{{ hex(i) }}</span>
          <span>pattern</span>
          <input
            type="number"
            min="0"
            :max="song.patterns.length - 1"
            :value="p"
            @click.stop="selectOrder(i)"
            @change="setOrderPattern(i, +($event.target as HTMLInputElement).value)"
          />
        </li>
      </ol>
      <div class="btnrow">
        <button title="Insert the current pattern after the selected order" @click="insertOrder">Insert</button>
        <button @click="removeOrder">Remove</button>
        <button title="Move up" @click="moveOrder(-1)">▲</button>
        <button title="Move down" @click="moveOrder(1)">▼</button>
      </div>
      <p class="hint">
        Song data: {{ (songByteSize(song) / 1024).toFixed(1) }} KB of the 64 KB this format allows.
      </p>
    </aside>

    <section class="center">
      <div class="toolbar">
        <button class="primary" @click="play('song')">▶ Play from order {{ hex(orderIndex) }}</button>
        <button @click="play('song', true)">▶ Play from start</button>
        <button @click="play('pattern')">▶ Play pattern</button>
        <button :disabled="!playing" @click="stopPlayback">■ Stop</button>
        <label class="check"><input v-model="follow" type="checkbox" /> Follow</label>
        <button title="Render this song to a WAV file" @click="exportWav">Export WAV</button>
      </div>
      <div class="toolbar">
        <label>
          Pattern
          <select v-model.number="patternIndex">
            <option v-for="(_, i) in song.patterns" :key="i" :value="i">
              {{ i }}{{ patternUse.get(i) ? '' : ' (unused)' }}
            </option>
          </select>
        </label>
        <button @click="addPattern(null)">New</button>
        <button @click="addPattern(patternIndex)">Duplicate</button>
        <button @click="clearPattern">Clear</button>
        <button :disabled="song.patterns.length <= 1" @click="deletePattern">Delete</button>
        <span class="sep" />
        <span :title="selection ? 'Applies to the selected block' : 'Applies to the cursor\'s channel (or all channels)'">
          Transpose{{ selection ? ' selection' : '' }}
        </span>
        <button @click="transpose(-12)">-12</button>
        <button @click="transpose(-1)">-1</button>
        <button @click="transpose(1)">+1</button>
        <button @click="transpose(12)">+12</button>
        <label v-if="!selection" class="check"><input v-model="transposeAll" type="checkbox" /> all channels</label>
      </div>
      <div v-if="errors.length" class="status error">{{ errors.join(' ') }}</div>
      <PatternGrid
        v-model:cursor="cursor"
        v-model:selection="selection"
        :song-index="songIndex"
        :pattern-index="patternIndex"
        :octave="octave"
        :current-sample="currentSample"
        :step="step"
        :play-row="playRow"
        :muted="muted"
        @toggle-mute="toggleMute"
        @octave="d => (octave = Math.max(1, Math.min(6, octave + d)))"
        @preview="preview"
      />
    </section>

    <aside class="panel right">
      <h3>Entry settings</h3>
      <label class="field">
        Octave
        <input v-model.number="octave" type="number" min="1" max="6" />
      </label>
      <label class="field">
        Sample for new notes
        <select v-model.number="currentSample">
          <option :value="0">(keep cell's sample)</option>
          <option v-for="o in sampleOptions" :key="o.value" :value="o.value">
            {{ o.label }}
          </option>
        </select>
      </label>
      <label class="field">
        Step (rows to advance)
        <input v-model.number="step" type="number" min="0" max="16" />
      </label>

      <h3>Cell — row {{ hex(cursor.row) }}, channel {{ cursor.ch + 1 }}</h3>
      <template v-if="cell">
        <label class="field">
          Note
          <select :value="cell.note" @change="updateCell({ note: +($event.target as HTMLSelectElement).value })">
            <option v-for="o in noteOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="field">
          Sample
          <select :value="cell.sample" @change="updateCell({ sample: +($event.target as HTMLSelectElement).value })">
            <option :value="0">(none)</option>
            <option v-for="o in sampleOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
            <option v-if="cell.sample > m.samples.length" :value="cell.sample">{{ hex(cell.sample) }} (missing!)</option>
          </select>
        </label>
        <label class="field">
          Effect
          <select :value="cell.effect" @change="updateCell({ effect: +($event.target as HTMLSelectElement).value })">
            <option v-for="(desc, k) in EFFECTS" :key="k" :value="+k">{{ hex(+k, 1) }} — {{ desc.split(' (')[0] }}</option>
          </select>
        </label>
        <p class="hint">{{ EFFECTS[cell.effect] }}</p>
        <label class="field">
          Parameter (hex)
          <input class="hex" :value="hex(cell.param)" maxlength="2" @change="onHex('param', $event)" />
        </label>
        <label class="field" title="The low 4 bits of the effect byte. Their purpose is unknown; they are kept unchanged.">
          Unknown nibble (hex)
          <input class="hex" :value="hex(cell.extra, 1)" maxlength="1" @change="onHex('extra', $event)" />
        </label>
        <button @click="updateCell({ note: 0, sample: 0, effect: 0, param: 0 })">Clear cell</button>
      </template>

      <h3>Keyboard</h3>
      <dl class="keys">
        <dt>Z S X D C… / Q 2 W 3 E…</dt>
        <dd>enter a note (piano layout, in the note column)</dd>
        <dt>0–9, A–F</dt>
        <dd>type hex in sample / effect columns</dd>
        <dt>Del / Backspace</dt>
        <dd>clear the field, or the whole selection</dd>
        <dt>+ / −</dt>
        <dd>octave up / down</dd>
        <dt>Arrows, PgUp/PgDn, Tab</dt>
        <dd>move</dd>
        <dt>Drag, Shift+click</dt>
        <dd>select a block (any notes, samples and effects, across rows and channels)</dd>
        <dt>Shift+arrows, PgUp/PgDn</dt>
        <dd>extend the selection</dd>
        <dt>Ctrl+A</dt>
        <dd>select the channel; press again for the whole pattern</dd>
        <dt>Esc</dt>
        <dd>clear the selection</dd>
        <dt>Ctrl+C / X / V</dt>
        <dd>copy / cut / paste the selection (or just the column under the cursor). Paste goes at the cursor's row and channel; notes stay in note columns, effects in effect columns</dd>
        <dt>Ctrl+Z / Ctrl+Y</dt>
        <dd>undo / redo</dd>
      </dl>
    </aside>
  </div>
</template>
