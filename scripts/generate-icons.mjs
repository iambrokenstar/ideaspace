/**
 * Generate PNG icons from the SVG source.
 * Run: node scripts/generate-icons.mjs
 * Requires: npm install -D sharp
 */
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync } from 'fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const src = join(__dirname, '../public/icons/icon.svg')
const svg = readFileSync(src)

const sizes = [16, 32, 48, 72, 96, 120, 128, 144, 152, 167, 180, 192, 256, 384, 512]

for (const size of sizes) {
  await sharp(svg)
    .resize(size, size)
    .png()
    .toFile(join(__dirname, `../public/icons/icon-${size}.png`))
  console.log(`Generated icon-${size}.png`)
}

console.log('Done!')
