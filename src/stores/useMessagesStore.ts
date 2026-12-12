import {createAccountBuckets, type AccountState} from '@core/account-buckets';
import {create} from 'zustand';

import type {OfficialBadgeParams} from '@core/badge';
import {t} from '@core/i18n';
import {
  normalizeConversationMessages,
  normalizeMessageIndex,
  type ChatMessageItem,
  type MessageThreadSummary,
} from '@core/messages';
import {
  createDemoConversation,
  createDemoMessageThreads,
  createDemoPlayerProfile,
} from '@core/mock-data';
import {ScreepsApiClient} from '@core/screeps-api';

export interface MessagesClientParams {
  profileId?: string | null;
  serverUrl: string;
  token: string | null;
  userId: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
}

export interface RespondentMeta {
  userId: string;
  username: string;
  badge: OfficialBadgeParams | null;
}

interface MessagesBucket {
  unreadCount: number;
  threads: MessageThreadSummary[];
  threadsLoaded: boolean;
  threadsLoading: boolean;
  threadsError: string | null;

  messagesByRespondent: Record<string, ChatMessageItem[]>;
  respondentMeta: Record<string, RespondentMeta>;
  activeChatLoading: boolean;
  activeChatError: string | null;
  sending: boolean;

  openingRecipient: boolean;
  openRecipientError: string | null;
}

interface MessagesState extends AccountState<MessagesBucket> {
  rememberRespondent: (meta: RespondentMeta) => void;
  refreshUnreadCount: (params: MessagesClientParams) => Promise<void>;
  fetchThreads: (params: MessagesClientParams) => Promise<void>;
  openConversationByUsername: (
    params: MessagesClientParams,
    username: string,
  ) => Promise<RespondentMeta | null>;
  fetchConversation: (params: MessagesClientParams, respondentId: string) => Promise<void>;
  sendMessageToRespondent: (
    params: MessagesClientParams,
    respondentId: string,
    text: string,
  ) => Promise<boolean>;
  clearOpenRecipientError: () => void;
}

const emptyBucket = (): MessagesBucket => ({
  unreadCount: 0,
  threads: [],
  threadsLoaded: false,
  threadsLoading: false,
  threadsError: null,

  messagesByRespondent: {},
  respondentMeta: {},
  activeChatLoading: false,
  activeChatError: null,
  sending: false,

  openingRecipient: false,
  openRecipientError: null,
});

export const useMessagesStore = create<MessagesState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);
  return {
    ...initial,

    rememberRespondent: ({userId, username, badge}) => scope()?.set(state => ({
      respondentMeta: {...state.respondentMeta, [userId]: {userId, username, badge}},
    })),

    clearOpenRecipientError: () => scope()?.set({openRecipientError: null}),

    refreshUnreadCount: async params => {
      const account = scope(params);
      if (!account) return;
      const {get, set} = account;
      account.start('refreshUnreadCount');

      if (params.mode === 'demo') {
        if (!get().threadsLoaded) {
          const {threads, totalUnread} = createDemoMessageThreads();
          const meta: Record<string, RespondentMeta> = {};
          for (const t of threads) {
            meta[t.respondentId] = {
              userId: t.respondentId,
              username: t.username,
              badge: t.badge,
            };
          }
          set({
            threads,
            unreadCount: totalUnread,
            threadsLoaded: true,
            respondentMeta: {...get().respondentMeta, ...meta},
          });
        }
        return;
      }

      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        const res = await api.getUnreadMessageCount();
        const count = Math.max(0, Number(res?.count ?? 0) || 0);
        set({unreadCount: count});
      } catch {
        // Keep existing unreadCount if network check fails silently
      }
    },

    fetchThreads: async params => {
      const account = scope(params);
      if (!account) return;
      const {get, set} = account;
      account.start('fetchThreads');
      if (params.mode === 'unauthenticated') return;

      if (params.mode === 'demo') {
        if (get().threadsLoaded && get().threads.length > 0) {
          set({threadsLoading: false, threadsError: null});
          return;
        }
        const {threads, totalUnread} = createDemoMessageThreads();
        const meta: Record<string, RespondentMeta> = {};
        for (const t of threads) {
          meta[t.respondentId] = {
            userId: t.respondentId,
            username: t.username,
            badge: t.badge,
          };
        }
        set(state => ({
          threads,
          unreadCount: totalUnread,
          threadsLoaded: true,
          threadsLoading: false,
          threadsError: null,
          respondentMeta: {...state.respondentMeta, ...meta},
        }));
        return;
      }

      set({threadsLoading: true, threadsError: null});
      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        const payload = await api.getMessageIndex();
        const {threads, totalUnread} = normalizeMessageIndex(payload, params.userId);
        const meta: Record<string, RespondentMeta> = {};
        for (const t of threads) {
          meta[t.respondentId] = {
            userId: t.respondentId,
            username: t.username,
            badge: t.badge,
          };
        }
        set(state => ({
          threads,
          unreadCount: totalUnread,
          threadsLoaded: true,
          threadsLoading: false,
          threadsError: null,
          respondentMeta: {...state.respondentMeta, ...meta},
        }));
      } catch (err: any) {
        set({
          threadsLoading: false,
          threadsError: err?.message ? String(err.message) : t('stores.messages.fetchThreadsFailed'),
        });
      }
    },

    openConversationByUsername: async (params, rawUsername) => {
      const account = scope(params);
      if (!account) return null;
      const {get, set, current} = account;
      const cleanName = rawUsername.trim();
      if (!cleanName) {
        set({openRecipientError: t('stores.messages.emptyRecipient')});
        return null;
      }

      if (params.mode === 'demo') {
        const existing = get().threads.find(
          t => t.username.toLowerCase() === cleanName.toLowerCase(),
        );
        if (existing) {
          const meta = {
            userId: existing.respondentId,
            username: existing.username,
            badge: existing.badge,
          };
          set(state => ({
            openingRecipient: false,
            openRecipientError: null,
            respondentMeta: {...state.respondentMeta, [meta.userId]: meta},
          }));
          return meta;
        }

        const profile = createDemoPlayerProfile(cleanName);
        if (!profile) {
          set({openRecipientError: t('stores.messages.playerNotFoundShort')});
          return null;
        }
        const meta: RespondentMeta = {
          userId: profile.userId,
          username: profile.username,
          badge: profile.badge,
        };
        set(state => ({
          openingRecipient: false,
          openRecipientError: null,
          respondentMeta: {...state.respondentMeta, [meta.userId]: meta},
        }));
        return meta;
      }

      account.start('openConversationByUsername');
      set({openingRecipient: true, openRecipientError: null});
      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        const res = await api.findUserByUsername(cleanName);
        if (!res?.user?._id) {
          set({
            openingRecipient: false,
            openRecipientError: t('stores.messages.playerNotFoundNamed', {name: cleanName}),
          });
          return null;
        }
        const meta: RespondentMeta = {
          userId: res.user._id,
          username: res.user.username || cleanName,
          badge: res.user.badge && typeof res.user.badge === 'object' ? res.user.badge : null,
        };
        set(state => ({
          openingRecipient: false,
          openRecipientError: null,
          respondentMeta: {...state.respondentMeta, [meta.userId]: meta},
        }));
        return current() && read().activeAccountKey === account.key ? meta : null;
      } catch (err: any) {
        set({
          openingRecipient: false,
          openRecipientError: err?.message
            ? String(err.message)
            : t('stores.messages.searchPlayerFailed'),
        });
        return null;
      }
    },

    fetchConversation: async (params, respondentId) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      if (!respondentId) return;
      account.start('fetchConversation');

      if (params.mode === 'demo') {
        const existing = get().messagesByRespondent[respondentId];
        const msgs = existing ?? createDemoConversation(respondentId);
        const readMsgs = msgs.map(m => ({...m, unread: false}));
        set(state => {
          const nextThreads = state.threads.map(t =>
            t.respondentId === respondentId ? {...t, unread: false} : t,
          );
          const nextUnread = nextThreads.reduce((acc, t) => acc + (t.unread ? 1 : 0), 0);
          return {
            messagesByRespondent: {...state.messagesByRespondent, [respondentId]: readMsgs},
            threads: nextThreads,
            unreadCount: nextUnread,
            activeChatLoading: false,
            activeChatError: null,
          };
        });
        return;
      }

      set({activeChatLoading: true, activeChatError: null});
      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });

        const [listPayload, userPayload] = await Promise.all([
          api.getMessagesWithRespondent(respondentId),
          get().respondentMeta[respondentId]
            ? Promise.resolve(null)
            : api.findUserById(respondentId).catch(() => null),
        ]);

        if (!current()) return;
        const msgs = normalizeConversationMessages(listPayload, params.userId);
        const unreadIncoming = msgs.filter(m => m.unread && m.direction === 'in');

        if (unreadIncoming.length > 0) {
          await Promise.all(
            unreadIncoming.map(m => api.markMessageRead(m.id).catch(() => null)),
          );
        }

        const markedMsgs = msgs.map(m => (m.direction === 'in' ? {...m, unread: false} : m));

        set(state => {
          const nextMeta = {...state.respondentMeta};
          if (userPayload?.user?._id) {
            nextMeta[respondentId] = {
              userId: userPayload.user._id,
              username: userPayload.user.username || respondentId,
              badge:
                userPayload.user.badge && typeof userPayload.user.badge === 'object'
                  ? userPayload.user.badge
                  : null,
            };
          }
          const nextThreads = state.threads.map(t =>
            t.respondentId === respondentId ? {...t, unread: false} : t,
          );
          const nextUnread = nextThreads.reduce((acc, t) => acc + (t.unread ? 1 : 0), 0);
          return {
            messagesByRespondent: {...state.messagesByRespondent, [respondentId]: markedMsgs},
            respondentMeta: nextMeta,
            threads: nextThreads,
            unreadCount: state.threadsLoaded ? nextUnread : state.unreadCount,
            activeChatLoading: false,
            activeChatError: null,
          };
        });

        if (current() && unreadIncoming.length > 0) {
          void read().refreshUnreadCount({...params, profileId: account.key});
        }
      } catch (err: any) {
        set({
          activeChatLoading: false,
          activeChatError: err?.message ? String(err.message) : t('stores.messages.fetchChatFailed'),
        });
      }
    },

    sendMessageToRespondent: async (params, respondentId, rawText) => {
      const account = scope(params);
      if (!account) return false;
      const {get, set, current} = account;
      const text = rawText.trim();
      if (!text || !respondentId || params.mode === 'unauthenticated') return false;

      if (params.mode === 'demo') {
        const nowIso = new Date().toISOString();
        const outgoing: ChatMessageItem = {
          id: `demo_sent_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text,
          date: nowIso,
          timestamp: Date.parse(nowIso),
          direction: 'out',
          unread: false,
        };
        const meta = get().respondentMeta[respondentId];
        const replyIso = new Date(Date.now() + 900).toISOString();
        const autoReply: ChatMessageItem = {
          id: `demo_reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text: t('stores.messages.demoAutoReply', {
            preview: text.slice(0, 28),
            target: meta?.username ?? respondentId,
          }),
          date: replyIso,
          timestamp: Date.parse(replyIso),
          direction: 'in',
          unread: false,
        };

        set(state => {
          const prevMsgs = state.messagesByRespondent[respondentId] ?? createDemoConversation(respondentId);
          const nextMsgs = [...prevMsgs, outgoing, autoReply];
          const existingThread = state.threads.find(t => t.respondentId === respondentId);
          const updatedThread: MessageThreadSummary = existingThread
            ? {
                ...existingThread,
                lastText: autoReply.text,
                lastDate: autoReply.date,
                lastTimestamp: autoReply.timestamp,
                lastDirection: 'in',
                lastMessageId: autoReply.id,
                unread: false,
              }
            : {
                id: respondentId,
                respondentId,
                username: meta?.username ?? respondentId,
                badge: meta?.badge ?? null,
                lastText: autoReply.text,
                lastDate: autoReply.date,
                lastTimestamp: autoReply.timestamp,
                lastDirection: 'in',
                lastMessageId: autoReply.id,
                unread: false,
              };
          const restThreads = state.threads.filter(t => t.respondentId !== respondentId);
          return {
            messagesByRespondent: {...state.messagesByRespondent, [respondentId]: nextMsgs},
            threads: [updatedThread, ...restThreads],
            sending: false,
            activeChatError: null,
          };
        });
        return true;
      }

      account.start('sendMessageToRespondent');
      set({sending: true, activeChatError: null});
      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        await api.sendMessage(respondentId, text);
        if (!current()) return false;
        await read().fetchConversation({...params, profileId: account.key}, respondentId);
        if (!current()) return false;
        void read().fetchThreads({...params, profileId: account.key});
        set({sending: false});
        return true;
      } catch (err: any) {
        set({
          sending: false,
          activeChatError: err?.message ? String(err.message) : t('stores.messages.sendFailed'),
        });
        return false;
      }
    },
  };
});
