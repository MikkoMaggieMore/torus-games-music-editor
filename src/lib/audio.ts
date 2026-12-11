/** Browser audio output for song renders and sample previews. */
import { hasLoop, type Sample } from './musc'
import type { Render } from './player'

let ctx: AudioContext | null = null
let current: AudioBufferSourceNode | null = null
let startedAt = 0

function context(): AudioContext {
  if (!ctx) ctx = new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

export function stop() {
  if (current) {
    current.onended = null
    try {
      current.stop()
    } catch {
      /* already stopped */
    }
    current = null
  }
}

export function playRender(r: Render, onEnd: () => void) {
  stop()
  const c = context()
  if (r.left.length === 0) {
    onEnd()
    return
  }
  const buf = c.createBuffer(2, r.left.length, r.sampleRate)
  buf.copyToChannel(r.left as Float32Array<ArrayBuffer>, 0)
  buf.copyToChannel(r.right as Float32Array<ArrayBuffer>, 1)
  const src = c.createBufferSource()
  src.buffer = buf
  src.connect(c.destination)
  src.onended = () => {
    if (current === src) current = null
    onEnd()
  }
  startedAt = c.currentTime + 0.03
  src.start(startedAt)
  current = src
}

/** Seconds since the current render started playing. */
export function playbackTime(): number {
  return ctx ? Math.max(0, ctx.currentTime - startedAt) : 0
}

/** Plays a sample at the given playback rate; looping samples stop after a few seconds. */
export function playSample(s: Sample, rate: number, volume = 1, onEnd?: () => void) {
  stop()
  if (s.pcm.length === 0) return
  const c = context()
  // AudioBuffers support 3 kHz..768 kHz; resample by changing playbackRate instead.
  const bufRate = Math.min(96000, Math.max(8000, rate))
  const buf = c.createBuffer(1, s.pcm.length, bufRate)
  const ch = buf.getChannelData(0)
  for (let i = 0; i < s.pcm.length; i++) ch[i] = s.pcm[i] / 128
  const src = c.createBufferSource()
  src.buffer = buf
  src.playbackRate.value = rate / bufRate
  const gain = c.createGain()
  gain.gain.value = 0.6 * volume * Math.min(1, s.volume / 64)
  src.connect(gain).connect(c.destination)
  if (hasLoop(s)) {
    src.loop = true
    src.loopStart = s.loopStart / bufRate
    src.loopEnd = Math.min(s.pcm.length, s.loopStart + s.loopLength) / bufRate
    src.start()
    src.stop(c.currentTime + 3)
  } else {
    src.start()
  }
  src.onended = () => {
    if (current === src) current = null
    onEnd?.()
  }
  current = src
}
