import React, {useCallback, useEffect, useMemo, useRef, useSyncExternalStore} from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {SvgXml} from 'react-native-svg';

import {
  buildCustomPathBadgeSvg,
  buildFallbackBadgeSvg,
  computeBadgeFingerprint,
  resolveOfficialBadgeUsername,
  shouldFetchOfficialBadge,
  type OfficialBadgeParams,
} from '@core/badge';
import {
  normalizeBadgeServerUrl,
  resolvePlayerBadgePresentation,
  type OfficialBadgeEntryStatus,
} from '@core/badge-cache';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useTheme} from '@/theme/useTheme';
import {
  ensureOfficialBadge,
  getOfficialBadgeRenderToken,
  getOfficialBadgeSnapshot,
  prioritizeQueuedBadge,
  seedBadgeXml,
  subscribeOfficialBadgeCache,
} from '@/utils/official-badge-cache';

interface PlayerBadgeProps {
  username?: string | null;
  badge?: OfficialBadgeParams | null;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  size?: number;
  style?: StyleProp<ViewStyle>;
}

function parseRenderToken(token: string): {
  status: OfficialBadgeEntryStatus;
  officialXml: string | null;
} {
  if (token === 'idle' || token === 'loading' || token === 'failed') {
    return {status: token, officialXml: null};
  }
  if (token.startsWith('<svg') || token.startsWith('<SVG')) {
    return {status: 'ready', officialXml: token};
  }
  return {status: 'idle', officialXml: null};
}

export function PlayerBadge({
  username,
  badge,
  serverUrl,
  token,
  mode = 'demo',
  size = 48,
  style,
}: PlayerBadgeProps) {
  const {t, locale} = useAppTranslation();
  const {isDark, palette} = useTheme();
  const cleanName = (username || '').trim();
  const canonicalName = resolveOfficialBadgeUsername(null, cleanName);
  const queryName = canonicalName ?? cleanName;
  const canFetchOfficial = Boolean(canonicalName) && shouldFetchOfficialBadge(null, canonicalName);
  const cleanServerUrl = normalizeBadgeServerUrl(serverUrl);
  const shouldUseOfficialCache = mode === 'live' && Boolean(cleanServerUrl) && canFetchOfficial;

  const customXml = useMemo(() => buildCustomPathBadgeSvg(badge), [badge]);
  const badgeFingerprint = useMemo(() => computeBadgeFingerprint(badge), [badge]);
  const getRenderToken = useCallback(
    () =>
      shouldUseOfficialCache
        ? getOfficialBadgeRenderToken(cleanServerUrl, queryName)
        : 'disabled',
    [cleanServerUrl, queryName, shouldUseOfficialCache],
  );

  // Synchronously binds render output to the current (serverUrl, queryName, mode) tuple.
  // Switching players/servers/modes immediately reflects the new target with zero stale-avatar flash.
  const renderToken = useSyncExternalStore(
    subscribeOfficialBadgeCache,
    getRenderToken,
    getRenderToken,
  );

  const {status: cacheStatus, officialXml} =
    shouldUseOfficialCache && renderToken !== 'disabled'
      ? parseRenderToken(renderToken)
      : {status: 'idle' as OfficialBadgeEntryStatus, officialXml: null};

  const presentation = resolvePlayerBadgePresentation({
    mode,
    hasServerUrl: Boolean(cleanServerUrl),
    canFetchOfficial,
    cacheStatus,
    officialXml,
  });

  // Keep the queue subscription alive across idle -> loading transitions.
  const needed = useRef<() => boolean>(() => false);
  useEffect(() => {
    if (!shouldUseOfficialCache) return;
    if (customXml) {
      void seedBadgeXml(cleanServerUrl, queryName, customXml, badgeFingerprint);
      return;
    }
    let cancelled = false;
    needed.current = () => !cancelled;
    prioritizeQueuedBadge(cleanServerUrl, queryName, needed.current);
    return () => {
      cancelled = true;
    };
  }, [badgeFingerprint, cleanServerUrl, customXml, queryName, shouldUseOfficialCache, token]);

  useEffect(() => {
    if (!shouldUseOfficialCache || customXml) return;
    if (cacheStatus === 'idle') {
      void ensureOfficialBadge({
        serverUrl: cleanServerUrl,
        token,
        username: queryName,
        badgeFingerprint,
        priority: 'high',
        isStillNeeded: needed.current,
      });
      return;
    }
    if (cacheStatus === 'ready') {
      const snap = getOfficialBadgeSnapshot(cleanServerUrl, queryName, badgeFingerprint);
      if (snap.needsRevalidate) {
        void ensureOfficialBadge({
          serverUrl: cleanServerUrl,
          token,
          username: queryName,
          badgeFingerprint,
          priority: 'high',
          isStillNeeded: needed.current,
        });
      }
    }
  }, [
    badgeFingerprint,
    cacheStatus,
    cleanServerUrl,
    customXml,
    queryName,
    shouldUseOfficialCache,
    token,
  ]);

  const fallbackXml = useMemo(() => {
    if (customXml || presentation.kind !== 'fallback') return null;
    return buildFallbackBadgeSvg(badge, queryName || t('common.defaultCommander', {lng: locale}));
  }, [badge, customXml, locale, presentation.kind, queryName, t]);

  const circleBaseStyle = {
    width: size,
    height: size,
    borderRadius: size / 2,
  };

  if (!customXml && presentation.kind === 'placeholder') {
    const innerRingSize = Math.max(8, Math.round(size * 0.38));
    const innerRingWidth = Math.max(1.25, Math.min(2.5, size * 0.045));
    return (
      <View
        style={[
          styles.circle,
          circleBaseStyle,
          {
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(60, 60, 67, 0.07)',
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(60, 60, 67, 0.12)',
          },
          style,
        ]}>
        <View
          style={{
            width: innerRingSize,
            height: innerRingSize,
            borderRadius: innerRingSize / 2,
            borderWidth: innerRingWidth,
            borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(60, 60, 67, 0.14)',
          }}
        />
      </View>
    );
  }

  const activeXml = customXml ?? (presentation.kind === 'official' ? officialXml : fallbackXml);

  return (
    <View
      style={[
        styles.circle,
        circleBaseStyle,
        {backgroundColor: isDark ? '#1C1C1E' : palette.bgTertiary},
        style,
      ]}>
      {activeXml ? (
        <SvgXml
          key={`${cleanServerUrl}|${queryName}|${presentation.kind}`}
          xml={activeXml}
          width={size}
          height={size}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
