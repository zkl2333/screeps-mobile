import assert from 'node:assert/strict';
import test from 'node:test';
import {
  partitionWebShortcuts,
  addWebShortcut,
  deserializeWebShortcuts,
  MAX_SHORTCUT_TITLE_LENGTH,
  MAX_SHORTCUT_URL_LENGTH,
  MAX_WEB_SHORTCUTS,
  moveWebShortcut,
  normalizeWebShortcutUrl,
  removeWebShortcut,
  resolveActiveWebShortcut,
  resolveWebShortcutTitle,
  serializeWebShortcuts,
  updateWebShortcut,
} from '../web-shortcuts.ts';

test('preserves protocol, port, query flags and hash routes', () => {
  for (const [input, url] of [
    [
      ' HTTPS://grafana.example.com/d/1?orgId=1&kiosk#/dashboard ',
      'https://grafana.example.com/d/1?orgId=1&kiosk#/dashboard',
    ],
    ['http://192.168.1.10:3000/a?x=%23#b', 'http://192.168.1.10:3000/a?x=%23#b'],
    ['example.com/d/1', 'https://example.com/d/1'],
    ['localhost:3000/d/abc', 'https://localhost:3000/d/abc'],
    ['192.168.1.10:3000', 'https://192.168.1.10:3000/'],
  ]) {
    assert.deepEqual(normalizeWebShortcutUrl(input), {ok: true, url, host: new URL(url).host});
  }
});

test('rejects non-web schemes, bad hosts, empty and oversized URLs', () => {
  for (const input of [
    'javascript:alert(1)',
    'file:///a',
    'data:text/plain,a',
    'mailto:a',
    'about:blank',
    'ftp://example.com',
  ]) {
    assert.deepEqual(normalizeWebShortcutUrl(input), {ok: false, reason: 'unsupported_protocol'});
  }
  for (const input of ['https://', 'https:///a', 'bad host', 'localhost:99999']) {
    assert.deepEqual(normalizeWebShortcutUrl(input), {ok: false, reason: 'invalid_url'});
  }
  assert.deepEqual(normalizeWebShortcutUrl('  '), {ok: false, reason: 'empty_url'});
  for (const size of [MAX_SHORTCUT_URL_LENGTH, MAX_SHORTCUT_URL_LENGTH - 14]) {
    assert.deepEqual(normalizeWebShortcutUrl('example.com/' + 'x'.repeat(size)), {
      ok: false,
      reason: 'url_too_long',
    });
  }
});

test('normalizes names and clips both custom and fallback titles', () => {
  assert.equal(resolveWebShortcutTitle('  A\n\n B ', 'host'), 'A B');
  const long = 'a'.repeat(MAX_SHORTCUT_TITLE_LENGTH);
  assert.equal(resolveWebShortcutTitle(long + 'b', ''), long);
  assert.equal(resolveWebShortcutTitle(' ', long + 'b'), long);
});

const a = {id: 'a', title: 'A', url: 'https://example.com/'};
const b = {id: 'b', title: 'B', url: 'https://example.com/b'};
test('adds unique shortcuts, edits in place and respects capacity', () => {
  const added = addWebShortcut([a], {url: 'localhost:3000'}, () => 'a');
  assert.ok(added.ok);
  assert.notEqual(added.items[1].id, a.id);
  assert.equal(added.items[1].title, 'localhost:3000');
  assert.deepEqual(updateWebShortcut([a, b], 'a', {title: ' New ', url: 'example.com/c'}), {
    ok: true,
    items: [{...a, title: 'New', url: 'https://example.com/c'}, b],
  });
  assert.equal(updateWebShortcut([a], 'a', {url: 'file:///a'}).ok, false);
  assert.deepEqual(addWebShortcut(Array(MAX_WEB_SHORTCUTS).fill(a), b), {
    ok: false,
    reason: 'limit_reached',
  });
});

test('moves without mutating, deletes and resolves fallback selection', () => {
  const list = [a, b];
  assert.deepEqual(moveWebShortcut(list, 'b', 'up'), [b, a]);
  assert.deepEqual(moveWebShortcut(list, 'a', 'down'), [b, a]);
  assert.equal(moveWebShortcut(list, 'a', 'up'), list);
  assert.equal(moveWebShortcut(list, 'b', 'down'), list);
  assert.deepEqual(removeWebShortcut(list, 'a'), [b]);
  assert.equal(resolveActiveWebShortcut(list, 'b'), b);
  assert.equal(resolveActiveWebShortcut(list, 'missing'), a);
  assert.equal(resolveActiveWebShortcut(list), a);
  assert.equal(resolveActiveWebShortcut([], 'a'), null);
});

test('round trips order and ignores malformed, duplicate and unsafe entries', () => {
  assert.deepEqual(deserializeWebShortcuts(serializeWebShortcuts([b, a])), [b, a]);
  for (const raw of [undefined, null, '{', 'null', '{}', '{"v":1,"items":false}']) {
    assert.deepEqual(deserializeWebShortcuts(raw), []);
  }
  const valid = {id: a.id, t: a.title, u: a.url};
  const items = [
    null,
    {},
    {...valid, id: 123},
    {...valid, t: 42},
    {...valid, u: 'data:,x'},
    {...valid, t: 'x'.repeat(100)},
    {...valid, u: a.url + 'a'.repeat(600)},
    valid,
    valid,
  ];
  assert.deepEqual(deserializeWebShortcuts(JSON.stringify({v: 1, items})), [a]);
});

test('partitions long multilingual records within the byte budget without losing order', () => {
  const list = Array.from({length: MAX_WEB_SHORTCUTS}, (_, i) => ({
    id: String(i),
    title: '监'.repeat(40),
    url: a.url + 'x'.repeat(480),
  }));
  const parts = partitionWebShortcuts(list, text => Buffer.byteLength(text));
  assert.ok(parts.every(part => Buffer.byteLength(part) <= 2048));
  assert.deepEqual(parts.flatMap(deserializeWebShortcuts), list);
});
