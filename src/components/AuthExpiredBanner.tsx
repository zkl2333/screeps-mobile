import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {AlertCircle} from 'lucide-react-native';
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export function AuthExpiredBanner() {
  const {t} = useAppTranslation();
  const {palette} = useTheme();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const authExpired = useAuthStore(s => s.authExpired);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const beginAddProfile = useAuthStore(s => s.beginAddProfile);

  if (mode !== 'live' || !authExpired) {
    return null;
  }

  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.card,
        {
          backgroundColor: palette.dangerSoft,
          borderColor: palette.danger,
        },
      ]}>
      <View style={styles.iconWrap}>
        <AppIcon
          sf="exclamationmark.circle.fill"
          size={18}
          color={palette.danger}
          fallback={<AlertCircle size={18} color={palette.danger} />}
        />
      </View>

      <View style={styles.textWrap}>
        <Text style={[styles.title, {color: palette.danger}]} numberOfLines={1}>
          {t('components.authExpiredBanner.title')}
        </Text>
        <Text style={[styles.subtitle, {color: palette.textSecondary}]} numberOfLines={2}>
          {t('components.authExpiredBanner.subtitle')}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.authExpiredBanner.actionSignInA11y')}
        onPress={() => {
          void Haptics.selectionAsync();
          beginAddProfile(activeProfileId);
          router.push('/login');
        }}
        style={({pressed}) => [
          styles.actionBtn,
          {
            backgroundColor: palette.danger,
            opacity: pressed ? 0.8 : 1,
          },
        ]}>
        <Text style={[styles.actionText, {color: palette.accentText}]}>
          {t('components.authExpiredBanner.actionSignIn')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconWrap: {
    flexShrink: 0,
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
  actionBtn: {
    flexShrink: 0,
    paddingHorizontal: SPACING.sm + 4,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
