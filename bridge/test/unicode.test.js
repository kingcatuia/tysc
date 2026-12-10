import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { TABLES, UNICODE_VERSION } from '../src/unicode-tables.js';
import { hasPropertyEscapes, uclass } from '../src/unicode.js';

// The Node.js of the Android app has no ICU, so \p{L} \p{N} \p{M} must not be needed to load the Bridge (src/unicode.js).

test('the tables describe the same characters as \\p{L}, \\p{N} and \\p{M}', { skip: !hasPropertyEscapes() && 'this Node.js has no ICU' }, () => {
  const sameVersion = process.versions.unicode === UNICODE_VERSION;
  for (const name of ['L', 'N', 'M']) {
    const native = new RegExp(`^\\p{${name}}$`, 'u');
    const table = new RegExp(`^[${uclass([name], false)}]$`, 'u');
    let missing = 0;
    let extra = 0;
    // planes 0-3 and the tags / variation selectors of plane 14 hold every letter, number and mark; the other planes hold none
    for (let cp = 0; cp <= 0xe01ef; cp++) {
      if ((cp >= 0xd800 && cp <= 0xdfff) || (cp >= 0x40000 && cp < 0xe0000)) continue;
      const ch = String.fromCodePoint(cp);
      const a = native.test(ch);
      const b = table.test(ch);
      if (a && !b) missing++;
      if (!a && b) extra++;
    }
    assert.equal(missing, 0, `${name}: characters known to this Node.js are missing in the table`);
    // an older Node.js knows fewer (newer) characters than the table, never more
    if (sameVersion) assert.equal(extra, 0, `${name}: the table has characters that this Node.js does not have`);
    else assert.ok(extra < 20000, `${name}: ${extra} characters only in the table`);
  }
});

test('the table classes accept letters and digits of many scripts and reject the rest', () => {
  const letters = new RegExp(`^[${uclass(['L', 'N'], false)}]+$`, 'u');
  for (const s of ['abc', 'Việt Nam'.replace(' ', ''), 'ç', 'Ελληνικά', 'кириллица', '日本語', '한국어', 'العربية', '\u0939\u0928\u0926', '١٢٣', '𠀀', '42']) {
    assert.ok(letters.test(s), `should match: ${s}`);
  }
  for (const s of ['a b', 'a/b', 'a.b', '😀', '$', '']) assert.ok(!letters.test(s), `should not match: ${JSON.stringify(s)}`);
  const marks = new RegExp(`^[${uclass(['M'], false)}]$`, 'u');
  assert.ok(marks.test('́') && marks.test('̣') && marks.test('ि'));
  assert.ok(!marks.test('a') && !marks.test('1') && !marks.test(' '));
});

test('every table is sorted, non-overlapping and covers the BMP basics', () => {
  for (const [name, t] of Object.entries(TABLES)) {
    assert.equal(t.length % 2, 0, name);
    for (let i = 0; i < t.length; i += 2) {
      assert.ok(t[i] <= t[i + 1], `${name}: range ${i / 2}`);
      if (i > 0) assert.ok(t[i] > t[i - 1] + 1, `${name}: range ${i / 2} touches the previous one`);
    }
  }
  assert.ok(TABLES.L.length > 1000 && TABLES.N.length > 200 && TABLES.M.length > 500);
});

test('the Bridge modules load and behave the same when the tables are used (Android code path)', () => {
  const code = `
    import { sanitiseText } from ${JSON.stringify(new URL('../src/protocol.js', import.meta.url).href)};
    import { usesPropertyEscapes } from ${JSON.stringify(new URL('../src/unicode.js', import.meta.url).href)};
    import { parseYouTubeSource } from ${JSON.stringify(new URL('../src/platforms/youtube.js', import.meta.url).href)};
    const out = {
      tables: usesPropertyEscapes === false,
      mark: sanitiseText('Vie\\u0323\\u0302t', 40).text,
      handle: parseYouTubeSource('@tiếng-việt.official'),
      legacy: parseYouTubeSource('https://www.youtube.com/c/Kênh_Việt'),
      bad: parseYouTubeSource('@a b/c'),
    };
    console.log(JSON.stringify(out));
  `;
  const run = (env) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, ...env }, encoding: 'utf8' }));
  const viaTables = run({ TYSC_NO_UNICODE_PROPERTIES: '1' });
  assert.equal(viaTables.tables, true);
  const normal = run({ TYSC_NO_UNICODE_PROPERTIES: '' });
  assert.deepEqual({ ...viaTables, tables: 0 }, { ...normal, tables: 0 }, 'the table path gives the same results');
});
