import * as Haptics from 'expo-haptics';
import {AlertTriangle} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle} from 'react-native';

import {evaluateRateLimitAlert, isOfficialRateLimitServer} from '@core/rate-limit';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {useTheme} from '@/theme/useTheme';

interface RateLimitPillProps {
  compact?: boolean;
  floating?: boolean;
  onUnlocked?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function RateLimitPill({
  compact = false,
  floating = false,
  onUnlocked,
  style,
}: RateLimitPillProps) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const token = useAuthStore(s => s.token);
  const activeProfileId = useAuthStore(s => s.activeProfileId);

  const storeEligible = useRateLimitStore(s => s.eligible);
  const noRatelimitUntilMs = useRateLimitStore(s => s.noRatelimitUntilMs);
  const lastBlocked = useRateLimitStore(s => s.lastBlocked);
  const endpoints = useRateLimitStore(s => s.endpoints);
  const checking = useRateLimitStore(s => s.checking);
  const openingBrowser = useRateLimitStore(s => s.openingBrowser);
  const openNoRateLimitFlow = useRateLimitStore(s => s.openNoRateLimitFlow);

  const eligible =
    storeEligible &&
    mode === 'live' &&
    Boolean(token?.trim()) &&
    isOfficialRateLimitServer(serverUrl, serverPreset);

  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasPotentialActiveWindow =
    eligible && (lastBlocked !== null || Object.keys(endpoints).length > 0);

  useEffect(() => {
    if (!hasPotentialActiveWindow) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 5_000);
    return () => {
      clearInterval(timer);
    };
  }, [hasPotentialActiveWindow, lastBlocked, endpoints, noRatelimitUntilMs]);

  const evaluation = useMemo(
    () =>
      evaluateRateLimitAlert(
        {
          eligible,
          noRatelimitUntilMs,
          lastBlocked,
          endpoints,
        },
        nowMs,
      ),
    [eligible, endpoints, lastBlocked, noRatelimitUntilMs, nowMs],
  );

  if (!evaluation.shouldShowPill) {
    return null;
  }

  const isLimited = evaluation.level === 'limited';
  const remaining = evaluation.lowRemaining ?? 0;

  const bgColor = floating
    ? isLimited
      ? palette.danger
      : palette.warning
    : isLimited
      ? palette.dangerSoft
      : palette.warningSoft;

  const fgColor = floating
    ? '#FFFFFF'
    : isLimited
      ? palette.danger
      : palette.warning;

  const label = isLimited
    ? compact
      ? t('components.rateLimitPill.limitedCompact')
      : t('components.rateLimitPill.limited')
    : compact
      ? t('components.rateLimitPill.lowCompact', {remaining})
      : t('components.rateLimitPill.low', {remaining});

  const accessibilityLabel = isLimited
    ? t('components.rateLimitPill.limitedA11y')
    : t('components.rateLimitPill.lowA11y', {remaining});

  const busy = openingBrowser || checking;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={busy}
      hitSlop={6}
      onPress={() => {
        void Haptics.selectionAsync();
        void openNoRateLimitFlow({
          mode,
          serverUrl,
          serverPreset,
          token,
          profileId: activeProfileId,
          onUnlocked,
        });
      }}
      style={({pressed}) => [
        styles.pill,
        compact && styles.pillCompact,
        floating && styles.pillFloating,
        {
          backgroundColor: bgColor,
          opacity: pressed ? 0.72 : 1,
        },
        style,
      ]}>
      {busy ? (
        <ActivityIndicator size="small" color={fgColor} style={styles.spinner} />
      ) : (
        <AppIcon
          sf="exclamationmark.triangle.fill"
          size={11}
          weight="semibold"
          color={fgColor}
          fallback={<AlertTriangle size={11} color={fgColor} />}
        />
      )}
      <Text style={[styles.label, {color: fgColor}]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    maxWidth: '100%',
  },
  pillCompact: {
    paddingHorizontal: 8,
    gap: 4,
  },
  pillFloating: {
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: {width: 0, height: 2},
    elevation: 3,
  },
  spinner: {
    transform: [{scale: 0.65}],
    width: 12,
    height: 12,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
});
