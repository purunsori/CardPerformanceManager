import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DINNER_SETTINGS,
  calculateDinner,
  dinnerReportLines,
  formatDinnerManwon,
  normalizeDinnerSettings,
  parseDinnerNumber,
} from './dinnerCalculator';

describe('팀 저녁식대 계산', () => {
  it('모든 값은 0으로 시작한다', () => {
    expect(calculateDinner(DEFAULT_DINNER_SETTINGS)).toMatchObject({
      totalCount: 0n, mealTotal: 0n, teamFund: 0n, total: 0n,
    });
  });

  it('구분별 인원과 식대 및 팀비를 보고 형식으로 계산한다', () => {
    expect(dinnerReportLines({
      mealPrice: 12_000, teamMembers: 14, groupLeaders: 1, contractors: 3, teamFund: 100_000,
    })).toEqual({
      people: '총 18명 (21.6) / 팀원 14명 (16.8) + 그룹장 1명 (1.2) + 외주 3명 (3.6)',
      unit: '금액 단위: 만원',
      total: '총 저녁 회식 금액: 316,000원',
      amounts: '= 팀비 100,000원 + 총 저녁식대 216,000원',
    });
  });

  it('만원 표기는 1원까지 정확하고 불필요한 끝자리 0을 제거한다', () => {
    expect(formatDinnerManwon(1n)).toBe('0.0001');
    expect(formatDinnerManwon(100_010n)).toBe('10.001');
    expect(formatDinnerManwon(100_000n)).toBe('10');
    const large = calculateDinner({
      ...DEFAULT_DINNER_SETTINGS, teamMembers: Number.MAX_SAFE_INTEGER, mealPrice: 2, teamFund: 1,
    });
    expect(large.total).toBe(18_014_398_509_481_983n);
  });

  it.each(['-1', '1.5', '1e2', '+1', '1x', '9007199254740992'])('잘못된 입력 "%s"를 거부한다', (value) => {
    expect(parseDinnerNumber(value)).toBeNull();
  });

  it('손상된 계산기 저장값은 필드별로 안전하게 정규화한다', () => {
    expect(normalizeDinnerSettings(null)).toEqual(DEFAULT_DINNER_SETTINGS);
    expect(normalizeDinnerSettings({
      mealPrice: 12_000, teamFund: -1, teamMembers: 1.5, groupLeaders: '2', contractors: 3, extra: 9,
    })).toEqual({ mealPrice: 12_000, teamFund: 0, teamMembers: 0, groupLeaders: 0, contractors: 3 });
  });

  it('빈 입력, 0 및 정수를 처리한다', () => {
    expect(parseDinnerNumber('')).toBe(0);
    expect(parseDinnerNumber('0')).toBe(0);
    expect(parseDinnerNumber('0014')).toBe(14);
    expect(parseDinnerNumber(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  });
});
