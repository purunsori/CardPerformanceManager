import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMonths, seoulMonthKey } from '../domain/month';
import type { BackupFile } from '../domain/types';
import {
  backupFileName,
  createBackup,
  restoreBackup,
  serializeBackup,
  validateBackup,
} from './backup';
import { createCard } from './cardsRepo';
import { AppDatabase } from './db';
import { addEntry } from './entriesRepo';
import { readActiveMonth, writeActiveMonth } from './metaRepo';
import { ensureMonth, listMonthlyCards } from './monthsRepo';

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

describe('백업 생성/직렬화', () => {
  it('모든 데이터를 백업 파일 형식으로 만든다', async () => {
    await seed(sourceDb);
    const backup = await createBackup(sourceDb, now);

    expect(backup.app).toBe('CardPerformanceManager');
    expect(backup.version).toBe(1);
    expect(backup.exportedAt).toBe(nowIso);
    expect(backup.data.cards).toHaveLength(2);
    expect(backup.data.months.map((month) => month.month)).toEqual([previous, current]);
    // 두 월 모두 활성 카드 2개의 스냅샷을 가진다.
    expect(backup.data.monthlyCards).toHaveLength(4);
    expect(backup.data.entries).toHaveLength(3);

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
    expect(validateBackup({ ...backup, version: 2 }).ok).toBe(false);
    expect(validateBackup({ ...backup, version: '1' }).ok).toBe(false);
  });

  it('필수 목록이 없으면 거부한다', async () => {
    const backup = await validBackup();
    expect(validateBackup({ ...backup, data: { ...backup.data, cards: undefined } }).ok).toBe(false);
    expect(validateBackup({ ...backup, data: { ...backup.data, months: 'x' } }).ok).toBe(false);
    expect(validateBackup({ ...backup, data: null }).ok).toBe(false);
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
