import {useRouter} from 'expo-router';
import {
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Globe,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import React, {useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  MAX_SHORTCUT_TITLE_LENGTH,
  MAX_SHORTCUT_URL_LENGTH,
  MAX_WEB_SHORTCUTS,
  type WebShortcut,
} from '@core/web-shortcuts';
import {GroupedSection} from '@/components/GroupedSection';
import {Action, IconButton, ShortcutLink} from '@/components/WebShortcutControls';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useWebShortcutsStore} from '@/stores/useWebShortcutsStore';
import {useTheme} from '@/theme/useTheme';

export function WebShortcutsView({embedded = false}: {embedded?: boolean}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const router = useRouter();
  const {shortcuts, loaded, saving, moveShortcut, removeShortcut} = useWebShortcutsStore();
  const [editor, setEditor] = useState<WebShortcut | null>(null);
  const add = () => setEditor({id: '', title: '', url: ''});
  const report = async (operation: ReturnType<typeof removeShortcut>) => {
    const reason = await operation;
    if (reason) Alert.alert(t(`screens.shortcuts.${reason}`));
  };
  function confirm(item: WebShortcut) {
    Alert.alert(t('screens.shortcuts.confirm', {title: item.title}), undefined, [
      {text: t('common.actions.cancel'), style: 'cancel'},
      {
        text: t('screens.shortcuts.delete'),
        style: 'destructive',
        onPress: () => void report(removeShortcut(item.id)),
      },
    ]);
  }
  const body = (
    <>
      {!embedded ? (
        <View style={styles.header}>
          <IconButton
            icon={ChevronLeft}
            label={t('screens.shortcuts.back')}
            onPress={() => router.back()}
          />
          <Text numberOfLines={1} style={[styles.title, {flex: 1, color: palette.textPrimary}]}>
            {t('screens.shortcuts.title')}
          </Text>
          <IconButton
            icon={Plus}
            label={t('screens.shortcuts.add')}
            disabled={!loaded || saving}
            onPress={add}
          />
        </View>
      ) : (
        <View style={styles.embeddedHeader}>
          <Text numberOfLines={1} style={[styles.embeddedTitle, {color: palette.textSecondary}]}>
            {t('screens.shortcuts.title')}
          </Text>
          <IconButton
            icon={Plus}
            label={t('screens.shortcuts.add')}
            disabled={!loaded || saving}
            onPress={add}
          />
        </View>
      )}
      {!loaded ? (
        <ActivityIndicator color={palette.accent} />
      ) : (
        <ScrollView contentContainerStyle={[styles.content, embedded && styles.embeddedContent]}>
          {!shortcuts.length ? (
            <View style={styles.empty}>
              <Globe size={48} color={palette.accent} />
              <Text style={{color: palette.textSecondary, textAlign: 'center', lineHeight: 22}}>
                {t('screens.shortcuts.empty')}
              </Text>
              <Action primary title={t('screens.shortcuts.add')} onPress={add} />
            </View>
          ) : (
            <GroupedSection
              footer={t('screens.shortcuts.footer', {
                count: shortcuts.length,
                max: MAX_WEB_SHORTCUTS,
              })}
            >
              {shortcuts.map((item, i) => (
                <View
                  key={item.id}
                  style={[
                    styles.row,
                    {
                      borderTopWidth: i ? StyleSheet.hairlineWidth : 0,
                      borderColor: palette.separator,
                    },
                  ]}
                >
                  <ShortcutLink item={item} />
                  {shortcuts.length > 1 && (
                    <>
                      <IconButton
                        icon={ChevronUp}
                        label={t('screens.shortcuts.up')}
                        disabled={saving || i === 0}
                        onPress={() => void report(moveShortcut(item.id, 'up'))}
                      />
                      <IconButton
                        icon={ChevronDown}
                        label={t('screens.shortcuts.down')}
                        disabled={saving || i === shortcuts.length - 1}
                        onPress={() => void report(moveShortcut(item.id, 'down'))}
                      />
                    </>
                  )}
                  <IconButton
                    icon={Pencil}
                    label={t('screens.shortcuts.edit')}
                    disabled={saving}
                    onPress={() => setEditor(item)}
                  />
                  <IconButton
                    danger
                    icon={Trash2}
                    label={t('screens.shortcuts.delete')}
                    disabled={saving}
                    onPress={() => confirm(item)}
                  />
                </View>
              ))}
            </GroupedSection>
          )}
        </ScrollView>
      )}
      {editor && <ShortcutEditor item={editor} close={() => setEditor(null)} />}
    </>
  );

  if (embedded) {
    return <View style={{flex: 1}}>{body}</View>;
  }

  return (
    <SafeAreaView style={{flex: 1, backgroundColor: palette.bgBase}}>
      {body}
    </SafeAreaView>
  );
}

function ShortcutEditor({item, close}: {item: WebShortcut; close: () => void}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const {saving, addShortcut, updateShortcut} = useWebShortcutsStore();
  const [title, setTitle] = useState(item.title);
  const [url, setUrl] = useState(item.url);
  const [error, setError] = useState('');
  const save = async () => {
    const input = {title, url};
    const reason = await (item.id ? updateShortcut(item.id, input) : addShortcut(input));
    if (!reason) return close();
    setError(
      t(`screens.shortcuts.${reason}`, {
        max: reason === 'url_too_long' ? MAX_SHORTCUT_URL_LENGTH : MAX_WEB_SHORTCUTS,
      }),
    );
  };
  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!saving) close();
      }}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.center}>
          <View style={[styles.dialog, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.title, {color: palette.textPrimary}]}>
              {item.id ? t('screens.shortcuts.edit') : t('screens.shortcuts.add')}
            </Text>
            {(['name', 'url'] as const).map(key => {
              const isUrl = key === 'url';
              const value = isUrl ? url : title;
              const change = (next: string) => {
                setError('');
                (isUrl ? setUrl : setTitle)(next);
              };
              const label = t(`screens.shortcuts.${key}`);
              return (
                <View key={key} style={{gap: 6}}>
                  <Text style={{color: palette.textSecondary}}>{label}</Text>
                  <View style={[styles.row, {backgroundColor: palette.bgInput, borderRadius: 12}]}>
                    <TextInput
                      accessibilityLabel={label}
                      value={value}
                      editable={!saving}
                      onChangeText={change}
                      style={{flex: 1, color: palette.textPrimary, minHeight: 46, fontSize: 16}}
                      placeholderTextColor={palette.textMuted}
                      placeholder={
                        isUrl ? 'https://grafana.example.com' : t('screens.shortcuts.hint')
                      }
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType={isUrl ? 'url' : 'default'}
                      maxLength={isUrl ? undefined : MAX_SHORTCUT_TITLE_LENGTH}
                      onSubmitEditing={isUrl ? save : undefined}
                    />
                    {!!value && (
                      <IconButton
                        icon={X}
                        disabled={saving}
                        label={t('screens.shortcuts.clear') + ' ' + label}
                        onPress={() => change('')}
                      />
                    )}
                  </View>
                </View>
              );
            })}
            {!!error && (
              <Text accessibilityRole="alert" style={{color: palette.danger}}>
                {error}
              </Text>
            )}
            <View style={styles.actions}>
              <Action title={t('common.actions.cancel')} disabled={saving} onPress={close} />
              <Action
                primary
                title={t('screens.shortcuts.save')}
                disabled={saving}
                onPress={save}
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, minHeight: 48},
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 2,
  },
  embeddedTitle: {fontSize: 13, fontWeight: '600'},
  embeddedContent: {paddingBottom: Platform.OS === 'ios' ? 112 : 28},
  title: {fontSize: 17, fontWeight: '600', textAlign: 'center'},
  content: {flexGrow: 1, padding: 16},
  empty: {flex: 1, justifyContent: 'center', alignItems: 'center', gap: 20, paddingHorizontal: 20},
  row: {flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 6},
  overlay: {flex: 1, backgroundColor: 'rgba(0,0,0,0.38)'},
  center: {flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20},
  dialog: {width: '100%', maxWidth: 460, padding: 20, borderRadius: 20, gap: 18},
  actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 10},
});
