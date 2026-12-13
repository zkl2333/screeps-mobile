import {FLAG_COLOR_HEX, parseRoomFlags, type LiveRoomActionTarget as Tile,
  type LiveRoomObject, type LiveRoomState} from './live-room-state.ts';

export const flagColors = Object.keys(FLAG_COLOR_HEX).map(Number);
export const validColor = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10;
export const validFlagName = (name: string) =>
  name.trim().length > 0 && name.trim().length <= 60;
export const validTile = ({x, y}: Tile) =>
  [x, y].every(n => Number.isInteger(n) && n >= 0 && n < 50);

const limits = {
  spawn:           [0,1,1,1,1,1,1,2,3],
  extension:       [0,0,5,10,20,30,40,50,60],
  road:            [2500,2500,2500,2500,2500,2500,2500,2500,2500],
  constructedWall: [0,0,2500,2500,2500,2500,2500,2500,2500],
  rampart:         [0,0,2500,2500,2500,2500,2500,2500,2500],
  link:            [0,0,0,0,0,2,3,4,6],
  storage:         [0,0,0,0,1,1,1,1,1],
  tower:           [0,0,0,1,1,2,2,3,6],
  observer:        [0,0,0,0,0,0,0,0,1],
  powerSpawn:      [0,0,0,0,0,0,0,0,1],
  extractor:       [0,0,0,0,0,0,1,1,1],
  lab:             [0,0,0,0,0,0,3,6,10],
  terminal:        [0,0,0,0,0,0,1,1,1],
  container:       [5,5,5,5,5,5,5,5,5],
  nuker:           [0,0,0,0,0,0,0,0,1],
  factory:         [0,0,0,0,0,0,0,1,1],
};
export type Building = keyof typeof limits;
export const buildings = Object.keys(limits) as Building[];
export type Site = Tile & {structureType: Building; name?: string};
export type Colors = {color: number; secondaryColor: number};
export type Flag = Tile & Colors & {name: string};

export function roomRules(state: LiveRoomState, user: string, globalSites = 0) {
  const objects = Object.values(state.objects);
  const controller = objects.find(o => o.type === 'controller');
  const mine = !!user && controller?.user === user;
  const foreign = controller?.user || controller?.reservation?.user;
  const restricted = !mine && (controller?.safeMode ?? 0) > (state.gameTime ?? 0)
    ? 'safe' : foreign && foreign !== user ? 'enemy' : null;
  const counts = new Map<string, number>();
  let sites = 0;
  for (const o of objects) {
    const site = o.type === 'constructionSite';
    if (site && o.user === user) sites++;
    const type = site ? o.structureType : o.type;
    if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  function quota(type: Building) {
    const remote = limits[type][0] > 0;
    const level = controller?.level ?? 0;
    const limit = restricted ? 0 : mine ? limits[type][level] ?? 0 : limits[type][0];
    const used = counts.get(type) ?? 0;
    const reason = restricted ?? (!mine && !remote ? 'ownership' : !limit ? 'locked'
      : used >= limit ? 'full' : Math.max(globalSites, sites) >= 100 ? 'global' : null);
    return {used, limit, reason, unlock: limits[type].findIndex(n => n > 0)} as const;
  }
  function canCancel(o: LiveRoomObject) {
    return o.type === 'constructionSite' && !o._id.startsWith('pending:') &&
      !!user && (mine || o.user === user);
  }
  return {quota, objects, sites, canCancel};
}

export function placementError(rules: ReturnType<typeof roomRules>, terrain: string | null,
  {x, y, structureType: type}: Site) {
  if (!validTile({x,y}) || x === 0 || y === 0 || x === 49 || y === 49) return 'edge';
  if (terrain?.length !== 2500) return 'waiting';
  const wall = (a: number, b: number) => /[13]/.test(terrain[b * 50 + a]);
  if (type !== 'road' && type !== 'container') {
    for (const d of [-1, 0, 1]) {
      if ((x === 1 && !wall(0,y+d)) || (x === 48 && !wall(49,y+d)) ||
          (y === 1 && !wall(x+d,0)) || (y === 48 && !wall(x+d,49))) return 'nearExit';
    }
  }
  const here = rules.objects.filter(o => o.x === x && o.y === y);
  if (type === 'extractor' && !here.some(o => o.type === 'mineral')) return 'mineral';
  if (type !== 'road' && type !== 'extractor' && wall(x,y)) return 'wall';
  for (const o of here) {
    if (o.type === type || (o.type === 'constructionSite' && o.structureType === type)) return 'duplicate';
    if (['constructionSite','controller','source','portal','keeperLair','deposit','invaderCore'].includes(o.type)) return 'occupied';
    if (o.type === 'mineral' && type !== 'extractor' && type !== 'road') return 'occupied';
    if (o.type === 'road' || !buildings.includes(o.type as Building)) continue;
    if (type === 'constructedWall' || o.type === 'constructedWall') return 'occupied';
    if (type === 'rampart' || o.type === 'rampart') continue;
    if (type === 'road' && o.type === 'container') continue;
    return 'occupied';
  }
  return rules.quota(type).reason;
}

export function findOwnSite(objects: LiveRoomObject[], user: string, site: Site) {
  return objects.find(o => o.type === 'constructionSite' && o.user === user &&
    o.structureType === site.structureType && o.x === site.x && o.y === site.y);
}

export function demoNames(state: LiveRoomState, prefix: 'Flag' | 'Spawn') {
  const names = new Set(prefix === 'Flag' ? parseRoomFlags(state.flags).map(f => f.name)
    : Object.values(state.objects).filter(o => o.type === 'spawn' ||
      (o.type === 'constructionSite' && o.structureType === 'spawn')).map(o => o.name));
  let n = 1;
  while (names.has(prefix + n)) n++;
  return {names, next: prefix + n};
}

const costs: Record<Building, number> = {
  spawn: 15000, extension: 3000, road: 300, constructedWall: 1, rampart: 1, link: 5000,
  storage: 30000, tower: 5000, observer: 8000, powerSpawn: 100000, extractor: 5000,
  lab: 50000, terminal: 100000, container: 5000, nuker: 100000, factory: 100000,
};

export type DemoEdit =
  | {kind: 'flag'; flag: Flag}
  | {kind: 'color'; name: string; colors: Colors}
  | {kind: 'delete'; name: string}
  | {kind: 'build'; id: string; site: Site; room: string; terrain?: string}
  | {kind: 'cancel'; id: string};

function siteObject(edit: Extract<DemoEdit, {kind: 'build'}>, user: string): LiveRoomObject {
  const {structureType, x, y} = edit.site;
  const cell = edit.terrain?.[y * 50 + x];
  const factor = structureType !== 'road' ? 1 : cell === '2' ? 5 : cell === '1' || cell === '3' ? 150 : 1;
  return {...edit.site, room: edit.room, _id: edit.id, type: 'constructionSite',
    user, progress: 0, progressTotal: costs[structureType] * factor};
}

export function editDemo(state: LiveRoomState, user: string, edit: DemoEdit): LiveRoomState {
  if (edit.kind === 'build' || edit.kind === 'cancel') {
    const objects = {...state.objects};
    if (edit.kind === 'cancel') {
      const site = objects[edit.id];
      if (!site || !roomRules(state, user).canCancel(site)) return state;
      delete objects[edit.id];
    } else {
      if (objects[edit.id]) return state;
      objects[edit.id] = siteObject(edit, user);
    }
    return {...state, objects};
  }
  let flags: Flag[] = parseRoomFlags(state.flags);
  if (edit.kind === 'flag') {
    const f = edit.flag;
    if (!validFlagName(f.name) || !validTile(f) || !validColor(f.color) || !validColor(f.secondaryColor)) return state;
    flags = flags.filter(item => item.name !== f.name.trim());
    flags.push({...f, name: f.name.trim()});
  } else if (edit.kind === 'color') {
    if (!validColor(edit.colors.color) || !validColor(edit.colors.secondaryColor)) return state;
    flags = flags.map(f => f.name === edit.name ? {...f, ...edit.colors} : f);
  } else {
    flags = flags.filter(f => f.name !== edit.name);
  }
  return {...state, flags: flags.map(f => [
    f.name.replaceAll('|', () => '$VLINE$').replaceAll('~', () => '$TILDE$'),
    f.color, f.secondaryColor, f.x, f.y,
  ].join('~')).join('|')};
}

export type PendingEdit = {
  serial: number;
  edit: DemoEdit;
  expires: number;
  acceptedAt?: number | null;
};

function editKey(edit: DemoEdit) {
  if ('id' in edit) return 'site:' + edit.id;
  return 'flag:' + (edit.kind === 'flag' ? edit.flag.name : edit.name);
}

export function settleEdit(pending: PendingEdit[], serial: number,
  result: {tick: number | null; id?: string} | null) {
  if (!result) return pending.filter(item => item.serial !== serial);
  return pending.map(item => {
    if (item.serial !== serial) return item;
    const edit = item.edit.kind === 'build' && result.id
      ? {...item.edit, id: result.id} : item.edit;
    return {...item, edit, acceptedAt: result.tick};
  });
}

export function reconcileEdits(state: LiveRoomState, user: string, pending: PendingEdit[], now: number) {
  if (!pending.length) return pending;
  const flags = new Map(parseRoomFlags(state.flags).map(f => [f.name, f]));
  const objects = Object.values(state.objects);
  const confirmed = new Map<string, number>();
  const placements = new Map<string, Tile>();
  for (const {edit, serial, acceptedAt} of pending) {
    const key = editKey(edit);
    let matches: boolean;
    if (edit.kind === 'build') {
      placements.set(key, edit.site);
      matches = !!findOwnSite(objects, user, edit.site);
    } else if (edit.kind === 'cancel' || edit.kind === 'delete') {
      const absent = edit.kind === 'cancel' ? !state.objects[edit.id] : !flags.has(edit.name);
      // A create and delete can land in one tick without an intermediate object.
      matches = absent && (!placements.has(key) ||
        (acceptedAt != null && state.gameTime != null && state.gameTime > acceptedAt));
    } else {
      if (edit.kind === 'flag') placements.set(key, edit.flag);
      const pos = placements.get(key);
      const f = flags.get(edit.kind === 'flag' ? edit.flag.name : edit.name);
      const pair = edit.kind === 'flag' ? edit.flag : edit.colors;
      matches = !!f && f.color === pair.color && f.secondaryColor === pair.secondaryColor &&
        (!pos || (f.x === pos.x && f.y === pos.y));
    }
    if (matches) confirmed.set(key, serial);
  }
  const next = pending.filter(({serial, edit, expires}) =>
    expires > now && serial > (confirmed.get(editKey(edit)) ?? -1));
  return next.length === pending.length ? pending : next;
}

export function projectRoom(state: LiveRoomState, user: string, pending: PendingEdit[]): LiveRoomState {
  if (!pending.length) return state;
  let view = state;
  let objects: LiveRoomState['objects'] | undefined;
  const authoritative = Object.values(state.objects);
  for (const {edit} of pending) {
    if (edit.kind === 'build') {
      if (findOwnSite(authoritative, user, edit.site)) continue;
      objects ??= {...state.objects};
      objects[edit.id] ??= siteObject(edit, user);
    } else if (edit.kind === 'cancel') {
      objects ??= {...state.objects};
      delete objects[edit.id];
    } else {
      view = editDemo(view, user, edit);
    }
  }
  // HTTP acknowledgements alone do not change the display. An assigned site id does.
  const localRevision = JSON.stringify(pending.map(({serial, edit}) =>
    edit.kind === 'build' ? [serial, edit.id] : serial));
  return {...view, objects: objects ?? state.objects, localRevision};
}
