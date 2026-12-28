import * as Haptics from 'expo-haptics';
import {X} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  ROOM_BOOKMARK_NOTE_MAX_LENGTH,
  sanitizeRoomBookmarkNote,
} from '@core/room-bookmarks';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export interface RoomBookmarkNoteModalProps {
  visible: boolean;
  roomName: string;
  shard: string;
  initialNote?: string;
  /**
   * Renders as an in-tree overlay instead of a native `<Modal>` so it can be
   * safely presented inside another iOS `pageSheet` modal without stacking modals.
   */
  inline?: boolean;
  onSave: (note: string) => void;
  onClose: () => void;
}

export function RoomBookmarkNoteModal({
  visible,
  roomName,
  shard,
  initialNote,
  inline = false,
  onSave,
  onClose,
}: RoomBookmarkNoteModalProps) {
  const {t} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const [draft, setDraft] = useState(initialNote ?? '');

  useEffect(() => {
    if (visible) {
      setDraft(initialNote ?? '');
    }
  }, [visible, roomName, shard, initialNote]);

  const charCount = useMemo(() => Array.from(draft).length, [draft]);

  if (!visible) return null;

  const handleSave = () => {
    void Haptics.selectionAsync();
    onSave(sanitizeRoomBookmarkNote(draft) ?? '');
    onClose();
  };

  const handleClear = () => {
    void Haptics.selectionAsync();
    setDraft('');
  };

  const backdrop = (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[
        styles.backdrop,
        inline && styles.inlineBackdrop,
        {backgroundColor: isDark ? 'rgba(0,0,0,0.62)' : 'rgba(15,23,42,0.42)'},
      ]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View
        style={[
          styles.card,
          {
            backgroundColor: palette.bgElevated,
            borderColor: palette.borderStrong,
          },
        ]}>
        <View style={styles.header}>
          <View style={styles.titleBlock}>
            <Text style={[styles.title, {color: palette.textPrimary}]}>
              {t('components.roomBookmarks.editNoteTitle')}
            </Text>
            <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
              {roomName} · {shard}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.roomBookmarks.cancel')}
            hitSlop={8}
            onPress={onClose}
            style={({pressed}) => [
              styles.closeBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
            ]}>
            <X size={15} color={palette.textSecondary} />
          </Pressable>
        </View>

        <View style={styles.inputWrap}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            autoFocus
            placeholder={t('components.roomBookmarks.notePlaceholder')}
            placeholderTextColor={palette.textMuted}
            maxLength={ROOM_BOOKMARK_NOTE_MAX_LENGTH}
            returnKeyType="done"
            onSubmitEditing={handleSave}
            accessibilityLabel={t('components.roomBookmarks.editNoteTitle')}
            style={[
              styles.input,
              {
                backgroundColor: palette.bgInput,
                borderColor: palette.border,
                color: palette.textPrimary,
              },
            ]}
          />
          <View style={styles.metaRow}>
            <Text style={[styles.counter, {color: palette.textMuted}]}>
              {t('components.roomBookmarks.noteCounter', {
                count: charCount,
                max: ROOM_BOOKMARK_NOTE_MAX_LENGTH,
              })}
            </Text>
            {draft.length > 0 ? (
              <Pressable accessibilityRole="button" onPress={handleClear} hitSlop={8}>
                <Text style={[styles.clearText, {color: palette.textSecondary}]}>
                  {t('components.roomBookmarks.clearNote')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({pressed}) => [
              styles.actionBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
            ]}>
            <Text style={[styles.actionText, {color: palette.textPrimary}]}>
              {t('components.roomBookmarks.cancel')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={handleSave}
            style={({pressed}) => [
              styles.actionBtn,
              {backgroundColor: palette.accent, opacity: pressed ? 0.8 : 1},
            ]}>
            <Text style={[styles.actionText, {color: '#FFFFFF', fontWeight: '700'}]}>
              {t('components.roomBookmarks.saveNote')}
            </Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );

  if (inline) {
    return backdrop;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}>
      {backdrop}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  inlineBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 40,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACING.lg,
    gap: SPACING.md,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: {width: 0, height: 8},
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...TYPOGRAPHY.headline,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputWrap: {
    gap: 6,
  },
  input: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 11 : 9,
    fontSize: 15,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  counter: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  clearText: {
    fontSize: 12,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  actionBtn: {
    flex: 1,
    height: 40,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
