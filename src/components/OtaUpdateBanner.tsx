import * as Haptics from 'expo-haptics';
import {RefreshCw} from 'lucide-react-native';
import React from 'react';
import {ActivityIndicator, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {getPlatformUpdateUiPolicy} from '@core/ota-update';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useOtaUpdateStore} from '@/stores/useOtaUpdateStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export function OtaUpdateBanner() {
  const {t} = useAppTranslation();
  const {palette} = useTheme();
  const insets = useSafeAreaInsets();

  const phase = useOtaUpdateStore(s => s.phase);
  const bannerVisible = useOtaUpdateStore(s => s.bannerVisible);
  const reloading = useOtaUpdateStore(s => s.reloading);
  const dismissBanner = useOtaUpdateStore(s => s.dismissBanner);
  const reloadToApplyUpdate = useOtaUpdateStore(s => s.reloadToApplyUpdate);

  if (!getPlatformUpdateUiPolicy(Platform.OS).showOtaReadyBanner || !bannerVisible || phase !== 'ready') {
    return null;
  }

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        {
          top: insets.top + SPACING.sm,
        },
      ]}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: palette.bgCard,
            borderColor: palette.border,
          },
        ]}>
        <View style={[styles.iconBadge, {backgroundColor: palette.accentSoft}]}>
          <RefreshCw size={16} color={palette.accent} />
        </View>

        <View style={styles.textWrap}>
          <Text style={[styles.title, {color: palette.textPrimary}]} numberOfLines={1}>
            {t('components.otaBanner.title')}
          </Text>
          <Text style={[styles.subtitle, {color: palette.textSecondary}]} numberOfLines={2}>
            {t('components.otaBanner.subtitle')}
          </Text>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.otaBanner.dismissA11y')}
            disabled={reloading}
            onPress={() => {
              void Haptics.selectionAsync();
              dismissBanner();
            }}
            style={({pressed}) => [
              styles.laterBtn,
              {
                backgroundColor: palette.bgMuted,
                opacity: reloading ? 0.5 : pressed ? 0.7 : 1,
              },
            ]}>
            <Text style={[styles.laterText, {color: palette.textSecondary}]}>
              {t('components.otaBanner.actionLater')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.otaBanner.restartA11y')}
            disabled={reloading}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void reloadToApplyUpdate();
            }}
            style={({pressed}) => [
              styles.restartBtn,
              {
                backgroundColor: palette.accent,
                opacity: reloading ? 0.8 : pressed ? 0.85 : 1,
              },
            ]}>
            {reloading ? (
              <ActivityIndicator size="small" color={palette.accentText} />
            ) : (
              <Text style={[styles.restartText, {color: palette.accentText}]}>
                {t('components.otaBanner.actionRestart')}
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 50,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 520,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 4},
    elevation: 6,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...TYPOGRAPHY.footnote,
    fontWeight: '600',
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
    lineHeight: 16,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  laterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  laterText: {
    fontSize: 12,
    fontWeight: '500',
  },
  restartBtn: {
    minWidth: 68,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restartText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
