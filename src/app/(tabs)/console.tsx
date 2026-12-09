import {usePathname} from 'expo-router';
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
import React, {useEffect, useMemo, useRef, useState} from 'react';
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
import {parseConsoleMessage} from '@core/console-format';
import {formatTimeShort} from '@core/format';
import {AppIcon} from '@/components/AppIcon';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export default function ConsoleScreen() {
  const {palette} = useTheme();
  const pathname = usePathname();
  const isFocused = pathname === '/console';
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlashListRef<ConsoleLogEntry> | null>(null);

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const overview = useOverviewStore(s => s.overview);
  const selectedRoom = useOverviewStore(s => s.selectedRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const openRoomDetail = useOverviewStore(s => s.openRoomDetail);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);

  const logs = useConsoleStore(s => s.logs);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const wsStatus = useConsoleStore(s => s.wsStatus);
  const filterShard = useConsoleStore(s => s.filterShard);
  const searchQuery = useConsoleStore(s => s.searchQuery);
  const errorOnly = useConsoleStore(s => s.errorOnly);
  const autoScroll = useConsoleStore(s => s.autoScroll);
  const targetShard = useConsoleStore(s => s.targetShard);
  const commandHistory = useConsoleStore(s => s.commandHistory);
  const sending = useConsoleStore(s => s.sending);

  const setFilterShard = useConsoleStore(s => s.setFilterShard);
  const setSearchQuery = useConsoleStore(s => s.setSearchQuery);
  const setErrorOnly = useConsoleStore(s => s.setErrorOnly);
  const setAutoScroll = useConsoleStore(s => s.setAutoScroll);
  const setTargetShard = useConsoleStore(s => s.setTargetShard);
  const clearLogs = useConsoleStore(s => s.clearLogs);
  const sendCommand = useConsoleStore(s => s.sendCommand);

  const [expression, setExpression] = useState('');
  const [toastHint, setToastHint] = useState<string | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const subHide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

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

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter(entry => {
      if (filterShard !== 'all' && entry.shard !== filterShard) return false;
      if (errorOnly && !entry.isError) return false;
      if (q && !entry.message.toLowerCase().includes(q) && !entry.shard.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [errorOnly, filterShard, logs, searchQuery]);

  const activeDetailRoom = useMemo(() => {
    if (!selectedRoom || !overview) return null;
    return (
      overview.rooms.find(r => r.name === selectedRoom.name && r.shard === selectedRoom.shard) ?? null
    );
  }, [overview, selectedRoom]);

  useEffect(() => {
    if (!autoScroll || filteredLogs.length === 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToEnd({animated: true});
    }, 60);
    return () => clearTimeout(timer);
  }, [autoScroll, filteredLogs.length]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: '演示流'};
    if (wsStatus.authenticated) return {tone: 'live', label: '实时推送'};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) return {tone: 'connecting', label: '重连中'};
    return {tone: 'offline', label: '未连接'};
  }, [mode, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const handleCopyLine = async (plainText: string) => {
    await Clipboard.setStringAsync(plainText);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast('已复制日志文本');
  };

  const handleRoomPress = (roomName: string, shardHint: string | null, fallbackShard: string) => {
    void Haptics.selectionAsync();
    const target = shardHint || fallbackShard || defaultShard;
    const match =
      overview?.rooms.find(r => r.name === roomName && r.shard === target) ??
      overview?.rooms.find(r => r.name === roomName);

    if (match) {
      openRoomDetail(match.name, match.shard);
      return;
    }
    showToast(`${roomName} 暂不在自有房间列表`);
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
    const idx = availableShards.indexOf(targetShard);
    const next = availableShards[(idx + 1) % availableShards.length];
    setTargetShard(next);
  };

  const tabBarClearance =
    Platform.OS === 'ios'
      ? insets.bottom >= 64
        ? insets.bottom + 8
        : Math.max(insets.bottom, 34) + 56
      : SPACING.md;

  const composerBottomPadding = keyboardVisible ? SPACING.sm : tabBarClearance;

  const renderLogItem = ({item}: {item: ConsoleLogEntry}) => {
    const parsed = parseConsoleMessage(item.message, {bgHex: palette.terminalBg});

    const rowBg = item.isError
      ? palette.terminalErrorBg
      : item.channel === 'result'
        ? palette.terminalResultBg
        : 'transparent';

    const leftBarColor = item.isError
      ? palette.danger
      : item.channel === 'result'
        ? palette.accent
        : 'transparent';

    return (
      <Pressable
        onLongPress={() => void handleCopyLine(parsed.plainText)}
        style={({pressed}) => [
          styles.logRow,
          {
            backgroundColor: pressed ? palette.bgPressed : rowBg,
            borderBottomColor: palette.separator,
          },
        ]}>
        <View style={[styles.semanticBar, {backgroundColor: leftBarColor}]} />

        <View style={styles.logContent}>
          <View style={styles.logMetaRow}>
            <Text style={[styles.logTime, {color: palette.textMuted}]}>
              {formatTimeShort(item.createdAt)}
            </Text>
            <View style={[styles.shardMini, {backgroundColor: palette.bgMuted}]}>
              <Text style={[styles.shardMiniText, {color: palette.textSecondary}]}>{item.shard}</Text>
            </View>
            {item.gameTick !== null ? (
              <Text style={[styles.logTick, {color: palette.textMuted}]}>t:{item.gameTick}</Text>
            ) : null}
            {parsed.channel ? (
              <Text style={[styles.channelText, {color: palette.textSecondary}]}>
                {parsed.channel}
              </Text>
            ) : null}
            {item.channel === 'result' ? (
              <Text style={[styles.channelText, {color: palette.accent}]}>返回值</Text>
            ) : null}
            {item.isError ? (
              <Text style={[styles.channelText, {color: palette.danger}]}>报错</Text>
            ) : null}
          </View>

          <Text
            style={[
              styles.logBody,
              {
                color: item.isError
                  ? palette.danger
                  : item.channel === 'command'
                    ? palette.textSecondary
                    : palette.textPrimary,
              },
            ]}>
            {parsed.segments.length > 0
              ? parsed.segments.map((seg, idx) => {
                  if (seg.type === 'break') return '\n';
                  if (seg.type === 'room') {
                    return (
                      <Text
                        key={idx}
                        onPress={() => handleRoomPress(seg.roomName, seg.shard, item.shard)}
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
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.topHeader}>
        <View style={styles.titleCluster}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>终端</Text>
          <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
        </View>

        <View style={styles.topActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={autoScroll ? '暂停自动滚底' : '恢复自动滚底'}
            onPress={() => {
              void Haptics.selectionAsync();
              setAutoScroll(!autoScroll);
            }}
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
                size={15}
                color={palette.accent}
                fallback={<Pause size={16} color={palette.accent} />}
              />
            ) : (
              <AppIcon
                sf="play.fill"
                size={15}
                color={palette.textPrimary}
                fallback={<Play size={16} color={palette.textPrimary} />}
              />
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空日志"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              clearLogs();
            }}
            style={({pressed}) => [
              styles.iconBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
            ]}>
            <AppIcon
              sf="trash"
              size={16}
              color={palette.textSecondary}
              fallback={<Trash2 size={16} color={palette.textSecondary} />}
            />
          </Pressable>
        </View>
      </View>

      <View style={styles.filterBar}>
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
                  {sh === 'all' ? '全部' : sh}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.searchRow}>
          <View style={[styles.searchBox, {backgroundColor: palette.bgInput}]}>
            <AppIcon
              sf="magnifyingglass"
              size={15}
              color={palette.textMuted}
              fallback={<Search size={15} color={palette.textMuted} />}
            />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索日志、房间或报错"
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, {color: palette.textPrimary}]}
            />
            {searchQuery ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除搜索"
                onPress={() => setSearchQuery('')}
                hitSlop={10}>
                <AppIcon
                  sf="xmark.circle.fill"
                  size={15}
                  color={palette.textMuted}
                  fallback={<X size={15} color={palette.textMuted} />}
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
            style={({pressed}) => [
              styles.errorToggle,
              {
                backgroundColor: errorOnly ? palette.dangerSoft : palette.bgInput,
                opacity: pressed ? 0.78 : 1,
              },
            ]}>
            <AppIcon
              sf="exclamationmark.triangle"
              size={14}
              color={errorOnly ? palette.danger : palette.textSecondary}
              fallback={
                <AlertTriangle size={14} color={errorOnly ? palette.danger : palette.textSecondary} />
              }
            />
            <Text style={[styles.errorToggleText, {color: errorOnly ? palette.danger : palette.textPrimary}]}>
              报错
            </Text>
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}>
        <View style={[styles.listWrap, {backgroundColor: palette.terminalBg}]}>
          <FlashList
            ref={listRef}
            data={filteredLogs}
            keyExtractor={item => String(item.id)}
            renderItem={renderLogItem}
            keyboardDismissMode="interactive"
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Text style={[styles.emptyTitle, {color: palette.textSecondary}]}>暂无匹配日志</Text>
                <Text style={[styles.emptySub, {color: palette.textMuted}]}>
                  长按任意日志行可复制 · 环缓冲上限 500 条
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
                  hitSlop={4}
                  style={({pressed}) => [
                    styles.historyChip,
                    {backgroundColor: palette.bgInput, opacity: pressed ? 0.7 : 1},
                  ]}>
                  <CornerDownLeft size={11} color={palette.textMuted} />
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
              accessibilityLabel={`切换发送目标分片，当前 ${targetShard}`}
              onPress={cycleTargetShard}
              style={({pressed}) => [
                styles.targetShardBtn,
                {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
              ]}>
              <Text style={[styles.targetShardText, {color: palette.accent}]}>{targetShard}</Text>
            </Pressable>

            <TextInput
              value={expression}
              onChangeText={setExpression}
              placeholder="输入 JS 表达式，如 Game.time"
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
              accessibilityLabel="发送控制台指令"
              disabled={!expression.trim() || sending}
              onPress={() => void handleSend()}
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
                  size={17}
                  weight="bold"
                  color={expression.trim() ? palette.accentText : palette.textMuted}
                  fallback={
                    <ArrowUp size={18} color={expression.trim() ? palette.accentText : palette.textMuted} />
                  }
                />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <RoomDetailModal
        visible={isFocused && Boolean(activeDetailRoom)}
        room={activeDetailRoom}
        loading={roomDetailLoading}
        error={roomDetailError}
        onClose={closeRoomDetail}
        onRefresh={() => {
          if (activeDetailRoom && mode !== 'unauthenticated') {
            void refreshRoomDetail(
              {serverUrl, token: token ?? '', mode},
              activeDetailRoom.name,
              activeDetailRoom.shard,
            );
          }
        }}
      />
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
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.sm,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBar: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  shardChips: {
    gap: SPACING.sm,
  },
  shardChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shardChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 8,
  },
  errorToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorToggleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  listWrap: {
    flex: 1,
    position: 'relative',
  },
  logListContent: {
    paddingBottom: SPACING.md,
  },
  logRow: {
    flexDirection: 'row',
    paddingRight: SPACING.lg,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  semanticBar: {
    width: 2,
    borderRadius: 1,
    marginLeft: 6,
    marginRight: 10,
  },
  logContent: {
    flex: 1,
    gap: 4,
  },
  logMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  logTime: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  shardMini: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 5,
  },
  shardMiniText: {
    fontSize: 10,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  logTick: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  channelText: {
    fontSize: 11,
    fontWeight: '600',
  },
  logBody: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: MONO_FONT,
  },
  emptyWrap: {
    paddingTop: 64,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
  },
  toast: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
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
    paddingTop: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.sm,
  },
  historyChips: {
    gap: 6,
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 10,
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
    gap: SPACING.sm,
  },
  targetShardBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetShardText: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  commandInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 14,
    fontSize: 13,
    fontFamily: MONO_FONT,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
