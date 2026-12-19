import type { Die } from './tableDice'
export function engraving(die: Die) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 640
  const ctx = canvas.getContext('2d')!
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold ' + (die.tens ? 80 : 94) + 'px Georgia,serif'
  for (let i = 0; i < die.sides; i++) {
    const label = die.tens ? i + '0' : String(die.unit ? i : i + 1)
    const x = (i % 5) * 128 + 64,
      y = Math.floor(i / 5) * 128 + 64
    ctx.fillText(label, x, y + 6)
    if (die.sides >= 9 && ['6', '9'].includes(label)) ctx.fillRect(x - 15, y + 41, 30, 5)
  }
  return canvas
}
// Face-local wear stays fixed to the metal while the highlights move.
export function wearMap() {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 512
  const c = tile.getContext('2d')!
  let seed = 31415
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  c.fillStyle = '#808080'
  c.fillRect(0, 0, 512, 512)
  for (const scale of [80, 28, 9, 3, 1]) {
    const noise = document.createElement('canvas')
    noise.width = noise.height = Math.ceil(512 / scale)
    const brush = noise.getContext('2d')!
    const pixels = brush.createImageData(noise.width, noise.height)
    for (let j = 0; j < pixels.data.length; j += 4) {
      pixels.data[j] = random() * 255
      pixels.data[j + 1] = 128
      pixels.data[j + 2] = random() * 255
      pixels.data[j + 3] = 255
    }
    brush.putImageData(pixels, 0, 0)
    c.globalAlpha = scale > 10 ? 0.52 : 0.28
    c.drawImage(noise, 0, 0, 512, 512)
  }
  for (let i = 0; i < 630; i++) {
    const x = random() * 512,
      y = random() * 512,
      a = random() * Math.PI,
      length = 3 + random() ** 4 * 109
    c.globalAlpha = 0.18 + random() * 0.65
    c.lineWidth = 0.6 + random() * 1.25
    c.strokeStyle = random() > 0.42 ? '#80ff80' : '#800080'
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length)
    c.stroke()
  }
  return tile
}
