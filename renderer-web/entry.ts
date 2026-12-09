import {
  attachRoomGestures,
  clampCameraState,
  computeCameraBounds,
  type GestureController,
} from './gesture-controller.ts';
import {
  drawOverlayCanvas,
  type CameraState,
  type OverlayEntity,
  type OverlayLayerOptions,
  type OverlayTileCoord,
  type OverlayUser,
} from './overlay-renderer.ts';

declare global {
  interface Window {
    PIXI?: any;
    GameRenderer?: any;
    RENDERER_METADATA?: any;
    __SCREEPS_INLINE_RESOURCES__?: Record<string, string>;
    __SCREEPS_RECEIVE__?: (message: BridgeInboundMessage) => void;
    ReactNativeWebView?: {
      postMessage: (data: string) => void;
    };
  }
}

interface TerrainTileObject {
  type: 'wall' | 'swamp';
  x: number;
  y: number;
  room: string;
}

interface RendererUserRecord extends OverlayUser {
  _id: string;
  username: string;
  color: string;
  badgeDataUri?: string;
}

interface RoomFramePayload {
  roomName?: string;
  shard?: string;
  terrainEncoded?: string | null;
  terrainObjects?: TerrainTileObject[];
  objects?: Array<Record<string, any>>;
  users?: Record<string, RendererUserRecord>;
  flags?: Array<Record<string, any>>;
  visual?: string;
  gameTime?: number | null;
  tickDuration?: number;
  currentUserId?: string | null;
  layerOptions?: Partial<OverlayLayerOptions>;
  selectedTile?: OverlayTileCoord | null;
  isReset?: boolean;
}

type BridgeInboundMessage =
  | {type: 'init'; payload: RoomFramePayload}
  | {type: 'setRoom'; payload: RoomFramePayload}
  | {type: 'updateFrame'; payload: RoomFramePayload}
  | {type: 'setSelection'; payload: OverlayTileCoord | null}
  | {type: 'setLayers'; payload: Partial<OverlayLayerOptions>}
  | {
      type: 'cameraCommand';
      payload:
        | {action: 'zoomBy'; factor: number}
        | {action: 'reset'; animate?: boolean}
        | {action: 'focusTile'; x: number; y: number; zoomMultiplier?: number};
    };

const SCREEPS_CELL_SIZE = 100;
const SCREEPS_VIEW_BOX = 5000;
const MAX_DPR = 3;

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
    window.ReactNativeWebView?.postMessage(JSON.stringify(msg));
  } catch {
    // ignore postMessage errors in standalone browser preview
  }
}

function resolveDpr(): number {
  const raw = Number(window.devicePixelRatio || 1);
  if (!Number.isFinite(raw) || raw <= 1) return 1;
  return Math.min(raw, MAX_DPR);
}

function buildTerrainObjectsFromEncoded(
  terrainEncoded: string | null | undefined,
  roomName: string,
): TerrainTileObject[] {
  if (typeof terrainEncoded !== 'string' || terrainEncoded.length !== 2500) return [];
  const list: TerrainTileObject[] = [];
  for (let y = 0; y < 50; y++) {
    const rowOff = y * 50;
    for (let x = 0; x < 50; x++) {
      const code = terrainEncoded.charCodeAt(rowOff + x) - 48;
      if (code & 1) {
        list.push({type: 'wall', x, y, room: roomName});
      } else if (code & 2) {
        list.push({type: 'swamp', x, y, room: roomName});
      }
    }
  }
  return list;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

function rasterizeSvgToCanvas(
  img: HTMLImageElement,
  forcedSize?: number,
): {canvas: HTMLCanvasElement; resolution: number} | null {
  const natW = img.naturalWidth || img.width || 100;
  const natH = img.naturalHeight || img.height || 100;
  if (natW <= 0 || natH <= 0) return null;

  let resolution = 1;
  let canvasW = Math.round(natW);
  let canvasH = Math.round(natH);

  if (forcedSize && forcedSize > 0) {
    canvasW = forcedSize;
    canvasH = forcedSize;
    resolution = 1;
  } else {
    const maxDim = Math.max(natW, natH);
    resolution = Math.min(4, Math.max(2, Math.ceil(200 / Math.max(1, maxDim))));
    while (resolution > 1 && Math.max(natW * resolution, natH * resolution) > 512) {
      resolution -= 1;
    }
    canvasW = Math.max(1, Math.round(natW * resolution));
    canvasH = Math.max(1, Math.round(natH * resolution));
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.drawImage(img, 0, 0, canvasW, canvasH);
  return {canvas, resolution};
}

function clearRendererTerrainArtifacts(renderer: any, PIXI: any): void {
  const terrainObjects = renderer?.app?.stage?.terrainObjects;
  if (!terrainObjects) return;

  if (Array.isArray(terrainObjects.swampObjects)) {
    for (const obj of terrainObjects.swampObjects) {
      try {
        obj?.destroy?.(Boolean(obj._generatedSvgTexture));
      } catch {
        // ignore
      }
    }
    terrainObjects.swampObjects = [];
  }

  if (Array.isArray(terrainObjects.wallObjects)) {
    for (const obj of terrainObjects.wallObjects) {
      try {
        const isRenderTexture = Boolean(obj?.baseTexture && !('texture' in obj));
        obj?.destroy?.(isRenderTexture ? true : Boolean(obj._generatedSvgTexture));
      } catch {
        // ignore
      }
    }
    terrainObjects.wallObjects = [];
  }

  if (terrainObjects.rampartsObjects && typeof terrainObjects.rampartsObjects === 'object') {
    for (const entry of Object.values(terrainObjects.rampartsObjects) as Array<any>) {
      try {
        entry?.sprite?.destroy?.(Boolean(entry.sprite._generatedSvgTexture));
      } catch {
        // ignore
      }
    }
    terrainObjects.rampartsObjects = {};
  }

  const wallMask = terrainObjects.wallMask;
  if (wallMask) {
    const emptyTex = PIXI?.Texture?.EMPTY || null;
    if (wallMask._generatedSvgTexture && wallMask.texture && wallMask.texture !== emptyTex) {
      const prevMaskTex = wallMask.texture;
      if (emptyTex) {
        wallMask.texture = emptyTex;
        try {
          prevMaskTex.destroy?.(true);
        } catch {
          // ignore
        }
      }
    }
    wallMask._generatedSvgTexture = false;
  }

  terrainObjects.previousSwamps = [];
  terrainObjects.previousWalls = [];
  terrainObjects.previousSwampsMd5 = null;
  terrainObjects.previousWallsMd5 = null;
}

class OfficialRoomHost {
  private viewportEl: HTMLElement;
  private stageHostEl: HTMLElement;
  private overlayCanvasEl: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;

  private PIXI: any = null;
  private renderer: any = null;
  private gestures: GestureController | null = null;
  private ready = false;
  private failed = false;

  private viewportW = 375;
  private viewportH = 667;
  private camera: CameraState = {tilePx: 7, offsetX: 12, offsetY: 140};

  private activeRoomKey: string | null = null;
  private appliedTerrainSig: string | null = null;
  private currentUserId: string | null = null;
  private lastGameTime: number | null = null;

  private layers: OverlayLayerOptions = {
    visuals: true,
    effects: true,
    labels: true,
    grid: false,
  };
  private selectedTile: OverlayTileCoord | null = null;
  private latestVisualStr = '';
  private latestObjects: Array<Record<string, any>> = [];
  private latestUsers: Record<string, RendererUserRecord> = {};

  private badgeDataUriByUsername = new Map<string, string>();
  private badgeLoadedUriByUsername = new Map<string, string>();
  private badgeTextureByUsername = new Map<string, any>();

  private queuedMessages: BridgeInboundMessage[] = [];
  private lastCameraNotifyAt = 0;
  private tweenWindowUntilMs = 0;
  private pendingFinalTweenSync = false;
  private lastSyncedLabelPositions = new Map<string, OverlayTileCoord>();
  private tickerHookRegistered = false;

  constructor() {
    const vp = document.getElementById('viewport');
    const stage = document.getElementById('stage-host');
    const overlay = document.getElementById('overlay-canvas') as HTMLCanvasElement | null;
    if (!vp || !stage || !overlay) {
      throw new Error('Missing renderer host DOM elements');
    }

    this.viewportEl = vp;
    this.stageHostEl = stage;
    this.overlayCanvasEl = overlay;
    this.overlayCtx = overlay.getContext('2d');

    this.measureViewport();
    const bounds = computeCameraBounds(this.viewportW, this.viewportH);
    this.camera = {
      tilePx: bounds.fitTilePx,
      offsetX: bounds.fitOffsetX,
      offsetY: bounds.fitOffsetY,
    };

    this.gestures = attachRoomGestures(this.viewportEl, {
      getCamera: () => this.camera,
      getViewportSize: () => ({width: this.viewportW, height: this.viewportH}),
      setCamera: next => {
        this.camera = next;
        this.syncCameraToRenderer();
        this.drawOverlay();
        this.maybeNotifyCamera();
      },
      onTileTap: (x, y) => {
        postToRN({type: 'tileTap', x, y});
      },
    });

    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(this.handleResize);
      ro.observe(this.viewportEl);
    }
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
    if (prevW === this.viewportW && prevH === this.viewportH) return;

    this.syncRendererSurface();
    this.camera = clampCameraState(this.camera, this.viewportW, this.viewportH);
    this.syncCameraToRenderer();
    this.drawOverlay();
  };

  private syncRendererSurface(): void {
    const dpr = resolveDpr();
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

  private syncCameraToRenderer(): void {
    if (!this.ready || !this.renderer?.app?.stage) return;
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

  private resolveLiveEntityTileCoords(obj: Record<string, any>): OverlayTileCoord | null {
    const id = typeof obj?._id === 'string' ? obj._id : '';
    if (id) {
      const rootContainer = this.renderer?.world?.gameObjects?.[id]?.rootContainer;
      const px = Number(rootContainer?.position?.x);
      const py = Number(rootContainer?.position?.y);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        const tx = px / SCREEPS_CELL_SIZE;
        const ty = py / SCREEPS_CELL_SIZE;
        if (tx >= -2 && tx <= 52 && ty >= -2 && ty <= 52) {
          return {x: tx, y: ty};
        }
      }
    }
    const fallbackX = Number(obj?.x);
    const fallbackY = Number(obj?.y);
    if (Number.isFinite(fallbackX) && Number.isFinite(fallbackY)) {
      return {x: fallbackX, y: fallbackY};
    }
    return null;
  }

  private collectLivePositions(): {map: Map<string, OverlayTileCoord>; changed: boolean} {
    const map = new Map<string, OverlayTileCoord>();
    let changed = false;

    for (let i = 0; i < this.latestObjects.length; i++) {
      const obj = this.latestObjects[i];
      if (!obj || (obj.type !== 'creep' && obj.type !== 'powerCreep')) continue;
      const id = typeof obj._id === 'string' ? obj._id : '';
      if (!id) continue;
      const coords = this.resolveLiveEntityTileCoords(obj);
      if (!coords) continue;
      map.set(id, coords);
      const prev = this.lastSyncedLabelPositions.get(id);
      if (!prev || Math.abs(prev.x - coords.x) > 0.002 || Math.abs(prev.y - coords.y) > 0.002) {
        changed = true;
      }
    }

    if (map.size !== this.lastSyncedLabelPositions.size) {
      changed = true;
    }

    return {map, changed};
  }

  private handleRendererTick = (): void => {
    if (!this.ready || !this.layers.labels) return;
    const now = performance.now();
    if (now <= this.tweenWindowUntilMs) {
      const {changed} = this.collectLivePositions();
      if (changed) {
        this.drawOverlay();
      }
      return;
    }
    if (this.pendingFinalTweenSync) {
      this.pendingFinalTweenSync = false;
      this.drawOverlay();
    }
  };

  private drawOverlay(): void {
    if (!this.overlayCtx) return;
    const dpr = resolveDpr();
    const targetW = Math.round(this.viewportW * dpr);
    const targetH = Math.round(this.viewportH * dpr);
    if (this.overlayCanvasEl.width !== targetW || this.overlayCanvasEl.height !== targetH) {
      this.overlayCanvasEl.width = targetW;
      this.overlayCanvasEl.height = targetH;
      this.overlayCanvasEl.style.width = `${this.viewportW}px`;
      this.overlayCanvasEl.style.height = `${this.viewportH}px`;
    }
    const {map: livePositions} = this.layers.labels
      ? this.collectLivePositions()
      : {map: new Map<string, OverlayTileCoord>()};
    this.lastSyncedLabelPositions = livePositions;

    this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawOverlayCanvas(this.overlayCtx, {
      width: this.viewportW,
      height: this.viewportH,
      camera: this.camera,
      layers: this.layers,
      visualStr: this.latestVisualStr,
      objects: this.latestObjects as OverlayEntity[],
      users: this.latestUsers,
      currentUserId: this.currentUserId,
      selectedTile: this.selectedTile,
      livePositions,
    });
  }

  private registerPixiExtensions(PIXI: any): void {
    if (!PIXI) return;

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
        try {
          const username = decodeURIComponent(url.slice('screeps-badge://'.length));
          const dataUri = this.badgeDataUriByUsername.get(username);
          if (!dataUri) return PIXI.Texture.EMPTY;
          const img = await loadImageElement(dataUri);
          const raster = rasterizeSvgToCanvas(img, 128);
          const base = raster
            ? new PIXI.BaseTexture(raster.canvas, {resolution: 1})
            : new PIXI.BaseTexture(img);
          const tex = new PIXI.Texture(base);
          this.badgeLoadedUriByUsername.set(username, dataUri);
          this.badgeTextureByUsername.set(username, tex);
          return tex;
        } catch {
          return PIXI.Texture.EMPTY;
        }
      },
    });
  }

  private syncUserBadges(users: Record<string, RendererUserRecord>): void {
    if (!users || typeof users !== 'object') return;
    for (const user of Object.values(users)) {
      if (!user || typeof user.username !== 'string' || !user.username) continue;
      if (typeof user.badgeDataUri !== 'string' || !user.badgeDataUri.startsWith('data:image/')) {
        continue;
      }

      const username = user.username;
      const nextUri = user.badgeDataUri;
      const prevUri = this.badgeDataUriByUsername.get(username);
      this.badgeDataUriByUsername.set(username, nextUri);

      // Hot-swap already-loaded badge texture in place when real official SVG arrives from RN
      const existingTex = this.badgeTextureByUsername.get(username);
      if (
        existingTex &&
        !existingTex.destroyed &&
        existingTex.baseTexture &&
        prevUri !== nextUri &&
        this.badgeLoadedUriByUsername.get(username) !== nextUri &&
        this.PIXI
      ) {
        this.badgeLoadedUriByUsername.set(username, nextUri);
        void loadImageElement(nextUri)
          .then(img => {
            if (existingTex.destroyed || !existingTex.baseTexture) return;
            const raster = rasterizeSvgToCanvas(img, 128);
            const resource = raster
              ? new this.PIXI.CanvasResource(raster.canvas)
              : new this.PIXI.ImageResource(img);
            existingTex.baseTexture.setResource(resource);
            existingTex.baseTexture.update();
          })
          .catch(() => {
            // keep existing fallback texture on decode error
          });
      }
    }
  }

  public async bootstrap(): Promise<void> {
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

      GameRenderer.compileMetadata(metadata);

      const dpr = resolveDpr();
      if (PIXI.settings?.RENDER_OPTIONS) {
        PIXI.settings.RENDER_OPTIONS.resolution = dpr;
        PIXI.settings.RENDER_OPTIONS.autoDensity = true;
      }

      const resourceMap = window.__SCREEPS_INLINE_RESOURCES__ || {};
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
          lighting: 'normal',
          userOwnerColor: true,
          userFlagColor: true,
          gameData: {
            player: this.currentUserId,
            swampTexture: 'animated',
            showFlagsNames: false,
            showCreepSpeech: false,
            showMyNames: {spawns: false, creeps: false},
            showEnemyNames: {spawns: false, creeps: false},
          },
        },
      });

      this.renderer = renderer;
      await renderer.init(this.stageHostEl);

      this.syncRendererSurface();
      const canvas = renderer.app?.view as HTMLCanvasElement | undefined;
      if (canvas) {
        canvas.style.display = 'block';
        canvas.addEventListener('webglcontextlost', evt => {
          evt.preventDefault();
          this.ready = false;
          postToRN({type: 'rendererError', message: 'WebGL context lost'});
        });
        canvas.addEventListener('webglcontextrestored', () => {
          postToRN({type: 'rendererError', message: 'WebGL context restored — reloading'});
        });
      }

      this.ready = true;
      const ticker = renderer.app?.ticker;
      if (ticker && typeof ticker.add === 'function' && !this.tickerHookRegistered) {
        this.tickerHookRegistered = true;
        ticker.add(this.handleRendererTick);
      }
      const bounds = computeCameraBounds(this.viewportW, this.viewportH);
      this.camera = {
        tilePx: bounds.fitTilePx,
        offsetX: bounds.fitOffsetX,
        offsetY: bounds.fitOffsetY,
      };
      this.syncCameraToRenderer();
      this.drawOverlay();

      // Drain any messages queued before WebGL finished booting
      const pending = this.queuedMessages.splice(0, this.queuedMessages.length);
      for (const msg of pending) {
        this.handleMessage(msg);
      }

      postToRN({type: 'ready'});
    } catch (err: any) {
      this.failed = true;
      const message = err instanceof Error ? err.message : String(err || 'Renderer init failed');
      postToRN({type: 'rendererError', message});
    }
  }

  public handleMessage(msg: BridgeInboundMessage): void {
    if (this.failed || !msg || typeof msg !== 'object') return;
    if (!this.ready) {
      this.queuedMessages.push(msg);
      return;
    }

    try {
      switch (msg.type) {
        case 'init':
        case 'setRoom':
          this.applyRoomPayload(msg.payload, true);
          break;
        case 'updateFrame':
          this.applyRoomPayload(msg.payload, Boolean(msg.payload?.isReset));
          break;
        case 'setSelection':
          this.selectedTile = msg.payload ?? null;
          this.drawOverlay();
          break;
        case 'setLayers': {
          const prevEffects = this.layers.effects;
          this.layers = {
            ...this.layers,
            ...(msg.payload || {}),
          };
          if (prevEffects !== this.layers.effects) {
            this.applyLatestStateToWebGL(0);
          }
          this.drawOverlay();
          break;
        }
        case 'cameraCommand':
          this.handleCameraCommand(msg.payload);
          break;
      }
    } catch (err: any) {
      const message = err instanceof Error ? err.message : String(err || 'Renderer update error');
      postToRN({type: 'rendererError', message});
    }
  }

  private handleCameraCommand(
    cmd: Extract<BridgeInboundMessage, {type: 'cameraCommand'}>['payload'],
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

  private applyRoomPayload(payload: RoomFramePayload, forceRoomReset: boolean): void {
    if (!payload || !this.renderer) return;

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
      this.layers = {
        ...this.layers,
        ...payload.layerOptions,
      };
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
      this.activeRoomKey = roomKey;
      this.appliedTerrainSig = null;
      this.lastGameTime = null;
      this.tweenWindowUntilMs = 0;
      this.pendingFinalTweenSync = false;
      this.lastSyncedLabelPositions.clear();
      clearRendererTerrainArtifacts(this.renderer, this.PIXI);
      try {
        this.renderer.applyState({objects: [], users: {}, gameTime: 0}, 0);
      } catch {
        // ignore empty reset errors
      }
      const bounds = computeCameraBounds(this.viewportW, this.viewportH);
      this.gestures?.cancelMotion();
      this.camera = {
        tilePx: bounds.fitTilePx,
        offsetX: bounds.fitOffsetX,
        offsetY: bounds.fitOffsetY,
      };
      this.syncCameraToRenderer();
    }

    // Apply terrain if provided and changed
    const hasEncodedTerrain =
      typeof payload.terrainEncoded === 'string' && payload.terrainEncoded.length === 2500;
    const hasTerrainObjects = Array.isArray(payload.terrainObjects) && payload.terrainObjects.length > 0;
    if (hasEncodedTerrain || hasTerrainObjects) {
      const sig = hasEncodedTerrain
        ? `${roomKey ?? ''}:${payload.terrainEncoded}`
        : `${roomKey ?? ''}:len:${payload.terrainObjects?.length ?? 0}`;
      if (sig !== this.appliedTerrainSig) {
        clearRendererTerrainArtifacts(this.renderer, this.PIXI);
        const terrainObjs = hasTerrainObjects
          ? payload.terrainObjects!
          : buildTerrainObjectsFromEncoded(payload.terrainEncoded, roomName);
        this.renderer.setTerrain(terrainObjs);
        this.appliedTerrainSig = sig;
      }
    }

    if (payload.users && typeof payload.users === 'object') {
      this.latestUsers = payload.users;
      this.syncUserBadges(payload.users);
    }

    if (Array.isArray(payload.objects)) {
      this.latestObjects = payload.objects;
    }

    if (typeof payload.visual === 'string') {
      this.latestVisualStr = payload.visual;
    }

    const nextGameTime =
      typeof payload.gameTime === 'number' && Number.isFinite(payload.gameTime)
        ? payload.gameTime
        : this.lastGameTime ?? 0;

    let tickDuration = 0;
    if (!isRoomSwitch && !payload.isReset) {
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
    if (tickDuration > 0) {
      this.tweenWindowUntilMs = performance.now() + (tickDuration + 0.25) * 1000;
      this.pendingFinalTweenSync = true;
    } else {
      this.tweenWindowUntilMs = 0;
      this.pendingFinalTweenSync = false;
    }

    this.applyLatestStateToWebGL(tickDuration);
    this.drawOverlay();
  }

  private applyLatestStateToWebGL(tickDuration: number): void {
    if (!this.renderer || !this.ready) return;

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
      tickDuration,
    );
  }
}

function startHost(): void {
  try {
    const host = new OfficialRoomHost();
    window.__SCREEPS_RECEIVE__ = msg => host.handleMessage(msg);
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
