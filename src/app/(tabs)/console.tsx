import {FlashList, type FlashListRef} from '@shopify/flash-list';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  CornerDownLeft,
  Pause,
  Play,
  Search,
  Send,
  Terminal,
  Trash2,
  X,
} from 'lucide-react-native';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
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
  getChannelBadgeTone,
  parseConsoleMessage,
  type ChannelTone,
} from '@core/console-format';
import {formatTimeShort} from '@core/format';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export default function ConsoleScreen() {
  const {palette} = useTheme();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlashListRef<ConsoleLogEntry> | null>(null);

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const overview = useOverviewStore(s => s.overview);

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
  const [copiedHint, setCopiedHint] = useState<string | null>(null);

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

  const channelToneStyles: Record<ChannelTone, {bg: string; text: string}> = {
    amber: {bg: palette.warningSoft, text: palette.warning},
    rose: {bg: palette.dangerSoft, text: palette.danger},
    sky: {bg: palette.accentSoft, text: palette.accent},
    teal: {bg: palette.successSoft, text: palette.success},
    emerald: {bg: palette.successSoft, text: palette.success},
    violet: {bg: palette.violetSoft, text: palette.violet},
    neutral: {bg: palette.bgMuted, text: palette.textSecondary},
  };

  const handleCopyLine = async (plainText: string) => {
    await Clipboard.setStringAsync(plainText);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedHint('已复制日志文本');
    setTimeout(() => setCopiedHint(null), 1800);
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

  const renderLogItem = ({item}: {item: ConsoleLogEntry}) => {
    const parsed = parseConsoleMessage(item.message, {bgHex: palette.terminalBg});
    const tone = getChannelBadgeTone(parsed.channel);
    const toneColor = channelToneStyles[tone];

    const rowBg = item.isError
      ? palette.terminalErrorBg
      : item.channel === 'result'
        ? palette.terminalResultBg
        : 'transparent';

    const leftBorderColor = item.isError
      ? palette.danger
      : item.channel === 'result'
        ? palette.accent
        : item.channel === 'command'
          ? palette.violet
          : 'transparent';

    return (
      <Pressable
        onLongPress={() => void handleCopyLine(parsed.plainText)}
        style={({pressed}) => [
          styles.logRow,
          {
            backgroundColor: pressed ? palette.bgMuted : rowBg,
            borderLeftColor: leftBorderColor,
            borderBottomColor: palette.border,
          },
        ]}>
        <View style={styles.logMetaRow}>
          <Text style={[styles.logTime, {color: palette.textMuted}]}>{formatTimeShort(item.createdAt)}</Text>
          <View style={[styles.shardMini, {backgroundColor: palette.bgMuted}]}>
            <Text style={[styles.shardMiniText, {color: palette.textSecondary}]}>{item.shard}</Text>
          </View>
          {item.gameTick !== null ? (
            <Text style={[styles.logTick, {color: palette.textMuted}]}>t:{item.gameTick}</Text>
          ) : null}
          {parsed.channel ? (
            <View style={[styles.channelTag, {backgroundColor: toneColor.bg}]}>
              <Text style={[styles.channelTagText, {color: toneColor.text}]}>{parsed.channel}</Text>
            </View>
          ) : null}
          {item.channel === 'result' ? (
            <View style={[styles.channelTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.channelTagText, {color: palette.accent}]}>返回值</Text>
            </View>
          ) : null}
          {item.isError ? (
            <View style={[styles.channelTag, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.channelTagText, {color: palette.danger}]}>报错</Text>
            </View>
          ) : null}
        </View>

        <Text
          style={[
            styles.logBody,
            {
              color: item.isError
                ? palette.danger
                : item.channel === 'command'
                  ? palette.violet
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
                      style={{
                        color: seg.color || palette.accent,
                        fontWeight: '700',
                        textDecorationLine: 'underline',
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
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
      <View style={[styles.topBar, {borderBottomColor: palette.border}]}>
        <View style={styles.titleCluster}>
          <Terminal size={19} color={palette.accent} />
          <Text style={[styles.topTitle, {color: palette.textPrimary}]}>实时终端</Text>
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
            style={[
              styles.iconBtn,
              {
                backgroundColor: autoScroll ? palette.accentSoft : palette.bgCard,
                borderColor: autoScroll ? palette.accent : palette.border,
              },
            ]}>
            {autoScroll ? (
              <Pause size={16} color={palette.accent} />
            ) : (
              <Play size={16} color={palette.textPrimary} />
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空日志"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              clearLogs();
            }}
            style={[styles.iconBtn, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
            <Trash2 size={16} color={palette.textSecondary} />
          </Pressable>
        </View>
      </View>

      <View style={[styles.filterBar, {borderBottomColor: palette.border, backgroundColor: palette.bgElevated}]}>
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
                style={[
                  styles.shardChip,
                  {
                    backgroundColor: active ? palette.accent : palette.bgInput,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.shardChipText,
                    {color: active ? palette.accentText : palette.textSecondary},
                  ]}>
                  {sh === 'all' ? '全部' : sh}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.searchRow}>
          <View style={[styles.searchBox, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
            <Search size={15} color={palette.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索日志、房间或报错…"
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, {color: palette.textPrimary}]}
            />
            {searchQuery ? (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <X size={15} color={palette.textMuted} />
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
            style={[
              styles.errorToggle,
              {
                backgroundColor: errorOnly ? palette.dangerSoft : palette.bgInput,
                borderColor: errorOnly ? palette.danger : palette.border,
              },
            ]}>
            <AlertTriangle size={14} color={errorOnly ? palette.danger : palette.textMuted} />
            <Text style={[styles.errorToggleText, {color: errorOnly ? palette.danger : palette.textSecondary}]}>
              只看报错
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
                  长按任意日志行可快速复制 · 环缓冲上限 500 条
                </Text>
              </View>
            }
            contentContainerStyle={styles.logListContent}
          />

          {copiedHint ? (
            <View style={[styles.toast, {backgroundColor: palette.bgCard, borderColor: palette.accent}]}>
              <Text style={[styles.toastText, {color: palette.accent}]}>{copiedHint}</Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.composerWrap, {backgroundColor: palette.bgElevated, borderTopColor: palette.border}]}>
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
                  style={[styles.historyChip, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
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
              style={[styles.targetShardBtn, {backgroundColor: palette.accentSoft, borderColor: `${palette.accent}44`}]}>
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
                  borderColor: palette.borderStrong,
                  color: palette.textPrimary,
                },
              ]}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="发送控制台指令"
              disabled={!expression.trim() || sending}
              onPress={() => void handleSend()}
              style={[
                styles.sendBtn,
                {
                  backgroundColor: expression.trim() ? palette.accent : palette.bgMuted,
                },
              ]}>
              {sending ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <Send size={17} color={expression.trim() ? palette.accentText : palette.textMuted} />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBar: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    gap: SPACING.sm,
  },
  shardChips: {
    gap: 6,
  },
  shardChip: {
    minHeight: 30,
    paddingHorizontal: 11,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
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
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 6,
  },
  errorToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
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
    paddingBottom: SPACING.md,
  },
  logRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderLeftWidth: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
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
  },
  shardMini: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  shardMiniText: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  logTick: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  channelTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  channelTagText: {
    fontSize: 10,
    fontWeight: '700',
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
    fontSize: 15,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 12,
    textAlign: 'center',
  },
  toast: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '700',
  },
  composerWrap: {
    borderTopWidth: 1,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
    paddingHorizontal: SPACING.md,
    gap: 8,
  },
  historyChips: {
    gap: 6,
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    maxWidth: 180,
  },
  historyText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  targetShardBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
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
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13,
    fontFamily: MONO_FONT,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
