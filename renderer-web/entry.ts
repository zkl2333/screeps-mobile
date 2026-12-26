import {
  clampRoomDpr,
  isRoomDprCap,
  resolveRoomRenderLoopTarget,
  roomRenderMode,
  type RoomRenderMode,
  type RoomTargetFps,
} from '../core/room-render-policy.ts';
import {DecorationStage} from './decoration-stage.ts';
import {planFrame, sameRoom} from '../core/room-transition.ts';
import {observeDraw} from './room-draw-proof.ts';
import {RoomPresentation} from './room-presentation.ts';
import {
  buildOfficialTerrainObjects,
  DEFAULT_OFFICIAL_RENDERER_LAYERS,
  normalizeOfficialRendererLayerOptions,
  type OfficialRendererInboundMessage,
  type OfficialRendererLayerOptions,
  type OfficialRendererSetDecorationsPayload,
} from '../core/official-renderer-bridge.ts';
import type {NormalizedRoomDecorationItem} from '../core/room-decorations.ts';
import type {RoomCombatNumber} from '../core/room-combat-numbers.ts';
import {
  patchControllerMetadataForSafeMode,
  patchCreepMetadataForAccurateResourceOverlay,
  patchInvaderCoreMetadataForSafeTimers,
  patchMetadataForDynamicDisplayOptions,
  patchPowerBankMetadataForSafePulseDuration,
  patchSpawnMetadataForSafeSpawningAndLighting,
} from '../core/renderer-metadata-patch.ts';
import {resolveSeamlessFrameClockMode} from '../core/seamless-frame-sync.ts';
import {loadImageElement, rasterizeSvgToCanvas, RendererBadgeRegistry} from './badge-registry.ts';
import {
  buildVisibleWindowSignature,
  clampSeamlessCamera,
  computeClipPathInsets,
  computeFitRoomCamera,
  computePinchCamera,
  computeRoomScreenRect,
  computeSeamlessVisibleWindow,
  computeViewportCenterWorld,
  isRoomRectCoveringViewport,
  resolveSeamlessZoomFocus,
  SEAMLESS_DEFAULT_CELL_PX,
  SEAMLESS_LIVE_EXIT_CELL_PX,
  SEAMLESS_MAX_CELL_PX,
  SEAMLESS_MIN_CELL_PX,
  type SeamlessCamera,
  type SeamlessFocusChangeReason,
  type SeamlessInitWorldPayload,
  type SeamlessRoomScreenRect,
  type SeamlessUpdateWorldDataPayload,
  type SeamlessVisibleWindow,
  type SeamlessWorldCameraCommand,
} from '../core/seamless-map.ts';
import {parseRoomName} from '../core/world-coords.ts';
import {
  attachRoomGestures,
  clampCameraState,
  computeCameraBounds,
  type GestureController,
} from './gesture-controller.ts';
import {
  drawOverlayCanvas,
  type CameraState,
  type OverlayTileCoord,
  type RenderedCombatNumber,
} from './overlay-renderer.ts';
import {
  attachSeamlessGestures,
  type SeamlessCameraUpdateOptions,
  type SeamlessGestureController,
} from './seamless-gesture-controller.ts';
import {
  mergePendingSeamlessFrame,
  type PendingSeamlessFrame,
  type RendererUserRecord,
  type RoomFramePayload,
  type TerrainTileObject,
} from './seamless-pending-frame.ts';
import {
  cancelGameObjectDecorationActions,
  clearDecorationsContainerSafely,
  ensureWallMaskHidden,
  TerrainArtifactTracker,
  unlinkMaskSafely,
} from './terrain-cleanup.ts';
import {resolveWorldMapDpr, WorldMapRenderer} from './world-map-renderer.ts';

declare global {
  interface Window {
    PIXI?: any;
    GameRenderer?: any;
    RENDERER_METADATA?: any;
    __SCREEPS_VIEW_ID__?: number;
    __SCREEPS_HOST_MODE__?: 'singleRoom' | 'seamlessWorld';
    __SCREEPS_INLINE_RESOURCES__?: Record<string, string>;
    __SCREEPS_RECEIVE__?: (message: OfficialRendererInboundMessage) => void;
    __SCREEPS_DEBUG_STATE__?: () => Record<string, unknown>;
    ReactNativeWebView?: {
      postMessage: (data: string) => void;
    };
  }
}

type HostMode = 'singleRoom' | 'seamlessWorld';

const SCREEPS_CELL_SIZE = 100;
const SCREEPS_VIEW_BOX = 5000;
const WEBGL_PREWARM_DELAY_MS = 350;
const COMBAT_FLOAT_DURATION_MS = 1000;
const MAX_ACTIVE_COMBAT_NUMBERS = 80;

const ACTION_EFFECT_KEYS = [
  'attack',
  'attacked',
  'rangedAttack',
  'rangedMassAttack',
  'heal',
  'healed',
  'rangedHeal',
  'repair',
  'build',
  'harvest',
  'upgradeController',
  'transferEnergy',
  'reserveController',
  'attackController',
  'runReaction',
  'reverseReaction',
  'power',
];

function postToRN(msg: Record<string, unknown>): void {
  try {
    window.ReactNativeWebView?.postMessage(JSON.stringify({...msg, hostViewId: window.__SCREEPS_VIEW_ID__}));
  } catch {
    // ignore postMessage errors in standalone browser preview
  }
}

function detectInitialHostMode(): HostMode {
  if (window.__SCREEPS_HOST_MODE__ === 'seamlessWorld') {
    return 'seamlessWorld';
  }
  try {
    const params = new URLSearchParams(window.location.search || '');
    if (params.get('mode') === 'seamlessWorld') {
      return 'seamlessWorld';
    }
  } catch {
    // ignore URL parsing errors
  }
  return 'singleRoom';
}

class OfficialRoomHost {
  private viewportEl: HTMLElement;
  private worldCanvasEl: HTMLCanvasElement;
  private stageClipEl: HTMLElement;
  private stageHostEl: HTMLElement;
  private overlayCanvasEl: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;

  private mode: HostMode;
  private PIXI: any = null;
  private renderer: any = null;
  private terrainCleanup = new TerrainArtifactTracker();
  private gestures: GestureController | null = null;
  private seamlessGestures: SeamlessGestureController | null = null;
  private worldRenderer: WorldMapRenderer;

  private webglReady = false;
  private webglBootPromise: Promise<void> | null = null;
  private webglBootRequestedByLiveFocus = false;
  private webglPrewarmRafId: number | null = null;
  private webglPrewarmTimerId: ReturnType<typeof setTimeout> | null = null;
  private lastWebGLPrewarmError: string | null = null;
  private webglPaused = true;
  private paused = false;
  private renderLoopMode: RoomRenderMode = 'stopped';
  private targetFps: RoomTargetFps | null = null;
  private targetTickerMaxFPS: number | null = null;
  private pendingTextures = new WeakSet<object>();
  private textureDrawRaf: number | null = null;
  private failed = false;
  private destroyed = false;
  private pixiExtensionsRegistered = false;
  private resizeObserver: ResizeObserver | null = null;

  private viewportW = 375;
  private viewportH = 667;
  private camera: CameraState = {tilePx: 7, offsetX: 12, offsetY: 140};

  // Seamless world state
  private worldInitialized = false;
  private seamlessCamera: SeamlessCamera = {
    offsetX: 0,
    offsetY: 0,
    cellPx: SEAMLESS_DEFAULT_CELL_PX,
  };
  private focusedRoom: string | null = null;
  private liveStageReadyForFocusedRoom = false;
  private liveStageRenderedFrames = 0;
  private liveStageVisible = false;
  private inSyncSeamlessLiveTransform = false;
  private inBeforeWebGLRender = false;
  private pendingSeamlessFrame: PendingSeamlessFrame | null = null;
  private seamlessRenderRafId: number | null = null;
  private seamlessRenderDirty = false;
  private lastVisibleWindowSig = '';
  private lastSeamlessCameraNotifyAt = 0;
  private worldRenderCount = 0;
  private worldRenderSkippedCount = 0;
  private screenDrawCount = 0;
  private manualWebGLRenderCount = 0;

  // Shared live room state
  private activeRoomKey: string | null = null;
  private appliedTerrainSig: string | null = null;
  private lastTerrainObjects: TerrainTileObject[] = [];
  private currentUserId: string | null = null;
  private lastGameTime: number | null = null;
  private hasAppliedLiveObjects = false;
  private lightingMultiplyFilters: any[] | null = null;

  private layers: OfficialRendererLayerOptions = {
    ...DEFAULT_OFFICIAL_RENDERER_LAYERS,
  };
  private selectedTile: OverlayTileCoord | null = null;
  private combatNumbers: Array<RoomCombatNumber & {startedAt: number}> = [];
  private latestTickCombatNumbers: RoomCombatNumber[] = [];
  private combatStatic = false;
  private combatRafId: number | null = null;
  private combatLastDrawAt = 0;
  private latestVisualStr = '';
  private latestObjects: Array<Record<string, any>> = [];
  private latestUsers: Record<string, RendererUserRecord> = {};
  private activeDecorations: NormalizedRoomDecorationItem[] = [];
  private activeDecorationsRoomKey: string | null = null;
  private pendingSeamlessDecorations: {
    roomKey: string;
    decorations: NormalizedRoomDecorationItem[];
  } | null = null;
  private decorationStage = new DecorationStage();

  private readonly badgeRegistry = new RendererBadgeRegistry();
  private activeRoomServerUrl: string | null = null;
  private activeRoomAuthMode: string | null = null;

  private queuedSingleRoomMessages: OfficialRendererInboundMessage[] = [];
  private lastCameraNotifyAt = 0;
  private beforeRenderHookRegistered = false;
  private readonly presentation = new RoomPresentation();
  private readonly motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private unobserve?: () => void;
  private foreground = true;
  private focusId = 0;
  private focusTimer?: ReturnType<typeof setTimeout>;
  private leavingRoom: string | null = null;
  private preview?: HTMLCanvasElement;
  private previewRevision = -1;
  private stageInView = false;

  constructor() {
    const vp = document.getElementById('viewport');
    const worldCanvas = document.getElementById('world-canvas') as HTMLCanvasElement | null;
    const stageClip = document.getElementById('stage-clip');
    const stage = document.getElementById('stage-host');
    const overlay = document.getElementById('overlay-canvas') as HTMLCanvasElement | null;
    if (!vp || !worldCanvas || !stageClip || !stage || !overlay) {
      throw new Error('Missing renderer host DOM elements');
    }

    this.viewportEl = vp;
    this.worldCanvasEl = worldCanvas;
    this.stageClipEl = stageClip;
    this.stageHostEl = stage;
    this.overlayCanvasEl = overlay;
    this.overlayCtx = overlay.getContext('2d');
    this.mode = detectInitialHostMode();

    this.badgeRegistry.setOnPixiUpdated(() => {
      if (this.webglPaused) this.requestRoomDraw();
    });

    this.worldRenderer = new WorldMapRenderer({
      canvas: this.worldCanvasEl,
      resourceMap: window.__SCREEPS_INLINE_RESOURCES__,
      badgeRegistry: this.badgeRegistry,
      onAssetLoaded: () => this.scheduleSeamlessRender(),
      onTileImageError: (roomName, shard) => {
        postToRN({type: 'tileImageError', roomName, shard});
      },
    });

    this.measureViewport();
    const bounds = computeCameraBounds(this.viewportW, this.viewportH);
    this.camera = {
      tilePx: bounds.fitTilePx,
      offsetX: bounds.fitOffsetX,
      offsetY: bounds.fitOffsetY,
    };

    if (this.mode === 'singleRoom') {
      this.worldCanvasEl.style.display = 'none';
      this.stageClipEl.style.clipPath = 'none';
      this.stageClipEl.style.visibility = 'visible';
      this.attachSingleRoomGestureController();
    } else {
      this.worldCanvasEl.style.display = 'block';
      this.stageClipEl.style.clipPath = 'inset(50%)';
      this.stageClipEl.style.visibility = 'hidden';
      this.attachSeamlessGestureController();
    }

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('pagehide', this.handleUnload);
    window.addEventListener('beforeunload', this.handleUnload);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(this.viewportEl);
    }
  }

  private handleUnload = (): void => {
    this.destroy();
  };

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.syncMetrics();

    this.cancelPendingSeamlessRender();
    this.cancelWebGLPrewarm();
    this.stopCombatLoop();
    this.worldRenderer.destroy();

    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pagehide', this.handleUnload);
    window.removeEventListener('beforeunload', this.handleUnload);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.gestures) {
      this.gestures.destroy();
      this.gestures = null;
    }
    if (this.seamlessGestures) {
      this.seamlessGestures.destroy();
      this.seamlessGestures = null;
    }

    if (this.renderer?.app?.ticker && this.beforeRenderHookRegistered) {
      this.renderer.app.ticker.remove?.(this.handleBeforeWebGLRender);
      this.renderer.app.ticker.remove?.(this.handleAfterWebGLRender);
      this.beforeRenderHookRegistered = false;
    }
    this.unobserve?.();
    if (this.textureDrawRaf !== null) cancelAnimationFrame(this.textureDrawRaf);
    clearTimeout(this.focusTimer);
    this.preview?.remove();
    this.pauseLiveWebGL();
  }

  public getDebugState(): Record<string, unknown> {
    const stage = this.renderer?.app?.stage;
    const terrainObjects = stage?.terrainObjects;
    const wallObjectsCount = Array.isArray(terrainObjects?.wallObjects)
      ? terrainObjects.wallObjects.length
      : 0;
    const swampObjectsCount = Array.isArray(terrainObjects?.swampObjects)
      ? terrainObjects.swampObjects.length
      : 0;
    const rampartsCount =
      terrainObjects?.rampartsObjects && typeof terrainObjects.rampartsObjects === 'object'
        ? Object.keys(terrainObjects.rampartsObjects).length
        : 0;

    // Count full-room (5000x5000) sprite children on stage to detect any leaked wall/swamp overlays
    let fullRoomStageSprites = 0;
    const children = Array.isArray(stage?.children) ? stage.children : [];
    for (const child of children) {
      if (
        child &&
        'texture' in child &&
        Math.abs(Number(child.width) - SCREEPS_VIEW_BOX) <= 1 &&
        Math.abs(Number(child.height) - SCREEPS_VIEW_BOX) <= 1
      ) {
        fullRoomStageSprites += 1;
      }
    }

    return {
      mode: this.mode,
      worldInitialized: this.worldInitialized,
      shard: this.worldRenderer.shard,
      focusedRoom: this.focusedRoom,
      activeRoomKey: this.activeRoomKey,
      seamlessCamera: {...this.seamlessCamera},
      viewport: {width: this.viewportW, height: this.viewportH},
      webglReady: this.webglReady,
      webglPaused: this.webglPaused,
      renderPaused: this.webglPaused,
      foreground: this.foreground,
      paused: this.paused,
      renderLoopMode: this.renderLoopMode,
      targetFps: this.targetFps,
      targetTickerMaxFPS: this.targetTickerMaxFPS,
      maxDpr: this.layers.maxDpr,
      maxFps: this.layers.maxFps,
      appTickerMaxFPS: this.renderer?.app?.ticker?.maxFPS,
      sharedTickerStarted: Boolean(this.PIXI?.Ticker?.shared?.started),
      animateCheckerActive: !!this.renderer?.animateCheckerTimer,
      dpr: this.resolveDpr(),
      webglBootInFlight: Boolean(this.webglBootPromise && !this.webglReady),
      webglPrewarmScheduled: Boolean(
        this.webglPrewarmRafId !== null || this.webglPrewarmTimerId !== null,
      ),
      webglPrewarmError: this.lastWebGLPrewarmError,
      tickerStarted: Boolean(this.renderer?.app?.ticker?.started),
      liveStageReadyForFocusedRoom: this.liveStageReadyForFocusedRoom,
      liveStageRenderedFrames: this.liveStageRenderedFrames,
      objectRev: this.presentation.revision?.objectRev, appliedObjectCount: this.latestObjects.length,
      roomPhase: this.presentation.phase, roomTimings: {...this.presentation.metrics},
      liveStageVisible: this.liveStageVisible,
      seamlessRenderPending: this.seamlessRenderRafId !== null,
      seamlessRenderDirty: this.seamlessRenderDirty,
      seamlessFrameClockMode: this.isLiveTickerDrivingFrame() ? 'liveTicker' : 'localRaf',
      seamlessMotionActive: Boolean(this.seamlessGestures?.hasActiveMotion()),
      lastWorldRenderCamera: this.worldRenderer.lastRenderedCamera
        ? {...this.worldRenderer.lastRenderedCamera}
        : null,
      worldRenderCount: this.worldRenderCount,
      worldRenderSkippedCount: this.worldRenderSkippedCount,
      screenDrawCount: this.screenDrawCount,
      manualWebGLRenderCount: this.manualWebGLRenderCount,
      worldCanvasBackingSize: {
        width: this.worldCanvasEl.width,
        height: this.worldCanvasEl.height,
      },
      worldCacheSizes: this.worldRenderer.getCacheSizes(),
      stageClipVisibility: this.stageClipEl.style.visibility,
      stageClipPath: this.stageClipEl.style.clipPath,
      worldCanvasDisplay: this.worldCanvasEl.style.display,
      stagePosition: stage
        ? {x: Number(stage.position?.x ?? 0), y: Number(stage.position?.y ?? 0)}
        : null,
      rendererZoomLevel: this.renderer ? Number(this.renderer.zoomLevel ?? 0) : null,
      stageChildrenCount: children.length,
      fullRoomStageSprites,
      wallObjectsCount,
      swampObjectsCount,
      rampartsCount,
      layers: {...this.layers},
      worldPreferences: {
        showDecorations: this.worldRenderer.showDecorations,
        showPlayerUnits: this.worldRenderer.showPlayerUnits,
        unitsColorMode: this.worldRenderer.unitsColorMode,
        showMapVisuals: this.worldRenderer.showMapVisuals,
        showZones: this.worldRenderer.showZones,
        highlightMode: this.worldRenderer.highlightMode,
      },
      worldMapVisualCount: this.worldRenderer.getMapVisualCount(),
      decorationsCount: this.activeDecorations.length,
      worldDecorationsCount: Array.isArray(this.renderer?.world?.decorations)
        ? this.renderer.world.decorations.length
        : 0,
      lightingLayerVisible: Boolean(this.renderer?.world?.layers?.lighting?.visible),
      lightingLayerRenderable: Boolean(this.renderer?.world?.layers?.lighting?.renderable),
      lightingLayerAlpha: Number(this.renderer?.world?.layers?.lighting?.alpha ?? 0),
    };
  }

  private attachSingleRoomGestureController(): void {
    if (this.gestures) return;
    this.gestures = attachRoomGestures(this.viewportEl, {
      getCamera: () => this.camera,
      getViewportSize: () => ({width: this.viewportW, height: this.viewportH}),
      setCamera: next => {
        this.syncRenderLoop(false, true);
        this.camera = next;
        this.syncCameraToRenderer();
        this.drawOverlay();
        this.maybeNotifyCamera();
      },
      onTileTap: (x, y) => {
        if (this.presentation.phase === 'live') postToRN({type: 'tileTap', x, y});
      },
    });
  }

  private attachSeamlessGestureController(): void {
    if (this.seamlessGestures) return;
    this.seamlessGestures = attachSeamlessGestures(this.viewportEl, {
      getCamera: () => this.seamlessCamera,
      getViewportSize: () => ({width: this.viewportW, height: this.viewportH}),
      getBounds: () => this.worldRenderer.bounds,
      getFocusedRoom: () => this.focusedRoom,
      shouldUseExternalFrameClock: () => this.isLiveTickerDrivingFrame(),
      setCamera: (next, reason, options) => {
        this.syncRenderLoop(false, true);
        this.applySeamlessCamera(next, reason, options);
      },
      onWorldRoomTap: (roomName, wx, wy) => {
        postToRN({type: 'worldRoomTap', roomName, wx, wy});
      },
      onWorldRoomDoubleTap: (roomName, wx, wy) => {
        postToRN({type: 'worldRoomDoubleTap', roomName, wx, wy});
      },
      onRoomTileTap: (roomName, x, y) => {
        if (this.presentation.phase === 'live') postToRN({type: 'tileTap', x, y, roomName});
      },
    });
  }

  private switchToSeamlessMode(): void {
    if (this.mode !== 'seamlessWorld') {
      this.mode = 'seamlessWorld';
      if (this.gestures) {
        this.gestures.destroy();
        this.gestures = null;
      }
      this.attachSeamlessGestureController();
    }
    this.worldCanvasEl.style.display = 'block';
    this.stageClipEl.style.clipPath = 'inset(50%)';
    this.stageClipEl.style.visibility = 'hidden';
    this.liveStageVisible = false;
    this.liveStageReadyForFocusedRoom = false;
    this.liveStageRenderedFrames = 0;
    this.clearOverlayCanvas();
  }

  private measureViewport(): void {
    const rect = this.viewportEl.getBoundingClientRect();
    this.viewportW = Math.max(120, Math.round(rect.width || window.innerWidth || 375));
    this.viewportH = Math.max(120, Math.round(rect.height || window.innerHeight || 667));
  }

  private handleResize = (): void => {
    const prevW = this.viewportW;
    const prevH = this.viewportH;
    this.measureViewport();
    if (prevW === this.viewportW && prevH === this.viewportH &&
        this.renderer?.app?.renderer?.resolution === this.resolveDpr()) return;

    this.syncRendererSurface();

    if (this.mode === 'seamlessWorld') {
      this.seamlessCamera = clampSeamlessCamera(
        this.seamlessCamera,
        {width: this.viewportW, height: this.viewportH},
        this.worldRenderer.bounds,
      );
      this.flushSeamlessRender({forceStaticWebGLRender: this.webglPaused});
      return;
    }

    this.camera = clampCameraState(this.camera, this.viewportW, this.viewportH);
    this.syncCameraToRenderer();
    this.requestRoomDraw();
  };

  private resolveDpr(): number {
    return clampRoomDpr(window.devicePixelRatio, this.layers.maxDpr);
  }

  private syncRendererSurface(): void {
    const dpr = this.resolveDpr();
    if (this.renderer?.app?.renderer) {
      const pixiRenderer = this.renderer.app.renderer;
      if (pixiRenderer._view) {
        pixiRenderer._view.autoDensity = true;
      }
      if (pixiRenderer.resolution !== dpr) {
        pixiRenderer.resolution = dpr;
      }
      if (typeof this.renderer.resize === 'function') {
        this.renderer.resize({width: this.viewportW, height: this.viewportH});
      } else if (typeof pixiRenderer.resize === 'function') {
        pixiRenderer.resize(this.viewportW, this.viewportH);
      }
      const canvas = this.renderer.app.view as HTMLCanvasElement | undefined;
      if (canvas?.style) {
        canvas.style.display = 'block';
        canvas.style.width = `${this.viewportW}px`;
        canvas.style.height = `${this.viewportH}px`;
      }
    }

    const targetW = Math.round(this.viewportW * dpr);
    const targetH = Math.round(this.viewportH * dpr);
    if (this.overlayCanvasEl.width !== targetW || this.overlayCanvasEl.height !== targetH) {
      this.overlayCanvasEl.width = targetW;
      this.overlayCanvasEl.height = targetH;
      this.overlayCanvasEl.style.width = `${this.viewportW}px`;
      this.overlayCanvasEl.style.height = `${this.viewportH}px`;
    }
  }

  private clearOverlayCanvas(): void {
    if (!this.overlayCtx) return;
    this.overlayCtx.save();
    this.overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.overlayCtx.clearRect(0, 0, this.overlayCanvasEl.width, this.overlayCanvasEl.height);
    this.overlayCtx.restore();
  }

  private syncCameraToRenderer(): void {
    if (!this.webglReady || !this.renderer?.app?.stage) return;
    const scale = this.camera.tilePx / SCREEPS_CELL_SIZE;
    this.renderer.zoomLevel = scale;
    this.renderer.app.stage.position.x = this.camera.offsetX;
    this.renderer.app.stage.position.y = this.camera.offsetY;
  }

  private maybeNotifyCamera(): void {
    const now = performance.now();
    if (now - this.lastCameraNotifyAt < 120) return;
    this.lastCameraNotifyAt = now;
    const bounds = computeCameraBounds(this.viewportW, this.viewportH);
    const zoomPercent = Math.round((this.camera.tilePx / Math.max(1, bounds.fitTilePx)) * 100);
    postToRN({
      type: 'cameraChanged',
      tilePx: Number(this.camera.tilePx.toFixed(2)),
      offsetX: Number(this.camera.offsetX.toFixed(1)),
      offsetY: Number(this.camera.offsetY.toFixed(1)),
      zoomPercent,
    });
  }

  private maybeNotifySeamlessCamera(roomRect: SeamlessRoomScreenRect | null): void {
    const now = performance.now();
    if (now - this.lastSeamlessCameraNotifyAt < 120) return;
    this.lastSeamlessCameraNotifyAt = now;
    const tilePx = this.seamlessCamera.cellPx / 50;
    const bounds = computeCameraBounds(this.viewportW, this.viewportH);
    const zoomPercent = Math.round((tilePx / Math.max(1, bounds.fitTilePx)) * 100);
    postToRN({
      type: 'cameraChanged',
      tilePx: Number(tilePx.toFixed(2)),
      offsetX: Number((roomRect ? roomRect.x : this.seamlessCamera.offsetX).toFixed(1)),
      offsetY: Number((roomRect ? roomRect.y : this.seamlessCamera.offsetY).toFixed(1)),
      zoomPercent,
    });
  }

  private isLiveTickerDrivingFrame(): boolean {
    return (
      resolveSeamlessFrameClockMode({
        webglReady: this.webglReady,
        webglPaused: this.webglPaused,
        tickerStarted: Boolean(this.renderer?.app?.ticker?.started),
      }) === 'liveTicker'
    );
  }

  private handoffPendingRenderToTickerIfNeeded(): void {
    if (this.isLiveTickerDrivingFrame() && this.seamlessRenderRafId !== null) {
      cancelAnimationFrame(this.seamlessRenderRafId);
      this.seamlessRenderRafId = null;
      this.seamlessRenderDirty = true;
    }
  }

  /**
   * High-priority pre-render hook registered on PIXI's master ticker (UPDATE_PRIORITY.HIGH = 25),
   * strictly ahead of GameRenderer.animate (NORMAL = 0) and PIXI.Application.render (LOW = -25).
   * Guarantees zero-frame-lag alignment between 2D world map, #stage-clip, overlay, and WebGL.
   */
  private handleBeforeWebGLRender = (): void => {
    if (this.destroyed || !this.foreground || this.webglPaused) return;
    const single = this.mode === 'singleRoom';
    const phase = this.presentation.phase;
    const proof = this.presentation.advance(single, !!this.motionPreference?.matches);
    if (proof) postToRN({type: 'firstFrameDrawn', ...proof, focusId: this.focusId});
    if (single || !this.worldInitialized) return;
    if (this.presentation.phase === 'recycled') {
      this.handlePauseLiveStage();
      return;
    }
    if (proof || phase === 'fading_in' || phase === 'retained' ||
        (phase === 'drawing_hidden' && !this.preview && performance.now() - (this.presentation.metrics.T_enter ?? 0) >= 1500)) {
      this.seamlessRenderDirty = true;
    }

    this.inBeforeWebGLRender = true;
    try {
      if (this.seamlessGestures?.hasActiveMotion()) {
        this.seamlessGestures.stepMotion(performance.now());
      }
      if (this.seamlessRenderDirty) {
        this.flushSeamlessRender();
      }
    } finally {
      this.inBeforeWebGLRender = false;
    }

    // If stepping crossed the exit threshold and paused live WebGL, ensure remaining motion
    // continues seamlessly on local rAF without stalling.
    if (!this.isLiveTickerDrivingFrame() && this.seamlessGestures?.hasActiveMotion()) {
      this.seamlessGestures.syncMotionClock();
    }
  };

  private syncPreview(rect: SeamlessRoomScreenRect | null) {
    const rev = this.presentation.revision;
    const retain = this.preview && this.presentation.phase === 'fading_in';
    if (!rect || !rev || (!retain && this.presentation.phase !== 'drawing_hidden') ||
        performance.now() - (this.presentation.metrics.T_enter ?? 0) < 1500) {
      this.preview?.remove();
      this.preview = undefined;
      return;
    }
    if (!this.preview) {
      this.preview = document.createElement('canvas');
      this.preview.width = this.preview.height = 250;
      this.preview.style.cssText = 'position:absolute;pointer-events:none';
      this.viewportEl.insertBefore(this.preview, this.stageClipEl);
      this.previewRevision = -1;
    }
    Object.assign(this.preview.style, {left: rect.x + 'px', top: rect.y + 'px',
      width: rect.width + 'px', height: rect.height + 'px'});
    if (this.previewRevision === rev.objectRev) return;
    const ctx = this.preview.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#27282a';
    ctx.fillRect(0, 0, 250, 250);
    for (const tile of this.lastTerrainObjects) {
      ctx.fillStyle = tile.type === 'wall' ? '#111' : '#364328';
      ctx.fillRect(tile.x * 5, tile.y * 5, 5, 5);
    }
    for (const obj of this.latestObjects) {
      ctx.fillStyle = obj.type === 'road' ? '#777' : obj.user === this.currentUserId ? '#73ed88' : '#ddd';
      ctx.fillRect(obj.x * 5, obj.y * 5, 4, 4);
    }
    this.previewRevision = rev.objectRev;
  }

  private stopCombatLoop(): void {
    if (this.combatRafId !== null) {
      cancelAnimationFrame(this.combatRafId);
      this.combatRafId = null;
    }
  }

  private clearCombatNumbers(): void {
    this.stopCombatLoop();
    this.combatNumbers = [];
    this.latestTickCombatNumbers = [];
    this.combatStatic = false;
    this.combatLastDrawAt = 0;
  }

  private resolveCombatDrawIntervalMs(): number {
    const maxFps = this.layers.maxFps;
    if (maxFps === 'native') return 0;
    return 1000 / Math.max(1, maxFps);
  }

  private pruneExpiredCombatNumbers(now: number): boolean {
    if (this.combatStatic || this.combatNumbers.length === 0) return false;
    const before = this.combatNumbers.length;
    this.combatNumbers = this.combatNumbers.filter(
      item => now - item.startedAt < COMBAT_FLOAT_DURATION_MS,
    );
    return this.combatNumbers.length !== before;
  }

  private redrawCombatOverlay(): void {
    if (this.mode === 'seamlessWorld') {
      if (!this.liveStageVisible) return;
      const displayRoom = this.focusedRoom ?? this.leavingRoom;
      const clipRect = displayRoom
        ? computeRoomScreenRect(displayRoom, this.seamlessCamera)
        : null;
      this.drawOverlay(clipRect);
    } else {
      this.drawOverlay();
    }
  }

  private ensureCombatLoop(): void {
    if (
      this.combatRafId !== null ||
      this.destroyed ||
      !this.foreground ||
      this.paused ||
      this.combatStatic ||
      !this.layers.showCombatNumbers ||
      this.combatNumbers.length === 0
    ) {
      return;
    }

    const tick = () => {
      this.combatRafId = null;
      if (
        this.destroyed ||
        !this.foreground ||
        this.paused ||
        this.combatStatic ||
        !this.layers.showCombatNumbers
      ) {
        return;
      }

      const now = performance.now();
      const pruned = this.pruneExpiredCombatNumbers(now);
      if (this.combatNumbers.length === 0) {
        if (pruned) {
          this.redrawCombatOverlay();
        }
        return;
      }

      const minIntervalMs = this.resolveCombatDrawIntervalMs();
      if (minIntervalMs <= 0 || now - this.combatLastDrawAt >= minIntervalMs) {
        this.combatLastDrawAt = now;
        this.redrawCombatOverlay();
      }
      this.combatRafId = requestAnimationFrame(tick);
    };

    this.combatRafId = requestAnimationFrame(tick);
  }

  private buildRenderedCombatNumbers(now: number): RenderedCombatNumber[] | undefined {
    if (!this.layers.showCombatNumbers || this.combatNumbers.length === 0) {
      return undefined;
    }
    if (this.combatStatic) {
      return this.combatNumbers.map(item => ({
        x: item.x,
        y: item.y,
        kind: item.kind,
        amount: item.amount,
        slot: item.slot,
        progress: 0,
        alpha: 1,
      }));
    }

    const active: Array<RoomCombatNumber & {startedAt: number}> = [];
    const rendered: RenderedCombatNumber[] = [];
    for (let i = 0; i < this.combatNumbers.length; i++) {
      const item = this.combatNumbers[i];
      const elapsed = Math.max(0, now - item.startedAt);
      const t = elapsed / COMBAT_FLOAT_DURATION_MS;
      if (t >= 1) continue;
      active.push(item);
      // Soft ease-out upward float; crisp in the first half, fade out in the second half
      const progress = 1 - (1 - t) * (1 - t);
      const alpha = t < 0.5 ? 1 : Math.max(0, 1 - (t - 0.5) / 0.5);
      rendered.push({
        x: item.x,
        y: item.y,
        kind: item.kind,
        amount: item.amount,
        slot: item.slot,
        progress,
        alpha,
      });
    }
    this.combatNumbers = active;
    return rendered.length > 0 ? rendered : undefined;
  }

  private applyCombatNumbersFromPayload(
    items: RoomCombatNumber[] | undefined,
    isRoomSwitch: boolean,
  ): void {
    if (isRoomSwitch) {
      this.clearCombatNumbers();
    }
    if (!Array.isArray(items)) return;

    this.latestTickCombatNumbers = items;
    if (this.paused) {
      this.stopCombatLoop();
      this.combatStatic = true;
      this.combatNumbers = items.map(item => ({...item, startedAt: 0}));
      return;
    }

    if (items.length === 0) {
      if (this.combatStatic) {
        this.combatNumbers = [];
        this.combatStatic = false;
        this.stopCombatLoop();
      }
      return;
    }

    const now = performance.now();
    if (this.combatStatic) {
      this.combatNumbers = [];
      this.combatStatic = false;
    } else {
      this.pruneExpiredCombatNumbers(now);
    }
    const stamped = items.map(item => ({...item, startedAt: now}));
    const merged = this.combatNumbers.concat(stamped);
    this.combatNumbers =
      merged.length > MAX_ACTIVE_COMBAT_NUMBERS
        ? merged.slice(merged.length - MAX_ACTIVE_COMBAT_NUMBERS)
        : merged;
    this.combatLastDrawAt = now;
    this.ensureCombatLoop();
  }

  private handleCombatPauseChange(wasPaused: boolean, nextPaused: boolean): void {
    if (wasPaused === nextPaused) return;
    if (nextPaused) {
      this.stopCombatLoop();
      if (this.latestTickCombatNumbers.length > 0) {
        this.combatNumbers = this.latestTickCombatNumbers.map(item => ({...item, startedAt: 0}));
        this.combatStatic = true;
      } else {
        this.combatNumbers = [];
        this.combatStatic = false;
      }
      this.redrawCombatOverlay();
    } else if (this.combatStatic && this.combatNumbers.length > 0) {
      const now = performance.now();
      this.combatStatic = false;
      this.combatNumbers = this.combatNumbers.map(item => ({...item, startedAt: now}));
      this.combatLastDrawAt = now;
      this.ensureCombatLoop();
    }
  }

  private drawOverlay(
    clipRect?: {x: number; y: number; width: number; height: number} | null,
  ): void {
    if (!this.overlayCtx) return;
    const dpr = this.resolveDpr();
    const targetW = Math.round(this.viewportW * dpr);
    const targetH = Math.round(this.viewportH * dpr);
    if (this.overlayCanvasEl.width !== targetW || this.overlayCanvasEl.height !== targetH) {
      this.overlayCanvasEl.width = targetW;
      this.overlayCanvasEl.height = targetH;
      this.overlayCanvasEl.style.width = `${this.viewportW}px`;
      this.overlayCanvasEl.style.height = `${this.viewportH}px`;
    }

    this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawOverlayCanvas(this.overlayCtx, {
      width: this.viewportW,
      height: this.viewportH,
      camera: this.camera,
      layers: this.layers,
      visualStr: this.latestVisualStr,
      selectedTile: this.selectedTile,
      combatNumbers: this.buildRenderedCombatNumbers(performance.now()),
      clipRect: clipRect ?? null,
    });
  }

  private registerPixiExtensions(PIXI: any): void {
    if (!PIXI || this.pixiExtensionsRegistered) return;
    this.pixiExtensionsRegistered = true;
    this.badgeRegistry.setPixi(PIXI);

    // Disable worker/createImageBitmap paths that can fail on WKWebView data URIs
    if (PIXI.loadTextures?.config) {
      PIXI.loadTextures.config.preferWorkers = false;
      PIXI.loadTextures.config.preferCreateImageBitmap = false;
    }

    // Make Assets.add idempotent so repeated loads never throw
    const assets = PIXI.Assets;
    if (assets && typeof assets.add === 'function' && !assets.__screepsIdempotent) {
      const originalAdd = assets.add.bind(assets);
      assets.add = (aliases: any, srcs: any, data: any, format: any, loadParser: any) => {
        if (aliases && typeof aliases === 'object' && !Array.isArray(aliases) && srcs === undefined) {
          const alias = aliases.alias ?? aliases.name;
          if (typeof alias === 'string' && assets.resolver?.hasKey?.(alias)) {
            return;
          }
        }
        return originalAdd(aliases, srcs, data, format, loadParser);
      };
      assets.__screepsIdempotent = true;
    }

    if (!PIXI.extensions) return;

    const highPriority = (PIXI.LoaderParserPriority?.High ?? 2) + 20;

    // 1. Offline data:image/* parser (SVG crisp canvas rasterization + PNG direct Image)
    PIXI.extensions.add({
      extension: {
        type: PIXI.ExtensionType.LoadParser,
        name: 'screepsInlineDataUriLoader',
        priority: highPriority,
      },
      test(url: unknown) {
        return typeof url === 'string' && url.startsWith('data:image/');
      },
      async load(url: string) {
        const img = await loadImageElement(url);
        if (url.startsWith('data:image/svg+xml')) {
          const raster = rasterizeSvgToCanvas(img);
          if (raster) {
            const base = new PIXI.BaseTexture(raster.canvas, {resolution: raster.resolution});
            return new PIXI.Texture(base);
          }
        }
        const base = new PIXI.BaseTexture(img);
        return new PIXI.Texture(base);
      },
    });

    // 2. Offline player badge parser (screeps-badge://<encodedUsername>)
    PIXI.extensions.add({
      extension: {
        type: PIXI.ExtensionType.LoadParser,
        name: 'screepsOfflineBadgeLoader',
        priority: highPriority + 1,
      },
      test(url: unknown) {
        return typeof url === 'string' && url.startsWith('screeps-badge://');
      },
      load: async (url: string) => {
        return this.badgeRegistry.loadPixiBadgeTexture(url);
      },
    });
  }

  private syncBadgeScope(serverUrl?: string | null, authMode?: string | null): void {
    this.activeRoomServerUrl = serverUrl ?? null;
    this.activeRoomAuthMode = authMode ?? null;
    this.badgeRegistry.setScope(serverUrl, authMode);
  }

  private syncUserBadgeMap(badgeMap: Record<string, string> | null | undefined): void {
    this.badgeRegistry.setBadgeMap(badgeMap, rawKey => {
      const matchedUser =
        this.latestUsers?.[rawKey] ?? this.pendingSeamlessFrame?.payload?.users?.[rawKey];
      return matchedUser && typeof matchedUser.username === 'string' && matchedUser.username
        ? [matchedUser.username]
        : [];
    });
  }

  private syncUserBadges(users: Record<string, RendererUserRecord>): void {
    if (!users || typeof users !== 'object') return;
    for (const user of Object.values(users)) {
      if (!user || typeof user.username !== 'string' || !user.username) continue;
      if (typeof user.badgeDataUri !== 'string') continue;
      this.badgeRegistry.setBadge(user.username, user.badgeDataUri);
    }
  }

  private syncWorldDisplayOptions(): void {
    const worldOptions = this.renderer?.world?.options;
    if (!worldOptions) return;
    worldOptions.lighting = this.layers.lighting;
    if (!worldOptions.gameData || typeof worldOptions.gameData !== 'object') {
      worldOptions.gameData = {};
    }
    const gd = worldOptions.gameData;
    gd.player = this.currentUserId;
    gd.swampTexture = this.layers.swampTexture;
    gd.showFlagsNames = this.layers.showFlagNames;
    gd.showCreepSpeech = this.layers.showCreepSpeech;
    gd.showMyNames = {
      spawns: this.layers.showMySpawnNames,
      creeps: this.layers.showMyCreepNames,
    };
    gd.showEnemyNames = {
      spawns: this.layers.showHostileSpawnNames,
      creeps: this.layers.showHostileCreepNames,
    };
  }

  private applyLightingVisualsToStage(): void {
    const world = this.renderer?.world;
    const stage = this.renderer?.app?.stage;
    if (!world || !stage) return;

    const lightingLayer = world.layers?.lighting;
    if (lightingLayer) {
      if (!this.lightingMultiplyFilters && Array.isArray(lightingLayer.filters) && lightingLayer.filters.length > 0) {
        this.lightingMultiplyFilters = [...lightingLayer.filters];
      }
      // Keep `visible = true` at all times so `@pixi/layers` Stage._addRecursive always registers
      // lightingLayer and captures every `parentLayer = lightingLayer` sprite (glow, creep-mask,
      // wallObjects[3..4]) instead of leaking them back onto the objects/stage layer.
      lightingLayer.visible = true;
      if (this.layers.lighting === 'disabled') {
        lightingLayer.renderable = false;
        lightingLayer.alpha = 0;
        lightingLayer.filters = [];
      } else if (this.layers.lighting === 'low') {
        lightingLayer.renderable = true;
        lightingLayer.alpha = 0.5;
        if (this.lightingMultiplyFilters) {
          lightingLayer.filters = [...this.lightingMultiplyFilters];
        }
      } else {
        lightingLayer.renderable = true;
        lightingLayer.alpha = 1.0;
        if (this.lightingMultiplyFilters) {
          lightingLayer.filters = [...this.lightingMultiplyFilters];
        }
      }
    }

    // Sync the 4 room exit TilingSprite tints with official lighting levels
    const terrainLayer = world.layers?.terrain;
    const addBlendMode = this.PIXI?.BLEND_MODES?.ADD;
    const targetExitTint =
      this.layers.lighting === 'disabled'
        ? 0xa0a0a0
        : this.layers.lighting === 'low'
          ? 0xc0c0c0
          : 0xffffff;
    if (terrainLayer && Array.isArray(stage.children)) {
      for (const child of stage.children) {
        if (!child || child.parentLayer !== terrainLayer) continue;
        if (!('tileScale' in child) || child.blendMode !== addBlendMode) continue;
        const w = Number(child.width);
        const h = Number(child.height);
        const isExitStrip =
          (Math.abs(w - SCREEPS_VIEW_BOX) <= 1 && Math.abs(h - SCREEPS_CELL_SIZE) <= 1) ||
          (Math.abs(h - SCREEPS_VIEW_BOX) <= 1 && Math.abs(w - SCREEPS_CELL_SIZE) <= 1);
        if (isExitStrip) {
          child.tint = targetExitTint;
        }
      }
    }
  }

  private destroySwampObjectsOnly(): void {
    const terrainObjects = this.renderer?.app?.stage?.terrainObjects;
    if (!terrainObjects) return;
    if (Array.isArray(terrainObjects.swampObjects)) {
      for (const obj of terrainObjects.swampObjects) {
        unlinkMaskSafely(obj);
      }
      for (const obj of terrainObjects.swampObjects) {
        if (!obj) continue;
        try {
          obj.parent?.removeChild?.(obj);
        } catch {
          // ignore
        }
        try {
          if (!obj.destroyed) {
            obj.destroy?.(Boolean(obj._generatedSvgTexture));
          }
        } catch {
          // ignore
        }
      }
      terrainObjects.swampObjects = [];
    }
    terrainObjects.previousSwampsMd5 = null;
    ensureWallMaskHidden(this.renderer);
  }

  private destroyFloorObjectsOnly(): void {
    const terrainObjects = this.renderer?.app?.stage?.terrainObjects;
    const floor = terrainObjects?.previousFloor;
    if (!terrainObjects || !floor || typeof floor !== 'object') return;
    for (const key of ['background', 'ground', 'ground2'] as const) {
      const node = floor[key];
      if (!node) continue;
      try {
        node.parent?.removeChild?.(node);
      } catch {
        // ignore
      }
      try {
        if (!node.destroyed) {
          node.destroy?.();
        }
      } catch {
        // ignore
      }
    }
    terrainObjects.previousFloor = null;
  }

  private rebuildTerrainForDisplayOptions(includeFloorAndWalls: boolean): void {
    if (!this.renderer || !this.webglReady) return;
    if (includeFloorAndWalls) {
      this.destroyFloorObjectsOnly();
      clearDecorationsContainerSafely(this.renderer);
      this.terrainCleanup.clear(this.renderer, this.PIXI, SCREEPS_VIEW_BOX);
    } else {
      this.destroySwampObjectsOnly();
    }

    this.renderer.setTerrain(this.lastTerrainObjects);
    this.terrainCleanup.record(this.renderer, this.PIXI);

    if (includeFloorAndWalls && this.layers.showDecorations && this.activeDecorations.length > 0) {
      this.applyDecorationsToRenderer(this.activeDecorations, {forceRefresh: false});
    }

    if (includeFloorAndWalls && (this.hasAppliedLiveObjects || this.latestObjects.length > 0)) {
      this.applyLatestStateToWebGL(0);
    }
  }

  private collectDecorationDataUris(items: readonly NormalizedRoomDecorationItem[]): Set<string> {
    const uris = new Set<string>();
    for (const item of items) {
      const deco = item?.decoration;
      if (!deco) continue;
      if (typeof deco.foregroundUrl === 'string' && deco.foregroundUrl.startsWith('data:image/')) {
        uris.add(deco.foregroundUrl);
      }
      if (
        typeof deco.floorForegroundUrl === 'string' &&
        deco.floorForegroundUrl.startsWith('data:image/')
      ) {
        uris.add(deco.floorForegroundUrl);
      }
      if (Array.isArray(deco.graphics)) {
        for (const graphic of deco.graphics) {
          if (typeof graphic?.url === 'string' && graphic.url.startsWith('data:image/')) {
            uris.add(graphic.url);
          }
        }
      }
    }
    return uris;
  }

  private stageDecorations(key: string, items: NormalizedRoomDecorationItem[]) {
    const rev = this.presentation.revision;
    if (!rev || key !== this.activeRoomKey) return;
    const pinned = this.collectDecorationDataUris(this.activeDecorations);
    void this.decorationStage.prepare(this.PIXI, this.collectDecorationDataUris(items), pinned).then(ok => {
      if (!ok || this.destroyed || !this.presentation.revision ||
          !sameRoom(this.presentation.revision, rev) || this.activeRoomKey !== key) return;
      this.activeDecorations = items;
      this.activeDecorationsRoomKey = key;
      this.applyDecorationsToRenderer(items, {forceRefresh: true});
      this.requestRoomDraw();
    }).catch(() => {});
  }

  private resetDecorationsOnStage(): void {
    this.decorationStage.invalidate();
    if (!this.renderer) return;
    if (this.renderer.app?.stage?.terrainObjects?.decorationFloorLandscape) {
      this.destroyFloorObjectsOnly();
    }
    clearDecorationsContainerSafely(this.renderer);
    cancelGameObjectDecorationActions(this.renderer);
    if (this.renderer.world) {
      this.renderer.world.decorations = [];
    }
  }

  private applyDecorationsToRenderer(
    items: NormalizedRoomDecorationItem[],
    options: {forceRefresh: boolean},
  ): void {
    if (!this.webglReady || !this.renderer) return;

    const effective = this.layers.showDecorations ? items : [];
    const terrainObjects = this.renderer.app?.stage?.terrainObjects;
    if (effective.length > 0 && !terrainObjects?.wallMask) {
      // Defer until setTerrain / applyState creates stage.terrainObjects.wallMask
      return;
    }

    const world = this.renderer.world;
    const previous = world.decorations ?? [];
    if (JSON.stringify(previous) === JSON.stringify(effective) && world.decorationsContainer) return;
    const oldContainer = world.decorationsContainer;
    world.decorationsContainer = null;
    try {
      this.renderer.setDecorations(effective);
    } catch {
      clearDecorationsContainerSafely(this.renderer);
      world.decorationsContainer = oldContainer;
      world.decorations = previous;
      return;
    }
    const nextContainer = world.decorationsContainer;
    world.decorationsContainer = oldContainer;
    clearDecorationsContainerSafely(this.renderer);
    world.decorationsContainer = nextContainer;
    ensureWallMaskHidden(this.renderer);
    if (!options.forceRefresh) return;

    const changed = [...previous, ...effective] as NormalizedRoomDecorationItem[];
    const landscape = changed.some(item => /landscape/i.test(item.decoration.type));
    if (landscape) {
      this.destroySwampObjectsOnly();
      // Run terrain preprocessors once for both landscape layers without restarting movement.
      world.applyState({objects: this.latestObjects, users: this.latestUsers, gameTime: this.lastGameTime}, 0, false);
      this.terrainCleanup.record(this.renderer, this.PIXI);
      this.presentation.syncWalls(terrainObjects);
      ensureWallMaskHidden(this.renderer);
    }
    if (changed.some(item => ['creep', 'object'].includes(item.decoration.type))) {
      cancelGameObjectDecorationActions(this.renderer);
      this.applyLatestStateToWebGL(0);
    }
  }

  private handleSetDecorations(payload: OfficialRendererSetDecorationsPayload | undefined): void {
    if (!payload || typeof payload !== 'object') return;
    const roomName = String(payload.roomName ?? '').trim().toUpperCase();
    const shard = typeof payload.shard === 'string' ? payload.shard.trim() : '';
    const decorations = Array.isArray(payload.decorations) ? payload.decorations : [];

    if (this.mode === 'seamlessWorld') {
      if (!this.focusedRoom || !roomName || roomName !== this.focusedRoom) {
        return;
      }
      const worldShard = this.worldRenderer.shard;
      if (shard && worldShard && shard !== worldShard) {
        return;
      }
      const roomKey = `${shard || worldShard}:${roomName}`;
      if (!this.webglReady) {
        this.pendingSeamlessDecorations = {roomKey, decorations};
        return;
      }
      if (this.activeRoomKey && this.activeRoomKey !== roomKey) {
        return;
      }
      this.stageDecorations(roomKey, decorations);
      return;
    }

    const roomKey = roomName ? `${shard}:${roomName}` : this.activeRoomKey;
    if (this.activeRoomKey && roomKey && roomKey !== this.activeRoomKey) {
      return;
    }
    if (roomKey) this.stageDecorations(roomKey, decorations);
  }

  private applyLayerBudget(next: OfficialRendererLayerOptions): void {
    const previous = this.layers;
    this.layers = next;
    const dprChanged = previous.maxDpr !== next.maxDpr;
    const fpsChanged = previous.maxFps !== next.maxFps;
    if (dprChanged && this.webglReady) {
      this.syncRendererSurface();
    }
    if (fpsChanged && this.webglReady) {
      this.syncRenderLoop();
    }
    if (dprChanged && this.mode === 'seamlessWorld' && this.worldInitialized) {
      this.scheduleSeamlessRender();
    }
    if (previous.showMetrics !== next.showMetrics || dprChanged || fpsChanged) {
      this.syncMetrics();
    }
  }

  private stopMetrics?: () => void;

  private syncMetrics(): void {
    this.stopMetrics?.();
    this.stopMetrics = undefined;
    if (!this.layers.showMetrics || !this.webglReady || !this.activeRoomKey ||
        !this.foreground || this.destroyed || (this.mode === 'seamlessWorld' && !this.focusedRoom)) return;

    const pixi = this.renderer.app.renderer;
    let since = performance.now();
    let started = 0;
    let depth = 0;
    let frames = 0;
    let elapsed = 0;
    // Nested render textures are part of the screen draw, not additional frames.
    const begin = () => {
      if (depth++ === 0) started = pixi.renderingToScreen ? performance.now() : 0;
    };
    const end = () => {
      if (--depth === 0 && started) {
        frames++;
        elapsed += performance.now() - started;
      }
    };
    pixi.on('prerender', begin);
    pixi.on('postrender', end);
    const timer = window.setInterval(() => {
      const now = performance.now();
      const {tilePx, offsetX, offsetY} = this.camera;
      let objects = 0;
      for (const obj of this.latestObjects) {
        const x = offsetX + obj.x * tilePx;
        const y = offsetY + obj.y * tilePx;
        const node = this.renderer.world?.gameObjects?.[obj._id]?.rootContainer;
        if (x < this.viewportW && x + tilePx > 0 && y < this.viewportH && y + tilePx > 0 &&
            node?.worldVisible && node.renderable && node.worldAlpha > 0) objects++;
      }
      postToRN({type: 'roomMetrics', metrics: {
        fps: frames * 1000 / Math.max(1, now - since),
        frameMs: frames ? elapsed / frames : 0,
        dpr: pixi.resolution,
        objects,
      }});
      since = now;
      frames = elapsed = 0;
    }, 500);
    this.stopMetrics = () => {
      window.clearInterval(timer);
      pixi.off('prerender', begin);
      pixi.off('postrender', end);
    };
  }

  private handleSetLayers(patch: Partial<OfficialRendererLayerOptions> | undefined): void {
    const prev = this.layers;
    const next = normalizeOfficialRendererLayerOptions(patch, prev);
    this.applyLayerBudget(next);

    const lightingChanged = prev.lighting !== next.lighting;
    const swampChanged = prev.swampTexture !== next.swampTexture;
    const decorationsChanged = prev.showDecorations !== next.showDecorations;
    const flagsChanged =
      prev.showFlags !== next.showFlags || prev.showFlagNames !== next.showFlagNames;
    const namesOrSpeechChanged =
      prev.showMySpawnNames !== next.showMySpawnNames ||
      prev.showMyCreepNames !== next.showMyCreepNames ||
      prev.showHostileSpawnNames !== next.showHostileSpawnNames ||
      prev.showHostileCreepNames !== next.showHostileCreepNames ||
      prev.showCreepSpeech !== next.showCreepSpeech;
    const effectsChanged = prev.effects !== next.effects;
    const combatNumbersChanged = prev.showCombatNumbers !== next.showCombatNumbers;
    if (combatNumbersChanged) {
      if (!next.showCombatNumbers) {
        this.stopCombatLoop();
      } else if (!this.combatStatic && !this.paused && this.foreground && this.combatNumbers.length > 0) {
        this.ensureCombatLoop();
      }
    }

    if (this.webglReady && this.renderer) {
      this.syncWorldDisplayOptions();
      const hasActiveRoom =
        this.mode === 'singleRoom'
          ? Boolean(this.activeRoomKey || this.hasAppliedLiveObjects)
          : Boolean(this.liveStageReadyForFocusedRoom && this.focusedRoom);

      if (lightingChanged) {
        this.applyLightingVisualsToStage();
        if (hasActiveRoom) {
          this.rebuildTerrainForDisplayOptions(true);
        }
      } else if (decorationsChanged) {
        if (hasActiveRoom) {
          this.applyDecorationsToRenderer(this.activeDecorations, {forceRefresh: true});
        } else if (!this.layers.showDecorations) {
          this.resetDecorationsOnStage();
        }
      } else if (swampChanged) {
        if (hasActiveRoom) {
          this.rebuildTerrainForDisplayOptions(false);
        }
      } else if ((flagsChanged || namesOrSpeechChanged || effectsChanged) && hasActiveRoom) {
        this.applyLatestStateToWebGL(0);
      }
    }

    if (this.mode === 'seamlessWorld' && decorationsChanged) {
      this.worldRenderer.showDecorations = next.showDecorations;
    }
    this.requestRoomDraw();
  }

  private cancelWebGLPrewarm(): void {
    if (this.webglPrewarmRafId !== null) {
      cancelAnimationFrame(this.webglPrewarmRafId);
      this.webglPrewarmRafId = null;
    }
    if (this.webglPrewarmTimerId !== null) {
      clearTimeout(this.webglPrewarmTimerId);
      this.webglPrewarmTimerId = null;
    }
  }

  private scheduleWebGLPrewarm(): void {
    if (
      this.destroyed ||
      this.mode !== 'seamlessWorld' ||
      !this.worldInitialized ||
      this.webglReady ||
      this.webglBootPromise
    ) {
      return;
    }
    this.cancelWebGLPrewarm();
    this.webglPrewarmRafId = requestAnimationFrame(() => {
      this.webglPrewarmRafId = null;
      if (
        this.destroyed ||
        this.mode !== 'seamlessWorld' ||
        !this.worldInitialized ||
        this.webglReady ||
        this.webglBootPromise
      ) {
        return;
      }
      this.webglPrewarmTimerId = setTimeout(() => {
        this.webglPrewarmTimerId = null;
        if (
          this.destroyed ||
          this.mode !== 'seamlessWorld' ||
          !this.worldInitialized ||
          this.webglReady ||
          this.webglBootPromise
        ) {
          return;
        }
        void this.ensureWebGLBooted({isPrewarm: true});
      }, WEBGL_PREWARM_DELAY_MS);
    });
  }

  private ensureWebGLBooted(options?: {isPrewarm?: boolean}): Promise<void> {
    const isPrewarm = Boolean(options?.isPrewarm);
    if (!isPrewarm) {
      this.webglBootRequestedByLiveFocus = true;
    }
    if (this.webglReady) return Promise.resolve();
    if (this.webglBootPromise) return this.webglBootPromise;

    let settled = false;
    let bootPromise: Promise<void> | null = null;
    bootPromise = (async () => {
      try {
        // Load @screeps/renderer first so window.PIXI is set BEFORE @screeps/renderer-metadata executes
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const rendererMod = require('@screeps/renderer');
        const GameRenderer = rendererMod.GameRenderer || rendererMod.default || window.GameRenderer;
        const PIXI = rendererMod.PIXI || window.PIXI;
        if (!GameRenderer || !PIXI) {
          throw new Error('Failed to load @screeps/renderer');
        }
        window.PIXI = PIXI;
        this.PIXI = PIXI;

        if (!GameRenderer.isWebGLSupported()) {
          throw new Error('WebGL is not supported in this WebView');
        }

        this.registerPixiExtensions(PIXI);

        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const metaMod = require('@screeps/renderer-metadata');
        const metadata = metaMod?.default?.objects
          ? metaMod.default
          : metaMod?.objects
            ? metaMod
            : window.RENDERER_METADATA;
        if (!metadata || !metadata.objects) {
          throw new Error('Failed to load @screeps/renderer-metadata');
        }

        patchCreepMetadataForAccurateResourceOverlay(metadata);
        patchMetadataForDynamicDisplayOptions(metadata);
        patchSpawnMetadataForSafeSpawningAndLighting(metadata);
        patchInvaderCoreMetadataForSafeTimers(metadata);
        patchPowerBankMetadataForSafePulseDuration(metadata);
        patchControllerMetadataForSafeMode(metadata);
        GameRenderer.compileMetadata(metadata);

        const dpr = this.resolveDpr();
        if (PIXI.settings?.RENDER_OPTIONS) {
          PIXI.settings.RENDER_OPTIONS.resolution = dpr;
          PIXI.settings.RENDER_OPTIONS.autoDensity = true;
        }

        const resourceMap = window.__SCREEPS_INLINE_RESOURCES__ || {};

        // Preload core lighting/effect textures into PIXI.Assets synchronous cache so
        // `@screeps/renderer`'s sprite processor creates direct `PIXI.Sprite` instances
        // (receiving `lightingLayer`'s `SCREEN` blendMode instead of wrapping in a Container).
        const corePreloadKeys = ['glow', 'flare1', 'flare2', 'flare3', 'cover'];
        const preloadAliases: string[] = [];
        for (const key of corePreloadKeys) {
          const src = resourceMap[key];
          if (typeof src === 'string' && src) {
            try {
              PIXI.Assets?.add?.({alias: key, src});
              preloadAliases.push(key);
            } catch {
              // ignore individual asset registration errors
            }
          }
        }
        if (preloadAliases.length > 0 && typeof PIXI.Assets?.load === 'function') {
          try {
            await PIXI.Assets.load(preloadAliases);
          } catch {
            // non-fatal: renderer falls back to async texture loading
          }
        }

        this.measureViewport();

        const renderer = new GameRenderer({
          size: {width: this.viewportW, height: this.viewportH},
          backgroundColor: 0x0d1017,
          autoFocus: false,
          autoStart: true,
          resourceMap,
          worldConfigs: {
            ROOM_SIZE: 50,
            CELL_SIZE: SCREEPS_CELL_SIZE,
            HALF_CELL_SIZE: SCREEPS_CELL_SIZE / 2,
            VIEW_BOX: SCREEPS_VIEW_BOX,
            RENDER_SIZE: {width: 2048, height: 2048},
            ATTACK_PENETRATION: 10,
            BADGE_URL: 'screeps-badge://%1',
            metadata,
            // Always boot lightingLayer with PassThroughFilter + ambient so lighting can hot-swap
            // cleanly between normal / low / disabled without recreating the WebGL context.
            lighting: 'normal',
            userOwnerColor: true,
            userFlagColor: true,
            objectFilter: (objects: any[]) =>
              this.layers.showFlags
                ? objects
                : objects.filter((obj: any) => obj && obj.type !== 'flag'),
            gameData: {
              player: this.currentUserId,
              swampTexture: this.layers.swampTexture,
              showFlagsNames: this.layers.showFlagNames,
              showCreepSpeech: this.layers.showCreepSpeech,
              showMyNames: {
                spawns: this.layers.showMySpawnNames,
                creeps: this.layers.showMyCreepNames,
              },
              showEnemyNames: {
                spawns: this.layers.showHostileSpawnNames,
                creeps: this.layers.showHostileCreepNames,
              },
            },
          },
        });

        this.renderer = renderer;
        await renderer.init(this.stageHostEl);

        if (this.destroyed) {
          this.pauseLiveWebGL();
          this.webglBootPromise = null;
          return;
        }

        const initLightingFilters = renderer.world?.layers?.lighting?.filters;
        this.lightingMultiplyFilters =
          Array.isArray(initLightingFilters) && initLightingFilters.length > 0
            ? [...initLightingFilters]
            : null;
        // Keep full-screen lighting pass-through filter at 1x to avoid multiplying
        // full-screen GPU fill cost on high-DPR devices, while letting dynamically
        // created beam BlurFilters inherit renderer.resolution (null) so glow matches
        // the sharp beam stroke pixel grid without jitter.
        if (this.lightingMultiplyFilters) {
          for (const filter of this.lightingMultiplyFilters) {
            if (filter && typeof filter === 'object') {
              filter.resolution = 1;
            }
          }
        }
        if (PIXI.Filter) {
          PIXI.Filter.defaultResolution = null;
        }
        this.syncWorldDisplayOptions();
        this.applyLightingVisualsToStage();

        this.syncRendererSurface();
        const canvas = renderer.app?.view as HTMLCanvasElement | undefined;
        if (canvas) {
          canvas.style.display = 'block';
          canvas.addEventListener('webglcontextlost', evt => {
            evt.preventDefault();
            this.webglReady = false;
            this.syncMetrics();
            this.liveStageRenderedFrames = 0;
            postToRN({type: 'rendererError', message: 'WebGL context lost'});
          });
          canvas.addEventListener('webglcontextrestored', () => {
            postToRN({type: 'rendererError', message: 'WebGL context restored — reloading'});
          });
        }

        this.webglReady = true;
        this.lastWebGLPrewarmError = null;
        if (this.webglBootPromise === bootPromise) {
          this.webglBootPromise = null;
        }

        const ticker = renderer.app?.ticker;
        if (ticker && typeof ticker.add === 'function') {
          if (!this.beforeRenderHookRegistered) {
            const highPriority = this.PIXI?.UPDATE_PRIORITY?.HIGH ?? 25;
            this.beforeRenderHookRegistered = true;
            ticker.add(this.handleBeforeWebGLRender, undefined, highPriority);
            ticker.add(this.handleAfterWebGLRender, undefined, (this.PIXI?.UPDATE_PRIORITY?.LOW ?? -25) - 1);
          }
        }
        this.unobserve?.();
        this.unobserve = observeDraw(renderer.app, () => {
          this.screenDrawCount++;
          if (this.destroyed || this.renderer !== renderer || !this.webglReady || this.webglPaused ||
              !this.foreground || document.hidden || (this.mode === 'seamlessWorld' && !this.stageInView)) return null;
          return this.presentation.lock(renderer, this.latestObjects);
        }, proof => {
          if (this.renderer !== renderer || this.destroyed || !this.webglReady) return;
          this.presentation.complete(proof);
          this.liveStageRenderedFrames++;
        }, this.presentation.baseDrawn);
        this.pauseLiveWebGL();

        if (this.mode === 'singleRoom') {
          const bounds = computeCameraBounds(this.viewportW, this.viewportH);
          this.camera = {
            tilePx: bounds.fitTilePx,
            offsetX: bounds.fitOffsetX,
            offsetY: bounds.fitOffsetY,
          };
          this.syncCameraToRenderer();
          this.drawOverlay();

          const pending = this.queuedSingleRoomMessages.splice(
            0,
            this.queuedSingleRoomMessages.length,
          );
          for (const msg of pending) {
            this.handleMessage(msg);
          }
          postToRN({type: 'ready', protocol: 2});
        } else {
          // In seamlessWorld mode, stay paused/hidden unless a room is actively focused
          if (!this.focusedRoom) {
            this.liveStageVisible = false;
            this.stageClipEl.style.visibility = 'hidden';
            this.stageClipEl.style.clipPath = 'inset(50%)';
          } else if (this.pendingSeamlessFrame) {
            const pending = this.pendingSeamlessFrame;
            this.pendingSeamlessFrame = null;
            this.applySeamlessRoomFrame(pending.payload, pending.forceRoomReset);
            if (
              this.pendingSeamlessDecorations &&
              this.pendingSeamlessDecorations.roomKey === this.activeRoomKey
            ) {
              const pendingDeco = this.pendingSeamlessDecorations;
              this.pendingSeamlessDecorations = null;
              this.stageDecorations(pendingDeco.roomKey, pendingDeco.decorations);
            }
          } else {
            this.scheduleSeamlessRender();
          }
        }
      } catch (err: any) {
        if (this.renderer) {
          try {
            this.pauseLiveWebGL();
          } catch {
            // ignore cleanup errors after partial init failure
          }
          this.renderer = null;
        }
        this.stageHostEl.innerHTML = '';
        this.beforeRenderHookRegistered = false;
        this.unobserve?.();
        this.webglReady = false;
        this.syncMetrics();

        const message = err instanceof Error ? err.message : String(err || 'Renderer init failed');
        this.lastWebGLPrewarmError = message;

        const shouldReportError =
          this.mode === 'singleRoom' ||
          this.webglBootRequestedByLiveFocus ||
          Boolean(this.focusedRoom);
        if (shouldReportError) {
          if (this.mode === 'singleRoom') {
            this.failed = true;
          }
          postToRN({type: 'rendererError', message});
        }
      } finally {
        settled = true;
        if (this.webglBootPromise === bootPromise) {
          this.webglBootPromise = null;
        }
      }
    })();

    if (!settled) {
      this.webglBootPromise = bootPromise;
    }
    return bootPromise;
  }

  // LOW - 1 runs after Application.render. Keep the final camera/proof/fade frame.
  private handleAfterWebGLRender = (): void => {
    if (this.renderLoopMode === 'interactive') this.syncRenderLoop();
  };

  private syncRenderLoop(dirty = false, cameraChanged = false) {
    if (!this.webglReady || this.destroyed) return;
    const mode = roomRenderMode({
      foreground: this.foreground, paused: this.paused, dirty, phase: this.presentation.phase,
      interacting: cameraChanged || !!this.gestures?.isInteracting() || !!this.seamlessGestures?.isInteracting(),
    });
    const target = resolveRoomRenderLoopTarget(mode, this.layers.maxFps);
    if (target.active) {
      this.renderLoopMode = mode;
      if (
        this.webglPaused ||
        this.targetTickerMaxFPS !== target.pixiMaxFps ||
        this.targetFps !== target.targetFps ||
        !this.renderer?.app?.ticker?.started
      ) {
        this.resumeLiveWebGL(mode as 'live' | 'interactive', target.targetFps, target.pixiMaxFps);
      }
    } else {
      this.renderLoopMode = mode;
      if (!this.webglPaused || this.targetTickerMaxFPS !== null) {
        this.pauseLiveWebGL(mode as 'stopped' | 'oneShot');
      }
    }
    return mode;
  }

  // Terrain SVGs (including the mask) can finish after a static layer change.
  // Coalesce their load completions without polling or restarting the ticker.
  private watchPendingTextures(): void {
    const cache = this.PIXI?.utils?.BaseTextureCache;
    if (!cache || !this.foreground || this.presentation.phase !== 'live') return;
    for (const base of Object.values(cache) as any[]) {
      if (base.valid || base.destroyed || this.pendingTextures.has(base)) continue;
      this.pendingTextures.add(base);
      base.once('loaded', () => {
        if (this.destroyed || !this.webglPaused || !this.foreground || this.textureDrawRaf !== null) return;
        this.textureDrawRaf = requestAnimationFrame(() => {
          this.textureDrawRaf = null;
          if (this.webglPaused && this.presentation.phase === 'live') this.requestRoomDraw();
        });
      });
    }
  }

  private requestRoomDraw(): void {
    const mode = this.syncRenderLoop(true);
    if (!this.foreground || this.destroyed) return;
    if (mode === 'oneShot') this.watchPendingTextures();
    if (this.mode === 'seamlessWorld') {
      if (mode === 'oneShot') this.flushSeamlessRender({forceStaticWebGLRender: true});
      else this.scheduleSeamlessRender();
    } else {
      if (mode === 'oneShot') {
        this.manualWebGLRenderCount++;
        this.renderer.app.render();
      }
      this.drawOverlay();
    }
  }

  private pauseLiveWebGL(mode: 'stopped' | 'oneShot' = 'stopped'): void {
    this.renderLoopMode = mode;
    this.targetFps = null;
    this.targetTickerMaxFPS = null;
    if (this.renderer?.animateCheckerTimer != null) {
      clearTimeout(this.renderer.animateCheckerTimer);
      this.renderer.animateCheckerTimer = null;
    }
    this.renderer?.app?.ticker?.stop();
    const shared = this.PIXI?.Ticker?.shared;
    if (shared) {
      // A terrain rebuild can add swamp callbacks while paused. Leave Ticker.system alone.
      shared.autoStart = false;
      shared.stop();
    }
    this.webglPaused = true;
    if (!this.destroyed) {
      this.watchPendingTextures();
      this.seamlessGestures?.syncMotionClock();
      if (this.seamlessRenderDirty && !this.inBeforeWebGLRender) this.scheduleSeamlessRender();
    }
  }

  private resumeLiveWebGL(
    mode: 'live' | 'interactive',
    targetFps: RoomTargetFps,
    pixiMaxFps: number,
  ): void {
    const ticker = this.renderer.app.ticker;
    const shared = this.PIXI.Ticker.shared;
    this.renderLoopMode = mode;
    this.targetFps = targetFps;
    this.targetTickerMaxFPS = pixiMaxFps;
    ticker.maxFPS = pixiMaxFps;
    shared.maxFPS = pixiMaxFps;
    shared.autoStart = true;
    if (shared.count > 0) shared.start();
    if (this.webglPaused || !ticker.started) {
      // GameRenderer.animateChecker and ActionManager both measure wall time.
      const now = Date.now();
      this.renderer.lastAnimationRun = now;
      if (this.renderer.actionManager) this.renderer.actionManager._last = now;
      this.webglPaused = false;
      ticker.start();
      if (this.renderer.animateCheckerTimer == null) this.renderer.animateChecker();
    }
    this.handoffPendingRenderToTickerIfNeeded();
    this.seamlessGestures?.syncMotionClock();
  }

  private clearLiveWebGLRoom(): void {
    this.leavingRoom = null;
    this.presentation.clear();
    this.stageInView = false;
    this.syncPreview(null);
    this.activeRoomKey = null;
    this.syncMetrics();
    this.appliedTerrainSig = null;
    this.lastTerrainObjects = [];
    this.lastGameTime = null;
    this.hasAppliedLiveObjects = false;
    this.latestObjects = [];
    this.latestVisualStr = '';
    this.selectedTile = null;
    this.clearCombatNumbers();
    this.activeDecorations = [];
    this.activeDecorationsRoomKey = null;
    this.pendingSeamlessDecorations = null;
    this.liveStageReadyForFocusedRoom = false;
    this.liveStageRenderedFrames = 0;
    this.liveStageVisible = false;
    this.pendingSeamlessFrame = null;

    if (this.renderer && this.webglReady) {
      this.resetDecorationsOnStage();
      this.terrainCleanup.clear(this.renderer, this.PIXI, SCREEPS_VIEW_BOX);
      try {
        this.renderer.world?.removeAllObjects?.();
        this.renderer.applyState({objects: [], users: {}, gameTime: 0}, 0);
        this.terrainCleanup.record(this.renderer, this.PIXI);
      } catch {
        // ignore reset errors during teardown
      }
    }
  }

  public async bootstrap(): Promise<void> {
    if (this.mode === 'seamlessWorld') {
      // Lazy WebGL boot: world map works immediately with zero WebGL overhead
      postToRN({type: 'ready', protocol: 2});
      return;
    }
    await this.ensureWebGLBooted();
  }

  public handleMessage(msg: OfficialRendererInboundMessage): void {
    if (this.destroyed || this.failed || !msg || typeof msg !== 'object') return;
    if (msg?.type === 'roomClock' || msg?.type === 'setRoom' || msg?.type === 'init' || msg?.type === 'updateFrame') {
      const {revision, seq} = msg.payload;
      if (window.__SCREEPS_VIEW_ID__ !== undefined && revision?.viewId !== window.__SCREEPS_VIEW_ID__) return;
      if (revision && seq) postToRN({type: 'frameReceived', seq, viewId: revision.viewId});
    }
    if (msg?.type === 'roomClock') {
      const {revision, focusId, visual, gameTime, tickDuration} = msg.payload;
      if (focusId !== this.focusId) return;
      const pending = this.pendingSeamlessFrame?.payload;
      if (pending?.revision && sameRoom(pending.revision, revision)) {
        Object.assign(pending, {revision, visual, gameTime, tickDuration});
        return;
      }
      const current = this.presentation.revision;
      if (!current || !sameRoom(current, revision) || current.objectRev !== revision.objectRev) return;
      this.latestVisualStr = visual;
      if (gameTime !== null && gameTime !== this.lastGameTime && this.hasAppliedLiveObjects) {
        this.lastGameTime = gameTime;
        try {
          this.applyLatestStateToWebGL(tickDuration);
        } catch (error) {
          postToRN({type: 'rendererError', message: String(error)});
          return;
        }
      }
      current.clockRev = revision.clockRev;
      this.requestRoomDraw();
      return;
    }
    if (msg?.type === 'foreground') {
      const wasForeground = this.foreground;
      const wasPaused = this.paused;
      this.foreground = msg.payload;
      if (wasForeground !== this.foreground) this.syncMetrics();
      this.paused = msg.paused ?? this.paused;
      this.presentation.setForeground(this.foreground);
      if (!this.foreground) {
        this.gestures?.cancelMotion();
        this.seamlessGestures?.cancelMotion();
        this.stopCombatLoop();
        this.pauseLiveWebGL();
      } else if (!wasForeground) {
        this.handleCombatPauseChange(wasPaused, this.paused);
        if (!this.paused && !this.combatStatic && this.combatNumbers.length > 0) {
          this.ensureCombatLoop();
        }
        this.syncRendererSurface();
        this.requestRoomDraw();
      } else {
        this.handleCombatPauseChange(wasPaused, this.paused);
        this.syncRenderLoop();
      }
      return;
    }
    // Hot-swap badge textures immediately in-place without calling renderer.applyState
    if (msg.type === 'updateBadges') {
      this.syncUserBadgeMap(msg.payload);
      return;
    }

    // Seamless world messages are ALWAYS handled immediately without waiting for WebGL boot
    if (
      msg.type === 'initWorld' ||
      msg.type === 'updateWorldData' ||
      msg.type === 'worldCameraCommand' ||
      msg.type === 'pauseLiveStage'
    ) {
      try {
        switch (msg.type) {
          case 'initWorld':
            this.handleInitWorld(msg.payload);
            break;
          case 'updateWorldData':
            this.handleUpdateWorldData(msg.payload);
            break;
          case 'worldCameraCommand':
            this.handleWorldCameraCommand(msg.payload);
            break;
          case 'pauseLiveStage':
            if (msg.payload?.reason === 'tab_blur' || (!this.leavingRoom && !this.focusedRoom)) this.handlePauseLiveStage();
            break;
        }
      } catch (err: any) {
        const message = err instanceof Error ? err.message : String(err || 'World update error');
        postToRN({type: 'rendererError', message});
      }
      return;
    }

    // Seamless mode live-room messages
    if (this.mode === 'seamlessWorld') {
      try {
        switch (msg.type) {
          case 'init':
          case 'setRoom':
            this.applySeamlessRoomFrame(msg.payload as RoomFramePayload, true);
            break;
          case 'updateFrame':
            this.applySeamlessRoomFrame(
              msg.payload as RoomFramePayload,
              Boolean(msg.payload?.isReset),
            );
            break;
          case 'setSelection':
            this.selectedTile = msg.payload ?? null;
            this.requestRoomDraw();
            break;
          case 'setLayers':
            this.handleSetLayers(msg.payload);
            break;
          case 'setDecorations':
            this.handleSetDecorations(msg.payload);
            break;
          case 'cameraCommand':
            this.handleLegacyCameraCommandInSeamless(msg.payload);
            break;
        }
      } catch (err: any) {
        const message = err instanceof Error ? err.message : String(err || 'Renderer update error');
        postToRN({type: 'rendererError', message});
      }
      return;
    }

    // Legacy singleRoom mode (100% backward compatible)
    if (!this.webglReady) {
      if (msg.type === 'setLayers') {
        this.layers = normalizeOfficialRendererLayerOptions(msg.payload, this.layers);
        return;
      }
      this.queuedSingleRoomMessages.push(msg);
      return;
    }

    try {
      switch (msg.type) {
        case 'init':
        case 'setRoom':
          this.applyRoomPayload(msg.payload as RoomFramePayload, true, true);
          this.requestRoomDraw();
          break;
        case 'updateFrame':
          this.applyRoomPayload(
            msg.payload as RoomFramePayload,
            Boolean(msg.payload?.isReset),
            true,
          );
          this.requestRoomDraw();
          break;
        case 'setSelection':
          this.selectedTile = msg.payload ?? null;
          this.requestRoomDraw();
          break;
        case 'setLayers':
          this.handleSetLayers(msg.payload);
          break;
        case 'setDecorations':
          this.handleSetDecorations(msg.payload);
          break;
        case 'cameraCommand':
          this.handleCameraCommand(msg.payload);
          break;
      }
    } catch (err: any) {
      const message = err instanceof Error ? err.message : String(err || 'Renderer update error');
      postToRN({type: 'rendererError', message});
    }
  }

  private cancelPendingSeamlessRender(): void {
    if (this.seamlessRenderRafId !== null) {
      cancelAnimationFrame(this.seamlessRenderRafId);
      this.seamlessRenderRafId = null;
    }
    this.seamlessRenderDirty = false;
  }

  private scheduleSeamlessRender(): void {
    if (this.destroyed || this.mode !== 'seamlessWorld' || !this.worldInitialized) return;
    this.seamlessRenderDirty = true;

    // When PIXI's master ticker is driving frames (or we are already inside its HIGH pre-render hook),
    // never spawn a second rAF that would run after PIXI app.render() and cause 1-frame lag.
    if (this.inBeforeWebGLRender || this.isLiveTickerDrivingFrame()) {
      if (this.seamlessRenderRafId !== null) {
        cancelAnimationFrame(this.seamlessRenderRafId);
        this.seamlessRenderRafId = null;
      }
      return;
    }

    if (this.seamlessRenderRafId !== null) return;
    this.seamlessRenderRafId = requestAnimationFrame(() => {
      this.seamlessRenderRafId = null;
      if (!this.destroyed && this.seamlessRenderDirty) {
        this.flushSeamlessRender();
      }
    });
  }

  private handleInitWorld(payload: SeamlessInitWorldPayload): void {
    if (!payload) return;
    this.switchToSeamlessMode();
    this.measureViewport();
    this.seamlessGestures?.cancelMotion();
    this.cancelPendingSeamlessRender();
    this.cancelWebGLPrewarm();
    this.stopCombatLoop();
    this.worldRenderer.destroy();

    // Clear and pause any active live WebGL room
    this.clearLiveWebGLRoom();
    this.pauseLiveWebGL();
    this.focusedRoom = null;
    this.lastVisibleWindowSig = '';

    if (isRoomDprCap(payload.maxDpr)) {
      this.layers = {...this.layers, maxDpr: payload.maxDpr};
    }

    this.syncBadgeScope(payload.serverUrl ?? '', payload.authMode ?? null);
    this.worldRenderer.initWorld(payload);
    this.currentUserId = payload.currentUserId ?? null;
    if (this.renderer?.world?.options?.gameData) {
      this.renderer.world.options.gameData.player = this.currentUserId;
    }

    const viewport = {width: this.viewportW, height: this.viewportH};
    const bounds = this.worldRenderer.bounds;
    const initialCellPx =
      payload.initialCellPx !== undefined && Number.isFinite(payload.initialCellPx)
        ? Math.max(SEAMLESS_MIN_CELL_PX, Math.min(SEAMLESS_MAX_CELL_PX, payload.initialCellPx))
        : SEAMLESS_DEFAULT_CELL_PX;

    let targetCam: SeamlessCamera;
    const focusParsed = payload.initialFocusRoom ? parseRoomName(payload.initialFocusRoom) : null;
    if (focusParsed) {
      targetCam = {
        offsetX: viewport.width / 2 - (focusParsed.wx + 0.5) * initialCellPx,
        offsetY: viewport.height / 2 - (focusParsed.wy + 0.5) * initialCellPx,
        cellPx: initialCellPx,
      };
    } else {
      const centerWx = (bounds.minWx + bounds.maxWx + 1) / 2;
      const centerWy = (bounds.minWy + bounds.maxWy + 1) / 2;
      targetCam = {
        offsetX: viewport.width / 2 - centerWx * initialCellPx,
        offsetY: viewport.height / 2 - centerWy * initialCellPx,
        cellPx: initialCellPx,
      };
    }

    this.seamlessCamera = clampSeamlessCamera(targetCam, viewport, bounds);
    this.worldInitialized = true;

    postToRN({type: 'worldReady'});

    const initialFocus = resolveSeamlessZoomFocus({
      currentFocusRoom: null,
      camera: this.seamlessCamera,
      viewport,
      bounds,
    });
    if (initialFocus) {
      this.setSeamlessFocus(initialFocus, 'command');
    }

    this.flushSeamlessRender();

    // Idle prewarm WebGL live renderer after first world map frame paints
    if (!this.focusedRoom) {
      this.scheduleWebGLPrewarm();
    }
  }

  private handleUpdateWorldData(payload: SeamlessUpdateWorldDataPayload): void {
    if (!payload) return;
    if (this.mode !== 'seamlessWorld') return;

    const prevShard = this.worldRenderer.shard;
    const incomingShard =
      typeof payload.shard === 'string' && payload.shard.trim() ? payload.shard.trim() : prevShard;
    const shardChanged = incomingShard !== prevShard;

    if (shardChanged && this.focusedRoom) {
      this.setSeamlessFocus(null, 'shard');
    }

    if (
      payload.resetServerData ||
      payload.serverUrl !== undefined ||
      payload.authMode !== undefined
    ) {
      const nextServerUrl =
        payload.serverUrl !== undefined ? payload.serverUrl : this.worldRenderer.serverUrl;
      const nextAuthMode =
        payload.authMode !== undefined ? payload.authMode : this.worldRenderer.authMode;
      this.syncBadgeScope(nextServerUrl, nextAuthMode);
    }

    this.worldRenderer.applyWorldData(payload);
    if (
      isRoomDprCap(payload.maxDpr) &&
      payload.maxDpr !== this.layers.maxDpr
    ) {
      this.applyLayerBudget({...this.layers, maxDpr: payload.maxDpr});
    }
    if (payload.currentUserId !== undefined) {
      this.currentUserId = payload.currentUserId;
      if (this.renderer?.world?.options?.gameData) {
        this.renderer.world.options.gameData.player = this.currentUserId;
      }
    }

    this.seamlessCamera = clampSeamlessCamera(
      this.seamlessCamera,
      {width: this.viewportW, height: this.viewportH},
      this.worldRenderer.bounds,
    );
    if (shardChanged || payload.resetShardData || payload.resetServerData) {
      this.lastVisibleWindowSig = '';
      this.flushSeamlessRender();
    } else {
      this.scheduleSeamlessRender();
    }
  }

  private handleWorldCameraCommand(cmd: SeamlessWorldCameraCommand): void {
    if (!cmd || this.mode !== 'seamlessWorld' || !this.worldInitialized) return;
    const viewport = {width: this.viewportW, height: this.viewportH};
    const bounds = this.worldRenderer.bounds;

    if (cmd.action === 'focusRoom') {
      const parsed = parseRoomName(cmd.roomName);
      if (!parsed) return;
      const cellPx =
        cmd.cellPx !== undefined && Number.isFinite(cmd.cellPx)
          ? Math.max(SEAMLESS_MIN_CELL_PX, Math.min(SEAMLESS_MAX_CELL_PX, cmd.cellPx))
          : this.seamlessCamera.cellPx;
      const target: SeamlessCamera = {
        offsetX: viewport.width / 2 - (parsed.wx + 0.5) * cellPx,
        offsetY: viewport.height / 2 - (parsed.wy + 0.5) * cellPx,
        cellPx,
      };
      this.seamlessGestures?.animateTo(target, cmd.animate === false ? 0 : 260, 'command');
      return;
    }

    if (cmd.action === 'fitLiveRoom') {
      const fit = computeFitRoomCamera(cmd.roomName, viewport);
      if (!fit) return;
      this.seamlessGestures?.animateTo(fit, cmd.animate === false ? 0 : 280, 'command');
      return;
    }

    if (cmd.action === 'exitLiveToWorld') {
      const targetCellPx =
        cmd.targetCellPx !== undefined && Number.isFinite(cmd.targetCellPx)
          ? Math.max(SEAMLESS_MIN_CELL_PX, Math.min(SEAMLESS_MAX_CELL_PX, cmd.targetCellPx))
          : Math.min(SEAMLESS_LIVE_EXIT_CELL_PX - 40, SEAMLESS_DEFAULT_CELL_PX);

      const center = computeViewportCenterWorld(this.seamlessCamera, viewport, bounds);
      const anchorX = center ? center.worldX : (bounds.minWx + bounds.maxWx + 1) / 2;
      const anchorY = center ? center.worldY : (bounds.minWy + bounds.maxWy + 1) / 2;
      const target: SeamlessCamera = {
        offsetX: viewport.width / 2 - anchorX * targetCellPx,
        offsetY: viewport.height / 2 - anchorY * targetCellPx,
        cellPx: targetCellPx,
      };
      this.seamlessGestures?.animateTo(target, cmd.animate === false ? 0 : 260, 'command');
      return;
    }

    if (cmd.action === 'zoomBy') {
      const factor = Number(cmd.factor);
      if (!Number.isFinite(factor) || factor <= 0) return;
      const centerPt = {x: viewport.width / 2, y: viewport.height / 2};
      const target = computePinchCamera(
        this.seamlessCamera,
        centerPt,
        centerPt,
        factor,
        viewport,
        bounds,
      );
      this.seamlessGestures?.animateTo(target, cmd.animate === false ? 0 : 220, 'zoom');
    }
  }

  private handleLegacyCameraCommandInSeamless(
    cmd: Extract<OfficialRendererInboundMessage, {type: 'cameraCommand'}>['payload'],
  ): void {
    if (!cmd) return;
    if (cmd.action === 'zoomBy') {
      this.handleWorldCameraCommand({action: 'zoomBy', factor: cmd.factor, animate: true});
      return;
    }
    if (cmd.action === 'reset' && this.focusedRoom) {
      this.handleWorldCameraCommand({
        action: 'fitLiveRoom',
        roomName: this.focusedRoom,
        animate: cmd.animate,
      });
      return;
    }
    if (cmd.action === 'focusTile' && this.focusedRoom) {
      const parsed = parseRoomName(this.focusedRoom);
      if (!parsed) return;
      const viewport = {width: this.viewportW, height: this.viewportH};
      const fit = computeFitRoomCamera(this.focusedRoom, viewport);
      if (!fit) return;
      const mult = Number.isFinite(Number(cmd.zoomMultiplier)) ? Number(cmd.zoomMultiplier) : 2.2;
      const nextCellPx = Math.max(
        this.seamlessCamera.cellPx,
        Math.min(SEAMLESS_MAX_CELL_PX, fit.cellPx * mult),
      );
      const tilePx = nextCellPx / 50;
      const target: SeamlessCamera = {
        offsetX: viewport.width / 2 - parsed.wx * nextCellPx - (cmd.x + 0.5) * tilePx,
        offsetY: viewport.height * 0.42 - parsed.wy * nextCellPx - (cmd.y + 0.5) * tilePx,
        cellPx: nextCellPx,
      };
      this.seamlessGestures?.animateTo(target, 240, 'command');
    }
  }

  private handlePauseLiveStage(): void {
    if (this.mode !== 'seamlessWorld') return;
    this.clearLiveWebGLRoom();
    this.pauseLiveWebGL();
    this.stageClipEl.style.visibility = 'hidden';
    this.stageClipEl.style.clipPath = 'inset(50%)';
    this.clearOverlayCanvas();
    if (this.worldInitialized) {
      this.flushSeamlessRender();
    }
  }

  private applySeamlessCamera(
    next: SeamlessCamera,
    reason: SeamlessFocusChangeReason,
    options?: SeamlessCameraUpdateOptions,
  ): void {
    const viewport = {width: this.viewportW, height: this.viewportH};
    const bounds = this.worldRenderer.bounds;
    this.seamlessCamera = clampSeamlessCamera(next, viewport, bounds);

    const nextFocus = resolveSeamlessZoomFocus({
      currentFocusRoom: this.focusedRoom,
      camera: this.seamlessCamera,
      viewport,
      bounds,
    });
    const target = options?.target ? resolveSeamlessZoomFocus({
      currentFocusRoom: this.focusedRoom, camera: options.target, viewport, bounds,
    }) : nextFocus;
    const candidate = target ?? nextFocus;
    if (candidate !== this.focusedRoom) {
      this.setSeamlessFocus(candidate, options?.target ? 'command' : reason);
    }

    if (
      options?.immediate &&
      (!this.isLiveTickerDrivingFrame() || !this.liveStageVisible)
    ) {
      this.flushSeamlessRender();
    } else {
      this.scheduleSeamlessRender();
    }
  }

  private setSeamlessFocus(
    nextRoom: string | null,
    reason: SeamlessFocusChangeReason,
  ): void {
    const normalized = nextRoom ? nextRoom.trim().toUpperCase() : null;
    if (normalized === this.focusedRoom) return;

    const previous = this.focusedRoom;
    this.focusedRoom = normalized;
    this.syncMetrics();
    clearTimeout(this.focusTimer);
    const focusId = ++this.focusId;
    if (!normalized && previous && this.presentation.opacity > 0 && reason !== 'shard') {
      this.leavingRoom = previous;
      this.presentation.exit();
      this.syncRenderLoop();
      this.flushSeamlessRender();
    } else {
      this.clearLiveWebGLRoom();
      this.stageClipEl.style.visibility = 'hidden';
      this.stageClipEl.style.clipPath = 'inset(50%)';
      this.clearOverlayCanvas();
      if (!normalized) this.pauseLiveWebGL();
      else {
        this.cancelWebGLPrewarm();
        if (!this.webglReady) void this.ensureWebGLBooted({isPrewarm: false});
        else this.syncRenderLoop();
      }
    }
    const notify = () => {
      if (focusId !== this.focusId || this.destroyed) return;
      postToRN({type: 'seamlessFocusChanged', focusId, focusedRoom: normalized,
        shard: this.worldRenderer.shard, cellPx: Number(this.seamlessCamera.cellPx.toFixed(2)), reason});
    };
    if (normalized && reason === 'pan') this.focusTimer = setTimeout(notify, 80);
    else notify();
  }

  private applySeamlessRoomFrame(payload: RoomFramePayload, forceRoomReset: boolean): void {
    if (!payload || !this.focusedRoom || payload.focusId !== this.focusId ||
        payload.shard !== this.worldRenderer.shard) return;

    const payloadRoom = String(payload.roomName ?? '').trim().toUpperCase();
    if (payloadRoom && payloadRoom !== this.focusedRoom) {
      // Drop stale frame belonging to a previously focused room
      return;
    }

    if (!this.webglReady) {
      this.pendingSeamlessFrame = mergePendingSeamlessFrame(
        this.pendingSeamlessFrame,
        payload,
        forceRoomReset,
        {
          defaultShard: this.worldRenderer.shard,
          defaultRoomName: this.focusedRoom,
        },
      );
      this.cancelWebGLPrewarm();
      void this.ensureWebGLBooted({isPrewarm: false});
      return;
    }

    this.applyRoomPayload(payload, forceRoomReset, false);
    this.liveStageReadyForFocusedRoom = !!this.presentation.revision?.terrainRev && this.hasAppliedLiveObjects;
    this.requestRoomDraw();
  }

  private emitVisibleWindowIfChanged(visibleWindow: SeamlessVisibleWindow): void {
    const sig = buildVisibleWindowSignature(visibleWindow);
    if (sig !== this.lastVisibleWindowSig) {
      this.lastVisibleWindowSig = sig;
      postToRN({
        type: 'visibleWindowChanged',
        startWx: visibleWindow.startWx,
        endWx: visibleWindow.endWx,
        startWy: visibleWindow.startWy,
        endWy: visibleWindow.endWy,
        cols: visibleWindow.cols,
        rows: visibleWindow.rows,
        rooms: visibleWindow.rooms,
        lod: visibleWindow.lod,
        cellPx: Number(visibleWindow.cellPx.toFixed(2)),
        wantTerrainTiles: Boolean(visibleWindow.wantTerrainTiles),
      });
    }
  }

  private flushSeamlessRender(options?: {forceStaticWebGLRender?: boolean}): void {
    this.cancelPendingSeamlessRender();
    if (this.destroyed || this.mode !== 'seamlessWorld' || !this.worldInitialized) return;

    const viewport = {width: this.viewportW, height: this.viewportH};
    const liveSync = this.syncSeamlessLiveTransform(options);

    const canSkipWorldRender = Boolean(
      liveSync.liveStageVisible &&
        this.liveStageReadyForFocusedRoom &&
        this.presentation.phase === 'live' &&
        isRoomRectCoveringViewport(liveSync.roomRect, viewport, 1),
    );

    let visibleWindow: SeamlessVisibleWindow;
    if (canSkipWorldRender) {
      this.worldRenderSkippedCount += 1;
      visibleWindow = computeSeamlessVisibleWindow(
        viewport,
        this.seamlessCamera,
        this.worldRenderer.bounds,
        1,
      );
    } else {
      this.worldRenderCount += 1;
      visibleWindow = this.worldRenderer.render({
        viewport,
        dpr: resolveWorldMapDpr(undefined, this.layers.maxDpr),
        camera: this.seamlessCamera,
        focusedRoom: this.focusedRoom,
        liveStageVisible: this.liveStageVisible,
        maxDpr: this.layers.maxDpr,
      });
    }

    this.emitVisibleWindowIfChanged(visibleWindow);
  }

  private syncSeamlessLiveTransform(options?: {
    forceStaticWebGLRender?: boolean;
  }): {roomRect: SeamlessRoomScreenRect | null; liveStageVisible: boolean} {
    if (this.mode !== 'seamlessWorld') {
      return {roomRect: null, liveStageVisible: false};
    }

    this.inSyncSeamlessLiveTransform = true;
    try {
      const viewport = {width: this.viewportW, height: this.viewportH};
      const displayRoom = this.focusedRoom ?? this.leavingRoom;
      if (!displayRoom) {
        this.liveStageVisible = false;
        this.stageClipEl.style.visibility = 'hidden';
        this.stageClipEl.style.clipPath = 'inset(50%)';
        this.clearOverlayCanvas();
        this.maybeNotifySeamlessCamera(null);
        return {roomRect: null, liveStageVisible: false};
      }

      const roomRect = computeRoomScreenRect(displayRoom, this.seamlessCamera);
      const clip = computeClipPathInsets(roomRect, viewport);
      this.stageClipEl.style.clipPath = clip.css;

      const canRenderWebGL = Boolean(
        roomRect &&
          clip.isVisible &&
          this.liveStageReadyForFocusedRoom &&
          this.webglReady &&
          this.foreground,
      );

      this.stageInView = canRenderWebGL;
      this.syncPreview(roomRect);
      if (roomRect && this.webglReady && this.renderer?.app?.stage) {
        this.renderer.zoomLevel = roomRect.width / 50 / SCREEPS_CELL_SIZE;
        this.renderer.app.stage.position.x = roomRect.x;
        this.renderer.app.stage.position.y = roomRect.y;

        const tickerRunning = Boolean(
          this.renderer.app.ticker?.started && !this.webglPaused,
        );
        if (
          canRenderWebGL &&
          typeof this.renderer.app.render === 'function' &&
          !tickerRunning && options?.forceStaticWebGLRender
        ) {
          this.manualWebGLRenderCount += 1;
          this.renderer.app.render();
        }
      }

      const opacity = this.presentation.opacity;
      this.stageClipEl.style.opacity = this.overlayCanvasEl.style.opacity = String(opacity);
      const shouldShowWebGL = Boolean(canRenderWebGL && opacity > 0);
      this.liveStageVisible = shouldShowWebGL;
      this.stageClipEl.style.visibility = shouldShowWebGL ? 'visible' : 'hidden';

      if (shouldShowWebGL && roomRect) {
        this.camera = {
          tilePx: roomRect.tilePx,
          offsetX: roomRect.x,
          offsetY: roomRect.y,
        };
        this.drawOverlay(roomRect);
      } else {
        this.clearOverlayCanvas();
      }

      this.maybeNotifySeamlessCamera(roomRect);
      return {roomRect, liveStageVisible: shouldShowWebGL};
    } finally {
      this.inSyncSeamlessLiveTransform = false;
    }
  }

  private handleCameraCommand(
    cmd: Extract<OfficialRendererInboundMessage, {type: 'cameraCommand'}>['payload'],
  ): void {
    if (!cmd) return;
    const bounds = computeCameraBounds(this.viewportW, this.viewportH);

    if (cmd.action === 'reset') {
      this.gestures?.animateTo(
        {
          tilePx: bounds.fitTilePx,
          offsetX: bounds.fitOffsetX,
          offsetY: bounds.fitOffsetY,
        },
        cmd.animate === false ? 0 : 240,
      );
      return;
    }

    if (cmd.action === 'zoomBy') {
      const factor = Number(cmd.factor);
      if (!Number.isFinite(factor) || factor <= 0) return;
      const cur = this.camera;
      const nextTilePx = Math.max(
        bounds.minTilePx,
        Math.min(bounds.maxTilePx, cur.tilePx * factor),
      );
      const cx = this.viewportW / 2;
      const cy = this.viewportH / 2;
      const worldX = (cx - cur.offsetX) / cur.tilePx;
      const worldY = (cy - cur.offsetY) / cur.tilePx;
      this.gestures?.animateTo(
        {
          tilePx: nextTilePx,
          offsetX: cx - worldX * nextTilePx,
          offsetY: cy - worldY * nextTilePx,
        },
        220,
      );
      return;
    }

    if (cmd.action === 'focusTile') {
      const tileX = Number(cmd.x);
      const tileY = Number(cmd.y);
      if (!Number.isFinite(tileX) || !Number.isFinite(tileY)) return;
      const mult = Number.isFinite(Number(cmd.zoomMultiplier)) ? Number(cmd.zoomMultiplier) : 2.6;
      const nextTilePx = Math.max(
        this.camera.tilePx,
        Math.min(bounds.maxTilePx, bounds.fitTilePx * mult),
      );
      this.gestures?.animateTo(
        {
          tilePx: nextTilePx,
          offsetX: this.viewportW / 2 - (tileX + 0.5) * nextTilePx,
          offsetY: this.viewportH * 0.42 - (tileY + 0.5) * nextTilePx,
        },
        240,
      );
    }
  }

  private applyRoomPayload(
    payload: RoomFramePayload,
    forceRoomReset: boolean,
    resetSingleRoomCamera: boolean,
  ): void {
    if (!payload?.revision || !this.renderer) return;
    const rev = payload.revision;
    const previous = this.presentation.revision;
    if (previous && (rev.viewId !== previous.viewId || rev.enterId < previous.enterId ||
        (!forceRoomReset && !sameRoom(previous, rev)))) return;
    const plan = planFrame(previous, rev);
    if (previous && sameRoom(previous, rev) && !forceRoomReset &&
        (previous.objectRev > rev.objectRev || previous.terrainRev > rev.terrainRev)) return;

    const roomName = String(payload.roomName ?? '').trim().toUpperCase();
    let shard = typeof payload.shard === 'string' ? payload.shard.trim() : '';
    if (payload.shard === undefined && roomName && this.activeRoomKey) {
      const sepIdx = this.activeRoomKey.indexOf(':');
      const activeShard = sepIdx >= 0 ? this.activeRoomKey.slice(0, sepIdx) : '';
      const activeRoom = sepIdx >= 0 ? this.activeRoomKey.slice(sepIdx + 1) : this.activeRoomKey;
      if (activeRoom === roomName) {
        shard = activeShard;
      }
    }
    const roomKey = roomName ? `${shard}:${roomName}` : this.activeRoomKey;
    const isRoomSwitch = Boolean(forceRoomReset || (roomKey && roomKey !== this.activeRoomKey));

    if (payload.layerOptions) {
      const prevLighting = this.layers.lighting;
      const prevSwamp = this.layers.swampTexture;
      const prevShowDecorations = this.layers.showDecorations;
      this.applyLayerBudget(normalizeOfficialRendererLayerOptions(payload.layerOptions, this.layers));
      this.syncWorldDisplayOptions();
      if (prevLighting !== this.layers.lighting) {
        this.applyLightingVisualsToStage();
        if (!isRoomSwitch && this.appliedTerrainSig) {
          this.rebuildTerrainForDisplayOptions(true);
        }
      } else if (
        prevShowDecorations !== this.layers.showDecorations &&
        !isRoomSwitch &&
        (this.appliedTerrainSig || this.hasAppliedLiveObjects)
      ) {
        this.applyDecorationsToRenderer(this.activeDecorations, {forceRefresh: true});
      } else if (prevSwamp !== this.layers.swampTexture && !isRoomSwitch && this.appliedTerrainSig) {
        this.rebuildTerrainForDisplayOptions(false);
      }
    }
    if (payload.selectedTile !== undefined) {
      this.selectedTile = payload.selectedTile;
    }
    if (payload.currentUserId !== undefined) {
      this.currentUserId = payload.currentUserId;
      if (this.renderer.world?.options?.gameData) {
        this.renderer.world.options.gameData.player = this.currentUserId;
      }
    }

    if (isRoomSwitch) {
      if (previous || resetSingleRoomCamera) this.presentation.clear();
      if (!resetSingleRoomCamera) {
        this.stageClipEl.style.visibility = 'hidden';
        this.clearOverlayCanvas();
      }
      this.latestObjects = [];
      this.latestUsers = {};
      this.clearCombatNumbers();
      this.activeRoomKey = roomKey;
      this.syncMetrics();
      this.appliedTerrainSig = null;
      this.lastTerrainObjects = [];
      this.lastGameTime = null;
      this.hasAppliedLiveObjects = false;
      this.liveStageRenderedFrames = 0;
      this.activeDecorations = [];
      this.activeDecorationsRoomKey = null;
      this.resetDecorationsOnStage();
      this.terrainCleanup.clear(this.renderer, this.PIXI, SCREEPS_VIEW_BOX);
      try {
        this.renderer.world?.removeAllObjects?.();
        this.renderer.applyState({objects: [], users: {}, gameTime: 0}, 0);
        this.terrainCleanup.record(this.renderer, this.PIXI);
      } catch {
        // ignore empty reset errors
      }
      if (resetSingleRoomCamera) {
        const bounds = computeCameraBounds(this.viewportW, this.viewportH);
        this.gestures?.cancelMotion();
        this.camera = {
          tilePx: bounds.fitTilePx,
          offsetX: bounds.fitOffsetX,
          offsetY: bounds.fitOffsetY,
        };
        this.syncCameraToRenderer();
      }
    }

    // Already resident styles can participate in the first terrain pass.
    const resident = isRoomSwitch && this.layers.showDecorations && payload.decorations?.length &&
      this.decorationStage.resident(this.PIXI, this.collectDecorationDataUris(payload.decorations));
    if (resident && payload.decorations) {
      this.activeDecorations = payload.decorations;
      this.activeDecorationsRoomKey = roomKey;
      this.renderer.world.decorations = payload.decorations;
    }

    // Apply terrain if provided and changed
    const hasEncodedTerrain =
      typeof payload.terrainEncoded === 'string' && /^[0-3]{2500}$/.test(payload.terrainEncoded);
    const hasTerrainObjects =
      Array.isArray(payload.terrainObjects) && payload.terrainObjects.length > 0;
    if (hasEncodedTerrain || hasTerrainObjects) {
      const sig = hasEncodedTerrain
        ? `${roomKey ?? ''}:${payload.terrainEncoded}`
        : `${roomKey ?? ''}:len:${payload.terrainObjects?.length ?? 0}`;
      if (sig !== this.appliedTerrainSig) {
        this.terrainCleanup.clear(this.renderer, this.PIXI, SCREEPS_VIEW_BOX);
        const terrainObjs = hasTerrainObjects
          ? payload.terrainObjects!
          : buildOfficialTerrainObjects(payload.terrainEncoded, roomName);
        this.lastTerrainObjects = terrainObjs;
        this.renderer.setTerrain(terrainObjs);
        this.terrainCleanup.record(this.renderer, this.PIXI);
        this.appliedTerrainSig = sig;
      }
    }

    if (payload.serverUrl !== undefined || payload.authMode !== undefined) {
      const nextServerUrl =
        payload.serverUrl !== undefined ? payload.serverUrl : this.activeRoomServerUrl;
      const nextAuthMode =
        payload.authMode !== undefined ? payload.authMode : this.activeRoomAuthMode;
      this.syncBadgeScope(nextServerUrl, nextAuthMode);
    }

    if (resident) this.applyDecorationsToRenderer(this.activeDecorations, {forceRefresh: false});
    if (payload.users && typeof payload.users === 'object') {
      this.latestUsers = payload.users;
      this.syncUserBadges(payload.users);
    }

    if (typeof payload.visual === 'string') {
      this.latestVisualStr = payload.visual;
    }

    const incomingObjects = Array.isArray(payload.objects) ? payload.objects : null;
    const rawGameTime =
      typeof payload.gameTime === 'number' && Number.isFinite(payload.gameTime)
        ? payload.gameTime
        : null;
    const nextGameTime = rawGameTime ?? (this.lastGameTime ?? 0);

    if (!rev.objectRev || !incomingObjects || (!incomingObjects.length && !payload.confirmedEmpty)) {
      this.presentation.apply({...rev, objectRev: 0}, this.renderer.app.stage.terrainObjects, false);
      if (!resident && payload.decorations && roomKey) this.stageDecorations(roomKey, payload.decorations);
      return;
    }
    if (!isRoomSwitch && plan === 'skip') {
      return;
    }
    this.latestObjects = incomingObjects;

    let tickDuration = 0;
    if (!isRoomSwitch && !payload.isReset && this.hasAppliedLiveObjects) {
      const requested = Number(payload.tickDuration);
      if (
        Number.isFinite(requested) &&
        requested > 0 &&
        this.lastGameTime !== null &&
        nextGameTime > this.lastGameTime &&
        nextGameTime - this.lastGameTime <= 2
      ) {
        tickDuration = Math.max(0.06, Math.min(3.5, requested));
      }
    }
    this.lastGameTime = nextGameTime;
    this.applyLatestStateToWebGL(tickDuration);
    this.applyCombatNumbersFromPayload(payload.combatNumbers, isRoomSwitch);
    this.hasAppliedLiveObjects = true;
    const hasWalls = this.lastTerrainObjects.some(tile => tile.type === 'wall') ||
      this.latestObjects.some(obj => obj.type === 'constructedWall');
    this.presentation.apply({...rev, terrainRev: this.appliedTerrainSig ? rev.terrainRev : 0},
      this.renderer.app.stage.terrainObjects, hasWalls);
    if (!resident && payload.decorations && roomKey) this.stageDecorations(roomKey, payload.decorations);
    if (
      this.layers.showDecorations &&
      this.activeDecorations.length > 0 &&
      this.activeDecorationsRoomKey === this.activeRoomKey &&
      this.renderer.world?.decorations !== this.activeDecorations
    ) {
      this.applyDecorationsToRenderer(this.activeDecorations, {forceRefresh: true});
    }
  }

  private applyLatestStateToWebGL(tickDuration: number): void {
    if (!this.renderer || !this.webglReady) return;

    const objectsForWebGL = this.layers.effects
      ? this.latestObjects
      : this.latestObjects.map(obj => {
          if (!obj || !obj.actionLog || typeof obj.actionLog !== 'object') return obj;
          const nextActionLog: Record<string, unknown> = {...obj.actionLog};
          let mutated = false;
          for (const key of ACTION_EFFECT_KEYS) {
            if (key in nextActionLog) {
              delete nextActionLog[key];
              mutated = true;
            }
          }
          return mutated ? {...obj, actionLog: nextActionLog} : obj;
        });

    this.renderer.applyState(
      {
        objects: objectsForWebGL,
        users: this.latestUsers,
        gameTime: this.lastGameTime ?? 0,
      },
      this.paused ? 0 : tickDuration,
    );
    this.terrainCleanup.record(this.renderer, this.PIXI);
  }
}

function startHost(): void {
  try {
    const host = new OfficialRoomHost();
    window.__SCREEPS_RECEIVE__ = msg => host.handleMessage(msg);
    window.__SCREEPS_DEBUG_STATE__ = () => host.getDebugState();
    void host.bootstrap();
  } catch (err: any) {
    postToRN({
      type: 'rendererError',
      message: err instanceof Error ? err.message : String(err || 'Bootstrap failed'),
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startHost, {once: true});
} else {
  startHost();
}
