import {FlashList, type FlashListRef} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {useLocalSearchParams, useRouter} from 'expo-router';
import {ArrowUp, ChevronLeft, RefreshCw} from 'lucide-react-native';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {buildMessageTimeline, type ChatTimelineItem} from '@core/messages';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const EMPTY_CHAT_ITEMS: never[] = [];

export default function MessageConversationScreen() {
  const {palette, isDark} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{respondentId?: string; username?: string}>();
  const respondentId = typeof params.respondentId === 'string' ? params.respondentId : '';
  const routeUsername = typeof params.username === 'string' ? params.username : '';

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);

  const messagesByRespondent = useMessagesStore(s => s.messagesByRespondent);
  const respondentMeta = useMessagesStore(s => s.respondentMeta);
  const activeChatLoading = useMessagesStore(s => s.activeChatLoading);
  const activeChatError = useMessagesStore(s => s.activeChatError);
  const sending = useMessagesStore(s => s.sending);
  const fetchConversation = useMessagesStore(s => s.fetchConversation);
  const sendMessageToRespondent = useMessagesStore(s => s.sendMessageToRespondent);

  const [draft, setDraft] = useState('');
  const listRef = useRef<FlashListRef<ChatTimelineItem> | null>(null);

  const profileId = useAuthStore(s => s.activeProfileId);
  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, userId, mode}),
    [mode, profileId, serverUrl, token, userId],
  );

  const meta = respondentId ? respondentMeta[respondentId] : undefined;
  const displayName =
    meta?.username || routeUsername || respondentId || t('screens.messages.fallbackConversationTitle');
  const rawMessages = respondentId ? messagesByRespondent[respondentId] ?? EMPTY_CHAT_ITEMS : EMPTY_CHAT_ITEMS;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const timeline = useMemo(() => buildMessageTimeline(rawMessages), [locale, rawMessages]);

  useEffect(() => {
    if (!respondentId || mode === 'unauthenticated') return;
    void fetchConversation(clientParams, respondentId);
  }, [clientParams, fetchConversation, mode, respondentId]);

  useEffect(() => {
    if (timeline.length === 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToEnd({animated: true});
    }, 60);
    return () => clearTimeout(timer);
  }, [timeline.length]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending || !respondentId) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraft('');
    const ok = await sendMessageToRespondent(clientParams, respondentId, text);
    if (!ok) {
      setDraft(text);
    }
  };

  const incomingBubbleBg = isDark ? palette.bgTertiary : '#E9E9EB';

  const renderTimelineItem = ({item}: {item: ChatTimelineItem}) => {
    if (item.kind === 'divider') {
      return (
        <View style={styles.dividerRow}>
          <Text style={[styles.dividerText, {color: palette.textMuted}]}>{item.label}</Text>
        </View>
      );
    }

    const isOut = item.message.direction === 'out';
    return (
      <View style={[styles.bubbleRow, isOut ? styles.bubbleRowRight : styles.bubbleRowLeft]}>
        <View
          style={[
            styles.bubble,
            isOut
              ? [styles.bubbleOut, {backgroundColor: palette.accent}]
              : [styles.bubbleIn, {backgroundColor: incomingBubbleBg}],
          ]}>
          <Text
            selectable
            style={[
              styles.bubbleText,
              {color: isOut ? palette.accentText : palette.textPrimary},
            ]}>
            {item.message.text}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
      <View style={[styles.navBar, {borderBottomColor: palette.separator}]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.messages.backA11y')}
          onPress={() => router.back()}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>
            {t('screens.messages.backToMessages')}
          </Text>
        </Pressable>

        <View style={styles.navCenter}>
          <PlayerBadge
            username={displayName}
            badge={meta?.badge ?? null}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={28}
          />
          <Text style={[styles.navTitle, {color: palette.textPrimary}]} numberOfLines={1}>
            {displayName}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.messages.refreshChatA11y')}
          onPress={() => {
            if (respondentId) {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void fetchConversation(clientParams, respondentId);
            }
          }}
          style={({pressed}) => [
            styles.navRightBtn,
            {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
          ]}>
          {activeChatLoading ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <AppIcon
              sf="arrow.clockwise"
              size={14}
              weight="semibold"
              color={palette.accent}
              fallback={<RefreshCw size={14} color={palette.accent} />}
            />
          )}
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}>
        {activeChatError ? (
          <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
            <Text style={[styles.errorText, {color: palette.danger}]}>{activeChatError}</Text>
          </View>
        ) : null}

        <FlashList
          ref={listRef}
          data={timeline}
          extraData={`${timeline.length}:${respondentId}:${locale}`}
          keyExtractor={item => item.id}
          renderItem={renderTimelineItem}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              {activeChatLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : null}
              <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                {activeChatLoading
                  ? t('screens.messages.loadingChat')
                  : t('screens.messages.emptyChat', {name: displayName})}
              </Text>
            </View>
          }
          contentContainerStyle={styles.chatContent}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
        />

        <View
          style={[
            styles.composerBar,
            {
              backgroundColor: palette.bgBase,
              borderTopColor: palette.separator,
            },
          ]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('screens.messages.composerPlaceholder', {name: displayName})}
            placeholderTextColor={palette.textMuted}
            multiline
            maxLength={1000}
            style={[
              styles.composerInput,
              {
                backgroundColor: palette.bgCard,
                color: palette.textPrimary,
                borderColor: palette.border,
              },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.messages.sendA11y')}
            disabled={!draft.trim() || sending}
            onPress={() => void handleSend()}
            style={({pressed}) => [
              styles.sendBtn,
              {
                backgroundColor: draft.trim() ? palette.accent : palette.bgMuted,
                opacity: pressed ? 0.75 : 1,
              },
            ]}>
            {sending ? (
              <ActivityIndicator size="small" color={palette.accentText} />
            ) : (
              <AppIcon
                sf="arrow.up"
                size={16}
                weight="bold"
                color={draft.trim() ? palette.accentText : palette.textMuted}
                fallback={
                  <ArrowUp
                    size={18}
                    color={draft.trim() ? palette.accentText : palette.textMuted}
                  />
                }
              />
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 70,
    paddingVertical: 4,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
    flexShrink: 1,
  },
  navRightBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 36,
  },
  errorBanner: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  chatContent: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    flexGrow: 1,
  },
  emptyWrap: {
    paddingTop: 64,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  dividerRow: {
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  dividerText: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  bubbleRow: {
    flexDirection: 'row',
    marginVertical: 3,
  },
  bubbleRowRight: {
    justifyContent: 'flex-end',
  },
  bubbleRowLeft: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '78%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderCurve: 'continuous',
  },
  bubbleOut: {
    borderBottomRightRadius: 5,
  },
  bubbleIn: {
    borderBottomLeftRadius: 5,
  },
  bubbleText: {
    fontSize: 15,
    lineHeight: 21,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  composerInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 110,
    borderRadius: 19,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'ios' ? 9 : 8,
    paddingBottom: Platform.OS === 'ios' ? 9 : 8,
    fontSize: 15,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 1,
  },
});
