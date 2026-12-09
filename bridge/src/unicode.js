// Unicode character classes that work on every Node.js build.
// On a PC or in Termux the regular-expression escapes \p{L}, \p{N} and \p{M} are used. The Node.js inside the Android app (nodejs-mobile)
// has no ICU, so there those escapes are a SyntaxError; the same sets then come from the tables in unicode-tables.js
// (generated with scripts/gen-unicode-tables.mjs). Either way a class matches the same characters as the original \p{...} version.
// Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
import { TABLES } from './unicode-tables.js';

/** True when this Node.js knows the regular-expression escapes \p{...} (it has ICU). */
export function hasPropertyEscapes() {
  try {
    new RegExp('^\\p{L}$', 'u');
    return true;
  } catch {
    return false;
  }
}

// TYSC_NO_UNICODE_PROPERTIES=1 forces the tables (used by the tests to run the Android code path on a PC)
const NATIVE = hasPropertyEscapes() && process.env.TYSC_NO_UNICODE_PROPERTIES !== '1';

/** True when the \p{...} escapes are used, false when the tables are used. */
export const usesPropertyEscapes = NATIVE;

/**
 * Content of a character class (without the brackets) for a RegExp with the "u" flag.
 * @param {string[]} names Unicode general categories: "L", "N", "M"
 * @param {boolean} [native] false = always use the tables (for tests)
 * @returns {string}
 */
export function uclass(names, native = NATIVE) {
  let out = '';
  for (const name of names) {
    if (native) {
      out += `\\p{${name}}`;
      continue;
    }
    const table = TABLES[name];
    if (!table) throw new Error(`no table for the Unicode category ${name}`);
    for (let i = 0; i < table.length; i += 2) {
      const a = table[i];
      const b = table[i + 1];
      out += a === b ? `\\u{${a.toString(16)}}` : `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`;
    }
  }
  return out;
}
