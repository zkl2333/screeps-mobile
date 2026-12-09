import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMessageTimeline,
  normalizeConversationMessages,
  normalizeMessageIndex,
} from '../messages.ts';

test('normalizeMessageIndex sorts threads newest-first and counts unread incoming threads', () => {
  const result = normalizeMessageIndex(
    {
      ok: 1,
      messages: [
        {
          _id: 'u2',
          message: {
            _id: 'm1',
            respondent: 'u2',
            date: '2026-12-09T08:00:00.000Z',
            type: 'in',
            text: 'Earlier unread',
            unread: true,
          },
        },
        {
          _id: 'u3',
          message: {
            _id: 'm2',
            respondent: 'u3',
            date: '2026-12-09T09:30:00.000Z',
            type: 'out',
            text: 'Outgoing unread flag ignored',
            unread: true,
          },
        },
        {
          _id: 'u4',
          message: {
            _id: 'm3',
            respondent: 'u4',
            date: '2026-12-09T10:15:00.000Z',
            type: 'in',
            text: 'Latest incoming unread',
            unread: true,
          },
        },
      ],
      users: {
        u2: {_id: 'u2', username: 'Alice'},
        u3: {_id: 'u3', username: 'Bob'},
        u4: {_id: 'u4', username: 'Charlie'},
      },
    },
    'me_id',
  );

  assert.equal(result.totalUnread, 2);
  assert.deepEqual(
    result.threads.map(t => t.username),
    ['Charlie', 'Bob', 'Alice'],
  );
  assert.equal(result.threads[1].unread, false);
});

test('normalizeConversationMessages sorts ascending and deduplicates ids', () => {
  const msgs = normalizeConversationMessages({
    ok: 1,
    messages: [
      {_id: 'm2', date: '2026-12-09T10:05:00.000Z', type: 'out', text: 'Second', unread: false},
      {_id: 'm1', date: '2026-12-09T10:00:00.000Z', type: 'in', text: 'First', unread: true},
      {_id: 'm1', date: '2026-12-09T10:00:00.000Z', type: 'in', text: 'Duplicate', unread: true},
    ],
  });

  assert.deepEqual(
    msgs.map(m => ({id: m.id, direction: m.direction, text: m.text})),
    [
      {id: 'm1', direction: 'in', text: 'First'},
      {id: 'm2', direction: 'out', text: 'Second'},
    ],
  );
});

test('buildMessageTimeline inserts time dividers only when gap exceeds 10 minutes', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00.000Z');
  const msgs = normalizeConversationMessages([
    {_id: 'm1', date: '2026-12-09T10:00:00.000Z', type: 'in', text: 'Hi', unread: false},
    {_id: 'm2', date: '2026-12-09T10:04:00.000Z', type: 'out', text: 'Hey', unread: false},
    {_id: 'm3', date: '2026-12-09T10:25:00.000Z', type: 'in', text: 'Later', unread: false},
  ]);

  const timeline = buildMessageTimeline(msgs, 10 * 60_000, nowMs);
  assert.deepEqual(
    timeline.map(item => item.kind),
    ['divider', 'message', 'message', 'divider', 'message'],
  );
});
