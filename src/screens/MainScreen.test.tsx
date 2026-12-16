import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { writeActiveMonth } from '../db/metaRepo';
import { completeRecurringItem, createRecurringItem } from '../db/recurringRepo';
import { ensureMonth } from '../db/monthsRepo';
import { addMonths, monthLabel, seoulMonthKey } from '../domain/month';
import { resetAppDatabase, seedMonth } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

const current = seoulMonthKey();
const previous = addMonths(current, -1);

beforeEach(async () => {
  await resetAppDatabase();
});

describe('메인 화면', () => {
  it('전체/분류별 집계와 카드 목록을 표시하고 사용금액 입력 요소가 없다', async () => {
    await seedMonth({
      month: current,
      cards: [
        { name: '신한 카드', target: 100_000 },
        { name: '삼성 카드', target: 50_000, category: 'optional', rate: 5 },
      ],
      entries: [{ cardIndex: 0, amount: 120_000 }],
    });

    renderApp('/');

    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(current) }),
    ).toBeInTheDocument();

    // 메인 화면에는 사용금액 입력 기능이 없어야 한다.
    expect(document.querySelector('input, textarea, select')).toBeNull();
    expect(screen.queryByText('사용금액 입력')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /사용금액/ })).not.toBeInTheDocument();

    const overall = await screen.findByRole('region', { name: '전체 실적 요약' });
    expect(within(overall).getByText('단위: 원')).toBeInTheDocument();
    expect(within(overall).getByText('150,000')).toBeInTheDocument();
    expect(within(overall).getByText('120,000')).toBeInTheDocument();
    // 초과 카드(20,000원 초과)와 미달 카드(50,000원 잔액)를 상쇄하지 않는다.
    expect(within(overall).getByText('50,000')).toBeInTheDocument();
    expect(overall).toHaveTextContent('완료 1/2장');

    const required = screen.getByRole('region', { name: '필수 분류 요약' });
    expect(required).toHaveTextContent('완료 1/1');
    expect(within(required).getByText('100,000원')).toBeInTheDocument();
    expect(within(required).getByText('120,000원')).toBeInTheDocument();
    expect(within(required).getByText('0원')).toBeInTheDocument();

    const optional = screen.getByRole('region', { name: '선택 분류 요약' });
    expect(optional).toHaveTextContent('완료 0/1');
    // 목표 50,000원, 잔액 50,000원
    expect(within(optional).getAllByText('50,000원')).toHaveLength(2);
    expect(within(optional).getByText('0원')).toBeInTheDocument();

    const cardLink = screen.getByRole('link', { name: '신한 카드 상세 보기' });
    expect(cardLink).toBeInTheDocument();
    expect(within(cardLink).getByText('완료')).toBeInTheDocument();
    expect(screen.getByText(/할인율 5%/)).toBeInTheDocument();
    expect(screen.queryByText('지난 달 기록은 조회만 가능합니다.')).not.toBeInTheDocument();
  });

  it('카드 타일 전체를 누르면 상세 화면으로 이동한다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '신한 카드', target: 100_000 }],
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.click(await screen.findByRole('link', { name: '신한 카드 상세 보기' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: '신한 카드' }),
    ).toBeInTheDocument();
    expect(screen.getByText('사용금액 입력')).toBeInTheDocument();

    // 뒤로 가기로 메인 화면에 돌아온다.
    await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(current) }),
    ).toBeInTheDocument();
  });

  it('이전 달과 다음 달로 이동하고 이번 달로 즉시 돌아갈 수 있다', async () => {
    await seedMonth({
      month: previous,
      cards: [{ name: '과거 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 40_000 }],
    });
    await writeActiveMonth(current, db);
    await ensureMonth(current, { source: 'auto' }, db);

    const user = userEvent.setup();
    renderApp(`/?month=${previous}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(previous) }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: '과거 카드 상세 보기' })).toBeInTheDocument();

    const overall = await screen.findByRole('region', { name: '전체 실적 요약' });
    expect(within(overall).getByText('40,000')).toBeInTheDocument();
    expect(within(overall).getByText('60,000')).toBeInTheDocument();

    // 과거 월 안내와 현재 달 복귀 버튼이 표시된다.
    expect(screen.getByText(`${monthLabel(previous)} 기록을 보고 있습니다.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이전 달' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '다음 달' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '다음 달' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(current) }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '이번 달' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이전 달' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(previous) }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이번 달' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(current) }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '이번 달' })).not.toBeInTheDocument();
  });

  it('필수는 파랑, 선택은 주황, 완료는 초록 배지로 구분한다', async () => {
    await seedMonth({
      month: current,
      cards: [
        { name: '필수 카드', target: 100_000, category: 'required' },
        { name: '선택 카드', target: 100_000, category: 'optional' },
      ],
      entries: [{ cardIndex: 0, amount: 100_000 }],
    });

    renderApp('/');

    const requiredLink = await screen.findByRole('link', { name: '필수 카드 상세 보기' });
    expect(requiredLink).toHaveClass('bg-[#DBEAFE]', 'dark:bg-[#193B70]', 'border-l-[6px]', 'border-l-blue-700');
    expect(requiredLink.querySelector('.bg-emerald-700')).not.toBeNull();
    expect(within(requiredLink).getByText('완료')).toHaveClass('bg-emerald-100');

    const optionalLink = screen.getByRole('link', { name: '선택 카드 상세 보기' });
    expect(optionalLink).toHaveClass('bg-orange-100', 'border-l-[6px]', 'border-l-orange-700');
    expect(optionalLink.querySelector('.bg-orange-700')).not.toBeNull();
    expect(within(optionalLink).queryByText('완료')).not.toBeInTheDocument();

    expect(screen.getByRole('region', { name: '필수 분류 요약' })).toHaveClass('bg-[#DBEAFE]', 'border-l-blue-700');
    expect(screen.getByRole('region', { name: '선택 분류 요약' })).toHaveClass('bg-orange-100', 'border-l-orange-700');
  });

  it('미완료 예정 금액이 잔액보다 적으면 빨간색으로 표시한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '예정 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 20_000 }],
    });
    const card = seeded.cards[0]!;
    await createRecurringItem({ cardId: card.id, name: '택시비', amount: 50_000 });

    renderApp('/');
    const tile = await screen.findByRole('link', { name: '예정 카드 상세 보기' });
    const scheduled = within(tile).getByText('예정 50,000원');
    expect(scheduled).toHaveClass('text-red-700');
    expect(scheduled.querySelector('svg')).not.toBeNull();
  });

  it('예정 금액이 잔액과 같으면 초록색으로 표시한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '예정 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 20_000 }],
    });
    const card = seeded.cards[0]!;
    await createRecurringItem({ cardId: card.id, name: '택시비', amount: 80_000 });

    renderApp('/');
    const tile = await screen.findByRole('link', { name: '예정 카드 상세 보기' });
    const scheduled = within(tile).getByText('예정 80,000원');
    expect(scheduled).toHaveClass('text-green-800');
    expect(scheduled.querySelector('svg')).not.toBeNull();
  });

  it('목표를 달성하면 예정 금액을 회색으로 아이콘 없이 표시한다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '예정 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 100_000 }],
    });
    const card = seeded.cards[0]!;
    await createRecurringItem({ cardId: card.id, name: '택시비', amount: 50_000 });

    renderApp('/');
    const tile = await screen.findByRole('link', { name: '예정 카드 상세 보기' });
    const scheduled = within(tile).getByText('예정 50,000원');
    expect(scheduled).toHaveClass('text-slate-600');
    expect(scheduled.querySelector('svg')).toBeNull();
  });

  it('정기 결제를 완료하면 예정 금액 표시가 사라진다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [{ name: '예정 카드', target: 100_000 }],
    });
    const card = seeded.cards[0]!;
    const item = await createRecurringItem({ cardId: card.id, name: '택시비', amount: 80_000 });
    await completeRecurringItem({ month: current, itemId: item.id, amount: 80_000 });

    renderApp('/');
    const tile = await screen.findByRole('link', { name: '예정 카드 상세 보기' });
    expect(within(tile).queryByText(/예정 [0-9,]+원/)).not.toBeInTheDocument();
  });

  it('예정 금액을 누르면 해당 카드의 미완료 정기 결제만 표시하고 해제할 수 있다', async () => {
    const seeded = await seedMonth({
      month: current,
      cards: [
        { name: '첫째 카드', target: 100_000 },
        { name: '둘째 카드', target: 100_000 },
      ],
      entries: [{ cardIndex: 0, amount: 20_000 }],
    });
    const first = seeded.cards[0]!;
    const second = seeded.cards[1]!;
    const taxi = await createRecurringItem({ cardId: first.id, name: '택시비', amount: 50_000 });
    const phone = await createRecurringItem({ cardId: first.id, name: '통신비', amount: 30_000 });
    await completeRecurringItem({ month: current, itemId: phone.id, amount: 30_000 });
    await createRecurringItem({ cardId: second.id, name: '정기비', amount: 40_000 });
    expect(taxi.name).toBe('택시비');

    const user = userEvent.setup();
    renderApp('/');
    const tile = await screen.findByRole('link', { name: '첫째 카드 상세 보기' });
    await user.click(within(tile).getByRole('link', { name: /미완료 정기 결제 예정/ }));

    expect(
      await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' }),
    ).toBeInTheDocument();
    // 자동 필터가 적용되지만 필터 영역은 접혀 있고, 조건·결과는 제목 아래에 표시된다.
    const listSection = screen.getByRole('region', { name: '정기 결제 항목 목록' });
    expect(screen.queryByRole('region', { name: '필터' })).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: '필터 펼치기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveClass('text-indigo-600');
    expect(within(listSection).getByText('첫째 카드 · 미완료')).toBeInTheDocument();
    expect(listSection).toHaveTextContent('조회 결과 1건 / 합계 50,000원');
    // 월별 전체 요약은 필터와 무관하게 전체 항목을 기준으로 유지된다.
    const summary = screen.getByRole('region', { name: '정기 결제 요약' });
    expect(summary).toHaveTextContent('전체 예정 금액120,000원');
    expect(summary).toHaveTextContent('완료 금액30,000원');
    expect(screen.getByText('택시비')).toBeInTheDocument();
    expect(screen.queryByText('통신비')).not.toBeInTheDocument();
    expect(screen.queryByText('정기비')).not.toBeInTheDocument();

    // 펼치면 자동 적용된 카드·미완료 조건을 확인할 수 있다.
    await user.click(toggle);
    const filterRegion = screen.getByRole('region', { name: '필터' });
    expect(within(filterRegion).getByLabelText('카드')).toHaveValue(first.id);
    expect(within(filterRegion).getByRole('button', { name: '미완료' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 접어도 조건은 유지된다.
    await user.click(within(filterRegion).getByRole('button', { name: '접기' }));
    expect(screen.queryByRole('region', { name: '필터' })).not.toBeInTheDocument();
    expect(within(listSection).getByText('첫째 카드 · 미완료')).toBeInTheDocument();
    expect(screen.queryByText('통신비')).not.toBeInTheDocument();

    // 제목 아래 필터 해제로 전체 카드·전체 상태로 복원한다.
    await user.click(within(listSection).getByRole('button', { name: '필터 해제' }));
    expect(await screen.findByText('통신비')).toBeInTheDocument();
    expect(screen.getByText('정기비')).toBeInTheDocument();
    expect(within(listSection).queryByText('첫째 카드 · 미완료')).not.toBeInTheDocument();
    expect(listSection).toHaveTextContent('조회 결과 3건 / 합계 120,000원');
    expect(screen.getByRole('button', { name: '필터 펼치기' })).not.toHaveClass('text-indigo-600');

    await user.click(screen.getByRole('button', { name: '필터 펼치기' }));
    const reopened = screen.getByRole('region', { name: '필터' });
    expect(within(reopened).getByLabelText('카드')).toHaveValue('');
    expect(within(reopened).getByRole('button', { name: '전체' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(reopened).getByRole('button', { name: '초기화' }));
    expect(within(reopened).getByLabelText('카드')).toHaveValue('');
  });

  it('과거 월에서 예정 금액으로 진입한 뒤 필터를 변경해도 뒤로 가기로 해당 월 메인에 돌아온다', async () => {
    const seeded = await seedMonth({
      month: previous,
      cards: [{ name: '과거 예정 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 20_000 }],
    });
    await writeActiveMonth(current, db);
    await ensureMonth(current, { source: 'auto' }, db);
    const card = seeded.cards[0]!;
    await createRecurringItem({ cardId: card.id, name: '택시비', amount: 50_000 });

    const user = userEvent.setup();
    renderApp(`/?month=${previous}`);
    const tile = await screen.findByRole('link', { name: '과거 예정 카드 상세 보기' });
    await user.click(within(tile).getByRole('link', { name: /미완료 정기 결제 예정/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: '정기 결제 항목' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(`${monthLabel(previous)} 기준`)).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: '필터 펼치기' }));
    const filterRegion = screen.getByRole('region', { name: '필터' });
    await user.click(within(filterRegion).getByRole('button', { name: '전체' }));
    await user.click(within(filterRegion).getByRole('button', { name: '완료' }));
    await user.click(within(filterRegion).getByRole('button', { name: '접기' }));

    await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      monthLabel(previous),
    );
    expect(screen.getByRole('link', { name: '과거 예정 카드 상세 보기' })).toBeInTheDocument();
  });

  it('카드가 없으면 빈 상태 안내와 카드 추가 버튼을 보여준다', async () => {
    renderApp('/');

    expect(await screen.findByText('이 달에 표시할 카드가 없습니다')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /카드 추가/ }).length).toBeGreaterThan(0);
  });
});
