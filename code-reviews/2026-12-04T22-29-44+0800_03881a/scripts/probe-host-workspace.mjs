/**
 * Probe: the host route after the workspace fence was removed (`d643075`).
 *
 * Checks the behaviours the reviewed commit and the README now promise, plus
 * the boundaries the fence used to cover:
 *
 *   1. an absolute path outside the session workspace reads and writes;
 *   2. `..` climbs out as ordinary path arithmetic;
 *   3. a session whose workspace directory no longer exists cannot open an
 *      absolute path, although resolving one needs no workspace at all;
 *   4. writing to a directory reports 500 instead of the documented 404;
 *   5. `sessionPersistence.stat` throwing escapes the JSON error contract;
 *   6. a wrong-case absolute path resolves to the file that exists.
 *
 * Uses only temporary directories; removes them on the way out.
 * Run: node "code-reviews/2026-12-04T22-29-44+0800_03881a/scripts/probe-host-workspace.mjs"
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const { handle } = await import(pathToFileURL(join(root, 'lib', 'host', 'route.js')).href)

const workspace = await mkdtemp(join(tmpdir(), 'dsh-editor-probe-ws-'))
const outside = await mkdtemp(join(tmpdir(), 'dsh-editor-probe-out-'))
const routes = new Map()

/** A persistence backend that knows exactly one session (`session-2`). */
function makePersistence(stat) {
  return { stat }
}

/** The context shape the plugin's `apply` expects. */
function makeCtx({ sessions, persistence }) {
  return {
    effect(callback) {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    get: (name) => (name === 'sessionPersistence' ? persistence : undefined),
    sessions: { get: sessions },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return async () => routes.delete(route.path)
        },
      },
    },
  }
}

const ctx = makeCtx({
  sessions: (id) => (id === 'session-1' ? { header: { cwd: workspace } } : undefined),
  persistence: makePersistence(async () => undefined),
})
host.apply(ctx)
const route = routes.get('/api/plugins/dsh-sidebar-editor')

/** POST one action through the registered route. */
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
  return { status: response.status, code: decoded?.code, body: decoded }
}

try {
  console.log('\n1. absolute path outside the workspace')
  await writeFile(join(outside, 'far.txt'), 'far away\n')
  let result = await call('read', { sessionId: 'session-1', path: join(outside, 'far.txt') })
  console.log('   read  ->', result.status, JSON.stringify(result.body?.text))
  result = await call('write', { sessionId: 'session-1', path: join(outside, 'written.txt'), text: 'written\n' })
  console.log('   write ->', result.status, 'disk:', JSON.stringify(await readFile(join(outside, 'written.txt'), 'utf8')))

  console.log('\n2. a traversal that climbs out')
  await writeFile(join(dirname(workspace), 'probe-climb.txt'), 'climbed\n')
  result = await call('read', { sessionId: 'session-1', path: join('..', 'probe-climb.txt') })
  console.log('   read  ->', result.status, JSON.stringify(result.body?.text))
  await rm(join(dirname(workspace), 'probe-climb.txt'), { force: true })

  console.log('\n3. a session whose workspace no longer exists')
  const doomed = await mkdtemp(join(tmpdir(), 'dsh-editor-probe-gone-'))
  await rm(doomed, { recursive: true, force: true })
  const goneCtx = makeCtx({
    sessions: (id) => (id === 'gone' ? { header: { cwd: doomed } } : undefined),
    persistence: makePersistence(async () => undefined),
  })
  host.apply(goneCtx)
  const goneRoute = routes.get('/api/plugins/dsh-sidebar-editor')
  const goneRequest = new Request('http://127.0.0.1/api/plugins/dsh-sidebar-editor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'read', sessionId: 'gone', path: join(outside, 'far.txt') }),
  })
  const goneResponse = await goneRoute.fetch(goneRequest)
  console.log('   absolute read ->', goneResponse.status, JSON.stringify(await goneResponse.json()))

  console.log('\n4. writing to a directory')
  await mkdir(join(outside, 'a-directory'), { recursive: true })
  result = await call('write', { sessionId: 'session-1', path: join(outside, 'a-directory'), text: 'x\n' })
  console.log('   write ->', result.status, result.code)
  result = await call('read', { sessionId: 'session-1', path: join(outside, 'a-directory') })
  console.log('   read  ->', result.status, result.code)

  console.log('\n5. a failing sessionPersistence.stat')
  const brokenCtx = makeCtx({
    sessions: () => undefined,
    persistence: makePersistence(async () => { throw Object.assign(new Error('EIO: i/o error, stat'), { code: 'EIO' }) }),
  })
  host.apply(brokenCtx)
  const brokenRoute = routes.get('/api/plugins/dsh-sidebar-editor')
  const brokenRequest = new Request('http://127.0.0.1/api/plugins/dsh-sidebar-editor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'read', sessionId: 'any', path: 'x.txt' }),
  })
  try {
    const response = await brokenRoute.fetch(brokenRequest)
    console.log('   resolved ->', response.status, JSON.stringify(await response.json()))
  } catch (error) {
    console.log('   the handler rejected instead of answering:', error?.constructor?.name, error?.message)
  }

  // The same call one level down, to show where the rejection starts.
  try {
    const response = await handle(brokenCtx, brokenRequest.clone())
    console.log('   handle() resolved ->', response.status)
  } catch (error) {
    console.log('   handle() rejected:', error?.message)
  }

  console.log('\n6. a wrong-case absolute path')
  await writeFile(join(outside, 'case-name.txt'), 'case\n')
  const shouted = join(outside.replace(/[a-z]/g, (c) => c.toUpperCase()), 'CASE-NAME.TXT')
  result = await call('read', { sessionId: 'session-1', path: shouted })
  console.log('   read  ->', result.status, 'absolutePath:', result.body?.absolutePath ?? result.body?.code)
} finally {
  await rm(workspace, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
}