import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {SvgXml} from 'react-native-svg';

import {buildFallbackBadgeSvg, type OfficialBadgeParams} from '@core/badge';
import {ScreepsApiClient} from '@core/screeps-api';

const officialBadgeCache = new Map<string, string>();

interface PlayerBadgeProps {
  username?: string | null;
  badge?: OfficialBadgeParams | null;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  size?: number;
  style?: StyleProp<ViewStyle>;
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
  const cleanName = (username || '').trim();
  const cacheKey = serverUrl && cleanName ? `${serverUrl}|${cleanName}` : '';

  const fallbackXml = useMemo(
    () => buildFallbackBadgeSvg(badge, cleanName || 'Commander'),
    [badge, cleanName],
  );

  const [officialXml, setOfficialXml] = useState<string | null>(() =>
    cacheKey ? officialBadgeCache.get(cacheKey) ?? null : null,
  );

  useEffect(() => {
    if (mode !== 'live' || !cacheKey || !serverUrl || !cleanName) {
      setOfficialXml(null);
      return;
    }

    const cached = officialBadgeCache.get(cacheKey);
    if (cached) {
      setOfficialXml(cached);
      return;
    }

    let cancelled = false;
    const api = new ScreepsApiClient({
      serverUrl,
      token: token ?? undefined,
    });
    void api.getBadgeSvg(cleanName).then(xml => {
      if (cancelled || !xml) return;
      officialBadgeCache.set(cacheKey, xml);
      setOfficialXml(xml);
    });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, cleanName, mode, serverUrl, token]);

  const activeXml = officialXml || fallbackXml;

  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
        },
        style,
      ]}>
      <SvgXml xml={activeXml} width={size} height={size} />
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1C1C1E',
  },
});
