import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { seoulMonthKey } from '../domain/month';
import { resetAppDatabase, seedMonth } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

const current = seoulMonthKey();

beforeEach(async () => {
  await resetAppDatabase();
});

describe('카드 등록/수정 화면', () => {
  it('카드를 등록하면 상세 화면으로 이동하고 저장된다', async () => {
    const user = userEvent.setup();
    renderApp('/cards/new');

    await screen.findByRole('heading', { level: 1, name: '카드 추가' });
    await user.type(screen.getByLabelText('카드 이름'), '신규 카드');
    await user.click(screen.getByLabelText('선택'));
    const rateInput = screen.getByRole('spinbutton', { name: '할인율 (%)' });
    expect(rateInput).toHaveAttribute('inputmode', 'decimal');
    expect(rateInput).toHaveAttribute('step', '0.1');
    await user.type(rateInput, '1.55');
    await user.type(screen.getByLabelText('월 목표 실적 (원)'), '300000');
    await user.click(screen.getByRole('button', { name: '카드 추가' }));
    expect(screen.getByText(/소수점 첫째 자리까지/)).toBeInTheDocument();
    expect(await db.cards.count()).toBe(0);
    await user.clear(rateInput);
    await user.type(rateInput, '1.5');
    await user.click(screen.getByRole('button', { name: '카드 추가' }));

    expect(await screen.findByRole('heading', { level: 1, name: '신규 카드' })).toBeInTheDocument();
    expect(screen.getByText('할인율 1.5%')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '사용금액 추가' })).toBeInTheDocument();

    const cards = await db.cards.toArray();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      name: '신규 카드',
      rate: 1.5,
      target: 300_000,
      category: 'optional',
      archivedAt: null,
    });

    const snapshots = await db.monthlyCards.toArray();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ month: current, rate: 1.5, target: 300_000, category: 'optional' });
  });

  it('필수 항목이 비어 있으면 오류를 표시하고 저장하지 않는다', async () => {
    const user = userEvent.setup();
    renderApp('/cards/new');

    await screen.findByRole('heading', { level: 1, name: '카드 추가' });
    await user.click(screen.getByRole('button', { name: '카드 추가' }));

    expect(screen.getByText('카드 이름을 입력해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('할인율을 입력해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('금액을 입력해 주세요.')).toBeInTheDocument();
    expect(await db.cards.count()).toBe(0);
  });

  it('카드 설정을 수정하면 현재 월 스냅샷과 기본 설정이 갱신된다', async () => {
    const { cards } = await seedMonth({
      month: current,
      cards: [{ name: '수정 카드', target: 100_000, rate: 2.5 }],
    });
    const card = cards[0]!;
    const user = userEvent.setup();

    renderApp(`/cards/${card.id}/edit`);
    expect(await screen.findByRole('heading', { level: 1, name: '카드 설정' })).toBeInTheDocument();

    const targetInput = await screen.findByLabelText('월 목표 실적 (원)');
    await user.clear(targetInput);
    await user.type(targetInput, '250000');
    const rateInput = screen.getByRole('spinbutton', { name: '할인율 (%)' });
    expect(rateInput).toHaveValue(2.5);
    await user.clear(rateInput);
    await user.type(rateInput, '3.7');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('heading', { level: 1, name: '수정 카드' })).toBeInTheDocument();
    const stored = await db.cards.get(card.id);
    expect(stored).toMatchObject({ target: 250_000, rate: 3.7 });
    const snapshot = await db.monthlyCards.get([current, card.id]);
    expect(snapshot).toMatchObject({ target: 250_000, rate: 3.7 });
  });

  it('카드 삭제는 확인 후 보관 처리하고 사용 내역은 보존한다', async () => {
    const { cards } = await seedMonth({
      month: current,
      cards: [{ name: '삭제 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 30_000 }],
    });
    const card = cards[0]!;
    const user = userEvent.setup();

    renderApp(`/cards/${card.id}/edit`);
    await screen.findByRole('heading', { level: 1, name: '카드 설정' });
    await user.click(await screen.findByRole('button', { name: '카드 삭제' }));

    const dialog = await screen.findByRole('dialog', { name: '카드를 삭제할까요?' });
    expect(dialog).toHaveTextContent('이번 달과 지난 달 기록, 사용 내역은 그대로 보존됩니다.');
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(await screen.findByRole('link', { name: '삭제 카드 상세 보기' })).toBeInTheDocument();
    const stored = await db.cards.get(card.id);
    expect(stored?.archivedAt).not.toBeNull();
    expect(await db.entries.count()).toBe(1);
    expect(await db.monthlyCards.get([current, card.id])).toBeDefined();
  });

  it('메인 화면이 아니라 상세 화면에서 금액을 입력하도록 안내한다', async () => {
    renderApp('/cards/new');
    expect(
      await screen.findByText(/사용금액은 메인 화면이 아닌/, { exact: false }),
    ).toBeInTheDocument();
  });
});
