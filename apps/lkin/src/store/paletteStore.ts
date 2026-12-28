import { create } from 'zustand';

/** Открыта ли строка поиска (Ctrl+K, components/CommandBar) */
interface PaletteState { paletteOpen: boolean; closePalette: () => void; togglePalette: () => void }

export const usePaletteStore = create<PaletteState>((set, get) => ({
  paletteOpen: false,
  closePalette: () => set({ paletteOpen: false }),
  togglePalette: () => set({ paletteOpen: !get().paletteOpen }),
}));
