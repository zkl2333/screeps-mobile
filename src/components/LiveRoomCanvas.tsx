import * as Haptics from 'expo-haptics';
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {LayoutChangeEvent, StyleSheet, View} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import {scheduleOnRN} from 'react-native-worklets';

import {
  CREEP_BODY_PART_COLORS,
  summarizeCreepBody,
} from '@core/live-room-inspector';
import {
  getFlagColorHex,
  isSpawningCreep,
  isSpawnSpawningState,
  type LiveRoomActionBeam,
  type LiveRoomObject,
  type LiveRoomVisualItem,
  type NormalizedLiveRoom,
} from '@core/live-room-state';
import {getResourceVisualBadge} from '@core/market';
import {decodeTerrainRuns} from '@core/terrain';
import {getMineralColor} from '@core/world-map';
import type {LiveRoomLayerOptions, LiveRoomTileCoord} from '@/stores/useLiveRoomStore';

const BOARD_SIZE = 1000;
const GRID_COUNT = 50;
const TILE = BOARD_SIZE / GRID_COUNT; // 20 SVG units per tile

export interface LiveRoomCanvasHandle {
  zoomBy: (factor: number) => void;
  resetFit: (animate?: boolean) => void;
  focusTile: (x: number, y: number, zoomMultiplier?: number) => void;
}

interface LiveRoomCanvasProps {
  roomName: string;
  terrainEncoded: string | null;
  normalized: NormalizedLiveRoom;
  gameTime: number | null;
  currentUserId: string | null;
  selectedTile: LiveRoomTileCoord | null;
  layers: LiveRoomLayerOptions;
  onSelectTile: (tile: LiveRoomTileCoord) => void;
}

function buildGridPath(): string {
  const parts: string[] = [];
  for (let i = 1; i < GRID_COUNT; i++) {
    parts.push(`M${i} 0V50`);
    parts.push(`M0 ${i}H50`);
  }
  return parts.join('');
}

const GRID_50_PATH = buildGridPath();

interface StaticTerrainLayerProps {
  terrainEncoded: string | null;
  showGrid: boolean;
  lighting: LiveRoomLayerOptions['lighting'];
  swampTexture: LiveRoomLayerOptions['swampTexture'];
}

const StaticTerrainLayer = memo(function StaticTerrainLayer({
  terrainEncoded,
  showGrid,
  lighting,
  swampTexture,
}: StaticTerrainLayerProps) {
  const decoded = useMemo(
    () => (terrainEncoded ? decodeTerrainRuns(terrainEncoded) : null),
    [terrainEncoded],
  );
  const floorFill =
    lighting === 'disabled' ? '#36373C' : lighting === 'low' ? '#303136' : '#2B2B2E';
  const swampFill =
    swampTexture === 'disabled'
      ? '#34401B'
      : lighting === 'disabled'
        ? '#2E4322'
        : '#25341E';

  return (
    <Svg width={BOARD_SIZE} height={BOARD_SIZE} viewBox="0 0 50 50">
      {/* Classic Screeps dark tactical room floor */}
      <Rect x={0} y={0} width={50} height={50} fill={floorFill} />
      {decoded?.valid && decoded.swampPath ? (
        <Path d={decoded.swampPath} fill={swampFill} />
      ) : null}
      {decoded?.valid && decoded.wallPath ? (
        <>
          <Path d={decoded.wallPath} fill="#0F1115" />
          <Path
            d={decoded.wallPath}
            fill="none"
            stroke="#1C2029"
            strokeWidth={0.14}
            strokeLinejoin="round"
          />
        </>
      ) : null}
      {showGrid ? (
        <Path d={GRID_50_PATH} stroke="rgba(255,255,255,0.09)" strokeWidth={0.08} />
      ) : null}
      {/* Subtle room border frame */}
      <Rect
        x={0.08}
        y={0.08}
        width={49.84}
        height={49.84}
        fill="none"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth={0.16}
      />
    </Svg>
  );
});

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = endAngle - startAngle;
  if (sweep >= Math.PI * 1.999) {
    const p1 = polarToCartesian(cx, cy, r, startAngle);
    const p2 = polarToCartesian(cx, cy, r, startAngle + Math.PI);
    return `M${p1.x.toFixed(2)} ${p1.y.toFixed(2)}A${r} ${r} 0 1 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}A${r} ${r} 0 1 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = sweep > Math.PI ? 1 : 0;
  return `M${start.x.toFixed(2)} ${start.y.toFixed(2)}A${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function getEnergyRatio(obj: LiveRoomObject, defaultCap = 1): number {
  const energy = obj.store === undefined ? obj.energy : obj.store?.energy;
  const cur = typeof energy === 'number' ? energy : 0;
  const cap =
    obj.storeCapacityResource && typeof obj.storeCapacityResource.energy === 'number'
      ? obj.storeCapacityResource.energy
      : typeof obj.energyCapacity === 'number'
        ? obj.energyCapacity
        : typeof obj.storeCapacity === 'number'
          ? obj.storeCapacity
          : defaultCap;
  if (!cap || cap <= 0) return 0;
  return Math.max(0, Math.min(1, cur / cap));
}

function getContainerFillState(
  obj: LiveRoomObject,
  defaultCap = 2000,
): {ratio: number; color: string} {
  let total = 0;
  let energy = 0;
  if (obj.store && typeof obj.store === 'object') {
    for (const [key, rawVal] of Object.entries(obj.store)) {
      const val = Number(rawVal);
      if (Number.isFinite(val) && val > 0) {
        total += val;
        if (key === 'energy') {
          energy += val;
        }
      }
    }
  } else if (typeof obj.energy === 'number' && Number.isFinite(obj.energy) && obj.energy > 0) {
    total = obj.energy;
    energy = obj.energy;
  }

  if (total <= 0) {
    return {ratio: 0, color: '#FFE56D'};
  }

  const color = total > energy ? '#F8FAFC' : '#FFE56D';

  if (typeof obj.storeCapacity === 'number' && Number.isFinite(obj.storeCapacity)) {
    if (obj.storeCapacity <= 0) {
      return {ratio: 1, color};
    }
    return {ratio: Math.max(0, Math.min(1, total / obj.storeCapacity)), color};
  }

  const cap =
    typeof obj.energyCapacity === 'number' &&
    Number.isFinite(obj.energyCapacity) &&
    obj.energyCapacity > 0
      ? obj.energyCapacity
      : defaultCap;
  return {
    ratio: cap > 0 ? Math.max(0, Math.min(1, total / cap)) : 1,
    color,
  };
}

function getOwnershipTone(
  userId: string | undefined,
  currentUserId: string | null,
): 'mine' | 'hostile' | 'npc' | 'neutral' {
  if (!userId) return 'neutral';
  if (userId === '2' || userId === '3') return 'npc';
  if (currentUserId && userId === currentUserId) return 'mine';
  return 'hostile';
}

function getOwnershipStroke(tone: 'mine' | 'hostile' | 'npc' | 'neutral'): string {
  if (tone === 'mine') return '#34D399';
  if (tone === 'hostile') return '#FF453A';
  if (tone === 'npc') return '#FF9F0A';
  return '#94A3B8';
}

function buildRoadNetworkPath(roadCoords: Set<string>): string {
  if (roadCoords.size === 0) return '';
  const parts: string[] = [];
  const neighborOffsets: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
  ];

  for (const key of roadCoords) {
    const [xStr, yStr] = key.split(',');
    const x = Number(xStr);
    const y = Number(yStr);
    const cx = x * TILE + TILE / 2;
    const cy = y * TILE + TILE / 2;

    // Small hub dot so isolated road tiles still render cleanly
    parts.push(`M${cx - 0.1} ${cy}L${cx + 0.1} ${cy}`);

    for (const [dx, dy] of neighborOffsets) {
      const nx = x + dx;
      const ny = y + dy;
      if (roadCoords.has(`${nx},${ny}`)) {
        const ncx = nx * TILE + TILE / 2;
        const ncy = ny * TILE + TILE / 2;
        parts.push(`M${cx} ${cy}L${ncx} ${ncy}`);
      }
    }
  }
  return parts.join('');
}

function buildRampartPaths(
  ramparts: LiveRoomObject[],
  currentUserId: string | null,
): {mine: string; publicPath: string; hostile: string} {
  const mine: string[] = [];
  const pub: string[] = [];
  const hostile: string[] = [];
  for (const r of ramparts) {
    const x = r.x * TILE + 1;
    const y = r.y * TILE + 1;
    const seg = `M${x} ${y}h${TILE - 2}v${TILE - 2}h-${TILE - 2}z`;
    const tone = getOwnershipTone(r.user, currentUserId);
    if (r.isPublic) {
      pub.push(seg);
    } else if (tone === 'mine') {
      mine.push(seg);
    } else {
      hostile.push(seg);
    }
  }
  return {
    mine: mine.join(''),
    publicPath: pub.join(''),
    hostile: hostile.join(''),
  };
}

function buildConstructedWallPath(walls: LiveRoomObject[]): string {
  const parts: string[] = [];
  for (const w of walls) {
    const x = w.x * TILE + 1.2;
    const y = w.y * TILE + 1.2;
    const sz = TILE - 2.4;
    parts.push(`M${x} ${y}h${sz}v${sz}h-${sz}z`);
  }
  return parts.join('');
}

function resolveLabMineral(obj: LiveRoomObject): string | null {
  if (typeof obj.mineralType === 'string' && obj.mineralType) return obj.mineralType;
  if (obj.store) {
    for (const [k, v] of Object.entries(obj.store)) {
      if (k !== 'energy' && Number(v) > 0) return k;
    }
  }
  return null;
}

function resolveBeamStyle(kind: LiveRoomActionBeam['kind']): {
  stroke: string;
  core: string;
  width: number;
  dash?: string;
} {
  switch (kind) {
    case 'attack':
    case 'rangedAttack':
    case 'rangedMassAttack':
      return {stroke: '#FF453A', core: '#FFE066', width: 3.4};
    case 'heal':
    case 'rangedHeal':
      return {stroke: '#30D158', core: '#C8FFD4', width: 3.0};
    case 'repair':
    case 'build':
      return {stroke: '#F59E0B', core: '#FEF08A', width: 2.5, dash: '4,2'};
    case 'upgradeController':
    case 'reserveController':
    case 'attackController':
      return {stroke: '#60A5FA', core: '#DDD6FE', width: 2.8};
    case 'harvest':
      return {stroke: '#FBBF24', core: '#FEF9C3', width: 2.0};
    case 'transferEnergy':
      return {stroke: '#FDE047', core: '#FFFFFF', width: 1.8, dash: '2,2'};
    default:
      return {stroke: '#94A3B8', core: '#FFFFFF', width: 1.8};
  }
}

function renderObjectName(
  obj: LiveRoomObject,
  tone: ReturnType<typeof getOwnershipTone>,
  layers: LiveRoomLayerOptions,
  cx: number,
  cy: number,
): React.ReactNode {
  const mine = tone === 'mine';
  const visible = obj.type === 'spawn'
    ? (mine ? layers.showMySpawnNames : layers.showHostileSpawnNames)
    : (mine ? layers.showMyCreepNames : layers.showHostileCreepNames);
  if (!visible || !obj.name) return null;
  return (
    <SvgText
      x={cx}
      y={cy + 15.5}
      fontSize={6.4}
      fontWeight="600"
      fill={tone === 'hostile' || tone === 'npc' ? '#FCA5A5' : '#E2E8F0'}
      textAnchor="middle">
      {obj.name.length > 14 ? `${obj.name.slice(0, 13)}…` : obj.name}
    </SvgText>
  );
}

function renderStructureOrBase(
  layers: LiveRoomLayerOptions,
  obj: LiveRoomObject,
  currentUserId: string | null,
  gameTime: number | null,
): React.ReactNode {
  const cx = obj.x * TILE + TILE / 2;
  const cy = obj.y * TILE + TILE / 2;
  const tone = getOwnershipTone(obj.user, currentUserId);
  const strokeTone = getOwnershipStroke(tone);

  switch (obj.type) {
    case 'container': {
      const {ratio: fillRatio, color: fillColor} = getContainerFillState(obj, 2000);
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 5.5}
            y={cy - 6.5}
            width={11}
            height={13}
            rx={1.5}
            fill="#1A1D24"
            stroke="#71717A"
            strokeWidth={1.4}
          />
          {fillRatio > 0 ? (
            <Rect
              x={cx - 3.8}
              y={cy + 4.8 - fillRatio * 9.6}
              width={7.6}
              height={Math.max(1.2, fillRatio * 9.6)}
              fill={fillColor}
            />
          ) : null}
        </G>
      );
    }

    case 'tombstone':
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 4.2}
            y={cy - 5.2}
            width={8.4}
            height={10.4}
            rx={3}
            fill="#3F3F46"
            stroke="#A1A1AA"
            strokeWidth={1}
          />
          <Line x1={cx} y1={cy - 2.6} x2={cx} y2={cy + 2.6} stroke="#E4E4E7" strokeWidth={1.1} />
          <Line x1={cx - 2} y1={cy - 0.8} x2={cx + 2} y2={cy - 0.8} stroke="#E4E4E7" strokeWidth={1.1} />
        </G>
      );

    case 'ruin':
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 5.5}
            y={cy - 5.5}
            width={11}
            height={11}
            fill="none"
            stroke="#71717A"
            strokeWidth={1.2}
            strokeDasharray="3,2"
          />
        </G>
      );

    case 'source': {
      const ratio = getEnergyRatio(obj, 3000);
      const innerR = 3.2 + ratio * 3.8;
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 7.5}
            y={cy - 7.5}
            width={15}
            height={15}
            rx={4}
            fill="#1A1708"
            stroke="#F59E0B"
            strokeWidth={1.4}
          />
          <Circle cx={cx} cy={cy} r={innerR} fill="#FDE047" />
        </G>
      );
    }

    case 'mineral': {
      const mType = typeof obj.mineralType === 'string' ? obj.mineralType : 'M';
      const mColor = getMineralColor(mType);
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={8.2} fill="#141820" stroke={mColor} strokeWidth={1.8} />
          <SvgText
            x={cx}
            y={cy + 3.4}
            fontSize={9.5}
            fontWeight="800"
            fill={mColor}
            textAnchor="middle">
            {mType}
          </SvgText>
        </G>
      );
    }

    case 'deposit': {
      const dType = typeof obj.depositType === 'string' ? obj.depositType.slice(0, 2).toUpperCase() : 'D';
      return (
        <G key={obj._id}>
          <Polygon
            points={`${cx},${cy - 8.5} ${cx + 8},${cy - 3} ${cx + 6},${cy + 7.5} ${cx - 6},${cy + 7.5} ${cx - 8},${cy - 3}`}
            fill="#2B1D14"
            stroke="#EA580C"
            strokeWidth={1.5}
          />
          <SvgText x={cx} y={cy + 3} fontSize={7.5} fontWeight="700" fill="#FDBA74" textAnchor="middle">
            {dType}
          </SvgText>
        </G>
      );
    }

    case 'extractor':
      return (
        <G key={obj._id}>
          <Circle
            cx={cx}
            cy={cy}
            r={9.5}
            fill="none"
            stroke={strokeTone}
            strokeWidth={1.5}
            strokeDasharray="3.2,2.2"
          />
        </G>
      );

    case 'controller': {
      const level = typeof obj.level === 'number' ? obj.level : 0;
      const ringColor = level > 0 ? strokeTone : '#94A3B8';
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={9.2} fill="#12151C" stroke={ringColor} strokeWidth={2.2} />
          <Circle cx={cx} cy={cy} r={6.3} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth={1} />
          <SvgText
            x={cx}
            y={cy + 3.6}
            fontSize={10}
            fontWeight="800"
            fill={level > 0 ? '#FFFFFF' : '#94A3B8'}
            textAnchor="middle">
            {String(level)}
          </SvgText>
        </G>
      );
    }

    case 'spawn': {
      const energyRatio = getEnergyRatio(obj, 300);
      let spawnArcPath: string | null = null;
      if (
        isSpawnSpawningState(obj.spawning) &&
        typeof obj.spawning.needTime === 'number' &&
        obj.spawning.needTime > 0
      ) {
        const rem =
          typeof obj.spawning.spawnTime === 'number' && gameTime !== null
            ? Math.max(0, obj.spawning.spawnTime - gameTime)
            : typeof obj.spawning.remainingTime === 'number'
              ? obj.spawning.remainingTime
              : 0;
        const pct = Math.max(0.06, Math.min(1, (obj.spawning.needTime - rem) / obj.spawning.needTime));
        spawnArcPath = describeArc(cx, cy, 9.6, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
      }
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={9.2} fill="#14161A" stroke={strokeTone} strokeWidth={2.2} />
          <Circle cx={cx} cy={cy} r={6.2} fill="#272A33" stroke="#D4D4D8" strokeWidth={1.3} />
          <Circle cx={cx} cy={cy} r={2.2 + energyRatio * 3.1} fill="#FACC15" />
          {renderObjectName(obj, tone, layers, cx, cy)}
          {spawnArcPath ? (
            <Path d={spawnArcPath} fill="none" stroke="#38BDF8" strokeWidth={2.0} strokeLinecap="round" />
          ) : null}
        </G>
      );
    }

    case 'extension': {
      const ratio = getEnergyRatio(obj, 200);
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={6.2} fill="#181A20" stroke={strokeTone} strokeWidth={1.4} />
          {ratio > 0 ? <Circle cx={cx} cy={cy} r={1.6 + ratio * 2.8} fill="#FDE047" /> : null}
        </G>
      );
    }

    case 'storage': {
      const energyRatio = getEnergyRatio(obj, 1_000_000);
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 8.2}
            y={cy - 9}
            width={16.4}
            height={18}
            rx={3}
            fill="#14171E"
            stroke={strokeTone}
            strokeWidth={2}
          />
          <Rect x={cx - 5.2} y={cy - 5.5} width={10.4} height={11} rx={1.2} fill="#27272A" />
          {energyRatio > 0 ? (
            <Rect
              x={cx - 5.2}
              y={cy + 5.5 - energyRatio * 11}
              width={10.4}
              height={Math.max(1.5, energyRatio * 11)}
              rx={1}
              fill="#FACC15"
            />
          ) : null}
        </G>
      );
    }

    case 'terminal': {
      const energyRatio = getEnergyRatio(obj, 300_000);
      return (
        <G key={obj._id}>
          <Polygon
            points={`${cx},${cy - 9} ${cx + 9},${cy} ${cx},${cy + 9} ${cx - 9},${cy}`}
            fill="#141820"
            stroke={strokeTone}
            strokeWidth={1.9}
          />
          <Polygon
            points={`${cx},${cy - 5} ${cx + 5},${cy} ${cx},${cy + 5} ${cx - 5},${cy}`}
            fill={energyRatio > 0.1 ? '#38BDF8' : '#475569'}
          />
        </G>
      );
    }

    case 'tower': {
      const ratio = getEnergyRatio(obj, 1000);
      const beamTarget =
        obj.actionLog?.attack ?? obj.actionLog?.heal ?? obj.actionLog?.repair ?? null;
      let angleRad = -Math.PI / 4;
      if (beamTarget && typeof beamTarget.x === 'number' && typeof beamTarget.y === 'number') {
        angleRad = Math.atan2(beamTarget.y - obj.y, beamTarget.x - obj.x);
      }
      const barrelEnd = polarToCartesian(cx, cy, 8.8, angleRad);
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={8.2} fill="#181A20" stroke={strokeTone} strokeWidth={1.8} />
          <Rect x={cx - 4.4} y={cy - 4.2} width={8.8} height={8.4} rx={1.6} fill="#3F3F46" />
          {ratio > 0 ? (
            <Rect
              x={cx - 3.6}
              y={cy + 3.4 - ratio * 6.8}
              width={7.2}
              height={Math.max(1.2, ratio * 6.8)}
              rx={1}
              fill="#FACC15"
            />
          ) : null}
          <Line
            x1={cx}
            y1={cy}
            x2={barrelEnd.x}
            y2={barrelEnd.y}
            stroke="#E4E4E7"
            strokeWidth={2.6}
            strokeLinecap="round"
          />
        </G>
      );
    }

    case 'lab': {
      const mineral = resolveLabMineral(obj);
      const badge = mineral ? getResourceVisualBadge(mineral, 'dark') : null;
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy - 1} r={7.2} fill="#171921" stroke={strokeTone} strokeWidth={1.5} />
          <Circle
            cx={cx}
            cy={cy - 1}
            r={4.4}
            fill={badge ? badge.tint : '#334155'}
            opacity={badge ? 0.92 : 0.65}
          />
          <Rect x={cx - 5.2} y={cy + 5.2} width={10.4} height={2.4} rx={1} fill="#FACC15" />
        </G>
      );
    }

    case 'link': {
      const ratio = getEnergyRatio(obj, 800);
      return (
        <G key={obj._id}>
          <Polygon
            points={`${cx},${cy - 7.8} ${cx + 7.8},${cy} ${cx},${cy + 7.8} ${cx - 7.8},${cy}`}
            fill="#141820"
            stroke={strokeTone}
            strokeWidth={1.6}
          />
          {ratio > 0 ? (
            <Polygon
              points={`${cx},${cy - 4.2 * ratio - 1} ${cx + 4.2 * ratio + 1},${cy} ${cx},${cy + 4.2 * ratio + 1} ${cx - 4.2 * ratio - 1},${cy}`}
              fill="#FACC15"
            />
          ) : null}
        </G>
      );
    }

    case 'factory':
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 7.5}
            y={cy - 7.5}
            width={15}
            height={15}
            rx={3}
            fill="#1A1C24"
            stroke={strokeTone}
            strokeWidth={1.8}
          />
          <Circle cx={cx} cy={cy} r={4.2} fill="#FB923C" />
        </G>
      );

    case 'observer':
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={7.6} fill="#121620" stroke={strokeTone} strokeWidth={1.6} />
          <Circle cx={cx + 1.5} cy={cy - 1.5} r={3.2} fill="#38BDF8" />
        </G>
      );

    case 'powerSpawn':
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={8.6} fill="#1C1216" stroke="#F43F5E" strokeWidth={2.2} />
          <Circle cx={cx} cy={cy} r={4.6} fill="#EF4444" />
          <Circle cx={cx} cy={cy} r={2} fill="#FDE047" />
        </G>
      );

    case 'nuker':
      return (
        <G key={obj._id}>
          <Polygon
            points={`${cx},${cy - 8.8} ${cx + 7.8},${cy + 7.8} ${cx - 7.8},${cy + 7.8}`}
            fill="#1A1822"
            stroke={strokeTone}
            strokeWidth={1.8}
          />
          <Polygon
            points={`${cx},${cy - 4} ${cx + 3.6},${cy + 4.8} ${cx - 3.6},${cy + 4.8}`}
            fill="#FACC15"
          />
        </G>
      );

    case 'portal':
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={8.5} fill="#2E1065" stroke="#C084FC" strokeWidth={2} />
          <Circle cx={cx} cy={cy} r={4.4} fill="#A855F7" />
        </G>
      );

    case 'keeperLair':
    case 'invaderCore':
      return (
        <G key={obj._id}>
          <Circle cx={cx} cy={cy} r={8.2} fill="#2A0F14" stroke="#FF453A" strokeWidth={2} />
          <Circle cx={cx} cy={cy} r={3.6} fill="#FF9F0A" />
        </G>
      );

    case 'powerBank':
      return (
        <G key={obj._id}>
          <Polygon
            points={`${cx},${cy - 8.8} ${cx + 7.8},${cy - 4.4} ${cx + 7.8},${cy + 4.4} ${cx},${cy + 8.8} ${cx - 7.8},${cy + 4.4} ${cx - 7.8},${cy - 4.4}`}
            fill="#2B0F1A"
            stroke="#FF375F"
            strokeWidth={2}
          />
        </G>
      );

    case 'constructionSite': {
      const prog = typeof obj.progress === 'number' ? obj.progress : 0;
      const total = typeof obj.progressTotal === 'number' ? obj.progressTotal : 1;
      const pct = Math.max(0.05, Math.min(1, total > 0 ? prog / total : 0.1));
      const arc = describeArc(cx, cy, 6.2, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
      return (
        <G key={obj._id}>
          <Rect
            x={cx - 7.4}
            y={cy - 7.4}
            width={14.8}
            height={14.8}
            rx={2}
            fill="rgba(56,189,248,0.12)"
            stroke="#38BDF8"
            strokeWidth={1.3}
            strokeDasharray="3,2"
          />
          <Path d={arc} fill="none" stroke="#30D158" strokeWidth={2.2} strokeLinecap="round" />
        </G>
      );
    }

    default:
      return (
        <Circle
          key={obj._id}
          cx={cx}
          cy={cy}
          r={5.5}
          fill="#27272A"
          stroke={strokeTone}
          strokeWidth={1.4}
        />
      );
  }
}

function renderDynamicEntity(
  obj: LiveRoomObject,
  currentUserId: string | null,
  layers: LiveRoomLayerOptions,
): React.ReactNode {
  const cx = obj.x * TILE + TILE / 2;
  const cy = obj.y * TILE + TILE / 2;

  if (obj.type === 'energy' || obj.type === 'resource') {
    const resType = typeof obj.resourceType === 'string' ? obj.resourceType : 'energy';
    const badge = getResourceVisualBadge(resType, 'dark');
    return (
      <G key={obj._id}>
        <Circle cx={cx} cy={cy} r={4.6} fill={badge.tint} opacity={0.95} />
        <Circle cx={cx} cy={cy} r={6.4} fill="none" stroke={badge.tint} strokeWidth={0.9} opacity={0.5} />
      </G>
    );
  }

  // Creep or Power Creep (hide in-progress spawning creeps on the spawn tile)
  if (isSpawningCreep(obj)) {
    return null;
  }
  const tone = getOwnershipTone(obj.user, currentUserId);
  const ownerStroke = getOwnershipStroke(tone);
  const bodySummary = summarizeCreepBody(obj.body);
  const isPowerCreep = obj.type === 'powerCreep';

  // Build proportional body-part arcs around creep perimeter
  const partArcs: Array<{key: string; d: string; color: string}> = [];
  if (bodySummary && bodySummary.totalParts > 0) {
    let angle = -Math.PI / 2;
    for (const part of bodySummary.parts) {
      const share = part.total / bodySummary.totalParts;
      const sweep = share * Math.PI * 2;
      if (sweep > 0.04) {
        partArcs.push({
          key: part.type,
          d: describeArc(cx, cy, 8.2, angle + 0.03, angle + sweep - 0.03),
          color: CREEP_BODY_PART_COLORS[part.type] ?? '#94A3B8',
        });
      }
      angle += sweep;
    }
  }

  const hits = typeof obj.hits === 'number' ? obj.hits : null;
  const hitsMax = typeof obj.hitsMax === 'number' ? obj.hitsMax : null;
  const showHpBar = hits !== null && hitsMax !== null && hitsMax > 0 && hits < hitsMax;
  const hpRatio = showHpBar ? Math.max(0, Math.min(1, hits / hitsMax)) : 1;

  const carryTotal = obj.store
    ? Object.values(obj.store).reduce((s, v) => s + (Number(v) || 0), 0)
    : 0;
  const hasEnergyCarry = Boolean(obj.store && Number(obj.store.energy) > 0);
  const sayMsg =
    obj.say && typeof obj.say.message === 'string' && obj.say.message.trim()
      ? obj.say.message.trim().slice(0, 12)
      : null;

  return (
    <G key={obj._id}>
      {isPowerCreep ? (
        <Polygon
          points={`${cx},${cy - 8.8} ${cx + 8.4},${cy - 2.6} ${cx + 5.2},${cy + 7.6} ${cx - 5.2},${cy + 7.6} ${cx - 8.4},${cy - 2.6}`}
          fill="#1B1028"
          stroke="#C084FC"
          strokeWidth={2}
        />
      ) : (
        <>
          <Circle cx={cx} cy={cy} r={6.8} fill="#141820" stroke={ownerStroke} strokeWidth={1.7} />
          {partArcs.map(arc => (
            <Path
              key={arc.key}
              d={arc.d}
              fill="none"
              stroke={arc.color}
              strokeWidth={2.2}
              strokeLinecap="round"
            />
          ))}
          {carryTotal > 0 ? (
            <Circle
              cx={cx}
              cy={cy}
              r={2.5}
              fill={hasEnergyCarry ? '#FACC15' : '#38BDF8'}
            />
          ) : (
            <Circle cx={cx} cy={cy} r={2.2} fill={ownerStroke} opacity={0.85} />
          )}
        </>
      )}

      {showHpBar ? (
        <G>
          <Rect x={cx - 8} y={cy - 12.2} width={16} height={2.6} rx={1} fill="rgba(0,0,0,0.75)" />
          <Rect
            x={cx - 7.6}
            y={cy - 11.8}
            width={Math.max(1.2, 15.2 * hpRatio)}
            height={1.8}
            rx={0.8}
            fill={hpRatio < 0.35 ? '#FF453A' : hpRatio < 0.7 ? '#FF9F0A' : '#30D158'}
          />
        </G>
      ) : null}

      {layers.showCreepSpeech && sayMsg ? (
        <G>
          <Rect
            x={cx - Math.max(18, sayMsg.length * 4.2)}
            y={cy - 24}
            width={Math.max(36, sayMsg.length * 8.4)}
            height={11}
            rx={4}
            fill="rgba(255,255,255,0.92)"
          />
          <SvgText
            x={cx}
            y={cy - 15.8}
            fontSize={7.2}
            fontWeight="700"
            fill="#111827"
            textAnchor="middle">
            {sayMsg}
          </SvgText>
        </G>
      ) : null}

      {renderObjectName(obj, tone, layers, cx, cy)}
    </G>
  );
}

function renderRoomVisualItem(item: LiveRoomVisualItem, idx: number): React.ReactNode {
  const dash =
    item.t !== 't' && item.lineStyle === 'dashed'
      ? '4,3'
      : item.t !== 't' && item.lineStyle === 'dotted'
        ? '1.5,2.5'
        : undefined;

  if (item.t === 'c') {
    return (
      <Circle
        key={`vis_c_${idx}`}
        cx={item.x * TILE + TILE / 2}
        cy={item.y * TILE + TILE / 2}
        r={item.radius * TILE}
        fill={item.fill === 'transparent' || !item.fill ? 'none' : item.fill}
        stroke={item.stroke && item.stroke !== 'transparent' ? item.stroke : 'none'}
        strokeWidth={(item.strokeWidth ?? 0.1) * TILE}
        strokeDasharray={dash}
        opacity={item.opacity}
      />
    );
  }
  if (item.t === 'r') {
    const rx = (item.w < 0 ? item.x + item.w : item.x) * TILE + TILE / 2;
    const ry = (item.h < 0 ? item.y + item.h : item.y) * TILE + TILE / 2;
    const rw = Math.abs(item.w) * TILE;
    const rh = Math.abs(item.h) * TILE;
    if (rw <= 0 || rh <= 0) return null;
    return (
      <Rect
        key={`vis_r_${idx}`}
        x={rx}
        y={ry}
        width={rw}
        height={rh}
        fill={item.fill === 'transparent' || !item.fill ? 'none' : item.fill}
        stroke={item.stroke && item.stroke !== 'transparent' ? item.stroke : 'none'}
        strokeWidth={(item.strokeWidth ?? 0.1) * TILE}
        strokeDasharray={dash}
        opacity={item.opacity}
      />
    );
  }
  if (item.t === 'l') {
    return (
      <Line
        key={`vis_l_${idx}`}
        x1={item.x1 * TILE + TILE / 2}
        y1={item.y1 * TILE + TILE / 2}
        x2={item.x2 * TILE + TILE / 2}
        y2={item.y2 * TILE + TILE / 2}
        stroke={item.color}
        strokeWidth={item.width * TILE}
        strokeDasharray={dash}
        opacity={item.opacity}
      />
    );
  }
  if (item.t === 'p') {
    const pts = item.points
      .map(([px, py]) => `${(px * TILE + TILE / 2).toFixed(1)},${(py * TILE + TILE / 2).toFixed(1)}`)
      .join(' ');
    return (
      <Polyline
        key={`vis_p_${idx}`}
        points={pts}
        fill={item.fill && item.fill !== 'transparent' ? item.fill : 'none'}
        stroke={item.stroke || '#FFFFFF'}
        strokeWidth={(item.strokeWidth ?? 0.1) * TILE}
        strokeDasharray={dash}
        opacity={item.opacity}
      />
    );
  }
  if (item.t === 't') {
    const anchor =
      item.align === 'left' ? 'start' : item.align === 'right' ? 'end' : 'middle';
    return (
      <SvgText
        key={`vis_t_${idx}`}
        x={item.x * TILE + TILE / 2}
        y={item.y * TILE + TILE / 2}
        fontSize={Math.max(6, item.fontSize * TILE * 0.72)}
        fontWeight="700"
        fill={item.color}
        textAnchor={anchor}
        opacity={item.opacity}>
        {item.text}
      </SvgText>
    );
  }
  return null;
}

interface DynamicEntitiesLayerProps {
  normalized: NormalizedLiveRoom;
  currentUserId: string | null;
  gameTime: number | null;
  selectedTile: LiveRoomTileCoord | null;
  layers: LiveRoomLayerOptions;
}

const DynamicEntitiesLayer = memo(function DynamicEntitiesLayer({
  normalized,
  currentUserId,
  gameTime,
  selectedTile,
  layers,
}: DynamicEntitiesLayerProps) {
  const roadPath = useMemo(() => buildRoadNetworkPath(normalized.roadCoords), [normalized.roadCoords]);

  const {walls, nonWallStructures} = useMemo(() => {
    const w: LiveRoomObject[] = [];
    const rest: LiveRoomObject[] = [];
    for (const obj of normalized.byLayer.structure) {
      if (obj.type === 'constructedWall') w.push(obj);
      else rest.push(obj);
    }
    return {walls: w, nonWallStructures: rest};
  }, [normalized.byLayer.structure]);

  const wallPath = useMemo(() => buildConstructedWallPath(walls), [walls]);

  const {ramparts, overlayOthers} = useMemo(() => {
    const r: LiveRoomObject[] = [];
    const rest: LiveRoomObject[] = [];
    for (const obj of normalized.byLayer.overlay) {
      if (obj.type === 'rampart') r.push(obj);
      else rest.push(obj);
    }
    return {ramparts: r, overlayOthers: rest};
  }, [normalized.byLayer.overlay]);

  const rampartPaths = useMemo(
    () => buildRampartPaths(ramparts, currentUserId),
    [currentUserId, ramparts],
  );

  const nonRoadBase = useMemo(
    () => normalized.byLayer.base.filter(o => o.type !== 'road'),
    [normalized.byLayer.base],
  );

  return (
    <Svg
      width={BOARD_SIZE}
      height={BOARD_SIZE}
      viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
      style={StyleSheet.absoluteFill}
      pointerEvents="none">
      {/* 1. Base layer: Roads (single merged path) + Containers / Tombstones / Ruins */}
      {roadPath ? (
        <Path
          d={roadPath}
          fill="none"
          stroke="#636873"
          strokeWidth={5.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.72}
        />
      ) : null}
      {nonRoadBase.map(obj => renderStructureOrBase(layers, obj, currentUserId, gameTime))}

      {/* 2. Structure layer: Constructed Walls (single path) + All other structures */}
      {wallPath ? (
        <Path
          d={wallPath}
          fill="#1E2026"
          stroke="#52525B"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      ) : null}
      {nonWallStructures.map(obj => renderStructureOrBase(layers, obj, currentUserId, gameTime))}

      {/* 3. Dynamic layer: Dropped Resources + Creeps + Power Creeps */}
      {normalized.byLayer.dynamic.map(obj =>
        renderDynamicEntity(obj, currentUserId, layers),
      )}

      {/* 4. Action Effect Beams */}
      {layers.effects
        ? normalized.actionBeams.map(beam => {
            const st = resolveBeamStyle(beam.kind);
            const x1 = beam.fromX * TILE + TILE / 2;
            const y1 = beam.fromY * TILE + TILE / 2;
            const x2 = beam.toX * TILE + TILE / 2;
            const y2 = beam.toY * TILE + TILE / 2;
            return (
              <G key={beam.id}>
                <Line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={st.stroke}
                  strokeWidth={st.width}
                  strokeLinecap="round"
                  strokeDasharray={st.dash}
                  opacity={0.86}
                />
                <Line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={st.core}
                  strokeWidth={Math.max(1, st.width * 0.42)}
                  strokeLinecap="round"
                  opacity={0.95}
                />
                <Circle cx={x2} cy={y2} r={4.2} fill={st.stroke} opacity={0.45} />
              </G>
            );
          })
        : null}

      {/* 5. Overlay layer: Ramparts (grouped paths) + Flags + Nukes */}
      {rampartPaths.mine ? (
        <Path
          d={rampartPaths.mine}
          fill="rgba(48, 209, 88, 0.22)"
          stroke="rgba(52, 211, 153, 0.72)"
          strokeWidth={1.5}
        />
      ) : null}
      {rampartPaths.publicPath ? (
        <Path
          d={rampartPaths.publicPath}
          fill="rgba(56, 189, 248, 0.22)"
          stroke="rgba(56, 189, 248, 0.78)"
          strokeWidth={1.5}
        />
      ) : null}
      {rampartPaths.hostile ? (
        <Path
          d={rampartPaths.hostile}
          fill="rgba(255, 69, 58, 0.24)"
          stroke="rgba(255, 69, 58, 0.78)"
          strokeWidth={1.5}
        />
      ) : null}

      {overlayOthers.map(obj => {
        const cx = obj.x * TILE + TILE / 2;
        const cy = obj.y * TILE + TILE / 2;
        if (obj.type === 'flag') {
          if (!layers.showFlags) return null;
          const primary = getFlagColorHex(Number(obj.color) || 10);
          const secondary = getFlagColorHex(Number(obj.secondaryColor) || 10);
          const flagName =
            typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 14) : '';
          return (
            <G key={obj._id}>
              <Line
                x1={cx - 4.5}
                y1={cy + 7.5}
                x2={cx - 4.5}
                y2={cy - 7.5}
                stroke="#E5E7EB"
                strokeWidth={1.8}
                strokeLinecap="round"
              />
              <Polygon
                points={`${cx - 3.6},${cy - 7.2} ${cx + 7.2},${cy - 3.2} ${cx - 3.6},${cy + 0.8}`}
                fill={primary}
              />
              <Polygon
                points={`${cx - 3.6},${cy - 3.4} ${cx + 3.2},${cy - 1.2} ${cx - 3.6},${cy + 0.8}`}
                fill={secondary}
              />
              {layers.showFlagNames && flagName ? (
                <SvgText
                  x={cx}
                  y={cy + 14.5}
                  fontSize={6.2}
                  fontWeight="600"
                  fill={primary}
                  textAnchor="middle">
                  {flagName}
                </SvgText>
              ) : null}
            </G>
          );
        }
        if (obj.type === 'nuke') {
          return (
            <G key={obj._id}>
              <Circle
                cx={cx}
                cy={cy}
                r={14}
                fill="rgba(255, 69, 58, 0.22)"
                stroke="#FF453A"
                strokeWidth={2}
                strokeDasharray="4,3"
              />
              <Circle cx={cx} cy={cy} r={5} fill="#FF453A" />
            </G>
          );
        }
        return null;
      })}

      {/* 6. RoomVisual overlay */}
      {layers.visuals
        ? normalized.visuals.map((item, idx) => renderRoomVisualItem(item, idx))
        : null}

      {/* 7. Selected Tile Highlight Corner Brackets */}
      {selectedTile ? (
        <G>
          {(() => {
            const x0 = selectedTile.x * TILE;
            const y0 = selectedTile.y * TILE;
            const x1 = x0 + TILE;
            const y1 = y0 + TILE;
            const arm = 6.2;
            const d = [
              `M${x0} ${y0 + arm}V${y0}H${x0 + arm}`,
              `M${x1 - arm} ${y0}H${x1}V${y0 + arm}`,
              `M${x1} ${y1 - arm}V${y1}H${x1 - arm}`,
              `M${x0 + arm} ${y1}H${x0}V${y1 - arm}`,
            ].join(' ');
            return (
              <>
                <Rect
                  x={x0 + 0.6}
                  y={y0 + 0.6}
                  width={TILE - 1.2}
                  height={TILE - 1.2}
                  fill="rgba(56, 189, 248, 0.16)"
                />
                <Path
                  d={d}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            );
          })()}
        </G>
      ) : null}
    </Svg>
  );
});

export const LiveRoomCanvas = forwardRef<LiveRoomCanvasHandle, LiveRoomCanvasProps>(
  function LiveRoomCanvas(
    {
      roomName,
      terrainEncoded,
      normalized,
      gameTime,
      currentUserId,
      selectedTile,
      layers,
      onSelectTile,
    },
    ref,
  ) {
    const [viewport, setViewport] = useState({width: 0, height: 0});
    const initializedRoomRef = useRef<string | null>(null);

    const viewW = useSharedValue(0);
    const viewH = useSharedValue(0);
    const minScaleSV = useSharedValue(0.3);
    const maxScaleSV = useSharedValue(3.5);
    const fitScaleSV = useSharedValue(0.38);

    const tx = useSharedValue(0);
    const ty = useSharedValue(0);
    const scale = useSharedValue(0.38);

    const panStartTx = useSharedValue(0);
    const panStartTy = useSharedValue(0);
    const pinchStartTx = useSharedValue(0);
    const pinchStartTy = useSharedValue(0);
    const pinchStartScale = useSharedValue(0.38);
    const pinchStartFocalX = useSharedValue(0);
    const pinchStartFocalY = useSharedValue(0);

    const computeFitCamera = useCallback((w: number, h: number) => {
      const safeW = Math.max(1, w);
      const safeH = Math.max(1, h);
      const fit = Math.min(safeW, safeH) / BOARD_SIZE;
      return {
        scale: fit,
        tx: (safeW - BOARD_SIZE * fit) / 2,
        ty: (safeH - BOARD_SIZE * fit) / 2,
        minScale: fit * 0.88,
        maxScale: Math.max(fit * 7.5, 3.2),
      };
    }, []);

    const clampCameraJS = useCallback(
      (rawTx: number, rawTy: number, rawScale: number, w: number, h: number) => {
        const fit = computeFitCamera(w, h);
        const s = Math.max(fit.minScale, Math.min(fit.maxScale, rawScale));
        const boardW = BOARD_SIZE * s;
        const boardH = BOARD_SIZE * s;

        const keepVisibleX = Math.min(boardW * 0.45, Math.max(96, w * 0.28));
        const keepVisibleY = Math.min(boardH * 0.45, Math.max(110, h * 0.22));
        const minTx = keepVisibleX - boardW;
        const maxTx = w - keepVisibleX;
        const minTy = keepVisibleY - boardH;
        const maxTy = h - keepVisibleY;

        const nextTx = Math.max(minTx, Math.min(maxTx, rawTx));
        const nextTy = Math.max(minTy, Math.min(maxTy, rawTy));
        return {tx: nextTx, ty: nextTy, scale: s};
      },
      [computeFitCamera],
    );

    const applyCameraAnimated = useCallback(
      (nextTx: number, nextTy: number, nextScale: number, animate = true) => {
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
        if (animate) {
          tx.value = withTiming(nextTx, {duration: 240});
          ty.value = withTiming(nextTy, {duration: 240});
          scale.value = withTiming(nextScale, {duration: 240});
        } else {
          tx.value = nextTx;
          ty.value = nextTy;
          scale.value = nextScale;
        }
      },
      [scale, tx, ty],
    );

    // Initialize fit camera when viewport is measured or roomName changes
    useEffect(() => {
      if (viewport.width <= 0 || viewport.height <= 0) return;
      const fit = computeFitCamera(viewport.width, viewport.height);
      fitScaleSV.value = fit.scale;
      minScaleSV.value = fit.minScale;
      maxScaleSV.value = fit.maxScale;

      if (initializedRoomRef.current !== roomName) {
        initializedRoomRef.current = roomName;
        applyCameraAnimated(fit.tx, fit.ty, fit.scale, false);
      }
    }, [
      applyCameraAnimated,
      computeFitCamera,
      fitScaleSV,
      maxScaleSV,
      minScaleSV,
      roomName,
      viewport.height,
      viewport.width,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        zoomBy: (factor: number) => {
          if (viewport.width <= 0 || viewport.height <= 0) return;
          const curScale = scale.value;
          const nextScale = Math.max(
            minScaleSV.value,
            Math.min(maxScaleSV.value, curScale * factor),
          );
          const cx = viewport.width / 2;
          const cy = viewport.height / 2;
          const boardX = (cx - tx.value) / curScale;
          const boardY = (cy - ty.value) / curScale;
          const clamped = clampCameraJS(
            cx - boardX * nextScale,
            cy - boardY * nextScale,
            nextScale,
            viewport.width,
            viewport.height,
          );
          applyCameraAnimated(clamped.tx, clamped.ty, clamped.scale, true);
        },
        resetFit: (animate = true) => {
          if (viewport.width <= 0 || viewport.height <= 0) return;
          const fit = computeFitCamera(viewport.width, viewport.height);
          applyCameraAnimated(fit.tx, fit.ty, fit.scale, animate);
        },
        focusTile: (tileX: number, tileY: number, zoomMultiplier = 2.6) => {
          if (viewport.width <= 0 || viewport.height <= 0) return;
          const fit = computeFitCamera(viewport.width, viewport.height);
          const targetScale = Math.max(
            scale.value,
            Math.min(fit.maxScale, fit.scale * zoomMultiplier),
          );
          const boardX = tileX * TILE + TILE / 2;
          const boardY = tileY * TILE + TILE / 2;
          const clamped = clampCameraJS(
            viewport.width / 2 - boardX * targetScale,
            viewport.height * 0.42 - boardY * targetScale,
            targetScale,
            viewport.width,
            viewport.height,
          );
          applyCameraAnimated(clamped.tx, clamped.ty, clamped.scale, true);
        },
      }),
      [
        applyCameraAnimated,
        clampCameraJS,
        computeFitCamera,
        maxScaleSV,
        minScaleSV,
        scale,
        tx,
        ty,
        viewport.height,
        viewport.width,
      ],
    );

    const handleSingleTapAt = useCallback(
      (tapX: number, tapY: number, curTx: number, curTy: number, curScale: number) => {
        if (curScale <= 0) return;
        const boardX = (tapX - curTx) / curScale;
        const boardY = (tapY - curTy) / curScale;
        const tileX = Math.floor(boardX / TILE);
        const tileY = Math.floor(boardY / TILE);
        if (tileX < 0 || tileX > 49 || tileY < 0 || tileY > 49) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onSelectTile({x: tileX, y: tileY});
      },
      [onSelectTile],
    );

    const handleDoubleTapAt = useCallback(
      (tapX: number, tapY: number, curTx: number, curTy: number, curScale: number) => {
        if (viewport.width <= 0 || viewport.height <= 0 || curScale <= 0) return;
        const fit = computeFitCamera(viewport.width, viewport.height);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

        // If already zoomed in noticeably, double tap resets to full 50x50 fit; otherwise zoom 2.6x at tap point
        if (curScale > fit.scale * 1.9) {
          applyCameraAnimated(fit.tx, fit.ty, fit.scale, true);
          return;
        }

        const boardX = (tapX - curTx) / curScale;
        const boardY = (tapY - curTy) / curScale;
        const nextScale = Math.min(fit.maxScale, fit.scale * 2.8);
        const clamped = clampCameraJS(
          viewport.width / 2 - boardX * nextScale,
          viewport.height / 2 - boardY * nextScale,
          nextScale,
          viewport.width,
          viewport.height,
        );
        applyCameraAnimated(clamped.tx, clamped.ty, clamped.scale, true);
      },
      [applyCameraAnimated, clampCameraJS, computeFitCamera, viewport.height, viewport.width],
    );

    const composedGesture = useMemo(() => {
      const clampTranslateWorklet = (
        rawTx: number,
        rawTy: number,
        curScale: number,
      ): {tx: number; ty: number; minTx: number; maxTx: number; minTy: number; maxTy: number} => {
        'worklet';
        const boardW = BOARD_SIZE * curScale;
        const boardH = BOARD_SIZE * curScale;
        const keepVisibleX = Math.min(boardW * 0.45, Math.max(96, viewW.value * 0.28));
        const keepVisibleY = Math.min(boardH * 0.45, Math.max(110, viewH.value * 0.22));
        const minTx = keepVisibleX - boardW;
        const maxTx = viewW.value - keepVisibleX;
        const minTy = keepVisibleY - boardH;
        const maxTy = viewH.value - keepVisibleY;

        const nextTx = Math.max(minTx, Math.min(maxTx, rawTx));
        const nextTy = Math.max(minTy, Math.min(maxTy, rawTy));
        return {tx: nextTx, ty: nextTy, minTx, maxTx, minTy, maxTy};
      };

      const pan = Gesture.Pan()
        .maxPointers(1)
        .minDistance(5)
        .onStart(() => {
          cancelAnimation(tx);
          cancelAnimation(ty);
          panStartTx.value = tx.value;
          panStartTy.value = ty.value;
        })
        .onUpdate(e => {
          tx.value = panStartTx.value + e.translationX;
          ty.value = panStartTy.value + e.translationY;
        })
        .onEnd(e => {
          const curScale = scale.value;
          const clamped = clampTranslateWorklet(tx.value, ty.value, curScale);
          const outOfBounds =
            Math.abs(clamped.tx - tx.value) > 0.5 || Math.abs(clamped.ty - ty.value) > 0.5;

          if (outOfBounds) {
            tx.value = withSpring(clamped.tx, {damping: 22, stiffness: 220});
            ty.value = withSpring(clamped.ty, {damping: 22, stiffness: 220});
            return;
          }

          const speed = Math.hypot(e.velocityX, e.velocityY);
          if (speed > 140) {
            tx.value = withDecay({
              velocity: e.velocityX,
              clamp: [clamped.minTx, clamped.maxTx],
              deceleration: 0.994,
            });
            ty.value = withDecay({
              velocity: e.velocityY,
              clamp: [clamped.minTy, clamped.maxTy],
              deceleration: 0.994,
            });
          }
        });

      const pinch = Gesture.Pinch()
        .onStart(e => {
          cancelAnimation(tx);
          cancelAnimation(ty);
          cancelAnimation(scale);
          pinchStartTx.value = tx.value;
          pinchStartTy.value = ty.value;
          pinchStartScale.value = scale.value;
          pinchStartFocalX.value = e.focalX;
          pinchStartFocalY.value = e.focalY;
        })
        .onUpdate(e => {
          const nextScale = Math.max(
            minScaleSV.value,
            Math.min(maxScaleSV.value, pinchStartScale.value * e.scale),
          );
          const boardX = (pinchStartFocalX.value - pinchStartTx.value) / pinchStartScale.value;
          const boardY = (pinchStartFocalY.value - pinchStartTy.value) / pinchStartScale.value;
          scale.value = nextScale;
          tx.value = e.focalX - boardX * nextScale;
          ty.value = e.focalY - boardY * nextScale;
        })
        .onEnd(() => {
          const clamped = clampTranslateWorklet(tx.value, ty.value, scale.value);
          if (Math.abs(clamped.tx - tx.value) > 0.5 || Math.abs(clamped.ty - ty.value) > 0.5) {
            tx.value = withSpring(clamped.tx, {damping: 22, stiffness: 220});
            ty.value = withSpring(clamped.ty, {damping: 22, stiffness: 220});
          }
        });

      const doubleTap = Gesture.Tap()
        .numberOfTaps(2)
        .maxDistance(20)
        .onEnd((e, success) => {
          if (success) {
            scheduleOnRN(handleDoubleTapAt, e.x, e.y, tx.value, ty.value, scale.value);
          }
        });

      const singleTap = Gesture.Tap()
        .numberOfTaps(1)
        .maxDistance(12)
        .onEnd((e, success) => {
          if (success) {
            scheduleOnRN(handleSingleTapAt, e.x, e.y, tx.value, ty.value, scale.value);
          }
        });

      return Gesture.Simultaneous(
        Gesture.Simultaneous(pan, pinch),
        Gesture.Exclusive(doubleTap, singleTap),
      );
    }, [
      handleDoubleTapAt,
      handleSingleTapAt,
      maxScaleSV,
      minScaleSV,
      panStartTx,
      panStartTy,
      pinchStartFocalX,
      pinchStartFocalY,
      pinchStartScale,
      pinchStartTx,
      pinchStartTy,
      scale,
      tx,
      ty,
      viewH,
      viewW,
    ]);

    const animatedBoardStyle = useAnimatedStyle(() => {
      const translateX = tx.value - (BOARD_SIZE / 2) * (1 - scale.value);
      const translateY = ty.value - (BOARD_SIZE / 2) * (1 - scale.value);
      return {
        transform: [{translateX}, {translateY}, {scale: scale.value}],
      };
    });

    const handleLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const {width, height} = event.nativeEvent.layout;
        if (width <= 0 || height <= 0) return;
        viewW.value = width;
        viewH.value = height;
        setViewport(prev =>
          Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
            ? prev
            : {width, height},
        );
      },
      [viewH, viewW],
    );

    return (
      <View style={styles.root} onLayout={handleLayout}>
        <GestureDetector gesture={composedGesture}>
          <View style={styles.stage}>
            {viewport.width > 0 && viewport.height > 0 ? (
              <Animated.View style={[styles.board, animatedBoardStyle]}>
                {/* Layer 1: Static 50x50 Terrain + Optional Grid (memoized) */}
                <StaticTerrainLayer
                  terrainEncoded={terrainEncoded}
                  showGrid={layers.grid}
                  lighting={layers.lighting}
                  swampTexture={layers.swampTexture}
                />
                {/* Layer 2: Dynamic Entities, Action Beams, RoomVisual & Reticle */}
                <DynamicEntitiesLayer
                  normalized={normalized}
                  currentUserId={currentUserId}
                  gameTime={gameTime}
                  selectedTile={selectedTile}
                  layers={layers}
                />
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#111317',
  },
  stage: {
    flex: 1,
    overflow: 'hidden',
  },
  board: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: BOARD_SIZE,
    height: BOARD_SIZE,
  },
});
