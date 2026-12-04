/**
 * Probe: with `priority: 'builtin'`, which renderer does a file open with?
 *
 * The reviewed commit (`cf71a5e`) claims a file "opens the way the preview
 * opens it by default", with the editor picked from the renderer menu. That
 * holds only for suffixes a shipped viewer also claims: for the plugin's own
 * suffixes (`.txt` first among them) no shipped viewer matches, so the editor
 * is still `candidates[0]` and therefore still the default.
 *
 * The ordering is not re-implemented here. `matchingDocumentPreviews` and
 * `binaryDocumentPath` are imported from the installed DSH checkout's compiled
 * module, and `candidates` / `selected` reproduce `TextPreview.tsx:81-88`.
 *
 * Run: node "code-reviews/2026-12-04T22-29-44+0800_03881a/scripts/probe-priority-default.mjs"
 */

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DSH = 'S:\\local\\app\\deepseek-harness\\content'
const preview = join(DSH, 'packages', 'client', 'ui-sidebar-documentpreview')

const { matchingDocumentPreviews, binaryDocumentPath } = await import(
  pathToFileURL(join(preview, 'lib', 'types', 'client', 'document', 'registry.js')).href
)
const { CODE_HIGHLIGHT_EXTENSIONS } = await import(
  pathToFileURL(join(DSH, 'packages', 'util', 'code-language', 'lib', 'types', 'index.js')).href
)

// The shipped definitions, in the order
// `ui-sidebar-documentpreview/src/client/index.ts` registers them: text,
// markdown, html, image, pdf, office, excel, code. The literal extension lists
// are quoted from those `src/client/*/index.ts` files (`code` is computed from
// the shared table, so it is imported instead).
const PLAIN_BODY_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/text'
const shipped = [
  { id: PLAIN_BODY_ID, extensions: [], priority: 'builtin' },
  { id: '…/markdown', extensions: ['md', 'markdown'], priority: 'builtin' },
  { id: '…/html', extensions: ['html', 'htm'], priority: 'builtin' },
  { id: '…/image', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg'], priority: 'builtin' },
  { id: '…/pdf', extensions: ['pdf'], priority: 'builtin' },
  { id: '…/office', extensions: ['doc', 'docx', 'ppt', 'pptx', 'xlsx', 'xls'], priority: 'builtin' },
  { id: '…/excel', extensions: ['csv', 'tsv'], priority: 'builtin' },
  { id: '…/code', extensions: [...CODE_HIGHLIGHT_EXTENSIONS], priority: 'builtin' },
]

// The definition the shipped bundle actually registers, captured from `apply`.
let bundle
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      bundle = entry.factory((name) => {
        if (name === 'react') {
          return {
            createElement: () => null,
            useState: (initial) => [initial, () => {}],
            useRef: (initial) => ({ current: initial }),
            useMemo: (factory) => factory(),
            useCallback: (callback) => callback,
            useEffect: () => {},
            useLayoutEffect: () => {},
          }
        }
        throw new Error(`unexpected platform module: ${name}`)
      })
    },
  },
}
await import(pathToFileURL(join(root, 'lib', 'client.js')).href)

const registered = []
bundle.apply({
  effect(callback) {
    const disposer = callback()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  documentPreviews: { register: (definition) => { registered.push(definition); return () => {} } },
  slots: { inject: (_name, register) => register(), register: () => () => {} },
})
const editor = registered.find((definition) => definition.id === 'dsh-sidebar-editor')
if (editor === undefined) throw new Error('the bundle registered no editor renderer')

/**
 * `TextPreview.tsx:81-88`: matched renderers, plus the plain-text fallback as
 * the last candidate; a fresh tab has no remembered `rendererId`, so the first
 * candidate is selected.
 * @param {string} path - decoded file path.
 * @returns {string} the renderer a fresh tab opens with.
 */
function defaultRenderer(path) {
  const definitions = [...shipped, editor]
  const matched = matchingDocumentPreviews(definitions, path)
  const fallback = definitions.find((definition) => definition.id === PLAIN_BODY_ID)
  const candidates = fallback === undefined ? matched : [...matched, fallback]
  return candidates[0]?.id ?? '(none)'
}

console.log('editor definition:', { priority: editor.priority, extensions: editor.extensions.length })
console.log('"txt" in the shipped code renderer:', CODE_HIGHLIGHT_EXTENSIONS.includes('txt'))
console.log('"md" in the shipped code renderer:', CODE_HIGHLIGHT_EXTENSIONS.includes('md'))

const samples = ['notes.txt', 'README.md', 'data.json', 'main.ts', 'app.log', 'notes.text', '.gitignore', 'x.lock', 'table.csv']
console.log('\nsample files (fresh tab, no remembered renderer):')
for (const sample of samples) console.log(`  ${sample.padEnd(12)} -> ${defaultRenderer(sample)}`)

const editorOnly = editor.extensions.filter((suffix) => defaultRenderer(`file.${suffix}`) === 'dsh-sidebar-editor')
console.log(`\n${editorOnly.length} of the editor's ${editor.extensions.length} suffixes still open in the editor by default:`)
console.log('  ' + editorOnly.join(' '))