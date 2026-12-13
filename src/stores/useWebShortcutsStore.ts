import {create} from 'zustand';
import {
  addWebShortcut,
  moveWebShortcut,
  removeWebShortcut,
  updateWebShortcut,
  type WebShortcut,
  type ShortcutInput,
  type ShortcutError,
} from '@core/web-shortcuts';
import {loadWebShortcuts, saveWebShortcuts} from '@/storage/secure-storage';

type Result = Promise<ShortcutError | 'save_failed' | null>;
interface State {
  loaded: boolean;
  saving: boolean;
  shortcuts: WebShortcut[];
  loadShortcuts: () => Promise<void>;
  addShortcut: (input: ShortcutInput) => Result;
  updateShortcut: (id: string, input: ShortcutInput) => Result;
  moveShortcut: (id: string, direction: 'up' | 'down') => Result;
  removeShortcut: (id: string) => Result;
}

export const useWebShortcutsStore = create<State>((set, get) => {
  async function persist(change: ReturnType<typeof addWebShortcut>): Result {
    if (!change.ok) return change.reason;
    if (!get().loaded || get().saving) return 'save_failed';
    set({saving: true});
    try {
      await saveWebShortcuts(change.items);
      set({shortcuts: change.items});
      return null;
    } catch {
      return 'save_failed';
    } finally {
      set({saving: false});
    }
  }
  return {
    loaded: false,
    saving: false,
    shortcuts: [],
    async loadShortcuts() {
      if (get().loaded) return;
      const shortcuts = await loadWebShortcuts();
      if (!get().loaded) set({shortcuts, loaded: true});
    },
    addShortcut: input => persist(addWebShortcut(get().shortcuts, input)),
    updateShortcut: (id, input) => persist(updateWebShortcut(get().shortcuts, id, input)),
    moveShortcut: (id, direction) =>
      persist({ok: true, items: moveWebShortcut(get().shortcuts, id, direction)}),
    removeShortcut: id => persist({ok: true, items: removeWebShortcut(get().shortcuts, id)}),
  };
});
