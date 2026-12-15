import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMonths, seoulMonthKey } from '../domain/month';
import { AppDatabase } from './db';
import {
  archiveCard,
  createCard,
  getCard,
  listActiveCards,
  moveCard,
  updateCard,
} from './cardsRepo';
import { addEntry, deleteEntry, listCardEntries, listMonthEntries, updateEntry } from './entriesRepo';
import { ACTIVE_MONTH_KEY, readActiveMonth, writeActiveMonth } from './metaRepo';
import {
  cancelActiveMonth,
  ensureMonth,
  getMonthlyCard,
  listMonthlyCards,
  setActiveMonth,
  startNextMonth,
  syncActiveMonth,
} from './monthsRepo';

const current = seoulMonthKey();
const previous = addMonths(current, -1);
const next = addMonths(current, 1);
const now = new Date();
const nowIso = now.toISOString();

const cardInput = { name: '기본 카드', rate: 10, target: 100_000, category: 'required' as const };

let database: AppDatabase;

beforeEach(() => {
  database = new AppDatabase(`test-repos-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  database.close();
  await database.delete();
});

async function putRawEntry(id: string, month: string, cardId: string, amount: number): Promise<void> {
  await database.entries.add({
    id,
    month,
    cardId,
    amount,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

describe('월 생성 (ensureMonth)', () => {
  it('월을 멱등적으로 생성하고 활성 카드 스냅샷을 복사한다', async () => {
    await writeActiveMonth(current, database);
    const card = await createCard(cardInput, { now }, database);

    const first = await ensureMonth(current, { now }, database);
    const snapshots = await listMonthlyCards(current, database);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      month: current,
      cardId: card.id,
      name: '기본 카드',
      rate: 10,
      target: 100_000,
      category: 'required',
      sortOrder: 0,
    });

    // createCard가 이미 만든 스냅샷이 있으므로 월 레코드만 생성된다.
    expect(first.created).toBe(true);
    const again = await ensureMonth(current, { now }, database);
    expect(again.created).toBe(false);
    expect(await listMonthlyCards(current, database)).toHaveLength(1);
  });

  it('이미 존재하는 월의 스냅샷은 덮어쓰지 않는다', async () => {
    await writeActiveMonth(previous, database);
    const card = await createCard(cardInput, { now }, database);
    await ensureMonth(previous, { source: 'manual', now }, database);

    await writeActiveMonth(previous, database);
    await updateCard(card.id, { ...cardInput, name: '바뀐 이름', target: 999_999 }, { now }, database);
    // 과거 월은 수정 대상이 아니므로 스냅샷이 유지되어야 한다.
    await ensureMonth(previous, { source: 'auto', now }, database);

    const snapshot = await getMonthlyCard(previous, card.id, database);
    expect(snapshot?.name).toBe('기본 카드');
    expect(snapshot?.target).toBe(100_000);
  });

  it('월 레코드가 없어도 기존 스냅샷이 있으면 보존하며 월을 생성한다', async () => {
    await writeActiveMonth(current, database);
    const card = await createCard(cardInput, { now }, database);
    await database.months.clear();

    await ensureMonth(current, { now }, database);
    const snapshot = await getMonthlyCard(current, card.id, database);
    expect(snapshot?.name).toBe('기본 카드');
    expect(await database.months.get(current)).toBeDefined();
  });

  it('잘못된 월 형식을 거부한다', async () => {
    await expect(ensureMonth('2026-13', { now }, database)).rejects.toMatchObject({
      code: 'INVALID_MONTH',
    });
  });
});

describe('카드 CRUD', () => {
  it('카드를 생성하면 활성 월 스냅샷에 반영된다', async () => {
    await ensureMonth(current, { now }, database);
    await writeActiveMonth(current, database);
    const card = await createCard({ name: '  신한 카드  ', rate: 5, target: 500_000, category: 'optional' }, { now }, database);

    expect(card.name).toBe('신한 카드');
    expect(card.archivedAt).toBeNull();
    expect((await getMonthlyCard(current, card.id, database))?.name).toBe('신한 카드');
  });

  it('활성 월이 없으면 스냅샷 없이 카드만 생성한다', async () => {
    const card = await createCard(cardInput, { now }, database);
    expect(await getMonthlyCard(current, card.id, database)).toBeUndefined();
    expect(await listActiveCards(database)).toHaveLength(1);
  });

  it('현재 월 카드 설정 변경은 현재 월 스냅샷과 기본 설정에 반영되고 과거 월은 보존된다', async () => {
    await writeActiveMonth(previous, database);
    const card = await createCard({ ...cardInput, rate: 1.5 }, { now }, database);
    await ensureMonth(previous, { source: 'manual', now }, database);

    await writeActiveMonth(current, database);
    await ensureMonth(current, { now }, database);

    await updateCard(card.id, { name: '변경 카드', rate: 3.7, target: 300_000, category: 'optional' }, { now }, database);

    expect(await getCard(card.id, database)).toMatchObject({
      name: '변경 카드',
      rate: 3.7,
      target: 300_000,
      category: 'optional',
    });
    expect(await getMonthlyCard(current, card.id, database)).toMatchObject({
      name: '변경 카드',
      rate: 3.7,
      target: 300_000,
      category: 'optional',
    });
    expect(await getMonthlyCard(previous, card.id, database)).toMatchObject({
      name: '기본 카드',
      rate: 1.5,
      target: 100_000,
      category: 'required',
    });
    await ensureMonth(next, { source: 'manual', now }, database);
    expect(await getMonthlyCard(next, card.id, database)).toMatchObject({ rate: 3.7 });
  });

  it('잘못된 카드 입력을 거부한다', async () => {
    await expect(createCard({ ...cardInput, name: '  ' }, { now }, database)).rejects.toMatchObject({
      code: 'INVALID_CARD',
    });
    for (const rate of [101, 1.55, 0.30000000000000004, Number.NaN]) {
      await expect(createCard({ ...cardInput, rate }, { now }, database)).rejects.toMatchObject({
        code: 'INVALID_CARD',
      });
    }
    for (const target of [0, -1, 1.5, 1_000_000_000, Number.NaN]) {
      await expect(createCard({ ...cardInput, target }, { now }, database)).rejects.toMatchObject({
        code: 'INVALID_CARD',
      });
      await expect(updateCard('missing', { ...cardInput, target }, { now }, database)).rejects.toMatchObject({
        code: 'INVALID_CARD',
      });
    }
  });

  it('존재하지 않는 카드 수정은 오류를 던진다', async () => {
    await expect(updateCard('nope', cardInput, { now }, database)).rejects.toMatchObject({
      code: 'CARD_NOT_FOUND',
    });
  });

  it('카드 보관 시 현재·과거 스냅샷과 내역은 보존하고 미래 월에서는 제외한다', async () => {
    await writeActiveMonth(previous, database);
    const card = await createCard(cardInput, { now }, database);
    await ensureMonth(previous, { source: 'manual', now }, database);
    await putRawEntry('past-entry', previous, card.id, 50_000);

    await writeActiveMonth(current, database);
    await ensureMonth(current, { now }, database);
    await addEntry({ month: current, cardId: card.id, amount: 30_000 }, { now }, database);
    await ensureMonth(next, { source: 'manual', now }, database);
    expect(await getMonthlyCard(next, card.id, database)).toBeDefined();

    await archiveCard(card.id, { now }, database);

    const stored = await getCard(card.id, database);
    expect(stored?.archivedAt).not.toBeNull();
    expect(await listActiveCards(database)).toHaveLength(0);
    expect(await getMonthlyCard(current, card.id, database)).toBeDefined();
    expect(await getMonthlyCard(previous, card.id, database)).toBeDefined();
    expect(await getMonthlyCard(next, card.id, database)).toBeUndefined();
    expect(await listMonthEntries(previous, database)).toHaveLength(1);
    expect(await listMonthEntries(current, database)).toHaveLength(1);
  });

  it('미래 월이 활성 월이어도 실제 현재 월에 신규 카드를 등록한다', async () => {
    await ensureMonth(current, { source: 'manual', now }, database);
    await ensureMonth(next, { source: 'manual', now }, database);
    await writeActiveMonth(next, database);

    const card = await createCard({ ...cardInput, rate: 1.5 }, { now }, database);

    expect(await getMonthlyCard(current, card.id, database)).toMatchObject({ rate: 1.5 });
    expect(await getMonthlyCard(next, card.id, database)).toMatchObject({ rate: 1.5 });
    expect(await getMonthlyCard(previous, card.id, database)).toBeUndefined();

    await updateCard(card.id, { ...cardInput, rate: 3.7 }, { now }, database);
    expect(await getMonthlyCard(next, card.id, database)).toMatchObject({ rate: 3.7 });
    expect(await getMonthlyCard(current, card.id, database)).toMatchObject({ rate: 1.5 });

    await cancelActiveMonth(database);
    expect(await database.months.get(next)).toBeUndefined();
    expect(await getMonthlyCard(current, card.id, database)).toBeDefined();
  });

  it('카드 순서를 변경하면 기본 설정과 활성 월 스냅샷 순서가 함께 바뀐다', async () => {
    await writeActiveMonth(current, database);
    await ensureMonth(current, { now }, database);
    const a = await createCard({ ...cardInput, name: 'A' }, { now }, database);
    const b = await createCard({ ...cardInput, name: 'B' }, { now }, database);
    const c = await createCard({ ...cardInput, name: 'C' }, { now }, database);

    expect(await moveCard(c.id, 'up', { now }, database)).toBe(true);
    expect((await listActiveCards(database)).map((card) => card.name)).toEqual(['A', 'C', 'B']);
    expect((await listMonthlyCards(current, database)).map((snapshot) => snapshot.name)).toEqual([
      'A',
      'C',
      'B',
    ]);

    // 맨 위로 이동 불가
    expect(await moveCard(a.id, 'up', { now }, database)).toBe(false);
    expect(await moveCard(b.id, 'down', { now }, database)).toBe(false);

    expect(await moveCard(a.id, 'down', { now }, database)).toBe(true);
    expect((await listActiveCards(database)).map((card) => card.name)).toEqual(['C', 'A', 'B']);
  });
});

describe('사용 내역 CRUD', () => {
  async function setupCard(): Promise<string> {
    await writeActiveMonth(current, database);
    await ensureMonth(current, { now }, database);
    const card = await createCard(cardInput, { now }, database);
    return card.id;
  }

  it('사용금액을 등록하고 등록/수정 시각을 저장한다', async () => {
    const cardId = await setupCard();
    const fixedNow = new Date('2026-12-15T04:05:06.000Z');
    const entry = await addEntry({ month: current, cardId, amount: 25_000 }, { now: fixedNow }, database);

    expect(entry).toMatchObject({
      month: current,
      cardId,
      amount: 25_000,
      createdAt: fixedNow.toISOString(),
      updatedAt: fixedNow.toISOString(),
    });
    expect(await listCardEntries(current, cardId, database)).toHaveLength(1);
  });

  it('잘못된 금액을 거부한다', async () => {
    const cardId = await setupCard();
    for (const amount of [0, -1000, 1.5, Number.NaN, 1_000_000_000]) {
      await expect(addEntry({ month: current, cardId, amount }, { now }, database)).rejects.toMatchObject({
        code: 'INVALID_AMOUNT',
      });
    }
  });

  it('보관된 카드는 기존 내역을 수정·삭제할 수 있지만 신규 등록은 거부한다', async () => {
    const card = await setupCard();
    const existing = await addEntry({ month: current, cardId: card, amount: 10_000 }, { now }, database);
    await archiveCard(card, { now }, database);

    await expect(
      addEntry({ month: current, cardId: card, amount: 1000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'CARD_ARCHIVED' });
    await expect(
      addEntry({ month: current, cardId: 'missing-card', amount: 1000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'CARD_NOT_FOUND' });

    await updateEntry(existing.id, 20_000, { now }, database);
    expect((await database.entries.get(existing.id))?.amount).toBe(20_000);
    await deleteEntry(existing.id, database);
    expect(await database.entries.get(existing.id)).toBeUndefined();
  });

  it('지난 달 내역도 등록/수정/삭제할 수 있고 다른 월에는 영향을 주지 않는다', async () => {
    await writeActiveMonth(previous, database);
    const card = await createCard(cardInput, { now }, database);
    await ensureMonth(previous, { source: 'manual', now }, database);
    await putRawEntry('past', previous, card.id, 10_000);
    await writeActiveMonth(current, database);
    await ensureMonth(current, { now }, database);
    const currentEntry = await addEntry(
      { month: current, cardId: card.id, amount: 5_000 },
      { now },
      database,
    );

    const added = await addEntry(
      { month: previous, cardId: card.id, amount: 1_000 },
      { now },
      database,
    );
    expect(added.month).toBe(previous);

    const later = new Date(now.getTime() + 60_000);
    await updateEntry('past', 20_000, { now: later }, database);
    expect((await database.entries.get('past'))?.amount).toBe(20_000);
    expect(await listMonthEntries(previous, database)).toHaveLength(2);

    // 다른 월(현재 달)의 내역은 그대로다.
    expect(await listMonthEntries(current, database)).toHaveLength(1);
    expect((await database.entries.get(currentEntry.id))?.amount).toBe(5_000);

    await deleteEntry('past', database);
    expect(await database.entries.get('past')).toBeUndefined();
    expect(await listMonthEntries(current, database)).toHaveLength(1);
    expect((await database.entries.get(currentEntry.id))?.amount).toBe(5_000);
  });

  it('금액을 수정하면 수정 시각이 갱신되고 다른 내역은 유지된다', async () => {
    const cardId = await setupCard();
    const first = await addEntry({ month: current, cardId, amount: 10_000 }, { now }, database);
    const second = await addEntry({ month: current, cardId, amount: 20_000 }, { now }, database);

    const later = new Date(now.getTime() + 60_000);
    const updated = await updateEntry(first.id, 15_000, { now: later }, database);

    expect(updated.amount).toBe(15_000);
    expect(updated.createdAt).toBe(first.createdAt);
    expect(updated.updatedAt).toBe(later.toISOString());
    expect((await database.entries.get(second.id))?.amount).toBe(20_000);

    await expect(updateEntry(first.id, 0, { now: later }, database)).rejects.toMatchObject({
      code: 'INVALID_AMOUNT',
    });
    await expect(updateEntry('missing', 1000, { now: later }, database)).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
    });
  });

  it('금액을 삭제하면 목록에서 제거된다', async () => {
    const cardId = await setupCard();
    const entry = await addEntry({ month: current, cardId, amount: 10_000 }, { now }, database);
    await deleteEntry(entry.id, database);
    expect(await listMonthEntries(current, database)).toHaveLength(0);
    await expect(deleteEntry(entry.id, database)).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
    });
  });

  it('합계가 안전 정수 범위를 넘으면 저장을 거부한다', async () => {
    const cardId = await setupCard();
    await putRawEntry('huge', current, cardId, Number.MAX_SAFE_INTEGER);

    await expect(
      addEntry({ month: current, cardId, amount: 1 }, { now }, database),
    ).rejects.toMatchObject({ code: 'AMOUNT_OVERFLOW' });
    await expect(updateEntry('huge', 1000, { now }, database)).resolves.toMatchObject({ amount: 1000 });
  });
});

describe('월 전환', () => {
  it('한국 시간 기준 새 달이 되면 자동으로 월을 생성하고 이전 월을 보존한다', async () => {
    const card = await createCard(cardInput, { now }, database);
    await writeActiveMonth(previous, database);
    await ensureMonth(previous, { source: 'manual', now }, database);
    await putRawEntry('prev-entry', previous, card.id, 40_000);

    const active = await syncActiveMonth({ now }, database);
    expect(active).toBe(current);
    expect(await readActiveMonth(database)).toBe(current);
    expect(await database.months.get(current)).toBeDefined();
    expect((await getMonthlyCard(current, card.id, database))?.name).toBe('기본 카드');
    expect(await listMonthEntries(previous, database)).toHaveLength(1);
    expect((await listMonthlyCards(previous, database)).length).toBe(1);

    // 반복 실행해도 멱등적이다.
    const snapshotCount = await database.monthlyCards.count();
    expect(await syncActiveMonth({ now }, database)).toBe(current);
    expect(await database.monthlyCards.count()).toBe(snapshotCount);
  });

  it('활성 월이 없으면 현재 월을 만들어 활성화한다', async () => {
    expect(await syncActiveMonth({ now }, database)).toBe(current);
    expect(await database.months.get(current)).toBeDefined();
    expect(await database.meta.get(ACTIVE_MONTH_KEY)).toEqual({
      key: ACTIVE_MONTH_KEY,
      value: current,
    });
  });

  it('수동으로 만든 미래 월은 자동 전환으로 되돌리지 않는다', async () => {
    await writeActiveMonth(next, database);
    expect(await syncActiveMonth({ now }, database)).toBe(next);
    expect(await database.months.get(next)).toBeDefined();
    expect(await database.months.get(current)).toBeUndefined();
  });

  it('수동 새 달 시작은 다음 달을 만들고 기존 월을 유지한다', async () => {
    await syncActiveMonth({ now }, database);
    const created = await startNextMonth({ now }, database);
    expect(created).toBe(next);
    expect(await readActiveMonth(database)).toBe(next);
    expect((await database.months.get(next))?.source).toBe('manual');
    expect(await database.months.get(current)).toBeDefined();

    const again = await startNextMonth({ now }, database);
    expect(again).toBe(addMonths(next, 1));
  });

  it('직접 시작한 새 달은 사용 내역이 없을 때만 취소하고 이전 달로 돌아간다', async () => {
    await syncActiveMonth({ now }, database);
    const card = await createCard(cardInput, { now }, database);
    await addEntry({ month: current, cardId: card.id, amount: 30_000 }, { now }, database);
    const created = await startNextMonth({ now }, database);
    expect(created).toBe(next);

    // 사용 내역이 생기면 취소할 수 없다.
    const entry = await addEntry({ month: next, cardId: card.id, amount: 1_000 }, { now }, database);
    await expect(cancelActiveMonth(database)).rejects.toMatchObject({ code: 'MONTH_HAS_ENTRIES' });
    expect(await database.months.get(next)).toBeDefined();

    // 사용 내역을 삭제하면 취소할 수 있고, 해당 월 기록·스냅샷만 제거된다.
    await deleteEntry(entry.id, database);
    const back = await cancelActiveMonth(database);
    expect(back).toBe(current);
    expect(await readActiveMonth(database)).toBe(current);
    expect(await database.months.get(next)).toBeUndefined();
    expect(await database.monthlyCards.where('month').equals(next).count()).toBe(0);
    expect(await database.months.get(current)).toBeDefined();
    expect(await listMonthlyCards(current, database)).toHaveLength(1);
    expect(await listMonthEntries(current, database)).toHaveLength(1);
  });

  it('자동으로 생성된 달은 취소할 수 없다', async () => {
    await syncActiveMonth({ now }, database);
    await expect(cancelActiveMonth(database)).rejects.toMatchObject({
      code: 'NOT_CANCELABLE_MONTH',
    });
    expect(await database.months.get(current)).toBeDefined();
    expect(await readActiveMonth(database)).toBe(current);
  });

  it('존재하지 않는 월로는 활성 월을 바꿀 수 없다', async () => {
    await expect(setActiveMonth('2030-01', database)).rejects.toMatchObject({
      code: 'MONTH_NOT_FOUND',
    });
  });
});
