import type {OfficialBadgeParams} from './badge.ts';
import {t, type SupportedLocale} from './i18n/index.ts';
import type {
  ScreepsMessageIndexResponse,
  ScreepsMessageListResponse,
  ScreepsMessageRaw,
} from './screeps-api.ts';

export type MessageDirection = 'in' | 'out';

export interface MessageThreadSummary {
  id: string;
  respondentId: string;
  username: string;
  badge: OfficialBadgeParams | null;
  lastText: string;
  lastDate: string;
  lastTimestamp: number;
  lastDirection: MessageDirection;
  lastMessageId: string;
  unread: boolean;
}

export interface ChatMessageItem {
  id: string;
  text: string;
  date: string;
  timestamp: number;
  direction: MessageDirection;
  unread: boolean;
}

export type ChatTimelineItem =
  | {
      kind: 'divider';
      id: string;
      label: string;
      timestamp: number;
    }
  | {
      kind: 'message';
      id: string;
      message: ChatMessageItem;
    };

function resolveMessageDirection(raw: ScreepsMessageRaw, currentUserId?: string | null): MessageDirection {
  if (raw.type === 'out' || raw.type === 1) return 'out';
  if (raw.type === 'in' || raw.type === 0) return 'in';
  if (currentUserId && raw.user && raw.user === currentUserId) return 'out';
  return 'in';
}

function parseTimestamp(dateStr: string | undefined): number {
  if (!dateStr) return 0;
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? ms : 0;
}

export function normalizeMessageIndex(
  payload: ScreepsMessageIndexResponse | null | undefined,
  currentUserId?: string | null,
): {
  threads: MessageThreadSummary[];
  totalUnread: number;
} {
  const rawItems = payload?.messages ?? [];
  const users = payload?.users ?? {};
  const byRespondent = new Map<string, MessageThreadSummary>();

  for (const item of rawItems) {
    const msg = item?.message;
    if (!msg) continue;

    const respondentId = String(
      msg.respondent || (msg.user && msg.user !== currentUserId ? msg.user : item._id) || item._id || '',
    ).trim();
    if (!respondentId) continue;

    const direction = resolveMessageDirection(msg, currentUserId);
    const timestamp = parseTimestamp(msg.date);
    const userMeta = users[respondentId];
    const unread = Boolean(msg.unread) && direction === 'in';

    const existing = byRespondent.get(respondentId);
    if (existing && existing.lastTimestamp > timestamp) {
      continue;
    }

    byRespondent.set(respondentId, {
      id: String(item._id || respondentId),
      respondentId,
      username: String(userMeta?.username || respondentId),
      badge: userMeta?.badge && typeof userMeta.badge === 'object' ? userMeta.badge : null,
      lastText: String(msg.text ?? ''),
      lastDate: String(msg.date ?? ''),
      lastTimestamp: timestamp,
      lastDirection: direction,
      lastMessageId: String(msg._id || ''),
      unread,
    });
  }

  const threads = [...byRespondent.values()].sort((a, b) => b.lastTimestamp - a.lastTimestamp);
  const totalUnread = threads.reduce((acc, t) => acc + (t.unread ? 1 : 0), 0);

  return {threads, totalUnread};
}

export function normalizeConversationMessages(
  payload: ScreepsMessageListResponse | ScreepsMessageRaw[] | null | undefined,
  currentUserId?: string | null,
): ChatMessageItem[] {
  const rawList = Array.isArray(payload) ? payload : payload?.messages ?? [];
  const items: ChatMessageItem[] = [];
  const seen = new Set<string>();

  for (const raw of rawList) {
    const id = String(raw?._id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    items.push({
      id,
      text: String(raw?.text ?? ''),
      date: String(raw?.date ?? ''),
      timestamp: parseTimestamp(raw?.date),
      direction: resolveMessageDirection(raw, currentUserId),
      unread: Boolean(raw?.unread),
    });
  }

  return items.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
}

export function formatMessageTimestampLabel(
  timestampOrIso: number | string,
  nowMs = Date.now(),
  locale?: SupportedLocale,
): string {
  const ts = typeof timestampOrIso === 'number' ? timestampOrIso : parseTimestamp(timestampOrIso);
  if (!ts) return '';

  const opts = locale ? {lng: locale} : undefined;
  const target = new Date(ts);
  const now = new Date(nowMs);
  const hhmm = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;

  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return hhmm;

  const yesterday = new Date(nowMs - 86_400_000);
  const isYesterday =
    target.getFullYear() === yesterday.getFullYear() &&
    target.getMonth() === yesterday.getMonth() &&
    target.getDate() === yesterday.getDate();
  if (isYesterday) return t('tools.messages.yesterdayWithTime', {time: hhmm, ...opts});

  if (target.getFullYear() === now.getFullYear()) {
    return t('tools.messages.monthDayWithTime', {
      month: target.getMonth() + 1,
      day: target.getDate(),
      time: hhmm,
      ...opts,
    });
  }

  return `${target.getFullYear()}/${target.getMonth() + 1}/${target.getDate()} ${hhmm}`;
}

export function formatRelativeMessageTime(
  timestampOrIso: number | string,
  nowMs = Date.now(),
  locale?: SupportedLocale,
): string {
  const ts = typeof timestampOrIso === 'number' ? timestampOrIso : parseTimestamp(timestampOrIso);
  if (!ts) return '—';

  const opts = locale ? {lng: locale} : undefined;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return t('tools.messages.justNow', opts);
  if (diffSec < 3600) return t('tools.messages.minutesAgo', {count: Math.floor(diffSec / 60), ...opts});

  const target = new Date(ts);
  const now = new Date(nowMs);
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) {
    return `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;
  }

  const yesterday = new Date(nowMs - 86_400_000);
  const isYesterday =
    target.getFullYear() === yesterday.getFullYear() &&
    target.getMonth() === yesterday.getMonth() &&
    target.getDate() === yesterday.getDate();
  if (isYesterday) return t('tools.messages.yesterday', opts);

  return `${target.getMonth() + 1}/${target.getDate()}`;
}

export function buildMessageTimeline(
  messages: ChatMessageItem[],
  gapMs = 10 * 60_000,
  nowMs = Date.now(),
  locale?: SupportedLocale,
): ChatTimelineItem[] {
  const timeline: ChatTimelineItem[] = [];
  let prevTimestamp: number | null = null;

  for (const msg of messages) {
    if (prevTimestamp === null || msg.timestamp - prevTimestamp > gapMs) {
      const label = formatMessageTimestampLabel(msg.timestamp, nowMs, locale);
      if (label) {
        timeline.push({
          kind: 'divider',
          id: `divider_${msg.id}`,
          label,
          timestamp: msg.timestamp,
        });
      }
    }
    timeline.push({
      kind: 'message',
      id: `msg_${msg.id}`,
      message: msg,
    });
    prevTimestamp = msg.timestamp;
  }

  return timeline;
}
