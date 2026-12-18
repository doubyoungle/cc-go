/**
 * M4：生成应用图标（零依赖，纯 Node + zlib）。
 * 产物：build/icon.png（256）、build/icon.ico（256，内嵌 PNG）、build/tray.png（32）
 * 图案：圆角橙色方块 + 白色终端提示符 `>_`（与 CC Desktop 的 `>_` logo 一致）。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BUILD = path.join(ROOT, 'build')

const ACCENT = [0xd9, 0x77, 0x57, 0xff]
const WHITE = [0xff, 0xff, 0xff, 0xff]
const CLEAR = [0, 0, 0, 0]

/** 点到线段的距离 */
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx
  const cy = ay + t * dy
  return Math.hypot(px - cx, py - cy)
}

/** 采样函数：返回某点颜色（坐标在 256 逻辑空间） */
function sample(x, y) {
  // 圆角方块：256×256，圆角 52
  const r = 52
  const inset = 6
  const x0 = inset
  const y0 = inset
  const x1 = 256 - inset
  const y1 = 256 - inset
  const cx = Math.max(x0 + r, Math.min(x, x1 - r))
  const cy = Math.max(y0 + r, Math.min(y, y1 - r))
  const insideSquare = x >= x0 && x <= x1 && y >= y0 && y <= y1
  const insideCorner = Math.hypot(x - cx, y - cy) <= r
  if (!(insideSquare && insideCorner)) return CLEAR

  // `>`：两段粗描边
  const w = 18
  if (distToSeg(x, y, 72, 78, 140, 128) <= w / 2) return WHITE
  if (distToSeg(x, y, 140, 128, 72, 178) <= w / 2) return WHITE
  // `_`：横条
  if (x >= 150 && x <= 198 && y >= 162 && y <= 180) return WHITE
  return ACCENT
}

function render(size) {
  const SS = 4 // 每像素 4×4 超采样
  const buf = Buffer.alloc(size * size * 4)
  const scale = 256 / size
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = (px + (sx + 0.5) / SS) * scale
          const fy = (py + (sy + 0.5) / SS) * scale
          const c = sample(fx, fy)
          // 预乘 alpha 后累加，避免透明边缘发黑
          r += c[0] * (c[3] / 255)
          g += c[1] * (c[3] / 255)
          b += c[2] * (c[3] / 255)
          a += c[3]
        }
      }
      const n = SS * SS
      const alpha = a / n
      const i = (py * size + px) * 4
      const unpremul = alpha === 0 ? 0 : 255 / alpha
      buf[i] = Math.round(Math.min(255, (r / n) * unpremul))
      buf[i + 1] = Math.round(Math.min(255, (g / n) * unpremul))
      buf[i + 2] = Math.round(Math.min(255, (b / n) * unpremul))
      buf[i + 3] = Math.round(alpha)
    }
  }
  return buf
}

/* ------------------------------ PNG 编码 ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(size, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  // 每行加 filter=0
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

/** ICO 容器（单个 256 尺寸，内嵌 PNG，Vista+ 支持） */
function encodeIco(png) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type = icon
  header.writeUInt16LE(1, 4) // count
  const entry = Buffer.alloc(16)
  entry[0] = 0 // width 0 = 256
  entry[1] = 0 // height 0 = 256
  entry[2] = 0
  entry[3] = 0
  entry.writeUInt16LE(1, 4) // planes
  entry.writeUInt16LE(32, 6) // bit count
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(6 + 16, 12)
  return Buffer.concat([header, entry, png])
}

/* ------------------------------ 输出 ------------------------------ */

fs.mkdirSync(BUILD, { recursive: true })

const png256 = encodePng(256, render(256))
fs.writeFileSync(path.join(BUILD, 'icon.png'), png256)
fs.writeFileSync(path.join(BUILD, 'icon.ico'), encodeIco(png256))

const png32 = encodePng(32, render(32))
fs.writeFileSync(path.join(BUILD, 'tray.png'), png32)

console.log(`icon.png ${png256.length} bytes, icon.ico ${png256.length + 22} bytes, tray.png ${png32.length} bytes`)
