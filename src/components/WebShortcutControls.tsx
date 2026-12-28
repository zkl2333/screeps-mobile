import {useRouter} from 'expo-router';
import {Globe, type LucideIcon} from 'lucide-react-native';
import React, {useState} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {WebShortcut} from '@core/web-shortcuts';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useTheme} from '@/theme/useTheme';

export function IconButton({
  icon: Icon,
  label,
  onPress,
  disabled,
  danger,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const {palette} = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={3}
      onPress={onPress}
      style={({pressed}) => [styles.icon, {opacity: disabled ? 0.25 : pressed ? 0.55 : 1}]}
    >
      <Icon size={18} color={danger ? palette.danger : palette.accent} />
    </Pressable>
  );
}

export function Action({
  title,
  onPress,
  primary,
  disabled,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const {palette} = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.action,
        {
          opacity: pressed || disabled ? 0.55 : 1,
          backgroundColor: primary ? palette.accent : palette.bgMuted,
        },
      ]}
    >
      <Text style={{fontWeight: '600', color: primary ? palette.accentText : palette.accent}}>
        {title}
      </Text>
    </Pressable>
  );
}

export function ShortcutLink({
  item,
  onOpen,
  hostOnly,
}: {
  item: WebShortcut;
  onOpen?: () => void;
  hostOnly?: boolean;
}) {
  const router = useRouter();
  const {palette} = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        onOpen?.();
        router.push({pathname: '/web-shortcut-viewer', params: {id: item.id}});
      }}
      style={({pressed}) => [styles.link, {opacity: pressed ? 0.55 : 1}]}
    >
      <Text numberOfLines={1} style={{color: palette.textPrimary, fontWeight: '600', fontSize: 16}}>
        {item.title}
      </Text>
      <Text numberOfLines={1} style={{color: palette.textSecondary, fontSize: 13}}>
        {hostOnly ? new URL(item.url).host : item.url}
      </Text>
    </Pressable>
  );
}

export function ShortcutPicker({shortcuts}: {shortcuts: WebShortcut[]}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const close = () => setVisible(false);
  const {bottom} = useSafeAreaInsets();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          shortcuts.length === 1 ? shortcuts[0].title : t('screens.shortcuts.title')
        }
        hitSlop={4}
        onPress={() => {
          if (shortcuts.length === 1) {
            router.push({pathname: '/web-shortcut-viewer', params: {id: shortcuts[0].id}});
          } else {
            setVisible(true);
          }
        }}
        style={({pressed}) => [
          styles.icon,
          {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
        ]}
      >
        <AppIcon
          sf="globe"
          size={18}
          color={palette.accent}
          fallback={<Globe size={18} color={palette.accent} />}
        />
      </Pressable>
      {shortcuts.length > 1 && (
        <Modal
          transparent
          visible={visible}
          animationType="fade"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={close}>
          <View style={styles.backdrop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.shortcuts.close')}
              style={StyleSheet.absoluteFill}
              onPress={close}
            />
            <View
              style={[styles.sheet, {paddingBottom: bottom + 12, backgroundColor: palette.bgCard}]}
            >
              <Text style={{fontSize: 17, fontWeight: '600', color: palette.textPrimary}}>
                {t('screens.shortcuts.title')}
              </Text>
              <ScrollView style={{flexShrink: 1}}>
                {shortcuts.map(item => (
                  <ShortcutLink key={item.id} item={item} hostOnly onOpen={close} />
                ))}
              </ScrollView>
              <Action
                title={t('screens.shortcuts.manage')}
                onPress={() => {
                  close();
                  router.push('/web-shortcuts');
                }}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  icon: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  action: {
    paddingHorizontal: 16,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  link: {flexGrow: 1, flexShrink: 1, paddingVertical: 12, gap: 4},
  backdrop: {flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'flex-end'},
  sheet: {
    maxHeight: '76%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    gap: 12,
  },
});
