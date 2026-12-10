import {isValidRoomName} from './screeps-routing.ts';

export interface SeamlessRoomNavigationInput {
  shard: string;
  roomName: string;
  enterLive?: boolean;
}

export interface PendingSeamlessNavigation {
  shard: string;
  roomName: string;
  enterLive: boolean;
  seq: number;
}

export function normalizeSeamlessRoomNavigation(
  input: SeamlessRoomNavigationInput,
  seq: number,
): PendingSeamlessNavigation | null {
  const shard = typeof input.shard === 'string' ? input.shard.trim() : '';
  const roomName = typeof input.roomName === 'string' ? input.roomName.trim().toUpperCase() : '';
  if (!shard || !isValidRoomName(roomName)) {
    return null;
  }
  return {
    shard,
    roomName,
    enterLive: input.enterLive ?? true,
    seq,
  };
}

export function shouldClearPendingNavigation(
  current: PendingSeamlessNavigation | null,
  seq?: number,
): boolean {
  if (!current) return false;
  if (seq === undefined) return true;
  return current.seq === seq;
}

export type SeamlessNavigationDispatchPlan =
  | {kind: 'noop'}
  | {kind: 'switch_shard'; targetShard: string; roomName: string; enterLive: boolean}
  | {kind: 'queue_until_ready'; targetShard: string; roomName: string; enterLive: boolean}
  | {kind: 'fit_live_now'; roomName: string}
  | {kind: 'focus_world_now'; roomName: string};

export function planSeamlessNavigationDispatch(params: {
  isFocused: boolean;
  worldReady: boolean;
  currentShard: string;
  pending: PendingSeamlessNavigation | null;
}): SeamlessNavigationDispatchPlan {
  const {isFocused, worldReady, currentShard, pending} = params;
  if (!isFocused || !pending) {
    return {kind: 'noop'};
  }
  if (pending.shard !== currentShard) {
    return {
      kind: 'switch_shard',
      targetShard: pending.shard,
      roomName: pending.roomName,
      enterLive: pending.enterLive,
    };
  }
  if (!worldReady) {
    return {
      kind: 'queue_until_ready',
      targetShard: pending.shard,
      roomName: pending.roomName,
      enterLive: pending.enterLive,
    };
  }
  return pending.enterLive
    ? {kind: 'fit_live_now', roomName: pending.roomName}
    : {kind: 'focus_world_now', roomName: pending.roomName};
}
