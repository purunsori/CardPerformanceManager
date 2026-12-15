import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { resetAppDatabase } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

beforeEach(async () => {
  await resetAppDatabase();
});

describe('앱 전체 흐름', () => {
  it('카드 등록 → 상세 금액 입력 → 앱 재마운트(새로고침) 후에도 데이터가 유지된다', async () => {
    const user = userEvent.setup();
    const first = renderApp('/cards/new');

    await screen.findByRole('heading', { level: 1, name: '카드 추가' });
    await user.type(screen.getByLabelText('카드 이름'), '영속 카드');
    await user.type(screen.getByLabelText('할인율 (%)'), '15');
    await user.type(screen.getByLabelText('월 목표 실적 (원)'), '200000');
    await user.click(screen.getByRole('button', { name: '카드 추가' }));

    expect(await screen.findByRole('heading', { level: 1, name: '영속 카드' })).toBeInTheDocument();

    for (const digit of ['3', '0', '0', '0', '0']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(screen.getByRole('button', { name: '사용금액 추가' }));
    expect(await screen.findByText('30,000원 추가 완료')).toBeInTheDocument();

    // 새로고침과 동일한 효과: 앱을 완전히 내렸다가 다시 마운트한다.
    first.unmount();
    renderApp('/');

    const overall = await screen.findByRole('region', { name: '전체 실적 요약' });
    await waitFor(() => {
      expect(within(overall).getByText('30,000원')).toBeInTheDocument();
      expect(within(overall).getByText('170,000원')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: '영속 카드 상세 보기' })).toBeInTheDocument();
    expect(document.querySelector('main input, main textarea, main select')).toBeNull();
    expect(await db.entries.count()).toBe(1);
    expect(await db.cards.count()).toBe(1);
  });
});
