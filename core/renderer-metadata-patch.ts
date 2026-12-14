import {DEFAULT_TICK_DURATION_SECONDS} from './room-tick-duration.ts';

export function shouldShowCreepOtherResourceCircle(params?: {
  state?: {user?: string; store?: Record<string, unknown>};
  calcs?: {resourcesTotal?: unknown};
}): boolean {
  const {user, store} = params?.state ?? {};
  const total = params?.calcs?.resourcesTotal;
  if (user === '2' || user === '3' || !store || typeof total !== 'number' || !Number.isFinite(total)) {
    return false;
  }

  const {energy = 0, power = 0} = store;
  return typeof energy === 'number' && energy >= 0 &&
    typeof power === 'number' && power >= 0 && total > energy + power;
}

// Before compilation, change only visibility so all three circles redraw on store updates.
export function patchCreepMetadataForAccurateResourceOverlay(metadata: any): boolean {
  const creep = metadata?.objects?.creep;
  if (!Array.isArray(creep?.processors) || creep.__screepsAccurateResourceOverlayPatched) {
    return false;
  }

  const overlay = creep.processors.find((processor: any) =>
    processor?.type === 'circle' && !processor.once &&
    processor.payload?.parentId === 'mainContainer' && processor.payload.color === 0xffffff,
  );
  if (!overlay) return false;

  overlay.when = shouldShowCreepOtherResourceCircle;
  creep.__screepsAccurateResourceOverlayPatched = true;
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

/**
 * Evaluates whether a controller's safe mode is active while guarding against
 * `gameTime <= 0` (e.g. initial frames before tick sync) so expired historical
 * `safeMode` timestamps cannot falsely trigger safe-mode visual effects.
 */
export function isControllerSafeModeActive(params?: {
  state?: {safeMode?: unknown};
  stateExtra?: {gameTime?: unknown};
}): boolean {
  const safeMode = Number(params?.state?.safeMode);
  const gameTime = Number(params?.stateExtra?.gameTime);
  return (
    Number.isFinite(safeMode) &&
    safeMode > 0 &&
    Number.isFinite(gameTime) &&
    gameTime > 0 &&
    safeMode > gameTime
  );
}

/**
 * Idempotently patches controller safe-mode effect processors to require a
 * positive finite `gameTime` in `shouldRun` without altering original colors,
 * geometry, alpha, or animation timings.
 *
 * Must be called BEFORE `GameRenderer.compileMetadata(metadata)`.
 */
export function patchControllerMetadataForSafeMode(metadata: any): boolean {
  const controller = metadata?.objects?.controller;
  if (!Array.isArray(controller?.processors) || controller.__screepsSafeModeGuardPatched) {
    return false;
  }

  let patched = false;
  for (const proc of controller.processors) {
    if (!proc || typeof proc !== 'object') continue;
    const isSafeModeRing = proc.id === 'safeMode1';
    const isSafeModeRipple =
      proc.type === 'sprite' &&
      proc.layer === 'effects' &&
      proc.payload?.texture === 'glow' &&
      proc.payload?.tint === 16765312;
    if (isSafeModeRing || isSafeModeRipple) {
      proc.shouldRun = isControllerSafeModeActive;
      patched = true;
    }
  }

  if (patched) {
    controller.__screepsSafeModeGuardPatched = true;
  }
  return patched;
}
