import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { toErrorMessage } from '../domain/errors';
import { ServiceWorkerUpdatePrompt } from '../components/ServiceWorkerUpdatePrompt';
import { syncActiveMonth } from '../db/monthsRepo';
import { useFontSize } from '../hooks/useFontSize';
import { useTheme } from '../hooks/useTheme';
import { AppContext, type AppContextValue } from './AppContext';

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [activeMonth, setActiveMonthState] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const { preference, resolved, setPreference } = useTheme();
  const { fontSize, setFontSize } = useFontSize();

  const bump = useCallback(() => {
    setRefreshToken((token) => token + 1);
  }, []);

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      const month = await syncActiveMonth();
      setActiveMonthState(month);
      setReady(true);
    } catch (error) {
      setReady(false);
      setBootError(toErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  // 앱이 백그라운드에 있다가 다시 보일 때 한국 시간 기준 월 자동 전환을 확인한다.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      void (async () => {
        try {
          const month = await syncActiveMonth();
          setActiveMonthState((previous) => (previous === month ? previous : month));
          setRefreshToken((token) => token + 1);
        } catch {
          // 다음 조작 시 다시 확인한다.
        }
      })();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  const retryBoot = useCallback(() => {
    setReady(false);
    void boot();
  }, [boot]);

  const switchActiveMonth = useCallback((month: string) => {
    setActiveMonthState(month);
    setRefreshToken((token) => token + 1);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      bootError,
      activeMonth,
      refreshToken,
      bump,
      retryBoot,
      switchActiveMonth,
      theme: preference,
      resolvedTheme: resolved,
      setTheme: setPreference,
      fontSize,
      setFontSize,
    }),
    [
      ready,
      bootError,
      activeMonth,
      refreshToken,
      bump,
      retryBoot,
      switchActiveMonth,
      preference,
      resolved,
      setPreference,
      fontSize,
      setFontSize,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <ServiceWorkerUpdatePrompt />
    </AppContext.Provider>
  );
}
