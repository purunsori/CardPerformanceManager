import { createContext, useContext } from 'react';
import type { FontSize } from '../hooks/useFontSize';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export interface AppContextValue {
  ready: boolean;
  bootError: string | null;
  activeMonth: string | null;
  refreshToken: number;
  bump: () => void;
  retryBoot: () => void;
  switchActiveMonth: (month: string) => void;
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemePreference) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) {
    throw new Error('useApp은 AppProvider 내부에서만 사용할 수 있습니다.');
  }
  return value;
}
