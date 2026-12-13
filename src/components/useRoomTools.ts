import * as Haptics from 'expo-haptics';
import {useEffect, useMemo, useRef, useState} from 'react';
import {Alert, Keyboard} from 'react-native';

import type {LiveRoomActionTarget as Tile, LiveRoomState} from '@core/live-room-state';
import {demoNames, findOwnSite, placementError, roomRules, validFlagName, validTile,
  type Building, type Colors, type Flag, type Site} from '@core/room-tools';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useLiveRoomStore} from '@/stores/useLiveRoomStore';

type Mode = 'view' | 'flag' | 'build' | Flag;
type Notice = {text: string; flag?: string; site?: Site; id?: string};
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

export function useRoomTools({room, shard, omitShard, serverUrl, token, userId, demo, frame}: Context) {
  const {t} = useAppTranslation();
  const user = userId ?? '';
  const target = omitShard ? undefined : shard;
  const api = useMemo(() => new ScreepsApiClient({serverUrl, token: token ?? undefined}), [serverUrl, token]);
  const [mode, setMode] = useState<Mode>('view');
  const [more, setMore] = useState(false);
  const [colors, setColors] = useState<Colors>({color: 1, secondaryColor: 10});
  const [building, setBuilding] = useState<Building>('road');
  const [flagName, setFlagName] = useState('');
  const [spawnName, setSpawnName] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const rules = useMemo(() => roomRules(frame, user), [frame, user]);
  const session = useRef(0);
  const busy = useRef(false);
  const buildQueue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const demoSerial = useRef(0);
  const pending = useRef(new Map<string, {site: Site; until: number}>());
  const store = useLiveRoomStore.getState;
  const edit = store().editDemoRoom;
  const close = () => store().selectTile(null, null);

  useEffect(() => {
    setMode('view');
    setMore(false);
    setNotice(null);
    setFlagName('');
    setSpawnName('');
    busy.current = false;
    pending.current.clear();
    buildQueue.current = Promise.resolve();
    return () => { session.current++; };
  }, [room, shard, user, api, demo]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.site && !notice.id ? 15000 : 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    for (const [key, {site, until}] of pending.current) {
      if (until < Date.now() || findOwnSite(rules.objects, user, site)) pending.current.delete(key);
    }
    if (!notice?.site || notice.id) return;
    const match = findOwnSite(rules.objects, user, notice.site);
    if (match) setNotice({...notice, id: match._id});
  }, [rules, user, notice]);

  function switchMode(next: Mode) {
    Keyboard.dismiss();
    close();
    generation.current++;
    setMode(mode === next ? 'view' : next);
    void Haptics.selectionAsync();
  }

  function confirm(message: string) {
    return new Promise<boolean>(resolve => Alert.alert(message, undefined, [
      {text: t('common.actions.cancel'), style: 'cancel', onPress: () => resolve(false)},
      {text: t('world.tools.confirm'), style: 'destructive', onPress: () => resolve(true)},
    ], {cancelable: true, onDismiss: () => resolve(false)}));
  }

  function hint(text: string) { setNotice({text}); }

  async function run(action: (current: () => boolean, room: string) => Promise<void>) {
    const seq = session.current;
    const enter = store().enterId;
    const current = () => session.current === seq && store().enterId === enter;
    if (!room || !user || store().roomName !== room || store().shard !== shard ||
        (demo ? store().status !== 'demo' : !token || !['ws','http'].includes(frame.version?.source ?? ''))) {
      return hint(t('world.tools.waiting'));
    }
    if (!demo && store().paused) return hint(t('world.tools.resume'));
    if (busy.current) return hint(t('world.tools.busy'));
    busy.current = true;
    try {
      await action(current, room);
    } catch (error) {
      if (!current()) return;
      const raw = error instanceof ScreepsApiError ? error.serverError : undefined;
      hint(raw === 'too many' ? t('world.tools.global') + ' · ' + raw
        : raw || (error instanceof Error ? error.message : String(error)));
    } finally {
      if (seq === session.current) busy.current = false;
    }
  }

  function place(tile: Tile) {
    if (mode === 'view') return false;
    Keyboard.dismiss();
    const revision = generation.current;
    const seq = session.current;
    const submit = () => run(async (current, roomName) => {
      if (!validTile(tile)) return hint(t('world.tools.invalidTile'));
      const state = store().roomState;
      if (mode === 'build') {
        const site: Site = {x: tile.x, y: tile.y, structureType: building};
        // Reserve acknowledged sites until the room stream catches up.
        const objects = {...state.objects};
        for (const [key, item] of pending.current) {
          if (item.until > Date.now() && !findOwnSite(Object.values(state.objects), user, item.site)) {
            objects[key] = {...item.site, type: 'constructionSite', user, _id: key};
          }
        }
        const latest = roomRules({...state, objects}, user);
        const reason = placementError(latest, store().terrainEncoded, site);
        if (reason) return hint(t(`world.tools.${reason}`, {level: latest.quota(building).unlock}));
        if (building === 'spawn') {
          const name = spawnName.trim();
          if (name.length > 50) return hint(t('world.tools.spawnInvalid'));
          if (demo) {
            const local = demoNames(state, 'Spawn');
            if (local.names.has(name)) return hint(t('world.tools.taken'));
            site.name = name || local.next;
          } else {
            if (name) await api.checkUniqueObjectName('spawn', name, target);
            site.name = name || (await api.genUniqueObjectName('spawn', target)).name;
            if (!current()) return;
            if (revision !== generation.current) return;
            if (!site.name) return hint(t('world.tools.invalidReply'));
          }
        }
        let id: string | undefined;
        if (demo) {
          id = 'demo_build_' + ++demoSerial.current;
          edit({kind: 'build', site, id, room: roomName, terrain: store().terrainEncoded ?? undefined});
        } else {
          id = (await api.createConstruction(roomName, site, target))._id;
          if (!current()) return;
          pending.current.set(`pending:${tile.x}:${tile.y}`, {site, until: Date.now() + 15000});
        }
        if (building === 'spawn') setSpawnName(value => value === spawnName ? '' : value);
        setNotice({text: t('world.tools.built'), site, id});
      } else {
        const moving = typeof mode === 'object';
        let name = moving ? mode.name : flagName.trim();
        let exists = moving;
        if (!moving && flagName && !validFlagName(flagName)) return hint(t('world.tools.invalid'));
        if (!moving && demo) {
          const local = demoNames(state, 'Flag');
          exists = local.names.has(name);
          name ||= local.next;
        } else if (!moving && !name) {
          name = (await api.genUniqueFlagName(target)).name;
        } else if (!moving) {
          try {
            await api.checkUniqueFlagName(name, target);
          } catch (error) {
            if (!(error instanceof ScreepsApiError) || error.serverError !== 'name exists') throw error;
            exists = true;
          }
        }
        if (!current()) return;
        if (!name || !validFlagName(name)) return hint(t('world.tools.invalid'));
        if (!moving && exists && !await confirm(t('world.tools.overwrite', {name}))) return;
        if (!current() || revision !== generation.current) return;
        const flag = {...(moving ? mode : colors), name, x: tile.x, y: tile.y};
        if (demo) edit({kind: 'flag', flag});
        else await api.createFlag(roomName, flag, target);
        if (!current()) return;
        if (moving) {
          if (revision === generation.current) setMode('view');
        } else {
          setFlagName(value => value === flagName ? '' : value);
        }
        // Undo must never delete a pre-existing flag.
        if (exists) hint(t('world.tools.moved'));
        else setNotice({text: t('world.tools.placed', {name}), flag: name});
      }
      void Haptics.selectionAsync();
    });
    // Serialize repeated taps so later tiles see reservations from earlier requests.
    if (mode === 'build' && building !== 'spawn') {
      buildQueue.current = buildQueue.current.then(() => {
        if (seq === session.current && revision === generation.current) return submit();
      });
    } else {
      void submit();
    }
    return true;
  }

  function remove(item: {flag: string} | {id: string; tile: Tile}, undo = false) {
    void run(async (current, roomName) => {
      const message = 'flag' in item ? t('world.tools.deletePrompt', {name: item.flag})
        : t('world.tools.cancelPrompt', {...item.tile});
      if (!undo && !await confirm(message)) return;
      if (!current()) return;
      if ('flag' in item) {
        if (demo) edit({kind: 'delete', name: item.flag});
        else await api.removeFlag(item.flag, target);
      } else {
        if (demo) edit({kind: 'cancel', id: item.id});
        else await api.removeConstructionSite(roomName, item.id, target);
        if (current()) pending.current.delete(`pending:${item.tile.x}:${item.tile.y}`);
      }
      if (current()) {
        if (!undo) close();
        hint(t('flag' in item ? 'world.tools.removed' : 'world.tools.cancelled'));
      }
    });
  }

  function recolor(name: string, pair: Colors) {
    void run(async current => {
      if (demo) edit({kind: 'color', name, colors: pair});
      else await api.changeFlagColor(name, pair, target);
      if (current()) {
        close();
        hint(t('world.tools.saved'));
      }
    });
  }

  return {mode, switchMode, more, setMore, colors, setColors, building, setBuilding, flagName,
    setFlagName, spawnName, setSpawnName, notice, rules, place, remove, recolor, user, hint};
}

export type RoomTools = ReturnType<typeof useRoomTools>;
