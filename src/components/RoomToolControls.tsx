import {Ellipsis, Flag, Hammer, History, Layers, Pause, Play, Star} from 'lucide-react-native';
import React, {useState} from 'react';
import {KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';

import {getFlagColorHex, type LiveRoomObject} from '@core/live-room-state';
import {buildings, flagColors, type Colors} from '@core/room-tools';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useTheme} from '@/theme/useTheme';
import type {RoomTools} from './useRoomTools';

type Props = {tools: RoomTools};

export function RoomActions({tools, paused, top, pause, history, layers, bookmarked, onToggleBookmark}: Props & {
  paused: boolean;
  top: number;
  pause: () => void;
  history: () => void;
  layers: () => void;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
}) {
  const {palette: p} = useTheme();
  const {t} = useAppTranslation();
  const {mode, more, setMore, switchMode} = tools;
  const flag = mode === 'flag' || typeof mode === 'object';
  const build = mode === 'build';
  const buttons = [
    {Icon: Flag, label: t('world.tools.flag'), active: flag, color: p.accent, bg: p.accentSoft, press: () => switchMode(flag ? 'view' : 'flag')},
    {Icon: Hammer, label: t('world.tools.build'), active: build, color: p.success, bg: p.successSoft, press: () => switchMode('build')},
    {Icon: Layers, label: t('screens.world.displayOptionsA11y'), press: layers},
    {Icon: Ellipsis, label: t('world.tools.more'), press: () => setMore(true)},
  ];
  return (
    <View style={[s.row, {height: 44, paddingHorizontal: 2}]}>
      {buttons.map(({Icon, label, active, color, bg, press}) => (
        <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{selected: active}} onPress={press}
          style={({pressed}) => [s.icon, {backgroundColor: active ? bg : pressed ? p.bgPressed : undefined}]}>
          <Icon size={17} color={active ? color : p.textPrimary} strokeWidth={active ? 2.8 : 2}/>
          {Icon === Ellipsis && paused && <View style={[s.dot, {backgroundColor: p.warning}]}/>}
        </Pressable>
      ))}
      <Modal
        transparent
        visible={more}
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setMore(false)}>
        <Pressable style={s.scrim} onPress={() => setMore(false)}>
          <View style={[s.panel, {marginTop: top + 50, backgroundColor: p.bgElevated, borderColor: p.border}]}>
            {onToggleBookmark && (
              <Pressable
                key="bookmark"
                accessibilityRole="button"
                accessibilityState={{selected: Boolean(bookmarked)}}
                style={[s.row, s.menuItem]}
                onPress={() => { setMore(false); onToggleBookmark(); }}>
                <Star
                  size={16}
                  color={bookmarked ? '#F5B400' : p.textPrimary}
                  fill={bookmarked ? '#F5B400' : 'transparent'}
                />
                <Text style={{color: p.textPrimary}}>
                  {t(bookmarked ? 'components.roomBookmarks.unbookmarkLabel' : 'components.roomBookmarks.bookmarkLabel')}
                </Text>
              </Pressable>
            )}
            {[
              {Icon: paused ? Play : Pause, label: t(paused ? 'screens.world.resumeLiveA11y' : 'screens.world.pauseLiveA11y'), press: pause},
              {Icon: History, label: t('screens.world.openHistoryA11y'), press: history},
            ].map(({Icon, label, press}) => (
              <Pressable key={label} accessibilityRole="button" style={[s.row, s.menuItem]}
                onPress={() => { setMore(false); press(); }}>
                <Icon size={16} color={p.textPrimary}/>
                <Text style={{color: p.textPrimary}}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function Swatches({colors, onChange}: {colors: Colors; onChange: (colors: Colors) => void}) {
  const {palette: p} = useTheme();
  const {t} = useAppTranslation();
  return <>
    {(['color','secondaryColor'] as const).map(key => {
      const title = t(key === 'color' ? 'world.tools.primary' : 'world.tools.secondary');
      return <View key={key} style={s.row}>
        <Text style={[s.small, {width: 34, color: p.textSecondary}]}>{title}</Text>
        {flagColors.map(code => (
          <Pressable key={code} style={s.swatch} accessibilityRole="button"
            accessibilityLabel={title + ' ' + code} accessibilityState={{selected: colors[key] === code}}
            onPress={() => onChange(key === 'color' ? {color: code, secondaryColor: code} : {...colors, secondaryColor: code})}>
            <View style={[s.ring, {borderColor: colors[key] === code ? p.textPrimary : 'transparent'}]}>
              <View style={[s.fill, {backgroundColor: getFlagColorHex(code), borderColor: p.borderStrong}]}/>
            </View>
          </Pressable>
        ))}
      </View>;
    })}
  </>;
}

export function InspectorActions({tools, object}: Props & {object: LiveRoomObject}) {
  const {palette: p} = useTheme();
  const {t} = useAppTranslation();
  const {name, x, y, color = 1, secondaryColor = color} = object;
  const [pair, setPair] = useState({color, secondaryColor});
  const kind = tools.actionFor(object._id);
  if (kind) {
    const locked = tools.busy({kind, id: object._id});
    return <Pressable disabled={!!locked} style={s.action} onPress={() => tools.remove(kind, object)}>
      <Text style={{color: p.danger}}>
        {t(`world.tools.${locked ?? (kind === 'cancel' ? 'cancelSite' : kind)}`)}
      </Text>
    </Pressable>;
  }
  if (object.type !== 'flag' || !name) return null;
  return <View>
    <Swatches colors={pair} onChange={setPair}/>
    <View style={[s.row, {justifyContent: 'space-around', flexWrap: 'wrap'}]}>
      <Pressable style={s.action} onPress={() => tools.flagAction(name, pair)}>
        <Text style={{color: p.accent}}>{t('world.tools.save')}</Text>
      </Pressable>
      <Pressable style={s.action} onPress={() => tools.switchMode({name,x,y,color,secondaryColor})}>
        <Text style={{color: p.accent}}>{t('world.tools.move')}</Text>
      </Pressable>
      <Pressable style={s.action} onPress={() => tools.flagAction(name)}>
        <Text style={{color: p.danger}}>{t('world.tools.delete')}</Text>
      </Pressable>
    </View>
  </View>;
}

export function RoomToolDock({tools, bottom, inspecting, top}: Props & {
  bottom: number; inspecting: boolean; top: number;
}) {
  const {palette: p} = useTheme();
  const {t} = useAppTranslation();
  const {mode, building, rules, notice, draft, canConfirm} = tools;
  const isFlag = draft?.kind === 'Flag';
  const panel = [s.panel, {backgroundColor: p.bgElevated, borderColor: p.border}];
  if (mode === 'view' && !notice) return null;
  return <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={[s.dock, inspecting ? {top: top + 54} : {bottom}]}>
    {notice && <Pressable onPress={tools.dismissNotice} style={[...panel, s.row, s.toast]}>
      <Text style={{color: notice.failed ? p.danger : p.textPrimary, flexShrink: 1}} numberOfLines={3}>
        {notice.text}
      </Text>
    </Pressable>}
    {mode !== 'view' && <View style={panel}>
      {typeof mode === 'object' && <View style={[s.row, {gap: 10}]}>
        <Text style={{flex: 1, color: p.textPrimary}} numberOfLines={2}>{t('world.tools.moving', {name: mode.name})}</Text>
        <Pressable style={s.action} onPress={() => tools.switchMode('view')}>
          <Text style={{color: p.accent}}>{t('common.actions.cancel')}</Text>
        </Pressable>
      </View>}
      {mode === 'flag' && <Text style={{color: p.textPrimary, textAlign: 'center'}}>{t('world.tools.pick')}</Text>}
      {mode === 'build' && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {buildings.map(type => {
          const {used, limit, reason, unlock} = rules.quota(type);
          const selected = type === building;
          return <Pressable key={type} accessibilityRole="button" accessibilityState={{selected}}
            onPress={() => reason ? tools.hint(t(`world.tools.${reason}`, {level: unlock})) : tools.setBuilding(type)}
            style={[s.cell, {opacity: reason ? 0.5 : 1, backgroundColor: selected ? p.successSoft : p.bgMuted}]}>
            <Text style={[s.label, {color: selected ? p.success : p.textPrimary}]}>{t(`inspector.objectTypes.${type}`)}</Text>
            <Text style={[s.small, {color: p.textSecondary}]}>{reason === 'locked' ? 'RCL ' + unlock : used + '/' + limit}</Text>
          </Pressable>;
        })}
      </ScrollView>}
    </View>}
    {draft && <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={tools.dismiss}>
      <KeyboardAvoidingView style={s.dialog} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={[...panel, {maxHeight: '88%', width: '100%', maxWidth: 440, flexGrow: 0}]}
          contentContainerStyle={{gap: 9, padding: 6}} keyboardShouldPersistTaps="handled">
          <Text style={{color: p.textPrimary, fontWeight: '600'}}>
            {t(isFlag ? 'world.tools.flagName' : 'world.tools.spawnName')} · ({draft.tile.x}, {draft.tile.y})
          </Text>
          <TextInput style={[s.input, {backgroundColor: p.bgInput, color: p.textPrimary}]}
            autoCapitalize="none" autoCorrect={false} returnKeyType="done" selectTextOnFocus
            accessibilityLabel={t(isFlag ? 'world.tools.flagName' : 'world.tools.spawnName')}
            value={draft.name} onChangeText={tools.changeName}/>
          {isFlag && <Swatches colors={tools.colors} onChange={tools.setColors}/>}
          {draft.status !== 'ready' && <Text accessibilityLiveRegion="polite"
            style={{color: draft.status === 'error' ? p.danger : draft.status === 'duplicate' ? p.warning : p.textSecondary}}>
            {draft.error ?? (draft.status === 'duplicate'
              ? t(isFlag ? 'world.tools.overwrite' : 'world.tools.taken')
              : t(draft.status === 'loading' ? 'world.tools.generating' : 'world.tools.checking'))}
          </Text>}
          <View style={[s.row, {justifyContent: 'space-around'}]}>
            <Pressable accessibilityRole="button" style={s.action} onPress={tools.dismiss}>
              <Text style={{color: p.textSecondary}}>{t('common.actions.cancel')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={s.action} disabled={!canConfirm} onPress={tools.confirm}>
              <Text style={{color: canConfirm ? p.accent : p.textSecondary, fontWeight: '700'}}>{t('world.tools.confirm')}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>}
  </KeyboardAvoidingView>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center'},
  icon: {width: 35, height: 38, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  dot: {position: 'absolute', top: 6, right: 5, width: 6, height: 6, borderRadius: 3},
  dialog: {flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.18)', alignItems: 'flex-end', paddingHorizontal: 12},
  menuItem: {gap: 10, paddingHorizontal: 8, minHeight: 40},
  dock: {position: 'absolute', left: 10, right: 10, gap: 7, zIndex: 30},
  panel: {padding: 9, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth},
  toast: {alignSelf: 'center', paddingHorizontal: 16, gap: 16, minHeight: 42},
  swatch: {flex: 1, height: 32, alignItems: 'center', justifyContent: 'center'},
  ring: {borderWidth: 2, borderRadius: 13, padding: 2},
  fill: {width: 17, height: 17, borderWidth: StyleSheet.hairlineWidth, borderRadius: 9},
  action: {alignItems: 'center', paddingVertical: 11, paddingHorizontal: 4},
  input: {marginTop: 5, borderRadius: 11, paddingHorizontal: 11, paddingVertical: 6, fontSize: 13, minHeight: 34},
  cell: {alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, gap: 3, borderRadius: 11, marginRight: 5, minWidth: 64},
  label: {fontSize: 13, fontWeight: '600'},
  small: {fontSize: 11, fontVariant: ['tabular-nums']},
});
