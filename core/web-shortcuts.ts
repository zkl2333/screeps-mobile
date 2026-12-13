export const MAX_WEB_SHORTCUTS = 15;
export const MAX_SHORTCUT_TITLE_LENGTH = 40;
export const MAX_SHORTCUT_URL_LENGTH = 512;

export type WebShortcut = {id: string; title: string; url: string};
export type ShortcutInput = {title?: string; url: string};
type UrlError = 'empty_url' | 'url_too_long' | 'unsupported_protocol' | 'invalid_url';
export type ShortcutError = UrlError | 'limit_reached' | 'not_found';
type Change = {ok: true; items: WebShortcut[]} | {ok: false; reason: ShortcutError};

export function normalizeWebShortcutUrl(
  rawUrl: string,
): {ok: true; url: string; host: string} | {ok: false; reason: UrlError} {
  const raw = rawUrl.trim();
  if (!raw) return {ok: false, reason: 'empty_url'};
  if (raw.length > MAX_SHORTCUT_URL_LENGTH) return {ok: false, reason: 'url_too_long'};

  const http = /^https?:\/\//i.test(raw);
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(raw);
  if (
    !http &&
    scheme &&
    (!/^[^:/?#]+:\d+(?:[/?#]|$)/.test(raw) ||
      /^(javascript|data|file|mailto|about|http|https)$/i.test(scheme[1]))
  ) {
    return {ok: false, reason: 'unsupported_protocol'};
  }
  const candidate = http ? raw : 'https://' + raw;
  if (/\s|\\/.test(raw) || !/^https?:\/\/[^/?#]/i.test(candidate)) {
    return {ok: false, reason: 'invalid_url'};
  }
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname) return {ok: false, reason: 'invalid_url'};
    const url = parsed.toString();
    if (url.length > MAX_SHORTCUT_URL_LENGTH) return {ok: false, reason: 'url_too_long'};
    return {ok: true, url, host: parsed.host};
  } catch {
    return {ok: false, reason: 'invalid_url'};
  }
}

export function resolveWebShortcutTitle(rawTitle: string, fallbackHost: string) {
  return (rawTitle.trim().replace(/\s*[\r\n]+\s*/g, ' ') || fallbackHost)
    .slice(0, MAX_SHORTCUT_TITLE_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
}

function put(list: WebShortcut[], id: string, input: ShortcutInput, index: number): Change {
  const result = normalizeWebShortcutUrl(input.url);
  if (!result.ok) return result;
  const items = list.slice();
  items[index] = {
    id,
    title: resolveWebShortcutTitle(input.title ?? '', result.host),
    url: result.url,
  };
  return {ok: true, items};
}

export function addWebShortcut(
  list: WebShortcut[],
  input: ShortcutInput,
  idFactory = () => Math.random().toString(36).slice(2, 11),
): Change {
  if (list.length >= MAX_WEB_SHORTCUTS) return {ok: false, reason: 'limit_reached'};
  const base = idFactory().trim().slice(0, 48) || 'w';
  let id = base;
  for (let i = 1; list.some(item => item.id === id); i++) id = base + i;
  return put(list, id, input, list.length);
}

export function updateWebShortcut(list: WebShortcut[], id: string, input: ShortcutInput): Change {
  const index = list.findIndex(item => item.id === id);
  return index < 0 ? {ok: false, reason: 'not_found'} : put(list, id, input, index);
}

export function removeWebShortcut(list: WebShortcut[], id: string) {
  return list.filter(item => item.id !== id);
}

export function moveWebShortcut(list: WebShortcut[], id: string, direction: 'up' | 'down') {
  const index = list.findIndex(item => item.id === id);
  const next = index + (direction === 'up' ? -1 : 1);
  if (index < 0 || !list[next]) return list;
  const items = list.slice();
  [items[index], items[next]] = [items[next], items[index]];
  return items;
}

export function resolveActiveWebShortcut(list: WebShortcut[], targetId?: string | null) {
  return list.find(item => item.id === targetId) ?? list[0] ?? null;
}

export function serializeWebShortcuts(list: WebShortcut[]) {
  return JSON.stringify({v: 1, items: list.map(({id, title: t, url: u}) => ({id, t, u}))});
}

export function deserializeWebShortcuts(raw: string | null | undefined): WebShortcut[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (data?.v !== 1 || !Array.isArray(data.items)) return [];
    const list: WebShortcut[] = [];
    for (const entry of data.items) {
      const {id, t, u} = entry ?? {};
      if (
        typeof id !== 'string' ||
        !id.trim() ||
        id.length > 64 ||
        list.some(item => item.id === id) ||
        typeof t !== 'string' ||
        t.length > MAX_SHORTCUT_TITLE_LENGTH ||
        typeof u !== 'string' ||
        !/^https?:\/\//i.test(u)
      )
        continue;
      const result = normalizeWebShortcutUrl(u);
      if (!result.ok) continue;
      list.push({id, title: resolveWebShortcutTitle(t, result.host), url: result.url});
      if (list.length === MAX_WEB_SHORTCUTS) break;
    }
    return list;
  } catch {
    return [];
  }
}

// Keep complete records together so each SecureStore value can be decoded independently.
export function partitionWebShortcuts(list: WebShortcut[], byteLength: (text: string) => number) {
  const parts: string[] = [];
  let group: WebShortcut[] = [];
  for (const item of list) {
    if (group.length && byteLength(serializeWebShortcuts([...group, item])) > 2048) {
      parts.push(serializeWebShortcuts(group));
      group = [];
    }
    group.push(item);
  }
  return [...parts, serializeWebShortcuts(group)];
}
