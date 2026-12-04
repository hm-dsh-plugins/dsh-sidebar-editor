/**
 * Line endings, as the file has them and as the editor writes them.
 *
 * CodeMirror stores a document as lines either way, so a save has to decide what
 * to put between them. That decision belongs to the file, not to the platform:
 * a CRLF file edited on Windows and saved must still be CRLF, and opening a
 * file must not silently normalize it.
 */

export const LF = '\n'
export const CRLF = '\r\n'
export const CR = '\r'

/** The separators CodeMirror itself splits a string document on. */
export const LINE_BREAK = /\r\n?|\n/

/**
 * The line ending a file is written back with.
 *
 * Detection is by majority, which keeps a file with one stray ending from
 * flipping the whole document. All three separators CodeMirror recognizes are
 * candidates: a file that uses only `\r` is not a file without line endings, and
 * calling it LF would rewrite every one of its separators on the first save.
 * @param {string} text - the file as read from disk.
 * @returns {string} `'\r\n'`, `'\r'`, or `'\n'` — whichever dominates.
 */
export function detectLineEnding(text) {
  let crlf = 0
  let lf = 0
  let cr = 0
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at)
    if (unit === 13) {
      if (text.charCodeAt(at + 1) === 10) {
        crlf += 1
        at += 1
      } else {
        cr += 1
      }
    } else if (unit === 10) {
      lf += 1
    }
  }
  // Only a strict majority selects CRLF or CR. On any tie — including CRLF
  // against CR, which is what a file joining an old CR section with a CRLF one
  // looks like — the answer stays LF, the default this file had before CR was
  // counted at all. Rewriting such a file into either of the two would be a
  // silent byte change made on a guess.
  if (crlf > lf && crlf > cr) return CRLF
  if (cr > lf && cr > crlf) return CR
  return LF
}

/**
 * The other ending, for the toggle's tooltip and its next value.
 *
 * The control only cycles LF and CRLF. CR is what a CR-only file arrives with,
 * and one click moves it to LF — after which the usual two-way toggle takes
 * over. Keeping CR on the cycle would put a CR-only file one careless click away
 * from every file edited from here on.
 * @param {string} ending - the current ending.
 * @returns {string} the alternative.
 */
export function otherEnding(ending) {
  if (ending === CR) return LF
  return ending === CRLF ? LF : CRLF
}

/**
 * How an ending is written in the interface.
 * @param {string} ending - the ending.
 * @returns {'CRLF' | 'LF' | 'CR'} the label.
 */
export function endingLabel(ending) {
  if (ending === CRLF) return 'CRLF'
  if (ending === CR) return 'CR'
  return 'LF'
}
