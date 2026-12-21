import {useRouter} from 'expo-router';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  ArrowUp,
  CornerDownLeft,
  Pause,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import type {ConsoleLogEntry} from '@core/console-buffer';
import {
  formatCompactShardLabel,
  getChannelBadgeTone,
  parseConsoleMessage,
  type ChannelTone,
} from '@core/console-format';
import {resolveConsoleTargetShard} from '@core/console-shard';
import {formatNumber, formatTimeShort} from '@core/format';
import {computeFloatingBottomOffset} from '@core/layout';
import {AppIcon} from '@/components/AppIcon';
import {RateLimitPill} from '@/components/RateLimitPill';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

interface DisplayLogItem {
  entry: ConsoleLogEntry;
  showTickHint: boolean;
}

const CHANNEL_TONE_COLORS: Record<'dark' | 'light', Record<ChannelTone, string>> = {
  dark: {
    amber: '#FBBF24',
    rose: '#FB7185',
    sky: '#38BDF8',
    teal: '#2DD4BF',
    emerald: '#34D399',
    violet: '#A78BFA',
    neutral: '#94A3B8',
  },
  light: {
    amber: '#B45309',
    rose: '#BE123C',
    sky: '#0284C7',
    teal: '#0F766E',
    emerald: '#047857',
    violet: '#6D28D9',
    neutral: '#475569',
  },
};

export function ConsoleHeaderStatus() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const mode = useAuthStore(s => s.mode);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const overview = useOverviewStore(s => s.overview);
  const wsStatus = useConsoleStore(s => s.wsStatus);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const logs = useConsoleStore(s => s.logs);

  const availableShards = useMemo(() => {
    const set = new Set<string>();
    if (defaultShard) set.add(defaultShard);
    for (const s of overview?.shards ?? []) set.add(s);
    for (const s of shardLiveStates) set.add(s.shard);
    for (const l of logs) set.add(l.shard);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [defaultShard, logs, overview?.shards, shardLiveStates]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: t('screens.console.statusDemo')};
    if (wsStatus.authenticated) return {tone: 'live', label: t('screens.console.statusLive')};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) {
      return {tone: 'connecting', label: t('screens.console.statusReconnecting')};
    }
    return {tone: 'offline', label: t('screens.console.statusOffline')};
  }, [mode, t, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  return (
    <View style={styles.inlineStatusCluster}>
      <StatusPill compact tone={connectionBadge.tone} label={connectionBadge.label} />
      <RateLimitPill compact />
      {availableShards.length === 1 ? (
        <View style={[styles.singleShardBadge, {backgroundColor: palette.bgMuted}]}>
          <Text style={[styles.singleShardText, {color: palette.textSecondary}]} numberOfLines={1}>
            {availableShards[0]}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function ConsoleHeaderActions() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const autoScroll = useConsoleStore(s => s.autoScroll);
  const setAutoScroll = useConsoleStore(s => s.setAutoScroll);
  const clearLogs = useConsoleStore(s => s.clearLogs);

  return (
    <View style={styles.topActions}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          autoScroll ? t('screens.console.pauseAutoScroll') : t('screens.console.resumeAutoScroll')
        }
        onPress={() => {
          void Haptics.selectionAsync();
          setAutoScroll(!autoScroll);
        }}
        hitSlop={6}
        style={({pressed}) => [
          styles.iconBtn,
          {
            backgroundColor: autoScroll ? palette.accentSoft : palette.bgMuted,
            opacity: pressed ? 0.7 : 1,
          },
        ]}>
        {autoScroll ? (
          <AppIcon
            sf="pause.fill"
            size={13}
            color={palette.accent}
            fallback={<Pause size={14} color={palette.accent} />}
          />
        ) : (
          <AppIcon
            sf="play.fill"
            size={13}
            color={palette.textPrimary}
            fallback={<Play size={14} color={palette.textPrimary} />}
          />
        )}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('screens.console.clearLogs')}
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          clearLogs();
        }}
        hitSlop={6}
        style={({pressed}) => [
          styles.iconBtn,
          {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
        ]}>
        <AppIcon
          sf="trash"
          size={14}
          color={palette.textSecondary}
          fallback={<Trash2 size={14} color={palette.textSecondary} />}
        />
      </Pressable>
    </View>
  );
}

export function ConsoleView({embedded = false}: {embedded?: boolean}) {
  const {palette, isDark, appearance} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlashListRef<DisplayLogItem> | null>(null);
  const rootRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const overview = useOverviewStore(s => s.overview);
  const globalActiveShard = useMarketStore(s => s.selectedShard);

  const logs = useConsoleStore(s => s.logs);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const wsStatus = useConsoleStore(s => s.wsStatus);
  const filterShard = useConsoleStore(s => s.filterShard);
  const searchQuery = useConsoleStore(s => s.searchQuery);
  const errorOnly = useConsoleStore(s => s.errorOnly);
  const autoScroll = useConsoleStore(s => s.autoScroll);
  const targetShard = useConsoleStore(s => s.targetShard);
  const targetShardLockedByUser = useConsoleStore(s => s.targetShardLockedByUser);
  const commandHistory = useConsoleStore(s => s.commandHistory);
  const sending = useConsoleStore(s => s.sending);

  const setFilterShard = useConsoleStore(s => s.setFilterShard);
  const setSearchQuery = useConsoleStore(s => s.setSearchQuery);
  const setErrorOnly = useConsoleStore(s => s.setErrorOnly);
  const setAutoScroll = useConsoleStore(s => s.setAutoScroll);
  const setTargetShard = useConsoleStore(s => s.setTargetShard);
  const syncTargetShard = useConsoleStore(s => s.syncTargetShard);
  const clearLogs = useConsoleStore(s => s.clearLogs);
  const sendCommand = useConsoleStore(s => s.sendCommand);

  const [expression, setExpression] = useState('');
  const [toastHint, setToastHint] = useState<string | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [containerScreenY, setContainerScreenY] = useState(() =>
    Platform.OS === 'ios' ? insets.top : 0,
  );

  const measureContainerOffset = useCallback(() => {
    if (Platform.OS !== 'ios') return;
    rootRef.current?.measureInWindow((_x: number, y: number) => {
      if (Number.isFinite(y)) {
        setContainerScreenY(Math.max(0, y));
      }
    });
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvent, () => {
      measureContainerOffset();
      setKeyboardVisible(true);
    });
    const subHide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, [measureContainerOffset]);

  const showToast = (msg: string) => {
    setToastHint(msg);
    setTimeout(() => {
      setToastHint(prev => (prev === msg ? null : prev));
    }, 1800);
  };

  const availableShards = useMemo(() => {
    const set = new Set<string>();
    if (defaultShard) set.add(defaultShard);
    for (const s of overview?.shards ?? []) set.add(s);
    for (const s of shardLiveStates) set.add(s.shard);
    for (const l of logs) set.add(l.shard);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [defaultShard, logs, overview?.shards, shardLiveStates]);

  const effectiveTargetShard = useMemo(
    () =>
      resolveConsoleTargetShard({
        currentTargetShard: targetShard,
        userSelectedShard: targetShardLockedByUser,
        availableShards,
        globalActiveShard,
        overview,
        shardLiveStates,
        defaultShard,
      }),
    [
      availableShards,
      defaultShard,
      globalActiveShard,
      overview,
      shardLiveStates,
      targetShard,
      targetShardLockedByUser,
    ],
  );

  useEffect(() => {
    if (effectiveTargetShard && effectiveTargetShard !== targetShard) {
      syncTargetShard(effectiveTargetShard);
    }
  }, [effectiveTargetShard, syncTargetShard, targetShard]);

  const showShardRow = availableShards.length > 1;
  const showInlineShardTag = filterShard === 'all' && availableShards.length > 1;

  const displayLogs = useMemo<DisplayLogItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = logs.filter(entry => {
      if (filterShard !== 'all' && entry.shard !== filterShard) return false;
      if (errorOnly && !entry.isError) return false;
      if (q && !entry.message.toLowerCase().includes(q) && !entry.shard.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return filtered.map((entry, idx) => {
      const prev = idx > 0 ? filtered[idx - 1] : null;
      const showTickHint =
        entry.gameTick !== null &&
        (!prev || prev.gameTick !== entry.gameTick || prev.shard !== entry.shard);
      return {entry, showTickHint};
    });
  }, [errorOnly, filterShard, logs, searchQuery]);

  useEffect(() => {
    if (!autoScroll || displayLogs.length === 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToEnd({animated: true});
    }, 60);
    return () => clearTimeout(timer);
  }, [autoScroll, displayLogs.length]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: t('screens.console.statusDemo')};
    if (wsStatus.authenticated) return {tone: 'live', label: t('screens.console.statusLive')};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) {
      return {tone: 'connecting', label: t('screens.console.statusReconnecting')};
    }
    return {tone: 'offline', label: t('screens.console.statusOffline')};
  }, [mode, t, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const handleCopyLine = async (plainText: string) => {
    await Clipboard.setStringAsync(plainText);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast(t('screens.console.copiedLine'));
  };

  const handleRoomPress = (roomName: string, shardHint: string | null, fallbackShard: string) => {
    const normalizedRoom = roomName.trim().toUpperCase();
    if (!normalizedRoom) return;
    void Haptics.selectionAsync();
    const explicitShard = shardHint?.trim() || '';
    const preferredShard = explicitShard || fallbackShard?.trim() || defaultShard;
    const match =
      overview?.rooms.find(r => r.name === normalizedRoom && r.shard === preferredShard) ??
      (explicitShard ? null : overview?.rooms.find(r => r.name === normalizedRoom));
    const targetShard = explicitShard || match?.shard || preferredShard;

    useWorldMapStore.getState().requestSeamlessRoomNavigation({
      shard: targetShard,
      roomName: normalizedRoom,
      enterLive: true,
    });
    router.navigate('/(tabs)/world');
  };

  const handleSend = async () => {
    const trimmed = expression.trim();
    if (!trimmed || sending || mode === 'unauthenticated') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setExpression('');
    await sendCommand(trimmed, {
      mode,
      serverUrl,
      token: token ?? undefined,
    });
  };

  const cycleTargetShard = () => {
    if (availableShards.length <= 1) return;
    void Haptics.selectionAsync();
    const idx = availableShards.indexOf(effectiveTargetShard);
    const next = availableShards[(idx + 1) % availableShards.length];
    setTargetShard(next);
  };

  const tabBarClearance =
    Platform.OS === 'ios'
      ? computeFloatingBottomOffset({
          platform: Platform.OS,
          bottomInset: insets.bottom,
          hasTabBar: true,
        })
      : SPACING.sm;

  const composerBottomPadding = keyboardVisible ? SPACING.xs : tabBarClearance;
  const subtleSeparator = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(60, 60, 67, 0.08)';
  const altRowBg = isDark ? 'rgba(255, 255, 255, 0.018)' : 'rgba(0, 0, 0, 0.016)';

  const renderLogItem = ({item, index}: {item: DisplayLogItem; index: number}) => {
    const {entry, showTickHint} = item;
    const parsed = parseConsoleMessage(entry.message, {bgHex: palette.terminalBg});

    const rowBg = entry.isError
      ? palette.terminalErrorBg
      : entry.channel === 'result'
        ? palette.terminalResultBg
        : index % 2 === 1
          ? altRowBg
          : 'transparent';

    const leftBarColor = entry.isError
      ? palette.danger
      : entry.channel === 'result'
        ? palette.accent
        : entry.channel === 'command'
          ? palette.textMuted
          : 'transparent';

    const channelColor = parsed.channel
      ? parsed.channelColor || CHANNEL_TONE_COLORS[appearance][getChannelBadgeTone(parsed.channel)]
      : null;

    const compactShard = showInlineShardTag ? formatCompactShardLabel(entry.shard) : '';

    return (
      <Pressable
        onLongPress={() => void handleCopyLine(parsed.plainText)}
        style={({pressed}) => [
          styles.logRow,
          {
            backgroundColor: pressed ? palette.bgPressed : rowBg,
            borderBottomColor: subtleSeparator,
          },
        ]}>
        <View style={[styles.semanticBar, {backgroundColor: leftBarColor}]} />

        <View style={[styles.gutterCol, showInlineShardTag && styles.gutterColWide]}>
          <Text style={[styles.logTime, {color: palette.textMuted}]} numberOfLines={1}>
            {formatTimeShort(entry.createdAt)}
          </Text>
          {compactShard ? (
            <Text style={[styles.shardInline, {color: palette.textSecondary}]} numberOfLines={1}>
              {compactShard}
            </Text>
          ) : null}
        </View>

        <View style={styles.logContent}>
          <Text
            style={[
              styles.logBody,
              {
                color: entry.isError
                  ? palette.danger
                  : entry.channel === 'command'
                    ? palette.textSecondary
                    : palette.textPrimary,
              },
            ]}>
            {entry.channel === 'command' ? (
              <Text style={[styles.prefixMark, {color: palette.textMuted}]}>{'❯ '}</Text>
            ) : entry.channel === 'result' ? (
              <Text style={[styles.prefixMark, {color: palette.accent}]}>{'← '}</Text>
            ) : entry.isError ? (
              <Text style={[styles.prefixMark, {color: palette.danger}]}>{'✕ '}</Text>
            ) : null}

            {parsed.channel ? (
              <Text style={[styles.channelInline, {color: channelColor ?? palette.textSecondary}]}>
                {`[${parsed.channel}] `}
              </Text>
            ) : null}

            {parsed.segments.length > 0
              ? parsed.segments.map((seg, idx) => {
                  if (seg.type === 'break') return '\n';
                  if (seg.type === 'room') {
                    return (
                      <Text
                        key={idx}
                        onPress={() => handleRoomPress(seg.roomName, seg.shard, entry.shard)}
                        style={{
                          color: palette.accent,
                          fontWeight: '600',
                        }}>
                        {seg.label}
                      </Text>
                    );
                  }
                  return (
                    <Text
                      key={idx}
                      style={{
                        color: seg.color || undefined,
                        fontWeight: seg.bold ? '700' : undefined,
                        fontStyle: seg.italic ? 'italic' : undefined,
                        textDecorationLine: seg.underline ? 'underline' : undefined,
                      }}>
                      {seg.text}
                    </Text>
                  );
                })
              : parsed.plainText}

            {showTickHint && entry.gameTick !== null ? (
              <Text style={[styles.tickInline, {color: palette.textMuted}]}>
                {`  #${formatNumber(entry.gameTick, 'full', locale)}`}
              </Text>
            ) : null}
          </Text>
        </View>
      </Pressable>
    );
  };

  const body = (
    <>
      {!embedded ? (
        <View style={styles.topHeader}>
          <View style={styles.titleCluster}>
            <Text style={[styles.compactTitle, {color: palette.textPrimary}]}>
              {t('screens.console.title')}
            </Text>
            <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
            <RateLimitPill compact />
            {!showShardRow && availableShards.length === 1 ? (
              <View style={[styles.singleShardBadge, {backgroundColor: palette.bgMuted}]}>
                <Text style={[styles.singleShardText, {color: palette.textSecondary}]} numberOfLines={1}>
                  {availableShards[0]}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.topActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                autoScroll ? t('screens.console.pauseAutoScroll') : t('screens.console.resumeAutoScroll')
              }
              onPress={() => {
                void Haptics.selectionAsync();
                setAutoScroll(!autoScroll);
              }}
              hitSlop={6}
              style={({pressed}) => [
                styles.iconBtn,
                {
                  backgroundColor: autoScroll ? palette.accentSoft : palette.bgMuted,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}>
              {autoScroll ? (
                <AppIcon
                  sf="pause.fill"
                  size={13}
                  color={palette.accent}
                  fallback={<Pause size={14} color={palette.accent} />}
                />
              ) : (
                <AppIcon
                  sf="play.fill"
                  size={13}
                  color={palette.textPrimary}
                  fallback={<Play size={14} color={palette.textPrimary} />}
                />
              )}
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.console.clearLogs')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                clearLogs();
              }}
              hitSlop={6}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="trash"
                size={14}
                color={palette.textSecondary}
                fallback={<Trash2 size={14} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.filterBar}>
        {showShardRow ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.shardChips}>
            {['all', ...availableShards].map(sh => {
              const active = filterShard === sh;
              return (
                <Pressable
                  key={sh}
                  accessibilityRole="button"
                  accessibilityState={{selected: active}}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setFilterShard(sh);
                  }}
                  hitSlop={{top: 8, bottom: 8, left: 2, right: 2}}
                  style={({pressed}) => [
                    styles.shardChip,
                    {
                      backgroundColor: active ? palette.accent : palette.bgMuted,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.shardChipText,
                      {color: active ? palette.accentText : palette.textPrimary},
                    ]}>
                    {sh === 'all' ? t('screens.console.allShards') : sh}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View style={styles.searchRow}>
          <View style={[styles.searchBox, {backgroundColor: palette.bgInput}]}>
            <AppIcon
              sf="magnifyingglass"
              size={13}
              color={palette.textMuted}
              fallback={<Search size={13} color={palette.textMuted} />}
            />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('screens.console.searchPlaceholder')}
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, {color: palette.textPrimary}]}
            />
            {searchQuery ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.console.clearSearch')}
                onPress={() => setSearchQuery('')}
                hitSlop={10}>
                <AppIcon
                  sf="xmark.circle.fill"
                  size={14}
                  color={palette.textMuted}
                  fallback={<X size={14} color={palette.textMuted} />}
                />
              </Pressable>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{selected: errorOnly}}
            onPress={() => {
              void Haptics.selectionAsync();
              setErrorOnly(!errorOnly);
            }}
            hitSlop={{top: 5, bottom: 5, left: 2, right: 2}}
            style={({pressed}) => [
              styles.errorToggle,
              {
                backgroundColor: errorOnly ? palette.dangerSoft : palette.bgInput,
                opacity: pressed ? 0.78 : 1,
              },
            ]}>
            <AppIcon
              sf="exclamationmark.triangle"
              size={13}
              color={errorOnly ? palette.danger : palette.textSecondary}
              fallback={
                <AlertTriangle size={13} color={errorOnly ? palette.danger : palette.textSecondary} />
              }
            />
            <Text style={[styles.errorToggleText, {color: errorOnly ? palette.danger : palette.textPrimary}]}>
              {t('screens.console.errorsOnly')}
            </Text>
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? containerScreenY : 0}>
        <View style={[styles.listWrap, {backgroundColor: palette.terminalBg}]}>
          <FlashList
            ref={listRef}
            data={displayLogs}
            extraData={locale}
            keyExtractor={item => String(item.entry.id)}
            renderItem={renderLogItem}
            keyboardDismissMode="interactive"
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Text style={[styles.emptyTitle, {color: palette.textSecondary}]}>
                  {t('screens.console.emptyTitle')}
                </Text>
                <Text style={[styles.emptySub, {color: palette.textMuted}]}>
                  {t('screens.console.emptySubtitle')}
                </Text>
              </View>
            }
            contentContainerStyle={styles.logListContent}
          />

          {toastHint ? (
            <View style={[styles.toast, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.toastText, {color: palette.textPrimary}]}>{toastHint}</Text>
            </View>
          ) : null}
        </View>

        <View
          style={[
            styles.composerWrap,
            {
              backgroundColor: palette.bgBase,
              borderTopColor: palette.separator,
              paddingBottom: composerBottomPadding,
            },
          ]}>
          {commandHistory.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.historyChips}>
              {commandHistory.slice(0, 6).map(cmd => (
                <Pressable
                  key={cmd}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setExpression(cmd);
                  }}
                  hitSlop={{top: 8, bottom: 8, left: 2, right: 2}}
                  style={({pressed}) => [
                    styles.historyChip,
                    {backgroundColor: palette.bgInput, opacity: pressed ? 0.7 : 1},
                  ]}>
                  <CornerDownLeft size={10} color={palette.textMuted} />
                  <Text style={[styles.historyText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {cmd}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <View style={styles.inputBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.console.switchTargetShardA11y', {shard: effectiveTargetShard})}
              onPress={cycleTargetShard}
              hitSlop={{top: 4, bottom: 4, left: 2, right: 2}}
              style={({pressed}) => [
                styles.targetShardBtn,
                {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
              ]}>
              <Text style={[styles.targetShardText, {color: palette.accent}]}>{effectiveTargetShard}</Text>
            </Pressable>

            <TextInput
              value={expression}
              onChangeText={setExpression}
              placeholder={t('screens.console.commandPlaceholder')}
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={() => void handleSend()}
              style={[
                styles.commandInput,
                {
                  backgroundColor: palette.bgInput,
                  color: palette.textPrimary,
                },
              ]}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.console.sendCommandA11y')}
              disabled={!expression.trim() || sending}
              onPress={() => void handleSend()}
              hitSlop={4}
              style={({pressed}) => [
                styles.sendBtn,
                {
                  backgroundColor: expression.trim() ? palette.accent : palette.bgInput,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}>
              {sending ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <AppIcon
                  sf="arrow.up"
                  size={15}
                  weight="bold"
                  color={expression.trim() ? palette.accentText : palette.textMuted}
                  fallback={
                    <ArrowUp size={16} color={expression.trim() ? palette.accentText : palette.textMuted} />
                  }
                />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </>
  );

  if (embedded) {
    return (
      <View ref={rootRef} onLayout={measureContainerOffset} style={styles.container}>
        {body}
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View ref={rootRef} onLayout={measureContainerOffset} style={styles.container}>
        {body}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 6,
    gap: 8,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    minWidth: 0,
  },
  inlineStatusCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  compactTitle: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
    lineHeight: 24,
  },
  singleShardBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  singleShardText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBar: {
    paddingHorizontal: 14,
    paddingBottom: 6,
    gap: 6,
  },
  shardChips: {
    gap: 6,
  },
  shardChip: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shardChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  errorToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
  },
  errorToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  listWrap: {
    flex: 1,
    position: 'relative',
  },
  logListContent: {
    paddingBottom: SPACING.sm,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingRight: 10,
    paddingVertical: 3.5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  semanticBar: {
    width: 2,
    alignSelf: 'stretch',
    borderRadius: 1,
    marginLeft: 4,
    marginRight: 6,
  },
  gutterCol: {
    width: 50,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
    paddingRight: 5,
    flexShrink: 0,
  },
  gutterColWide: {
    width: 70,
  },
  logTime: {
    fontSize: 10,
    lineHeight: 15.5,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  shardInline: {
    fontSize: 9.5,
    lineHeight: 15.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    flexShrink: 1,
  },
  logContent: {
    flex: 1,
    minWidth: 0,
  },
  prefixMark: {
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  channelInline: {
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  logBody: {
    fontSize: 11.5,
    lineHeight: 15.5,
    fontFamily: MONO_FONT,
  },
  tickInline: {
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  emptyWrap: {
    paddingTop: 64,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  emptySub: {
    fontSize: 12.5,
    textAlign: 'center',
  },
  toast: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 2},
    elevation: 4,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '600',
  },
  composerWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    paddingHorizontal: 12,
    gap: 6,
  },
  historyChips: {
    gap: 6,
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 9,
    borderRadius: RADIUS.pill,
    maxWidth: 180,
  },
  historyText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  targetShardBtn: {
    height: 36,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetShardText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  commandInput: {
    flex: 1,
    height: 36,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    fontSize: 12.5,
    fontFamily: MONO_FONT,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
