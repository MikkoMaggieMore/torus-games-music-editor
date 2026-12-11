<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import Waveform from './Waveform.vue'
import { emptySample, finetuneValue, hasLoop, MAX_SAMPLE_BYTES, type Sample } from '../lib/musc'
import { hex, MAX_NOTE, noteName } from '../lib/notes'
import { BASE_RATE, noteRate } from '../lib/player'
import { playSample, stop } from '../lib/audio'
import { download, encodeWav8, importAudio } from '../lib/wav'
import { edit, file, musc, rev, say } from '../store'

const props = defineProps<{ kind: 'music' | 'sfx' }>()

const selected = ref(props.kind === 'music' ? 2 : 0)
const previewNote = ref(25)
const importRate = ref(BASE_RATE)
const normalize = ref(true)
const busy = ref(false)

const list = computed<Sample[]>(() => {
  void rev.value
  return props.kind === 'music' ? musc.value!.samples : musc.value!.sfx
})
const sample = computed(() => (rev.value, list.value[selected.value]))

/** Music samples are numbered from 1 in patterns; sound effects from 0. */
const label = (i: number) => (props.kind === 'music' ? hex(i + 1) : hex(i))

/** For each music sample number, the songs that use it. */
const usage = computed(() => {
  void rev.value
  const map = new Map<number, number[]>()
  if (props.kind !== 'music') return map
  musc.value!.songs.forEach((s, si) => {
    for (const p of s.patterns) {
      for (let i = 1; i < p.data.length; i += 4) {
        const n = p.data[i]
        if (!n) continue
        const arr = map.get(n) ?? []
        if (!arr.includes(si)) arr.push(si)
        map.set(n, arr)
      }
    }
  })
  return map
})

const usedBy = computed(() => usage.value.get(selected.value + 1) ?? [])

function update(change: Partial<Sample>) {
  const i = selected.value
  const kind = props.kind
  edit(m => {
    const arr = kind === 'music' ? m.samples : m.sfx
    arr[i] = { ...arr[i], ...change }
  })
}

function clampEven(v: number, max: number) {
  v = Math.max(0, Math.min(max, Math.round(v)))
  return v - (v % 2)
}

const loopOn = computed(() => hasLoop(sample.value))
function setLoop(on: boolean) {
  const s = sample.value
  if (on) update({ loopStart: 0, loopLength: clampEven(s.pcm.length, s.pcm.length) })
  else update({ loopStart: 0, loopLength: 0 })
}
function setLoopStart(v: number) {
  const s = sample.value
  const end = s.loopStart + s.loopLength
  const start = clampEven(v, Math.max(0, end - 4))
  update({ loopStart: start, loopLength: end - start })
}
function setLoopEnd(v: number) {
  const s = sample.value
  const end = clampEven(v, s.pcm.length)
  update({ loopLength: Math.max(4, end - s.loopStart) })
}

const finetune = computed(() => finetuneValue(sample.value))
function setFinetune(v: number) {
  v = Math.max(-8, Math.min(7, Math.round(v)))
  update({ finetune: (sample.value.finetune & 0xf0) | (v & 15) })
}

function play() {
  playSample(sample.value, noteRate(previewNote.value, finetune.value))
}

async function onImport(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f) return
  busy.value = true
  try {
    const res = await importAudio(f, {
      targetRate: Math.max(1000, Math.min(65535, importRate.value || BASE_RATE)),
      normalize: normalize.value,
      maxBytes: MAX_SAMPLE_BYTES,
    })
    update({ pcm: res.pcm, loopStart: 0, loopLength: 0, finetune: sample.value.finetune & 0xf0, volume: sample.value.volume || 64 })
    say(
      `Imported ${f.name} into slot ${label(selected.value)}: ${res.pcm.length} bytes at ${importRate.value} Hz` +
        (res.truncated ? ` (cut to the ${MAX_SAMPLE_BYTES}-byte limit — use a lower rate to fit more)` : '') +
        '.',
    )
  } catch (err) {
    say(`Could not import ${f.name}: ${(err as Error).message}`, 'error')
  } finally {
    busy.value = false
  }
}

function exportWav() {
  const s = sample.value
  const base = (file.value?.name ?? 'bank').replace(/\.[^.]+$/, '')
  download(encodeWav8(s.pcm, noteRate(25, finetune.value)), `${base}-${props.kind}-${label(selected.value)}.wav`)
}

function clearSlot() {
  if (!confirm(`Remove the audio in slot ${label(selected.value)}?`)) return
  update({ ...emptySample(sample.value.flags), volume: 0 })
}

function halveRate() {
  // Downsample by 2: halves the size; notes then need to be one octave lower,
  // so we tell the user rather than silently changing songs.
  const s = sample.value
  const out = new Int8Array(Math.floor(s.pcm.length / 4) * 2)
  for (let i = 0; i < out.length; i++) out[i] = Math.round((s.pcm[i * 2] + (s.pcm[i * 2 + 1] ?? s.pcm[i * 2])) / 2)
  update({
    pcm: out,
    loopStart: clampEven(s.loopStart / 2, out.length),
    loopLength: hasLoop(s) ? clampEven(s.loopLength / 2, out.length) : 0,
  })
  say('Sample rate halved. It now plays an octave lower: raise its notes by 12 semitones (Transpose +12) to compensate.')
}

const noteOptions = Array.from({ length: MAX_NOTE }, (_, k) => ({ value: k + 1, label: noteName(k + 1) }))
const totalBytes = computed(() => (rev.value, list.value).reduce((a, s) => a + s.pcm.length, 0))

onBeforeUnmount(stop)
</script>

<template>
  <div class="sample-view" :data-rev="rev">
    <aside class="panel left">
      <h3>{{ kind === 'music' ? 'Music samples' : 'Sound effects' }}</h3>
      <p class="hint">
        {{ list.length }} slots, {{ (totalBytes / 1024).toFixed(0) }} KB of audio.
        <template v-if="kind === 'music'">Numbers match the sample column in patterns.</template>
      </p>
      <ul class="list samples">
        <li
          v-for="(s, i) in list"
          :key="i"
          :class="{ active: i === selected, empty: !s.pcm.length }"
          @click="selected = i"
        >
          <span class="num">{{ label(i) }}</span>
          <span class="size">{{ s.pcm.length ? `${(s.pcm.length / 1024).toFixed(1)} KB` : 'empty' }}</span>
          <span v-if="hasLoop(s)" class="tag">loop</span>
          <span v-if="kind === 'music' && usage.get(i + 1)" class="tag used" :title="`Used by song(s) ${usage.get(i + 1)!.join(', ')}`">
            used
          </span>
        </li>
      </ul>
    </aside>

    <section v-if="sample" class="center sample-detail">
      <h2>
        {{ kind === 'music' ? 'Sample' : 'Sound effect' }} {{ label(selected) }}
        <small class="muted">
          {{ sample.pcm.length }} bytes
          <template v-if="kind === 'music'">
            · {{ usedBy.length ? `used by song ${usedBy.join(', ')}` : 'not used by any song' }}
          </template>
        </small>
      </h2>
      <Waveform :sample="sample" />

      <div class="toolbar">
        <button class="primary" :disabled="!sample.pcm.length" @click="play">▶ Play</button>
        <button @click="stop()">■ Stop</button>
        <label>
          at note
          <select v-model.number="previewNote">
            <option v-for="o in noteOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <span class="muted">({{ Math.round(noteRate(previewNote, finetune)) }} Hz)</span>
      </div>

      <div class="props">
        <label class="field">
          Volume (0–64)
          <span class="inline">
            <input type="range" min="0" max="64" :value="sample.volume" @change="update({ volume: +($event.target as HTMLInputElement).value })" />
            <input type="number" min="0" max="64" :value="sample.volume" @change="update({ volume: Math.max(0, Math.min(64, +($event.target as HTMLInputElement).value)) })" />
          </span>
        </label>
        <label class="field">
          Finetune (−8 to +7, eighths of a semitone)
          <input type="number" min="-8" max="7" :value="finetune" @change="setFinetune(+($event.target as HTMLInputElement).value)" />
        </label>
        <label class="field check">
          <input type="checkbox" :checked="loopOn" :disabled="!sample.pcm.length" @change="setLoop(($event.target as HTMLInputElement).checked)" />
          Loop
        </label>
        <template v-if="loopOn">
          <label class="field">
            Loop start (byte)
            <input type="number" min="0" step="2" :max="sample.pcm.length" :value="sample.loopStart" @change="setLoopStart(+($event.target as HTMLInputElement).value)" />
          </label>
          <label class="field">
            Loop end (byte)
            <input
              type="number"
              min="0"
              step="2"
              :max="sample.pcm.length"
              :value="sample.loopStart + sample.loopLength"
              @change="setLoopEnd(+($event.target as HTMLInputElement).value)"
            />
          </label>
        </template>
        <p class="hint">Loop points are stored in 2-byte steps. Flags byte: {{ hex(sample.flags) }} (kept as-is).</p>
      </div>

      <h3>Replace audio</h3>
      <div class="toolbar">
        <label class="btn" :class="{ disabled: busy }">
          {{ busy ? 'Importing…' : 'Import audio file…' }}
          <input type="file" accept="audio/*,.wav,.mp3,.ogg,.flac" hidden :disabled="busy" @change="onImport" />
        </label>
        <label>
          Rate
          <input v-model.number="importRate" type="number" min="1000" max="65535" step="1" class="rate" /> Hz
        </label>
        <label class="check"><input v-model="normalize" type="checkbox" /> Normalize volume</label>
      </div>
      <p class="hint">
        The file is converted to mono 8-bit. At the default {{ BASE_RATE }} Hz, note C-3 plays it at its original pitch.
        Lower rates use less ROM space but sound duller. Maximum length: {{ MAX_SAMPLE_BYTES }} bytes
        ({{ (MAX_SAMPLE_BYTES / importRate).toFixed(1) }} s at this rate).
      </p>

      <h3>Other</h3>
      <div class="toolbar">
        <button :disabled="!sample.pcm.length" @click="exportWav">Export WAV</button>
        <button :disabled="sample.pcm.length < 8" title="Halve the size of the sample" @click="halveRate">Halve sample rate</button>
        <button :disabled="!sample.pcm.length" @click="clearSlot">Empty this slot</button>
      </div>
    </section>
  </div>
</template>
