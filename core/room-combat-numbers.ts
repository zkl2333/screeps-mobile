import type {LiveRoomObject} from './live-room-state.ts';

export type CombatNumberKind = 'damage' | 'heal' | 'structureDamage';

export interface RoomCombatNumber {
  id: string;
  x: number;
  y: number;
  kind: CombatNumberKind;
  /** Negative for damage / structureDamage (e.g. -84), positive for heal (e.g. +516). */
  amount: number;
  /** Stacking slot within the same tile (0 = primary, 1+ = stacked above). */
  slot: number;
  /** True only when a creep/powerCreep was conservatively attributed as killed on this tick. */
  isKill?: boolean;
}

export type CombatObjectsInput =
  | Record<string, LiveRoomObject>
  | ReadonlyArray<LiveRoomObject>;

export interface ComputeRoomCombatNumbersParams {
  prevObjects: CombatObjectsInput | null | undefined;
  currObjects: CombatObjectsInput | null | undefined;
  prevTick: number | null | undefined;
  currTick: number | null | undefined;
}

const HEAL_BOOST_MULTIPLIERS: Record<string, number> = {
  LO: 2,
  LHO2: 3,
  XLHO2: 4,
};

const PWR_DISRUPT_TOWER = 13;
const PWR_OPERATE_TOWER = 14;

const CREEP_HEAL_POWER = 12;
const CREEP_RANGED_HEAL_POWER = 4;

const TOWER_HEAL_FULL = 400;
const TOWER_HEAL_MIN = 100;
const TOWER_OPTIMAL_RANGE = 5;
const TOWER_FALLOFF_RANGE = 20;

const RANGED_MASS_ATTACK_RANGE = 3;

function isValidCoord(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isActionTarget(value: unknown): value is {x: number; y: number} {
  if (!value || typeof value !== 'object') return false;
  const v = value as {x?: unknown; y?: unknown};
  return isValidCoord(v.x) && isValidCoord(v.y);
}

function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

function chebyshevDistance(x1: number, y1: number, x2: number, y2: number): number {
  return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
}

function normalizeObjectsMap(
  input: CombatObjectsInput | null | undefined,
): Map<string, LiveRoomObject> {
  const map = new Map<string, LiveRoomObject>();
  if (!input) return map;

  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const obj = input[i];
      if (!obj || typeof obj !== 'object') continue;
      if (!isValidCoord(obj.x) || !isValidCoord(obj.y)) continue;
      const id =
        typeof obj._id === 'string' && obj._id
          ? obj._id
          : `${obj.type ?? 'obj'}:${obj.x},${obj.y}:${i}`;
      map.set(id, obj);
    }
    return map;
  }

  if (typeof input === 'object') {
    for (const [key, obj] of Object.entries(input)) {
      if (!obj || typeof obj !== 'object') continue;
      if (!isValidCoord(obj.x) || !isValidCoord(obj.y)) continue;
      const id = typeof obj._id === 'string' && obj._id ? obj._id : key;
      map.set(id, obj);
    }
  }
  return map;
}

function isCreepLike(obj: LiveRoomObject): boolean {
  return obj.type === 'creep' || obj.type === 'powerCreep';
}

function getFiniteHits(obj: LiveRoomObject): number | null {
  return typeof obj.hits === 'number' && Number.isFinite(obj.hits) ? obj.hits : null;
}

function computeCreepHealPower(
  body: LiveRoomObject['body'],
  powerPerPart: number,
): number {
  if (!Array.isArray(body) || body.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < body.length; i++) {
    const part = body[i];
    if (!part || part.type !== 'heal') continue;
    if (typeof part.hits !== 'number' || !Number.isFinite(part.hits) || part.hits <= 0) {
      continue;
    }
    const boost = typeof part.boost === 'string' ? part.boost : '';
    const mult = HEAL_BOOST_MULTIPLIERS[boost] ?? 1;
    total += powerPerPart * mult;
  }
  return total;
}

function getTowerEffectMultiplier(
  tower: LiveRoomObject,
  currTick: number,
): number {
  const rawEffects = tower.effects;
  if (!rawEffects || typeof rawEffects !== 'object') return 1;

  const list = Array.isArray(rawEffects) ? rawEffects : Object.values(rawEffects);
  let mult = 1;
  for (let i = 0; i < list.length; i++) {
    const eff = list[i];
    if (!eff || typeof eff !== 'object') continue;
    const endTime = eff.endTime;
    if (typeof endTime === 'number' && Number.isFinite(endTime) && endTime < currTick) {
      continue;
    }
    const powerId =
      typeof eff.power === 'number'
        ? eff.power
        : typeof eff.effect === 'number'
          ? eff.effect
          : null;
    if (powerId === null) continue;
    const level =
      typeof eff.level === 'number' && Number.isFinite(eff.level) && eff.level > 0
        ? eff.level
        : 0;
    if (level <= 0) continue;
    if (powerId === PWR_OPERATE_TOWER) {
      mult *= 1 + 0.1 * level;
    } else if (powerId === PWR_DISRUPT_TOWER) {
      mult *= Math.max(0, 1 - 0.1 * level);
    }
  }
  return mult;
}

function computeTowerHealAmount(
  towerPrev: LiveRoomObject,
  targetX: number,
  targetY: number,
  currTick: number,
): number {
  const dist = chebyshevDistance(towerPrev.x, towerPrev.y, targetX, targetY);
  let base = TOWER_HEAL_FULL;
  if (dist >= TOWER_FALLOFF_RANGE) {
    base = TOWER_HEAL_MIN;
  } else if (dist > TOWER_OPTIMAL_RANGE) {
    const ratio =
      (dist - TOWER_OPTIMAL_RANGE) / (TOWER_FALLOFF_RANGE - TOWER_OPTIMAL_RANGE);
    base = TOWER_HEAL_FULL - ratio * (TOWER_HEAL_FULL - TOWER_HEAL_MIN);
  }
  return base * getTowerEffectMultiplier(towerPrev, currTick);
}

function addHealAtTile(map: Map<string, number>, x: number, y: number, amount: number): void {
  if (!(amount > 0)) return;
  const key = tileKey(x, y);
  map.set(key, (map.get(key) ?? 0) + amount);
}

/**
 * Computes per-tick floating combat/heal net numbers between two consecutive room snapshots.
 *
 * Pure function with zero DOM / React Native dependencies.
 * Strictly requires `currTick - prevTick === 1` so room switches, first frames,
 * and reconnect tick jumps never turn multi-tick HP loss into fake single-tick spikes.
 */
export function computeRoomCombatNumbers(
  params: ComputeRoomCombatNumbersParams,
): RoomCombatNumber[] {
  const {prevObjects, currObjects, prevTick, currTick} = params;
  if (
    typeof prevTick !== 'number' ||
    typeof currTick !== 'number' ||
    !Number.isFinite(prevTick) ||
    !Number.isFinite(currTick) ||
    currTick - prevTick !== 1
  ) {
    return [];
  }
  if (!prevObjects || !currObjects) {
    return [];
  }

  const prevMap = normalizeObjectsMap(prevObjects);
  const currMap = normalizeObjectsMap(currObjects);
  if (prevMap.size === 0) {
    return [];
  }

  const healByPrevTile = new Map<string, number>();
  const creepAttackedPrevTiles = new Set<string>();
  const structureAttackedPrevTiles = new Set<string>();
  const massAttackedIds = new Set<string>();

  // Index prev objects by user for fast rangedMassAttack lookup
  const massAttackShooters: Array<{x: number; y: number; user: string}> = [];

  // Pass 1: Collect action intents from `currObjects`, resolving coordinates against `prevObjects`
  // because Screeps executes combat/heal intents before movement.
  for (const [id, curr] of currMap.entries()) {
    const actionLog = curr.actionLog;
    if (!actionLog || typeof actionLog !== 'object') continue;

    // Ignore spawn's `healed` / renewCreep completely.
    if (curr.type === 'spawn') continue;

    const actorPrev = prevMap.get(id);

    if (curr.type === 'creep') {
      const bodyForIntent = actorPrev?.body ?? curr.body;

      if (isActionTarget(actionLog.heal)) {
        const amount = computeCreepHealPower(bodyForIntent, CREEP_HEAL_POWER);
        addHealAtTile(healByPrevTile, actionLog.heal.x, actionLog.heal.y, amount);
      }
      if (isActionTarget(actionLog.rangedHeal)) {
        const amount = computeCreepHealPower(bodyForIntent, CREEP_RANGED_HEAL_POWER);
        addHealAtTile(healByPrevTile, actionLog.rangedHeal.x, actionLog.rangedHeal.y, amount);
      }
      if (isActionTarget(actionLog.attack)) {
        const key = tileKey(actionLog.attack.x, actionLog.attack.y);
        creepAttackedPrevTiles.add(key);
        structureAttackedPrevTiles.add(key);
      }
      if (isActionTarget(actionLog.rangedAttack)) {
        const key = tileKey(actionLog.rangedAttack.x, actionLog.rangedAttack.y);
        creepAttackedPrevTiles.add(key);
        structureAttackedPrevTiles.add(key);
      }
      if (isActionTarget(actionLog.dismantle)) {
        structureAttackedPrevTiles.add(tileKey(actionLog.dismantle.x, actionLog.dismantle.y));
      }
      if (actionLog.rangedMassAttack && actorPrev && typeof actorPrev.user === 'string' && actorPrev.user) {
        massAttackShooters.push({
          x: actorPrev.x,
          y: actorPrev.y,
          user: actorPrev.user,
        });
      }
    } else if (curr.type === 'tower') {
      if (isActionTarget(actionLog.attack)) {
        const key = tileKey(actionLog.attack.x, actionLog.attack.y);
        creepAttackedPrevTiles.add(key);
        structureAttackedPrevTiles.add(key);
      }
      if (isActionTarget(actionLog.heal) && actorPrev) {
        const towerForEffects: LiveRoomObject =
          actorPrev.effects !== undefined ? actorPrev : curr;
        const amount = computeTowerHealAmount(
          {...actorPrev, effects: towerForEffects.effects},
          actionLog.heal.x,
          actionLog.heal.y,
          currTick,
        );
        addHealAtTile(healByPrevTile, actionLog.heal.x, actionLog.heal.y, amount);
      }
    }
  }

  // Mark hostile objects within Chebyshev distance <= 3 of any rangedMassAttack emitter's prev coord
  if (massAttackShooters.length > 0) {
    for (const [id, prev] of prevMap.entries()) {
      if (typeof prev.user !== 'string' || !prev.user) continue;
      for (let i = 0; i < massAttackShooters.length; i++) {
        const shooter = massAttackShooters[i];
        if (prev.user === shooter.user) continue;
        if (chebyshevDistance(prev.x, prev.y, shooter.x, shooter.y) <= RANGED_MASS_ATTACK_RANGE) {
          massAttackedIds.add(id);
          break;
        }
      }
    }
  }

  // Pass 2: Evaluate HP deltas and tanked-heal events
  const rawItems: Array<Omit<RoomCombatNumber, 'slot'>> = [];

  for (const [id, prev] of prevMap.entries()) {
    const prevHits = getFiniteHits(prev);
    if (prevHits === null) continue;

    const prevKey = tileKey(prev.x, prev.y);
    const curr = currMap.get(id);

    if (isCreepLike(prev)) {
      const wasAttacked =
        creepAttackedPrevTiles.has(prevKey) || massAttackedIds.has(id);

      if (curr) {
        const currHits = getFiniteHits(curr);
        if (currHits === null) continue;
        const net = Math.round(currHits - prevHits);
        if (net < 0) {
          rawItems.push({
            id: `${id}:dmg`,
            x: curr.x,
            y: curr.y,
            kind: 'damage',
            amount: net,
          });
        } else if (net > 0) {
          rawItems.push({
            id: `${id}:heal`,
            x: curr.x,
            y: curr.y,
            kind: 'heal',
            amount: net,
          });
        } else {
          const healSum = healByPrevTile.get(prevKey) ?? 0;
          if (healSum > 0 && wasAttacked) {
            rawItems.push({
              id: `${id}:heal`,
              x: curr.x,
              y: curr.y,
              kind: 'heal',
              amount: Math.round(healSum),
            });
          }
        }
      } else if (prevHits > 0 && wasAttacked) {
        // Conservative kill check: ignore TTL expiry, room exits, suicide, and recycling.
        rawItems.push({
          id: `${id}:kill`,
          x: prev.x,
          y: prev.y,
          kind: 'damage',
          amount: -Math.round(prevHits),
          isKill: true,
        });
      }
    } else {
      // Structures / walls / ramparts: strictly require explicit attack/dismantle intent
      // to suppress natural decay and routine peaceful repairs.
      const wasStructureAttacked =
        structureAttackedPrevTiles.has(prevKey) || massAttackedIds.has(id);
      if (!wasStructureAttacked) continue;

      if (curr) {
        const currHits = getFiniteHits(curr);
        if (currHits === null) continue;
        const net = Math.round(currHits - prevHits);
        if (net < 0) {
          rawItems.push({
            id: `${id}:sdmg`,
            x: curr.x,
            y: curr.y,
            kind: 'structureDamage',
            amount: net,
          });
        }
      } else if (prevHits > 0) {
        rawItems.push({
          id: `${id}:sdestroy`,
          x: prev.x,
          y: prev.y,
          kind: 'structureDamage',
          amount: -Math.round(prevHits),
        });
      }
    }
  }

  if (rawItems.length === 0) {
    return [];
  }

  // Deterministic ordering & per-tile slot stacking (creep events at slot 0, structure damage stacked above)
  const kindOrder: Record<CombatNumberKind, number> = {
    damage: 0,
    heal: 1,
    structureDamage: 2,
  };
  rawItems.sort((a, b) => {
    if (a.y !== b.y) return a.y - b.y;
    if (a.x !== b.x) return a.x - b.x;
    const ka = kindOrder[a.kind];
    const kb = kindOrder[b.kind];
    if (ka !== kb) return ka - kb;
    return a.id.localeCompare(b.id);
  });

  const slotCounts = new Map<string, number>();
  const result: RoomCombatNumber[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    const key = tileKey(item.x, item.y);
    const slot = slotCounts.get(key) ?? 0;
    slotCounts.set(key, slot + 1);
    result.push({...item, slot});
  }

  return result;
}
