import * as Haptics from 'expo-haptics';
import {useFocusEffect, useRouter} from 'expo-router';
import {Check, MoreHorizontal, Plus} from 'lucide-react-native';
import React, {useCallback, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatAppVersion} from '@core/app-update';
import {
  computeGclProgress,
  computeGplProgress,
  formatNumber,
  formatUpdated,
} from '@core/format';
import {
  SERVER_PRESETS,
  formatServerDisplayHost,
  resolveApiRoot,
  resolveWsUrl,
  type ServerPresetId,
} from '@core/screeps-routing';
import {formatByteSize} from '@core/storage-stats';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {PlayerBadge} from '@/components/PlayerBadge';
import {SegmentedControl} from '@/components/SegmentedControl';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import type {AccountProfile} from '@/storage/secure-storage';
import {useAppUpdateStore} from '@/stores/useAppUpdateStore';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {usePowerCreepsStore} from '@/stores/usePowerCreepsStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {RADIUS, SPACING, TYPOGRAPHY, type ThemePreference} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {measureStorageOverview} from '@/utils/cache-manager';

const THEME_OPTIONS: Array<{value: ThemePreference; label: string}> = [
  {value: 'system', label: '跟随系统'},
  {value: 'dark', label: '深色'},
  {value: 'light', label: '浅色'},
];

function getPresetTagLabel(preset: ServerPresetId): string {
  if (preset === 'custom') return '私服';
  return SERVER_PRESETS.find(p => p.id === preset)?.shortLabel ?? '正式服';
}

export default function AccountScreen() {
  const {palette, isDark} = useTheme();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const profiles = useAuthStore(s => s.profiles);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const username = useAuthStore(s => s.username);
  const userId = useAuthStore(s => s.userId);
  const badge = useAuthStore(s => s.badge);
  const token = useAuthStore(s => s.token);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const beginAddProfile = useAuthStore(s => s.beginAddProfile);
  const switchProfile = useAuthStore(s => s.switchProfile);
  const removeProfile = useAuthStore(s => s.removeProfile);
  const enterDemoMode = useAuthStore(s => s.enterDemoMode);
  const logout = useAuthStore(s => s.logout);

  const overview = useOverviewStore(s => s.overview);
  const themePreference = useSettingsStore(s => s.themePreference);
  const setThemePreference = useSettingsStore(s => s.setThemePreference);

  const wsStatus = useConsoleStore(s => s.wsStatus);
  const lastServerTime = useConsoleStore(s => s.lastServerTime);
  const logs = useConsoleStore(s => s.logs);
  const reconnectWs = useConsoleStore(s => s.reconnectWs);
  const unreadCount = useMessagesStore(s => s.unreadCount);
  const powerCreepsCount = usePowerCreepsStore(s => s.creeps.length);
  const powerCreepsLoaded = usePowerCreepsStore(s => s.loaded);

  const installedVersionName = useAppUpdateStore(s => s.installedVersionName);
  const installedVersionCode = useAppUpdateStore(s => s.installedVersionCode);
  const updateCheckPhase = useAppUpdateStore(s => s.checkPhase);
  const updateManifest = useAppUpdateStore(s => s.manifest);
  const checkForUpdate = useAppUpdateStore(s => s.checkForUpdate);
  const openUpdateModal = useAppUpdateStore(s => s.openUpdateModal);
  const hasAvailableAndroidUpdate =
    Platform.OS === 'android' &&
    Boolean(updateManifest && updateManifest.versionCode > installedVersionCode);

  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [storageTotalBytes, setStorageTotalBytes] = useState<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void measureStorageOverview(isDark)
        .then(report => {
          if (active) {
            setStorageTotalBytes(report.totalBytes);
          }
        })
        .catch(() => {
          // Ignore transient storage probe failure on account tab
        });
      return () => {
        active = false;
      };
    }, [isDark]),
  );

  const apiRoot = useMemo(() => resolveApiRoot(defaultShard, serverUrl), [defaultShard, serverUrl]);
  const wsUrl = useMemo(() => resolveWsUrl(serverUrl), [serverUrl]);

  const gcl = useMemo(() => computeGclProgress(overview?.account.gcl ?? 0), [overview?.account.gcl]);
  const gpl = useMemo(() => computeGplProgress(overview?.account.power ?? 0), [overview?.account.power]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: '演示模式'};
    if (wsStatus.authenticated) return {tone: 'live', label: '已连接'};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) return {tone: 'connecting', label: '重连中'};
    return {tone: 'offline', label: '未连接'};
  }, [mode, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const handleOpenAddProfile = (editId: string | null = null) => {
    void Haptics.selectionAsync();
    beginAddProfile(editId);
    router.push('/login');
  };

  const handleSwitchToProfile = async (profile: AccountProfile) => {
    if (mode === 'live' && activeProfileId === profile.id) {
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSwitchingId(profile.id);
    const ok = await switchProfile(profile.id);
    setSwitchingId(null);
    if (!ok) {
      router.push('/login');
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const handleManageProfile = (profile: AccountProfile) => {
    void Haptics.selectionAsync();
    const isCurrent = mode === 'live' && activeProfileId === profile.id;
    const buttons: Array<{
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }> = [];

    if (!isCurrent) {
      buttons.push({
        text: '切换到此档案',
        onPress: () => {
          void handleSwitchToProfile(profile);
        },
      });
    }

    buttons.push({
      text: '编辑或重新鉴权',
      onPress: () => handleOpenAddProfile(profile.id),
    });

    buttons.push({
      text: '删除档案',
      style: 'destructive',
      onPress: () => {
        Alert.alert(
          '删除服务器档案',
          `确认删除「${profile.username} (${formatServerDisplayHost(profile.serverUrl)})」并清除对应 Keychain 凭据吗？`,
          [
            {text: '取消', style: 'cancel'},
            {
              text: '删除',
              style: 'destructive',
              onPress: () => {
                void removeProfile(profile.id);
              },
            },
          ],
        );
      },
    });

    buttons.push({text: '取消', style: 'cancel'});

    Alert.alert(
      profile.username,
      `${getPresetTagLabel(profile.serverPreset)} · ${formatServerDisplayHost(profile.serverUrl)}`,
      buttons,
    );
  };

  const handleConfirmLogout = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      mode === 'demo' ? '退出演示模式' : '退出当前登录',
      mode === 'demo'
        ? '将返回登录与服务器档案配置页面，确认继续吗？'
        : '将断开当前实时连接并清除当前档案在钥匙串中的 Auth Token（其余已保存档案不受影响），确认继续吗？',
      [
        {text: '取消', style: 'cancel'},
        {
          text: mode === 'demo' ? '退出' : '确认退出',
          style: 'destructive',
          onPress: () => {
            void logout();
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}>
        <View style={styles.largeHeader}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>账户</Text>
          <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
        </View>

        <View style={[styles.profileHeroCard, {backgroundColor: palette.bgCard}]}>
          <View style={styles.profileHeroTop}>
            <PlayerBadge
              username={overview?.account.username ?? username}
              badge={overview?.account.badge ?? badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={56}
            />
            <View style={styles.profileHeroInfo}>
              <Text style={[styles.profileHeroName, {color: palette.textPrimary}]} numberOfLines={1}>
                {overview?.account.username ?? username ?? '未登录'}
              </Text>
              <Text style={[styles.profileHeroSub, {color: palette.textSecondary}]} numberOfLines={1}>
                {getPresetTagLabel(serverPreset)} · {formatServerDisplayHost(serverUrl)}
              </Text>
              <Text style={[styles.profileHeroUid, {color: palette.textMuted}]} numberOfLines={1}>
                ID: {userId ?? '—'}
              </Text>
            </View>
          </View>

          <View style={[styles.heroMetricsDivider, {backgroundColor: palette.separator}]} />

          <View style={styles.heroMetricsRow}>
            <View style={styles.heroMetricItem}>
              <Text style={[styles.heroMetricLabel, {color: palette.textMuted}]}>GCL</Text>
              <Text
                style={[styles.heroMetricValue, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}>
                Lv.{gcl.level}
              </Text>
            </View>
            <View style={styles.heroMetricItem}>
              <Text style={[styles.heroMetricLabel, {color: palette.textMuted}]}>GPL</Text>
              <Text
                style={[styles.heroMetricValue, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}>
                Lv.{gpl.level}
              </Text>
            </View>
            <View style={styles.heroMetricItem}>
              <Text style={[styles.heroMetricLabel, {color: palette.textMuted}]}>Credits</Text>
              <Text
                style={[styles.heroMetricValue, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}>
                {formatNumber(overview?.account.money ?? 0)}
              </Text>
            </View>
          </View>
        </View>

        <GroupedSection
          title="服务器与账号档案"
          rightTitle={`${profiles.length} 个已保存`}
          footer="每个档案的 Auth Token 均独立保存在本机系统钥匙串中，可随时无缝切换官方服、赛季服与局域网私服。">
          {profiles.map(profile => {
            const isActive = mode === 'live' && activeProfileId === profile.id;
            const isSwitching = switchingId === profile.id;
            return (
              <GroupedRow
                key={profile.id}
                accessibilityLabel={`切换到档案 ${profile.username}`}
                onPress={() => void handleSwitchToProfile(profile)}>
                <View style={styles.profileRowInner}>
                  <PlayerBadge
                    username={profile.username}
                    badge={profile.badge}
                    serverUrl={profile.serverUrl}
                    token={isActive ? token : null}
                    mode="live"
                    size={36}
                  />
                  <View style={styles.profileRowMeta}>
                    <View style={styles.profileNameLine}>
                      <Text style={[styles.profileRowName, {color: palette.textPrimary}]} numberOfLines={1}>
                        {profile.username}
                      </Text>
                      <View style={[styles.presetTag, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.presetTagText, {color: palette.textSecondary}]}>
                          {getPresetTagLabel(profile.serverPreset)}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.profileRowHost, {color: palette.textSecondary}]} numberOfLines={1}>
                      {formatServerDisplayHost(profile.serverUrl)}
                    </Text>
                  </View>
                  <View style={styles.profileRowActions}>
                    {isSwitching ? (
                      <ActivityIndicator size="small" color={palette.accent} />
                    ) : isActive ? (
                      <AppIcon
                        sf="checkmark"
                        size={15}
                        weight="semibold"
                        color={palette.accent}
                        fallback={<Check size={16} color={palette.accent} />}
                      />
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`管理档案 ${profile.username}`}
                      hitSlop={10}
                      onPress={() => handleManageProfile(profile)}
                      style={({pressed}) => [styles.moreBtn, {opacity: pressed ? 0.5 : 1}]}>
                      <AppIcon
                        sf="ellipsis.circle"
                        size={18}
                        color={palette.textSecondary}
                        fallback={<MoreHorizontal size={18} color={palette.textSecondary} />}
                      />
                    </Pressable>
                  </View>
                </View>
              </GroupedRow>
            );
          })}

          <GroupedRow
            label="添加服务器或账号"
            accent
            left={
              <AppIcon
                sf="plus.circle.fill"
                size={20}
                color={palette.accent}
                fallback={<Plus size={18} color={palette.accent} />}
              />
            }
            showChevron
            isLast={mode === 'demo'}
            onPress={() => handleOpenAddProfile(null)}
          />

          {mode !== 'demo' ? (
            <GroupedRow
              label="切换到演示模式"
              subtitle="离线预览多 shard 房间、统计与终端"
              showChevron
              isLast
              onPress={() => {
                void Haptics.selectionAsync();
                enterDemoMode();
              }}
            />
          ) : null}
        </GroupedSection>

        <GroupedSection title="社区与功能">
          <GroupedRow
            label="站内信（Messages）"
            value={unreadCount > 0 ? undefined : '查看对话'}
            right={
              unreadCount > 0 ? (
                <View style={[styles.unreadBadge, {backgroundColor: palette.danger}]}>
                  <Text style={styles.unreadBadgeText}>
                    {unreadCount > 99 ? '99+' : String(unreadCount)}
                  </Text>
                </View>
              ) : undefined
            }
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/messages');
            }}
          />
          <GroupedRow
            label="全球排行榜与玩家搜索"
            value="GCL · Power"
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/leaderboard');
            }}
          />
          <GroupedRow
            label="超能系统（Power Creeps）"
            value={
              powerCreepsLoaded
                ? `${powerCreepsCount} 台 · GPL Lv.${gpl.level}`
                : `GPL Lv.${gpl.level}`
            }
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/power-creeps');
            }}
          />
          <GroupedRow
            label="跨镜面 CPU 分配"
            value={overview?.account.cpu ? `${overview.account.cpu} CPU` : '额度分配'}
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/cpu-shards');
            }}
          />
          <GroupedRow
            label="代码分支与源码"
            value="分支管理"
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/branches');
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

        <GroupedSection title="数据与存储">
          <GroupedRow
            label="存储空间"
            value={storageTotalBytes === null ? '计算中…' : formatByteSize(storageTotalBytes)}
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/storage');
            }}
          />
        </GroupedSection>

        {Platform.OS === 'android' ? (
          <GroupedSection title="应用版本与更新">
            <GroupedRow
              label="当前版本"
              value={formatAppVersion(installedVersionName, installedVersionCode)}
              right={
                hasAvailableAndroidUpdate && updateManifest ? (
                  <View style={[styles.updateBadge, {backgroundColor: palette.successSoft}]}>
                    <Text style={[styles.updateBadgeText, {color: palette.success}]}>
                      可更新 v{updateManifest.versionName}
                    </Text>
                  </View>
                ) : undefined
              }
              showChevron={hasAvailableAndroidUpdate}
              onPress={
                hasAvailableAndroidUpdate
                  ? () => {
                      void Haptics.selectionAsync();
                      openUpdateModal();
                    }
                  : undefined
              }
            />
            <GroupedRow
              label="检查更新"
              subtitle="更新源：GitHub Releases（SHA-256 校验）"
              right={
                updateCheckPhase === 'checking' ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : undefined
              }
              showChevron={updateCheckPhase !== 'checking'}
              isLast
              onPress={() => {
                if (updateCheckPhase === 'checking') {
                  return;
                }
                void Haptics.selectionAsync();
                void checkForUpdate({manual: true});
              }}
            />
          </GroupedSection>
        ) : null}

        <GroupedSection
          title="连接诊断"
          footer="纯官方通用客户端：直连 official/season/PTR 或自定义服务器，绝不调用 /api/user/memory，零消耗 Memory 额度。">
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

        <GroupedSection>
          <GroupedRow
            label={mode === 'demo' ? '退出演示模式' : '退出当前登录'}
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
    paddingBottom: Platform.OS === 'ios' ? 112 : 24,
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
  profileHeroCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  profileHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  profileHeroInfo: {
    flex: 1,
    gap: 2,
  },
  profileHeroName: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  profileHeroSub: {
    fontSize: 13,
    fontWeight: '500',
  },
  profileHeroUid: {
    fontSize: 11,
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  heroMetricsDivider: {
    height: StyleSheet.hairlineWidth,
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroMetricItem: {
    flex: 1,
    gap: 2,
  },
  heroMetricLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  heroMetricValue: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  profileRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  profileRowMeta: {
    flex: 1,
    gap: 2,
  },
  profileNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  profileRowName: {
    fontSize: 16,
    fontWeight: '600',
    flexShrink: 1,
  },
  presetTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  presetTagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  profileRowHost: {
    fontSize: 12,
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  profileRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  moreBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSegWrap: {
    padding: SPACING.md,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  updateBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  updateBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
