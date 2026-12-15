import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from './db';
import { readDinnerSettings } from './dinnerRepo';

let database: AppDatabase;

beforeEach(() => {
  database = new AppDatabase(`test-dinner-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  database.close();
  await database.delete();
});

describe('계산기 저장값', () => {
  it('손상된 필드는 기본값으로 바꾸고 정상 필드는 유지한다', async () => {
    await database.dinnerCalculator.put({
      id: 'current',
      settings: {
        mealPrice: 12_000,
        teamFund: -1,
        teamMembers: 14,
        groupLeaders: Number.NaN,
        contractors: 3,
      } as never,
    });
    await expect(readDinnerSettings(database)).resolves.toEqual({
      mealPrice: 12_000,
      teamFund: 0,
      teamMembers: 14,
      groupLeaders: 0,
      contractors: 3,
    });
  });
});
