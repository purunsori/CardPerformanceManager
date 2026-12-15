import { useEffect, useRef, useState } from 'react';

function hasActiveWork(): boolean {
  if (document.querySelector('[role="dialog"]')) return true;
  if (document.querySelector('button[aria-busy="true"]')) return true;
  const active = document.activeElement;
  return Boolean(
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLInputElement && !active.disabled) ||
    (active instanceof HTMLElement && active.isContentEditable),
  );
}

export function ServiceWorkerUpdatePrompt() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [visible, setVisible] = useState(false);
  const [updating, setUpdating] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const updateServiceWorkerRef = useRef<((reloadPage?: boolean) => Promise<void>) | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    // 테스트 환경에서는 가상 모듈을 동적으로 읽어 등록 실패가 앱을 중단시키지 않게 한다.
    void import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return;
        updateServiceWorkerRef.current = registerSW({
          immediate: true,
          onNeedRefresh: () => {
            setDeferred(false);
            setUpdateAvailable(true);
          },
          onOfflineReady: () => undefined,
          onRegisteredSW: (_swUrl, registration) => {
            registrationRef.current = registration;
          },
          onRegisterError: () => undefined,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const checkForUpdate = () => {
      void registrationRef.current?.update().catch(() => undefined);
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        setDeferred(false);
        checkForUpdate();
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    const interval = window.setInterval(checkForUpdate, 60 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const refreshVisibility = () => {
      setVisible(updateAvailable && !deferred && !hasActiveWork());
    };
    refreshVisibility();
    const interval = window.setInterval(refreshVisibility, 1000);
    return () => window.clearInterval(interval);
  }, [updateAvailable, deferred]);

  if (!visible) return null;

  const applyUpdate = async () => {
    setUpdating(true);
    try {
      await updateServiceWorkerRef.current?.(true);
    } catch {
      setUpdating(false);
    }
  };

  return (
    <section
      aria-label="앱 업데이트"
      className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md border-t border-slate-300 bg-white/95 px-4 py-3 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95"
    >
      <p className="text-sm font-semibold">새 버전이 준비되어 있습니다.</p>
      <p className="hint mt-1">지금 업데이트하면 앱이 다시 열립니다. 저장된 데이터는 그대로 유지됩니다.</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn-secondary flex-1"
          disabled={updating}
          onClick={() => {
            setDeferred(true);
            setVisible(false);
          }}
        >
          나중에
        </button>
        <button
          type="button"
          className="btn-primary flex-1"
          disabled={updating}
          aria-busy={updating}
          onClick={() => void applyUpdate()}
        >
          {updating ? '업데이트 중...' : '지금 업데이트'}
        </button>
      </div>
    </section>
  );
}
