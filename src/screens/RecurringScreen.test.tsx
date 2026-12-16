import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecurringItemDialog } from '../components/RecurringItemDialog';
import { archiveCard, listAllCards } from '../db/cardsRepo';
import { db } from '../db/db';
import { writeActiveMonth } from '../db/metaRepo';
import { ensureMonth } from '../db/monthsRepo';
import {
  completeRecurringItem,
  createRecurringItem,
  getRecurringCompletion,
  listRecurringItems,
} from '../db/recurringRepo';
import { addMonths, monthLabel, seoulMonthKey } from '../domain/month';
import { resetAppDatabase, seedMonth } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

const current = seoulMonthKey();
const previous = addMonths(current, -1);

interface SeedItem {
  name: string;
  amount: number;
}

async function seedRecurring(items: SeedItem[] = [{ name: '택시비', amount: 80_000 }]) {
  const seeded = await seedMonth({
    month: current,
    cards: [{ name: 'KB국민카드', target: 1_000_000 }],
  });
  const card = seeded.cards[0];
  if (!card) throw new Error('카드 시드 실패');
  const created = [];
  for (const item of items) {
    created.push(
      await createRecurringItem({ cardId: card.id, name: item.name, amount: item.amount }),
    );
  }
  return { card, items: created };
}

beforeEach(async () => {
  await resetAppDatabase();
});

describe('정기 결제 항목 화면', () => {
  it('메인 화면의 메뉴로 이동하고 예시 항목을 자동 생성하지 않는다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: 'KB국민카드', target: 1_000_000 }],
    });

    const user = userEvent.setup();
    renderApp('/');

    const link = await screen.findByRole('link', { name: '정기 결제 항목' });
    expect(link).toHaveAttribute('href', `/recurring?month=${current}`);
    await user.click(link);

    expect(
      await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('등록된 정기 결제 항목이 없습니다')).toBeInTheDocument();
    expect(screen.getByLabelText('기준 월')).toHaveValue(current);

    const summary = await screen.findByRole('region', { name: '정기 결제 요약' });
    expect(within(summary).getByText('전체 예정 금액')).toBeInTheDocument();
    expect(within(summary).getByText('완료 금액')).toBeInTheDocument();
    expect(within(summary).getByText('완료 항목')).toBeInTheDocument();
    expect(within(summary).getByText('0개')).toBeInTheDocument();
    expect(await listRecurringItems()).toEqual([]);
    expect(await db.recurringItems.count()).toBe(0);
  });

  it('항목을 추가하고 실제 결제금액으로 완료한 뒤 완료를 취소할 수 있다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: 'KB국민카드', target: 1_000_000 }],
    });
    const card = seeded.cards[0];
    if (!card) throw new Error('카드 시드 실패');
    const user = userEvent.setup();
    renderApp('/recurring');

    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    await user.click(await screen.findByRole('button', { name: '항목 추가' }));
    const formDialog = await screen.findByRole('dialog', { name: '정기 결제 항목 추가' });
    expect(within(formDialog).getByLabelText('결제 카드')).toHaveValue(card.id);

    await user.click(within(formDialog).getByRole('button', { name: '추가' }));
    expect(await within(formDialog).findByRole('alert')).toHaveTextContent(
      '결제 항목명을 입력해 주세요.',
    );

    await user.type(within(formDialog).getByLabelText('결제 항목명'), '택시비');
    await user.click(within(formDialog).getByRole('button', { name: '추가' }));
    expect(await within(formDialog).findByRole('alert')).toHaveTextContent(
      '금액을 입력해 주세요.',
    );

    await user.type(within(formDialog).getByLabelText('예정 결제금액'), '80000');
    await user.click(within(formDialog).getByRole('button', { name: '추가' }));

    expect(await screen.findByText('정기 결제 항목을 추가했습니다.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('택시비')).toBeInTheDocument();
    expect(screen.getAllByText('KB국민카드').length).toBeGreaterThan(0);
    expect(screen.getByText('미완료', { selector: '.badge' })).toBeInTheDocument();

    const summary = screen.getByRole('region', { name: '정기 결제 요약' });
    await waitFor(() => {
      expect(within(summary).getByText('80,000원')).toBeInTheDocument();
      expect(within(summary).getByText('0개')).toBeInTheDocument();
    });

    // 완료 확인 모달에서 대상 월/카드/금액을 확인하고 실제 결제금액으로 수정한다.
    await user.click(screen.getByRole('button', { name: '택시비 완료' }));
    const completeDialog = await screen.findByRole('dialog', {
      name: '정기 결제 완료 처리',
    });
    expect(completeDialog).toHaveTextContent(monthLabel(current));
    expect(completeDialog).toHaveTextContent(`(${current})`);
    expect(completeDialog).toHaveTextContent('KB국민카드');
    expect(completeDialog).toHaveTextContent('택시비');
    expect(completeDialog).toHaveTextContent('80,000원');
    const actualInput = within(completeDialog).getByLabelText('실제 결제금액');
    expect(actualInput).toHaveValue('80000');
    await user.clear(actualInput);
    await user.type(actualInput, '75000');
    await user.click(within(completeDialog).getByRole('button', { name: '완료 처리' }));

    expect(
      await screen.findByText(`${monthLabel(current)} 택시비 75,000원 완료 처리했습니다.`),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(
      await screen.findByText('예정 금액 80,000원 · 실제 결제금액 기준'),
    ).toBeInTheDocument();
    expect(screen.getByText('완료', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '택시비 완료' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '택시비 완료 취소' })).toBeInTheDocument();

    await waitFor(() => {
      expect(within(summary).getByText('75,000원')).toBeInTheDocument();
      expect(within(summary).getByText('1개')).toBeInTheDocument();
    });
    expect(summary).toHaveTextContent('등록 항목 1개 · 이 달 완료 1개');

    const entries = await db.entries.where('month').equals(current).toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      cardId: card.id,
      amount: 75_000,
      source: 'recurring',
      label: '택시비',
    });
    const item = (await listRecurringItems())[0];
    if (!item) throw new Error('항목 생성 실패');
    expect(entries[0]?.recurringItemId).toBe(item.id);
    expect(await getRecurringCompletion(current, item.id)).toMatchObject({
      cardName: 'KB국민카드',
      itemName: '택시비',
      plannedAmount: 80_000,
      amount: 75_000,
      entryId: entries[0]?.id,
    });
    expect(item.amount).toBe(80_000);

    // 완료 취소 시 확인 후 연결된 사용 내역과 완료 이력만 삭제한다.
    await user.click(screen.getByRole('button', { name: '택시비 완료 취소' }));
    const cancelDialog = await screen.findByRole('dialog', {
      name: '정기 결제 완료를 취소할까요?',
    });
    expect(cancelDialog).toHaveTextContent(monthLabel(current));
    expect(cancelDialog).toHaveTextContent('75,000원');
    await user.click(within(cancelDialog).getByRole('button', { name: '완료 취소' }));

    expect(
      await screen.findByText('완료 처리를 취소하고 연결된 사용 내역을 삭제했습니다.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('미완료')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '택시비 완료' })).toBeEnabled();
    await waitFor(() => {
      expect(within(summary).getByText('0개')).toBeInTheDocument();
      expect(within(summary).getByText('0원')).toBeInTheDocument();
    });
    expect(await db.entries.count()).toBe(0);
    expect(await db.recurringCompletions.count()).toBe(0);
  });

  it('항목 수정은 기존 완료 이력을 보존하고 삭제된 항목의 완료 이력도 남는다', async () => {
    const { card, items } = await seedRecurring();
    const item = items[0];
    if (!item) throw new Error('항목 시드 실패');
    await completeRecurringItem({ month: current, itemId: item.id, amount: 75_000 });

    const user = userEvent.setup();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    expect(await screen.findByRole('button', { name: '택시비 완료 취소' })).toBeInTheDocument();

    // 항목 정보를 바꿔도 완료 당시 스냅샷과 사용 내역은 그대로 유지된다.
    await user.click(screen.getByRole('button', { name: '택시비 수정' }));
    const editDialog = await screen.findByRole('dialog', { name: '정기 결제 항목 수정' });
    const nameInput = within(editDialog).getByLabelText('결제 항목명');
    await user.clear(nameInput);
    await user.type(nameInput, '택시비2');
    const amountInput = within(editDialog).getByLabelText('예정 결제금액');
    await user.clear(amountInput);
    await user.type(amountInput, '90000');
    await user.click(within(editDialog).getByRole('button', { name: '저장' }));

    expect(
      await screen.findByText(
        '정기 결제 항목을 수정했습니다. 기존 완료 이력과 사용 내역은 변경되지 않습니다.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(
      await screen.findByText(/현재 항목 정보: KB국민카드 · 택시비2 · 90,000원/),
    ).toBeInTheDocument();
    const itemSection = screen.getByRole('region', { name: '정기 결제 항목 목록' });
    expect(within(itemSection).getByText('택시비')).toBeInTheDocument();
    expect(within(within(itemSection).getByRole('listitem')).getByText('75,000원')).toBeInTheDocument();
    expect(within(itemSection).getByText('완료')).toBeInTheDocument();
    expect(within(itemSection).getByRole('button', { name: '택시비 완료 취소' })).toBeInTheDocument();
    expect(within(itemSection).getByRole('button', { name: '택시비2 수정' })).toBeInTheDocument();
    const storedEntry = await db.entries.get(
      (await getRecurringCompletion(current, item.id))?.entryId ?? '',
    );
    expect(storedEntry).toMatchObject({
      cardId: card.id,
      amount: 75_000,
      label: '택시비',
      source: 'recurring',
    });
    expect(await getRecurringCompletion(current, item.id)).toMatchObject({
      cardName: 'KB국민카드',
      itemName: '택시비',
      plannedAmount: 80_000,
      amount: 75_000,
    });

    // 항목을 삭제해도 완료 이력과 사용 내역은 보존되며 별도 목록에서 취소할 수 있다.
    await user.click(screen.getByRole('button', { name: '택시비2 삭제' }));
    const deleteDialog = await screen.findByRole('dialog', { name: '정기 결제 항목 삭제' });
    expect(deleteDialog).toHaveTextContent('과거 완료 이력과 카드 사용 내역은 그대로 보존됩니다.');
    expect(deleteDialog).toHaveTextContent('삭제된 항목의 완료 이력');
    await user.click(within(deleteDialog).getByRole('button', { name: '삭제' }));

    expect(
      await screen.findByText('정기 결제 항목을 삭제했습니다. 과거 완료 이력과 사용 내역은 유지됩니다.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('등록된 정기 결제 항목이 없습니다')).toBeInTheDocument();
    expect(await db.recurringItems.count()).toBe(0);
    expect(await db.entries.get(storedEntry?.id ?? '')).toEqual(storedEntry);
    expect(await getRecurringCompletion(current, item.id)).toBeDefined();
    expect(screen.getByRole('region', { name: '정기 결제 항목 목록' })).toBeInTheDocument();

    const orphanSection = await screen.findByRole('region', {
      name: '삭제된 항목의 완료 이력',
    });
    expect(within(orphanSection).getByText('택시비')).toBeInTheDocument();
    expect(within(orphanSection).getByText('75,000원')).toBeInTheDocument();
    expect(within(orphanSection).getByText('삭제된 항목')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(within(summary).getByText('75,000원')).toBeInTheDocument();
    expect(within(summary).getByText('1개')).toBeInTheDocument();

    await user.click(within(orphanSection).getByRole('button', { name: '택시비 완료 취소' }));
    const cancelDialog = await screen.findByRole('dialog', {
      name: '정기 결제 완료를 취소할까요?',
    });
    await user.click(within(cancelDialog).getByRole('button', { name: '완료 취소' }));
    expect(
      await screen.findByText('완료 처리를 취소하고 연결된 사용 내역을 삭제했습니다.'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole('region', { name: '삭제된 항목의 완료 이력' }),
      ).not.toBeInTheDocument();
    });
    expect(await db.entries.count()).toBe(0);
    expect(await db.recurringCompletions.count()).toBe(0);
  });

  it('과거 월을 선택해 완료하면 해당 월에만 반영되고 현재 월은 미완료로 유지된다', async () => {
    const seeded = await seedMonth({
      month: previous,
      cards: [{ name: 'KB국민카드', target: 1_000_000 }],
    });
    const card = seeded.cards[0];
    if (!card) throw new Error('카드 시드 실패');
    await writeActiveMonth(current, db);
    await ensureMonth(current, { source: 'auto' }, db);
    const item = await createRecurringItem({
      cardId: card.id,
      name: '택시비',
      amount: 80_000,
    });

    const user = userEvent.setup();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    const monthSelect = await screen.findByLabelText('기준 월');
    expect(monthSelect).toHaveValue(current);
    expect(await screen.findByRole('button', { name: '택시비 완료' })).toBeEnabled();

    await user.selectOptions(monthSelect, previous);
    expect(
      await screen.findByRole('heading', { level: 2, name: '이 달의 정기 결제' }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('기준 월')).toHaveValue(previous);
    });
    expect(await screen.findByText(`${monthLabel(previous)} 기준`)).toBeInTheDocument();
    const pastSummary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(within(pastSummary).getByText('0개')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '택시비 완료' }));
    const completeDialog = await screen.findByRole('dialog', {
      name: '정기 결제 완료 처리',
    });
    expect(completeDialog).toHaveTextContent(monthLabel(previous));
    const actualInput = within(completeDialog).getByLabelText('실제 결제금액');
    await user.clear(actualInput);
    await user.type(actualInput, '70000');
    await user.click(within(completeDialog).getByRole('button', { name: '완료 처리' }));
    expect(
      await screen.findByText(
        `${monthLabel(previous)} 택시비 70,000원 완료 처리했습니다.`,
      ),
    ).toBeInTheDocument();

    const pastEntries = await db.entries.where('month').equals(previous).toArray();
    expect(pastEntries).toHaveLength(1);
    expect(pastEntries[0]).toMatchObject({ amount: 70_000, source: 'recurring' });
    expect(await db.entries.where('month').equals(current).count()).toBe(0);
    expect(await getRecurringCompletion(previous, item.id)).toMatchObject({ amount: 70_000 });
    expect(await getRecurringCompletion(current, item.id)).toBeUndefined();

    // 현재 작업 월은 미완료 상태 그대로다.
    await user.selectOptions(screen.getByLabelText('기준 월'), current);
    await waitFor(() => {
      expect(screen.getByLabelText('기준 월')).toHaveValue(current);
    });
    expect(await screen.findByRole('button', { name: '택시비 완료' })).toBeEnabled();
    expect(screen.getByText('미완료', { selector: '.badge' })).toBeInTheDocument();
    const currentSummary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(within(currentSummary).getByText('0개')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('기준 월'), previous);
    await waitFor(() => {
      expect(screen.getByLabelText('기준 월')).toHaveValue(previous);
    });
    expect(await screen.findByText(`${monthLabel(previous)} 기준`)).toBeInTheDocument();
    const completedSummary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(await within(completedSummary).findByText('70,000원')).toBeInTheDocument();
    expect(within(completedSummary).getByText('1개')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '택시비 완료 취소' })).toBeInTheDocument();
    expect(screen.getByText('예정 금액 80,000원 · 실제 결제금액 기준')).toBeInTheDocument();
  });

  it('카드·완료 상태 필터를 조합해 조회 결과와 합계를 갱신하고 전체 요약은 유지한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [
        { name: '알파 카드', target: 1_000_000 },
        { name: '베타 카드', target: 1_000_000 },
        { name: '빈 카드', target: 1_000_000 },
      ],
    });
    const [alpha, beta, empty] = seeded.cards;
    if (!alpha || !beta || !empty) throw new Error('카드 시드 실패');
    const taxi = await createRecurringItem({ cardId: alpha.id, name: '택시비', amount: 50_000 });
    const phone = await createRecurringItem({ cardId: alpha.id, name: '통신비', amount: 80_000 });
    await createRecurringItem({ cardId: beta.id, name: '정기비', amount: 30_000 });
    const sub = await createRecurringItem({ cardId: beta.id, name: '구독료', amount: 20_000 });
    await completeRecurringItem({ month: current, itemId: phone.id, amount: 75_000 });
    await completeRecurringItem({ month: current, itemId: sub.id, amount: 18_000 });

    const user = userEvent.setup();
    renderApp(`/recurring?month=${current}&cardId=${alpha.id}&status=incomplete`);
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    const summary = await screen.findByRole('region', { name: '정기 결제 요약' });
    const listSection = screen.getByRole('region', { name: '정기 결제 항목 목록' });
    const expectSummary = (completed: string, count: string) => {
      expect(summary).toHaveTextContent('전체 예정 금액180,000원');
      expect(summary).toHaveTextContent(`완료 금액${completed}`);
      expect(summary).toHaveTextContent(`완료 항목${count}`);
      expect(summary).toHaveTextContent('등록 항목 4개');
    };
    const expectResult = (count: number, sum: string) => {
      expect(listSection).toHaveTextContent(`조회 결과 ${count}건 / 합계 ${sum}`);
    };

    // 최초 진입 시 필터는 접혀 있고, 적용 조건은 제목 아래에 표시된다.
    expect(screen.queryByRole('region', { name: '필터' })).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: '필터 펼치기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveClass('text-indigo-600');
    expect(within(listSection).getByText('알파 카드 · 미완료')).toBeInTheDocument();

    await user.click(toggle);
    const filterRegion = screen.getByRole('region', { name: '필터' });
    const cardSelect = within(filterRegion).getByLabelText('카드');

    // 초기 진입: 해당 카드 + 미완료, 합계는 메인 화면 예정 금액과 일치한다.
    expect(await screen.findByText('택시비')).toBeInTheDocument();
    expect(cardSelect).toHaveValue(alpha.id);
    expect(within(filterRegion).getByRole('button', { name: '미완료' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expectResult(1, '50,000원');
    expectSummary('93,000원', '2개');
    expect(screen.queryByText('통신비')).not.toBeInTheDocument();
    expect(screen.queryByText('정기비')).not.toBeInTheDocument();

    // 미완료 항목을 완료하면 필터 결과에서 사라지고 전체 요약이 즉시 갱신된다.
    await user.click(screen.getByRole('button', { name: '택시비 완료' }));
    const completeDialog = await screen.findByRole('dialog', { name: '정기 결제 완료 처리' });
    await user.click(within(completeDialog).getByRole('button', { name: '완료 처리' }));
    expect(
      await screen.findByText(`${monthLabel(current)} 택시비 50,000원 완료 처리했습니다.`),
    ).toBeInTheDocument();
    await waitFor(() => expectResult(0, '0원'));
    expectSummary('143,000원', '3개');
    expect(screen.getByText('조건에 맞는 정기 결제 항목이 없습니다')).toBeInTheDocument();

    // 완료 상태만 바꾸면 실제 결제금액 기준으로 합산한다.
    await user.click(within(filterRegion).getByRole('button', { name: '완료' }));
    expect(await screen.findByText('택시비')).toBeInTheDocument();
    expect(screen.getByText('통신비')).toBeInTheDocument();
    expectResult(2, '125,000원');
    expectSummary('143,000원', '3개');

    // 카드만 바꾸고 상태를 유지한다.
    await user.selectOptions(cardSelect, beta.id);
    expect(await screen.findByText('구독료')).toBeInTheDocument();
    expect(screen.queryByText('택시비')).not.toBeInTheDocument();
    expectResult(1, '18,000원');

    // 전체 카드 + 완료 상태
    await user.selectOptions(cardSelect, '');
    await waitFor(() => expectResult(3, '143,000원'));
    expect(screen.queryByText('정기비')).not.toBeInTheDocument();

    // 베타 카드 + 미완료 상태 조합
    await user.selectOptions(cardSelect, beta.id);
    await user.click(within(filterRegion).getByRole('button', { name: '미완료' }));
    await waitFor(() => expectResult(1, '30,000원'));
    expect(await screen.findByText('정기비')).toBeInTheDocument();
    expect(screen.queryByText('구독료')).not.toBeInTheDocument();
    expectSummary('143,000원', '3개');

    // 초기화하면 전체 카드·전체 상태로 돌아오고 합계는 예정/실제 금액 혼합 기준이다.
    await user.click(within(filterRegion).getByRole('button', { name: '초기화' }));
    await waitFor(() => expectResult(4, '173,000원'));
    expect(cardSelect).toHaveValue('');
    expect(within(filterRegion).getByRole('button', { name: '전체' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('통신비')).toBeInTheDocument();
    expect(screen.getByText('구독료')).toBeInTheDocument();

    // 항목이 없는 카드: 0건 · 0원
    await user.selectOptions(cardSelect, empty.id);
    await waitFor(() => expectResult(0, '0원'));
    expect(screen.getByText('조건에 맞는 정기 결제 항목이 없습니다')).toBeInTheDocument();
    expectSummary('143,000원', '3개');

    // 접어도 선택 조건과 결과 한 줄은 유지되고, 다시 펼치면 같은 조건이 보인다.
    await user.click(within(filterRegion).getByRole('button', { name: '접기' }));
    expect(screen.queryByRole('region', { name: '필터' })).not.toBeInTheDocument();
    expect(within(listSection).getByText('빈 카드 · 전체')).toBeInTheDocument();
    expectResult(0, '0원');
    await user.click(screen.getByRole('button', { name: '필터 펼치기' }));
    const reopened = screen.getByRole('region', { name: '필터' });
    expect(within(reopened).getByLabelText('카드')).toHaveValue(empty.id);

    // 제목 아래 필터 해제로 전체 카드·전체 상태로 복원한다.
    await user.click(within(listSection).getByRole('button', { name: '필터 해제' }));
    await waitFor(() => expectResult(4, '173,000원'));
    expect(within(reopened).getByLabelText('카드')).toHaveValue('');
    expect(screen.getByRole('button', { name: '필터 접기' })).not.toHaveClass('text-indigo-600');
    expect(taxi.name).toBe('택시비');
  });

  it('필터를 여러 번 변경하고 펼치고 접은 뒤에도 뒤로 가기로 메인 화면으로 이동한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [
        { name: '알파 카드', target: 1_000_000 },
        { name: '베타 카드', target: 1_000_000 },
      ],
    });
    const [alpha, beta] = seeded.cards;
    if (!alpha || !beta) throw new Error('카드 시드 실패');
    await createRecurringItem({ cardId: alpha.id, name: '택시비', amount: 50_000 });
    await createRecurringItem({ cardId: beta.id, name: '통신비', amount: 30_000 });

    const user = userEvent.setup();
    renderApp(`/recurring?month=${current}`);
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });

    await user.click(await screen.findByRole('button', { name: '필터 펼치기' }));
    const filterRegion = screen.getByRole('region', { name: '필터' });
    const cardSelect = within(filterRegion).getByLabelText('카드');
    for (let i = 0; i < 3; i += 1) {
      await user.selectOptions(cardSelect, beta.id);
      await user.click(within(filterRegion).getByRole('button', { name: '미완료' }));
      await user.selectOptions(cardSelect, alpha.id);
      await user.click(within(filterRegion).getByRole('button', { name: '완료' }));
      await user.click(within(filterRegion).getByRole('button', { name: '초기화' }));
    }
    await user.click(within(filterRegion).getByRole('button', { name: '접기' }));
    await user.click(screen.getByRole('button', { name: '필터 펼치기' }));
    const reopenedRegion = screen.getByRole('region', { name: '필터' });
    await user.click(within(reopenedRegion).getByRole('button', { name: '미완료' }));
    await user.click(within(reopenedRegion).getByRole('button', { name: '접기' }));
    await user.click(
      within(screen.getByRole('region', { name: '정기 결제 항목 목록' })).getByRole('button', {
        name: '필터 해제',
      }),
    );

    await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(monthLabel(current));
    expect(screen.getByRole('link', { name: '알파 카드 상세 보기' })).toBeInTheDocument();
  });

  it('보관된 카드의 항목은 완료할 수 없고 안내를 표시한다', async () => {
    const { card } = await seedRecurring();
    await archiveCard(card.id);

    const user = userEvent.setup();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });

    expect(await screen.findByText('택시비')).toBeInTheDocument();
    expect(screen.getByText('카드 삭제됨')).toBeInTheDocument();
    expect(
      screen.getByText('삭제되었거나 보관된 카드는 완료 처리할 수 없습니다.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '택시비 완료' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '택시비 수정' }));
    const editDialog = await screen.findByRole('dialog', { name: '정기 결제 항목 수정' });
    expect(editDialog).toHaveTextContent(
      '기존에 연결된 카드가 삭제되어 다른 결제 카드를 선택해야 합니다.',
    );
    expect(within(editDialog).getByLabelText('결제 카드')).toHaveValue('');
    await user.click(within(editDialog).getByRole('button', { name: '취소' }));
  });

  it('항목 표시 순서를 위/아래 버튼으로 변경한다', async () => {
    await seedRecurring([
      { name: '택시비', amount: 80_000 },
      { name: '통신비', amount: 50_000 },
    ]);
    const user = userEvent.setup();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });

    const section = await screen.findByRole('region', { name: '정기 결제 항목 목록' });
    expect(within(section).getByRole('button', { name: '택시비 위로 이동' })).toBeDisabled();
    expect(within(section).getByRole('button', { name: '통신비 아래로 이동' })).toBeDisabled();

    await user.click(within(section).getByRole('button', { name: '통신비 위로 이동' }));

    await waitFor(async () => {
      expect((await listRecurringItems()).map((item) => item.name)).toEqual([
        '통신비',
        '택시비',
      ]);
    });
    await waitFor(() => {
      const rows = within(section).getAllByRole('listitem');
      expect(rows[0]).toHaveTextContent('통신비');
      expect(rows[1]).toHaveTextContent('택시비');
      expect(within(section).getByRole('button', { name: '통신비 위로 이동' })).toBeDisabled();
      expect(within(section).getByRole('button', { name: '택시비 아래로 이동' })).toBeDisabled();
    });
  });

  it('카드 상세에서 정기 결제 표시를 보여주고 연결된 내역 수정/삭제가 완료 상태에 반영된다', async () => {
    const { card, items } = await seedRecurring();
    const item = items[0];
    if (!item) throw new Error('항목 시드 실패');
    const completed = await completeRecurringItem({
      month: current,
      itemId: item.id,
      amount: 75_000,
    });

    const user = userEvent.setup();
    const view = renderApp(`/cards/${card.id}?month=${current}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'KB국민카드' }),
    ).toBeInTheDocument();

    const entries = screen.getByRole('region', { name: '사용 내역' });
    expect(within(entries).getByText('정기 결제')).toBeInTheDocument();
    expect(within(entries).getByText('택시비')).toBeInTheDocument();
    expect(within(entries).getByText('75,000원')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(within(summary).getByText('75,000원')).toBeInTheDocument();

    // 연결된 사용 내역 금액을 수정하면 완료 이력 금액도 함께 바뀐다.
    await user.click(within(entries).getByRole('button', { name: '75,000원 내역 수정' }));
    const editDialog = await screen.findByRole('dialog', { name: '사용금액 수정' });
    const amountInput = within(editDialog).getByLabelText('사용금액');
    await user.clear(amountInput);
    await user.type(amountInput, '70000');
    await user.click(within(editDialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByText('사용금액을 70,000원으로 수정했습니다.')).toBeInTheDocument();
    await waitFor(async () => {
      expect(await getRecurringCompletion(current, item.id)).toMatchObject({
        amount: 70_000,
        plannedAmount: 80_000,
      });
    });
    expect(within(entries).getByText('70,000원')).toBeInTheDocument();
    expect(within(entries).getByText('택시비')).toBeInTheDocument();
    expect(within(summary).getByText('70,000원')).toBeInTheDocument();
    expect((await db.entries.get(completed.entry.id))?.amount).toBe(70_000);

    // 카드 상세에서 연결된 내역을 삭제하면 해당 월의 완료 상태가 해제된다.
    await user.click(within(entries).getByRole('button', { name: '70,000원 내역 삭제' }));
    const deleteDialog = await screen.findByRole('dialog', { name: '사용 내역 삭제' });
    expect(deleteDialog).toHaveTextContent('정기 결제 완료 상태도 함께 해제됩니다.');
    await user.click(within(deleteDialog).getByRole('button', { name: '삭제' }));

    expect(await screen.findByText('사용 내역을 삭제했습니다.')).toBeInTheDocument();
    expect(await db.entries.count()).toBe(0);
    expect(await db.recurringCompletions.count()).toBe(0);

    view.unmount();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    expect(await screen.findByRole('button', { name: '택시비 완료' })).toBeEnabled();
    expect(screen.getByText('미완료', { selector: '.badge' })).toBeInTheDocument();
    const recurringSummary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(within(recurringSummary).getByText('0개')).toBeInTheDocument();
  });

  it('앱 복귀나 카드 목록 갱신으로 정기 결제 입력이 초기화되지 않는다', async () => {
    await seedRecurring();
    const user = userEvent.setup();
    renderApp('/recurring');
    await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' });
    await user.click(await screen.findByRole('button', { name: '항목 추가' }));
    const dialog = await screen.findByRole('dialog', { name: '정기 결제 항목 추가' });
    const name = within(dialog).getByLabelText('결제 항목명');
    const amount = within(dialog).getByLabelText('예정 결제금액');
    await user.type(name, '입력 중 항목');
    await user.type(amount, '12345');

    fireEvent.mouseDown(dialog.parentElement!);
    expect(dialog).toBeInTheDocument();
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(name).toHaveValue('입력 중 항목'));
    expect(amount).toHaveValue('12345');

    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    const discard = await screen.findByRole('dialog', { name: '입력 내용을 버릴까요?' });
    await user.click(within(discard).getByRole('button', { name: '취소' }));
    expect(await screen.findByRole('dialog', { name: '정기 결제 항목 추가' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    await user.click(within(await screen.findByRole('dialog', { name: '입력 내용을 버릴까요?' }))
      .getByRole('button', { name: '버리기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await listRecurringItems()).toHaveLength(1);
  });

  it('저장 중에는 중복 제출과 닫기를 막고 카드 배열이 바뀌어도 입력을 유지한다', async () => {
    const { card } = await seedRecurring([]);
    let resolveSubmit: (() => void) | undefined;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => { resolveSubmit = resolve; }));
    const cards = await listAllCards();
    const user = userEvent.setup();
    const view = render(
      <RecurringItemDialog
        open
        mode="create"
        initialItem={null}
        activeCards={cards}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: '정기 결제 항목 추가' });
    const name = within(dialog).getByLabelText('결제 항목명');
    const amount = within(dialog).getByLabelText('예정 결제금액');
    await user.type(name, '중복 방지');
    await user.type(amount, '10000');
    view.rerender(
      <RecurringItemDialog
        open
        mode="create"
        initialItem={null}
        activeCards={cards.map((item) => ({ ...item }))}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(name).toHaveValue('중복 방지');
    expect(amount).toHaveValue('10000');
    expect(within(dialog).getByLabelText('결제 카드')).toHaveValue(card.id);

    fireEvent.click(within(dialog).getByRole('button', { name: '추가' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '저장 중...' }));
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('dialog', { name: '정기 결제 항목 추가' })).toBeInTheDocument();
    resolveSubmit?.();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '추가' })).toBeEnabled());
    view.unmount();
  });
});
