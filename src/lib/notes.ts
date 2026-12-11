/** Display helpers for notes, effects and hex values. */

const NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-']

/**
 * Note 1 is shown as C-1, matching how the notes appear in OpenMPT after
 * conversion with the XM ripper. Note 25 (C-3) plays a sample at 8363 Hz.
 */
export function noteName(n: number): string {
  if (n === 0) return '...'
  const i = n - 1
  return NAMES[i % 12] + (Math.floor(i / 12) + 1)
}

/** The driver's period tables have 72 entries (6 octaves). */
export const MAX_NOTE = 72

export function hex(v: number, digits = 2): string {
  return v.toString(16).toUpperCase().padStart(digits, '0')
}

export const EFFECTS: Record<number, string> = {
  0x0: 'Arpeggio (x = 2nd note, y = 3rd note semitones)',
  0x1: 'Portamento up',
  0x2: 'Portamento down',
  0x3: 'Tone portamento (slide to note)',
  0x4: 'Vibrato (x = speed, y = depth)',
  0x5: 'Tone portamento + volume slide',
  0x6: 'Vibrato + volume slide',
  0x7: 'Tremolo (x = speed, y = depth)',
  0x8: 'Set panning',
  0x9: 'Sample offset (x 256 bytes)',
  0xa: 'Volume slide (x = up, y = down)',
  0xb: 'Jump to order',
  0xc: 'Set volume (00-40)',
  0xd: 'Pattern break (to row, decimal)',
  0xe: 'Extended (E1 fine porta up, E2 fine down, E6 loop, E9 retrigger, EA/EB fine volume, EC cut, ED delay, EE pattern delay)',
  0xf: 'Set speed (01-1F) or tempo (20-FF)',
}

export function effectText(effect: number, param: number): string {
  if (effect === 0 && param === 0) return '...'
  return hex(effect, 1) + hex(param)
}

/** Tracker-style keyboard layout: two octaves on the lower and upper letter rows. */
export const PIANO_KEYS: Record<string, number> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11,
  ',': 12, l: 13, '.': 14, ';': 15, '/': 16,
  q: 12, '2': 13, w: 14, '3': 15, e: 16, r: 17, '5': 18, t: 19, '6': 20, y: 21, '7': 22, u: 23,
  i: 24, '9': 25, o: 26, '0': 27, p: 28,
}
