import {
  beginTransition, sameRoom, stepTransition, type FrameRevision,
} from '../core/room-transition.ts';
import {canReveal, coreObjectsReady, wallsReady, type DrawProof} from './room-draw-proof.ts';

type Metric = 'T_enter' | 'T_terrain' | 'T_objects_ready' | 'T_wall_ready' | 'T_draw' | 'T_reveal_complete';

export class RoomPresentation {
  readonly baseDrawn = new WeakSet<object>();
  private drawId = 0;
  private pausedAt?: number;
  private wallRev = 0;
  private wallBatch: unknown;
  private hasWalls = false;
  private proof: DrawProof | null = null;
  private transition?: ReturnType<typeof beginTransition>;
  revision: FrameRevision | null = null;
  metrics: Partial<Record<Metric, number>> = {};

  get phase() { return this.transition?.phase; }
  get opacity() { return this.transition?.opacity ?? 0; }

  setForeground(active: boolean) {
    if (!active) {
      this.pausedAt ??= performance.now();
    } else if (this.pausedAt !== undefined) {
      if (this.transition) this.transition.start += performance.now() - this.pausedAt;
      this.pausedAt = undefined;
    }
  }

  clear() {
    this.revision = null;
    this.proof = null;
    this.transition = undefined;
    this.metrics = {T_enter: performance.now()};
    this.wallBatch = null;
    this.hasWalls = false;
  }

  apply(rev: FrameRevision, terrain: any, hasWalls: boolean) {
    const now = performance.now();
    if (!this.transition || !sameRoom(this.transition, rev)) {
      this.transition = beginTransition(rev, now);
      this.metrics.T_enter ??= now;
    }
    if (rev.terrainRev) this.metrics.T_terrain ??= now;
    if (rev.objectRev) this.metrics.T_objects_ready ??= now;
    this.revision = {...rev, wallRev: this.wallRev};
    this.hasWalls = hasWalls;
    this.syncWalls(terrain);
    if (rev.terrainRev && rev.objectRev) {
      this.transition = stepTransition(this.transition, rev, 'applied', now);
    }
  }

  syncWalls(terrain: any) {
    if (!this.revision || !this.transition || this.wallBatch === terrain?.wallObjects) return;
    this.wallBatch = terrain?.wallObjects;
    this.revision.wallRev = ++this.wallRev;
    if (this.phase === 'ready_to_reveal') {
      this.transition = stepTransition(this.transition, this.revision, 'invalidate', performance.now());
    }
  }

  lock(renderer: any, objects: Record<string, any>[]): DrawProof | null {
    const terrain = renderer.app.stage.terrainObjects;
    this.syncWalls(terrain);
    if (!this.revision || this.phase !== 'drawing_hidden' ||
        !wallsReady(terrain, this.hasWalls, this.baseDrawn)) return null;
    this.metrics.T_wall_ready ??= performance.now();
    if (!coreObjectsReady(renderer.world, objects)) return null;
    return {...this.revision, drawId: ++this.drawId};
  }

  complete(proof: DrawProof) {
    if (!this.transition || !canReveal(this.revision, proof)) return;
    this.proof = proof;
    this.metrics.T_draw ??= performance.now();
    this.transition = stepTransition(this.transition, proof, 'drawn', performance.now());
  }

  exit() {
    if (this.transition) this.transition = stepTransition(this.transition, this.transition, 'exit', performance.now());
  }

  advance(single: boolean, reduced: boolean) {
    if (this.pausedAt !== undefined || !this.transition || !this.proof || !this.revision ||
        this.phase === 'live') return;
    const now = performance.now();
    const ready = this.phase === 'ready_to_reveal';
    this.transition = stepTransition(this.transition, this.revision, 'frame', now, single || reduced);
    if (this.transition.phase === 'live') this.metrics.T_reveal_complete ??= now;
    return ready ? this.proof : undefined;
  }
}
