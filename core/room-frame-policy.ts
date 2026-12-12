import {estimateUtf8ByteLength} from './persistent-cache.ts';
import {
  applyRoomDelta, bootstrapRoomStateFromObjects, createEmptyLiveRoomState,
  type LiveRoomState,
} from './live-room-state.ts';
import type {ScreepsRoomObjectsResponse} from './screeps-api.ts';

type Delta = Record<string, unknown>;
export interface RoomVersion {
  objectRev: number;
  usersRev: number;
  flagsRev: number;
  clockRev: number;
  connGen: number;
  source: 'http' | 'ws' | 'preview' | null;
  tick: number | null;
  confirmedEmpty: boolean;
}
export type RoomData = LiveRoomState & {version: RoomVersion};
export type RoomInput =
  | {kind: 'clock'; estimate: number}
  | {kind: 'snapshot'; source: 'http' | 'ws'; data: LiveRoomState; confirmedEmpty: boolean}
  | {kind: 'patch'; changes: Delta}
  | {kind: 'unknown'; reason: 'restricted' | 'incomplete'};

export function initialRoomData(): RoomData {
  return {...createEmptyLiveRoomState(), version: {
    objectRev: 0, usersRev: 0, flagsRev: 0, clockRev: 0, connGen: 0,
    source: null, tick: null, confirmedEmpty: false,
  }};
}

function complete(obj: any): boolean {
  return typeof obj?.type === 'string' && !!obj.type &&
    Number.isFinite(obj.x) && Number.isFinite(obj.y);
}

const incomplete = {kind: 'unknown', reason: 'incomplete'} as const;

export function roomAccessDenied(payload: {visible?: unknown; accessDenied?: unknown}): boolean {
  return payload?.visible === false || !!payload?.accessDenied;
}

export function roomChannelDenied(error: string): boolean {
  return /forbidden|denied|unauthori[sz]ed|\b40[13]\b/i.test(error) ||
    /no (vision|permission|access)|not (visible|allowed|authori[sz]ed)/i.test(error);
}

export function httpInput(res: ScreepsRoomObjectsResponse): RoomInput {
  if (roomAccessDenied(res)) return {kind: 'unknown', reason: 'restricted'};
  if (res?.ok !== undefined && res.ok !== 1) return incomplete;
  if (!Array.isArray(res?.objects) || !res.objects.every(complete)) return incomplete;
  const empty = !res.objects.length;
  // The public API and compatible servers return {ok: 1, objects: []} for corridors.
  // Servers omitting ok must explicitly confirm visibility or emptiness for an empty list.
  if (empty && res.ok !== 1 && res.visible !== true && res.confirmedEmpty !== true) return incomplete;
  return {kind: 'snapshot', source: 'http', confirmedEmpty: empty,
    data: bootstrapRoomStateFromObjects(res.objects, res.users, res.gameTime ?? null)};
}

export function wsInput(delta: Delta, established: boolean, fullOnSubscribe: boolean): RoomInput {
  if (roomAccessDenied(delta)) return {kind: 'unknown', reason: 'restricted'};
  const objects = delta.objects;
  const explicit = delta.full === true || delta.snapshot === true;
  if (objects === undefined) return {kind: 'patch', changes: delta};
  if (!objects || typeof objects !== 'object' || Array.isArray(objects)) return incomplete;
  const prototype = Object.getPrototypeOf(objects);
  if (prototype !== Object.prototype && prototype !== null) return incomplete;
  // Only the first object dictionary is full on subscribe. Later {} patches change nothing.
  if (established && !explicit && !delta.confirmedEmpty) return {kind: 'patch', changes: delta};
  const values = Object.values(objects);
  if ((!explicit && !fullOnSubscribe) || !values.every(complete)) return incomplete;
  return {kind: 'snapshot', source: 'ws', data: applyRoomDelta(null, delta),
    confirmedEmpty: !values.length};
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && same((a as Delta)[k], (b as Delta)[k]));
}

export function reduceRoomInput(prev: RoomData, input: RoomInput): RoomData {
  const v = prev.version;
  if (input.kind === 'unknown') return prev;
  if (input.kind === 'clock') {
    if (prev.gameTime != null || !Number.isInteger(input.estimate) || input.estimate <= 0) return prev;
    return {...prev, gameTime: input.estimate, version: {...v, clockRev: v.clockRev + 1}};
  }
  let next: LiveRoomState;
  let source = v.source;
  let objectChanged = false;
  let tick = v.tick;
  if (input.kind === 'snapshot') {
    if (source === 'ws' && (input.source === 'http' ||
        (input.data.gameTime != null && tick != null && input.data.gameTime < tick))) return prev;
    if (!input.confirmedEmpty && !Object.keys(input.data.objects).length) return prev;
    next = {...input.data, gameTime: input.data.gameTime ?? prev.gameTime};
    if (input.source === 'http') {
      next = {...prev, ...next, users: {...prev.users, ...next.users}, flags: prev.flags,
        visual: prev.visual, info: prev.info};
    }
    tick = input.data.gameTime;
    source = input.source;
    objectChanged = !v.objectRev || !same(prev.objects, next.objects);
  } else {
    const delta = input.changes;
    if (delta.objects !== undefined && source !== 'ws') return prev;
    if (typeof delta.gameTime === 'number') {
      if (tick != null && delta.gameTime < tick) return prev;
      if (source === 'ws') tick = delta.gameTime;
    }
    next = applyRoomDelta(prev, delta);
    objectChanged = Object.keys(delta.objects ?? {}).some(id => !same(prev.objects[id], next.objects[id]));
  }
  const usersChanged = !same(prev.users, next.users);
  const flagsChanged = !same(prev.flags, next.flags);
  if (!objectChanged) next.objects = prev.objects;
  if (!usersChanged) next.users = prev.users;
  if (!flagsChanged) next.flags = prev.flags;
  if (!objectChanged && !usersChanged && !flagsChanged && source === v.source &&
    tick === v.tick && prev.gameTime === next.gameTime && prev.visual === next.visual && same(prev.info, next.info)) return prev;
  return {...next, version: {
    source, tick, connGen: v.connGen, confirmedEmpty: !!source && !Object.keys(next.objects).length,
    objectRev: v.objectRev + Number(objectChanged),
    usersRev: v.usersRev + Number(usersChanged),
    flagsRev: v.flagsRev + Number(flagsChanged),
    clockRev: v.clockRev + Number(prev.gameTime !== next.gameTime),
  }};
}

// Before a full subscription snapshot only comparable server ticks can order deltas.
// Never derive ordering from the clock estimate or from HTTP completion time.
export class PendingRoomPatches {
  private items: Delta[] = [];
  private bytes = 0;
  private start = 0;

  clear() {
    this.items = [];
    this.bytes = 0;
    this.start = 0;
  }

  add(delta: Delta, now: number) {
    if (!this.items.length) this.start = now;
    const bytes = estimateUtf8ByteLength(JSON.stringify(delta));
    if (this.items.length >= 32 || this.bytes + bytes > 256 * 1024 || now - this.start >= 2000) {
      this.clear();
      return false;
    }
    this.items.push(delta);
    this.bytes += bytes;
    return true;
  }

  drain(tick: number | null, now: number) {
    const items = this.items;
    const expired = now - this.start >= 2000;
    this.clear();
    if (tick === null || expired) return [];
    return items.filter(item => typeof item.gameTime === 'number' && item.gameTime > tick);
  }
}
