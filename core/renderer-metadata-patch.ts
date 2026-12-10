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
