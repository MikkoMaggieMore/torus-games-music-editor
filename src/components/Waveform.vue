<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hasLoop, type Sample } from '../lib/musc'

const props = defineProps<{ sample: Sample }>()
const canvas = ref<HTMLCanvasElement | null>(null)
let observer: ResizeObserver | null = null

function draw() {
  const c = canvas.value
  if (!c) return
  const dpr = window.devicePixelRatio || 1
  const w = c.clientWidth
  const h = c.clientHeight
  c.width = Math.max(1, Math.floor(w * dpr))
  c.height = Math.max(1, Math.floor(h * dpr))
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  g.fillStyle = '#1d2430'
  g.fillRect(0, 0, w, h)
  const s = props.sample
  const pcm = s.pcm
  g.strokeStyle = '#3a4556'
  g.beginPath()
  g.moveTo(0, h / 2)
  g.lineTo(w, h / 2)
  g.stroke()
  if (!pcm.length) {
    g.fillStyle = '#8a96a8'
    g.font = '14px system-ui, sans-serif'
    g.fillText('Empty slot', 12, h / 2 - 8)
    return
  }
  if (hasLoop(s)) {
    const x0 = (s.loopStart / pcm.length) * w
    const x1 = (Math.min(pcm.length, s.loopStart + s.loopLength) / pcm.length) * w
    g.fillStyle = 'rgba(90, 170, 255, 0.15)'
    g.fillRect(x0, 0, x1 - x0, h)
    g.strokeStyle = '#5aaaff'
    g.beginPath()
    g.moveTo(x0 + 0.5, 0)
    g.lineTo(x0 + 0.5, h)
    g.moveTo(x1 - 0.5, 0)
    g.lineTo(x1 - 0.5, h)
    g.stroke()
  }
  g.fillStyle = '#7ee0a1'
  for (let x = 0; x < w; x++) {
    const a = Math.floor((x / w) * pcm.length)
    const b = Math.max(a + 1, Math.floor(((x + 1) / w) * pcm.length))
    let lo = 127
    let hi = -128
    for (let i = a; i < b && i < pcm.length; i++) {
      if (pcm[i] < lo) lo = pcm[i]
      if (pcm[i] > hi) hi = pcm[i]
    }
    const y0 = h / 2 - (hi / 128) * (h / 2 - 2)
    const y1 = h / 2 - (lo / 128) * (h / 2 - 2)
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0))
  }
}

watch(() => props.sample, draw)
onMounted(() => {
  draw()
  observer = new ResizeObserver(draw)
  if (canvas.value) observer.observe(canvas.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <canvas ref="canvas" class="waveform" />
</template>
