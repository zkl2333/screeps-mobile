import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {ChevronLeft, ChevronRight, MessageSquarePlus, X} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatRelativeMessageTime, type MessageThreadSummary} from '@core/messages';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export default function MessagesInboxScreen() {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);

  const unreadCount = useMessagesStore(s => s.unreadCount);
  const threads = useMessagesStore(s => s.threads);
  const threadsLoading = useMessagesStore(s => s.threadsLoading);
  const threadsError = useMessagesStore(s => s.threadsError);
  const openingRecipient = useMessagesStore(s => s.openingRecipient);
  const openRecipientError = useMessagesStore(s => s.openRecipientError);
  const fetchThreads = useMessagesStore(s => s.fetchThreads);
  const openConversationByUsername = useMessagesStore(s => s.openConversationByUsername);
  const clearOpenRecipientError = useMessagesStore(s => s.clearOpenRecipientError);

  const [composeOpen, setComposeOpen] = useState(false);
  const [recipientInput, setRecipientInput] = useState('');

  const profileId = useAuthStore(s => s.activeProfileId);
  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, userId, mode}),
    [mode, profileId, serverUrl, token, userId],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void fetchThreads(clientParams);
  }, [clientParams, fetchThreads, mode]);

  const handleStartConversation = async () => {
    const clean = recipientInput.trim();
    if (!clean || openingRecipient) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const meta = await openConversationByUsername(clientParams, clean);
    if (!meta) return;
    setRecipientInput('');
    setComposeOpen(false);
    router.push({
      pathname: '/messages/[respondentId]',
      params: {respondentId: meta.userId, username: meta.username},
    });
  };

  const renderThreadItem = ({item, index}: {item: MessageThreadSummary; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === threads.length - 1;
    const preview =
      item.lastDirection === 'out'
        ? t('screens.messages.mePrefix', {text: item.lastText})
        : item.lastText;

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          router.push({
            pathname: '/messages/[respondentId]',
            params: {respondentId: item.respondentId, username: item.username},
          });
        }}
        style={({pressed}) => [
          styles.threadRow,
          {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
        ]}>
        <View style={styles.threadInner}>
          <View style={styles.unreadDotCol}>
            {item.unread ? <View style={[styles.unreadDot, {backgroundColor: palette.accent}]} /> : null}
          </View>

          <PlayerBadge
            username={item.username}
            badge={item.badge}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={44}
          />

          <View style={styles.threadBody}>
            <View style={styles.threadTopLine}>
              <Text
                style={[
                  styles.threadName,
                  {
                    color: palette.textPrimary,
                    fontWeight: item.unread ? '700' : '600',
                  },
                ]}
                numberOfLines={1}>
                {item.username}
              </Text>
              <View style={styles.threadTimeGroup}>
                <Text
                  style={[
                    styles.threadTime,
                    {color: item.unread ? palette.accent : palette.textMuted},
                  ]}>
                  {formatRelativeMessageTime(item.lastTimestamp || item.lastDate)}
                </Text>
                <AppIcon
                  sf="chevron.right"
                  size={12}
                  weight="semibold"
                  color={palette.textMuted}
                  fallback={<ChevronRight size={14} color={palette.textMuted} />}
                />
              </View>
            </View>

            <Text
              style={[
                styles.threadPreview,
                {color: item.unread ? palette.textPrimary : palette.textSecondary},
              ]}
              numberOfLines={1}>
              {preview || t('screens.messages.emptyMessage')}
            </Text>
          </View>
        </View>
        {!isLast ? <View style={[styles.separator, {backgroundColor: palette.separator}]} /> : null}
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.messages.backA11y')}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(tabs)');
            }
          }}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>
            {t('screens.messages.backToAccount')}
          </Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]}>
          {unreadCount > 0
            ? t('screens.messages.inboxTitleWithUnread', {count: unreadCount})
            : t('screens.messages.inboxTitle')}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.messages.composeA11y')}
          onPress={() => {
            void Haptics.selectionAsync();
            clearOpenRecipientError();
            setComposeOpen(prev => !prev);
          }}
          style={({pressed}) => [
            styles.navComposeBtn,
            {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
          ]}>
          <AppIcon
            sf={composeOpen ? 'xmark' : 'square.and.pencil'}
            size={16}
            weight="semibold"
            color={palette.accent}
            fallback={
              composeOpen ? (
                <X size={16} color={palette.accent} />
              ) : (
                <MessageSquarePlus size={16} color={palette.accent} />
              )
            }
          />
        </Pressable>
      </View>

      {composeOpen ? (
        <View style={styles.composeSection}>
          <View style={[styles.composeCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.composeLabel, {color: palette.textSecondary}]}>
              {t('screens.messages.newConversationLabel')}
            </Text>
            <View style={styles.composeRow}>
              <TextInput
                value={recipientInput}
                onChangeText={val => {
                  setRecipientInput(val);
                  if (openRecipientError) clearOpenRecipientError();
                }}
                placeholder={t('screens.messages.recipientPlaceholder')}
                placeholderTextColor={palette.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                onSubmitEditing={() => void handleStartConversation()}
                style={[
                  styles.composeInput,
                  {backgroundColor: palette.bgInput, color: palette.textPrimary},
                ]}
              />
              <Pressable
                accessibilityRole="button"
                disabled={openingRecipient}
                onPress={() => void handleStartConversation()}
                style={({pressed}) => [
                  styles.composeSubmit,
                  {backgroundColor: palette.accent, opacity: pressed || openingRecipient ? 0.72 : 1},
                ]}>
                {openingRecipient ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text style={[styles.composeSubmitText, {color: palette.accentText}]}>
                    {t('screens.messages.startChatButton')}
                  </Text>
                )}
              </Pressable>
            </View>
            {openRecipientError ? (
              <Text style={[styles.errorText, {color: palette.danger}]}>{openRecipientError}</Text>
            ) : null}
          </View>
        </View>
      ) : null}

      <FlashList
        data={threads}
        extraData={`${threads.length}:${unreadCount}:${locale}`}
        keyExtractor={item => item.respondentId}
        renderItem={renderThreadItem}
        ListHeaderComponent={
          threadsError ? (
            <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{threadsError}</Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            {threadsLoading ? <ActivityIndicator size="small" color={palette.accent} /> : null}
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {threadsLoading
                ? t('screens.messages.loadingInboxTitle')
                : t('screens.messages.emptyInboxTitle')}
            </Text>
            <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
              {threadsLoading
                ? t('screens.messages.loadingInboxDesc')
                : t('screens.messages.emptyInboxDesc')}
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={threadsLoading}
            onRefresh={() => void fetchThreads(clientParams)}
            tintColor={palette.accent}
          />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    minHeight: 48,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
    paddingVertical: 4,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
  },
  navComposeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 38,
  },
  composeSection: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  composeCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  composeLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  composeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  composeInput: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    fontSize: 15,
  },
  composeSubmit: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composeSubmitText: {
    fontSize: 14,
    fontWeight: '600',
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: Platform.OS === 'ios' ? 40 : 28,
  },
  errorBanner: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    marginBottom: SPACING.md,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  threadRow: {
    overflow: 'hidden',
  },
  rowFirst: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  rowLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  threadInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingRight: SPACING.lg,
    paddingLeft: 8,
    gap: SPACING.sm,
  },
  unreadDotCol: {
    width: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  threadBody: {
    flex: 1,
    gap: 3,
    marginLeft: 2,
  },
  threadTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  threadName: {
    fontSize: 16,
    flex: 1,
  },
  threadTimeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  threadTime: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  threadPreview: {
    fontSize: 14,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 76,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  emptyTitle: {
    ...TYPOGRAPHY.headline,
  },
  emptyDesc: {
    ...TYPOGRAPHY.footnote,
    textAlign: 'center',
    lineHeight: 19,
  },
});
