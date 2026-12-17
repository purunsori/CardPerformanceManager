import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { archiveCard } from '../db/cardsRepo';
import { db } from '../db/db';
import { addEntry } from '../db/entriesRepo';
import { writeActiveMonth } from '../db/metaRepo';
import { ensureMonth } from '../db/monthsRepo';
import { addMonths, seoulMonthKey } from '../domain/month';
import type { Category } from '../domain/types';
import { resetAppDatabase, seedMonth } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

// 실제 구현은 그대로 두고, 실패 경로 테스트에서만 개별 호출을 대체한다.
vi.mock('../db/entriesRepo', { spy: true });

const current = seoulMonthKey();
const previous = addMonths(current, -1);

async function setupCard(amounts: number[] = [], month = current, category: Category = 'required') {
  const seeded = await seedMonth({
    month,
    cards: [{ name: '테스트 카드', target: 100_000, rate: 5, category }],
    entries: amounts.map((amount) => ({ cardIndex: 0, amount })),
  });
  const card = seeded.cards[0];
  if (!card) throw new Error('카드 시드 실패');
  renderApp(`/cards/${card.id}?month=${month}`);
  expect(await screen.findByRole('heading', { level: 1, name: '테스트 카드' })).toBeInTheDocument();
  return card;
}

beforeEach(async () => {
  await resetAppDatabase();
});

describe('카드 상세 화면', () => {
  it('숫자 키패드로 금액을 입력해 등록하고 같은 화면에서 결과를 갱신한다', async () => {
    await setupCard();
    const user = userEvent.setup();

    for (const digit of ['1', '0', '0', '0', '0']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    expect(screen.getByLabelText('사용금액')).toHaveValue('10,000');
    expect(screen.getByLabelText('사용금액')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('사용금액')).toHaveAttribute('inputmode', 'none');
    expect(screen.queryByText('사용금액', { exact: true })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));

    expect(await screen.findByText('10,000원 추가 완료')).toBeInTheDocument();
    // 등록 후 같은 화면 유지 + 입력 초기화
    expect(screen.getByRole('heading', { level: 1, name: '테스트 카드' })).toBeInTheDocument();
    expect(screen.getByLabelText('사용금액')).toHaveValue('');

    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(await within(summary).findByText('10,000원')).toBeInTheDocument();
    expect(within(summary).getByText('90,000원')).toBeInTheDocument();

    const entries = screen.getByRole('region', { name: '사용 내역' });
    expect(await within(entries).findByText('10,000원')).toBeInTheDocument();
    expect(within(entries).getByText('1건')).toBeInTheDocument();

    expect(await db.entries.count()).toBe(1);
    const stored = await db.entries.toArray();
    expect(stored[0]).toMatchObject({ cardId: (await db.cards.toArray())[0]?.id, amount: 10_000 });
    expect(stored[0]?.createdAt).toBeTruthy();
    expect(stored[0]?.updatedAt).toBe(stored[0]?.createdAt);
  });

  it('빠른 금액 버튼(+1/3/5/10만원)으로 금액을 더한다', async () => {
    await setupCard();
    const user = userEvent.setup();
    const input = screen.getByLabelText('사용금액');

    await user.click(screen.getByRole('button', { name: '+1만원 더하기' }));
    expect(input).toHaveValue('10,000');
    await user.click(screen.getByRole('button', { name: '+3만원 더하기' }));
    expect(input).toHaveValue('40,000');
    await user.click(screen.getByRole('button', { name: '+5만원 더하기' }));
    expect(input).toHaveValue('90,000');
    await user.click(screen.getByRole('button', { name: '+10만원 더하기' }));
    expect(input).toHaveValue('190,000');

    // 한 글자 지우기
    await user.click(screen.getByRole('button', { name: '한 글자 지우기' }));
    expect(input).toHaveValue('19,000');

    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));
    expect(await screen.findByText('19,000원 추가 완료')).toBeInTheDocument();
  });

  it('금액이 비어 있으면 추가 버튼이 비활성화된다', async () => {
    await setupCard();
    expect(screen.getByRole('button', { name: '사용금액 추가' })).toBeDisabled();
  });

  it('카드 상세 입력창에서만 물리 키보드 숫자·Backspace·Delete를 처리한다', async () => {
    await setupCard();
    const input = screen.getByLabelText('사용금액');

    fireEvent.keyDown(input, { key: '1' });
    fireEvent.keyDown(input, { key: '2' });
    fireEvent.keyDown(input, { key: '3' });
    fireEvent.keyDown(input, { key: '4' });
    expect(input).toHaveValue('1,234');

    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(input).toHaveValue('123');
    fireEvent.keyDown(input, { key: 'Delete' });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAttribute('inputmode', 'none');
  });

  it('연속 클릭해도 한 번만 저장된다(중복 제출 방지)', async () => {
    await setupCard();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '5' }));
    const addButton = screen.getByRole('button', { name: '사용금액 추가' });
    fireEvent.click(addButton);
    fireEvent.click(addButton);

    await waitFor(async () => {
      expect(await db.entries.count()).toBe(1);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '사용금액 추가' })).toBeDisabled();
    });
    expect(await db.entries.count()).toBe(1);
  });

  it('내역을 수정하면 금액과 누적이 갱신되고 수정 시각이 저장된다', async () => {
    await setupCard([10_000]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '10,000원 내역 수정' }));
    const dialog = await screen.findByRole('dialog', { name: '사용금액 수정' });
    const input = within(dialog).getByLabelText('사용금액');
    await user.clear(input);
    await user.type(input, '25000');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByText('사용금액을 25,000원으로 수정했습니다.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const entries = await db.entries.toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.amount).toBe(25_000);
    expect(entries[0]?.updatedAt).not.toBe(entries[0]?.createdAt);

    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(within(summary).getByText('25,000원')).toBeInTheDocument();
    expect(within(summary).getByText('75,000원')).toBeInTheDocument();
  });

  it('삭제는 확인 후 처리하고 취소하면 유지된다', async () => {
    await setupCard([10_000]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '10,000원 내역 삭제' }));
    let dialog = await screen.findByRole('dialog', { name: '사용 내역 삭제' });
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.entries.count()).toBe(1);

    await user.click(screen.getByRole('button', { name: '10,000원 내역 삭제' }));
    dialog = await screen.findByRole('dialog', { name: '사용 내역 삭제' });
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(await screen.findByText('사용 내역을 삭제했습니다.')).toBeInTheDocument();
    expect(await screen.findByText('아직 입력된 사용금액이 없습니다.')).toBeInTheDocument();
    expect(await db.entries.count()).toBe(0);
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    // 목표 100,000원이 다시 누적으로 표시되고 잔액도 100,000원이다.
    await waitFor(() => {
      expect(within(summary).getAllByText('100,000원')).toHaveLength(2);
    });
  });

  it('지난 달 상세에서도 사용금액을 등록·수정·삭제할 수 있고 다른 월은 바뀌지 않는다', async () => {
    const seeded = await seedMonth({
      month: previous,
      cards: [{ name: '테스트 카드', target: 100_000, rate: 5 }],
      entries: [{ cardIndex: 0, amount: 40_000 }],
    });
    const card = seeded.cards[0];
    if (!card) throw new Error('카드 시드 실패');
    // 현재 달 기록을 준비해 과거 월 수정이 다른 월에 영향을 주지 않는지 확인한다.
    await writeActiveMonth(current, db);
    await ensureMonth(current, { source: 'auto' }, db);
    renderApp(`/cards/${card.id}?month=${previous}`);
    expect(await screen.findByRole('heading', { level: 1, name: '테스트 카드' })).toBeInTheDocument();

    const user = userEvent.setup();

    // 과거 월에서도 입력과 내역 수정/삭제가 가능하다. 카드 설정 수정은 현재 작업 월에서만 가능하다.
    expect(screen.getByLabelText('사용금액')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '카드 설정 수정' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '40,000원 내역 수정' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '40,000원 내역 삭제' })).toBeInTheDocument();
    const entries = screen.getByRole('region', { name: '사용 내역' });
    expect(within(entries).getByText('40,000원')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(within(summary).getByText('40,000원')).toBeInTheDocument();
    expect(within(summary).getByText('60,000원')).toBeInTheDocument();

    // 등록
    for (const digit of '10000') {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));
    expect(await screen.findByText('10,000원 추가 완료')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(summary).getAllByText('50,000원')).toHaveLength(2);
    });

    // 수정
    await user.click(await screen.findByRole('button', { name: '10,000원 내역 수정' }));
    const dialog = await screen.findByRole('dialog', { name: '사용금액 수정' });
    const editInput = within(dialog).getByLabelText('사용금액');
    await user.clear(editInput);
    await user.type(editInput, '20000');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('사용금액을 20,000원으로 수정했습니다.')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(summary).getByText('60,000원')).toBeInTheDocument();
      expect(within(summary).getByText('40,000원')).toBeInTheDocument();
    });

    // 삭제
    await user.click(await screen.findByRole('button', { name: '40,000원 내역 삭제' }));
    const deleteDialog = await screen.findByRole('dialog', { name: '사용 내역 삭제' });
    await user.click(within(deleteDialog).getByRole('button', { name: '삭제' }));
    expect(await screen.findByText('사용 내역을 삭제했습니다.')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(summary).getByText('20,000원')).toBeInTheDocument();
      expect(within(summary).getByText('80,000원')).toBeInTheDocument();
    });

    // 과거 월 내역만 바뀌고 현재 달 내역·카드 설정은 그대로다.
    const previousEntries = await db.entries.where('month').equals(previous).toArray();
    expect(previousEntries.map((entry) => entry.amount)).toEqual([20_000]);
    expect(await db.entries.where('month').equals(current).count()).toBe(0);
    expect(await db.monthlyCards.get([current, card.id])).toMatchObject({
      target: 100_000,
      name: '테스트 카드',
    });
  });

  it('필수 카드는 파랑 색상 체계를 적용하고 완료 배지는 초록으로 표시한다', async () => {
    await setupCard([100_000], current, 'required');
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(summary).toHaveClass('bg-[#DBEAFE]', 'dark:bg-[#193B70]', 'border-l-[6px]', 'border-l-blue-700');
    expect(summary.querySelector('.bg-emerald-700')).not.toBeNull();
    expect(within(summary).getByText('목표 달성')).toHaveClass('bg-emerald-100');
  });

  it('선택 카드는 주황 색상 체계를 적용한다', async () => {
    await setupCard([10_000], current, 'optional');
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(summary).toHaveClass('bg-orange-100', 'border-l-[6px]', 'border-l-orange-700');
    expect(summary.querySelector('.bg-orange-700')).not.toBeNull();
    expect(within(summary).queryByText('목표 달성')).not.toBeInTheDocument();
  });

  it('목표 달성 후 모든 내역을 삭제하면 완료가 해제된다', async () => {
    await setupCard([100_000]);
    const user = userEvent.setup();

    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(await within(summary).findByText('목표 달성')).toBeInTheDocument();
    expect(within(summary).getByText('100%')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: '100,000원 내역 삭제' }));
    const dialog = await screen.findByRole('dialog', { name: '사용 내역 삭제' });
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));

    await waitFor(() => {
      expect(within(summary).queryByText('목표 달성')).not.toBeInTheDocument();
    });
    expect(within(summary).getAllByText('100,000원')).toHaveLength(2);
  });

  it('저장 실패 시 오류를 표시하고 입력을 유지하며 재시도할 수 있다', async () => {
    await setupCard();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '5' }));
    vi.mocked(addEntry).mockRejectedValueOnce(new Error('저장소에 기록하지 못했습니다.'));

    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('저장소에 기록하지 못했습니다.');
    expect(screen.getByLabelText('사용금액')).toHaveValue('5');
    expect(await db.entries.count()).toBe(0);

    // 실패 후에도 다시 저장할 수 있다.
    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));
    expect(await screen.findByText('5원 추가 완료')).toBeInTheDocument();
    expect(await db.entries.count()).toBe(1);
  });

  it('목표 직전 금액은 99%로 표시하고 완료로 표시하지 않는다', async () => {
    await setupCard([99_999]);
    const summary = screen.getByRole('region', { name: '카드 실적 요약' });
    expect(within(summary).getByText('99%')).toBeInTheDocument();
    expect(within(summary).queryByText('목표 달성')).not.toBeInTheDocument();
  });

  it('진입 시 대상 월을 고정해 앱 복귀 후에도 입력 월이 바뀌지 않는다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '월 고정 카드', target: 100_000 }],
    });
    const card = seeded.cards[0]!;
    const user = userEvent.setup();
    renderApp(`/cards/${card.id}`);
    expect(await screen.findByText(new RegExp(`입력 대상 월:.*${current}`))).toBeInTheDocument();

    await writeActiveMonth(addMonths(current, 1), db);
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByLabelText('사용금액');
    for (const digit of '1000') {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));

    expect(await screen.findByText('1,000원 추가 완료')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`입력 대상 월:.*${current}`))).toBeInTheDocument();
    expect((await db.entries.toArray())[0]).toMatchObject({ month: current, amount: 1_000 });
  });

  it('보관된 카드의 기존 내역은 조회·수정·삭제할 수 있지만 새 내역은 표시하지 않는다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '보관 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 10_000 }],
    });
    const card = seeded.cards[0]!;
    await archiveCard(card.id);
    const user = userEvent.setup();
    renderApp(`/cards/${card.id}?month=${current}`);

    expect(await screen.findByText(/보관된 카드입니다\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '사용금액 추가' })).not.toBeInTheDocument();
    const entries = screen.getByRole('region', { name: '사용 내역' });
    expect(within(entries).getByText('10,000원')).toBeInTheDocument();

    await user.click(within(entries).getByRole('button', { name: '10,000원 내역 수정' }));
    const edit = await screen.findByRole('dialog', { name: '사용금액 수정' });
    const amount = within(edit).getByLabelText('사용금액');
    await user.clear(amount);
    await user.type(amount, '20000');
    await user.click(within(edit).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('사용금액을 20,000원으로 수정했습니다.')).toBeInTheDocument();

    await user.click(await within(entries).findByRole('button', { name: '20,000원 내역 삭제' }));
    await user.click(within(await screen.findByRole('dialog', { name: '사용 내역 삭제' }))
      .getByRole('button', { name: '삭제' }));
    expect(await screen.findByText('사용 내역을 삭제했습니다.')).toBeInTheDocument();
    expect(await db.entries.count()).toBe(0);
  });

  it('구버전 스냅샷이 없는 기존 내역도 카드 상세에서 복구해 표시한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '복구 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 30_000 }],
    });
    const card = seeded.cards[0]!;
    await db.monthlyCards.delete([current, card.id]);
    renderApp(`/cards/${card.id}?month=${current}`);

    const entries = await screen.findByRole('region', { name: '사용 내역' });
    expect(within(entries).getByText('30,000원')).toBeInTheDocument();
    expect(within(entries).getByRole('button', { name: '30,000원 내역 수정' })).toBeInTheDocument();
  });
});
