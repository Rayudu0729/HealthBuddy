/*
 * Bindu brand generator: writes the SVG masters (public/brand), favicons, PWA icons and the
 * Capacitor source images (resources/) from one geometry. Not part of the app build.
 *
 * The tools are not app dependencies. Install them in a scratch folder and point BRAND_TOOLS at it:
 *   mkdir %TEMP%\brand-tools && cd %TEMP%\brand-tools && npm init -y && npm i sharp fontkit svgo png-to-ico
 *   cd app && set BRAND_TOOLS=%TEMP%\brand-tools && node resources/brand.cjs
 * Then: npx --yes @capacitor/assets generate --android --ios (see docs/brand.md).
 */
const path = require('path')
const fs = require('fs')
const { createRequire } = require('module')

const TOOLS = process.env.BRAND_TOOLS
if (!TOOLS) throw new Error('Set BRAND_TOOLS to a folder with sharp, fontkit, svgo and png-to-ico installed')
const req = createRequire(path.join(TOOLS, 'package.json'))
const sharp = req('sharp')
const fontkit = req('fontkit')
const { optimize } = req('svgo')
const pngToIco = req('png-to-ico').default ?? req('png-to-ico')

const APP = path.resolve(__dirname, '..')
const BRAND = path.join(APP, 'public', 'brand')
const ICONS = path.join(APP, 'public', 'icons')
const RES = path.join(APP, 'resources')
const DOCS = path.resolve(APP, '..', 'docs', 'brand')
for (const d of [BRAND, ICONS, RES, DOCS]) fs.mkdirSync(d, { recursive: true })

/* ---------- palette (keep in sync with src/styles.css @theme) ---------- */
const C = {
  teal600: '#0b6e66',
  teal800: '#064640',
  teal900: '#05332f',
  teal950: '#03201d',
  teal400: '#3cc9b5',
  gold600: '#a87a24',
  gold300: '#e8c87e',
  ink: '#10211d',
  inkDark: '#e6f0ec',
  canvas: '#edf4f1',
  canvasDark: '#07110f',
  white: '#ffffff',
}

/* ---------- mark geometry: 48-unit grid ----------
 * Ring centre (22.5, 24), r 16.5, opened +-17 deg at 3 o'clock where the pulse leaves.
 * The ring sits 1.5 left of the grid centre so the pulse tail balances optically. */
const R = { cx: 22.5, cy: 24, r: 16.5 }
const GAP = (17 * Math.PI) / 180
const gx = +(R.cx + R.r * Math.cos(GAP)).toFixed(2)
const gyT = +(R.cy - R.r * Math.sin(GAP)).toFixed(2)
const gyB = +(R.cy + R.r * Math.sin(GAP)).toFixed(2)
const GEO = {
  regular: {
    ring: `M${gx} ${gyB}A${R.r} ${R.r} 0 1 1 ${gx} ${gyT}`,
    pulse: `M${R.cx} 24h4.6l2.5-6.4 3.5 12.6 2.3-6.2h9.4`,
    ringW: 3.4,
    pulseW: 2.3,
    dotR: 5.8,
  },
  // optical size for <= 32 px: heavier strokes, bigger dot, taller spike
  small: {
    ring: `M${gx} ${gyB}A${R.r} ${R.r} 0 1 1 ${gx} ${gyT}`,
    pulse: `M${R.cx} 24h5l2.6-7.2 3.8 14 2.4-6.8h8`,
    ringW: 4.6,
    pulseW: 3.6,
    dotR: 6.8,
  },
}

/** Mark body. tones: { ring, dot, pulse }; t = translate/scale wrapper string. */
function mark({ ring, dot, pulse }, geo = GEO.regular, transform = '') {
  const g = `<path d="${geo.ring}" fill="none" stroke="${ring}" stroke-width="${geo.ringW}" stroke-linecap="round"/>` +
    `<path d="${geo.pulse}" fill="none" stroke="${pulse}" stroke-width="${geo.pulseW}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="${R.cx}" cy="${R.cy}" r="${geo.dotR}" fill="${dot}"/>`
  return transform ? `<g transform="${transform}">${g}</g>` : g
}

const TONE = {
  light: { ring: C.teal600, dot: C.teal600, pulse: C.gold600, word: C.ink, tittle: C.gold600 },
  dark: { ring: C.teal400, dot: C.inkDark, pulse: C.gold300, word: C.inkDark, tittle: C.gold300 },
  reverse: { ring: C.white, dot: C.white, pulse: C.gold300, word: C.white, tittle: C.gold300 },
  mono: { ring: 'currentColor', dot: 'currentColor', pulse: 'currentColor', word: 'currentColor', tittle: 'currentColor' },
  monoDark: { ring: C.white, dot: C.white, pulse: C.white, word: C.white, tittle: C.white },
}

/* ---------- wordmark: Fraunces (the app's display face), outlined ---------- */
const font = fontkit
  .openSync(path.join(APP, 'node_modules/@fontsource-variable/fraunces/files/fraunces-latin-full-normal.woff2'))
  .getVariation({ wght: 560, opsz: 144, SOFT: 0, WONK: 0 })
const TRACK = 0.02 // em
function wordmarkPaths() {
  const run = font.layout('Bindu')
  const upm = font.unitsPerEm
  let x = 0
  let body = ''
  let tittle = ''
  run.glyphs.forEach((g, i) => {
    const p = g.path.scale(1, -1).translate(x, 0)
    if (g.name === 'i') {
      // split the i into stem and tittle (the highest contour): the tittle is the brand's bindu
      const subs = p.toSVG().split(/(?=M)/).filter(Boolean)
      const top = (s) => Math.min(...(s.match(/-?\d+(\.\d+)?/g) || []).filter((_, k) => k % 2 === 1).map(Number))
      const idx = subs.reduce((best, s, k) => (top(s) < top(subs[best]) ? k : best), 0)
      tittle += subs[idx]
      body += subs.filter((_, k) => k !== idx).join('')
    } else body += p.toSVG()
    x += run.positions[i].xAdvance + (i < run.glyphs.length - 1 ? TRACK * upm : 0)
  })
  const bb = run.bbox
  return { body, tittle, width: x, capH: font.capHeight, upm, minX: bb.minX }
}
const WM = wordmarkPaths()

function wordmark(tone, x, baseline, capH) {
  const s = capH / WM.capH
  const t = `translate(${x.toFixed(2)} ${baseline.toFixed(2)}) scale(${s.toFixed(5)})`
  return { svg: `<g transform="${t}"><path d="${WM.body}" fill="${tone.word}"/><path d="${WM.tittle}" fill="${tone.tittle}"/></g>`, width: WM.width * s }
}

/* ---------- SVG documents ---------- */
const svgDoc = (w, h, body, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img"><title>${title}</title>${body}</svg>`

function iconSvg(tone) {
  return svgDoc(48, 48, mark(tone), 'Bindu')
}
function wordmarkSvg(tone) {
  const capH = 28
  const pad = 2
  const w = wordmark(tone, pad, pad + capH + 1, capH)
  // ascender of B/d is about cap height; descender none -> tight box
  return svgDoc(+(w.width + pad * 2).toFixed(1), capH + pad * 2 + 2, w.svg, 'Bindu')
}
function horizontalSvg(tone) {
  // cap height = 0.46 x mark height, optically centred on the ring centre
  const capH = 21
  const baseline = R.cy + capH / 2
  const w = wordmark(tone, 56, baseline, capH)
  return svgDoc(+(56 + w.width + 2).toFixed(1), 48, mark(tone) + w.svg, 'Bindu')
}
function stackedSvg(tone) {
  const capH = 15
  const w0 = (WM.width * capH) / WM.capH
  const W = Math.max(48, w0 + 8)
  const mx = (W - 48) / 2
  const w = wordmark(tone, (W - w0) / 2, 48 + 6 + capH, capH)
  return svgDoc(+W.toFixed(1), 48 + 6 + capH + 4, mark(tone, GEO.regular, `translate(${mx.toFixed(2)} 0)`) + w.svg, 'Bindu')
}

// favicon.svg: small optical size, adapts to the browser's colour scheme
const FAVICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><style>.r{stroke:${C.teal600}}.d{fill:${C.teal600}}.p{stroke:${C.gold600}}` +
  `@media (prefers-color-scheme:dark){.r{stroke:${C.teal400}}.d{fill:${C.inkDark}}.p{stroke:${C.gold300}}}</style>` +
  `<path class="r" d="${GEO.small.ring}" fill="none" stroke-width="${GEO.small.ringW}" stroke-linecap="round"/>` +
  `<path class="p" d="${GEO.small.pulse}" fill="none" stroke-width="${GEO.small.pulseW}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<circle class="d" cx="${R.cx}" cy="${R.cy}" r="${GEO.small.dotR}"/></svg>`

/** Square app tile: deep teal gradient + reversed mark. inset = share of the side the 48 grid fills. */
function tileSvg(size, { inset = 0.62, radius = 0, geo = GEO.regular, glow = true } = {}) {
  const s = (size * inset) / 48
  const o = (size - 48 * s) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.teal600}"/><stop offset="1" stop-color="${C.teal900}"/></linearGradient>
<radialGradient id="gl" cx="0.28" cy="0.2" r="0.75"><stop offset="0" stop-color="#ffffff" stop-opacity="0.16"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>
<rect width="${size}" height="${size}" rx="${radius}" fill="url(#bg)"/>${glow ? `<rect width="${size}" height="${size}" rx="${radius}" fill="url(#gl)"/>` : ''}
${mark(TONE.reverse, geo, `translate(${o.toFixed(2)} ${o.toFixed(2)}) scale(${s.toFixed(4)})`)}</svg>`
}
function bgSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.teal600}"/><stop offset="1" stop-color="${C.teal900}"/></linearGradient>
<radialGradient id="gl" cx="0.28" cy="0.2" r="0.75"><stop offset="0" stop-color="#ffffff" stop-opacity="0.16"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>
<rect width="${size}" height="${size}" fill="url(#bg)"/><rect width="${size}" height="${size}" fill="url(#gl)"/></svg>`
}
/** Transparent canvas with only the mark (adaptive foreground / monochrome). */
function markOnly(size, tone, inset) {
  const s = (size * inset) / 48
  const o = (size - 48 * s) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${mark(tone, GEO.regular, `translate(${o.toFixed(2)} ${o.toFixed(2)}) scale(${s.toFixed(4)})`)}</svg>`
}
/** Splash: flat canvas colour, mark + wordmark stacked in the centre (fits the 1200 px centre safe area). */
function splashSvg(size, tone, bg) {
  const st = stackedSvg(tone)
  const [, , vw, vh] = st.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number)
  const w = size * 0.2
  const h = (w * vh) / vw
  const inner = st.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').replace(/<title>.*?<\/title>/, '')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${bg}"/>
<g transform="translate(${((size - w) / 2).toFixed(1)} ${((size - h) / 2).toFixed(1)}) scale(${(w / vw).toFixed(4)})">${inner}</g></svg>`
}

const svgo = (s) =>
  optimize(s, {
    multipass: true,
    floatPrecision: 2,
    plugins: ['preset-default'],
  }).data

const png = (svg, size, file, opts = {}) => {
  const vb = +svg.match(/viewBox="0 0 ([\d.]+)/)[1]
  let p = sharp(Buffer.from(svg), { density: Math.min(2400, (72 * size * 2) / vb) }).resize(size, size)
  if (opts.flatten) p = p.flatten({ background: opts.flatten })
  return p.png({ compressionLevel: 9 }).toFile(file)
}

async function main() {
  // 1. SVG masters
  const masters = {
    'icon.svg': iconSvg(TONE.light),
    'icon-dark.svg': iconSvg(TONE.dark),
    'icon-reverse.svg': iconSvg(TONE.reverse),
    'icon-mono.svg': iconSvg(TONE.mono),
    'icon-mono-dark.svg': iconSvg(TONE.monoDark),
    'wordmark.svg': wordmarkSvg(TONE.light),
    'wordmark-dark.svg': wordmarkSvg(TONE.dark),
    'logo-horizontal.svg': horizontalSvg(TONE.light),
    'logo-horizontal-dark.svg': horizontalSvg(TONE.dark),
    'logo-stacked.svg': stackedSvg(TONE.light),
    'logo-stacked-dark.svg': stackedSvg(TONE.dark),
    'app-icon.svg': tileSvg(1024, { radius: 0 }),
  }
  for (const [f, s] of Object.entries(masters)) fs.writeFileSync(path.join(BRAND, f), svgo(s))

  // 1b. Geometry module for the React <Logo> (same numbers as the masters)
  const r2 = (n) => +n.toFixed(2)
  const capH = { horizontal: 21, stacked: 15 }
  const sH = capH.horizontal / WM.capH
  const sS = capH.stacked / WM.capH
  const wS = WM.width * sS
  const stackW = Math.max(48, wS + 8)
  const word = optimize(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${WM.body}"/><path d="${WM.tittle}"/></svg>`, {
    floatPrecision: 0,
    // keep the tittle a separate path (mergePaths would fold it into the body)
    plugins: [{ name: 'preset-default', params: { overrides: { mergePaths: false } } }],
  }).data.match(/d="([^"]+)"/g).map((m) => m.slice(3, -1))
  const geo = `// Generated by app/resources/brand.cjs – do not edit by hand.
/** Mark on a 48-unit grid: ring opened at 3 o'clock, pulse leaving the dot through the gap. */
export const MARK = ${JSON.stringify({ cx: R.cx, cy: R.cy, ring: GEO.regular.ring, pulse: GEO.regular.pulse, ringW: GEO.regular.ringW, pulseW: GEO.regular.pulseW, dotR: GEO.regular.dotR })} as const
/** Optical size for <= 24 px: heavier strokes and a bigger dot. */
export const MARK_SMALL = ${JSON.stringify({ pulse: GEO.small.pulse, ringW: GEO.small.ringW, pulseW: GEO.small.pulseW, dotR: GEO.small.dotR })} as const
/** "Bindu" in Fraunces 560 / opsz 144, tracking +0.02em, outlined in font units (baseline y = 0). The tittle of the i is separate. */
export const WORD = ${JSON.stringify({ body: word[0], tittle: word[1], width: r2(WM.width), capH: WM.capH })} as const
export const LOCKUP = ${JSON.stringify({
    horizontal: { w: r2(56 + WM.width * sH + 2), h: 48, word: `translate(56 ${r2(R.cy + capH.horizontal / 2)}) scale(${sH.toFixed(5)})` },
    stacked: { w: r2(stackW), h: 48 + 6 + capH.stacked + 4, mark: `translate(${r2((stackW - 48) / 2)} 0)`, word: `translate(${r2((stackW - wS) / 2)} ${48 + 6 + capH.stacked}) scale(${sS.toFixed(5)})` },
    wordmark: { w: r2(WM.width * (28 / WM.capH) + 4), h: 34, word: `translate(2 31) scale(${(28 / WM.capH).toFixed(5)})` },
  })} as const
`
  fs.writeFileSync(path.join(APP, 'src', 'components', 'brand', 'geometry.ts'), geo)
  // keep the <style> media query: inlining would drop the dark-mode colours
  fs.writeFileSync(path.join(APP, 'public', 'favicon.svg'), optimize(FAVICON_SVG, { plugins: [{ name: 'preset-default', params: { overrides: { inlineStyles: false } } }] }).data)

  // 2. favicon.ico (16/32/48): rounded teal tile, readable on light and dark tab strips
  const icoPngs = []
  for (const s of [16, 32, 48]) {
    const f = path.join(TOOLS, `fav-${s}.png`)
    await png(tileSvg(s * 16, { inset: 0.8, radius: s * 16 * 0.22, geo: GEO.small, glow: false }), s, f)
    icoPngs.push(f)
  }
  fs.writeFileSync(path.join(APP, 'public', 'favicon.ico'), await pngToIco(icoPngs))

  // 3. apple-touch-icon (opaque, iOS rounds it) + PWA icons
  await png(tileSvg(1024, { inset: 0.6 }), 180, path.join(APP, 'public', 'apple-touch-icon.png'), { flatten: C.teal600 })
  await png(tileSvg(1024, { inset: 0.62, radius: 1024 * 0.22 }), 192, path.join(ICONS, 'icon-192.png'))
  await png(tileSvg(1024, { inset: 0.62, radius: 1024 * 0.22 }), 512, path.join(ICONS, 'icon-512.png'))
  // maskable: full bleed, mark inside the 80 % safe circle
  await png(tileSvg(1024, { inset: 0.5 }), 512, path.join(ICONS, 'maskable-512.png'))

  // 4. Capacitor sources (@capacitor/assets): 1024 icons, 2732 splashes
  await png(tileSvg(1024, { inset: 0.6 }), 1024, path.join(RES, 'icon-only.png'), { flatten: C.teal600 })
  await png(markOnly(1024, TONE.reverse, 0.6), 1024, path.join(RES, 'icon-foreground.png'))
  await png(bgSvg(1024), 1024, path.join(RES, 'icon-background.png'))
  await png(markOnly(1024, TONE.monoDark, 0.6), 1024, path.join(RES, 'icon-monochrome.png'))
  await png(splashSvg(2732, TONE.light, C.canvas), 2732, path.join(RES, 'splash.png'))
  await png(splashSvg(2732, TONE.dark, C.canvasDark), 2732, path.join(RES, 'splash-dark.png'))
  // iOS 18 dark / tinted app icon layers
  await png(markOnly(1024, TONE.dark, 0.6), 1024, path.join(RES, 'icon-ios-dark.png'))
  await png(markOnly(1024, TONE.monoDark, 0.6), 1024, path.join(RES, 'icon-ios-tinted.png'))

  // 4b. Android adaptive layers at full 108 dp (run after @capacitor/assets, which insets 48 dp bitmaps
  // and blurs them). Mark fills 62 % of the canvas: the pulse tip stays inside the 66 dp safe circle.
  const RESDIR = path.join(APP, 'android', 'app', 'src', 'main', 'res')
  if (fs.existsSync(RESDIR)) {
    const DENS = { ldpi: 0.75, mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
    for (const [d, k] of Object.entries(DENS)) {
      const px = Math.round(108 * k)
      const dir = path.join(RESDIR, `mipmap-${d}`)
      fs.mkdirSync(dir, { recursive: true })
      await png(markOnly(1024, TONE.reverse, 0.62), px, path.join(dir, 'ic_launcher_foreground.png'))
      await png(bgSvg(1024), px, path.join(dir, 'ic_launcher_background.png'))
      await png(markOnly(1024, TONE.monoDark, 0.62), px, path.join(dir, 'ic_launcher_monochrome.png'))
    }
  }

  // 5. Logo sheet previews for docs/brand
  const sheet = [
    ['logo-horizontal-light.png', horizontalSvg(TONE.light), C.white],
    ['logo-horizontal-dark.png', horizontalSvg(TONE.dark), C.canvasDark],
    ['logo-stacked-light.png', stackedSvg(TONE.light), C.canvas],
    ['logo-stacked-dark.png', stackedSvg(TONE.dark), C.canvasDark],
    ['icon-light.png', iconSvg(TONE.light), C.white],
    ['icon-dark.png', iconSvg(TONE.dark), C.canvasDark],
    ['icon-reverse.png', iconSvg(TONE.reverse), C.teal600],
    ['icon-mono.png', iconSvg(TONE.mono).replaceAll('currentColor', C.ink), C.white],
  ]
  for (const [f, s, bg] of sheet) {
    const [, , vw, vh] = s.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number)
    const H = 220
    const W = Math.round((H * vw) / vh)
    const img = await sharp(Buffer.from(s), { density: 72 * (H / vh) * 1.2 }).resize(W, H).png().toBuffer()
    await sharp({ create: { width: W + 120, height: H + 120, channels: 4, background: bg } })
      .composite([{ input: img, left: 60, top: 60 }])
      .png()
      .toFile(path.join(DOCS, f))
  }
  // app icon + small-size proof
  await png(tileSvg(1024, { inset: 0.6, radius: 1024 * 0.22 }), 360, path.join(DOCS, 'app-icon.png'))
  const proof = []
  let x = 24
  for (const s of [16, 24, 32, 48, 64, 96]) {
    const geo = s <= 32 ? GEO.small : GEO.regular
    const body = (t) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${mark(t, geo)}</svg>`
    proof.push({ input: await sharp(Buffer.from(body(TONE.light)), { density: 72 * (s / 48) * 4 }).resize(s, s).png().toBuffer(), left: x, top: 24 + (96 - s) / 2 })
    proof.push({ input: await sharp(Buffer.from(body(TONE.dark)), { density: 72 * (s / 48) * 4 }).resize(s, s).png().toBuffer(), left: x, top: 168 + (96 - s) / 2 })
    x += s + 40
  }
  await sharp({ create: { width: x, height: 288, channels: 4, background: C.white } })
    .composite([{ input: await sharp({ create: { width: x, height: 144, channels: 4, background: C.canvasDark } }).png().toBuffer(), left: 0, top: 144 }, ...proof])
    .png()
    .toFile(path.join(DOCS, 'sizes.png'))
  console.log('brand assets written')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
