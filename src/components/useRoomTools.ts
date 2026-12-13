import * as Haptics from 'expo-haptics';
import {useEffect, useLayoutEffect, useMemo, useReducer, useState} from 'react';
import {Keyboard} from 'react-native';

import type {LiveRoomActionTarget as Tile, LiveRoomState} from '@core/live-room-state';
import {demoNames, placementError, projectRoom, reconcileEdits, settleEdit, roomRules, validFlagName, validTile,
  type Building, type Colors, type DemoEdit, type Flag, type PendingEdit, type Site} from '@core/room-tools';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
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
  const hint = (text: string, failed = false) => setNotice({text, failed});
  const session = useMemo(() => ({
    pending: [] as PendingEdit[], serial: 0, active: true, flags: Promise.resolve(),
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
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Keep synchronous reservations for successive taps, even before the next React render.
  const pending = session.pending;
  const edits = useMemo(() => reconcileEdits(frame, user, pending, Date.now()), [frame, user, pending]);
  useLayoutEffect(() => {
    if (session.pending === pending) session.pending = edits;
    if (!edits.length) return;
    const until = Math.min(...edits.map(item => item.expires));
    const timer = setTimeout(() => {
      session.pending = reconcileEdits(store().roomState, user, session.pending, Date.now());
      refresh();
    }, Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [session, pending, edits, user]);
  const view = useMemo(() => projectRoom(frame, user, edits), [frame, user, edits]);
  const rules = useMemo(() => roomRules(view, user), [view, user]);
  const latest = () => projectRoom(store().roomState, user, session.pending);

  function switchMode(next: Mode) {
    Keyboard.dismiss();
    close();
    setDraft(null);
    setMode(mode === next ? 'view' : next);
    void Haptics.selectionAsync();
  }

  function ready() {
    const live = store();
    if (!current() || !room || !user || live.roomName !== room || live.shard !== shard ||
        (demo ? live.status !== 'demo' : !token || !['ws','http'].includes(live.roomState.version?.source ?? ''))) {
      hint(t('world.tools.waiting'));
      return false;
    }
    if (!demo && live.paused) {
      hint(t('world.tools.resume'));
      return false;
    }
    return true;
  }

  function failure(error: unknown) {
    const raw = error instanceof ScreepsApiError ? error.serverError : undefined;
    const reason = raw === 'too many' ? t('world.tools.global')
      : raw || (error instanceof Error ? error.message : String(error));
    return t('world.tools.failed', {reason});
  }

  function submit(edit: DemoEdit) {
    if (!room || !ready()) return;
    close();
    void Haptics.selectionAsync();
    if (demo) {
      store().editDemoRoom(edit);
      hint(t('world.tools.applied'));
      return;
    }
    const serial = ++session.serial;
    session.pending = [...session.pending, {edit, serial, expires: Date.now() + 18000}];
    refresh();
    async function send(roomName: string) {
      if (!current()) return;
      try {
        let id: string | undefined;
        switch (edit.kind) {
          case 'flag': await api.createFlag(roomName, edit.flag, target); break;
          case 'color': await api.changeFlagColor(roomName, edit.name, edit.colors, target); break;
          case 'delete': await api.removeFlag(roomName, edit.name, target); break;
          case 'cancel': await api.removeConstructionSite(roomName, edit.id, target); break;
          case 'build': id = (await api.createConstruction(roomName, edit.site, target))._id; break;
        }
        if (!current()) return;
        session.pending = settleEdit(session.pending, serial, {tick: store().roomState.gameTime, id});
        refresh();
        hint(t('world.tools.submitted'));
      } catch (error) {
        if (!current()) return;
        session.pending = settleEdit(session.pending, serial, null);
        refresh();
        hint(failure(error), true);
      }
    }
    // Keep flag changes ordered when a freshly placed flag is moved or deleted.
    if ('id' in edit) void send(room);
    else session.flags = session.flags.then(() => send(room));
  }

  async function openDraft(kind: Draft['kind'], tile: Tile) {
    const initial: Draft = {kind, tile, name: '', status: 'loading'};
    setDraft(initial);
    setColors(white);
    try {
      const name = demo ? demoNames(latest(), kind).next : kind === 'Flag'
        ? (await api.genUniqueFlagName(target)).name : (await api.genUniqueObjectName('spawn', target)).name;
      if (!name?.trim()) throw new Error(t('world.tools.invalidReply'));
      if (current()) setDraft(prev => prev === initial ? {...initial, name, status: 'checking'} : prev);
    } catch (error) {
      if (current()) setDraft(prev => prev === initial ? {...initial, status: 'error', error: failure(error)} : prev);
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
        const exists = demoNames(latest(), draft.kind).names.has(name);
        if (!demo) {
          if (flag) await api.checkUniqueFlagName(name, target);
          else await api.checkUniqueObjectName('spawn', name, target);
        }
        finish(exists ? 'duplicate' : 'ready');
      } catch (error) {
        if (error instanceof ScreepsApiError && error.serverError === 'name exists') finish('duplicate');
        else finish('error', failure(error));
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, session]);

  function allowed(site: Site) {
    const liveRules = roomRules(latest(), user);
    const reason = placementError(liveRules, store().terrainEncoded, site);
    if (reason) hint(t(`world.tools.${reason}`, {level: liveRules.quota(site.structureType).unlock}));
    return !reason;
  }

  function build(site: Site) {
    if (!room) return;
    let id = 'pending:' + (session.serial + 1);
    if (demo) {
      do { id = 'demo_build_' + ++session.serial; } while (store().roomState.objects[id]);
    }
    submit({kind: 'build', site, id, room, terrain: store().terrainEncoded ?? undefined});
  }

  function place({x, y}: Tile) {
    if (mode === 'view') return false;
    const tile = {x, y};
    if (!ready() || draft) return true;
    if (!validTile(tile)) hint(t('world.tools.invalidTile'));
    else if (mode === 'flag') void openDraft('Flag', tile);
    else if (mode === 'build') {
      const site = {...tile, structureType: building};
      if (!allowed(site)) return true;
      if (building === 'spawn') void openDraft('Spawn', tile);
      else build(site);
    } else {
      submit({kind: 'flag', flag: {...mode, ...tile}});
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

  function remove(item: {flag: string} | {id: string}) {
    if ('flag' in item) submit({kind: 'delete', name: item.flag});
    else {
      const state = latest();
      const site = state.objects[item.id];
      if (site && roomRules(state, user).canCancel(site)) submit({kind: 'cancel', id: item.id});
    }
  }

  return {mode, switchMode, more, setMore, colors, setColors, building, setBuilding, draft,
    dismiss: () => setDraft(null), changeName: (name: string) => {
      if (draft) setDraft({...draft, name, status: 'checking', error: undefined});
    }, confirm, canConfirm, notice, rules, place, remove, view, hint,
    recolor: (name: string, pair: Colors) => submit({kind: 'color', name, colors: pair})};
}

export type RoomTools = ReturnType<typeof useRoomTools>;
