import * as Haptics from 'expo-haptics';
import React, {useMemo} from 'react';
import {Alert, Platform, ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatUpdated} from '@core/format';
import {SERVER_PRESETS, resolveApiRoot, resolveWsUrl} from '@core/screeps-routing';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {SegmentedControl} from '@/components/SegmentedControl';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {SPACING, TYPOGRAPHY, type ThemePreference} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const THEME_OPTIONS: Array<{value: ThemePreference; label: string}> = [
  {value: 'system', label: '跟随系统'},
  {value: 'dark', label: '深色'},
  {value: 'light', label: '浅色'},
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
    if (wsStatus.authenticated) return {tone: 'live', label: '已连接'};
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
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}>
        <View style={styles.largeHeader}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>设置</Text>
          <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
        </View>

        <GroupedSection title="账号与服务器">
          <GroupedRow
            label="指挥官"
            value={mode === 'demo' ? `${username ?? '—'} · 演示` : (username ?? '—')}
          />
          <GroupedRow label="服务器" value={serverTitle} />
          <GroupedRow label="用户 ID" value={userId ?? '—'} monoValue />
          <GroupedRow
            label="切换服务器或账号"
            accent
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              switchServerOrAccount();
            }}
          />
        </GroupedSection>

        <GroupedSection title="外观">
          <View style={styles.themeSegWrap}>
            <SegmentedControl
              options={THEME_OPTIONS}
              value={themePreference}
              onChange={pref => {
                void setThemePreference(pref);
              }}
            />
          </View>
        </GroupedSection>

        <GroupedSection title="连接诊断">
          <GroupedRow label="API Root" value={apiRoot} monoValue />
          <GroupedRow label="WS 地址" value={wsUrl} monoValue />
          <GroupedRow label="最近消息帧" value={formatUpdated(wsStatus.lastMessageAt)} />
          <GroupedRow
            label="重连与缓存"
            value={`${wsStatus.reconnectAttempts} 次 · ${logs.length}/500 条`}
            isLast={!lastServerTime && !wsStatus.lastError && mode !== 'live'}
          />
          {lastServerTime ? (
            <GroupedRow
              label="服务器时钟"
              value={new Date(lastServerTime).toLocaleTimeString('zh-CN')}
              monoValue
              isLast={!wsStatus.lastError && mode !== 'live'}
            />
          ) : null}
          {wsStatus.lastError ? (
            <GroupedRow
              label="最近异常"
              subtitle={wsStatus.lastError}
              destructive
              isLast={mode !== 'live'}
            />
          ) : null}
          {mode === 'live' ? (
            <GroupedRow
              label="手动重连 WebSocket"
              accent
              isLast
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                reconnectWs();
              }}
            />
          ) : null}
        </GroupedSection>

        <GroupedSection
          title="关于与路线"
          footer="纯官方通用客户端：直连 official/season/PTR 或自定义服务器，绝不调用 /api/user/memory，零消耗 Memory 额度。">
          <GroupedRow
            label="阶段 1 · 当前版本"
            subtitle="Token 钥匙串鉴权、多 shard 总览、房间详情与实时终端"
          />
          <GroupedRow
            label="阶段 2"
            subtitle="1:1 实时房间画布渲染与 Skia GPU 世界大地图浏览"
          />
          <GroupedRow
            label="阶段 3"
            subtitle="帝国防务告警中心、建筑墙壁与城墙耐久巡检及库存矩阵"
            isLast
          />
        </GroupedSection>

        <GroupedSection>
          <GroupedRow
            label="退出登录"
            destructive
            centered
            isLast
            onPress={handleConfirmLogout}
          />
        </GroupedSection>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    gap: SPACING.xl,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  largeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: SPACING.xs,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  themeSegWrap: {
    padding: SPACING.md,
  },
});
