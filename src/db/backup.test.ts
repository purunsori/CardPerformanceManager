import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMonths, seoulMonthKey } from '../domain/month';
import { DEFAULT_DINNER_SETTINGS } from '../domain/dinnerCalculator';
import type { BackupFile } from '../domain/types';
import {
  backupFileName,
  countBackupRecords,
  createBackup,
  fingerprintRestoreCopy,
  getCurrentBackupValidation,
  getCurrentRecordCounts,
  getRestoreRecoverySnapshot,
  getRestoreSafetySnapshot,
  hasRestoreRecoverySnapshot,
  hasRestoreSafetySnapshot,
  MAX_BACKUP_BYTES,
  restoreBackup,
  serializeRestoreRecoverySnapshot,
  serializeBackup,
  undoLastRestore,
  validateBackup,
} from './backup';
import { createCard, updateCard } from './cardsRepo';
import { AppDatabase } from './db';
import { readDinnerSettings, saveDinnerChanges } from './dinnerRepo';
import { addEntry } from './entriesRepo';
import { readActiveMonth, readLastBackupAt, writeActiveMonth, writeLastBackupAt } from './metaRepo';
import { ensureMonth, getMonthlyCard, listMonthlyCards } from './monthsRepo';
import {
  completeRecurringItem,
  createRecurringItem,
  listMonthCompletions,
  listRecurringItems,
} from './recurringRepo';

const current = seoulMonthKey();
const previous = addMonths(current, -1);
const now = new Date('2026-12-15T03:00:00.000Z');
const nowIso = now.toISOString();

let sourceDb: AppDatabase;
let targetDb: AppDatabase;

function sortBy<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => key(a).localeCompare(key(b)));
}

async function normalize(database: AppDatabase) {
  const backup = await createBackup(database, now);
  return {
    cards: sortBy(backup.data.cards, (card) => card.id),
    months: sortBy(backup.data.months, (month) => month.month),
    monthlyCards: sortBy(backup.data.monthlyCards, (item) => `${item.month}/${item.cardId}`),
    entries: sortBy(backup.data.entries, (entry) => entry.id),
    recurringItems: sortBy(backup.data.recurringItems, (item) => item.id),
    recurringCompletions: sortBy(
      backup.data.recurringCompletions,
      (item) => `${item.month}/${item.itemId}`,
    ),
    dinnerCalculator: backup.data.dinnerCalculator,
  };
}

async function seed(database: AppDatabase): Promise<{ cardAId: string; cardBId: string }> {
  await writeActiveMonth(previous, database);
  const cardA = await createCard(
    { name: '필수 카드', rate: 10, target: 100_000, category: 'required' },
    { now },
    database,
  );
  const cardB = await createCard(
    { name: '선택 카드', rate: 20, target: 50_000, category: 'optional' },
    { now },
    database,
  );
  await ensureMonth(previous, { source: 'manual', now }, database);
  await database.entries.add({
    id: 'previous-entry',
    month: previous,
    cardId: cardA.id,
    amount: 70_000,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  await writeActiveMonth(current, database);
  await ensureMonth(current, { now }, database);
  await addEntry({ month: current, cardId: cardA.id, amount: 30_000 }, { now }, database);
  await addEntry({ month: current, cardId: cardB.id, amount: 60_000 }, { now }, database);
  return { cardAId: cardA.id, cardBId: cardB.id };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

beforeEach(() => {
  sourceDb = new AppDatabase(`test-backup-src-${Math.random().toString(36).slice(2)}`);
  targetDb = new AppDatabase(`test-backup-dst-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  sourceDb.close();
  targetDb.close();
  await sourceDb.delete();
  await targetDb.delete();
});

it.each([1, 2])('IndexedDB v%i를 v3으로 올려도 기존 데이터가 보존된다', async (version) => {
  const { cardAId } = await seed(sourceDb);
  if (version === 2) {
    const item = await createRecurringItem(
      { cardId: cardAId, name: '테스트 정기 결제', amount: 5_000 }, { now }, sourceDb,
    );
    await completeRecurringItem({ month: current, itemId: item.id, amount: 5_000 }, { now }, sourceDb);
  }
  const { data } = await createBackup(sourceDb, now);
  const legacy = new Dexie(targetDb.name);
  legacy.version(1).stores({
    cards: 'id, sortOrder, archivedAt',
    months: 'month, createdAt',
    monthlyCards: '[month+cardId], month, cardId, sortOrder',
    entries: 'id, month, [month+cardId], cardId, createdAt',
    meta: 'key',
  });
  if (version === 2) {
    legacy.version(2).stores({
      entries: 'id, month, [month+cardId], cardId, createdAt, recurringItemId',
      recurringItems: 'id, cardId, sortOrder, createdAt',
      recurringCompletions: '[month+itemId], month, itemId, entryId, cardId',
    });
  }
  try {
    await legacy.open();
    await legacy.table('cards').bulkAdd(data.cards);
    await legacy.table('months').bulkAdd(data.months);
    await legacy.table('monthlyCards').bulkAdd(data.monthlyCards);
    await legacy.table('entries').bulkAdd(data.entries);
    await legacy.table('meta').bulkAdd(data.meta);
    if (version === 2) {
      await legacy.table('recurringItems').bulkAdd(data.recurringItems);
      await legacy.table('recurringCompletions').bulkAdd(data.recurringCompletions);
    }
  } finally {
    legacy.close();
  }

  expect((await createBackup(targetDb, now)).data).toEqual(data);
});

describe('백업 생성/직렬화', () => {
  it('모든 데이터를 백업 파일 형식으로 만든다', async () => {
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);

    expect(backup.app).toBe('CardPerformanceManager');
    expect(backup.version).toBe(3);
    expect(backup.exportedAt).toBe(nowIso);
    expect(backup.data.cards).toHaveLength(2);
    expect(backup.data.months.map((month) => month.month)).toEqual([previous, current]);
    // 두 월 모두 활성 카드 2개의 스냅샷을 가진다.
    expect(backup.data.monthlyCards).toHaveLength(4);
    expect(backup.data.entries).toHaveLength(3);
    expect(backup.data.recurringItems).toEqual([]);
    expect(backup.data.recurringCompletions).toEqual([]);
    expect(backup.data.dinnerCalculator).toEqual(DEFAULT_DINNER_SETTINGS);

    const parsed = JSON.parse(serializeBackup(backup)) as BackupFile;
    expect(parsed).toEqual(backup);
    expect(validateBackup(parsed)).toMatchObject({ ok: true });
  });

  it('한국 시간 기준 백업 파일명을 만든다', () => {
    expect(backupFileName(new Date('2026-12-15T03:00:00Z'))).toBe(
      'card-performance-backup-2026-12-15-1200.json',
    );
    expect(backupFileName(new Date('2026-12-31T15:05:00Z'))).toBe(
      'card-performance-backup-2027-01-01-0005.json',
    );
  });
});

describe('백업 왕복 복원', () => {
  it('백업 후 빈 저장소에 복원하면 데이터가 동일하다', async () => {
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);

    const summary = await restoreBackup(JSON.parse(serializeBackup(backup)), targetDb, now);
    expect(summary).toMatchObject({ cards: 2, months: 2, monthlyCards: 4, entries: 3 });

    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
    expect(await readActiveMonth(targetDb)).toBe(current);
  });

  it('복원은 기존 데이터를 백업 내용으로 교체한다', async () => {
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);

    await writeActiveMonth(current, targetDb);
    await ensureMonth(current, { source: 'manual', now }, targetDb);
    const extra = await createCard(
      { name: '기존 카드', rate: 1, target: 1_000, category: 'optional' },
      { now },
      targetDb,
    );
    await addEntry({ month: current, cardId: extra.id, amount: 500 }, { now }, targetDb);

    await restoreBackup(backup, targetDb, now);

    expect((await targetDb.cards.toArray()).map((card) => card.name).sort()).toEqual([
      '선택 카드',
      '필수 카드',
    ]);
    expect(await targetDb.cards.get(extra.id)).toBeUndefined();
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
  });

  it('정기 결제 항목과 월별 완료 이력을 백업하고 복원한다', async () => {
    const { cardAId } = await seed(sourceDb);
    const item = await createRecurringItem(
      { cardId: cardAId, name: '택시비', amount: 80_000 },
      { now },
      sourceDb,
    );
    await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      sourceDb,
    );

    const backup = await createBackup(sourceDb, now);
    expect(backup.version).toBe(3);
    expect(backup.data.recurringItems).toHaveLength(1);
    expect(backup.data.recurringCompletions).toHaveLength(1);
    expect(validateBackup(clone(backup)).ok).toBe(true);

    const summary = await restoreBackup(clone(backup), targetDb, now);
    expect(summary).toMatchObject({ recurringItems: 1, recurringCompletions: 1 });
    expect(await listRecurringItems(targetDb)).toEqual(await listRecurringItems(sourceDb));
    expect(await listMonthCompletions(current, targetDb)).toEqual(
      await listMonthCompletions(current, sourceDb),
    );
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
  });

  it('카드와 월별 스냅샷의 할인율을 JSON 백업과 복원에서 보존한다', async () => {
    await seed(sourceDb);
    const card = await createCard(
      { name: '소수 할인율 카드', rate: 1.5, target: 100_000, category: 'required' }, { now }, sourceDb,
    );
    const next = addMonths(current, 1);
    await writeActiveMonth(next, sourceDb);
    await ensureMonth(next, { source: 'manual', now }, sourceDb);
    await updateCard(card.id, { ...card, rate: 3.7 }, { now }, sourceDb);
    const raw: unknown = JSON.parse(serializeBackup(await createBackup(sourceDb, now)));

    await restoreBackup(raw, targetDb, now);
    expect(await targetDb.cards.get(card.id)).toMatchObject({ rate: 3.7 });
    expect(await getMonthlyCard(current, card.id, targetDb)).toMatchObject({ rate: 1.5 });
    expect(await getMonthlyCard(next, card.id, targetDb)).toMatchObject({ rate: 3.7 });
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
  });

  it('구버전(v1) 백업은 정기 결제 데이터가 없는 백업으로 복원한다', async () => {
    await seed(sourceDb);
    const legacy = clone(await createBackup(sourceDb, now));
    const legacyData = legacy.data as Partial<BackupFile['data']>;
    delete legacyData.recurringItems;
    delete legacyData.recurringCompletions;
    delete legacyData.dinnerCalculator;
    legacy.version = 1;

    const validated = validateBackup(legacy);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.value.version).toBe(3);
      expect(validated.value.data.recurringItems).toEqual([]);
      expect(validated.value.data.recurringCompletions).toEqual([]);
    }

    const summary = await restoreBackup(legacy, targetDb, now);
    expect(summary).toMatchObject({ entries: 3, recurringItems: 0, recurringCompletions: 0 });
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
    expect(await listRecurringItems(targetDb)).toEqual([]);
  });

  it('복원 전 안전 사본을 만들고 복원 직전 상태로 되돌린다', async () => {
    await seed(targetDb);
    await saveDinnerChanges({ mealPrice: 12_000, teamMembers: 2 }, targetDb);
    const before = await normalize(targetDb);
    const beforeDinner = await readDinnerSettings(targetDb);

    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await restoreBackup(backup, targetDb, now);
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(true);
    const safety = await getRestoreSafetySnapshot(targetDb);
    expect(safety).not.toBeNull();
    expect(countBackupRecords(safety!.data)).toEqual(await getCurrentRecordCounts(sourceDb));

    const summary = await undoLastRestore(targetDb, now);
    expect(summary).toMatchObject({ cards: 2, entries: 3 });
    expect(await normalize(targetDb)).toEqual(before);
    expect(await readDinnerSettings(targetDb)).toEqual(beforeDinner);
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(false);
    await expect(undoLastRestore(targetDb, now)).rejects.toMatchObject({
      code: 'NO_RESTORE_SAFETY_SNAPSHOT',
    });
  });

  it('안전 사본 저장에 실패하면 복원을 중단하고 기존 데이터를 보존한다', async () => {
    await seed(targetDb);
    const before = await normalize(targetDb);
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    vi.spyOn(targetDb.restoreSafety, 'put').mockRejectedValueOnce(new Error('안전 사본 저장 실패'));

    await expect(restoreBackup(backup, targetDb, now)).rejects.toThrow('안전 사본 저장 실패');
    expect(await normalize(targetDb)).toEqual(before);
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(false);
  });

  it('기존 안전 사본이 있으면 확인 없이 덮어쓰지 않고 취소 시 모두 유지한다', async () => {
    await seed(targetDb);
    const before = await normalize(targetDb);
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await restoreBackup(backup, targetDb, now);
    const firstSafety = await getRestoreSafetySnapshot(targetDb);
    const afterFirst = await normalize(targetDb);

    await expect(restoreBackup(backup, targetDb, now)).rejects.toMatchObject({
      code: 'RESTORE_SAFETY_OVERWRITE_CONFIRMATION_REQUIRED',
    });
    expect(await normalize(targetDb)).toEqual(afterFirst);
    expect(await getRestoreSafetySnapshot(targetDb)).toEqual(firstSafety);

    await restoreBackup(backup, targetDb, now, { overwriteSafetyConfirmed: true });
    expect(await normalize(targetDb)).toEqual(afterFirst);
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(true);
    expect(before).not.toEqual(afterFirst);
  });

  it('손상된 현재 데이터는 명시 확인 후 원본 사본을 남기고 정상 백업으로 복구한다', async () => {
    await seed(targetDb);
    const cards = await targetDb.cards.toArray();
    const corruptedCard = cards[0]!;
    await targetDb.cards.put({ ...corruptedCard, target: 1_000_000_000 });
    const before = await normalize(targetDb);
    expect((await getCurrentBackupValidation(targetDb)).ok).toBe(false);

    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await expect(restoreBackup(backup, targetDb, now)).rejects.toMatchObject({
      code: 'CURRENT_DATA_CORRUPTED',
    });
    expect(await normalize(targetDb)).toEqual(before);
    expect(await hasRestoreRecoverySnapshot(targetDb)).toBe(false);

    await restoreBackup(backup, targetDb, now, { allowCorruptedCurrentRecovery: true });
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(false);
    const recovery = await getRestoreRecoverySnapshot(targetDb);
    expect(recovery?.validationErrors.join(' ')).toContain('목표 실적');
    expect(serializeRestoreRecoverySnapshot(recovery!)).toContain('1000000000');
    expect((await getCurrentBackupValidation(targetDb)).ok).toBe(true);
  });

  it('손상 데이터 원본 사본 저장에 실패하면 복구를 중단한다', async () => {
    await seed(targetDb);
    const card = (await targetDb.cards.toArray())[0]!;
    await targetDb.cards.put({ ...card, target: 0 });
    const before = await normalize(targetDb);
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    vi.spyOn(targetDb.restoreRecovery, 'put').mockRejectedValueOnce(new Error('원본 사본 저장 실패'));

    await expect(
      restoreBackup(backup, targetDb, now, { allowCorruptedCurrentRecovery: true }),
    ).rejects.toThrow('원본 사본 저장 실패');
    expect(await normalize(targetDb)).toEqual(before);
  });

  it('복원과 되돌리기는 현재 기기의 마지막 백업 이력을 덮어쓰지 않는다', async () => {
    await seed(targetDb);
    const deviceBackupAt = new Date('2026-12-14T03:00:00.000Z');
    await writeLastBackupAt(deviceBackupAt, targetDb);

    await seed(sourceDb);
    const backup = clone(await createBackup(sourceDb, now));
    backup.data.meta.push({ key: 'lastBackupAt', value: '2020-01-01T00:00:00.000Z' });
    await restoreBackup(backup, targetDb, now);
    expect(await readLastBackupAt(targetDb)).toBe(deviceBackupAt.toISOString());

    const newer = new Date('2026-12-15T04:00:00.000Z');
    await writeLastBackupAt(newer, targetDb);
    await undoLastRestore(targetDb, now);
    expect(await readLastBackupAt(targetDb)).toBe(newer.toISOString());
  });

  it('손상 복구 후에도 기존 정상 안전 사본을 보존하고 되돌릴 수 있다', async () => {
    await seed(targetDb);
    const beforeFirst = await normalize(targetDb);
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await restoreBackup(backup, targetDb, now);
    const safetyBefore = await getRestoreSafetySnapshot(targetDb);
    expect(safetyBefore).not.toBeNull();

    const card = (await targetDb.cards.toArray())[0]!;
    await targetDb.cards.put({ ...card, target: 0 });
    await restoreBackup(backup, targetDb, now, {
      allowCorruptedCurrentRecovery: true,
      overwriteSafetyConfirmed: true,
    });
    expect(await getRestoreSafetySnapshot(targetDb)).toEqual(safetyBefore);
    expect(await hasRestoreRecoverySnapshot(targetDb)).toBe(true);

    await undoLastRestore(targetDb, now);
    expect(await normalize(targetDb)).toEqual(beforeFirst);
  });

  it('연속 손상 복구는 확인 없이는 원본 복구 사본을 덮어쓰지 않는다', async () => {
    await seed(targetDb);
    const card = (await targetDb.cards.toArray())[0]!;
    await targetDb.cards.put({ ...card, target: 0 });
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await restoreBackup(backup, targetDb, now, { allowCorruptedCurrentRecovery: true });
    const firstRecovery = await getRestoreRecoverySnapshot(targetDb);
    const firstFingerprint = fingerprintRestoreCopy(firstRecovery!.backup);

    const restoredCard = (await targetDb.cards.toArray())[0]!;
    await targetDb.cards.put({ ...restoredCard, target: 2_000_000_000 });
    const beforeSecond = await normalize(targetDb);

    await expect(
      restoreBackup(backup, targetDb, now, { allowCorruptedCurrentRecovery: true }),
    ).rejects.toMatchObject({ code: 'RESTORE_RECOVERY_OVERWRITE_CONFIRMATION_REQUIRED' });
    expect(await normalize(targetDb)).toEqual(beforeSecond);
    expect(fingerprintRestoreCopy((await getRestoreRecoverySnapshot(targetDb))!.backup))
      .toBe(firstFingerprint);

    await expect(
      restoreBackup(backup, targetDb, now, {
        allowCorruptedCurrentRecovery: true,
        overwriteRecoveryConfirmed: true,
        expectedRecoveryFingerprint: 'stale-fingerprint',
      }),
    ).rejects.toMatchObject({ code: 'STALE_RESTORE_CONFIRMATION' });
    expect(await normalize(targetDb)).toEqual(beforeSecond);

    await restoreBackup(backup, targetDb, now, {
      allowCorruptedCurrentRecovery: true,
      overwriteRecoveryConfirmed: true,
      expectedRecoveryFingerprint: firstFingerprint,
    });
    expect(await normalize(targetDb)).toEqual(await normalize(sourceDb));
    expect(fingerprintRestoreCopy((await getRestoreRecoverySnapshot(targetDb))!.backup))
      .not.toBe(firstFingerprint);
  });

  it('오래된 안전 사본 확인은 다른 탭의 변경 후 재사용하지 않는다', async () => {
    await seed(targetDb);
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);
    await restoreBackup(backup, targetDb, now);
    const before = await normalize(targetDb);
    const safetyBefore = await getRestoreSafetySnapshot(targetDb);

    await expect(
      restoreBackup(backup, targetDb, now, {
        overwriteSafetyConfirmed: true,
        expectedSafetyFingerprint: 'stale-fingerprint',
      }),
    ).rejects.toMatchObject({ code: 'STALE_RESTORE_CONFIRMATION' });
    expect(await normalize(targetDb)).toEqual(before);
    expect(await getRestoreSafetySnapshot(targetDb)).toEqual(safetyBefore);
  });

  it('내부 현재 데이터 검증은 파일 크기 상한과 구분한다', async () => {
    const backup = clone(await createBackup(sourceDb, now));
    const oversized = {
      ...backup,
      data: { ...backup.data, padding: 'x'.repeat(MAX_BACKUP_BYTES) },
    };
    expect(validateBackup(oversized).ok).toBe(false);
    expect(validateBackup(oversized, { skipSizeLimit: true }).ok).toBe(true);
  });

  it('v3 백업은 계산기 입력값을 복원하고 v1·v2 백업은 기존 입력값을 보존한다', async () => {
    await seed(sourceDb);
    const saved = {
      mealPrice: 12_000, teamFund: 100_000, teamMembers: 14, groupLeaders: 1, contractors: 3,
    };
    await saveDinnerChanges(saved, sourceDb);
    await saveDinnerChanges({ mealPrice: 500 }, targetDb);
    const backup = await createBackup(sourceDb, now);
    expect(backup.data.dinnerCalculator).toEqual(saved);
    await restoreBackup(backup, targetDb, now);
    expect(await readDinnerSettings(targetDb)).toEqual(saved);

    for (const version of [1, 2]) {
      const legacy = clone(backup);
      delete (legacy.data as Partial<BackupFile['data']>).dinnerCalculator;
      legacy.version = version;
      await restoreBackup(legacy, targetDb, now, { overwriteSafetyConfirmed: true });
      expect(await readDinnerSettings(targetDb)).toEqual(saved);
    }

    const resetBackup = { ...backup, data: { ...backup.data, dinnerCalculator: DEFAULT_DINNER_SETTINGS } };
    await restoreBackup(resetBackup, targetDb, now, { overwriteSafetyConfirmed: true });
    expect(await readDinnerSettings(targetDb)).toEqual(DEFAULT_DINNER_SETTINGS);
  });

  it('계산기 값이 잘못된 v3 백업은 기존 데이터 전체를 보존한다', async () => {
    await seed(targetDb);
    await saveDinnerChanges({ mealPrice: 12_000, teamMembers: 3 }, targetDb);
    const before = await normalize(targetDb);
    const backup = await createBackup(sourceDb, now);

    for (const dinnerCalculator of [undefined, { mealPrice: 0 }, {
      ...DEFAULT_DINNER_SETTINGS, contractors: -1,
    }, { ...DEFAULT_DINNER_SETTINGS, teamFund: 0.5 }]) {
      await expect(
        restoreBackup({ ...backup, data: { ...backup.data, dinnerCalculator } }, targetDb, now),
      ).rejects.toMatchObject({ code: 'INVALID_BACKUP' });
    }
    expect(await normalize(targetDb)).toEqual(before);
  });

  it('백업에 활성 월 정보가 없으면 가장 최근 월을 활성 월로 정한다', async () => {
    await seed(sourceDb);
    const backup = clone(await createBackup(sourceDb, now));
    backup.data.meta = backup.data.meta.filter((item) => item.key !== 'activeMonth');

    const summary = await restoreBackup(backup, targetDb, now);
    expect(summary.activeMonth).toBe(current);
    expect(await readActiveMonth(targetDb)).toBe(current);
  });

  it('기존 데이터가 있는 상태에서 잘못된 백업을 복원하면 원본이 보존된다', async () => {
    await writeActiveMonth(current, targetDb);
    await ensureMonth(current, { source: 'manual', now }, targetDb);
    const original = await createCard(
      { name: '원본 카드', rate: 5, target: 100_000, category: 'required' },
      { now },
      targetDb,
    );
    const before = await normalize(targetDb);

    const broken = clone(await createBackup(sourceDb, now));
    broken.data.entries.push({
      id: 'bad-entry',
      month: current,
      cardId: original.id,
      amount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await expect(restoreBackup(broken, targetDb, now)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });
    expect(await normalize(targetDb)).toEqual(before);
  });

  it('저장 중 오류가 발생하면 트랜잭션이 롤백되어 원본이 보존된다', async () => {
    await writeActiveMonth(current, targetDb);
    await ensureMonth(current, { source: 'manual', now }, targetDb);
    const original = await createCard(
      { name: '원본 카드', rate: 5, target: 100_000, category: 'required' },
      { now },
      targetDb,
    );
    const before = await normalize(targetDb);

    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);

    vi.spyOn(targetDb.entries, 'bulkAdd').mockRejectedValueOnce(new Error('저장소 오류'));

    await expect(restoreBackup(backup, targetDb, now)).rejects.toThrow();
    expect(await targetDb.cards.get(original.id)).toBeDefined();
    expect(await normalize(targetDb)).toEqual(before);
    expect(await listMonthlyCards(current, targetDb)).toHaveLength(1);
    expect(await hasRestoreSafetySnapshot(targetDb)).toBe(false);
  });

  it('백업은 단일 읽기 트랜잭션으로 조회한다', async () => {
    await seed(sourceDb);
    const modes: string[] = [];
    const original = sourceDb.transaction.bind(sourceDb);
    vi.spyOn(sourceDb, 'transaction').mockImplementation(((mode: string, ...rest: unknown[]) => {
      modes.push(mode);
      return (original as (...args: unknown[]) => unknown)(mode, ...rest);
    }) as never);
    const backup = await createBackup(sourceDb, now);
    expect(backup.data.cards).toHaveLength(2);
    expect(modes).toEqual(['r']);
  });
});

describe('백업 검증', () => {
  async function validBackup(): Promise<BackupFile> {
    await seed(sourceDb);
    return clone(await createBackup(sourceDb, now));
  }

  it('객체가 아니면 거부한다', () => {
    for (const value of [null, 'text', 123, []]) {
      expect(validateBackup(value).ok).toBe(false);
    }
  });

  it('앱 이름과 버전을 검사한다', async () => {
    const backup = await validBackup();
    expect(validateBackup({ ...backup, app: 'OtherApp' }).ok).toBe(false);
    expect(validateBackup({ ...backup, version: 99 }).ok).toBe(false);
    expect(validateBackup({ ...backup, version: '1' }).ok).toBe(false);
  });

  it('허용되지 않은 필드는 정규화 과정에서 제거한다', async () => {
    const backup = await validBackup();
    const polluted = clone(backup) as unknown as Record<string, unknown>;
    polluted.secret = '제거되어야 함';
    const data = polluted.data as Record<string, unknown>;
    data.unknownData = true;
    (data.cards as Record<string, unknown>[])[0]!.secret = '제거되어야 함';
    (data.entries as Record<string, unknown>[])[0]!.tracking = '제거되어야 함';
    (data.dinnerCalculator as Record<string, unknown>).secret = '제거되어야 함';

    const validated = validateBackup(polluted);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.value).not.toHaveProperty('secret');
      expect(validated.value.data).not.toHaveProperty('unknownData');
      expect(validated.value.data.cards[0]).not.toHaveProperty('secret');
      expect(validated.value.data.entries[0]).not.toHaveProperty('tracking');
      expect(validated.value.data.dinnerCalculator).not.toHaveProperty('secret');
      expect(validated.warnings.join(' ')).toContain('알 수 없는 필드');
    }
  });

  it('크기 상한을 초과하는 백업은 거부한다', async () => {
    const backup = await validBackup();
    const oversized = {
      ...backup,
      data: { ...backup.data, padding: 'x'.repeat(MAX_BACKUP_BYTES) },
    };
    const result = validateBackup(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join('\n')).toContain('너무 큽니다');
  });

  it('필수 목록이 없으면 거부한다', async () => {
    const backup = await validBackup();
    expect(validateBackup({ ...backup, data: { ...backup.data, cards: undefined } }).ok).toBe(false);
    expect(validateBackup({ ...backup, data: { ...backup.data, months: 'x' } }).ok).toBe(false);
    expect(
      validateBackup({ ...backup, data: { ...backup.data, recurringItems: undefined } }).ok,
    ).toBe(false);
    expect(
      validateBackup({ ...backup, data: { ...backup.data, recurringCompletions: 'x' } }).ok,
    ).toBe(false);
    expect(validateBackup({ ...backup, data: null }).ok).toBe(false);
  });

  it('정기 결제 항목/완료 이력의 참조와 연결이 잘못되면 거부한다', async () => {
    await seed(sourceDb);
    const cardA = (await sourceDb.cards.toArray()).find((card) => card.name === '필수 카드');
    if (!cardA) throw new Error('카드 시드 실패');
    const item = await createRecurringItem(
      { cardId: cardA.id, name: '택시비', amount: 80_000 },
      { now },
      sourceDb,
    );
    await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      sourceDb,
    );
    const backup = clone(await createBackup(sourceDb, now));
    expect(validateBackup(backup).ok).toBe(true);

    const badItemCard = clone(backup);
    badItemCard.data.recurringItems[0]!.cardId = 'missing-card';
    expect(validateBackup(badItemCard).ok).toBe(false);

    const badItemAmount = clone(backup);
    (badItemAmount.data.recurringItems[0] as { amount: unknown }).amount = 0;
    expect(validateBackup(badItemAmount).ok).toBe(false);

    const dupItem = clone(backup);
    dupItem.data.recurringItems.push({ ...dupItem.data.recurringItems[0]! });
    expect(validateBackup(dupItem).ok).toBe(false);

    const missingEntry = clone(backup);
    missingEntry.data.entries = missingEntry.data.entries.filter(
      (entry) => entry.id !== missingEntry.data.recurringCompletions[0]!.entryId,
    );
    expect(validateBackup(missingEntry).ok).toBe(false);

    const missingCompletion = clone(backup);
    missingCompletion.data.recurringCompletions = [];
    expect(validateBackup(missingCompletion).ok).toBe(false);

    const amountMismatch = clone(backup);
    amountMismatch.data.recurringCompletions[0]!.amount = 70_000;
    expect(validateBackup(amountMismatch).ok).toBe(false);

    const monthMismatch = clone(backup);
    monthMismatch.data.recurringCompletions[0]!.month = previous;
    expect(validateBackup(monthMismatch).ok).toBe(false);

    const nameMismatch = clone(backup);
    nameMismatch.data.recurringCompletions[0]!.itemName = '다른 항목명';
    expect(validateBackup(nameMismatch).ok).toBe(false);

    const badEntrySource = clone(backup);
    badEntrySource.data.entries[0]!.source = 'other' as 'manual';
    expect(validateBackup(badEntrySource).ok).toBe(false);

    // 항목이 삭제된 뒤에도 완료 이력과 사용 내역은 보존되므로 itemId 불일치는 허용하지 않지만
    // 항목 목록에 없는 itemId 자체는 유효한 백업이다.
    const deletedItemHistory = clone(backup);
    deletedItemHistory.data.recurringItems = [];
    expect(validateBackup(deletedItemHistory).ok).toBe(true);
  });

  it('잘못된 금액(0, 음수, 소수, 상한 초과, 문자열)을 거부한다', async () => {
    const backup = await validBackup();
    for (const amount of [0, -1000, 1.5, 1_000_000_000, '1000', null]) {
      const broken = clone(backup);
      const target = broken.data.entries[0];
      if (target) (target as { amount: unknown }).amount = amount;
      const result = validateBackup(broken);
      expect(result.ok).toBe(false);
    }
  });

  it('잘못된 할인율/목표/분류를 거부한다', async () => {
    const backup = await validBackup();
    const badRate = clone(backup);
    badRate.data.cards[0]!.rate = 101;
    expect(validateBackup(badRate).ok).toBe(false);

    const tooPreciseCard = clone(backup);
    tooPreciseCard.data.cards[0]!.rate = 1.55;
    expect(validateBackup(tooPreciseCard).ok).toBe(false);

    const tooPreciseSnapshot = clone(backup);
    tooPreciseSnapshot.data.monthlyCards[0]!.rate = 1.55;
    expect(validateBackup(tooPreciseSnapshot).ok).toBe(false);

    const badTarget = clone(backup);
    badTarget.data.cards[0]!.target = 0;
    expect(validateBackup(badTarget).ok).toBe(false);

    const badCategory = clone(backup);
    (badCategory.data.cards[0] as { category: unknown }).category = 'other';
    expect(validateBackup(badCategory).ok).toBe(false);

    const badName = clone(backup);
    badName.data.cards[0]!.name = ' ';
    expect(validateBackup(badName).ok).toBe(false);
  });

  it('월별 카드 archivedAt는 ISO 문자열과 null만 허용한다', async () => {
    const backup = await validBackup();
    for (const archivedAt of [123, {}, [], '2026-13-40', 'not-a-date', '']) {
      const broken = clone(backup);
      (broken.data.monthlyCards[0] as { archivedAt: unknown }).archivedAt = archivedAt;
      expect(validateBackup(broken).ok).toBe(false);
    }
    for (const archivedAt of [null, undefined, '2026-12-15T03:00:00.000Z']) {
      const valid = clone(backup);
      (valid.data.monthlyCards[0] as { archivedAt: unknown }).archivedAt = archivedAt;
      expect(validateBackup(valid).ok).toBe(true);
    }
  });

  it('중복 id/월/내역을 거부한다', async () => {
    const backup = await validBackup();

    const dupCard = clone(backup);
    dupCard.data.cards.push({ ...dupCard.data.cards[0]! });
    expect(validateBackup(dupCard).ok).toBe(false);

    const dupMonth = clone(backup);
    dupMonth.data.months.push({ ...dupMonth.data.months[0]! });
    expect(validateBackup(dupMonth).ok).toBe(false);

    const dupSnapshot = clone(backup);
    dupSnapshot.data.monthlyCards.push({ ...dupSnapshot.data.monthlyCards[0]! });
    expect(validateBackup(dupSnapshot).ok).toBe(false);

    const dupEntry = clone(backup);
    dupEntry.data.entries.push({ ...dupEntry.data.entries[0]!, id: dupEntry.data.entries[0]!.id });
    // 같은 id 중복 + 합계는 안전 범위
    expect(validateBackup(dupEntry).ok).toBe(false);

    const dupMeta = clone(backup);
    dupMeta.data.meta.push({ ...dupMeta.data.meta[0]! });
    expect(validateBackup(dupMeta).ok).toBe(false);
  });

  it('존재하지 않는 월/카드를 참조하는 데이터를 거부한다', async () => {
    const backup = await validBackup();

    const badEntryMonth = clone(backup);
    badEntryMonth.data.entries[0]!.month = '2030-01';
    expect(validateBackup(badEntryMonth).ok).toBe(false);

    const badEntryCard = clone(backup);
    badEntryCard.data.entries[0]!.cardId = 'missing-card';
    expect(validateBackup(badEntryCard).ok).toBe(false);

    const badSnapshotMonth = clone(backup);
    badSnapshotMonth.data.monthlyCards[0]!.month = '2030-01';
    expect(validateBackup(badSnapshotMonth).ok).toBe(false);

    const badSnapshotCard = clone(backup);
    badSnapshotCard.data.monthlyCards[0]!.cardId = 'missing-card';
    expect(validateBackup(badSnapshotCard).ok).toBe(false);
  });

  it('합계가 안전 정수 범위를 넘는 내역을 거부한다', async () => {
    const backup = await validBackup();
    const broken = clone(backup);
    const entry = broken.data.entries[0]!;
    broken.data.entries.push({ ...entry, id: 'another-1', amount: Number.MAX_SAFE_INTEGER });
    expect(validateBackup(broken).ok).toBe(false);
  });

  it('메타 정보가 손상되면 거부한다', async () => {
    const backup = await validBackup();
    const badMeta = clone(backup);
    (badMeta.data as { meta: unknown }).meta = 'nope';
    expect(validateBackup(badMeta).ok).toBe(false);

    const badActiveMonth = clone(backup);
    badActiveMonth.data.meta = [{ key: 'activeMonth', value: '2026-99' }];
    expect(validateBackup(badActiveMonth).ok).toBe(false);
  });

  it('유효한 백업은 오류 없이 통과한다', async () => {
    const backup = await validBackup();
    const result = validateBackup(backup);
    expect(result.ok).toBe(true);
  });
});
