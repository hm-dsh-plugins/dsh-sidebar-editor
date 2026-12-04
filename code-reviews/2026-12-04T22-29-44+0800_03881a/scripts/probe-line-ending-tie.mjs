/**
 * Probe: `detectLineEnding` tie-breaking between CR and CRLF.
 *
 * The documented rule is "whichever dominates, ties go to LF" (README "多数字节
 * 的行尾为准", `line-endings.js:44-46`). The implementation only compares CR
 * against LF, so a file whose CR count ties (or exceeds) its CRLF count but has
 * fewer LF separators selects CR — and a save then rewrites every CRLF as CR.
 *
 * Run: node "code-reviews/2026-12-04T22-29-44+0800_03881a/scripts/probe-line-ending-tie.mjs"
 */

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const { detectLineEnding, endingLabel, otherEnding } = await import(
  pathToFileURL(join(root, 'src', 'client', 'line-endings.js')).href
)

/** Count the separators the way the module documents them. */
function counts(text) {
  let crlf = 0
  let lf = 0
  let cr = 0
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === '\r') {
      if (text[at + 1] === '\n') { crlf += 1; at += 1 } else cr += 1
    } else if (text[at] === '\n') lf += 1
  }
  return { crlf, lf, cr }
}

const cases = {
  'CRLF only': 'a\r\nb\r\nc',
  'CR only': 'a\rb\rc',
  'LF only': 'a\nb\nc',
  'CRLF and CR tied (2/2, no LF)': 'a\r\nb\rc\r\nd\r',
  'CRLF 2, CR 2, LF 1': 'a\r\nb\rc\r\nd\re\nf',
  'CRLF 3, CR 2': 'a\r\nb\rc\r\nd\re\r\nf',
  'CRLF 2, LF 2': 'a\r\nb\nc\r\nd\ne',
}

for (const [name, text] of Object.entries(cases)) {
  const counted = counts(text)
  const picked = detectLineEnding(text)
  console.log(
    `${name.padEnd(34)} crlf=${counted.crlf} lf=${counted.lf} cr=${counted.cr}`
    + `  -> ${endingLabel(picked)}  (toggle next: ${endingLabel(otherEnding(picked))})`,
  )
}

// What the tie means for a save: the document stores lines, and the chosen
// ending is what a save writes between them.
const mixed = 'a\r\nb\rc\r\nd\r'
const picked = detectLineEnding(mixed)
const doc = mixed.split(/\r\n?|\n/)
console.log('\nmixed file          :', JSON.stringify(mixed))
console.log('separator a save uses:', JSON.stringify(picked))
console.log('bytes a save writes  :', JSON.stringify(doc.join(picked)))