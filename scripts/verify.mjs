/**
 * A Node-side harness for the plugin's two halves.
 *
 * The browser half needs a real GUI to be *seen*, but it does not need one to be
 * checked: the bundle is a `window.__ModuleLoader__` registration, so this
 * harness stands up a fake loader and a fake Cordis context and asserts what the
 * plugin actually registers. The host half gets a fake connection registry and
 * exercises real files in a temporary directory.
 *
 * Run with `npm run verify`.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { eq, ok, report } from './assert.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Context members that are not services, so a `ctx.<name>` read of one needs no
 * `inject` declaration. Both halves are checked against this one set.
 */
const CORE_CTX = new Set([
  'effect', 'on', 'off', 'once', 'emit', 'get', 'set', 'plugin', 'provide',
  'inject', 'logger', 'fiber', 'reflect',
])

/**
 * The services a source tree reaches for through `ctx.<service>`.
 *
 * Cordis resolves a service on `ctx` only for fibers that declare it: an
 * undeclared read throws `cannot get property "x" without inject`, which fails
 * the plugin's entry — for a client entry that is the whole web boot. Deriving
 * the list from the source is what keeps a new service from being used without
 * being injected.
 *
 * The walk is recursive because the halves are split into modules: the entry of
 * each half no longer names every service it depends on.
 * @param {string} target - a source directory, or a single file.
 * @returns {Promise<string[]>} the non-core service names, sorted.
 */
async function servicesUsedIn(target) {
  const files = []
  const walk = async (path) => {
    if (path.endsWith('.js')) {
      files.push(path)
      return
    }
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await walk(child)
      else if (entry.name.endsWith('.js')) files.push(child)
    }
  }
  await walk(target)

  const used = new Set()
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    for (const match of source.matchAll(/\bctx\.([A-Za-z_$][\w$]*)/g)) used.add(match[1])
  }
  return [...used].filter((name) => !CORE_CTX.has(name)).sort()
}

// ---------------------------------------------------------------------------
// The host half
// ---------------------------------------------------------------------------

console.log('\nhost half: lib/index.js')

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
ok(host.name === 'dsh-sidebar-editor', 'exports the plugin name')
ok(host.inject.includes('connection') && host.inject.includes('sessions'), 'declares its required services', host.inject)
for (const service of await servicesUsedIn(join(root, 'src', 'index.js'))) {
  ok(host.inject.includes(service), `injects the "${service}" service the host half uses`)
}
for (const service of await servicesUsedIn(join(root, 'src', 'host'))) {
  ok(host.inject.includes(service), `injects the "${service}" service a host module uses`)
}

const workspace = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-'))
const routes = new Map()
const effects = []

/**
 * Workspace per live session. `session-3` names a directory that does not exist,
 * which is what a restored layout looks like after its project was removed.
 */
const workspaces = new Map([
  ['session-1', workspace],
  ['session-3', join(workspace, 'gone')],
])

/**
 * Stands in for the persistence backend: it knows `session-2`, which is never
 * live in this run and so can only be resolved through this route. The shape is
 * the real one — `{ header, revision }`, with the workspace under `header`.
 */
const persistence = {
  async stat(sessionId) {
    if (sessionId === 'session-5') throw Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' })
    return sessionId === 'session-2' ? { header: { cwd: workspace }, revision: 1 } : undefined
  },
}

const ctx = {
  effect(callback, label) {
    effects.push(label)
    const disposer = callback()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  get(name) {
    return name === 'sessionPersistence' ? persistence : undefined
  },
  sessions: {
    get(sessionId) {
      const cwd = workspaces.get(sessionId)
      return cwd === undefined ? undefined : { header: { cwd } }
    },
  },
  connection: {
    fetch: {
      register(route) {
        routes.set(route.path, route)
        return async () => routes.delete(route.path)
      },
    },
  },
}

host.apply(ctx)
ok(effects.some((label) => label.includes('file route')), 'registers its route inside an effect', effects)
ok(routes.size === 1, 'registers exactly one route', [...routes.keys()])

const route = routes.get('/api/plugins/dsh-sidebar-editor')
ok(route !== undefined, 'route path is the documented one')
eq(route.methods, ['POST'], 'route is POST-only')
ok(route.requestBody === 'buffered', 'route buffers its body')

/**
 * Invoke the registered route.
 *
 * Connection's Fetch registry is an exact-path table, so the action travels in
 * the body; there is no per-action sub-path to reach.
 * @param {string} action - `read`, `write`, or `stat`.
 * @param {unknown} body - request payload.
 * @returns {Promise<{ status: number, body: any }>} the decoded response.
 */
async function call(action, body) {
  const request = new Request('http://127.0.0.1/api/plugins/dsh-sidebar-editor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
  })
  const response = await route.fetch(request)
  let decoded
  try {
    decoded = await response.json()
  } catch {
    decoded = undefined
  }
  return { status: response.status, body: decoded }
}

const relative = 'notes/readme.txt'
const absolute = join(workspace, relative)

let result = await call('read', { sessionId: 'session-1', path: relative })
ok(result.status === 404 && result.body.code === 'not-found', 'read of a missing file reports not-found', result)

result = await call('write', { sessionId: 'session-1', path: relative, text: 'hello 世界\n' })
ok(result.status === 200, 'write creates a missing file, directories included', result)
ok((await readFile(absolute, 'utf8')) === 'hello 世界\n', 'the file carries the written UTF-8 bytes')
const firstVersion = result.body.version
ok(typeof firstVersion === 'string' && firstVersion.length > 0, 'write returns a version', firstVersion)
ok(/^\d+:\d+$/.test(firstVersion), 'a version carries both the modification time and the size', firstVersion)

// A save that names no version must not overwrite a file its author never read:
// that is how the empty document of a still-loading editor erased files.
result = await call('write', { sessionId: 'session-1', path: relative, text: 'nope\n' })
ok(result.status === 428 && result.body.code === 'version-required', 'a versionless overwrite of an existing file is refused', result)
ok((await readFile(absolute, 'utf8')) === 'hello 世界\n', 'the refused overwrite left the file untouched')

result = await call('read', { sessionId: 'session-1', path: relative })
ok(result.status === 200 && result.body.text === 'hello 世界\n', 'read returns what was written', result)
ok(result.body.absolutePath === absolute, 'read reports the absolute path', result.body.absolutePath)
ok(result.body.bom === false, 'a file without a byte-order mark reports none', result.body.bom)

result = await call('write', { sessionId: 'session-1', path: relative, text: 'second\n', expectedVersion: '1' })
ok(result.status === 409 && result.body.code === 'version-conflict', 'a stale expectedVersion is refused', result)
ok((await readFile(absolute, 'utf8')) === 'hello 世界\n', 'the refused write left the file untouched')

result = await call('write', { sessionId: 'session-1', path: relative, text: 'second\n', expectedVersion: '1', force: true })
ok(result.status === 200, 'force overwrites', result)

// Nothing on the machine is fenced off: an absolute path outside the workspace
// is an ordinary file, and a traversal that climbs out lands on one too. Only
// directories are refused, because this edits files.
const outside = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-outside-'))
try {
  await writeFile(join(outside, 'far.txt'), 'far away\n')
  result = await call('read', { sessionId: 'session-1', path: join(outside, 'far.txt') })
  ok(result.status === 200 && result.body.text === 'far away\n', 'an absolute path outside the workspace reads', result.body?.text)
  ok(result.body.absolutePath === join(await realpath(outside), 'far.txt'), 'the answer names where the file really is', result.body.absolutePath)

  result = await call('write', { sessionId: 'session-1', path: join(outside, 'written.txt'), text: 'from the editor\n' })
  ok(
    result.status === 200 && (await readFile(join(outside, 'written.txt'), 'utf8')) === 'from the editor\n',
    'a write outside the workspace lands where it was named',
    result,
  )

  // A directory link is followed, not treated as a way around anything: the
  // file below it is created where the link points.
  await symlink(outside, join(workspace, 'escape-link'), 'junction')
  result = await call('write', { sessionId: 'session-1', path: 'escape-link/escaped.txt', text: 'escaped\n' })
  ok(result.status === 200 && existsSync(join(outside, 'escaped.txt')), 'a path through a directory link resolves to its target', result)
  result = await call('read', { sessionId: 'session-1', path: 'escape-link/escaped.txt' })
  ok(result.status === 200 && result.body.text === 'escaped\n', 'the same link reads back', result)

  // `..` is just path arithmetic; what it lands on is an ordinary file. This
  // session's workspace sits two levels below a private base, so the climb stays
  // inside the temporary tree instead of writing into the user's own folders.
  const climbBase = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-climb-'))
  try {
    const nested = join(climbBase, 'a', 'b')
    await mkdir(nested, { recursive: true })
    workspaces.set('session-4', nested)
    await writeFile(join(climbBase, 'climbed.txt'), 'climbed\n')
    result = await call('read', { sessionId: 'session-4', path: join('..', '..', 'climbed.txt') })
    ok(result.status === 200 && result.body.text === 'climbed\n', 'a traversal that climbs out of the workspace reads', result.body?.text)
  } finally {
    workspaces.delete('session-4')
    await rm(climbBase, { recursive: true, force: true })
  }
} finally {
  await rm(join(workspace, 'escape-link'), { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
}

// A workspace that no longer exists must not take absolute paths with it: a
// session restored from a layout whose project directory was deleted still opens
// the file it names by path, exactly as the shipped preview does.
const orphan = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-orphan-'))
try {
  await writeFile(join(orphan, 'still-here.txt'), 'reachable\n')
  result = await call('read', { sessionId: 'session-3', path: join(orphan, 'still-here.txt') })
  ok(result.status === 200 && result.body.text === 'reachable\n', 'an absolute path opens without a workspace', result.body?.text)
  result = await call('read', { sessionId: 'session-3', path: 'notes.txt' })
  ok(result.status === 404 && result.body.code === 'unknown-session', 'a relative path still needs the workspace', result)
} finally {
  await rm(orphan, { recursive: true, force: true })
}

// A write whose target is a directory answers like a read of one, rather than
// surfacing the rename's I/O error.
await mkdir(join(workspace, 'write-dir'), { recursive: true })
result = await call('write', { sessionId: 'session-1', path: 'write-dir', text: 'x\n' })
ok(result.status === 404 && result.body.code === 'not-found', 'writing to a directory reports not-found', result)

// A persistence failure while resolving a relative path has to answer in JSON.
// Letting it reject gave the browser an empty 400 it could only read as `HTTP 400`.
result = await call('read', { sessionId: 'session-5', path: 'notes.txt' })
ok(result.status === 500 && result.body.code === 'io-error', 'a persistence failure answers io-error', result)

// A read-only target is refused by its reason, not by a rename that fails later.
await writeFile(join(workspace, 'readonly.txt'), 'locked\n')
await chmod(join(workspace, 'readonly.txt'), 0o444)
result = await call('write', { sessionId: 'session-1', path: 'readonly.txt', text: 'new\n', expectedVersion: 'stale' })
ok(result.status === 403 && result.body.code === 'read-only', 'a read-only file is refused with its reason', result)
await chmod(join(workspace, 'readonly.txt'), 0o666)

await writeFile(join(workspace, 'blob.txt'), Buffer.from([0x41, 0x00, 0x42]))
result = await call('read', { sessionId: 'session-1', path: 'blob.txt' })
ok(result.status === 415 && result.body.code === 'not-text', 'a NUL-bearing file is refused as non-text', result)

await writeFile(join(workspace, 'latin.txt'), Buffer.from([0x41, 0xff, 0x42]))
result = await call('read', { sessionId: 'session-1', path: 'latin.txt' })
ok(result.status === 415 && result.body.code === 'not-text', 'invalid UTF-8 is refused', result)

await writeFile(join(workspace, 'bom.txt'), '\uFEFFcontent')
result = await call('read', { sessionId: 'session-1', path: 'bom.txt' })
ok(result.body.text === 'content', 'a leading BOM is stripped', result.body.text)
ok(result.body.bom === true, 'read reports the byte-order mark it stripped', result.body.bom)

result = await call('write', { sessionId: 'session-1', path: 'bom.txt', text: 'content', expectedVersion: result.body.version, bom: true })
ok(
  (await readFile(join(workspace, 'bom.txt'))).subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])),
  'a save puts the byte-order mark back',
)
result = await call('read', { sessionId: 'session-1', path: 'bom.txt' })
ok(result.body.bom === true && result.body.text === 'content', 'the round trip keeps both the mark and the text', result.body)

await mkdir(join(workspace, 'subdir'), { recursive: true })
result = await call('read', { sessionId: 'session-1', path: 'subdir' })
ok(result.status === 404, 'a directory is refused', result)

result = await call('read', { sessionId: 'session-1', path: '.' })
ok(result.status === 400 && result.body.code === 'bad-request', 'the workspace directory itself is not a file', result)

result = await call('read', { path: relative })
ok(result.status === 400, 'a missing sessionId is a bad request', result)

result = await call('read', { sessionId: 'session-1', path: '' })
ok(result.status === 400, 'an empty path is a bad request', result)

result = await call('read', { sessionId: 'nope', path: relative })
ok(result.status === 404 && result.body.code === 'unknown-session', 'an unknown session is refused', result)

result = await call('stat', { sessionId: 'session-1', path: relative })
ok(result.status === 404 && result.body.code === 'unknown-action', 'stat is not part of the protocol', result)

result = await call('nonsense', { sessionId: 'session-1', path: relative })
ok(result.status === 404 && result.body.code === 'unknown-action', 'an unknown action is refused', result)

// A session that is not materialized in this run still has a workspace; the
// preview can reference one from a restored layout, and its paths must resolve.
result = await call('read', { sessionId: 'session-2', path: relative })
ok(result.status === 200 && result.body.text === 'second\n', 'a session that is not live resolves through sessionPersistence', result)

// JSON escaping doubles newline-heavy text, so a body can legitimately outgrow
// the content limit. That is a transport concern, not a reason to call a
// well-formed write malformed.
const newlineHeavy = '\n'.repeat(6 * 1024 * 1024 + 64 * 1024)
result = await call('write', { sessionId: 'session-1', path: 'newlines.txt', text: newlineHeavy })
ok(result.status === 200, 'a legal body larger than the content limit still saves', result)
ok(result.body.bytes === Buffer.byteLength(newlineHeavy, 'utf8'), 'the newline-heavy file kept its size', result.body)

const names = await readdir(workspace)
ok(!names.some((name) => name.includes('.dsh-editor-')), 'no temporary write file is left behind', names)

await rm(workspace, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// A write that cannot reach the disk
// ---------------------------------------------------------------------------

// The temporary file holds the user's text beside their own file, and
// `.gitignore` hides it from `git status`, so a failure that leaves it behind
// loses it in plain sight. The failure is injected by loading the built module
// with its `node:fs/promises` import pointed at a shim; no repository file is
// touched.
console.log('\nhost half: a write that fails')
const shimDirectory = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-shim-'))
const shimPath = join(shimDirectory, 'fs-shim.mjs')
await writeFile(shimPath, `
import * as real from 'node:fs/promises'
export const { chmod, mkdir, readFile, rename, rm, stat } = real
export async function open(path, flags) {
  const handle = await real.open(path, flags)
  if (!String(path).endsWith('.tmp')) return handle
  return {
    writeFile: async () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }) },
    sync: () => handle.sync(),
    close: () => handle.close(),
  }
}
`, 'utf8')
// The built module imports `./protocol.js`, so an untouched copy goes beside it.
await writeFile(join(shimDirectory, 'protocol.js'), await readFile(join(root, 'lib', 'host', 'protocol.js'), 'utf8'), 'utf8')
const textFileUnderTest = join(shimDirectory, 'text-file-under-test.mjs')
await writeFile(
  textFileUnderTest,
  (await readFile(join(root, 'lib', 'host', 'text-file.js'), 'utf8'))
    .replace("'node:fs/promises'", JSON.stringify(pathToFileURL(shimPath).href)),
  'utf8',
)
const failingWrite = await import(pathToFileURL(textFileUnderTest).href)
const failedTarget = join(shimDirectory, 'notes.txt')
await writeFile(failedTarget, 'old contents\n', 'utf8')
let writeRejected = false
try {
  await failingWrite.writeText(failedTarget, 'new contents\n', undefined, true, false)
} catch {
  writeRejected = true
}
ok(writeRejected, 'a write that cannot reach the disk rejects')
eq(await readFile(failedTarget, 'utf8'), 'old contents\n', 'the failed write left the target untouched')
ok(
  !(await readdir(shimDirectory)).some((name) => name.includes('.dsh-editor-')),
  'the failed write removed its temporary file',
  await readdir(shimDirectory),
)
await rm(shimDirectory, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// The version bump
// ---------------------------------------------------------------------------

console.log('\nbump: the dated version')
const bump = await import(pathToFileURL(join(root, 'scripts', 'bump-version.mjs')).href)
eq(bump.nextVersion('2026.11.21-3', '2026.11.21'), '2026.11.21-4', 'a version from the same day counts up')
eq(bump.nextVersion('2026.11.20-9', '2026.11.21'), '2026.11.21-1', 'the first release of a new day starts at one')
eq(bump.nextVersion('0.2.0', '2026.11.21'), '2026.11.21-1', 'a version from before the dated scheme starts at one')
eq(bump.today(new Date(2026, 10, 21, 23, 30, 0)), '2026.11.21', 'the day is the local one, at any hour')
// A leading zero in the month or day is an invalid semver integer field, so the
// plugin index refuses to parse the version at all.
eq(bump.today(new Date(2026, 11, 5, 3, 0, 0)), '2026.12.5', 'the dated form carries no leading zero')
eq(bump.nextVersion('2026.12.5-1', '2026.12.5'), '2026.12.5-2', 'a version from the same day counts up without padding')
eq(bump.nextVersion('2026.12.05-2', '2026.12.5'), '2026.12.5-3', 'a padded version already in the manifest still counts as today')
const bumpDirectory = await mkdtemp(join(tmpdir(), 'dsh-sidebar-editor-bump-'))
await writeFile(join(bumpDirectory, 'package.json'), `${JSON.stringify({ name: 'x', version: '2000.01.01-9' }, null, 2)}\n`, 'utf8')
await writeFile(
  join(bumpDirectory, 'package-lock.json'),
  `${JSON.stringify({ name: 'x', version: '2000.01.01-9', packages: { '': { name: 'x', version: '2000.01.01-9' } } }, null, 2)}\n`,
  'utf8',
)
const bumped = await bump.bumpVersion(bumpDirectory)
eq(bumped, `${bump.today()}-1`, 'the first bump of a day is build one')
eq(JSON.parse(await readFile(join(bumpDirectory, 'package.json'), 'utf8')).version, bumped, 'the manifest carries the new version')
const bumpedLock = JSON.parse(await readFile(join(bumpDirectory, 'package-lock.json'), 'utf8'))
ok(
  bumpedLock.version === bumped && bumpedLock.packages[''].version === bumped,
  'both lock versions follow the manifest',
  [bumpedLock.version, bumpedLock.packages[''].version],
)

// A package lock that cannot be read must fail before the manifest moves: the
// number would be spent, and `npm ci` would refuse the mismatch it left behind.
await rm(join(bumpDirectory, 'package-lock.json'))
let bumpRefused = false
try {
  await bump.bumpVersion(bumpDirectory)
} catch {
  bumpRefused = true
}
ok(bumpRefused, 'a missing lock file refuses the bump')
eq(
  JSON.parse(await readFile(join(bumpDirectory, 'package.json'), 'utf8')).version,
  bumped,
  'the refused bump left the manifest alone',
)
await rm(bumpDirectory, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// Line-ending detection
// ---------------------------------------------------------------------------

// A pure module, imported from source: this is the rule a save's separators come
// from, and the bundle that ships it is checked separately further down.
console.log('\nline endings: what a save would write')
const { detectLineEnding } = await import(pathToFileURL(join(root, 'src', 'client', 'line-endings.js')).href)
eq(detectLineEnding('a\r\nb\r\nc\r\n'), '\r\n', 'a CRLF file keeps CRLF')
eq(detectLineEnding('a\nb\nc\n'), '\n', 'an LF file keeps LF')
eq(detectLineEnding('a\rb\rc\r'), '\r', 'a CR file keeps CR')
eq(detectLineEnding('a\r\nb\r\nc\r\nx\ry\rz'), '\r\n', 'a CRLF majority keeps CRLF')
// A tie falls back to LF rather than rewriting the CRLF sections into CR.
eq(detectLineEnding('a\r\nb\rc\r\nd\r'), '\n', 'a CRLF/CR tie stays LF')
eq(detectLineEnding(''), '\n', 'a file with no separator defaults to LF')

// ---------------------------------------------------------------------------
// The browser half
// ---------------------------------------------------------------------------

console.log('\nclient half: lib/client.js')

const source = await readFile(join(root, 'lib', 'client.js'), 'utf8')
ok(source.startsWith('/* Generated from src/'), 'bundle says it is a build artifact')
const loader = source.slice(source.indexOf('*/') + 2).trimStart()
ok(loader.startsWith('window.__ModuleLoader__.load({'), 'bundle is a module-loader registration')
ok(source.includes('id: "dsh-sidebar-editor"'), 'bundle registers under its package name')
ok(/factory: \(require\) => \{/.test(source), 'bundle exports a factory taking require')
ok(/require\("react"\)/.test(source), 'react is left to the platform module table')

const hostEntry = await readFile(join(root, 'lib', 'index.js'), 'utf8')
ok(hostEntry.startsWith('/* Generated from src/'), 'the host entry says it is a build artifact')
ok(!hostEntry.includes('node:fs'), 'the host entry is wiring only; file operations live in host modules')
for (const name of await readdir(join(root, 'src', 'host'))) {
  const built = await readFile(join(root, 'lib', 'host', name), 'utf8')
  ok(built.startsWith('/* Generated from src/') && built.length > 0, `lib/host/${name} was built`, name)
}

/** A minimal React whose hooks are inert — enough to materialize the bundle. */
const reactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (initial) => ({ current: initial }),
  useMemo: (factory) => factory(),
  useCallback: (callback) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
  useId: () => 'id',
}

/** Module id the fake loader saw. */
let registeredId
/** The bundle's exports, once materialized. */
let bundle

globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      registeredId = entry.id
      bundle = entry.factory((name) => {
        if (name === 'react') return reactStub
        throw new Error(`unexpected platform module request: ${name}`)
      })
    },
  },
}

const registrations = { previews: [], slots: [], effects: [] }

const clientCtx = {
  effect(callback, label) {
    registrations.effects.push(label)
    const disposer = callback()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  documentPreviews: {
    register(definition) {
      registrations.previews.push(definition)
      return () => {}
    },
  },
  slots: {
    inject(_name, register) {
      return register()
    },
    register(options, component) {
      registrations.slots.push({ options, component })
      return () => {}
    },
  },
}

// The bundle registers itself on import; the file has no exports of its own.
await import(pathToFileURL(join(root, 'lib', 'client.js')).href)
ok(registeredId === 'dsh-sidebar-editor', 'the loader receives the package name', registeredId)
ok(typeof bundle?.apply === 'function', 'the materialized bundle exports apply')
ok(Array.isArray(bundle?.inject), 'the materialized bundle exports inject', bundle?.inject)

const requiredServices = await servicesUsedIn(join(root, 'src', 'client'))
ok(requiredServices.length > 0, 'the client source reaches for at least one service', requiredServices)
for (const service of requiredServices) {
  ok(bundle.inject.includes(service), `injects the "${service}" service the client half uses`)
}

bundle.apply(clientCtx)

eq(registrations.previews.length, 1, 'registers exactly one renderer definition')
const definition = registrations.previews[0]
ok(definition.id === 'dsh-sidebar-editor', 'renderer id is the package name', definition.id)
// Same-suffix competition with a product viewer is decided by band: `builtin`
// puts this renderer behind it, so those files open with the preview's viewer.
// Claiming `extension` (the default when `priority` is absent) would put the
// editor in front of every file the preview also declares.
ok(definition.priority === 'builtin', 'a suffix the preview also declares opens with the preview viewer', definition.priority)
// A suffix only this package declares has no viewer to fall behind, so the
// editor remains the default for it. That is stated in the README; this check
// holds the declaration still, so changing it without the documentation goes red.
ok(definition.extensions.includes('txt'), 'a plain-text-only suffix still defaults to the editor', definition.extensions.includes('txt'))
ok(definition.loading === 'renderer', 'the body loads its own content')
ok(definition.wrap === true, 'the body consumes the wrap preference')
ok(typeof definition.title === 'function' && definition.title().length > 0, 'the renderer has a title', definition.title?.())
ok(Array.isArray(definition.extensions) && definition.extensions.length > 100, 'declares a broad suffix list', definition.extensions?.length)
for (const suffix of ['txt', 'md', 'json', 'ts', 'py', 'yaml', 'sh', 'ini', 'env', 'log', 'lock']) {
  ok(definition.extensions.includes(suffix), `claims .${suffix}`)
}

const body = registrations.slots.find((entry) => entry.options?.name === 'sidebar.right.tab.document')
ok(body !== undefined, 'registers into the document body slot')
ok(body?.options?.key === 'dsh-sidebar-editor', 'the body key matches the renderer id', body?.options?.key)
ok(typeof body?.component === 'function', 'the body is a component')
ok(registrations.effects.some((label) => label.includes('renderer metadata')), 'metadata registration is owned by an effect')
ok(registrations.effects.some((label) => label.includes('editor body')), 'body registration is owned by an effect')

report('checks')
