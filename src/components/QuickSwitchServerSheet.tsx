import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {Check, ChevronRight, Plus, Settings, X} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  formatServerDisplayHost,
  getServerPresets,
  type ServerPresetId,
} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {PlayerBadge} from '@/components/PlayerBadge';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {AccountProfile} from '@/storage/secure-storage';
import {useAuthStore} from '@/stores/useAuthStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const IS_IOS = Platform.OS === 'ios';

interface QuickSwitchServerSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function QuickSwitchServerSheet({visible, onClose}: QuickSwitchServerSheetProps) {
  const {palette, isDark} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(120)).current;

  const mode = useAuthStore(s => s.mode);
  const profiles = useAuthStore(s => s.profiles);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const token = useAuthStore(s => s.token);
  const switchProfile = useAuthStore(s => s.switchProfile);
  const enterDemoMode = useAuthStore(s => s.enterDemoMode);
  const beginAddProfile = useAuthStore(s => s.beginAddProfile);

  const [switchingId, setSwitchingId] = useState<string | null>(null);

  useEffect(() => {
    if (IS_IOS || !visible) return;
    slideAnim.setValue(120);
    const anim = Animated.timing(slideAnim, {
      toValue: 0,
      duration: 210,
      useNativeDriver: true,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [slideAnim, visible]);

  const serverPresets = useMemo(() => getServerPresets(locale), [locale]);
  const getPresetTagLabel = useCallback(
    (preset: ServerPresetId): string => {
      if (preset === 'custom') return t('account.screen.presetCustom');
      return (
        serverPresets.find(p => p.id === preset)?.shortLabel ??
        t('account.presets.official.shortLabel')
      );
    },
    [serverPresets, t],
  );

  const handleSelectProfile = async (profile: AccountProfile) => {
    if (switchingId) return;
    if (mode === 'live' && activeProfileId === profile.id) {
      onClose();
      return;
    }
    void Haptics.selectionAsync();
    setSwitchingId(profile.id);
    try {
      const outcome = await switchProfile(profile.id);
      if (outcome === 'loginRequired') {
        onClose();
        beginAddProfile(profile.id);
        router.push('/login');
        return;
      }
      if (outcome === 'switched') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onClose();
      }
    } finally {
      setSwitchingId(null);
    }
  };

  const handleOpenSettings = () => {
    void Haptics.selectionAsync();
    onClose();
    router.push('/account');
  };

  const handleAddAccount = () => {
    void Haptics.selectionAsync();
    onClose();
    beginAddProfile(null);
    router.push('/login');
  };

  const handleEnterDemo = () => {
    void Haptics.selectionAsync();
    enterDemoMode();
    onClose();
  };

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const closeBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  const sheetContent = (
    <>
      <View style={styles.grabberRow}>
        <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
      </View>

      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={[styles.title, {color: palette.textPrimary}]} numberOfLines={1}>
            {t('screens.overview.quickSwitchTitle')}
          </Text>
        </View>
        <View style={styles.headerRight}>
          <Pressable
            accessibilityRole="button"
            onPress={handleOpenSettings}
            style={({pressed}) => [
              styles.settingsLinkBtn,
              {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
            ]}>
            <Settings size={13} color={palette.accent} />
            <Text style={[styles.settingsLinkText, {color: palette.accent}]}>
              {t('screens.overview.manageAccountShort')}
            </Text>
            <ChevronRight size={13} color={palette.accent} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.actions.cancel')}
            onPress={onClose}
            hitSlop={8}
            style={({pressed}) => [
              styles.closeBtn,
              {backgroundColor: closeBtnBg, opacity: pressed ? 0.72 : 1},
            ]}>
            <AppIcon
              sf="xmark"
              size={14}
              weight="semibold"
              color={palette.textSecondary}
              fallback={<X size={16} color={palette.textSecondary} />}
            />
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={!IS_IOS ? styles.androidScroll : undefined}
        contentContainerStyle={[
          styles.content,
          !IS_IOS && {paddingBottom: Math.max(insets.bottom + SPACING.lg, 32)},
        ]}
        showsVerticalScrollIndicator={false}>
        <GroupedSection
          title={t('account.screen.profilesSectionTitle')}
          rightTitle={t('account.screen.profilesSavedCount', {count: profiles.length})}>
          {profiles.map(profile => {
            const isActive = mode === 'live' && activeProfileId === profile.id;
            const isSwitching = switchingId === profile.id;
            return (
              <GroupedRow
                key={profile.id}
                accessibilityLabel={t('account.screen.switchToProfileA11y', {
                  username: profile.username,
                })}
                onPress={() => void handleSelectProfile(profile)}>
                <View style={styles.rowInner}>
                  <PlayerBadge
                    username={profile.username}
                    badge={profile.badge}
                    serverUrl={profile.serverUrl}
                    token={isActive ? token : null}
                    mode="live"
                    size={36}
                  />
                  <View style={styles.rowMeta}>
                    <View style={styles.nameLine}>
                      <Text
                        style={[styles.profileName, {color: palette.textPrimary}]}
                        numberOfLines={1}>
                        {profile.username}
                      </Text>
                      <View style={[styles.presetTag, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.presetTagText, {color: palette.textSecondary}]}>
                          {getPresetTagLabel(profile.serverPreset)}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[styles.hostText, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      {formatServerDisplayHost(profile.serverUrl)}
                    </Text>
                  </View>
                  <View style={styles.rowRight}>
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
            onPress={handleAddAccount}
          />

          {mode !== 'demo' ? (
            <GroupedRow
              label={t('account.screen.switchToDemo')}
              subtitle={t('account.screen.switchToDemoSub')}
              showChevron
              isLast
              onPress={handleEnterDemo}
            />
          ) : null}
        </GroupedSection>
      </ScrollView>
    </>
  );

  if (IS_IOS) {
    return (
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}>
        <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
          {sheetContent}
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}>
      <View style={[styles.overlay, {paddingTop: insets.top}]} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          style={[
            styles.androidSheet,
            {
              backgroundColor: sheetBg,
              transform: [{translateY: slideAnim}],
            },
          ]}>
          {sheetContent}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.44)',
  },
  androidSheet: {
    width: '100%',
    maxHeight: '85%',
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  androidScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 2,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...TYPOGRAPHY.headline,
  },
  headerRight: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  settingsLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
  },
  settingsLinkText: {
    fontSize: 12,
    fontWeight: '600',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: 32,
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  rowMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  profileName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  presetTag: {
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  presetTagText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  hostText: {
    fontSize: 12,
  },
  rowRight: {
    flexShrink: 0,
    minWidth: 20,
    alignItems: 'flex-end',
  },
});
