import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { listActiveCards } from '../db/cardsRepo';
import { createBackup, serializeBackup } from '../db/backup';
import { db } from '../db/db';
import { hasRestoreSafetySnapshot } from '../db/backup';
import { readActiveMonth, readLastBackupAt, writeLastBackupAt } from '../db/metaRepo';
import { addMonths, isPastMonth, monthLabel, seoulMonthKey } from '../domain/month';
import { resetAppDatabase, seedMonth } from '../test/fixtures';
import { renderApp } from '../test/renderApp';

const current = seoulMonthKey();
const nextMonth = addMonths(current, 1);

beforeEach(async () => {
  await resetAppDatabase();
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
});

describe('설정 화면', () => {
  it('확인 후 새 달을 시작하고 기존 월 기록을 보존한다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '메인 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 50_000 }],
    });

    const user = userEvent.setup();
    renderApp('/settings');

    expect(await screen.findByRole('heading', { level: 1, name: '설정' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: `새 달 시작 (${monthLabel(nextMonth)})` }));

    const dialog = await screen.findByRole('dialog', { name: '새 달을 시작할까요?' });
    expect(dialog).toHaveTextContent(`${monthLabel(nextMonth)}을 새로 시작합니다.`);
    expect(dialog).toHaveTextContent('기존 월 기록과 사용 내역은 그대로 보존됩니다.');
    await user.click(within(dialog).getByRole('button', { name: '시작' }));

    expect(await screen.findByText(`${monthLabel(nextMonth)}을 시작했습니다.`)).toBeInTheDocument();
    expect(await readActiveMonth(db)).toBe(nextMonth);
    expect(await db.months.get(current)).toBeDefined();
    expect(await db.months.get(nextMonth)).toBeDefined();
    expect(await db.entries.count()).toBe(1);

    const snapshot = await db.monthlyCards.get([nextMonth, (await db.cards.toArray())[0]?.id ?? '']);
    expect(snapshot).toMatchObject({ target: 100_000, name: '메인 카드' });

    // 새 달 조회 → 누적 0, 카드 설정 유지
    await user.click(await screen.findByRole('link', { name: `${monthLabel(nextMonth)} 조회` }));
    expect(
      await screen.findByRole('heading', { level: 1, name: monthLabel(nextMonth) }),
    ).toBeInTheDocument();
    const overall = await screen.findByRole('region', { name: '전체 실적 요약' });
    expect(within(overall).getByText('0', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '메인 카드 상세 보기' })).toBeInTheDocument();
    expect(isPastMonth(nextMonth)).toBe(false);
  });

  it('실수로 시작한 새 달을 사용 내역이 없으면 취소하고 이전 달로 돌아간다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '메인 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 50_000 }],
    });

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    await user.click(
      await screen.findByRole('button', { name: `새 달 시작 (${monthLabel(nextMonth)})` }),
    );
    const startDialog = await screen.findByRole('dialog', { name: '새 달을 시작할까요?' });
    expect(startDialog).toHaveTextContent(monthLabel(nextMonth));
    expect(startDialog).toHaveTextContent(nextMonth);
    await user.click(within(startDialog).getByRole('button', { name: '시작' }));
    expect(await screen.findByText(`${monthLabel(nextMonth)}을 시작했습니다.`)).toBeInTheDocument();
    expect(await readActiveMonth(db)).toBe(nextMonth);

    const cancelButton = await screen.findByRole('button', {
      name: `새 달 시작 취소 (${monthLabel(nextMonth)})`,
    });
    await user.click(cancelButton);
    const cancelDialog = await screen.findByRole('dialog', { name: '새 달 시작을 취소할까요?' });
    expect(cancelDialog).toHaveTextContent(monthLabel(nextMonth));
    expect(cancelDialog).toHaveTextContent(monthLabel(current));
    await user.click(within(cancelDialog).getByRole('button', { name: '취소하기' }));

    expect(
      await screen.findByText(`${monthLabel(nextMonth)} 시작을 취소하고 ${monthLabel(current)}으로 돌아왔습니다.`),
    ).toBeInTheDocument();
    await waitFor(async () => {
      expect(await readActiveMonth(db)).toBe(current);
    });
    expect(await db.months.get(nextMonth)).toBeUndefined();
    expect(await db.monthlyCards.where('month').equals(nextMonth).count()).toBe(0);
    expect(await db.months.get(current)).toBeDefined();
    expect(await db.entries.count()).toBe(1);
    expect(await db.monthlyCards.where('month').equals(current).count()).toBe(1);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /새 달 시작 취소/ })).not.toBeInTheDocument();
    });
    expect(await screen.findByText('현재 작업 월')).toBeInTheDocument();
  });

  it('카드 표시 순서를 위/아래 버튼으로 변경한다', async () => {
    await seedMonth({
      month: current,
      cards: [
        { name: '첫 카드', target: 10_000 },
        { name: '둘째 카드', target: 20_000 },
        { name: '셋째 카드', target: 30_000 },
      ],
    });

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    await user.click(await screen.findByRole('button', { name: '셋째 카드 위로 이동' }));

    await waitFor(async () => {
      expect((await listActiveCards(db)).map((card) => card.name)).toEqual([
        '첫 카드',
        '셋째 카드',
        '둘째 카드',
      ]);
    });
    const snapshots = await db.monthlyCards.where('month').equals(current).sortBy('sortOrder');
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual(['첫 카드', '셋째 카드', '둘째 카드']);

    expect(await screen.findByRole('button', { name: '첫 카드 위로 이동' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: '둘째 카드 아래로 이동' })).toBeDisabled();
  });

  it('테마를 다크/라이트로 전환한다', async () => {
    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    await user.click(screen.getByLabelText('다크'));
    await waitFor(() => {
      expect(document.documentElement).toHaveClass('dark');
    });

    await user.click(screen.getByLabelText('라이트'));
    await waitFor(() => {
      expect(document.documentElement).not.toHaveClass('dark');
    });
  });

  it('백업 파일을 내려받는다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '백업 카드', target: 100_000 }],
    });
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    await user.click(screen.getByRole('button', { name: '백업 내려받기' }));

    expect(await screen.findByText(/백업 파일 내보내기를 요청했습니다/)).toBeInTheDocument();
    expect(screen.getByText(/다운로드 폴더에 파일이 저장됐는지 확인해 주세요/)).toBeInTheDocument();
    expect(await readLastBackupAt(db)).not.toBeNull();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchorClick).toHaveBeenCalled();
  });

  it('잘못된 백업 파일은 오류를 표시하고 기존 데이터를 유지한다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '유지 카드', target: 100_000 }],
    });

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    const input = document.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    const invalid = new File(
      [
        JSON.stringify({
          app: 'CardPerformanceManager',
          version: 99,
          exportedAt: new Date().toISOString(),
          data: {
            cards: [],
            months: [],
            monthlyCards: [],
            entries: [],
            recurringItems: [],
            recurringCompletions: [],
            meta: [],
          },
        }),
      ],
      'invalid.json',
      { type: 'application/json' },
    );
    await user.upload(input as HTMLInputElement, invalid);

    expect(await screen.findByText('백업 파일을 복원할 수 없습니다.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.cards.count()).toBe(1);
  });

  it('백업 파일을 선택하고 확인하면 전체 데이터를 복원한다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '복원 카드', target: 100_000 }],
      entries: [{ cardIndex: 0, amount: 20_000 }],
    });
    const backup = await createBackup(db, new Date());
    const json = serializeBackup(backup);

    await resetAppDatabase();

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });

    const input = document.querySelector('input[type="file"]');
    const file = new File([json], 'backup.json', { type: 'application/json' });
    await user.upload(input as HTMLInputElement, file);

    const dialog = await screen.findByRole('dialog', { name: '백업으로 복원할까요?' });
    expect(dialog).toHaveTextContent('현재 데이터: 카드 0개, 월 1개');
    expect(dialog).toHaveTextContent('복원할 데이터: 카드 1개, 월 1개');
    expect(dialog).toHaveTextContent('사용 내역 1건');
    await user.click(within(dialog).getByRole('button', { name: '복원' }));

    expect(await screen.findByText(/복원 완료/)).toBeInTheDocument();
    expect((await db.cards.toArray()).map((card) => card.name)).toEqual(['복원 카드']);
    expect(await db.entries.count()).toBe(1);
    expect(await readActiveMonth(db)).toBe(current);
    expect(await hasRestoreSafetySnapshot(db)).toBe(true);

    await user.click(await screen.findByRole('button', { name: '복원 직전 상태로 되돌리기' }));
    const undoDialog = await screen.findByRole('dialog', { name: '복원 직전 상태로 되돌릴까요?' });
    await user.click(within(undoDialog).getByRole('button', { name: '되돌리기' }));
    expect(await screen.findByText(/복원 직전 상태로 되돌렸습니다/)).toBeInTheDocument();
    expect(await db.cards.count()).toBe(0);
    expect(await db.entries.count()).toBe(0);
    expect(await hasRestoreSafetySnapshot(db)).toBe(false);

    const monthRows = await screen.findByText('현재 작업 월');
    expect(monthRows).toBeInTheDocument();
  });

  it('마지막 백업이 오래됐으면 권장 안내와 영구 저장 상태를 표시한다', async () => {
    await writeLastBackupAt(new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), db);
    renderApp('/settings');
    expect(await screen.findByText(/마지막 백업 내보내기 요청 이후 7일이 지났습니다/)).toBeInTheDocument();
    expect(screen.getByText(/영구 저장소:/)).toBeInTheDocument();
    expect(screen.getByText(/데이터 보존을 보장하지는 않습니다/)).toBeInTheDocument();
  });

  it('연속 복원 시 기존 안전 사본 확인 없이는 덮어쓰지 않는다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '연속 복원 카드', target: 100_000 }],
    });
    const backup = await createBackup(db, new Date());
    const json = serializeBackup(backup);
    await resetAppDatabase();

    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: '설정' });
    const upload = async () => {
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await user.upload(input, new File([json], 'backup.json', { type: 'application/json' }));
      return screen.findByRole('dialog', { name: '백업으로 복원할까요?' });
    };

    let dialog = await upload();
    await user.click(within(dialog).getByRole('button', { name: '복원' }));
    expect(await screen.findByText(/복원 완료/)).toBeInTheDocument();
    expect(await hasRestoreSafetySnapshot(db)).toBe(true);

    dialog = await upload();
    expect(dialog).toHaveTextContent('기존 안전 사본은 새 사본으로 덮어씁니다');
    const restoreButton = within(dialog).getByRole('button', { name: '복원' });
    expect(restoreButton).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    expect((await db.cards.toArray()).map((card) => card.name)).toEqual(['연속 복원 카드']);
    expect(await hasRestoreSafetySnapshot(db)).toBe(true);

    dialog = await upload();
    await user.click(within(dialog).getByLabelText(/위 위험을 확인했습니다/));
    await user.click(within(dialog).getByRole('button', { name: '복원' }));
    expect(await screen.findByText(/복원 완료/)).toBeInTheDocument();
    expect(await hasRestoreSafetySnapshot(db)).toBe(true);
  });

  it('손상된 현재 데이터는 위험 확인 후 정상 백업으로 복구한다', async () => {
    await seedMonth({
      month: current,
      cards: [{ name: '복구 대상 카드', target: 100_000 }],
    });
    const backup = await createBackup(db, new Date());
    const json = serializeBackup(backup);
    const card = (await db.cards.toArray())[0]!;
    await db.cards.put({ ...card, target: 0 });

    const user = userEvent.setup();
    renderApp('/settings');
    expect(await screen.findByText(/현재 데이터 검증에 실패했습니다/)).toBeInTheDocument();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File([json], 'backup.json', { type: 'application/json' }));
    const dialog = await screen.findByRole('dialog', { name: '백업으로 복원할까요?' });
    expect(dialog).toHaveTextContent('현재 데이터 검증 실패');
    const restoreButton = within(dialog).getByRole('button', { name: '복원' });
    expect(restoreButton).toBeDisabled();
    await user.click(within(dialog).getByLabelText(/위 위험을 확인했습니다/));
    await user.click(restoreButton);

    expect(await screen.findByText(/손상된 이전 데이터는 원본 복구 사본으로/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '손상 데이터 원본 사본 내보내기' }))
      .toBeInTheDocument();
    expect((await db.cards.get(card.id))?.target).toBe(100_000);
  });

  it('등록된 카드가 없으면 순서 목록에 안내를 표시한다', async () => {
    renderApp('/settings');
    expect(await screen.findByText('등록된 카드가 없습니다.')).toBeInTheDocument();
    expect(await screen.findByText('현재 작업 월')).toBeInTheDocument();
  });
});
