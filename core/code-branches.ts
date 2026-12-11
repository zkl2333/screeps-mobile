import {t, type SupportedLocale} from './i18n/index.ts';
import type {ScreepsBranchRaw, ScreepsCodeModuleRaw} from './screeps-api.ts';

export interface BranchSummary {
  branch: string;
  activeWorld: boolean;
  activeSim: boolean;
  timestamp: number | null;
  moduleCount: number | null;
}

export interface CodeModuleItem {
  name: string;
  kind: 'js' | 'wasm';
  bytes: number;
  lineCount: number;
  content: string | null;
}

export interface NormalizedBranchCode {
  branch: string;
  modules: CodeModuleItem[];
  totalBytes: number;
  jsCount: number;
  wasmCount: number;
}

export interface FilteredCodeLine {
  lineNumber: number;
  text: string;
  truncated: boolean;
  originalLength: number;
}

export interface FilteredModuleLinesResult {
  lines: FilteredCodeLine[];
  totalLines: number;
  totalMatches: number;
  hasMore: boolean;
  truncatedLongLines: number;
  isMinifiedBundle: boolean;
}

export interface BranchNameValidation {
  ok: boolean;
  error?: string;
  value?: string;
}

function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  if (!clean.length) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

function branchPriority(item: BranchSummary): number {
  if (item.activeWorld) return 0;
  if (item.activeSim) return 1;
  if (item.branch === 'default') return 2;
  return 3;
}

export function normalizeBranchesList(
  rawList: ReadonlyArray<ScreepsBranchRaw> | null | undefined,
): BranchSummary[] {
  if (!Array.isArray(rawList)) return [];

  const deduped = new Map<string, BranchSummary>();
  for (const raw of rawList) {
    const name = String(raw?.branch ?? '').trim();
    if (!name) continue;
    const timestamp =
      typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) && raw.timestamp > 0
        ? Math.floor(raw.timestamp)
        : null;
    const moduleCount =
      raw.modules && typeof raw.modules === 'object' ? Object.keys(raw.modules).length : null;
    deduped.set(name, {
      branch: name,
      activeWorld: Boolean(raw.activeWorld),
      activeSim: Boolean(raw.activeSim),
      timestamp,
      moduleCount,
    });
  }

  return [...deduped.values()].sort((a, b) => {
    const prioDiff = branchPriority(a) - branchPriority(b);
    if (prioDiff !== 0) return prioDiff;
    const tsA = a.timestamp ?? 0;
    const tsB = b.timestamp ?? 0;
    if (tsB !== tsA) return tsB - tsA;
    return a.branch.localeCompare(b.branch);
  });
}

export function normalizeBranchModules(
  rawModules: Record<string, ScreepsCodeModuleRaw> | null | undefined,
  branch = '',
): NormalizedBranchCode {
  if (!rawModules || typeof rawModules !== 'object') {
    return {
      branch,
      modules: [],
      totalBytes: 0,
      jsCount: 0,
      wasmCount: 0,
    };
  }

  const modules: CodeModuleItem[] = [];
  let totalBytes = 0;
  let jsCount = 0;
  let wasmCount = 0;

  for (const [name, value] of Object.entries(rawModules)) {
    if (!name) continue;
    if (typeof value === 'string') {
      const bytes = measureUtf8Bytes(value);
      const lineCount = value.length === 0 ? 0 : value.split(/\r?\n/).length;
      modules.push({
        name,
        kind: 'js',
        bytes,
        lineCount,
        content: value,
      });
      totalBytes += bytes;
      jsCount++;
    } else if (value && typeof value === 'object' && typeof value.binary === 'string') {
      const bytes = estimateBase64Bytes(value.binary);
      modules.push({
        name,
        kind: 'wasm',
        bytes,
        lineCount: 0,
        content: null,
      });
      totalBytes += bytes;
      wasmCount++;
    }
  }

  modules.sort((a, b) => {
    if (a.name === 'main' && b.name !== 'main') return -1;
    if (b.name === 'main' && a.name !== 'main') return 1;
    return a.name.localeCompare(b.name);
  });

  return {
    branch,
    modules,
    totalBytes,
    jsCount,
    wasmCount,
  };
}

export function filterModuleLines(
  content: string,
  query: string,
  maxLines = 400,
  maxLineChars = 500,
): FilteredModuleLinesResult {
  const safeMaxLines = Math.max(1, Math.floor(maxLines));
  const safeMaxChars = Math.max(40, Math.floor(maxLineChars));
  const rawLines = content.length === 0 ? [] : content.split(/\r?\n/);
  const totalLines = rawLines.length;
  const cleanQuery = String(query ?? '').trim();
  const lowerQuery = cleanQuery.toLowerCase();

  const longestLine = rawLines.reduce((max, line) => Math.max(max, line.length), 0);
  const isMinifiedBundle =
    longestLine > 2000 || (totalLines > 0 && content.length / totalLines > 500);

  const lines: FilteredCodeLine[] = [];
  let totalMatches = 0;
  let truncatedLongLines = 0;

  for (let i = 0; i < totalLines; i++) {
    const rawLine = rawLines[i];
    let matchIndex = -1;

    if (lowerQuery) {
      matchIndex = rawLine.toLowerCase().indexOf(lowerQuery);
      if (matchIndex === -1) continue;
    }

    totalMatches++;
    if (lines.length >= safeMaxLines) {
      continue;
    }

    let displayText = rawLine;
    let truncated = false;

    if (rawLine.length > safeMaxChars) {
      truncated = true;
      truncatedLongLines++;
      if (matchIndex >= 0) {
        const half = Math.floor((safeMaxChars - cleanQuery.length) / 2);
        const start = Math.max(0, matchIndex - Math.max(20, half));
        const end = Math.min(rawLine.length, start + safeMaxChars);
        const prefix = start > 0 ? '…' : '';
        const suffix = end < rawLine.length ? '…' : '';
        displayText = `${prefix}${rawLine.slice(start, end)}${suffix}`;
      } else {
        displayText = `${rawLine.slice(0, safeMaxChars)}…`;
      }
    }

    lines.push({
      lineNumber: i + 1,
      text: displayText,
      truncated,
      originalLength: rawLine.length,
    });
  }

  return {
    lines,
    totalLines,
    totalMatches,
    hasMore: totalMatches > lines.length,
    truncatedLongLines,
    isMinifiedBundle,
  };
}

export function validateBranchName(
  name: string,
  existingBranches: ReadonlyArray<Pick<BranchSummary, 'branch'>>,
  locale?: SupportedLocale,
): BranchNameValidation {
  const opts = locale ? {lng: locale} : undefined;
  const raw = String(name ?? '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return {ok: false, error: t('tools.branches.emptyName', opts)};
  }
  if (raw !== trimmed || /\s/.test(trimmed)) {
    return {ok: false, error: t('tools.branches.whitespaceInName', opts)};
  }
  if (trimmed.length > 30) {
    return {ok: false, error: t('tools.branches.nameTooLong', opts)};
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return {ok: false, error: t('tools.branches.invalidChars', opts)};
  }
  const lower = trimmed.toLowerCase();
  const exists = existingBranches.some(item => item.branch.toLowerCase() === lower);
  if (exists) {
    return {ok: false, error: t('tools.branches.alreadyExists', {name: trimmed, ...opts})};
  }
  return {ok: true, value: trimmed};
}

export function canDeleteBranch(
  branch: Pick<BranchSummary, 'branch' | 'activeWorld' | 'activeSim'>,
  locale?: SupportedLocale,
): {ok: boolean; reason?: string} {
  const opts = locale ? {lng: locale} : undefined;
  if (branch.activeWorld) {
    return {ok: false, reason: t('tools.branches.cannotDeleteActiveWorld', opts)};
  }
  if (branch.activeSim) {
    return {ok: false, reason: t('tools.branches.cannotDeleteActiveSim', opts)};
  }
  return {ok: true};
}

export function formatBranchTimestamp(ts: number | null, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  if (!ts || !Number.isFinite(ts) || ts <= 0) return t('tools.branches.unknownTime', opts);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return t('tools.branches.justUpdated', opts);
  if (diffSec < 3600) return t('tools.branches.minutesAgo', {count: Math.floor(diffSec / 60), ...opts});
  if (diffSec < 86_400) return t('tools.branches.hoursAgo', {count: Math.floor(diffSec / 3600), ...opts});
  if (diffSec < 86_400 * 30) return t('tools.branches.daysAgo', {count: Math.floor(diffSec / 86_400), ...opts});
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createDemoBranches(nowMs = Date.now()): BranchSummary[] {
  const raw: ScreepsBranchRaw[] = [
    {
      branch: 'main',
      activeWorld: true,
      activeSim: false,
      timestamp: nowMs - 42 * 60 * 1000,
      modules: {main: '', 'role.harvester': '', 'room.tower': '', 'pathfinder.wasm': {}},
    },
    {
      branch: 'sim-test',
      activeWorld: false,
      activeSim: true,
      timestamp: nowMs - 3 * 60 * 60 * 1000,
      modules: {main: '', 'role.harvester': '', 'pathfinder.wasm': {}},
    },
    {
      branch: 'backup-v3',
      activeWorld: false,
      activeSim: false,
      timestamp: nowMs - 4 * 24 * 60 * 60 * 1000,
      modules: {main: '', 'room.tower': ''},
    },
  ];
  return normalizeBranchesList(raw);
}

const DEMO_WASM_BASE64 = 'AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=';

export function createDemoBranchCode(branch: string): NormalizedBranchCode {
  const mainJs = [
    "const roleHarvester = require('role.harvester');",
    "const roomTower = require('room.tower');",
    '',
    'module.exports.loop = function () {',
    '  const startCpu = Game.cpu.getUsed();',
    '',
    '  for (const roomName in Game.rooms) {',
    '    const room = Game.rooms[roomName];',
    '    if (room.controller && room.controller.my) {',
    '      roomTower.run(room);',
    '    }',
    '  }',
    '',
    '  for (const name in Game.creeps) {',
    '    const creep = Game.creeps[name];',
    "    if (creep.memory.role === 'harvester') {",
    '      roleHarvester.run(creep);',
    '    }',
    '  }',
    '',
    '  if (Game.time % 20 === 0) {',
    '    const used = (Game.cpu.getUsed() - startCpu).toFixed(2);',
    '    console.log(`[tick ${Game.time}] branch=' + branch + ' cpu=${used}/${Game.cpu.limit}`);',
    '  }',
    '};',
  ].join('\n');

  const harvesterJs = [
    'module.exports = {',
    '  /** @param {Creep} creep */',
    '  run(creep) {',
    '    if (creep.store.getFreeCapacity() > 0) {',
    '      const sources = creep.room.find(FIND_SOURCES);',
    '      if (creep.harvest(sources[0]) === ERR_NOT_IN_RANGE) {',
    '        creep.moveTo(sources[0], {reusePath: 5});',
    '      }',
    '      return;',
    '    }',
    '',
    '    const targets = creep.room.find(FIND_STRUCTURES, {',
    '      filter: s =>',
    '        (s.structureType === STRUCTURE_SPAWN ||',
    '          s.structureType === STRUCTURE_EXTENSION ||',
    '          s.structureType === STRUCTURE_TOWER) &&',
    '        s.store.getFreeCapacity(RESOURCE_ENERGY) > 0,',
    '    });',
    '',
    '    if (targets.length > 0 && creep.transfer(targets[0], RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) {',
    '      creep.moveTo(targets[0], {reusePath: 5});',
    '    }',
    '  },',
    '};',
  ].join('\n');

  const towerJs = [
    'module.exports = {',
    '  /** @param {Room} room */',
    '  run(room) {',
    '    const towers = room.find(FIND_MY_STRUCTURES, {',
    '      filter: s => s.structureType === STRUCTURE_TOWER,',
    '    });',
    '    const hostile = room.find(FIND_HOSTILE_CREEPS)[0];',
    '',
    '    for (const tower of towers) {',
    '      if (hostile) {',
    '        tower.attack(hostile);',
    '        continue;',
    '      }',
    '      if (tower.store.getUsedCapacity(RESOURCE_ENERGY) < 600) continue;',
    '      const damaged = tower.pos.findClosestByRange(FIND_STRUCTURES, {',
    '        filter: s => s.hits < s.hitsMax && s.structureType !== STRUCTURE_WALL,',
    '      });',
    '      if (damaged) tower.repair(damaged);',
    '    }',
    '  },',
    '};',
  ].join('\n');

  if (branch === 'sim-test') {
    return normalizeBranchModules(
      {
        main: `${mainJs}\n// sim-test experimental telemetry enabled\n`,
        'role.harvester': harvesterJs,
        'pathfinder.wasm': {binary: DEMO_WASM_BASE64.repeat(32)},
      },
      branch,
    );
  }

  if (branch === 'backup-v3') {
    return normalizeBranchModules(
      {
        main: `// Stable snapshot backup-v3\n${mainJs}`,
        'room.tower': towerJs,
      },
      branch,
    );
  }

  return normalizeBranchModules(
    {
      main: mainJs,
      'role.harvester': harvesterJs,
      'room.tower': towerJs,
      'pathfinder.wasm': {binary: DEMO_WASM_BASE64.repeat(64)},
    },
    branch,
  );
}
