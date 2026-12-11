import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  createDemoBranchCode,
  createDemoBranches,
  normalizeBranchModules,
  normalizeBranchesList,
  type BranchSummary,
  type NormalizedBranchCode,
} from '@core/code-branches';
import {ScreepsApiClient} from '@core/screeps-api';

export interface CodeBranchesClientParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
}

let branchesReqSeq = 0;
let codeReqSeq = 0;

interface CodeBranchesState {
  branches: BranchSummary[];
  selectedBranch: string | null;
  codeByBranch: Record<string, NormalizedBranchCode>;
  loaded: boolean;
  branchesLoading: boolean;
  branchesRefreshing: boolean;
  codeLoading: boolean;
  mutating: boolean;
  error: string | null;
  codeError: string | null;

  fetchBranches: (
    params: CodeBranchesClientParams,
    options?: {force?: boolean; isPullToRefresh?: boolean},
  ) => Promise<void>;
  selectBranch: (params: CodeBranchesClientParams, branch: string, force?: boolean) => Promise<void>;
  fetchBranchCode: (
    params: CodeBranchesClientParams,
    branch: string,
    force?: boolean,
  ) => Promise<void>;
  setActiveBranch: (
    params: CodeBranchesClientParams,
    branch: string,
    activeName: 'activeWorld' | 'activeSim',
  ) => Promise<{ok: boolean; error?: string}>;
  cloneBranch: (
    params: CodeBranchesClientParams,
    sourceBranch: string,
    newName: string,
  ) => Promise<{ok: boolean; error?: string}>;
  deleteBranch: (
    params: CodeBranchesClientParams,
    branch: string,
  ) => Promise<{ok: boolean; error?: string}>;
  reset: () => void;
}

export const useCodeBranchesStore = create<CodeBranchesState>((set, get) => ({
  branches: [],
  selectedBranch: null,
  codeByBranch: {},
  loaded: false,
  branchesLoading: false,
  branchesRefreshing: false,
  codeLoading: false,
  mutating: false,
  error: null,
  codeError: null,

  fetchBranches: async (params, options = {}) => {
    const {force = false, isPullToRefresh = false} = options;
    if (params.mode === 'unauthenticated') return;

    if (params.mode === 'demo') {
      const existing = get().loaded ? get().branches : createDemoBranches();
      const chosen =
        get().selectedBranch && existing.some(b => b.branch === get().selectedBranch)
          ? get().selectedBranch!
          : existing[0]?.branch ?? null;
      const nextCodeMap = {...get().codeByBranch};
      if (chosen && !nextCodeMap[chosen]) {
        nextCodeMap[chosen] = createDemoBranchCode(chosen);
      }
      set({
        branches: existing,
        selectedBranch: chosen,
        codeByBranch: nextCodeMap,
        loaded: true,
        branchesLoading: false,
        branchesRefreshing: false,
        codeLoading: false,
        error: null,
        codeError: null,
      });
      return;
    }

    if (get().loaded && !force && !isPullToRefresh) return;

    const seq = ++branchesReqSeq;
    set({
      branchesLoading: !get().loaded && !isPullToRefresh,
      branchesRefreshing: isPullToRefresh,
      error: null,
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const res = await api.getUserBranches();
      if (seq !== branchesReqSeq) return;
      const normalized = normalizeBranchesList(res.list);
      const currentSelected = get().selectedBranch;
      const nextSelected =
        currentSelected && normalized.some(b => b.branch === currentSelected)
          ? currentSelected
          : normalized[0]?.branch ?? null;

      set({
        branches: normalized,
        selectedBranch: nextSelected,
        loaded: true,
        branchesLoading: false,
        branchesRefreshing: false,
        error: null,
      });

      if (nextSelected) {
        await get().fetchBranchCode(params, nextSelected, force || isPullToRefresh);
      }
    } catch (err: any) {
      if (seq !== branchesReqSeq) return;
      set({
        branchesLoading: false,
        branchesRefreshing: false,
        error: err?.message ? String(err.message) : t('stores.branches.fetchListFailed'),
      });
    }
  },

  selectBranch: async (params, branch, force = false) => {
    set({selectedBranch: branch, codeError: null});
    await get().fetchBranchCode(params, branch, force);
  },

  fetchBranchCode: async (params, branch, force = false) => {
    if (params.mode === 'unauthenticated' || !branch) return;

    if (params.mode === 'demo') {
      if (!get().codeByBranch[branch] || force) {
        const demoCode = get().codeByBranch[branch] ?? createDemoBranchCode(branch);
        set(state => ({
          codeByBranch: {...state.codeByBranch, [branch]: demoCode},
          codeLoading: false,
          codeError: null,
        }));
      }
      return;
    }

    if (get().codeByBranch[branch] && !force) {
      set({codeLoading: false, codeError: null});
      return;
    }

    const seq = ++codeReqSeq;
    set({codeLoading: true, codeError: null});

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const res = await api.getUserCode(branch);
      if (seq !== codeReqSeq) return;
      const normalized = normalizeBranchModules(res.modules, res.branch || branch);
      set(state => ({
        codeByBranch: {...state.codeByBranch, [branch]: normalized},
        branches: state.branches.map(b =>
          b.branch === branch ? {...b, moduleCount: normalized.modules.length} : b,
        ),
        codeLoading: false,
        codeError: null,
      }));
    } catch (err: any) {
      if (seq !== codeReqSeq) return;
      set({
        codeLoading: false,
        codeError: err?.message
          ? String(err.message)
          : t('stores.branches.fetchCodeFailed', {branch}),
      });
    }
  },

  setActiveBranch: async (params, branch, activeName) => {
    if (params.mode === 'demo') {
      const next = normalizeBranchesList(
        get().branches.map(b => ({
          branch: b.branch,
          activeWorld: activeName === 'activeWorld' ? b.branch === branch : b.activeWorld,
          activeSim: activeName === 'activeSim' ? b.branch === branch : b.activeSim,
          timestamp: b.timestamp ?? undefined,
          modules: b.moduleCount ? Object.fromEntries(Array.from({length: b.moduleCount}, (_, i) => [`m${i}`, ''])) : undefined,
        })),
      );
      set({branches: next, error: null});
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.setActiveBranch(branch, activeName);
      set({mutating: false});
      await get().fetchBranches(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.branches.switchFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  cloneBranch: async (params, sourceBranch, newName) => {
    const cleanNew = newName.trim();
    if (!cleanNew) return {ok: false, error: t('stores.branches.emptyNewBranch')};

    if (params.mode === 'demo') {
      const sourceCode =
        get().codeByBranch[sourceBranch] ?? createDemoBranchCode(sourceBranch);
      const clonedCode: NormalizedBranchCode = {
        ...sourceCode,
        branch: cleanNew,
        modules: sourceCode.modules.map(m => ({...m})),
      };
      const now = Date.now();
      const nextBranches = normalizeBranchesList([
        ...get().branches.map(b => ({
          branch: b.branch,
          activeWorld: b.activeWorld,
          activeSim: b.activeSim,
          timestamp: b.timestamp ?? undefined,
          modules: b.moduleCount
            ? Object.fromEntries(Array.from({length: b.moduleCount}, (_, i) => [`m${i}`, '']))
            : undefined,
        })),
        {
          branch: cleanNew,
          activeWorld: false,
          activeSim: false,
          timestamp: now,
          modules: Object.fromEntries(clonedCode.modules.map(m => [m.name, ''])),
        },
      ]);
      set(state => ({
        branches: nextBranches,
        selectedBranch: cleanNew,
        codeByBranch: {...state.codeByBranch, [cleanNew]: clonedCode},
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.cloneBranch(sourceBranch, cleanNew);
      set({mutating: false, selectedBranch: cleanNew});
      await get().fetchBranches(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.branches.cloneFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  deleteBranch: async (params, branch) => {
    if (params.mode === 'demo') {
      const nextBranches = get().branches.filter(b => b.branch !== branch);
      const nextCodeMap = {...get().codeByBranch};
      delete nextCodeMap[branch];
      const nextSelected =
        get().selectedBranch === branch ? nextBranches[0]?.branch ?? null : get().selectedBranch;
      if (nextSelected && !nextCodeMap[nextSelected]) {
        nextCodeMap[nextSelected] = createDemoBranchCode(nextSelected);
      }
      set({
        branches: nextBranches,
        selectedBranch: nextSelected,
        codeByBranch: nextCodeMap,
        error: null,
      });
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.deleteBranch(branch);
      set(state => {
        const nextCodeMap = {...state.codeByBranch};
        delete nextCodeMap[branch];
        return {
          mutating: false,
          codeByBranch: nextCodeMap,
        };
      });
      await get().fetchBranches(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.branches.deleteFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  reset: () => {
    branchesReqSeq++;
    codeReqSeq++;
    set({
      branches: [],
      selectedBranch: null,
      codeByBranch: {},
      loaded: false,
      branchesLoading: false,
      branchesRefreshing: false,
      codeLoading: false,
      mutating: false,
      error: null,
      codeError: null,
    });
  },
}));
