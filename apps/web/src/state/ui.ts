import { create } from 'zustand';
import type { Role } from '../lib/api';

export interface ToastMsg {
  id: number;
  text: string;
}

interface UiState {
  role: Role;
  theme: 'light' | 'dark';
  customerView: boolean;
  paletteOpen: boolean;
  intakeOpen: boolean;
  takeoffOpen: boolean;
  toasts: ToastMsg[];
  setRole: (role: Role) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setCustomerView: (on: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  setIntakeOpen: (open: boolean) => void;
  setTakeoffOpen: (open: boolean) => void;
  pushToast: (text: string) => void;
  dismissToast: (id: number) => void;
}

const initialTheme = (): 'light' | 'dark' => {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('hg-theme');
  return saved === 'dark' ? 'dark' : 'light';
};

export const useUi = create<UiState>(set => ({
  role: 'admin',
  theme: initialTheme(),
  customerView: false,
  paletteOpen: false,
  intakeOpen: false,
  takeoffOpen: false,
  toasts: [],
  setRole: role => set({ role }),
  setTheme: theme => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      window.localStorage.setItem('hg-theme', theme);
    }
    set({ theme });
  },
  setCustomerView: customerView => set({ customerView }),
  setPaletteOpen: paletteOpen => set({ paletteOpen }),
  setIntakeOpen: intakeOpen => set({ intakeOpen }),
  setTakeoffOpen: takeoffOpen => set({ takeoffOpen }),
  pushToast: text => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    set(s => ({ toasts: [...s.toasts.slice(-3), { id, text }] }));
    setTimeout(() => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 4500);
  },
  dismissToast: id => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
}));

export const toast = (text: string) => useUi.getState().pushToast(text);
