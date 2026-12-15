// Educational preview. No RF tool or board is invoked.
export interface FirInput {
  fs: number
  cutoff: number
  taps: number
  window: 'Hamming' | 'Blackman'
  bits: 12 | 16
}
export const baseFir: FirInput = { fs: 245.76, cutoff: 50, taps: 63, window: 'Hamming', bits: 16 }

export function validFir(p: FirInput) {
  return [p.fs, p.cutoff, p.taps].every(Number.isFinite) && p.fs > 0 && p.cutoff > 0 && p.cutoff < p.fs / 2 &&
    Number.isInteger(p.taps) && p.taps >= 3 && p.taps <= 255 && p.taps % 2 === 1
}

export function design(p: FirInput) {
  if (!validFir(p)) return null
  const omega = 2 * Math.PI * (p.cutoff / p.fs)
  const middle = (p.taps - 1) / 2
  const values = Array.from({ length: p.taps }, (_, i) => {
    const a = Math.PI * i / middle
    const w = p.window === 'Hamming' ? 0.54 - 0.46 * Math.cos(a) : 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
    const n = i - middle
    return w * (n === 0 ? omega / Math.PI : Math.sin(n * omega) / (n * Math.PI))
  })
  const sum = values.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(sum) || sum === 0) return null
  const floats = values.map(v => v / sum)
  const scale = 2 ** (p.bits - 1)
  const fixed = floats.map(x => Math.max(-scale, Math.min(scale - 1, Math.round(x * scale))))
  const response = Array.from({ length: 501 }, (_, i) => {
    const db = (v: number) => Math.max(-120, 20 * Math.log10(Math.abs(v)))
    let a = 0, b = 0
    for (let j = 0; j < p.taps; j++) {
      const c = Math.cos(Math.PI * i / 500 * (j - middle))
      a += c * floats[j]
      b += c * fixed[j] / scale
    }
    return { mhz: +(p.fs * (i / 1000)).toFixed(4), float: +db(a).toFixed(3), fixed: +db(b).toFixed(3) }
  })
  return { fixed, floats, scale, response }
}
