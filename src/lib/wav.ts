/** WAV export and audio-file import for samples. */

export function encodeWav8(pcm: Int8Array, sampleRate: number): Blob {
  const header = new ArrayBuffer(44)
  const v = new DataView(header)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, Math.round(sampleRate), true)
  v.setUint32(28, Math.round(sampleRate), true)
  v.setUint16(32, 1, true)
  v.setUint16(34, 8, true)
  str(36, 'data')
  v.setUint32(40, pcm.length, true)
  // WAV 8-bit is unsigned.
  const data = new Uint8Array(pcm.length)
  for (let i = 0; i < pcm.length; i++) data[i] = (pcm[i] + 128) & 255
  return new Blob([header, data], { type: 'audio/wav' })
}

export function encodeWav16Stereo(left: Float32Array, right: Float32Array, sampleRate: number): Blob {
  const n = left.length
  const buf = new ArrayBuffer(44 + n * 4)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 4, true)
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true)
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i])) * 32767, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

export interface ImportOptions {
  /** Target playback rate of the stored sample (rate at which note C-3 plays). */
  targetRate: number
  /** Scale the result so its loudest point reaches full scale. */
  normalize: boolean
  maxBytes: number
}

/**
 * Decodes any audio file the browser understands (WAV, MP3, OGG, ...),
 * mixes it to mono, resamples it and converts it to signed 8-bit.
 */
export async function importAudio(file: File, opts: ImportOptions): Promise<{ pcm: Int8Array; truncated: boolean; sourceRate: number }> {
  const data = await file.arrayBuffer()
  const probe = new OfflineAudioContext(1, 1, 44100)
  const decoded = await probe.decodeAudioData(data)
  const length = Math.max(1, Math.ceil((decoded.duration * opts.targetRate)))
  const ctx = new OfflineAudioContext(1, length, opts.targetRate)
  const src = ctx.createBufferSource()
  src.buffer = decoded
  src.connect(ctx.destination) // multi-channel input is down-mixed to mono
  src.start()
  const rendered = await ctx.startRendering()
  const f = rendered.getChannelData(0)
  let peak = 0
  for (let i = 0; i < f.length; i++) peak = Math.max(peak, Math.abs(f[i]))
  const gain = opts.normalize && peak > 0 ? 1 / peak : 1
  let n = f.length
  let truncated = false
  if (n > opts.maxBytes) {
    n = opts.maxBytes
    truncated = true
  }
  n -= n % 2
  const pcm = new Int8Array(n)
  for (let i = 0; i < n; i++) pcm[i] = Math.max(-128, Math.min(127, Math.round(f[i] * gain * 127)))
  return { pcm, truncated, sourceRate: decoded.sampleRate }
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
