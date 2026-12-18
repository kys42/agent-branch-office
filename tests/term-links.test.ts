import test from 'node:test';
import assert from 'node:assert/strict';
import { automountPath, fileLink } from '../src/shared/links.js';
import { linksInText, termLinkTarget } from '../src/shared/term-links.js';

test('a terminal link opens a web page or a local file, nothing else', () => {
  assert.deepEqual(termLinkTarget('https://example.com/a?b=1'), {
    kind: 'web',
    url: 'https://example.com/a?b=1',
  });
  assert.deepEqual(termLinkTarget('file:///Users/me/out/%EB%A6%AC%ED%8F%AC%ED%8A%B8.html'), {
    kind: 'file',
    path: '/Users/me/out/리포트.html',
  });
  assert.deepEqual(termLinkTarget('file://localhost/tmp/x.html'), {
    kind: 'file',
    path: '/tmp/x.html',
  });
  assert.deepEqual(termLinkTarget('/Users/me/report.html'), {
    kind: 'file',
    path: '/Users/me/report.html',
  });
  assert.deepEqual(termLinkTarget('~/notes/today.md'), { kind: 'file', path: '~/notes/today.md' });
  // A compiler-style position is not part of the file name.
  assert.deepEqual(termLinkTarget('/repo/src/App.tsx:12:5'), {
    kind: 'file',
    path: '/repo/src/App.tsx',
  });
  // A position after a file: URL too.
  assert.deepEqual(termLinkTarget('file:///Users/me/app.mjs:12:5'), {
    kind: 'file',
    path: '/Users/me/app.mjs',
  });
  // file://<host>/…: only main knows this computer's name, so the URL goes on as it is.
  assert.deepEqual(termLinkTarget('file://My-Mac.local/Users/me/x.html:3'), {
    kind: 'file',
    path: 'file://My-Mac.local/Users/me/x.html',
  });
  for (const raw of [
    'file:///net/host/share/x.html',
    'file://evil host/x',
    '/Network/Servers/x/y.html',
    'codex://threads/1',
    'vscode://file/Users/me/x.ts',
    'javascript:alert(1)',
    'mailto:a@b.c',
    'https://user:pw@example.com',
    '//server/share/x.html',
    'relative/path.html',
    '',
    undefined,
  ])
    assert.equal(termLinkTarget(raw), null, String(raw));
});

const texts = (line: string) => linksInText(line).map((p) => p.text);

test('file paths in terminal text, with the sentence around them left out', () => {
  assert.deepEqual(texts('HTML 리포트: /Users/me/out/report.html 를 열어 보세요.'), [
    '/Users/me/out/report.html',
  ]);
  assert.deepEqual(texts('저장했습니다(/Users/me/검수 보고서.md).'), ['/Users/me/검수']);
  assert.deepEqual(texts('see (/tmp/a/b.html), then ~/x/y.md.'), ['/tmp/a/b.html', '~/x/y.md']);
  assert.deepEqual(texts('“/Users/me/a.html”'), ['/Users/me/a.html']);
  assert.deepEqual(texts('경로:/Users/me/a.html。'), ['/Users/me/a.html']);
  assert.deepEqual(texts('open file:///Users/me/a.html now'), ['file:///Users/me/a.html']);
  assert.deepEqual(texts('/repo/src/App.tsx:12:5 error'), ['/repo/src/App.tsx:12:5']);
  // A bracket that belongs to the path stays.
  assert.deepEqual(texts('/tmp/run(1)/x.log'), ['/tmp/run(1)/x.log']);
  const [found] = linksInText('→ /tmp/a/b.html');
  assert.equal(found?.start, 2);
  assert.equal(found?.end, 2 + '/tmp/a/b.html'.length);
});

test('words, slash commands and fractions are not links', () => {
  for (const line of [
    '보고서/초안/최종',
    'and/or 1/2 2026/12/18',
    '/model /status /compact',
    './src/app.ts ../x/y',
    'a//b/c',
    '/tmp/',
    'C:\\Users\\me',
  ])
    assert.deepEqual(texts(line), [], line);
});

test('a file: URL naming this computer by its host name is local; others and automounts are not', () => {
  assert.equal(fileLink('file://My-Mac.local/Users/me/x.html', 'my-mac.local'), '/Users/me/x.html');
  assert.equal(fileLink('file://My-Mac/Users/me/x.html', 'My-Mac.local'), '/Users/me/x.html');
  assert.equal(fileLink('file://other/Users/me/x.html', 'My-Mac.local'), null);
  assert.equal(fileLink('file://My-Mac.local/Users/me/x.html'), null);
  for (const raw of ['/net/host/x.md', '/NET/host', '/Network/Servers/a.md', 'file:///net/h/x.md'])
    assert.equal(fileLink(raw), null, raw);
  assert.equal(fileLink('/network-notes/x.md'), '/network-notes/x.md');
  assert.equal(automountPath('/Users/me/net/x'), false);
});

test('web addresses in terminal text, and paths only where files can open', () => {
  assert.deepEqual(texts('see https://example.com/a/b, (https://en.wikipedia.org/wiki/A_(b)).'), [
    'https://example.com/a/b',
    'https://en.wikipedia.org/wiki/A_(b)',
  ]);
  assert.deepEqual(texts('xhttps://example.com javascript:alert(1) codex://t/1'), []);
  assert.deepEqual(
    linksInText('/Users/me/a.html https://example.com', { files: false }).map((l) => l.text),
    ['https://example.com'],
  );
});

test('trailing punctuation is trimmed in one pass, and an endless link is left as text', () => {
  const started = performance.now();
  assert.deepEqual(texts(`/a/b${'.'.repeat(1000)}${')'.repeat(1000)}`), ['/a/b']);
  assert.deepEqual(texts(`/a/${'b'.repeat(5000)}`), []);
  assert.ok(performance.now() - started < 100, `${performance.now() - started}ms`);
});
