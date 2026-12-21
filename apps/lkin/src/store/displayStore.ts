import { create } from 'zustand';
import { EMPTY_WORKSPACE, localDisplayAreas, type DisplayWorkspace } from '../../workspace/displays';

/**
 * Область окон программы. В браузере она одна — окно вкладки, поэтому
 * состояние постоянно: режима «на всех мониторах» нет.
 */
interface DisplayState {
  workspace: DisplayWorkspace; available: boolean; busy: boolean; error: string;
  init: () => (() => void);
}
export const useDisplayStore = create<DisplayState>(() => ({
  workspace: EMPTY_WORKSPACE, available: false, busy: false, error: '',
  init: () => () => {},
}));
/** Taskbars auto-hide, so maximized Flux windows use the selected OS work area. */
export const workspaceAreas = (workspace: DisplayWorkspace) => localDisplayAreas(workspace, 0);
