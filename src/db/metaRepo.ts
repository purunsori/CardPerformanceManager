import { isValidMonthKey } from '../domain/month';
import { db, type AppDatabase } from './db';

export const ACTIVE_MONTH_KEY = 'activeMonth';

export async function readMeta(key: string, database: AppDatabase = db): Promise<string | null> {
  const record = await database.meta.get(key);
  return record ? record.value : null;
}

export async function writeMeta(key: string, value: string, database: AppDatabase = db): Promise<void> {
  await database.meta.put({ key, value });
}

export async function readActiveMonth(database: AppDatabase = db): Promise<string | null> {
  const value = await readMeta(ACTIVE_MONTH_KEY, database);
  return isValidMonthKey(value) ? value : null;
}

export async function writeActiveMonth(month: string, database: AppDatabase = db): Promise<void> {
  if (!isValidMonthKey(month)) throw new Error('월 형식이 올바르지 않습니다.');
  await writeMeta(ACTIVE_MONTH_KEY, month, database);
}
