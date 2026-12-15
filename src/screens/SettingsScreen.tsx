import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { ErrorBanner, InfoBanner } from '../components/Banners';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  CalculatorIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  DownloadIcon,
  UploadIcon,
} from '../components/Icons';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkipLink } from '../components/SkipLink';
import { listActiveCards, moveCard } from '../db/cardsRepo';
import {
  backupFileName,
  countBackupRecords,
  createBackup,
  fingerprintRestoreCopy,
  getCurrentBackupValidation,
  getCurrentRecordCounts,
  getRestoreRecoverySnapshot,
  getRestoreSafetyRecord,
  getRestoreSafetySnapshot,
  hasRestoreRecoverySnapshot,
  hasRestoreSafetySnapshot,
  MAX_BACKUP_BYTES,
  restoreBackup,
  restoreRecoveryFileName,
  serializeBackup,
  serializeRestoreRecoverySnapshot,
  undoLastRestore,
  validateBackup,
  type BackupRecordCounts,
  type CurrentBackupValidation,
} from '../db/backup';
import { db } from '../db/db';
import { countMonthEntries } from '../db/entriesRepo';
import { readLastBackupAt, writeLastBackupAt } from '../db/metaRepo';
import {
  cancelActiveMonth,
  listMonths,
  startNextMonth,
  syncActiveMonth,
} from '../db/monthsRepo';
import { toErrorMessage } from '../domain/errors';
import { formatWon } from '../domain/money';
import {
  addMonths,
  compareMonths,
  formatSeoulDateTime,
  isPastMonth,
  monthLabel,
  seoulMonthKey,
} from '../domain/month';
import {
  getStoragePersistenceStatus,
  requestStoragePersistence,
  type StoragePersistenceStatus,
} from '../lib/storagePersistence';
import type { CardRecord, MonthRecord } from '../domain/types';
import { CATEGORY_LABELS } from '../domain/types';
import type { ThemePreference } from '../app/AppContext';
import { FONT_SIZE_OPTIONS } from '../hooks/useFontSize';
import { downloadTextFile } from '../lib/download';

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '시스템' },
  { value: 'light', label: '라이트' },
  { value: 'dark', label: '다크' },
];

const BACKUP_RECOMMENDATION_MS = 7 * 24 * 60 * 60 * 1000;

function formatRecordCounts(counts: BackupRecordCounts): string {
  return `카드 ${counts.cards}개, 월 ${counts.months}개, 월별 카드 ${counts.monthlyCards}개, 사용 내역 ${counts.entries}건, 정기 결제 항목 ${counts.recurringItems}개, 정기 결제 완료 ${counts.recurringCompletions}건`;
}

/** FileReader 기반 텍스트 읽기(구형/테스트 환경의 Blob.text 미지원 대비). */
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('파일을 읽을 수 없습니다.'));
    };
    reader.readAsText(file);
  });
}

export function SettingsScreen() {
  const {
    ready, activeMonth, refreshToken, bump, switchActiveMonth, theme, setTheme, fontSize, setFontSize,
  } = useApp();

  const [months, setMonths] = useState<MonthRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmNextMonth, setConfirmNextMonth] = useState<string | null>(null);
  const [confirmCancelMonth, setConfirmCancelMonth] = useState(false);
  const [activeEntryCount, setActiveEntryCount] = useState(0);
  const [pendingRestore, setPendingRestore] = useState<{
    raw: unknown;
    currentCounts: BackupRecordCounts;
    targetCounts: BackupRecordCounts;
    includesDinnerCalculator: boolean;
    hasSafetySnapshot: boolean;
    safetyFingerprint: string | null;
    hasRecoverySnapshot: boolean;
    recoveryFingerprint: string | null;
    currentValidation: CurrentBackupValidation;
  } | null>(null);
  const [restoreErrors, setRestoreErrors] = useState<string[]>([]);
  const [hasSafetySnapshot, setHasSafetySnapshot] = useState(false);
  const [hasRecoverySnapshot, setHasRecoverySnapshot] = useState(false);
  const [currentValidation, setCurrentValidation] = useState<CurrentBackupValidation>({
    ok: true,
    errors: [],
  });
  const [restoreRiskConfirmed, setRestoreRiskConfirmed] = useState(false);
  const [confirmUndoRestore, setConfirmUndoRestore] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [storageStatus, setStorageStatus] = useState<StoragePersistenceStatus>('unavailable');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async () => {
      try {
        const [monthList, cardList, entryCount, safety, backupAt, validation, recovery] =
          await Promise.all([
            listMonths(),
            listActiveCards(),
            activeMonth ? countMonthEntries(activeMonth) : Promise.resolve(0),
            hasRestoreSafetySnapshot(),
            readLastBackupAt(),
            getCurrentBackupValidation(),
            hasRestoreRecoverySnapshot(),
          ]);
        if (cancelled) return;
        setMonths(monthList);
        setCards(cardList);
        setActiveEntryCount(entryCount);
        setHasSafetySnapshot(safety);
        setLastBackupAt(backupAt);
        setCurrentValidation(validation);
        setHasRecoverySnapshot(recovery);
        setLoadError(null);
      } catch (error) {
        if (!cancelled) setLoadError(toErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, refreshToken, activeMonth]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void getStoragePersistenceStatus().then((status) => {
      if (!cancelled) setStorageStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, refreshToken]);

  const nextMonth = activeMonth ? addMonths(activeMonth, 1) : seoulMonthKey();
  const nextIsFuture = compareMonths(nextMonth, seoulMonthKey()) > 0;

  // 실수로 시작한 새 달은 '직접 시작한 가장 최근 월'이고 사용 내역이 없을 때만 취소할 수 있다.
  const activeRecord = activeMonth
    ? months.find((month) => month.month === activeMonth)
    : undefined;
  const latestMonth = months.length > 0 ? months[months.length - 1]?.month : undefined;
  const previousOfActive = activeMonth
    ? [...months].reverse().find((month) => compareMonths(month.month, activeMonth) < 0)?.month
    : undefined;
  const canCancelManualMonth =
    Boolean(activeMonth && previousOfActive) &&
    activeRecord?.source === 'manual' &&
    activeMonth === latestMonth &&
    activeEntryCount === 0;
  const cancelBlockedReason =
    activeRecord?.source === 'manual' &&
    activeMonth === latestMonth &&
    previousOfActive &&
    activeEntryCount > 0
      ? '사용 내역이 있는 달은 취소할 수 없습니다. 사용 내역을 먼저 삭제해 주세요.'
      : null;

  const handleStartNextMonth = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const created = await startNextMonth();
      switchActiveMonth(created);
      setConfirmNextMonth(null);
      setStatus({ tone: 'success', text: `${monthLabel(created)}을 시작했습니다.` });
    } catch (error) {
      setConfirmNextMonth(null);
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelMonth = async () => {
    const target = activeMonth;
    setBusy(true);
    setStatus(null);
    try {
      const previous = await cancelActiveMonth();
      switchActiveMonth(previous);
      setConfirmCancelMonth(false);
      setStatus({
        tone: 'success',
        text: `${target ? monthLabel(target) : '새 달'} 시작을 취소하고 ${monthLabel(previous)}으로 돌아왔습니다.`,
      });
    } catch (error) {
      setConfirmCancelMonth(false);
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (cardId: string, direction: 'up' | 'down') => {
    setStatus(null);
    try {
      await moveCard(cardId, direction);
      setCards(await listActiveCards());
      bump();
    } catch (error) {
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    }
  };

  const handleBackup = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const backup = await createBackup();
      downloadTextFile(backupFileName(), serializeBackup(backup));
      const backupAt = new Date(backup.exportedAt);
      await writeLastBackupAt(backupAt);
      setLastBackupAt(backup.exportedAt);
      setStatus({
        tone: 'success',
        text: '백업 파일 내보내기를 요청했습니다. 다운로드 폴더에 파일이 저장됐는지 확인해 주세요.',
      });
    } catch (error) {
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPersistence = async () => {
    setStorageStatus(await requestStoragePersistence());
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setRestoreErrors([]);
    setStatus(null);

    if (file.size > MAX_BACKUP_BYTES) {
      setRestoreErrors([
        `백업 파일이 너무 큽니다. 최대 ${Math.round(MAX_BACKUP_BYTES / 1024 / 1024)}MiB 이하의 파일을 선택해 주세요.`,
      ]);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFileText(file));
    } catch {
      setRestoreErrors(['JSON 파일을 읽을 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요.']);
      return;
    }

    const result = validateBackup(parsed);
    if (!result.ok) {
      setRestoreErrors(result.errors);
      return;
    }
    if (result.warnings.length > 0) {
      setStatus({ tone: 'warning', text: result.warnings.join(' ') });
    }

    try {
      const [currentCounts, validation, safetyRecord, recoveryRecord] = await Promise.all([
        getCurrentRecordCounts(),
        getCurrentBackupValidation(),
        getRestoreSafetyRecord(),
        getRestoreRecoverySnapshot(),
      ]);
      setCurrentValidation(validation);
      setRestoreRiskConfirmed(false);
      setPendingRestore({
        raw: parsed,
        currentCounts,
        targetCounts: countBackupRecords(result.value.data),
        includesDinnerCalculator: result.includesDinnerCalculator,
        hasSafetySnapshot: Boolean(safetyRecord),
        safetyFingerprint: safetyRecord ? fingerprintRestoreCopy(safetyRecord.backup) : null,
        hasRecoverySnapshot: Boolean(recoveryRecord),
        recoveryFingerprint: recoveryRecord ? fingerprintRestoreCopy(recoveryRecord.backup) : null,
        currentValidation: validation,
      });
    } catch (error) {
      setRestoreErrors([`현재 데이터 개수를 확인하지 못해 복원을 중단했습니다. ${toErrorMessage(error)}`]);
    }
  };

  const handleRestore = async () => {
    if (!pendingRestore) return;
    const wasCorrupted = !pendingRestore.currentValidation.ok;
    setBusy(true);
    try {
      const summary = await restoreBackup(pendingRestore.raw, db, new Date(), {
        allowCorruptedCurrentRecovery: wasCorrupted,
        overwriteSafetyConfirmed:
          !wasCorrupted && pendingRestore.hasSafetySnapshot ? restoreRiskConfirmed : false,
        overwriteRecoveryConfirmed:
          wasCorrupted && pendingRestore.hasRecoverySnapshot ? restoreRiskConfirmed : false,
        expectedSafetyFingerprint: wasCorrupted ? undefined : pendingRestore.safetyFingerprint,
        expectedRecoveryFingerprint: wasCorrupted ? pendingRestore.recoveryFingerprint : undefined,
      });
      const month = await syncActiveMonth();
      switchActiveMonth(month);
      bump();
      setPendingRestore(null);
      setRestoreErrors([]);
      setRestoreRiskConfirmed(false);
      setHasSafetySnapshot((previous) => (wasCorrupted ? previous : true));
      setHasRecoverySnapshot((previous) => previous || wasCorrupted);
      setStatus({
        tone: 'success',
        text: wasCorrupted
          ? `복원 완료: 카드 ${summary.cards}개, 월 ${summary.months}개, 사용 내역 ${summary.entries}건. 손상된 이전 데이터는 원본 복구 사본으로 별도 보관했고, 기존 정상 안전 사본은 그대로 유지했습니다.`
          : `복원 완료: 카드 ${summary.cards}개, 월 ${summary.months}개, 사용 내역 ${summary.entries}건, 정기 결제 항목 ${summary.recurringItems}개, 정기 결제 완료 ${summary.recurringCompletions}건. 필요하면 아래에서 복원 직전 상태로 되돌릴 수 있습니다.`,
      });
    } catch (error) {
      setPendingRestore(null);
      setRestoreRiskConfirmed(false);
      setRestoreErrors(toErrorMessage(error).split('\n'));
    } finally {
      setBusy(false);
    }
  };

  const handleExportSafetySnapshot = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const safety = await getRestoreSafetySnapshot();
      if (!safety) throw new Error('내보낼 안전 사본이 없습니다.');
      downloadTextFile(backupFileName(), serializeBackup(safety));
      setStatus({
        tone: 'success',
        text: '안전 사본 파일 내보내기를 요청했습니다. 다운로드 폴더에 파일이 저장됐는지 확인해 주세요.',
      });
    } catch (error) {
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleExportRecoverySnapshot = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const recovery = await getRestoreRecoverySnapshot();
      if (!recovery) throw new Error('내보낼 손상 데이터 원본 사본이 없습니다.');
      downloadTextFile(restoreRecoveryFileName(), serializeRestoreRecoverySnapshot(recovery));
      setStatus({
        tone: 'success',
        text: '손상 데이터 원본 사본 내보내기를 요청했습니다. 다운로드 폴더에 파일이 저장됐는지 확인해 주세요.',
      });
    } catch (error) {
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleUndoRestore = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const summary = await undoLastRestore();
      const month = await syncActiveMonth();
      switchActiveMonth(month);
      bump();
      setConfirmUndoRestore(false);
      setHasSafetySnapshot(false);
      setStatus({
        tone: 'success',
        text: `복원 직전 상태로 되돌렸습니다: 카드 ${summary.cards}개, 월 ${summary.months}개, 사용 내역 ${summary.entries}건`,
      });
    } catch (error) {
      setConfirmUndoRestore(false);
      setStatus({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const backupAgeMs = lastBackupAt ? Date.now() - Date.parse(lastBackupAt) : null;
  const shouldRecommendBackup = backupAgeMs === null || backupAgeMs >= BACKUP_RECOMMENDATION_MS;

  return (
    <div className="app-shell pb-10">
      <SkipLink />
      <ScreenHeader title="설정" fallbackTo="/" />

      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {loadError ? <ErrorBanner message={loadError} onRetry={bump} /> : null}

        {status ? <InfoBanner tone={status.tone}>{status.text}</InfoBanner> : null}

        {restoreErrors.length > 0 ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
          >
            <p className="font-semibold">백업 파일을 복원할 수 없습니다.</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {restoreErrors.slice(0, 8).map((message, index) => (
                <li key={`${index}-${message}`}>{message}</li>
              ))}
            </ul>
            {restoreErrors.length > 8 ? <p className="mt-1">외 {restoreErrors.length - 8}건</p> : null}
          </div>
        ) : null}

        <section aria-labelledby="month-heading" className="panel">
          <h2 id="month-heading" className="text-sm font-bold">
            월 관리
          </h2>
          <p className="mt-2 text-sm">
            현재 작업 월:{' '}
            <strong className="text-indigo-600 dark:text-indigo-400">
              {activeMonth ? monthLabel(activeMonth) : '-'}
            </strong>
          </p>
          <p className="hint mt-1">
            한국 시간 기준으로 매월 1일에 자동으로 새 달이 시작됩니다. 이전 달 기록은 그대로 보존되며,
            어느 달이든 사용금액을 등록·수정·삭제할 수 있습니다.
          </p>
          <button
            type="button"
            className="btn-secondary mt-3 w-full"
            onClick={() => setConfirmNextMonth(nextMonth)}
            disabled={busy}
          >
            새 달 시작 ({monthLabel(nextMonth)})
          </button>
          {canCancelManualMonth && activeMonth && previousOfActive ? (
            <>
              <button
                type="button"
                className="btn-secondary mt-2 w-full"
                onClick={() => setConfirmCancelMonth(true)}
                disabled={busy}
              >
                새 달 시작 취소 ({monthLabel(activeMonth)})
              </button>
              <p className="hint mt-1">
                실수로 시작한 달만 취소할 수 있습니다. 이 달에 입력한 사용 내역이 없으면 취소 후{' '}
                {monthLabel(previousOfActive)}으로 돌아갑니다.
              </p>
            </>
          ) : null}
          {cancelBlockedReason ? <p className="hint mt-1">{cancelBlockedReason}</p> : null}

          <h3 className="mt-4 text-xs font-bold text-slate-500 dark:text-slate-400">월 목록</h3>
          {months.length === 0 ? (
            <p className="hint mt-1">아직 생성된 월이 없습니다.</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-200 dark:divide-slate-800">
              {months.map((month) => (
                <li key={month.month} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{monthLabel(month.month)}</p>
                    <p className="hint">
                      {month.month === activeMonth
                        ? '현재 작업 월'
                        : isPastMonth(month.month)
                          ? '지난 달 · 기록 수정 가능'
                          : '기록 수정 가능'}
                    </p>
                  </div>
                  <Link
                    to={`/?month=${month.month}`}
                  className="btn-secondary shrink-0 px-3 text-xs"
                    aria-label={`${monthLabel(month.month)} 조회`}
                  >
                    조회
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="order-heading" className="panel">
          <h2 id="order-heading" className="text-sm font-bold">
            카드 표시 순서
          </h2>
          <p className="hint mt-1">위/아래 버튼으로 메인 화면의 카드 순서를 바꿉니다.</p>
          {cards.length === 0 ? (
            <p className="hint mt-3">등록된 카드가 없습니다.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
              {cards.map((card, index) => (
                <li key={card.id} className="flex items-center justify-between gap-2 py-1.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{card.name}</p>
                    <p className="hint">
                      {CATEGORY_LABELS[card.category]} · {formatWon(card.target)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="btn-ghost min-h-11 min-w-11"
                      aria-label={`${card.name} 위로 이동`}
                      disabled={index === 0}
                      onClick={() => void handleMove(card.id, 'up')}
                    >
                      <ChevronUpIcon />
                    </button>
                    <button
                      type="button"
                      className="btn-ghost min-h-11 min-w-11"
                      aria-label={`${card.name} 아래로 이동`}
                      disabled={index === cards.length - 1}
                      onClick={() => void handleMove(card.id, 'down')}
                    >
                      <ChevronDownIcon />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="backup-heading" className="panel">
          <h2 id="backup-heading" className="text-sm font-bold">
            백업 / 복원
          </h2>
          <p className="hint mt-1">
            모든 기록은 이 브라우저에만 저장됩니다. 브라우저 데이터를 삭제하면 복구할 수 없으므로 정기적으로
            백업해 주세요.
          </p>
          <p className="hint mt-2" role="status">
            마지막 백업 내보내기 요청:{' '}
            {lastBackupAt ? formatSeoulDateTime(lastBackupAt) : '아직 백업 내보내기 요청 기록이 없습니다.'}
          </p>
          {shouldRecommendBackup ? (
            <p className="mt-1 text-sm font-semibold text-amber-700 dark:text-amber-300" role="status">
              {lastBackupAt
                ? '마지막 백업 내보내기 요청 이후 7일이 지났습니다. 백업 파일을 확인하고 새로 내보내기를 권장합니다.'
                : '아직 백업 내보내기 요청 기록이 없습니다. 백업을 권장합니다.'}
            </p>
          ) : null}
          {!currentValidation.ok ? (
            <p className="mt-2 text-sm font-semibold text-rose-700 dark:text-rose-300" role="alert">
              현재 데이터 검증에 실패했습니다: {currentValidation.errors.slice(0, 3).join(' ')} 정상 백업으로
              복구하려면 위험을 확인해야 하며, 손상 데이터는 원본 복구 사본으로 별도 보관됩니다.
            </p>
          ) : null}
          <p className="hint mt-2" role="status">
            영구 저장소:{' '}
            {storageStatus === 'granted'
              ? '승인됨'
              : storageStatus === 'denied'
                ? '아직 승인되지 않음'
                : storageStatus === 'unsupported'
                  ? '지원하지 않음'
                  : '상태를 확인할 수 없음'}
            . 브라우저가 삭제를 보류하도록 요청할 수 있지만 데이터 보존을 보장하지는 않습니다.
          </p>
          {storageStatus !== 'granted' ? (
            <button type="button" className="btn-secondary mt-2 w-full" onClick={() => void handleRequestPersistence()}>
              영구 저장 허용 요청
            </button>
          ) : null}
          {hasSafetySnapshot ? (
            <>
              <button
                type="button"
                className="btn-secondary mt-3 w-full"
                onClick={() => setConfirmUndoRestore(true)}
                disabled={busy}
              >
                복원 직전 상태로 되돌리기
              </button>
              <button
                type="button"
                className="btn-secondary mt-2 w-full"
                onClick={() => void handleExportSafetySnapshot()}
                disabled={busy}
              >
                안전 사본 파일 내보내기
              </button>
              <p className="hint mt-1">
                가장 최근 복원 직전 전체 데이터의 안전 사본이 이 기기에 보관되어 있습니다. 브라우저 데이터를
                삭제하면 안전 사본도 함께 소실될 수 있으므로 별도 파일 백업을 권장합니다.
              </p>
            </>
          ) : null}
          {hasRecoverySnapshot ? (
            <>
              <button
                type="button"
                className="btn-secondary mt-3 w-full"
                onClick={() => void handleExportRecoverySnapshot()}
                disabled={busy}
              >
                손상 데이터 원본 사본 내보내기
              </button>
              <p className="hint mt-1">검증에 실패했던 이전 데이터의 원본 사본입니다. 운영 데이터로 직접 복원되지 않습니다.</p>
            </>
          ) : null}
          <button
            type="button"
            className="btn-primary mt-3 w-full"
            onClick={() => void handleBackup()}
            disabled={busy}
          >
            <DownloadIcon />
            백업 내려받기
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
            aria-label="복원할 백업 파일 선택"
          />
          <button
            type="button"
            className="btn-secondary mt-2 w-full"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
          >
            <UploadIcon />
            백업 파일 선택
          </button>
          <p className="hint mt-2">
            복원 시 파일의 버전, 필드, 참조, 중복, 금액을 검사합니다. 현재 데이터가 정상이면 안전 사본을 만들고,
            손상됐으면 원본 복구 사본을 별도로 보관한 뒤 명시적 확인 후에만 복구합니다. 검사에 실패하면 기존
            데이터는 그대로 유지됩니다.
          </p>
        </section>

        <section aria-labelledby="font-size-heading" className="panel">
          <h2 id="font-size-heading" className="text-sm font-bold">글자 크기</h2>
          <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="font-size-heading">
            {FONT_SIZE_OPTIONS.map(({ value, label }) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-slate-300 px-1 py-2 text-center text-sm font-semibold has-[:checked]:border-indigo-500 has-[:checked]:bg-indigo-50 dark:border-slate-700 dark:has-[:checked]:bg-indigo-950/60"
              >
                <input
                  type="radio"
                  name="font-size"
                  value={value}
                  checked={fontSize === value}
                  onChange={() => setFontSize(value)}
                  className="h-4 w-4 accent-indigo-600"
                />
                <span>{label}</span>
                <span className="hint">{value}%</span>
              </label>
            ))}
          </div>
          <p className="hint mt-2">선택한 크기를 앱 전체에 적용하고 이 기기에 저장합니다.</p>
        </section>

        <section aria-labelledby="theme-heading" className="panel">
          <h2 id="theme-heading" className="text-sm font-bold">
            화면 테마
          </h2>
          <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="화면 테마">
            {THEME_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-2 py-2 text-sm font-semibold ${
                  theme === option.value
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <input
                  type="radio"
                  name="theme"
                  value={option.value}
                  checked={theme === option.value}
                  onChange={() => setTheme(option.value)}
                  className="h-4 w-4 accent-indigo-600"
                />
                {option.label}
              </label>
            ))}
          </div>
        </section>

        <section aria-labelledby="info-heading" className="panel">
          <h2 id="info-heading" className="text-sm font-bold">
            안내
          </h2>
          <ul className="hint mt-2 list-inside list-disc space-y-1">
            <li>할인율은 표시용이며 실제 할인 금액은 계산하지 않습니다.</li>
            <li>사용금액은 카드사 실적 인정금액 기준으로 입력해 주세요.</li>
            <li>실적에서 제외되는 결제는 입력하지 않습니다.</li>
            <li>결제 취소는 해당 내역을 수정하거나 삭제해 반영합니다.</li>
            <li>지난 달 기록도 수정할 수 있으며, 변경 내용은 해당 월에만 반영됩니다.</li>
          </ul>
          <p className="hint mt-3">카드 실적 관리 · 버전 1.0.0</p>
        </section>

        <section aria-labelledby="extras-heading" className="panel">
          <h2 id="extras-heading" className="text-sm font-bold">부가 기능</h2>
          <Link to="/dinner-calculator" state={{ from: '/settings' }} className="btn-secondary mt-2 w-full justify-between text-left">
            <span className="flex items-center gap-2">
              <CalculatorIcon />
              팀 저녁식대 계산기
            </span>
            <ChevronRightIcon className="h-4 w-4" />
          </Link>
        </section>
      </main>

      <ConfirmDialog
        open={confirmNextMonth !== null}
        title="새 달을 시작할까요?"
        description={
          confirmNextMonth
            ? `새로 시작할 대상 월: ${monthLabel(confirmNextMonth)} (${confirmNextMonth})\n${monthLabel(confirmNextMonth)}을 새로 시작합니다.\n현재 카드 설정이 복사되고 새 달의 누적 금액은 0원이 됩니다.\n기존 월 기록과 사용 내역은 그대로 보존됩니다.${
                nextIsFuture ? '\n아직 도래하지 않은 미래 월입니다.' : ''
              }`
            : ''
        }
        confirmLabel="시작"
        busy={busy}
        onConfirm={() => void handleStartNextMonth()}
        onCancel={() => setConfirmNextMonth(null)}
      />

      <ConfirmDialog
        open={confirmCancelMonth}
        title="새 달 시작을 취소할까요?"
        description={
          activeMonth && previousOfActive
            ? `${monthLabel(activeMonth)} 기록을 삭제하고 ${monthLabel(previousOfActive)}으로 돌아갑니다.\n${monthLabel(previousOfActive)} 이전 달의 기록과 사용 내역은 그대로 유지됩니다.`
            : ''
        }
        confirmLabel="취소하기"
        tone="danger"
        busy={busy}
        onConfirm={() => void handleCancelMonth()}
        onCancel={() => setConfirmCancelMonth(false)}
      />

      <ConfirmDialog
        open={pendingRestore !== null}
        title="백업으로 복원할까요?"
        description={
          pendingRestore
            ? `아래 데이터를 백업 내용으로 교체합니다.\n현재 데이터: ${formatRecordCounts(pendingRestore.currentCounts)}\n복원할 데이터: ${formatRecordCounts(pendingRestore.targetCounts)}\n${pendingRestore.includesDinnerCalculator ? '팀 저녁식대 계산기의 마지막 입력값도 복원합니다.' : '이 백업에는 팀 저녁식대 계산기 기록이 없어 현재 입력값을 유지합니다.'}\n${
                pendingRestore.currentValidation.ok
                  ? '복원 전 전체 데이터의 안전 사본을 먼저 만들고 검증합니다. 생성에 실패하면 복원하지 않으며, 복원 후에는 직전 상태로 되돌릴 수 있습니다.'
                  : '현재 데이터 검증에 실패했습니다. 손상 데이터는 검증되지 않은 원본 복구 사본으로 별도 보관되며 운영 데이터로 되돌릴 수 없습니다.'
              }${
                pendingRestore.hasSafetySnapshot && pendingRestore.currentValidation.ok
                  ? '\n기존 안전 사본은 새 사본으로 덮어씁니다. 먼저 파일을 내보낼 수 있습니다.'
                  : ''
              }${
                !pendingRestore.currentValidation.ok && pendingRestore.hasSafetySnapshot
                  ? '\n기존 정상 안전 사본은 삭제하지 않고 그대로 유지합니다.'
                  : ''
              }${
                !pendingRestore.currentValidation.ok && pendingRestore.hasRecoverySnapshot
                  ? '\n기존 원본 복구 사본도 새 사본으로 덮어씁니다. 먼저 파일을 내보낼 수 있습니다.'
                  : ''
              }`
            : ''
        }
        confirmLabel="복원"
        tone="danger"
        busy={busy}
        confirmDisabled={
          pendingRestore !== null &&
          (pendingRestore.hasSafetySnapshot || !pendingRestore.currentValidation.ok) &&
          !restoreRiskConfirmed
        }
        onConfirm={() => void handleRestore()}
        onCancel={() => {
          setPendingRestore(null);
          setRestoreRiskConfirmed(false);
        }}
      >
        {pendingRestore &&
        (pendingRestore.hasSafetySnapshot || !pendingRestore.currentValidation.ok) ? (
          <div className="mt-3 space-y-2">
            {!pendingRestore.currentValidation.ok ? (
              <p role="alert" className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                현재 데이터 검증 실패: {pendingRestore.currentValidation.errors.slice(0, 3).join(' ')}
              </p>
            ) : null}
            {pendingRestore.hasSafetySnapshot && pendingRestore.currentValidation.ok ? (
              <p className="hint">
                기존 안전 사본은 이 브라우저 저장소에 남아 있습니다. 브라우저 데이터를 삭제하면 함께 소실될 수
                있으므로 필요하면 취소 후 먼저 파일로 내보내 주세요.
              </p>
            ) : null}
            {!pendingRestore.currentValidation.ok && pendingRestore.hasRecoverySnapshot ? (
              <p className="hint">
                기존 원본 복구 사본도 이 브라우저 저장소에 남아 있습니다. 필요하면 취소 후 먼저 파일로 내보내
                주세요. 브라우저 데이터를 삭제하면 함께 소실될 수 있습니다.
              </p>
            ) : null}
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={restoreRiskConfirmed}
                onChange={(event) => setRestoreRiskConfirmed(event.target.checked)}
                className="h-5 w-5 shrink-0 accent-rose-600"
              />
              위 위험을 확인했습니다
            </label>
          </div>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmUndoRestore}
        title="복원 직전 상태로 되돌릴까요?"
        description="가장 최근 정상 복원 직전의 전체 데이터로 현재 데이터를 교체합니다. 손상 데이터 원본 복구 사본으로는 되돌릴 수 없습니다. 되돌린 뒤에는 안전 사본이 삭제됩니다."
        confirmLabel="되돌리기"
        tone="danger"
        busy={busy}
        onConfirm={() => void handleUndoRestore()}
        onCancel={() => setConfirmUndoRestore(false)}
      />
    </div>
  );
}
