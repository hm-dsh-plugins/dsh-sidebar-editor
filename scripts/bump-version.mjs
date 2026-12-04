/**
 * Move the package version to today's dated form.
 *
 * The version is `yyyy.M.d-x`, where `x` counts the releases shipped that day:
 * the first release of 2026-11-21 is `2026.11.21-1`, the next one
 * `2026.11.21-2`, the first of 2026-12-05 is `2026.12.5-1`, and the first
 * release of the following day starts over at `-1`. A version that already
 * carries today's date is incremented; anything else — an older date, or a
 * version from before this scheme — starts that day's count at 1.
 *
 * Month and day carry no leading zero on purpose: semver forbids one in any of
 * the three integer fields, so `2026.12.05-1` is not a valid version to begin
 * with and the plugin index cannot parse it.
 *
 * Run by hand before a release (`npm run bump`), never from `build`: rebuilding
 * is not shipping, and a build that rewrote `package.json` would leave every
 * working tree dirty and burn a number on every local `npm run build`.
 *
 * The date is local, not UTC: the count belongs to the day the person shipping
 * is living in.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This script's own package root, used when no other directory is named. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The dated version shape this script maintains; a padded month is still read. */
const DATED = /^(\d{4})\.(\d{1,2})\.(\d{1,2})-(\d+)$/

/**
 * The day an instant falls on, in the local time zone.
 * @param {Date} [now] - the instant; defaults to now.
 * @returns {string} `yyyy.M.d`, with no leading zeros.
 */
export function today(now = new Date()) {
  return `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`
}

/**
 * The version that follows `current` on `day`.
 * @param {string} current - the version now in the manifest.
 * @param {string} day - today, as `today()` returns it.
 * @returns {string} the next version.
 */
export function nextVersion(current, day) {
  const matched = DATED.exec(current)
  // A version written before the zeros were dropped — `2026.12.05-3` — names the
  // same day, so it is normalized before the comparison rather than treated as
  // an older release.
  const named = matched === null ? '' : `${Number(matched[1])}.${Number(matched[2])}.${Number(matched[3])}`
  const build = named === day ? Number(matched[4]) + 1 : 1
  return `${day}-${build}`
}

/**
 * Bump one package's version, manifest and lock file together.
 *
 * Both files are read and parsed before either is written: an unreadable lock
 * file must fail without leaving the manifest one build ahead — the number would
 * be spent, and `npm ci` would refuse the mismatch.
 * @param {string} [root] - the package directory; defaults to this script's.
 * @returns {Promise<string>} the new version.
 */
export async function bumpVersion(root = ROOT) {
  const manifestPath = join(root, 'package.json')
  const lockPath = join(root, 'package-lock.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const lock = JSON.parse(await readFile(lockPath, 'utf8'))
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error(`${manifestPath} has no version to bump.`)
  }
  const version = nextVersion(manifest.version, today())
  manifest.version = version
  // The lock file states the package's own version twice, and a lock that
  // disagrees with its manifest makes `npm ci` refuse to run.
  lock.version = version
  if (lock.packages?.[''] !== undefined) lock.packages[''].version = version
  // The manifest is written last: it is the file every other tool reads, so a
  // failure while writing the lock has to leave it on the old version rather
  // than half a release ahead with a number already spent.
  await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8')
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return version
}

// Only when run as a program: importing this module must not rewrite anything.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await bumpVersion())
}
