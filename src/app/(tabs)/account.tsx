import * as Haptics from 'expo-haptics';
import {useFocusEffect, useRouter} from 'expo-router';
import {Check, MoreHorizontal, Plus} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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

import {isOverviewMatchingAccount} from '@core/account-buckets';
import {formatAppVersion} from '@core/app-update';
import {formatOtaRuntimeInfo, getPlatformUpdateUiPolicy} from '@core/ota-update';
import {
  computeGclProgress,
  computeGplProgress,
  formatUpdated,
  type CompactNumberStylePreference,
} from '@core/format';
import {formatCompactCredits, formatCreditPrice} from '@core/market';
import {getIntlLocale, type LanguagePreference} from '@core/i18n';
import {
  evaluateRateLimitAlert,
  formatRateLimitDuration,
  isOfficialRateLimitServer,
} from '@core/rate-limit';
import {
  getServerPresets,
  formatServerDisplayHost,
  resolveApiRoot,
  type ServerPresetId,
} from '@core/screeps-routing';
import {formatByteSize} from '@core/storage-stats';
import {AppIcon} from '@/components/AppIcon';
import {AuthExpiredBanner} from '@/components/AuthExpiredBanner';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {PlayerBadge} from '@/components/PlayerBadge';
import {RateLimitPill} from '@/components/RateLimitPill';
import {SegmentedControl} from '@/components/SegmentedControl';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {AccountProfile} from '@/storage/secure-storage';
import {useWebShortcutsStore} from '@/stores/useWebShortcutsStore';
import {useAppUpdateStore} from '@/stores/useAppUpdateStore';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOtaUpdateStore} from '@/stores/useOtaUpdateStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {usePowerCreepsStore} from '@/stores/usePowerCreepsStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {useSppPanelStore} from '@/stores/useSppPanelStore';
import {RADIUS, SPACING, TYPOGRAPHY, type ThemePreference} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {measureStorageTotalBytesFast} from '@/utils/cache-manager';
import {scheduleAfterFrameIdle} from '@/utils/schedule-idle';

export default function AccountScreen() {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const router = useRouter();
  const shortcutCount = useWebShortcutsStore(s => s.shortcuts.length);
  const sppEnabled = useSppPanelStore(s => s.enabled);
  const sppSegment = useSppPanelStore(s => s.segment);

  const themeOptions = useMemo<Array<{value: ThemePreference; label: string}>>(
    () => [
      {value: 'system', label: t('account.screen.themeSystem')},
      {value: 'dark', label: t('account.screen.themeDark')},
      {value: 'light', label: t('account.screen.themeLight')},
    ],
    [t],
  );

  const languageOptions = useMemo<Array<{value: LanguagePreference; label: string}>>(
    () => [
      {value: 'system', label: t('common.language.system')},
      {value: 'zh-Hans', label: t('common.language.zhHans')},
      {value: 'en', label: t('common.language.en')},
    ],
    [t],
  );

  const numberStyleOptions = useMemo<Array<{value: CompactNumberStylePreference; label: string}>>(
    () => [
      {value: 'auto', label: t('account.screen.numberStyleAuto')},
      {value: 'zh', label: t('account.screen.numberStyleZh')},
      {value: 'en', label: t('account.screen.numberStyleEn')},
    ],
    [t],
  );

  const serverPresets = useMemo(() => getServerPresets(locale), [locale]);
  const getPresetTagLabel = useCallback(
    (preset: ServerPresetId): string => {
      if (preset === 'custom') return t('account.screen.presetCustom');
      return serverPresets.find(p => p.id === preset)?.shortLabel ?? t('account.presets.official.shortLabel');
    },
    [serverPresets, t],
  );

  const mode = useAuthStore(s => s.mode);
  const profiles = useAuthStore(s => s.profiles);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const username = useAuthStore(s => s.username);
  const userId = useAuthStore(s => s.userId);
  const badge = useAuthStore(s => s.badge);
  const token = useAuthStore(s => s.token);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const beginAddProfile = useAuthStore(s => s.beginAddProfile);
  const switchProfile = useAuthStore(s => s.switchProfile);
  const removeProfile = useAuthStore(s => s.removeProfile);
  const enterDemoMode = useAuthStore(s => s.enterDemoMode);
  const logout = useAuthStore(s => s.logout);

  const snapshot = useOverviewStore(s => s.overview);
  const overview = isOverviewMatchingAccount(snapshot, {mode, userId}) ? snapshot : null;
  const activeGcl = overview?.account.gcl ?? profiles.find(p => p.id === activeProfileId)?.gcl ?? 0;
  const latestSwitch = useRef<symbol | null>(null);
  const themePreference = useSettingsStore(s => s.themePreference);
  const setThemePreference = useSettingsStore(s => s.setThemePreference);
  const setCompactNumberStylePreference = useSettingsStore(s => s.setCompactNumberStylePreference);
  const languagePreference = useSettingsStore(s => s.languagePreference);
  const setLanguagePreference = useSettingsStore(s => s.setLanguagePreference);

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
  const openUpdateModal = useAppUpdateStore(s => s.openUpdateModal);
  const hasAvailableAndroidUpdate =
    Platform.OS === 'android' &&
    Boolean(updateManifest && updateManifest.versionCode > installedVersionCode);

  const otaIsEnabled = useOtaUpdateStore(s => s.isEnabled);
  const otaIsEmbeddedLaunch = useOtaUpdateStore(s => s.isEmbeddedLaunch);
  const otaUpdateId = useOtaUpdateStore(s => s.updateId);
  const otaCreatedAt = useOtaUpdateStore(s => s.createdAt);
  const otaPhase = useOtaUpdateStore(s => s.phase);
  const otaPendingUpdateId = useOtaUpdateStore(s => s.pendingUpdateId);
  const otaReloading = useOtaUpdateStore(s => s.reloading);
  const checkAllUpdates = useOtaUpdateStore(s => s.checkAllUpdates);
  const reloadToApplyUpdate = useOtaUpdateStore(s => s.reloadToApplyUpdate);

  const otaRuntimeMeta = useMemo(
    () =>
      formatOtaRuntimeInfo({
        isEnabled: otaIsEnabled,
        isEmbeddedLaunch: otaIsEmbeddedLaunch,
        updateId: otaUpdateId,
        createdAt: otaCreatedAt,
      }),
    [otaCreatedAt, otaIsEmbeddedLaunch, otaIsEnabled, otaUpdateId],
  );

  const updateUiPolicy = getPlatformUpdateUiPolicy(Platform.OS);
  const showManualUpdateCheck = updateUiPolicy.showManualUpdateCheck;
  const hasPatchRow = Boolean(otaRuntimeMeta.patchDisplayLabel);

  const isUpdateBusy =
    updateCheckPhase === 'checking' ||
    otaPhase === 'checking' ||
    otaPhase === 'downloading' ||
    otaReloading;

  const updateActionRowMeta = useMemo<{
    label: string;
    value?: string;
    subtitle?: string;
    accent: boolean;
    badgeLabel?: string;
    badgeBg?: string;
    badgeColor?: string;
  }>(() => {
    if (otaPhase === 'ready') {
      return {
        label: t('account.screen.checkUpdateOtaReadyLabel'),
        subtitle: otaPendingUpdateId
          ? t('account.screen.checkUpdateOtaReadySubWithId', {id: otaPendingUpdateId})
          : t('account.screen.checkUpdateOtaReadySub'),
        accent: true,
        badgeLabel: t('account.screen.otaReadyBadge'),
        badgeBg: palette.accentSoft,
        badgeColor: palette.accent,
      };
    }
    if (otaPhase === 'downloading') {
      return {
        label: t('account.screen.checkUpdateLabel'),
        subtitle: t('account.screen.checkUpdateDownloadingOta'),
        accent: false,
      };
    }
    if (updateCheckPhase === 'checking' || otaPhase === 'checking') {
      return {
        label: t('account.screen.checkUpdateLabel'),
        value: t('account.screen.checkUpdateChecking'),
        accent: false,
      };
    }
    if (hasAvailableAndroidUpdate && updateManifest) {
      return {
        label: t('account.screen.checkUpdateLabel'),
        subtitle: t('account.screen.checkUpdateNativeAvailableSub'),
        accent: false,
        badgeLabel: `v${updateManifest.versionName}`,
        badgeBg: palette.successSoft,
        badgeColor: palette.success,
      };
    }
    if (otaPhase === 'up-to-date') {
      return {
        label: t('account.screen.checkUpdateLabel'),
        value: t('account.screen.checkUpdateUpToDate'),
        accent: false,
      };
    }
    if (otaPhase === 'unavailable') {
      return {
        label: t('account.screen.checkUpdateLabel'),
        subtitle: t('account.screen.checkUpdateUnavailable'),
        accent: false,
      };
    }
    if (otaPhase === 'error' || updateCheckPhase === 'error') {
      return {
        label: t('account.screen.checkUpdateLabel'),
        subtitle: t('account.screen.checkUpdateFailed'),
        accent: false,
      };
    }
    return {
      label: t('account.screen.checkUpdateLabel'),
      accent: false,
    };
  }, [
    hasAvailableAndroidUpdate,
    otaPendingUpdateId,
    otaPhase,
    palette.accent,
    palette.accentSoft,
    palette.success,
    palette.successSoft,
    t,
    updateCheckPhase,
    updateManifest,
  ]);

  const rateLimitNoLimitUntilMs = useRateLimitStore(s => s.noRatelimitUntilMs);
  const rateLimitLastBlocked = useRateLimitStore(s => s.lastBlocked);
  const rateLimitEndpoints = useRateLimitStore(s => s.endpoints);
  const rateLimitChecking = useRateLimitStore(s => s.checking);
  const rateLimitOpening = useRateLimitStore(s => s.openingBrowser);
  const syncRateLimitTokenStatus = useRateLimitStore(s => s.syncTokenStatus);
  const openNoRateLimitFlow = useRateLimitStore(s => s.openNoRateLimitFlow);

  const isOfficialRateLimitEligible =
    mode === 'live' &&
    Boolean(token?.trim()) &&
    isOfficialRateLimitServer(serverUrl, serverPreset);

  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [storageTotalBytes, setStorageTotalBytes] = useState<number | null>(null);
  const [rateLimitNowMs, setRateLimitNowMs] = useState(() => Date.now());

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setRateLimitNowMs(Date.now());
      if (isOfficialRateLimitEligible) {
        void syncRateLimitTokenStatus({
          mode,
          serverUrl,
          serverPreset,
          token,
          profileId: activeProfileId,
        });
      }
      const cancelStorageProbe = scheduleAfterFrameIdle(() => {
        if (!active) return;
        void measureStorageTotalBytesFast()
          .then(totalBytes => {
            if (active) {
              setStorageTotalBytes(totalBytes);
            }
          })
          .catch(() => {
            // Ignore transient storage probe failure on account tab
          });
      });
      return () => {
        active = false;
        cancelStorageProbe();
      };
    }, [
      activeProfileId,
      isOfficialRateLimitEligible,
      mode,
      serverPreset,
      serverUrl,
      syncRateLimitTokenStatus,
      token,
    ]),
  );

  const hasLiveRateLimitTimer =
    isOfficialRateLimitEligible &&
    (rateLimitNoLimitUntilMs !== null ||
      rateLimitLastBlocked !== null ||
      Object.keys(rateLimitEndpoints).length > 0);

  useEffect(() => {
    if (!hasLiveRateLimitTimer) return;
    setRateLimitNowMs(Date.now());
    const timer = setInterval(() => {
      setRateLimitNowMs(Date.now());
    }, 15_000);
    return () => {
      clearInterval(timer);
    };
  }, [hasLiveRateLimitTimer, rateLimitEndpoints, rateLimitLastBlocked, rateLimitNoLimitUntilMs]);

  const rateLimitEval = useMemo(
    () =>
      evaluateRateLimitAlert(
        {
          eligible: isOfficialRateLimitEligible,
          noRatelimitUntilMs: rateLimitNoLimitUntilMs,
          lastBlocked: rateLimitLastBlocked,
          endpoints: rateLimitEndpoints,
        },
        rateLimitNowMs,
      ),
    [
      isOfficialRateLimitEligible,
      rateLimitEndpoints,
      rateLimitLastBlocked,
      rateLimitNoLimitUntilMs,
      rateLimitNowMs,
    ],
  );

  const rateLimitRowMeta = useMemo(() => {
    if (rateLimitEval.level === 'unblocked') {
      const remainingText = formatRateLimitDuration(
        rateLimitEval.unblockedRemainingMs ?? 0,
        locale,
      );
      return {
        subtitle: t('account.rateLimit.statusUnblocked', {remaining: remainingText}),
        badgeLabel: t('account.rateLimit.badgeUnblocked'),
        badgeBg: palette.successSoft,
        badgeColor: palette.success,
      };
    }
    if (rateLimitEval.level === 'limited') {
      return {
        subtitle: t('account.rateLimit.statusLimited'),
        badgeLabel: t('account.rateLimit.badgeLimited'),
        badgeBg: palette.dangerSoft,
        badgeColor: palette.danger,
      };
    }
    if (rateLimitEval.level === 'low') {
      return {
        subtitle: t('account.rateLimit.statusLow', {
          remaining: rateLimitEval.lowRemaining ?? 0,
        }),
        badgeLabel: t('account.rateLimit.badgeLow'),
        badgeBg: palette.warningSoft,
        badgeColor: palette.warning,
      };
    }
    return {
      subtitle: t('account.rateLimit.statusNormal'),
      badgeLabel: t('account.rateLimit.badgeUnlock'),
      badgeBg: palette.accentSoft,
      badgeColor: palette.accent,
    };
  }, [
    locale,
    palette.accent,
    palette.accentSoft,
    palette.danger,
    palette.dangerSoft,
    palette.success,
    palette.successSoft,
    palette.warning,
    palette.warningSoft,
    rateLimitEval.level,
    rateLimitEval.lowRemaining,
    rateLimitEval.unblockedRemainingMs,
    t,
  ]);

  const apiRoot = useMemo(() => resolveApiRoot(serverUrl), [serverUrl]);

  const gcl = useMemo(() => computeGclProgress(activeGcl), [activeGcl]);
  const gpl = useMemo(() => computeGplProgress(overview?.account.power ?? 0), [overview?.account.power]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: t('account.screen.statusDemo')};
    if (wsStatus.authenticated) return {tone: 'live', label: t('account.screen.statusConnected')};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) {
      return {tone: 'connecting', label: t('account.screen.statusReconnecting')};
    }
    return {tone: 'offline', label: t('account.screen.statusDisconnected')};
  }, [mode, t, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const handleOpenAddProfile = (editId: string | null = null) => {
    void Haptics.selectionAsync();
    beginAddProfile(editId);
    router.push('/login');
  };

  const handleSwitchToProfile = async (profile: AccountProfile) => {
    if (!latestSwitch.current && mode === 'live' && activeProfileId === profile.id) {
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const click = Symbol();
    latestSwitch.current = click;
    setSwitchingId(profile.id);
    const result = await switchProfile(profile.id);
    if (latestSwitch.current !== click) return;
    latestSwitch.current = null;
    setSwitchingId(null);
    if (result === 'loginRequired') {
      router.push('/login');
    } else if (result === 'switched') {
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
        text: t('account.screen.actionSwitchProfile'),
        onPress: () => {
          void handleSwitchToProfile(profile);
        },
      });
    }

    buttons.push({
      text: t('account.screen.actionEditReauth'),
      onPress: () => handleOpenAddProfile(profile.id),
    });

    buttons.push({
      text: t('account.screen.actionDeleteProfile'),
      style: 'destructive',
      onPress: () => {
        Alert.alert(
          t('account.screen.deleteProfileTitle'),
          t('account.screen.deleteProfileMessage', {
            username: profile.username,
            host: formatServerDisplayHost(profile.serverUrl),
          }),
          [
            {text: t('account.screen.cancel'), style: 'cancel'},
            {
              text: t('account.screen.delete'),
              style: 'destructive',
              onPress: () => {
                void removeProfile(profile.id);
              },
            },
          ],
        );
      },
    });

    buttons.push({text: t('account.screen.cancel'), style: 'cancel'});

    Alert.alert(
      profile.username,
      `${getPresetTagLabel(profile.serverPreset)} · ${formatServerDisplayHost(profile.serverUrl)}`,
      buttons,
    );
  };

  const handleConfirmLogout = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      mode === 'demo' ? t('account.screen.exitDemoTitle') : t('account.screen.logoutTitle'),
      mode === 'demo' ? t('account.screen.exitDemoMessage') : t('account.screen.logoutMessage'),
      [
        {text: t('account.screen.cancel'), style: 'cancel'},
        {
          text:
            mode === 'demo'
              ? t('account.screen.exitDemoConfirm')
              : t('account.screen.logoutConfirm'),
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
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>
            {t('account.screen.title')}
          </Text>
          <View style={styles.headerStatusCluster}>
            <RateLimitPill compact />
            <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
          </View>
        </View>

        <AuthExpiredBanner />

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
                {overview?.account.username ?? username ?? t('account.screen.notSignedIn')}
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
              <Text style={[styles.heroMetricLabel, {color: palette.textMuted}]}>
                {t('account.screen.creditsLabel')}
              </Text>
              <Text
                style={[styles.heroMetricValue, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}>
                {formatCompactCredits(overview?.account.money ?? 0, locale, compactNumberStylePreference)}
              </Text>
            </View>
          </View>
        </View>

        <GroupedSection
          title={t('account.screen.profilesSectionTitle')}
          rightTitle={t('account.screen.profilesSavedCount', {count: profiles.length})}
          footer={t('account.screen.profilesFooter')}>
          {profiles.map(profile => {
            const isActive = mode === 'live' && activeProfileId === profile.id;
            const isSwitching = switchingId === profile.id;
            return (
              <GroupedRow
                key={profile.id}
                accessibilityLabel={t('account.screen.switchToProfileA11y', {username: profile.username})}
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
                      accessibilityLabel={t('account.screen.manageProfileA11y', {username: profile.username})}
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
            label={t('account.screen.addProfile')}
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
              label={t('account.screen.switchToDemo')}
              subtitle={t('account.screen.switchToDemoSub')}
              showChevron
              isLast
              onPress={() => {
                void Haptics.selectionAsync();
                enterDemoMode();
              }}
            />
          ) : null}
        </GroupedSection>

        <GroupedSection title={t('account.screen.communitySectionTitle')}>
          <GroupedRow
            label={t('account.screen.messagesLabel')}
            value={unreadCount > 0 ? undefined : t('account.screen.messagesValue')}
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
            label={t('account.screen.leaderboardLabel')}
            value={t('account.screen.leaderboardValue')}
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/leaderboard');
            }}
          />
          <GroupedRow
            label={t('account.screen.powerCreepsLabel')}
            value={
              powerCreepsLoaded
                ? t('account.screen.powerCreepsValueCount', {
                    count: powerCreepsCount,
                    level: gpl.level,
                  })
                : t('account.screen.powerCreepsValueGpl', {level: gpl.level})
            }
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/power-creeps');
            }}
          />
          <GroupedRow
            label={t('account.screen.cpuShardsLabel')}
            value={
              overview?.account.cpu
                ? `${overview.account.cpu} CPU`
                : t('account.screen.cpuShardsValueFallback')
            }
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/cpu-shards');
            }}
          />
          <GroupedRow
            label={t('account.screen.branchesLabel')}
            value={t('account.screen.branchesValue')}
            showChevron
            isLast={false}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/branches');
            }}
          />
          <GroupedRow
            label={t('account.screen.shortcutsLabel')}
            value={shortcutCount
              ? t('account.screen.shortcutsCount', {count: shortcutCount})
              : t('account.screen.shortcutsNone')}
            showChevron
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/web-shortcuts');
            }}
          />
          <GroupedRow
            label={t('spp.accountRow.label')}
            value={
              sppEnabled
                ? t('spp.accountRow.valueSegment', {segment: sppSegment})
                : t('spp.accountRow.valueOff')
            }
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/bot-panel-settings');
            }}
          />
        </GroupedSection>

        <GroupedSection title={t('account.screen.themeTitle')}>
          <View style={styles.themeSegWrap}>
            <SegmentedControl
              options={themeOptions}
              value={themePreference}
              onChange={pref => {
                void setThemePreference(pref);
              }}
            />
          </View>
        </GroupedSection>

        <GroupedSection title={t('account.screen.languageTitle')}>
          <View style={styles.themeSegWrap}>
            <SegmentedControl
              options={languageOptions}
              value={languagePreference}
              onChange={pref => {
                void setLanguagePreference(pref);
              }}
            />
          </View>
        </GroupedSection>

        <GroupedSection
          title={t('account.screen.numberStyleTitle')}
          footer={t('account.screen.numberStylePreview', {
            credits: formatCompactCredits(2_600_000_000, locale, compactNumberStylePreference),
            price: formatCreditPrice(5_640_000, locale, compactNumberStylePreference),
          })}>
          <View style={styles.themeSegWrap}>
            <SegmentedControl
              options={numberStyleOptions}
              value={compactNumberStylePreference}
              onChange={pref => {
                void setCompactNumberStylePreference(pref);
              }}
            />
          </View>
        </GroupedSection>

        <GroupedSection title={t('account.screen.storageSectionTitle')}>
          <GroupedRow
            label={t('account.screen.storageLabel')}
            value={
              storageTotalBytes === null
                ? t('account.screen.calculating')
                : formatByteSize(storageTotalBytes)
            }
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/storage');
            }}
          />
        </GroupedSection>

        <GroupedSection
          title={
            showManualUpdateCheck
              ? t('account.screen.versionSectionTitle')
              : t('account.screen.versionSectionTitleStatic')
          }>
          <GroupedRow
            label={t('account.screen.currentVersionLabel')}
            value={formatAppVersion(installedVersionName, installedVersionCode)}
            right={
              hasAvailableAndroidUpdate && updateManifest ? (
                <View style={[styles.updateBadge, {backgroundColor: palette.successSoft}]}>
                  <Text style={[styles.updateBadgeText, {color: palette.success}]}>
                    {t('account.screen.updateAvailableBadge', {
                      version: updateManifest.versionName,
                    })}
                  </Text>
                </View>
              ) : undefined
            }
            showChevron={hasAvailableAndroidUpdate}
            isLast={!showManualUpdateCheck && !hasPatchRow}
            onPress={
              hasAvailableAndroidUpdate
                ? () => {
                    void Haptics.selectionAsync();
                    openUpdateModal();
                  }
                : undefined
            }
          />
          {otaRuntimeMeta.patchDisplayLabel ? (
            <GroupedRow
              label={t('account.screen.patchVersionLabel')}
              value={otaRuntimeMeta.patchDisplayLabel}
              isLast={!showManualUpdateCheck}
            />
          ) : null}
          {showManualUpdateCheck ? (
            <GroupedRow
              label={updateActionRowMeta.label}
              value={updateActionRowMeta.value}
              subtitle={updateActionRowMeta.subtitle}
              subtitleFullWidth={Boolean(updateActionRowMeta.subtitle)}
              accent={updateActionRowMeta.accent}
              right={
                isUpdateBusy ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : updateActionRowMeta.badgeLabel ? (
                  <View
                    style={[
                      styles.updateBadge,
                      {backgroundColor: updateActionRowMeta.badgeBg ?? palette.accentSoft},
                    ]}>
                    <Text
                      style={[
                        styles.updateBadgeText,
                        {color: updateActionRowMeta.badgeColor ?? palette.accent},
                      ]}>
                      {updateActionRowMeta.badgeLabel}
                    </Text>
                  </View>
                ) : undefined
              }
              showChevron={!isUpdateBusy}
              isLast
              onPress={() => {
                if (isUpdateBusy) {
                  return;
                }
                void Haptics.selectionAsync();
                if (otaPhase === 'ready') {
                  void reloadToApplyUpdate();
                  return;
                }
                if (hasAvailableAndroidUpdate) {
                  openUpdateModal();
                  return;
                }
                void checkAllUpdates({manual: true});
              }}
            />
          ) : null}
        </GroupedSection>

        <GroupedSection
          title={t('account.screen.diagnosticsSectionTitle')}
          footer={t('account.screen.diagnosticsFooter')}>
          {isOfficialRateLimitEligible ? (
            <GroupedRow
              label={t('account.rateLimit.rowLabel')}
              subtitle={rateLimitRowMeta.subtitle}
              accessibilityLabel={t('account.rateLimit.rowA11y')}
              right={
                rateLimitOpening || rateLimitChecking ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <View style={[styles.updateBadge, {backgroundColor: rateLimitRowMeta.badgeBg}]}>
                    <Text style={[styles.updateBadgeText, {color: rateLimitRowMeta.badgeColor}]}>
                      {rateLimitRowMeta.badgeLabel}
                    </Text>
                  </View>
                )
              }
              showChevron={!rateLimitOpening && !rateLimitChecking}
              onPress={() => {
                if (rateLimitOpening) return;
                void Haptics.selectionAsync();
                void openNoRateLimitFlow({
                  mode,
                  serverUrl,
                  serverPreset,
                  token,
                  profileId: activeProfileId,
                });
              }}
            />
          ) : null}
          <GroupedRow label={t('account.screen.apiRootLabel')} value={apiRoot} monoValue />
          <GroupedRow
            label={t('account.screen.lastMessageLabel')}
            value={formatUpdated(wsStatus.lastMessageAt, locale)}
          />
          <GroupedRow
            label={t('account.screen.reconnectAndBufferLabel')}
            value={t('account.screen.reconnectAndBufferValue', {
              attempts: wsStatus.reconnectAttempts,
              count: logs.length,
            })}
            isLast={!lastServerTime && !wsStatus.lastError && mode !== 'live'}
          />
          {lastServerTime ? (
            <GroupedRow
              label={t('account.screen.serverClockLabel')}
              value={new Date(lastServerTime).toLocaleTimeString(getIntlLocale(locale))}
              monoValue
              isLast={!wsStatus.lastError && mode !== 'live'}
            />
          ) : null}
          {wsStatus.lastError ? (
            <GroupedRow
              label={t('account.screen.lastErrorLabel')}
              subtitle={wsStatus.lastError}
              destructive
              isLast={mode !== 'live'}
            />
          ) : null}
          {mode === 'live' ? (
            <GroupedRow
              label={t('account.screen.manualReconnectLabel')}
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
            label={
              mode === 'demo'
                ? t('account.screen.exitDemoTitle')
                : t('account.screen.logoutTitle')
            }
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
    gap: SPACING.sm,
    paddingTop: SPACING.xs,
  },
  headerStatusCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 6,
    flexShrink: 1,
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
