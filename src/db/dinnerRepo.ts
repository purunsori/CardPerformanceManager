import {
  DEFAULT_DINNER_SETTINGS,
  isDinnerSettings,
  type DinnerSettings,
} from '../domain/dinnerCalculator';
import { AppError } from '../domain/errors';
import { db, type AppDatabase } from './db';

export const DINNER_SETTINGS_ID = 'current';

export async function readDinnerSettings(database: AppDatabase = db): Promise<DinnerSettings> {
  const record = await database.dinnerCalculator.get(DINNER_SETTINGS_ID);
  return record?.settings ?? { ...DEFAULT_DINNER_SETTINGS };
}

export async function saveDinnerChanges(
  changes: Partial<DinnerSettings>,
  database: AppDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.dinnerCalculator, async () => {
    const settings = { ...await readDinnerSettings(database), ...changes };
    if (!isDinnerSettings(settings)) {
      throw new AppError('INVALID_DINNER_SETTINGS', '식대, 팀비와 인원은 0 이상의 안전한 정수여야 합니다.');
    }
    await database.dinnerCalculator.put({ id: DINNER_SETTINGS_ID, settings });
  });
}
