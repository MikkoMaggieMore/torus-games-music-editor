<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import SongView from './components/SongView.vue'
import SampleView from './components/SampleView.vue'
import { bankUsage, canRedo, canUndo, dirty, file, load, loadId, musc, redo, rev, save, say, status, undo } from './store'
import { download } from './lib/wav'
import { buildMusc } from './lib/musc'
import { stop } from './lib/audio'

type Tab = 'songs' | 'samples' | 'sfx'
const tab = ref<Tab>('songs')
const dragging = ref(false)
const usage = ref<{ size: number; capacity: number } | null>(null)

async function openFile(f: File) {
  stop()
  try {
    load(f.name, new Uint8Array(await f.arrayBuffer()))
    tab.value = 'songs'
  } catch (e) {
    say(`Could not open ${f.name}: ${(e as Error).message}`, 'error')
  }
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.[0]) void openFile(input.files[0])
  input.value = ''
}

function onDrop(e: DragEvent) {
  dragging.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) void openFile(f)
}

function outName(suffix: string, ext: string) {
  const base = (file.value?.name ?? 'output').replace(/\.[^.]+$/, '')
  return `${base}${suffix}.${ext}`
}

function onSave() {
  try {
    const bytes = save()
    const raw = file.value?.container.kind === 'raw'
    download(new Blob([bytes as Uint8Array<ArrayBuffer>]), outName('-edited', raw ? 'bin' : 'gba'))
  } catch (e) {
    say(`Save failed: ${(e as Error).message}`, 'error')
  }
}

function onExportBank() {
  try {
    const m = musc.value
    if (!m) return
    download(new Blob([buildMusc(m) as Uint8Array<ArrayBuffer>]), outName('-MUSC', 'bin'))
  } catch (e) {
    say(`Export failed: ${(e as Error).message}`, 'error')
  }
}

// Bank size indicator, recomputed shortly after edits.
let usageTimer = 0
watch(
  rev,
  () => {
    clearTimeout(usageTimer)
    usageTimer = window.setTimeout(() => {
      try {
        usage.value = bankUsage()
      } catch {
        usage.value = null
      }
    }, 400)
  },
  { immediate: true },
)

const usageText = computed(() => {
  const u = usage.value
  if (!u) return ''
  const kb = (n: number) => (n / 1024).toFixed(0) + ' KB'
  if (u.size <= u.capacity) return `Bank: ${kb(u.size)} of ${kb(u.capacity)}`
  return file.value?.container.kind === 'loose'
    ? `Bank: ${kb(u.size)} — too big by ${kb(u.size - u.capacity)}!`
    : `Bank: ${kb(u.size)} — will be moved to the end of the ROM`
})
const usageOver = computed(() => !!usage.value && usage.value.size > usage.value.capacity)

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) redo()
    else undo()
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault()
    redo()
  }
}
function beforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('beforeunload', beforeUnload)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <div class="app" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
    <header class="topbar">
      <h1>Torus Games Music Editor</h1>
      <label class="btn primary">
        Open ROM…
        <input type="file" accept=".gba,.bin,.agb" hidden @change="onPick" />
      </label>
      <template v-if="musc">
        <span class="filename" :title="file?.name">
          {{ file?.name }}<span v-if="file?.title" class="muted"> ({{ file.title }})</span>
          <span v-if="dirty" class="dirty" title="Unsaved changes">●</span>
        </span>
        <span class="spacer" />
        <button :disabled="!canUndo()" title="Undo (Ctrl+Z)" @click="undo">Undo</button>
        <button :disabled="!canRedo()" title="Redo (Ctrl+Y)" @click="redo">Redo</button>
        <span class="usage" :class="{ warn: usageOver }">{{ usageText }}</span>
        <button title="Download the sound bank on its own" @click="onExportBank">Export bank</button>
        <button class="primary" @click="onSave">Save ROM</button>
      </template>
    </header>

    <div v-if="status" class="status" :class="status.kind">
      {{ status.text }}
      <button class="link" @click="status = null">dismiss</button>
    </div>

    <main v-if="musc" :key="loadId">
      <nav class="tabs">
        <button :class="{ active: tab === 'songs' }" @click="tab = 'songs'">Songs ({{ musc.songs.length }})</button>
        <button :class="{ active: tab === 'samples' }" @click="tab = 'samples'">
          Music samples ({{ musc.samples.length }})
        </button>
        <button :class="{ active: tab === 'sfx' }" @click="tab = 'sfx'">Sound effects ({{ musc.sfx.length }})</button>
      </nav>
      <SongView v-if="tab === 'songs'" />
      <SampleView v-else-if="tab === 'samples'" key="music" kind="music" />
      <SampleView v-else key="sfx" kind="sfx" />
    </main>

    <section v-else class="welcome" :class="{ dragging }">
      <h2>Open a Torus Games GBA ROM to begin</h2>
      <p>Drop a <code>.gba</code> file here, or use <b>Open ROM…</b>. A sound bank extracted on its own (a file that starts with <code>MUSC</code>) also works.</p>
      <p>Everything runs in your browser: the ROM is never uploaded anywhere.</p>
      <ul>
        <li><b>Songs</b>: edit the order list and the patterns (notes, samples, effects), and listen to the result.</li>
        <li><b>Music samples</b>: listen, replace with your own audio (WAV, MP3, OGG…), export as WAV, and change volume, finetune and loop points.</li>
        <li><b>Sound effects</b>: the same, for the game's sound effects.</li>
      </ul>
      <p class="muted">Tested with Curious George. Other games using the same Torus sound driver (Pitfall: The Lost Expedition, Shrek Smash n' Crash, Fantastic 4, Backyard Football…) should work but are untested. Always keep a backup of your original ROM.</p>
    </section>
  </div>
</template>
