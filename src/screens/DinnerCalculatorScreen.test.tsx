import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { readDinnerSettings, saveDinnerChanges } from '../db/dinnerRepo';
import { resetAppDatabase } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

beforeEach(resetAppDatabase);

it('설정의 부가 기능에서 계산기를 열고 돌아와도 기본 금액이 유지된다', async () => {
  const user = userEvent.setup();
  const view = renderApp('/');
  expect(await screen.findByRole('link', { name: '정기 결제 항목' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '팀 저녁식대 계산기' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: '설정' }));
  const extras = await screen.findByRole('region', { name: '부가 기능' });
  const calculator = within(extras).getByRole('link', { name: '팀 저녁식대 계산기' });
  expect(calculator).toHaveAttribute('href', '/dinner-calculator');
  await user.click(calculator);
  const mealPrice = await screen.findByRole('textbox', { name: '1인당 저녁식대' });
  const fund = screen.getByRole('textbox', { name: '팀비' });
  const members = screen.getByRole('textbox', { name: '팀원' });
  const results = screen.getByRole('region', { name: '계산 결과' });
  expect(mealPrice).toHaveValue('0');
  expect(fund).toHaveValue('0');
  expect(screen.getByRole('button', { name: '외주 인원 줄이기' })).toBeDisabled();

  fireEvent.change(mealPrice, { target: { value: '12000' } });
  fireEvent.change(fund, { target: { value: '100000' } });
  fireEvent.change(members, { target: { value: '14' } });
  await user.click(screen.getByRole('button', { name: '그룹장 인원 늘리기' }));
  fireEvent.change(screen.getByRole('textbox', { name: '외주' }), { target: { value: '4' } });
  await user.click(screen.getByRole('button', { name: '외주 인원 줄이기' }));
  expect(within(results).getByText('총 저녁 회식 금액: 316,000원')).toBeInTheDocument();

  fireEvent.change(members, { target: { value: '-2' } });
  expect(members).toHaveValue('14');
  expect(members).toHaveAttribute('aria-invalid', 'true');
  expect(within(results).getByText('총 저녁 회식 금액: 316,000원')).toBeInTheDocument();
  await waitFor(async () => expect(await readDinnerSettings()).toMatchObject({
    mealPrice: 12_000, teamFund: 100_000, teamMembers: 14, groupLeaders: 1, contractors: 3,
  }));

  await user.click(screen.getByRole('button', { name: '인원수 초기화' }));
  expect(members).toHaveValue('0');
  expect(within(results).getByText('총 저녁 회식 금액: 100,000원')).toBeInTheDocument();
  await waitFor(async () => expect(await readDinnerSettings()).toMatchObject({
    mealPrice: 12_000, teamFund: 100_000, teamMembers: 0, groupLeaders: 0, contractors: 0,
  }));
  await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(await screen.findByRole('heading', { name: '설정', level: 1 })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(await screen.findByRole('link', { name: '설정' })).toBeInTheDocument();
  view.unmount();

  renderApp('/dinner-calculator');
  expect(await screen.findByRole('textbox', { name: '1인당 저녁식대' })).toHaveValue('12000');
  expect(screen.getByRole('textbox', { name: '팀비' })).toHaveValue('100000');
  expect(screen.getByRole('textbox', { name: '그룹장' })).toHaveValue('0');
  await user.click(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(await screen.findByRole('heading', { name: '설정', level: 1 })).toBeInTheDocument();
});

it('보고용 텍스트를 복사하고 복사가 차단되면 직접 선택할 수 있다', async () => {
  const user = userEvent.setup();
  await saveDinnerChanges({
    mealPrice: 12_000, teamFund: 100_000, teamMembers: 14, groupLeaders: 1, contractors: 3,
  });
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce(undefined);
  try {
    renderApp('/dinner-calculator');
    const button = await screen.findByRole('button', { name: '보고용 텍스트 복사' });
    const expected =
      '총 18명 (21.6) / 팀원 14명 (16.8) + 그룹장 1명 (1.2) + 외주 3명 (3.6)\n' +
      '금액 단위: 만원\n\n총 저녁 회식 금액: 316,000원\n' +
      '= 팀비 100,000원 + 총 저녁식대 216,000원';
    await user.click(button);
    expect(writeText).toHaveBeenCalledWith(expected);
    expect(await screen.findByText('보고용 텍스트를 복사했습니다.')).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error('클립보드 권한 없음'));
    await user.click(button);
    expect(await screen.findByRole('textbox', { name: /자동 복사가 차단/ })).toHaveValue(expected);
  } finally {
    writeText.mockRestore();
  }
});

it('자동 저장 실패 시 계산 결과를 유지하고 재시도할 수 있다', async () => {
  const user = userEvent.setup();
  const put = vi.spyOn(db.dinnerCalculator, 'put').mockRejectedValueOnce(new Error('저장 오류'));
  try {
    renderApp('/dinner-calculator');
    const fund = await screen.findByRole('textbox', { name: '팀비' });
    fireEvent.change(fund, { target: { value: '100000' } });
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('입력값을 저장하지 못했습니다');
    expect(screen.getByText('총 저녁 회식 금액: 100,000원')).toBeInTheDocument();
    expect((await readDinnerSettings()).teamFund).toBe(0);

    await user.click(within(error).getByRole('button', { name: '다시 시도' }));
    await waitFor(async () => expect((await readDinnerSettings()).teamFund).toBe(100_000));
    expect(await screen.findByText('입력값 자동 저장')).toBeInTheDocument();
  } finally {
    put.mockRestore();
  }
});
