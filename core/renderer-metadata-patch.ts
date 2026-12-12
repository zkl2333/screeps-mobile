import {DEFAULT_TICK_DURATION_SECONDS} from './room-tick-duration.ts';

const CREEP_ENERGY_RADIUS = 20;
const CREEP_RESOURCE_COLORS = new Set<number>([0xffffff, 0xf41f33, 0xffe56d]);

function isNotNpc(params: any): boolean {
  const user = params?.state?.user;
  return user !== '3' && user !== '2';
}

export function computeCreepResourcesTotalScale(params: {
  state?: {store?: Record<string, unknown>; storeCapacity?: unknown};
  calcs?: {resourcesTotal?: unknown};
}): number {
  const store = params?.state?.store ?? {};
  const energy = Math.max(0, Number(store.energy) || 0);
  const power = Math.max(0, Number(store.power) || 0);
  const total = Math.max(0, Number(params?.calcs?.resourcesTotal) || 0);
  const cap = Math.max(Number(params?.state?.storeCapacity) || 0, total);
  if (cap <= 0) return 0;
  // Only show the white non-energy/non-power circle when other minerals are actually carried
  // so pure-energy creeps never expose a white fringe behind the yellow energy circle.
  if (total <= energy + power) return 0;
  return Math.min(1, total / cap);
}

export function computeCreepPowerScale(params: {
  state?: {store?: Record<string, unknown>; storeCapacity?: unknown};
  calcs?: {resourcesTotal?: unknown};
}): number {
  const store = params?.state?.store ?? {};
  const energy = Math.max(0, Number(store.energy) || 0);
  const power = Math.max(0, Number(store.power) || 0);
  const total = Math.max(0, Number(params?.calcs?.resourcesTotal) || 0);
  const cap = Math.max(Number(params?.state?.storeCapacity) || 0, total);
  if (cap <= 0 || power <= 0) return 0;
  return Math.min(1, (energy + power) / cap);
}

export function computeCreepEnergyScale(params: {
  state?: {store?: Record<string, unknown>; storeCapacity?: unknown};
  calcs?: {resourcesTotal?: unknown};
}): number {
  const store = params?.state?.store ?? {};
  const energy = Math.max(0, Number(store.energy) || 0);
  const total = Math.max(0, Number(params?.calcs?.resourcesTotal) || 0);
  const cap = Math.max(Number(params?.state?.storeCapacity) || 0, total);
  if (cap <= 0 || energy <= 0) return 0;
  return Math.min(1, energy / cap);
}

function createPersistentCreepResourceProcessors(): Array<Record<string, unknown>> {
  const specs: Array<{id: string; color: number; calcId: string}> = [
    {id: 'creepOtherResourceCircle', color: 0xffffff, calcId: 'resourcesTotalScale'},
    {id: 'creepPowerCircle', color: 0xf41f33, calcId: 'powerScale'},
    {id: 'creepEnergyCircle', color: 0xffe56d, calcId: 'energyScale'},
  ];

  const out: Array<Record<string, unknown>> = [];
  for (const spec of specs) {
    out.push({
      id: spec.id,
      type: 'circle',
      once: true,
      when: isNotNpc,
      payload: {
        id: spec.id,
        parentId: 'mainContainer',
        radius: CREEP_ENERGY_RADIUS,
        color: spec.color,
        scale: {
          x: {$calc: spec.calcId},
          y: {$calc: spec.calcId},
        },
      },
    });
    out.push({
      type: 'runAction',
      props: [spec.calcId],
      when: isNotNpc,
      payload: {
        id: spec.id,
      },
      actions: [
        {
          action: 'Ease',
          params: [
            {
              action: 'ScaleTo',
              params: [
                {$calc: spec.calcId},
                {$calc: spec.calcId},
                {$processorParam: 'tickDuration'},
              ],
            },
            'EASE_IN_OUT_QUAD',
          ],
        },
      ],
    });
  }
  return out;
}

function isStaticCreepResourceCircleProcessor(processor: any): boolean {
  if (!processor || processor.type !== 'circle') return false;
  if (processor.once) return false;
  const payload = processor.payload;
  if (!payload || payload.parentId !== 'mainContainer') return false;
  return typeof payload.color === 'number' && CREEP_RESOURCE_COLORS.has(payload.color);
}

/**
 * Idempotently upgrades `@screeps/renderer-metadata` creep central resource circles
 * from static destroy/recreate circles into persistent scaled circles driven by
 * `ScaleTo` ease actions, matching spawn/extension/link smooth energy animations.
 *
 * Must be called BEFORE `GameRenderer.compileMetadata(metadata)`.
 */
export function patchCreepMetadataForSmoothResourceTween(metadata: any): boolean {
  const creep = metadata?.objects?.creep;
  if (!creep || !Array.isArray(creep.calculations) || !Array.isArray(creep.processors)) {
    return false;
  }
  if (creep.__screepsSmoothResourceTweenPatched) {
    return false;
  }

  const calcDefs = [
    {
      id: 'resourcesTotalScale',
      props: ['store', 'storeCapacity', 'resourcesTotal'],
      func: computeCreepResourcesTotalScale,
    },
    {
      id: 'powerScale',
      props: ['store', 'storeCapacity', 'resourcesTotal'],
      func: computeCreepPowerScale,
    },
    {
      id: 'energyScale',
      props: ['store', 'storeCapacity', 'resourcesTotal'],
      func: computeCreepEnergyScale,
    },
  ];

  const existingCalcIds = new Set(creep.calculations.map((c: any) => c?.id).filter(Boolean));
  for (const def of calcDefs) {
    if (!existingCalcIds.has(def.id)) {
      creep.calculations.push(def);
    }
  }

  const firstStaticIdx = creep.processors.findIndex(isStaticCreepResourceCircleProcessor);
  const persistentProcessors = createPersistentCreepResourceProcessors();

  if (firstStaticIdx >= 0) {
    const filtered: any[] = [];
    let inserted = false;
    for (let i = 0; i < creep.processors.length; i++) {
      const proc = creep.processors[i];
      if (isStaticCreepResourceCircleProcessor(proc)) {
        if (!inserted) {
          filtered.push(...persistentProcessors);
          inserted = true;
        }
        continue;
      }
      filtered.push(proc);
    }
    creep.processors = filtered;
  } else {
    // Fallback: insert right after userBadge if upstream shape ever shifts
    const badgeIdx = creep.processors.reduce(
      (last: number, p: any, idx: number) => (p?.type === 'userBadge' ? idx : last),
      -1,
    );
    const insertAt = badgeIdx >= 0 ? badgeIdx + 1 : creep.processors.length;
    creep.processors.splice(insertAt, 0, ...persistentProcessors);
  }

  creep.__screepsSmoothResourceTweenPatched = true;
  return true;
}

/**
 * Idempotently patches `flag` name text processor so toggling `gameData.showFlagsNames`
 * takes effect immediately on existing flags without requiring `color` to change, and
 * guards creep/powerCreep `displayName` against missing user records.
 */
export function patchMetadataForDynamicDisplayOptions(metadata: any): boolean {
  let patched = false;

  const flag = metadata?.objects?.flag;
  if (flag && Array.isArray(flag.processors) && !flag.__screepsDynamicFlagNamePatched) {
    for (const proc of flag.processors) {
      if (proc && proc.type === 'text' && Array.isArray(proc.props)) {
        proc.props = '*';
        patched = true;
      }
    }
    flag.__screepsDynamicFlagNamePatched = true;
  }

  for (const type of ['creep', 'powerCreep']) {
    const objMeta = metadata?.objects?.[type];
    if (!objMeta || !Array.isArray(objMeta.calculations) || objMeta.__screepsSafeDisplayNamePatched) {
      continue;
    }
    const displayNameCalc = objMeta.calculations.find((c: any) => c?.id === 'displayName');
    if (displayNameCalc) {
      displayNameCalc.func = ({
        calcs: {isOwner} = {} as any,
        state: {name, user} = {} as any,
        stateExtra: {users = {}} = {} as any,
      }: any) => {
        if (isOwner) return name || '';
        const ownerRecord = user !== undefined ? users[user] : undefined;
        return ownerRecord?.username || name || '';
      };
      patched = true;
    }
    objMeta.__screepsSafeDisplayNamePatched = true;
  }

  return patched;
}

export const SPAWN_ARC_START_ANGLE = -Math.PI / 2;
const SPAWN_ARC_FULL_CIRCLE_EPSILON = 0.9999;
const SPAWN_ARC_MIN_RATIO = 0.0001;

/**
 * Computes a safe clockwise end angle in `[-Math.PI / 2, 3 * Math.PI / 2)` for a
 * spawning `spawn`'s progress arc. Prevents negative-angle wraparound in PixiJS
 * `Graphics.arc(..., false)` when Frame #1 omits `gameTime` (0) or when
 * `spawnTime - gameTime > needTime` on the initial spawning tick.
 */
export function computeSafeSpawnSpawningAngle(params: {
  state?: {spawning?: {needTime?: unknown; spawnTime?: unknown} | null};
  stateExtra?: {gameTime?: unknown};
}): number {
  const spawning = params?.state?.spawning;
  if (!spawning || typeof spawning !== 'object') {
    return SPAWN_ARC_START_ANGLE;
  }

  const needTime = Number(spawning.needTime);
  const gameTime = Number(params?.stateExtra?.gameTime);
  const spawnTime = Number(spawning.spawnTime);

  if (!(needTime > 0) || !(gameTime > 0) || !Number.isFinite(spawnTime)) {
    return SPAWN_ARC_START_ANGLE;
  }

  const remaining = spawnTime - gameTime;
  const rawRatio = (needTime - remaining) / needTime;
  const ratio = Math.max(0, Math.min(1, rawRatio));

  if (ratio <= SPAWN_ARC_MIN_RATIO) {
    return SPAWN_ARC_START_ANGLE;
  }
  if (ratio >= 1) {
    return SPAWN_ARC_START_ANGLE + Math.PI * 2 * SPAWN_ARC_FULL_CIRCLE_EPSILON;
  }
  return SPAWN_ARC_START_ANGLE + Math.PI * 2 * ratio;
}

/**
 * Idempotently patches `@screeps/renderer-metadata`'s `spawn` definition so:
 * 1. `spawningAngle` never returns a negative sweep `< -Math.PI / 2` (which causes
 *    PixiJS `Graphics.arc` to wrap clockwise and paint a glowing white solid disc).
 * 2. The 100x100 `lighting` glow sprite processor sets `once: true` (matching
 *    `extension` and `tower`) so energy transitions never re-stack glow containers.
 *
 * Must be called BEFORE `GameRenderer.compileMetadata(metadata)`.
 */
export function patchSpawnMetadataForSafeSpawningAndLighting(metadata: any): boolean {
  const spawn = metadata?.objects?.spawn;
  if (!spawn || (!Array.isArray(spawn.calculations) && !Array.isArray(spawn.processors))) {
    return false;
  }
  if (spawn.__screepsSafeSpawnPatched) {
    return false;
  }

  let patched = false;

  if (Array.isArray(spawn.calculations)) {
    const angleCalc = spawn.calculations.find((c: any) => c?.id === 'spawningAngle');
    if (angleCalc) {
      angleCalc.func = computeSafeSpawnSpawningAngle;
      patched = true;
    }
  }

  if (Array.isArray(spawn.processors)) {
    for (const proc of spawn.processors) {
      if (
        proc &&
        proc.layer === 'lighting' &&
        proc.payload?.texture === 'glow' &&
        !proc.once
      ) {
        proc.once = true;
        patched = true;
      }
    }
  }

  spawn.__screepsSafeSpawnPatched = true;
  return patched;
}

export const INVADER_CORE_MAX_TTL = 75_000;

/**
 * Computes a safe `ttl` value in `[0, 75_000]` quantized to 100-tick steps for
 * `invaderCore`'s `siteProgress` decay disc (`progressTotal: 75_000`).
 * Returns `0` when `decayTime` is missing/non-finite or when `gameTime <= 0`
 * (e.g. Frame #1 before gameTime arrives), preventing oversized/negative arcs.
 */
export function computeSafeInvaderCoreTtl(params: {
  state?: {decayTime?: unknown};
  stateExtra?: {gameTime?: unknown};
}): number {
  const rawDecay = params?.state?.decayTime;
  if (rawDecay === null || rawDecay === undefined || rawDecay === '') {
    return 0;
  }
  const decayTime = Number(rawDecay);
  const gameTime = Number(params?.stateExtra?.gameTime);
  if (!Number.isFinite(decayTime) || !(gameTime > 0)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(INVADER_CORE_MAX_TTL, decayTime - gameTime));
  return 100 * Math.floor(clamped / 100);
}

/**
 * Idempotently patches `@screeps/renderer-metadata`'s `invaderCore` definition so:
 * 1. `spawningAngle` uses `computeSafeSpawnSpawningAngle` (preventing negative wraparound).
 * 2. `ttl` uses `computeSafeInvaderCoreTtl` (preventing missing/oversized `siteProgress` arcs).
 *
 * Must be called BEFORE `GameRenderer.compileMetadata(metadata)`.
 */
export function patchInvaderCoreMetadataForSafeTimers(metadata: any): boolean {
  const invaderCore = metadata?.objects?.invaderCore;
  if (!invaderCore || !Array.isArray(invaderCore.calculations)) {
    return false;
  }
  if (invaderCore.__screepsSafeInvaderCorePatched) {
    return false;
  }

  let patched = false;

  const angleCalc = invaderCore.calculations.find((c: any) => c?.id === 'spawningAngle');
  if (angleCalc) {
    angleCalc.func = computeSafeSpawnSpawningAngle;
    patched = true;
  }

  const ttlCalc = invaderCore.calculations.find((c: any) => c?.id === 'ttl');
  if (ttlCalc) {
    ttlCalc.func = computeSafeInvaderCoreTtl;
    patched = true;
  }

  invaderCore.__screepsSafeInvaderCorePatched = true;
  return patched;
}

export function computePowerBankPulseDuration(
  tickDuration: number | undefined,
  ratio: number,
  baselineSeconds = DEFAULT_TICK_DURATION_SECONDS,
): number {
  if (tickDuration !== undefined && Number.isFinite(tickDuration) && tickDuration > 0) {
    return tickDuration * ratio;
  }
  const fallback = Number.isFinite(baselineSeconds) && baselineSeconds > 0
    ? baselineSeconds : DEFAULT_TICK_DURATION_SECONDS;
  return fallback * ratio;
}

// The once-only draw processor captures durations at creation, often on a zero-duration room reset.
// Action parameters are evaluated by parseExpression(stateParams) when the action is created.
export function patchPowerBankMetadataForSafePulseDuration(
  metadata: any,
  {baselineSeconds}: {baselineSeconds?: number} = {},
): boolean {
  const bank = metadata?.objects?.powerBank;
  if (!Array.isArray(bank?.processors) || bank.__screepsSafePulsePatched) return false;

  const draw = bank.processors.find((p: any) =>
    p?.type === 'draw' && p.once === true && p.payload?.id === 'static');
  const repeat = draw?.actions?.[0];
  const spawn = repeat?.params?.[0];
  const sequences = spawn?.params?.[0];
  if (repeat?.action !== 'Repeat' || spawn?.action !== 'Spawn' ||
      !Array.isArray(sequences) || sequences.length !== 2) return false;

  // Validate both branches before mutating either one. Preserve the metadata's original ratios.
  const durations: {params: any[]; ratio: number}[] = [];
  for (const [index, sequence] of sequences.entries()) {
    const steps = sequence?.params?.[0];
    const scale = index === 0;
    if (sequence?.action !== 'Sequence' || !Array.isArray(steps) ||
        steps.length !== (scale ? 2 : 3)) return false;
    for (const step of steps) {
      const params = step?.params;
      if (step?.action !== (scale ? 'ScaleTo' : 'TintTo') || !Array.isArray(params) ||
          params.length !== (scale ? 3 : 2)) return false;
      const duration = params[params.length - 1];
      if (duration?.$processorParam !== 'tickDuration' ||
          !Number.isFinite(duration.koef) || duration.koef <= 0) return false;
      durations.push({params, ratio: duration.koef});
    }
  }
  for (const {params, ratio} of durations) {
    params[params.length - 1] = ({tickDuration}: {tickDuration?: number}) =>
      computePowerBankPulseDuration(tickDuration, ratio, baselineSeconds);
  }
  bank.__screepsSafePulsePatched = true;
  return true;
}
