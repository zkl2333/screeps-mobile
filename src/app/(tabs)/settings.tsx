import * as Haptics from 'expo-haptics';
import {
  Activity,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import React, {useMemo} from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatUpdated} from '@core/format';
import {SERVER_PRESETS, resolveApiRoot, resolveWsUrl} from '@core/screeps-routing';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {RADIUS, SPACING, type ThemePreference} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const THEME_OPTIONS: Array<{id: ThemePreference; label: string}> = [
  {id: 'system', label: '跟随系统'},
  {id: 'dark', label: '深色模式'},
  {id: 'light', label: '浅色模式'},
];

export default function SettingsScreen() {
  const {palette} = useTheme();
  const mode = useAuthStore(s => s.mode);
  const username = useAuthStore(s => s.username);
  const userId = useAuthStore(s => s.userId);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const switchServerOrAccount = useAuthStore(s => s.switchServerOrAccount);
  const logout = useAuthStore(s => s.logout);

  const themePreference = useSettingsStore(s => s.themePreference);
  const setThemePreference = useSettingsStore(s => s.setThemePreference);

  const wsStatus = useConsoleStore(s => s.wsStatus);
  const lastServerTime = useConsoleStore(s => s.lastServerTime);
  const logs = useConsoleStore(s => s.logs);
  const reconnectWs = useConsoleStore(s => s.reconnectWs);

  const serverTitle = useMemo(() => {
    if (serverPreset === 'custom') return '自定义服务器';
    return SERVER_PRESETS.find(p => p.id === serverPreset)?.label ?? '正式服';
  }, [serverPreset]);

  const apiRoot = useMemo(() => resolveApiRoot(defaultShard, serverUrl), [defaultShard, serverUrl]);
  const wsUrl = useMemo(() => resolveWsUrl(serverUrl), [serverUrl]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: '演示模式'};
    if (wsStatus.authenticated) return {tone: 'live', label: '已认证推送'};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) return {tone: 'connecting', label: '重连中'};
    return {tone: 'offline', label: '未连接'};
  }, [mode, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const handleConfirmLogout = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert('退出登录', '将断开实时连接并清除本机钥匙串保存的 Auth Token，确认继续吗？', [
      {text: '取消', style: 'cancel'},
      {
        text: '确认退出',
        style: 'destructive',
        onPress: () => {
          void logout();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={[styles.topBar, {borderBottomColor: palette.border}]}>
        <Text style={[styles.topTitle, {color: palette.textPrimary}]}>设置</Text>
        <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}>
        <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.cardHead}>
            <Server size={16} color={palette.accent} />
            <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>当前账号与服务器</Text>
          </View>

          <View style={styles.kvList}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>指挥官</Text>
              <Text style={[styles.kvValue, {color: palette.textPrimary}]}>
                {username ?? '—'} {mode === 'demo' ? '(演示)' : ''}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>服务器</Text>
              <Text style={[styles.kvValue, {color: palette.textPrimary}]}>{serverTitle}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>用户 ID</Text>
              <Text style={[styles.kvMono, {color: palette.textSecondary}]}>{userId ?? '—'}</Text>
            </View>
          </View>

          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                switchServerOrAccount();
              }}
              style={[styles.secondaryBtn, {backgroundColor: palette.bgInput, borderColor: palette.borderStrong}]}>
              <Text style={[styles.secondaryBtnText, {color: palette.textPrimary}]}>切换服务器 / 重登</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={handleConfirmLogout}
              style={[styles.dangerBtn, {backgroundColor: palette.dangerSoft, borderColor: `${palette.danger}55`}]}>
              <LogOut size={15} color={palette.danger} />
              <Text style={[styles.dangerBtnText, {color: palette.danger}]}>退出登录</Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.cardHead}>
            <Palette size={16} color={palette.violet} />
            <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>外观主题</Text>
          </View>

          <View style={[styles.segmented, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
            {THEME_OPTIONS.map(opt => {
              const selected = themePreference === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityState={{selected}}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void setThemePreference(opt.id);
                  }}
                  style={[
                    styles.segBtn,
                    selected && {backgroundColor: palette.accent},
                  ]}>
                  <Text
                    style={[
                      styles.segLabel,
                      {color: selected ? palette.accentText : palette.textSecondary},
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.cardHead}>
            <Activity size={16} color={palette.success} />
            <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>连接诊断</Text>
          </View>

          <View style={styles.kvList}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>API Root</Text>
              <Text style={[styles.kvMono, {color: palette.textSecondary}]} numberOfLines={1}>
                {apiRoot}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>WS 地址</Text>
              <Text style={[styles.kvMono, {color: palette.textSecondary}]} numberOfLines={1}>
                {wsUrl}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>最近消息帧</Text>
              <Text style={[styles.kvValue, {color: palette.textPrimary}]}>
                {formatUpdated(wsStatus.lastMessageAt)}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textMuted}]}>重连次数 / 缓存日志</Text>
              <Text style={[styles.kvValue, {color: palette.textPrimary}]}>
                {wsStatus.reconnectAttempts} 次 · {logs.length} / 500 条
              </Text>
            </View>
            {lastServerTime ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvLabel, {color: palette.textMuted}]}>服务器时钟</Text>
                <Text style={[styles.kvMono, {color: palette.textSecondary}]}>
                  {new Date(lastServerTime).toLocaleTimeString('zh-CN')}
                </Text>
              </View>
            ) : null}
            {wsStatus.lastError ? (
              <Text style={[styles.diagError, {color: palette.danger}]}>最近异常：{wsStatus.lastError}</Text>
            ) : null}
          </View>

          {mode === 'live' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                reconnectWs();
              }}
              style={[styles.secondaryBtn, {backgroundColor: palette.bgInput, borderColor: palette.borderStrong}]}>
              <RefreshCw size={15} color={palette.accent} />
              <Text style={[styles.secondaryBtnText, {color: palette.textPrimary}]}>手动重连 WebSocket</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.cardHead}>
            <ShieldCheck size={16} color={palette.success} />
            <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>安全原则与阶段路线</Text>
          </View>
          <Text style={[styles.noteText, {color: palette.textSecondary}]}>
            • 纯官方通用客户端：直连 official/season/PTR 或自定义服务器，绝不调用 /api/user/memory，零消耗 Memory 额度。
          </Text>
          <View style={styles.roadmapList}>
            <View style={styles.roadmapItem}>
              <Sparkles size={14} color={palette.accent} />
              <Text style={[styles.roadmapText, {color: palette.textSecondary}]}>
                阶段 1（当前）：Token 钥匙串鉴权、多 shard 总览、房间详情、WS 实时终端与 REST 指令下发。
              </Text>
            </View>
            <View style={styles.roadmapItem}>
              <Sparkles size={14} color={palette.textMuted} />
              <Text style={[styles.roadmapText, {color: palette.textMuted}]}>
                阶段 2：1:1 实时房间画布渲染与 Skia GPU 世界大地图浏览。
              </Text>
            </View>
            <View style={styles.roadmapItem}>
              <Sparkles size={14} color={palette.textMuted} />
              <Text style={[styles.roadmapText, {color: palette.textMuted}]}>
                阶段 3：帝国防务告警中心、建筑墙壁/城墙耐久巡检与多服资源矩阵。
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  topTitle: {
    fontSize: 22,
    fontWeight: '800',
  },
  content: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: Platform.OS === 'ios' ? 110 : 90,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  kvList: {
    gap: 8,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  kvLabel: {
    fontSize: 13,
  },
  kvValue: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  kvMono: {
    fontSize: 12,
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
    flexShrink: 1,
    textAlign: 'right',
  },
  diagError: {
    fontSize: 12,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  dangerBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  segmented: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  noteText: {
    fontSize: 13,
    lineHeight: 19,
  },
  roadmapList: {
    gap: 8,
  },
  roadmapItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  roadmapText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
});
