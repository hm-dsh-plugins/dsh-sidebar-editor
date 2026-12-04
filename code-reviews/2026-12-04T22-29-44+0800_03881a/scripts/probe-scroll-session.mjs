/**
 * Probe: `visibleSession()` against the Sidebar's real DOM shape.
 *
 * Upstream writes `data-sidebar-right-session` twice per conversation
 * (`ui-sidebar-right/src/client/shell/RightbarRoot.tsx:22` on the outer
 * container that takes `hidden`, and `SidebarRight.tsx:350` on the panel inside
 * it, which never does), and `SidebarSessionViews.publish()` keeps every
 * retained conversation in document order. This probe reproduces that shape,
 * puts the active conversation second, and checks that:
 *
 *   1. the remembered offset belongs to the active conversation;
 *   2. switching conversations clears it.
 *
 * Run: node "code-reviews/2026-12-04T22-29-44+0800_03881a/scripts/probe-scroll-session.mjs"
 */

import { JSDOM } from 'jsdom'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.MutationObserver = dom.window.MutationObserver

const { watchScrollMemory, rememberScroll, recallScroll } = await import(
  pathToFileURL(join(root, 'src', 'client', 'scroll-memory.js')).href
)
const dispose = watchScrollMemory()

/** One conversation, exactly as the Sidebar draws it: wrapper + panel. */
function addSession(id) {
  const wrapper = document.createElement('div')
  wrapper.dataset.sidebarRightSession = id
  const panel = document.createElement('div')
  panel.dataset.sidebarRightSession = id
  wrapper.append(panel)
  document.body.append(wrapper)
  return { wrapper, panel }
}

// "a" sorts first, so the active conversation ("b") is not the first match.
const a = addSession('session-a')
const b = addSession('session-b')
a.wrapper.hidden = true
b.wrapper.hidden = false

console.log('matches in document order:')
for (const node of document.querySelectorAll('[data-sidebar-right-session]')) {
  const outer = node.parentElement?.closest('[data-sidebar-right-session]') == null
  console.log(`  ${node.dataset.sidebarRightSession.padEnd(9)} outer=${String(outer).padEnd(5)} hidden=${String(node.hidden).padEnd(5)}`)
}

rememberScroll('session-b', 'notes.txt', 240)
console.log('\nrecall in the active conversation        :', recallScroll('session-b', 'notes.txt'), '(expected 240)')

// Switch: the active wrapper becomes hidden and the retained one becomes active.
a.wrapper.hidden = false
b.wrapper.hidden = true
console.log('recall after switching conversation     :', recallScroll('session-a', 'notes.txt'), '(expected undefined)')

// ...and the old conversation's entry is gone too.
a.wrapper.hidden = true
b.wrapper.hidden = false
console.log('recall back in the original conversation:', recallScroll('session-b', 'notes.txt'), '(expected undefined)')

dispose()