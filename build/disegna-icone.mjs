// Disegna le immagini dell'icona di Arnia nell'area di notifica e nella barra dei menu (docs/tappa-3.md, 6.1).
// Senza dipendenze: le forme si calcolano punto per punto e i PNG si scrivono con node:zlib.
// Si lancia dalla radice con `node build/disegna-icone.mjs`; i file finiscono in build/tray/ e si includono nel
// pacchetto (electron-builder.yml, extraResources).
//
// La forma: una cella d'alveare (un esagono vuoto) con una cella piena al centro. Un solo colore, pieno:
// - Mac: nero con trasparenza, nome con "Template": macOS la colora da sé per la barra chiara, scura e per
//   "Aumenta contrasto".
// - Windows: due .ico, bianca e nera, scelte da src/main/tray.ts secondo la barra e il contrasto elevato.
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const out = join(dirname(fileURLToPath(import.meta.url)), 'tray')
mkdirSync(out, { recursive: true })

/** I vertici di un esagono con la punta in alto, centrato in (0.5, 0.5). */
const hexagon = (r) => Array.from({ length: 6 }, (_, k) => {
  const a = ((-90 + 60 * k) * Math.PI) / 180
  return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]
})

/** Il punto è dentro il poligono convesso (vertici in senso orario sullo schermo)? */
const inside = (poly, x, y) =>
  poly.every(([x1, y1], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length]
    return (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) >= 0
  })

const OUTER = hexagon(0.48)
const HOLE = hexagon(0.48 - 0.15)
const CORE = hexagon(0.17)

/** Quanto del pixel è coperto dalla forma, da 0 a 1, con 8×8 campioni. */
function coverage(px, py, size) {
  const n = 8
  let hit = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = (px + (i + 0.5) / n) / size
      const y = (py + (j + 0.5) / n) / size
      if ((inside(OUTER, x, y) && !inside(HOLE, x, y)) || inside(CORE, x, y)) hit++
    }
  }
  return hit / (n * n)
}

/** Un PNG RGBA della forma in un colore (bianco o nero). */
function png(size, rgb) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x++) {
      const at = row + 1 + x * 4
      raw[at] = rgb[0]
      raw[at + 1] = rgb[1]
      raw[at + 2] = rgb[2]
      raw[at + 3] = Math.round(coverage(x, y, size) * 255)
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(type, 4, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
    return Buffer.concat([head, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit per canale
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Un .ico con dentro un PNG per misura (Windows Vista e successivi). */
function ico(sizes, rgb) {
  const images = sizes.map((s) => png(s, rgb))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + 16 * images.length
  const entries = images.map((data, i) => {
    const e = Buffer.alloc(16)
    e[0] = sizes[i] >= 256 ? 0 : sizes[i]
    e[1] = sizes[i] >= 256 ? 0 : sizes[i]
    e.writeUInt16LE(1, 4) // piani
    e.writeUInt16LE(32, 6) // bit per pixel
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    return e
  })
  return Buffer.concat([header, ...entries, ...images])
}

const BLACK = [0, 0, 0]
const WHITE = [255, 255, 255]
// Le misure dell'area di notifica di Windows: 16 al 100%, 20 al 125%, 24 al 150%, 32 al 200%, e oltre.
const WINDOWS = [16, 20, 24, 32, 40, 48, 64]

const files = {
  // Sul Mac l'icona della barra dei menu è alta 18 punti.
  'trayTemplate.png': png(18, BLACK),
  'trayTemplate@2x.png': png(36, BLACK),
  'tray-bianca.ico': ico(WINDOWS, WHITE),
  'tray-nera.ico': ico(WINDOWS, BLACK),
  'tray-bianca.png': png(32, WHITE),
}
for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(out, name), data)
  console.log(`${name}: ${data.length} byte`)
}
