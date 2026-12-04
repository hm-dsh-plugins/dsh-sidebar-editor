/**
 * Probe: the version string the editor reports is not the version the preview
 * observes, so reporting it cannot stop the owner's post-save refresh.
 *
 * `use-file-document.js:222-225` tells the document owner "the editor is
 * showing this version now", and the comment there says that without it the
 * owner "sees the file move on disk, and reloads the preview underneath the
 * user right after every save". The two versions come from different schemes:
 *
 *   - this plugin (`lib/host/text-file.js` `versionOf`): `${round(mtimeMs)}:${size}`
 *   - the workspace-files Remote (`fs-local/src/fsio.ts:76-78`):
 *     `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`
 *
 * `TextPreview.tsx:188-191` compares the renderer's version against the Remote
 * version, so equality never holds and `changed` becomes true as soon as the
 * file's metadata moves — which the save itself causes.
 *
 * Run: node "code-reviews/2026-12-04T22-29-44+0800_03881a/scripts/probe-version-format.mjs"
 */

import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const { versionOf, writeText } = await import(pathToFileURL(join(root, 'lib', 'host', 'text-file.js')).href)

const directory = await mkdtemp(join(tmpdir(), 'dsh-editor-version-'))
const target = join(directory, 'notes.txt')

/** The workspace-files Remote's version token, from `fs-local/src/fsio.ts:76-78`. */
async function remoteVersion(path) {
  const info = await stat(path, { bigint: true })
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

try {
  await writeFile(target, 'before\n')
  const remoteBefore = await remoteVersion(target)
  const pluginBefore = versionOf(await stat(target)).version

  const saved = await writeText(target, 'after\n', pluginBefore, false, false)
  const reported = saved.value.version
  const remoteAfter = await remoteVersion(target)

  console.log('Remote version before save :', remoteBefore)
  console.log('plugin version before save :', pluginBefore)
  console.log('plugin version reported    :', reported)
  console.log('Remote version after save  :', remoteAfter)
  console.log('reported === Remote after  :', reported === remoteAfter)

  // TextPreview.tsx:188-191, with the state a loaded tab holds: `state.version`
  // is what the renderer reported, `state.observedVersion` is the Remote version
  // the load started from, and `observedVersion` is what the Resource reports now.
  const changed = remoteAfter !== reported && remoteAfter !== remoteBefore
  console.log('TextPreview `changed` after the save:', changed, '(true means the owner reloads the renderer)')
} finally {
  await rm(directory, { recursive: true, force: true })
}