const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const palette = ['#4169c8', '#2d8764', '#c64258', '#ad4880', '#b95617', '#7554b0', '#303844']

export function letters(name: string): string {
  return Array.from(segmenter.segment(name.trim()), (part) => part.segment).slice(0, 2).join('')
}

export function colorFor(host: string): string {
  const hash = Array.from(host.toLowerCase()).reduce(
    (value, character) => (31 * value + character.charCodeAt(0)) >>> 0,
    0,
  )
  return palette[hash % palette.length]
}
