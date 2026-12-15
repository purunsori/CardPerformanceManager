import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMonths, seoulMonthKey } from '../domain/month';
import { archiveCard, createCard } from './cardsRepo';
import { AppDatabase } from './db';
import { addEntry, deleteEntry, listMonthEntries, updateEntry } from './entriesRepo';
import { readActiveMonth, writeActiveMonth } from './metaRepo';
import { cancelActiveMonth, ensureMonth, startNextMonth } from './monthsRepo';
import {
  cancelRecurringCompletion,
  completeRecurringItem,
  countMonthCompletions,
  createRecurringItem,
  deleteRecurringItem,
  getRecurringCompletion,
  getRecurringItem,
  listMonthCompletions,
  listRecurringItems,
  moveRecurringItem,
  updateRecurringItem,
} from './recurringRepo';

const current = seoulMonthKey();
const previous = addMonths(current, -1);
const now = new Date('2026-12-15T03:00:00.000Z');
const nowIso = now.toISOString();
const later = new Date('2026-12-16T03:00:00.000Z');
const laterIso = later.toISOString();

let database: AppDatabase;

beforeEach(() => {
  database = new AppDatabase(`test-recurring-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  database.close();
  await database.delete();
});

async function setup() {
  await writeActiveMonth(current, database);
  await ensureMonth(current, { now }, database);
  const card = await createCard(
    { name: 'KB국민카드', rate: 10, target: 1_000_000, category: 'required' },
    { now },
    database,
  );
  return { card };
}

describe('정기 결제 항목 CRUD', () => {
  it('등록된 항목이 없으면 빈 목록이며 예시 항목을 자동 생성하지 않는다', async () => {
    await setup();
    expect(await listRecurringItems(database)).toEqual([]);
  });

  it('항목을 등록·수정·삭제하고 표시 순서를 변경한다', async () => {
    const { card } = await setup();
    const taxi = await createRecurringItem(
      { cardId: card.id, name: '  택시비  ', amount: 80_000 },
      { now },
      database,
    );
    expect(taxi).toMatchObject({
      cardId: card.id,
      name: '택시비',
      amount: 80_000,
      sortOrder: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    // 월에 종속되지 않는 공통 데이터이며 월별 완료 이력은 없다.
    expect(await listMonthCompletions(current, database)).toEqual([]);

    const phone = await createRecurringItem(
      { cardId: card.id, name: '통신비', amount: 50_000 },
      { now },
      database,
    );
    expect(phone.sortOrder).toBe(1);
    expect((await listRecurringItems(database)).map((item) => item.name)).toEqual([
      '택시비',
      '통신비',
    ]);
    expect(await getRecurringItem(taxi.id, database)).toEqual(taxi);

    const updated = await updateRecurringItem(
      taxi.id,
      { cardId: card.id, name: '택시비 (수정)', amount: 85_000 },
      { now: later },
      database,
    );
    expect(updated).toMatchObject({
      id: taxi.id,
      name: '택시비 (수정)',
      amount: 85_000,
      createdAt: nowIso,
      updatedAt: laterIso,
    });

    expect(await moveRecurringItem(phone.id, 'up', { now: later }, database)).toBe(true);
    const reordered = await listRecurringItems(database);
    expect(reordered.map((item) => item.name)).toEqual(['통신비', '택시비 (수정)']);
    expect(reordered.map((item) => item.sortOrder)).toEqual([0, 1]);
    expect(await moveRecurringItem(phone.id, 'up', { now: later }, database)).toBe(false);
    expect(await moveRecurringItem(taxi.id, 'down', { now: later }, database)).toBe(false);
    await expect(
      moveRecurringItem('missing-item', 'up', { now: later }, database),
    ).rejects.toMatchObject({ code: 'RECURRING_ITEM_NOT_FOUND' });

    await deleteRecurringItem(taxi.id, database);
    expect((await listRecurringItems(database)).map((item) => item.id)).toEqual([phone.id]);
    await expect(deleteRecurringItem(taxi.id, database)).rejects.toMatchObject({
      code: 'RECURRING_ITEM_NOT_FOUND',
    });
  });

  it('잘못된 항목명/금액/카드를 거부한다', async () => {
    const { card } = await setup();
    for (const name of ['', '   ', '가'.repeat(41)]) {
      await expect(
        createRecurringItem({ cardId: card.id, name, amount: 10_000 }, { now }, database),
      ).rejects.toMatchObject({ code: 'INVALID_RECURRING_ITEM' });
    }
    for (const amount of [0, -1000, 1.5, 1_000_000_000, Number.NaN]) {
      await expect(
        createRecurringItem({ cardId: card.id, name: '택시비', amount }, { now }, database),
      ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    }
    await expect(
      createRecurringItem({ cardId: '', name: '택시비', amount: 10_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'INVALID_RECURRING_ITEM' });
    await expect(
      createRecurringItem({ cardId: 'missing-card', name: '택시비', amount: 10_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'CARD_NOT_FOUND' });

    await archiveCard(card.id, { now }, database);
    await expect(
      createRecurringItem({ cardId: card.id, name: '택시비', amount: 10_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'CARD_ARCHIVED' });
  });
});

describe('정기 결제 완료/취소', () => {
  it('완료 처리 시 완료 이력과 연결된 사용 내역을 한 트랜잭션으로 생성한다', async () => {
    const { card } = await setup();
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );

    const { entry, completion } = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      database,
    );

    expect(entry).toMatchObject({
      month: current,
      cardId: card.id,
      amount: 75_000,
      source: 'recurring',
      recurringItemId: item.id,
      label: '택시비',
    });
    expect(completion).toMatchObject({
      month: current,
      itemId: item.id,
      cardId: card.id,
      cardName: 'KB국민카드',
      itemName: '택시비',
      plannedAmount: 80_000,
      amount: 75_000,
      entryId: entry.id,
      completedAt: nowIso,
      updatedAt: nowIso,
    });
    expect(await listMonthEntries(current, database)).toEqual([entry]);
    expect(await getRecurringCompletion(current, item.id, database)).toEqual(completion);
    expect(await countMonthCompletions(current, database)).toBe(1);

    // 같은 항목은 같은 달에 한 번만 완료할 수 있다.
    await expect(
      completeRecurringItem({ month: current, itemId: item.id, amount: 80_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'ALREADY_COMPLETED' });
    expect(await listMonthEntries(current, database)).toHaveLength(1);
    expect(await listMonthCompletions(current, database)).toHaveLength(1);

    // 항목 자체의 예정 금액은 그대로 유지된다.
    expect((await getRecurringItem(item.id, database))?.amount).toBe(80_000);
  });

  it('존재하지 않는 항목/잘못된 월/금액을 거부한다', async () => {
    const { card } = await setup();
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    await expect(
      completeRecurringItem({ month: current, itemId: 'missing', amount: 10_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'RECURRING_ITEM_NOT_FOUND' });
    await expect(
      completeRecurringItem({ month: '2026-13', itemId: item.id, amount: 10_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'INVALID_MONTH' });
    for (const amount of [0, -1, 1.5, 1_000_000_000]) {
      await expect(
        completeRecurringItem({ month: current, itemId: item.id, amount }, { now }, database),
      ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    }
    expect(await listMonthEntries(current, database)).toEqual([]);
    expect(await listMonthCompletions(current, database)).toEqual([]);
  });

  it('완료 이력 저장에 실패하면 사용 내역도 롤백된다', async () => {
    const { card } = await setup();
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    vi.spyOn(database.recurringCompletions, 'add').mockRejectedValueOnce(new Error('저장 실패'));

    await expect(
      completeRecurringItem({ month: current, itemId: item.id, amount: 80_000 }, { now }, database),
    ).rejects.toThrow('저장 실패');
    expect(await listMonthEntries(current, database)).toEqual([]);
    expect(await listMonthCompletions(current, database)).toEqual([]);
  });

  it('월별 완료 상태는 독립적이며 과거 월도 완료/취소할 수 있다', async () => {
    const { card } = await setup();
    await ensureMonth(previous, { source: 'manual', now }, database);
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );

    await completeRecurringItem({ month: current, itemId: item.id, amount: 80_000 }, { now }, database);
    expect(await getRecurringCompletion(previous, item.id, database)).toBeUndefined();

    await completeRecurringItem(
      { month: previous, itemId: item.id, amount: 70_000 },
      { now },
      database,
    );
    expect((await getRecurringCompletion(previous, item.id, database))?.amount).toBe(70_000);
    expect(await countMonthCompletions(current, database)).toBe(1);
    expect(await countMonthCompletions(previous, database)).toBe(1);

    await cancelRecurringCompletion(current, item.id, database);
    expect(await getRecurringCompletion(current, item.id, database)).toBeUndefined();
    expect(await getRecurringCompletion(previous, item.id, database)).toBeDefined();
    expect(await listMonthEntries(current, database)).toEqual([]);
    expect(await listMonthEntries(previous, database)).toHaveLength(1);
    expect(await getRecurringItem(item.id, database)).toBeDefined();

    // 새 달은 미완료 상태로 시작한다.
    const nextMonth = await startNextMonth({ now }, database);
    expect(await getRecurringCompletion(nextMonth, item.id, database)).toBeUndefined();
    expect((await listRecurringItems(database)).map((entry) => entry.id)).toEqual([item.id]);
  });

  it('완료 취소는 연결된 사용 내역과 완료 이력만 삭제한다', async () => {
    const { card } = await setup();
    await ensureMonth(previous, { source: 'manual', now }, database);
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    const { entry } = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      database,
    );
    await completeRecurringItem({ month: previous, itemId: item.id, amount: 80_000 }, { now }, database);
    const manual = await addEntry({ month: current, cardId: card.id, amount: 10_000 }, { now }, database);

    await cancelRecurringCompletion(current, item.id, database);

    expect(await database.entries.get(entry.id)).toBeUndefined();
    expect(await getRecurringCompletion(current, item.id, database)).toBeUndefined();
    expect(await listMonthEntries(current, database)).toEqual([manual]);
    expect(await listMonthEntries(previous, database)).toHaveLength(1);
    expect(await getRecurringCompletion(previous, item.id, database)).toBeDefined();
    await expect(cancelRecurringCompletion(current, item.id, database)).rejects.toMatchObject({
      code: 'COMPLETION_NOT_FOUND',
    });
  });

  it('보관(삭제)된 카드는 새로 완료할 수 없고 기존 이력은 보존된다', async () => {
    const { card } = await setup();
    await ensureMonth(previous, { source: 'manual', now }, database);
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    const { entry, completion } = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      database,
    );
    await archiveCard(card.id, { now }, database);

    expect(await getRecurringCompletion(current, item.id, database)).toEqual(completion);
    expect(await database.entries.get(entry.id)).toEqual(entry);
    expect(await getRecurringItem(item.id, database)).toBeDefined();

    await expect(
      completeRecurringItem({ month: previous, itemId: item.id, amount: 80_000 }, { now }, database),
    ).rejects.toMatchObject({ code: 'CARD_ARCHIVED' });
    expect(await listMonthEntries(previous, database)).toEqual([]);
    await expect(
      updateRecurringItem(
        item.id,
        { cardId: card.id, name: '택시비', amount: 80_000 },
        { now: later },
        database,
      ),
    ).rejects.toMatchObject({ code: 'CARD_ARCHIVED' });

    const newCard = await createCard(
      { name: '신한카드', rate: 5, target: 500_000, category: 'optional' },
      { now: later },
      database,
    );
    const updated = await updateRecurringItem(
      item.id,
      { cardId: newCard.id, name: '택시비', amount: 80_000 },
      { now: later },
      database,
    );
    expect(updated.cardId).toBe(newCard.id);
    // 과거 월에는 새 카드 스냅샷이 없으므로 그 달에는 완료할 수 없다.
    await expect(
      completeRecurringItem({ month: previous, itemId: item.id, amount: 80_000 }, { now: later }, database),
    ).rejects.toMatchObject({ code: 'CARD_NOT_IN_MONTH' });
  });

  it('사용 내역 수정/삭제는 연결된 완료 이력의 금액과 상태를 함께 갱신한다', async () => {
    const { card } = await setup();
    await ensureMonth(previous, { source: 'manual', now }, database);
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    const currentResult = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      database,
    );
    const previousResult = await completeRecurringItem(
      { month: previous, itemId: item.id, amount: 80_000 },
      { now },
      database,
    );
    const manual = await addEntry({ month: current, cardId: card.id, amount: 5_000 }, { now }, database);

    await updateEntry(currentResult.entry.id, 72_000, { now: later }, database);
    expect(await getRecurringCompletion(current, item.id, database)).toMatchObject({
      amount: 72_000,
      plannedAmount: 80_000,
      updatedAt: laterIso,
    });
    expect((await getRecurringCompletion(previous, item.id, database))?.amount).toBe(80_000);

    // 일반 사용 내역 수정/삭제는 완료 이력에 영향을 주지 않는다.
    await updateEntry(manual.id, 6_000, { now: later }, database);
    await deleteEntry(manual.id, database);
    expect(await getRecurringCompletion(current, item.id, database)).toBeDefined();

    // 연결된 사용 내역을 삭제하면 해당 월의 완료 상태가 해제되고 다시 완료할 수 있다.
    await deleteEntry(currentResult.entry.id, database);
    expect(await getRecurringCompletion(current, item.id, database)).toBeUndefined();
    expect(await getRecurringCompletion(previous, item.id, database)).toEqual(previousResult.completion);
    expect(await listMonthEntries(previous, database)).toHaveLength(1);
    expect(await listMonthEntries(current, database)).toEqual([]);

    const again = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 76_000 },
      { now: later },
      database,
    );
    expect(again.completion.amount).toBe(76_000);
  });
});

describe('과거 완료 이력 보존', () => {
  it('항목 수정/삭제는 기존 완료 이력과 사용 내역을 바꾸지 않고 새 완료부터 반영한다', async () => {
    const { card: kbCard } = await setup();
    const shinhanCard = await createCard(
      { name: '신한카드', rate: 5, target: 500_000, category: 'optional' },
      { now },
      database,
    );
    const item = await createRecurringItem(
      { cardId: kbCard.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    const first = await completeRecurringItem(
      { month: current, itemId: item.id, amount: 75_000 },
      { now },
      database,
    );

    await updateRecurringItem(
      item.id,
      { cardId: shinhanCard.id, name: '택시비2', amount: 90_000 },
      { now: later },
      database,
    );

    // 기존 완료 이력/사용 내역은 완료 당시 스냅샷을 유지한다.
    const oldCompletion = await getRecurringCompletion(current, item.id, database);
    expect(oldCompletion).toMatchObject({
      cardId: kbCard.id,
      cardName: 'KB국민카드',
      itemName: '택시비',
      plannedAmount: 80_000,
      amount: 75_000,
    });
    expect(await database.entries.get(first.entry.id)).toMatchObject({
      cardId: kbCard.id,
      label: '택시비',
      amount: 75_000,
      recurringItemId: item.id,
    });

    // 이후 월 완료는 변경된 항목 정보를 사용한다.
    const nextMonth = await startNextMonth({ now: later }, database);
    const second = await completeRecurringItem(
      { month: nextMonth, itemId: item.id, amount: 90_000 },
      { now: later },
      database,
    );
    expect(second.completion).toMatchObject({
      month: nextMonth,
      cardId: shinhanCard.id,
      cardName: '신한카드',
      itemName: '택시비2',
      plannedAmount: 90_000,
      amount: 90_000,
    });
    expect(second.entry).toMatchObject({ cardId: shinhanCard.id, label: '택시비2' });
    expect(await getRecurringCompletion(current, item.id, database)).toEqual(oldCompletion);

    // 항목을 삭제해도 과거 완료 이력과 사용 내역은 그대로 남고 새 완료만 막힌다.
    await deleteRecurringItem(item.id, database);
    expect(await listRecurringItems(database)).toEqual([]);
    expect(await getRecurringCompletion(current, item.id, database)).toEqual(oldCompletion);
    expect(await getRecurringCompletion(nextMonth, item.id, database)).toEqual(second.completion);
    expect(await database.entries.get(first.entry.id)).toEqual(first.entry);
    expect(await database.entries.get(second.entry.id)).toEqual(second.entry);
    expect(await listMonthCompletions(current, database)).toHaveLength(1);
    expect(await listMonthCompletions(nextMonth, database)).toHaveLength(1);

    await expect(
      completeRecurringItem(
        { month: addMonths(nextMonth, 1), itemId: item.id, amount: 90_000 },
        { now: later },
        database,
      ),
    ).rejects.toMatchObject({ code: 'RECURRING_ITEM_NOT_FOUND' });
  });
});

describe('새 달 시작 취소와 정기 결제 완료', () => {
  it('정기 결제 완료 이력이 있는 새 달은 취소할 수 없고 완료 취소 후에는 취소할 수 있다', async () => {
    const { card } = await setup();
    const item = await createRecurringItem(
      { cardId: card.id, name: '택시비', amount: 80_000 },
      { now },
      database,
    );
    const nextMonth = await startNextMonth({ now }, database);
    expect(await readActiveMonth(database)).toBe(nextMonth);
    await completeRecurringItem({ month: nextMonth, itemId: item.id, amount: 80_000 }, { now }, database);

    await expect(cancelActiveMonth(database)).rejects.toMatchObject({
      code: 'MONTH_HAS_ENTRIES',
    });
    expect(await database.months.get(nextMonth)).toBeDefined();

    await cancelRecurringCompletion(nextMonth, item.id, database);
    const restored = await cancelActiveMonth(database);
    expect(restored).toBe(current);
    expect(await readActiveMonth(database)).toBe(current);
    expect(await database.months.get(nextMonth)).toBeUndefined();
    expect(await database.monthlyCards.where('month').equals(nextMonth).count()).toBe(0);
    expect(await database.entries.where('month').equals(nextMonth).count()).toBe(0);
    // 정기 결제 항목은 월에 종속되지 않으므로 그대로 유지된다.
    expect((await listRecurringItems(database)).map((entry) => entry.id)).toEqual([item.id]);
    expect(await database.monthlyCards.get([current, card.id])).toBeDefined();
  });
});
