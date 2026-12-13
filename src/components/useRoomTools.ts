import * as Haptics from 'expo-haptics';
import {useEffect, useLayoutEffect, useMemo, useReducer, useState} from 'react';
import {Alert, Keyboard} from 'react-native';

import {findSpawningCreepForSpawn, parseRoomFlags, type LiveRoomObject, type LiveRoomActionTarget as Tile, type LiveRoomState} from '@core/live-room-state';
import {buildings, objectChecks, flagActionCheck, destroyStructureCheck, editKey, resolveRoomToolError, validColor,
  demoNames, placementError, projectRoom, reconcileEdits, settleEdit, roomRules, validFlagName, validTile,
  type Building, type Colors, type DemoEdit, type Flag, type PendingEdit, type Site} from '@core/room-tools';
import {ScreepsApiClient} from '@core/screeps-api';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useLiveRoomStore} from '@/stores/useLiveRoomStore';

type Mode = 'view' | 'flag' | 'build' | Flag;
type Draft = {kind: 'Flag' | 'Spawn'; tile: Tile; name: string;
  status: 'loading' | 'checking' | 'ready' | 'duplicate' | 'error'; error?: string};
type Context = {
  room: string | null;
  shard: string;
  omitShard: boolean;
  serverUrl: string;
  token: string | null;
  userId: string | null;
  demo: boolean;
  frame: LiveRoomState;
};

const store = useLiveRoomStore.getState;
const white = {color: 10, secondaryColor: 10};
const close = () => store().selectTile(null, null);

export function useRoomTools({room, shard, omitShard, serverUrl, token, userId, demo, frame}: Context) {
  const {t} = useAppTranslation();
  const user = userId ?? '';
  const target = omitShard ? undefined : shard;
  const api = useMemo(() => new ScreepsApiClient({serverUrl, token: token ?? undefined}), [serverUrl, token]);
  const enterId = useLiveRoomStore(s => s.enterId);
  const [mode, setMode] = useState<Mode>('view');
  const [more, setMore] = useState(false);
  const [colors, setColors] = useState<Colors>(white);
  const [building, setBuilding] = useState<Building>('road');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{text: string; failed: boolean} | null>(null);
  const hint = (text: string, failed = false) => setNotice(prev => prev?.failed && !failed ? prev : {text, failed});
  const session = useMemo(() => ({
    pending: [] as PendingEdit[], sending: new Set<string>(), serial: 0, active: true,
  }), [room, shard, omitShard, user, api, demo, enterId]);
  const [, refresh] = useReducer(n => n + 1, 0);
  const current = () => session.active && store().enterId === enterId;

  useLayoutEffect(() => {
    session.active = true;
    setMode('view');
    setMore(false);
    setNotice(null);
    setDraft(null);
    return () => { session.active = false; };
  }, [session]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.failed ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  // Keep synchronous reservations for successive taps, even before the next React render.
  const pending = session.pending;
  const edits = useMemo(() => reconcileEdits(frame, user, pending, -Infinity), [frame, user, pending]);
  useLayoutEffect(() => {
    if (session.pending === pending) session.pending = edits;
    if (!edits.length) return;
    const until = Math.min(...edits.map(item => item.expires));
    if (!Number.isFinite(until)) return;
    const timer = setTimeout(() => {
      if (!current()) return;
      const remaining = reconcileEdits(store().roomState, user, session.pending, -Infinity);
      const now = Date.now();
      session.pending = remaining.filter(item => item.expires > now);
      if (session.pending.length < remaining.length) hint(t('world.tools.restored'), true);
      refresh();
    }, Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [session, pending, edits, user]);
  const view = useMemo(() => projectRoom(frame, user, edits), [frame, user, edits]);
  const rules = useMemo(() => roomRules(projectRoom(frame, user,
    edits.filter(({edit}) => edit.kind === 'build')), user), [frame, user, edits]);
  // Reservations may add occupied tiles or names, never remove authoritative blockers.
  const reserved = () => projectRoom(store().roomState, user,
    session.pending.filter(({edit}) => edit.kind === 'build' || edit.kind === 'flag'));

  function switchMode(next: Mode) {
    Keyboard.dismiss();
    close();
    setDraft(null);
    setMode(mode === next ? 'view' : next);
    void Haptics.selectionAsync();
  }

  function ready() {
    const live = store();
    const reason = !current() || !room || live.roomName !== room || live.shard !== shard
      ? 'sessionChanged' : !demo && !token?.trim() ? 'login' : !user ? 'forbidden'
      : live.paused ? 'resume'
      : (demo ? live.status !== 'demo' : live.status !== 'live' ||
        !['ws','http'].includes(live.roomState.version?.source ?? '')) ? 'waiting' : null;
    if (reason) hint(t(`world.tools.${reason}`), true);
    return !reason;
  }

  function failure(error: unknown, context: Draft['kind'] | 'room' = 'room') {
    const result = resolveRoomToolError(error, context);
    if (result.key === 'failed') return t('world.tools.failed', {reason: result.reason ?? t('world.tools.invalidReply')});
    return t(`world.tools.${result.key}`, {seconds: result.seconds});
  }

  function busy(edit: DemoEdit) {
    const key = editKey(edit);
    if (session.sending.has(key)) return 'sending';
    return session.pending.some(item => editKey(item.edit) === key) ? 'submitted' : null;
  }

  async function submit(edit: DemoEdit) {
    if (!ready() || !room) return;
    if (busy(edit)) return hint(t('world.tools.actionPending'), true);
    const state = store().roomState;
    const reason = edit.kind === 'color' || edit.kind === 'delete'
      ? flagActionCheck(state, edit.name, edit.kind === 'color' ? edit.colors : undefined).reason
      : 'id' in edit && edit.kind !== 'build' ? objectChecks[edit.kind](state, user, state.objects[edit.id]).reason : null;
    if (reason) return hint(t(`world.tools.${reason}`), true);
    if (edit.kind === 'flag' && (!validColor(edit.flag.color) || !validColor(edit.flag.secondaryColor))) {
      return hint(t('world.tools.invalidColor'), true);
    }
    close();
    void Haptics.selectionAsync();
    if (demo) {
      const changed = store().editDemoRoom(edit);
      hint(t(changed ? 'world.tools.applied' : 'world.tools.unchanged'), !changed);
      return;
    }
    const key = editKey(edit);
    session.sending.add(key);
    const serial = ++session.serial;
    session.pending = [...session.pending, {edit, serial, expires: Infinity}];
    refresh();
    try {
      let id: string | undefined;
      switch (edit.kind) {
        case 'flag': await api.createFlag(room, edit.flag, target); break;
        case 'color': await api.changeFlagColor(room, edit.name, edit.colors, target); break;
        case 'delete': await api.removeFlag(room, edit.name, target); break;
        case 'destroy': await api.destroyStructure(room, edit.id, user, target); break;
        case 'suicide': await api.suicideCreep(room, edit.id, target); break;
        case 'suicidePowerCreep': await api.suicidePowerCreep(edit.id, target); break;
        case 'cancel': await api.removeConstructionSite(room, edit.id, target); break;
        case 'build': id = (await api.createConstruction(room, edit.site, target))._id; break;
      }
      if (!current()) return;
      session.pending = settleEdit(session.pending, serial, {tick: store().roomState.gameTime, id});
      refresh();
      hint(t('world.tools.submitted'));
    } catch (error) {
      if (!current()) return;
      session.pending = settleEdit(session.pending, serial, null);
      refresh();
      hint(failure(error, edit.kind === 'build' ? 'Spawn' : 'id' in edit ? 'room' : 'Flag'), true);
    } finally {
      session.sending.delete(key);
    }
  }

  async function openDraft(kind: Draft['kind'], tile: Tile) {
    const initial: Draft = {kind, tile, name: '', status: 'loading'};
    setDraft(initial);
    setColors(white);
    try {
      const name = demo ? demoNames(reserved(), kind).next : kind === 'Flag'
        ? (await api.genUniqueFlagName(target)).name : (await api.genUniqueObjectName('spawn', target)).name;
      if (!name?.trim()) throw new Error(t('world.tools.invalidReply'));
      if (current()) setDraft(prev => prev === initial ? {...initial, name, status: 'checking'} : prev);
    } catch (error) {
      if (current()) setDraft(prev => prev === initial ? {...initial, status: 'error', error: failure(error, kind)} : prev);
    }
  }

  useEffect(() => {
    if (draft?.status !== 'checking') return;
    const name = draft.name.trim();
    const flag = draft.kind === 'Flag';
    const finish = (status: Draft['status'], error?: string) => {
      if (current()) setDraft(prev => prev === draft ? {...draft, status, error} : prev);
    };
    if (flag ? !validFlagName(name) : !name || name.length > 50) {
      finish('error', t(flag ? 'world.tools.invalid' : 'world.tools.spawnInvalid'));
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const exists = demoNames(reserved(), draft.kind).names.has(name);
        if (!demo) {
          if (flag) await api.checkUniqueFlagName(name, target);
          else await api.checkUniqueObjectName('spawn', name, target);
        }
        finish(exists ? 'duplicate' : 'ready');
      } catch (error) {
        if (['taken', 'flagTaken'].includes(resolveRoomToolError(error, draft.kind).key)) finish('duplicate');
        else finish('error', failure(error, draft.kind));
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, session]);

  function allowed(site: Site) {
    const liveRules = roomRules(reserved(), user);
    const reason = placementError(liveRules, store().terrainEncoded, site);
    if (reason) hint(t(`world.tools.${reason}`, {level: liveRules.quota(site.structureType).unlock}), true);
    return !reason;
  }

  function build(site: Site) {
    if (!ready() || !room) return;
    let id = 'pending:' + (session.serial + 1);
    if (demo) {
      do { id = 'demo_build_' + ++session.serial; } while (store().roomState.objects[id]);
    }
    submit({kind: 'build', site, id, room, terrain: store().terrainEncoded ?? undefined});
  }

  function place({x, y}: Tile) {
    if (mode === 'view') return false;
    const tile = {x, y};
    if (!ready()) return true;
    if (draft) {
      hint(t('world.tools.actionPending'), true);
      return true;
    }
    if (!validTile(tile)) hint(t('world.tools.invalidTile'), true);
    else if (mode === 'flag') void openDraft('Flag', tile);
    else if (mode === 'build') {
      const site = {...tile, structureType: building};
      if (!allowed(site)) return true;
      if (building === 'spawn') void openDraft('Spawn', tile);
      else build(site);
    } else {
      const {reason} = flagActionCheck(store().roomState, mode.name, mode);
      if (reason) hint(t(`world.tools.${reason}`), true);
      else submit({kind: 'flag', flag: {...mode, ...tile}});
      setMode('view');
    }
    return true;
  }

  const canConfirm = draft?.status === 'ready' || (draft?.kind === 'Flag' && draft.status === 'duplicate');
  function confirm() {
    if (!draft || !canConfirm) return;
    setDraft(null);
    if (!ready()) return;
    const name = draft.name.trim();
    if (draft.kind === 'Flag') submit({kind: 'flag', flag: {...draft.tile, ...colors, name}});
    else {
      const site = {...draft.tile, structureType: 'spawn' as const, name};
      if (!allowed(site)) return;
      build(site);
    }
    setMode('view');
  }

  function ask(title: string, body: string, onPress: () => void) {
    Alert.alert(title, body, [
      {text: t('common.actions.cancel'), style: 'cancel', isPreferred: true},
      {text: title, style: 'destructive', onPress},
    ], {cancelable: true});
  }

  function actionFor(id: string) {
    const o = frame.objects[id];
    if (!o) return;
    if (o.type === 'constructionSite') return !objectChecks.cancel(frame, user, o).reason ? 'cancel' : undefined;
    if (o.type === 'creep' || o.type === 'powerCreep') {
      if (user && o.user === user) return o.type === 'creep' ? 'suicide' : 'suicidePowerCreep';
      return;
    }
    const {reason} = destroyStructureCheck(frame, user, o);
    if (!reason || reason === 'protectedWall' || reason === 'hostileInRoom') return 'destroy';
  }

  function spawningUnit(id: string) {
    const creep = findSpawningCreepForSpawn(frame.objects[id], Object.values(frame.objects));
    return creep && user && creep.user === user ? creep : null;
  }

  function remove(kind: keyof typeof objectChecks, selected: LiveRoomObject) {
    const id = selected._id;
    const edit = {kind, id};
    function review() {
      if (!ready()) return;
      if (busy(edit)) return hint(t('world.tools.actionPending'), true);
      const state = store().roomState;
      const o = state.objects[id];
      if (!o) return hint(t(kind === 'suicidePowerCreep' ? 'world.tools.powerCreepMissing' : 'world.tools.targetMissing'), true);
      const risk = kind === 'destroy' ? destroyStructureCheck(state, user, o) : null;
      const cancel = kind === 'cancel' ? objectChecks.cancel(state, user, o) : null;
      const check = risk ?? cancel ?? objectChecks[kind](state, user, o);
      if (check.reason) return hint(t(`world.tools.${check.reason}`), true);
      if (o.type !== selected.type || (o.room && o.room !== room)) return hint(t('world.tools.targetChanged'), true);
      const type = kind === 'cancel' ? o.structureType : o.type;
      const buildingType = buildings.find(item => item === type);
      const label = type === 'spawn' ? 'Spawn' : type === 'creep' ? 'Creep' : type === 'powerCreep' ? 'PowerCreep'
        : buildingType ? t(`inspector.objectTypes.${buildingType}`) : type || t('world.tools.unknown');
      const lines = [[o.name, label, room, `(${o.x}, ${o.y})`].filter(Boolean).join(' · ')];
      if (kind === 'cancel') {
        const progress = o.progress == null ? t('world.tools.unknown') : `${o.progress} / ${o.progressTotal ?? '?'}`;
        lines.push(t('world.tools.siteRisk', {progress}));
      } else {
        lines.push(t('world.tools.irreversible'));
        if (kind === 'suicidePowerCreep') lines.push(t('world.tools.cooldown'));
        if (risk && !risk.reason) {
          if (risk.hasStoredResources) lines.push(t('world.tools.ruins'));
          if (risk.spawningCreepName != null) lines.push(t('world.tools.cancelSpawn', {name: risk.spawningCreepName}));
          if (risk.isLastOwnSpawn) lines.push(t('world.tools.lastSpawn'));
          if (risk.clearedWalls) lines.push(t('world.tools.walls', {total: risk.clearedWalls}));
        }
      }
      const quickCancel = cancel?.requiresConfirmation === false;
      const snapshot = JSON.stringify([o._id, o.type, o.structureType, o.name, o.user, o.x, o.y,
        o.progress, o.progressTotal, risk]);
      return {quickCancel, snapshot, body: lines.join('\n')};
    }
    const initial = review();
    if (!initial) return;
    if (initial.quickCancel) return submit(edit);
    ask(t(`world.tools.${kind === 'cancel' ? 'cancelSite' : kind}`), initial.body, () => {
      const next = review();
      if (!next) return;
      if (next.snapshot !== initial.snapshot) return hint(t('world.tools.targetChanged'), true);
      submit(edit);
    });
  }

  function flagAction(name: string, pair?: Colors) {
    const edit: DemoEdit = pair ? {kind: 'color', name, colors: pair} : {kind: 'delete', name};
    function review() {
      if (!ready()) return;
      if (busy(edit)) return hint(t('world.tools.actionPending'), true);
      const state = store().roomState;
      const {reason} = flagActionCheck(state, name, pair);
      if (reason) return hint(t(`world.tools.${reason}`), true);
      return parseRoomFlags(state.flags).find(f => f.name === name);
    }
    const flag = review();
    if (!flag) return;
    if (pair) return submit(edit);
    ask(t('world.tools.delete'), t('world.tools.flagRisk', {name}), () => {
      const next = review();
      if (!next) return;
      if (JSON.stringify(next) !== JSON.stringify(flag)) return hint(t('world.tools.targetChanged'), true);
      submit(edit);
    });
  }

  return {mode, switchMode, more, setMore, colors, setColors, building, setBuilding, draft,
    dismiss: () => setDraft(null), changeName: (name: string) => {
      if (draft) setDraft({...draft, name, status: 'checking', error: undefined});
    }, confirm, canConfirm, notice, rules, place, remove, view, hint,
    actionFor, spawningUnit, busy, flagAction, dismissNotice: () => setNotice(null)};
}

export type RoomTools = ReturnType<typeof useRoomTools>;
