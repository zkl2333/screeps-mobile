import {FLAG_COLOR_HEX, parseRoomFlags, type LiveRoomActionTarget as Tile,
  type LiveRoomObject, type LiveRoomState} from './live-room-state.ts';

export const flagColors = Object.keys(FLAG_COLOR_HEX).map(Number);
export const validColor = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10;
export const validFlagName = (name: string) =>
  name.trim().length > 0 && name.trim().length <= 60 && !/[|~]/.test(name);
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
    if (site && o.user !== user) continue;
    if (site) sites++;
    const type = site ? o.structureType : o.type;
    if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  function quota(type: Building) {
    const remote = ['road', 'container', 'constructedWall'].includes(type);
    const level = controller?.level ?? 0;
    const limit = restricted ? 0 : mine ? limits[type][level] ?? 0 : remote ? limits[type][8] : 0;
    const used = counts.get(type) ?? 0;
    const reason = restricted ?? (!mine && !remote ? 'ownership' : !limit ? 'locked'
      : used >= limit ? 'full' : Math.max(globalSites, sites) >= 100 ? 'global' : null);
    return {used, limit, reason, unlock: limits[type].findIndex(n => n > 0)} as const;
  }
  return {quota, objects, sites};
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
    if (!buildings.includes(o.type as Building)) continue;
    if (type === 'constructedWall' || o.type === 'constructedWall') return 'occupied';
    if (type === 'rampart' || o.type === 'rampart') continue;
    if (type === 'road' && o.type === 'container' || type === 'container' && o.type === 'road') continue;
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

export function editDemo(state: LiveRoomState, user: string, edit: DemoEdit): LiveRoomState {
  if (edit.kind === 'build' || edit.kind === 'cancel') {
    const objects = {...state.objects};
    if (edit.kind === 'cancel') {
      const site = objects[edit.id];
      if (site?.type !== 'constructionSite' || site.user !== user) return state;
      delete objects[edit.id];
    } else {
      if (objects[edit.id]) return state;
      const {structureType, x, y} = edit.site;
      const cell = edit.terrain?.[y * 50 + x];
      const factor = structureType !== 'road' ? 1 : cell === '2' ? 5 : cell === '1' || cell === '3' ? 150 : 1;
      objects[edit.id] = {...edit.site, room: edit.room, _id: edit.id, type: 'constructionSite',
        user, progress: 0, progressTotal: costs[structureType] * factor};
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
  return {...state, flags: flags.map(f => [f.name,f.color,f.secondaryColor,f.x,f.y].join('~')).join('|')};
}
