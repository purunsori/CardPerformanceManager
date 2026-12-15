import { DEFAULT_DINNER_SETTINGS, isDinnerSettings } from '../domain/dinnerCalculator';
import { AppError } from '../domain/errors';
import { isValidAmount } from '../domain/money';
import {
  isValidMonthKey,
  maxMonth,
  seoulMonthKey,
} from '../domain/month';
import { RECURRING_NAME_MAX_LENGTH } from '../domain/recurring';
import type {
  BackupFile,
  CardRecord,
  Category,
  EntryRecord,
  MetaRecord,
  MonthRecord,
  MonthlyCardRecord,
  RecurringCompletionRecord,
  RecurringItemRecord,
} from '../domain/types';
import { db, type AppDatabase } from './db';
import { DINNER_SETTINGS_ID, readDinnerSettings } from './dinnerRepo';
import { ACTIVE_MONTH_KEY } from './metaRepo';

export const BACKUP_APP = 'CardPerformanceManager' as const;
export const BACKUP_VERSION = 3;
export const SUPPORTED_BACKUP_VERSIONS: readonly number[] = [1, 2, 3];

export interface RestoreSummary {
  cards: number;
  months: number;
  monthlyCards: number;
  entries: number;
  recurringItems: number;
  recurringCompletions: number;
  activeMonth: string;
}

export type BackupValidationResult =
  | { ok: true; value: BackupFile; warnings: string[]; includesDinnerCalculator: boolean }
  | { ok: false; errors: string[] };

const MAX_ERRORS = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function isCategory(value: unknown): value is Category {
  return value === 'required' || value === 'optional';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSortOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

interface ValidationContext {
  errors: string[];
  warnings: string[];
}

function pushError(context: ValidationContext, message: string): void {
  if (context.errors.length < MAX_ERRORS) context.errors.push(message);
}

function validateCard(raw: unknown, index: number, context: ValidationContext): raw is CardRecord {
  if (!isRecord(raw)) {
    pushError(context, `카드 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `카드 ${index + 1}번`;
  let valid = true;
  if (!isNonEmptyString(raw.id)) {
    pushError(context, `${label}: id가 없습니다.`);
    valid = false;
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.trim().length > 30) {
    pushError(context, `${label}: 이름은 1~30자여야 합니다.`);
    valid = false;
  }
  if (typeof raw.rate !== 'number' || !Number.isInteger(raw.rate) || raw.rate < 0 || raw.rate > 100) {
    pushError(context, `${label}: 할인율은 0~100 정수여야 합니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.target)) {
    pushError(context, `${label}: 목표 실적이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isCategory(raw.category)) {
    pushError(context, `${label}: 분류가 올바르지 않습니다.`);
    valid = false;
  }
  if (!isSortOrder(raw.sortOrder)) {
    pushError(context, `${label}: 표시 순서가 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.archivedAt !== null && !isIsoDateString(raw.archivedAt)) {
    pushError(context, `${label}: 보관 시각이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isIsoDateString(raw.createdAt) || !isIsoDateString(raw.updatedAt)) {
    pushError(context, `${label}: 등록/수정 시각이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateMonth(raw: unknown, index: number, context: ValidationContext): raw is MonthRecord {
  if (!isRecord(raw)) {
    pushError(context, `월 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `월 ${index + 1}번`;
  let valid = true;
  if (!isValidMonthKey(raw.month)) {
    pushError(context, `${label}: 월 형식이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isIsoDateString(raw.createdAt)) {
    pushError(context, `${label}: 생성 시각이 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.source !== 'auto' && raw.source !== 'manual') {
    pushError(context, `${label}: 생성 방식이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateMonthlyCard(
  raw: unknown,
  index: number,
  context: ValidationContext,
): raw is MonthlyCardRecord {
  if (!isRecord(raw)) {
    pushError(context, `월별 카드 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `월별 카드 ${index + 1}번`;
  let valid = true;
  if (!isValidMonthKey(raw.month)) {
    pushError(context, `${label}: 월 형식이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.cardId)) {
    pushError(context, `${label}: 카드 id가 없습니다.`);
    valid = false;
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.trim().length > 30) {
    pushError(context, `${label}: 이름은 1~30자여야 합니다.`);
    valid = false;
  }
  if (typeof raw.rate !== 'number' || !Number.isInteger(raw.rate) || raw.rate < 0 || raw.rate > 100) {
    pushError(context, `${label}: 할인율은 0~100 정수여야 합니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.target)) {
    pushError(context, `${label}: 목표 실적이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isCategory(raw.category)) {
    pushError(context, `${label}: 분류가 올바르지 않습니다.`);
    valid = false;
  }
  if (!isSortOrder(raw.sortOrder)) {
    pushError(context, `${label}: 표시 순서가 올바르지 않습니다.`);
    valid = false;
  }
  if (!isIsoDateString(raw.createdAt) || !isIsoDateString(raw.updatedAt)) {
    pushError(context, `${label}: 등록/수정 시각이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateEntry(raw: unknown, index: number, context: ValidationContext): raw is EntryRecord {
  if (!isRecord(raw)) {
    pushError(context, `사용 내역 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `사용 내역 ${index + 1}번`;
  let valid = true;
  if (!isNonEmptyString(raw.id)) {
    pushError(context, `${label}: id가 없습니다.`);
    valid = false;
  }
  if (!isValidMonthKey(raw.month)) {
    pushError(context, `${label}: 월 형식이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.cardId)) {
    pushError(context, `${label}: 카드 id가 없습니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.amount)) {
    pushError(context, `${label}: 금액이 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.source !== undefined && raw.source !== 'manual' && raw.source !== 'recurring') {
    pushError(context, `${label}: 등록 구분이 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.recurringItemId !== undefined && !isNonEmptyString(raw.recurringItemId)) {
    pushError(context, `${label}: 정기 결제 항목 id가 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.label !== undefined && typeof raw.label !== 'string') {
    pushError(context, `${label}: 정기 결제 항목명이 올바르지 않습니다.`);
    valid = false;
  }
  if (raw.source === 'recurring') {
    if (!isNonEmptyString(raw.recurringItemId)) {
      pushError(context, `${label}: 정기 결제 항목 id가 없습니다.`);
      valid = false;
    }
    if (!isNonEmptyString(raw.label)) {
      pushError(context, `${label}: 정기 결제 항목명이 없습니다.`);
      valid = false;
    }
  }
  if (!isIsoDateString(raw.createdAt) || !isIsoDateString(raw.updatedAt)) {
    pushError(context, `${label}: 등록/수정 시각이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateRecurringItem(
  raw: unknown,
  index: number,
  context: ValidationContext,
): raw is RecurringItemRecord {
  if (!isRecord(raw)) {
    pushError(context, `정기 결제 항목 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `정기 결제 항목 ${index + 1}번`;
  let valid = true;
  if (!isNonEmptyString(raw.id)) {
    pushError(context, `${label}: id가 없습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.cardId)) {
    pushError(context, `${label}: 카드 id가 없습니다.`);
    valid = false;
  }
  if (
    typeof raw.name !== 'string' ||
    raw.name.trim().length === 0 ||
    raw.name.trim().length > RECURRING_NAME_MAX_LENGTH
  ) {
    pushError(context, `${label}: 항목명은 1~${RECURRING_NAME_MAX_LENGTH}자여야 합니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.amount)) {
    pushError(context, `${label}: 금액이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isSortOrder(raw.sortOrder)) {
    pushError(context, `${label}: 표시 순서가 올바르지 않습니다.`);
    valid = false;
  }
  if (!isIsoDateString(raw.createdAt) || !isIsoDateString(raw.updatedAt)) {
    pushError(context, `${label}: 등록/수정 시각이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateRecurringCompletion(
  raw: unknown,
  index: number,
  context: ValidationContext,
): raw is RecurringCompletionRecord {
  if (!isRecord(raw)) {
    pushError(context, `정기 결제 완료 이력 ${index + 1}번 항목이 올바르지 않습니다.`);
    return false;
  }
  const label = `정기 결제 완료 이력 ${index + 1}번`;
  let valid = true;
  if (!isValidMonthKey(raw.month)) {
    pushError(context, `${label}: 월 형식이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.itemId)) {
    pushError(context, `${label}: 항목 id가 없습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.cardId)) {
    pushError(context, `${label}: 카드 id가 없습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.cardName)) {
    pushError(context, `${label}: 카드명이 없습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.itemName)) {
    pushError(context, `${label}: 항목명이 없습니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.plannedAmount)) {
    pushError(context, `${label}: 예정 금액이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isValidAmount(raw.amount)) {
    pushError(context, `${label}: 실제 결제금액이 올바르지 않습니다.`);
    valid = false;
  }
  if (!isNonEmptyString(raw.entryId)) {
    pushError(context, `${label}: 연결된 사용내역 id가 없습니다.`);
    valid = false;
  }
  if (!isIsoDateString(raw.completedAt) || !isIsoDateString(raw.updatedAt)) {
    pushError(context, `${label}: 완료/수정 시각이 올바르지 않습니다.`);
    valid = false;
  }
  return valid;
}

function validateMeta(raw: unknown, context: ValidationContext): raw is MetaRecord[] {
  if (raw === undefined) return true;
  if (!Array.isArray(raw)) {
    pushError(context, '설정(meta) 항목이 올바르지 않습니다.');
    return false;
  }
  const seen = new Set<string>();
  let valid = true;
  raw.forEach((item, index) => {
    if (!isRecord(item) || !isNonEmptyString(item.key) || typeof item.value !== 'string') {
      pushError(context, `설정 ${index + 1}번 항목이 올바르지 않습니다.`);
      valid = false;
      return;
    }
    if (seen.has(item.key)) {
      pushError(context, `설정 키가 중복되었습니다: ${item.key}`);
      valid = false;
    }
    seen.add(item.key);
    if (item.key === ACTIVE_MONTH_KEY && !isValidMonthKey(item.value)) {
      pushError(context, '활성 월 설정이 올바르지 않습니다.');
      valid = false;
    }
  });
  return valid;
}

/**
 * 백업 JSON을 검증한다.
 * 버전/필드/참조/중복/금액 합계를 확인하고, 문제가 있으면 아무 것도 수정하지 않는다.
 */
export function validateBackup(raw: unknown): BackupValidationResult {
  const context: ValidationContext = { errors: [], warnings: [] };

  if (!isRecord(raw)) {
    return { ok: false, errors: ['백업 파일 형식이 아닙니다.'] };
  }
  if (raw.app !== BACKUP_APP) {
    pushError(context, '이 앱에서 만든 백업 파일이 아닙니다.');
  }
  if (typeof raw.version !== 'number' || !SUPPORTED_BACKUP_VERSIONS.includes(raw.version)) {
    pushError(
      context,
      `지원하지 않는 백업 버전입니다. (지원 버전: ${SUPPORTED_BACKUP_VERSIONS.join(', ')})`,
    );
  }
  const legacyV1 = raw.version === 1;
  if (!isIsoDateString(raw.exportedAt)) {
    context.warnings.push('백업 생성 시각 정보가 없습니다.');
  }
  if (!isRecord(raw.data)) {
    pushError(context, '백업 데이터가 없습니다.');
    return { ok: false, errors: context.errors };
  }

  const {
    cards, months, monthlyCards, entries, meta, recurringItems, recurringCompletions, dinnerCalculator,
  } = raw.data;
  const includesDinnerCalculator = raw.version === BACKUP_VERSION;
  const validDinnerSettings = isDinnerSettings(dinnerCalculator);
  if (includesDinnerCalculator && !validDinnerSettings) {
    pushError(context, '팀 저녁식대 계산기 입력값은 0 이상의 안전한 정수여야 합니다.');
  }
  if (!Array.isArray(cards)) pushError(context, '카드 목록이 없습니다.');
  if (!Array.isArray(months)) pushError(context, '월 목록이 없습니다.');
  if (!Array.isArray(monthlyCards)) pushError(context, '월별 카드 목록이 없습니다.');
  if (!Array.isArray(entries)) pushError(context, '사용 내역 목록이 없습니다.');
  if (legacyV1) {
    if (recurringItems !== undefined && !Array.isArray(recurringItems)) {
      pushError(context, '정기 결제 항목 목록이 올바르지 않습니다.');
    }
    if (recurringCompletions !== undefined && !Array.isArray(recurringCompletions)) {
      pushError(context, '정기 결제 완료 이력 목록이 올바르지 않습니다.');
    }
  } else {
    if (!Array.isArray(recurringItems)) pushError(context, '정기 결제 항목 목록이 없습니다.');
    if (!Array.isArray(recurringCompletions)) {
      pushError(context, '정기 결제 완료 이력 목록이 없습니다.');
    }
  }
  if (context.errors.length > 0) {
    return { ok: false, errors: context.errors };
  }

  const cardList = cards as unknown[];
  const monthList = months as unknown[];
  const monthlyCardList = monthlyCards as unknown[];
  const entryList = entries as unknown[];
  const recurringItemList = (recurringItems ?? []) as unknown[];
  const recurringCompletionList = (recurringCompletions ?? []) as unknown[];

  cardList.forEach((item, index) => validateCard(item, index, context));
  monthList.forEach((item, index) => validateMonth(item, index, context));
  monthlyCardList.forEach((item, index) => validateMonthlyCard(item, index, context));
  entryList.forEach((item, index) => validateEntry(item, index, context));
  recurringItemList.forEach((item, index) => validateRecurringItem(item, index, context));
  recurringCompletionList.forEach((item, index) =>
    validateRecurringCompletion(item, index, context),
  );
  validateMeta(meta, context);

  if (context.errors.length > 0) {
    return { ok: false, errors: context.errors };
  }

  const cardIds = new Set<string>();
  for (const card of cardList as CardRecord[]) {
    if (cardIds.has(card.id)) pushError(context, `카드 id가 중복되었습니다: ${card.id}`);
    cardIds.add(card.id);
  }

  const monthKeys = new Set<string>();
  for (const month of monthList as MonthRecord[]) {
    if (monthKeys.has(month.month)) pushError(context, `월이 중복되었습니다: ${month.month}`);
    monthKeys.add(month.month);
  }

  const snapshotKeys = new Set<string>();
  for (const snapshot of monthlyCardList as MonthlyCardRecord[]) {
    const key = `${snapshot.month}/${snapshot.cardId}`;
    if (snapshotKeys.has(key)) pushError(context, `월별 카드가 중복되었습니다: ${key}`);
    snapshotKeys.add(key);
    if (!monthKeys.has(snapshot.month)) {
      pushError(context, `${snapshot.month} 월 기록 없이 카드 스냅샷이 존재합니다.`);
    }
    if (!cardIds.has(snapshot.cardId)) {
      pushError(context, `존재하지 않는 카드(${snapshot.cardId})의 월별 설정이 있습니다.`);
    }
  }

  const entryById = new Map<string, EntryRecord>();
  const totalsByCard = new Map<string, number>();
  for (const entry of entryList as EntryRecord[]) {
    if (entryById.has(entry.id)) pushError(context, `사용 내역 id가 중복되었습니다: ${entry.id}`);
    entryById.set(entry.id, entry);
    if (!monthKeys.has(entry.month)) {
      pushError(context, `존재하지 않는 월(${entry.month})의 사용 내역이 있습니다.`);
    }
    if (!cardIds.has(entry.cardId)) {
      pushError(context, `존재하지 않는 카드(${entry.cardId})의 사용 내역이 있습니다.`);
    }
    const totalKey = `${entry.month}/${entry.cardId}`;
    const next = (totalsByCard.get(totalKey) ?? 0) + entry.amount;
    if (!Number.isSafeInteger(next)) {
      pushError(context, `사용 내역 합계가 너무 큽니다: ${totalKey}`);
    } else {
      totalsByCard.set(totalKey, next);
    }
  }

  const recurringItemIds = new Set<string>();
  for (const item of recurringItemList as RecurringItemRecord[]) {
    if (recurringItemIds.has(item.id)) {
      pushError(context, `정기 결제 항목 id가 중복되었습니다: ${item.id}`);
    }
    recurringItemIds.add(item.id);
    if (!cardIds.has(item.cardId)) {
      pushError(context, `존재하지 않는 카드(${item.cardId})의 정기 결제 항목이 있습니다.`);
    }
  }

  const completionKeys = new Set<string>();
  const completionEntryIds = new Set<string>();
  for (const completion of recurringCompletionList as RecurringCompletionRecord[]) {
    const key = `${completion.month}/${completion.itemId}`;
    if (completionKeys.has(key)) {
      pushError(context, `정기 결제 완료 이력이 중복되었습니다: ${key}`);
    }
    completionKeys.add(key);
    if (!monthKeys.has(completion.month)) {
      pushError(context, `존재하지 않는 월(${completion.month})의 정기 결제 완료 이력이 있습니다.`);
    }
    if (!cardIds.has(completion.cardId)) {
      pushError(context, `존재하지 않는 카드(${completion.cardId})의 정기 결제 완료 이력이 있습니다.`);
    }
    // 삭제된 항목의 과거 완료 이력은 보존되므로 itemId 존재 여부는 검사하지 않는다.
    if (completionEntryIds.has(completion.entryId)) {
      pushError(
        context,
        `하나의 사용 내역에 정기 결제 완료 이력이 중복되었습니다: ${completion.entryId}`,
      );
    }
    completionEntryIds.add(completion.entryId);
    const entry = entryById.get(completion.entryId);
    if (!entry) {
      pushError(
        context,
        `존재하지 않는 사용 내역(${completion.entryId})의 정기 결제 완료 이력이 있습니다.`,
      );
    } else {
      if (entry.month !== completion.month) {
        pushError(context, `정기 결제 완료 이력의 월이 연결된 사용 내역과 다릅니다: ${key}`);
      }
      if (entry.cardId !== completion.cardId) {
        pushError(context, `정기 결제 완료 이력의 카드가 연결된 사용 내역과 다릅니다: ${key}`);
      }
      if (entry.amount !== completion.amount) {
        pushError(context, `정기 결제 완료 이력의 금액이 연결된 사용 내역과 다릅니다: ${key}`);
      }
      if (entry.source !== 'recurring' || entry.recurringItemId !== completion.itemId) {
        pushError(context, `정기 결제 완료 이력과 연결된 사용 내역의 구분이 올바르지 않습니다: ${key}`);
      }
      if (entry.label !== completion.itemName) {
        pushError(context, `정기 결제 완료 이력의 항목명이 연결된 사용 내역과 다릅니다: ${key}`);
      }
    }
  }
  for (const entry of entryList as EntryRecord[]) {
    if (entry.source === 'recurring' && !completionEntryIds.has(entry.id)) {
      pushError(context, `정기 결제 사용 내역(${entry.id})의 완료 이력이 없습니다.`);
    }
  }

  if (context.errors.length > 0) {
    return { ok: false, errors: context.errors };
  }

  return {
    ok: true,
    warnings: context.warnings,
    includesDinnerCalculator,
    value: {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: raw.exportedAt as string,
      data: {
        cards: cardList.slice() as CardRecord[],
        months: monthList.slice() as MonthRecord[],
        monthlyCards: monthlyCardList.slice() as MonthlyCardRecord[],
        entries: entryList.slice() as EntryRecord[],
        recurringItems: recurringItemList.slice() as RecurringItemRecord[],
        recurringCompletions: recurringCompletionList.slice() as RecurringCompletionRecord[],
        dinnerCalculator: includesDinnerCalculator && validDinnerSettings
          ? dinnerCalculator
          : { ...DEFAULT_DINNER_SETTINGS },
        meta: (Array.isArray(meta) ? meta.slice() : []) as MetaRecord[],
      },
    },
  };
}

export async function createBackup(
  database: AppDatabase = db,
  now: Date = new Date(),
): Promise<BackupFile> {
  const [cards, months, monthlyCards, entries, recurringItems, recurringCompletions, meta, dinnerCalculator] =
    await Promise.all([
      database.cards.toArray(),
      database.months.toArray(),
      database.monthlyCards.toArray(),
      database.entries.toArray(),
      database.recurringItems.toArray(),
      database.recurringCompletions.toArray(),
      database.meta.toArray(),
      readDinnerSettings(database),
    ]);

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data: { cards, months, monthlyCards, entries, recurringItems, recurringCompletions, meta, dinnerCalculator },
  };
}

export function serializeBackup(backup: BackupFile): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

export function backupFileName(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `card-performance-backup-${get('year')}-${get('month')}-${get('day')}-${hour}${get('minute')}.json`;
}

function resolveRestoredActiveMonth(backup: BackupFile, now: Date): string {
  const metaMonth = backup.data.meta.find((item) => item.key === ACTIVE_MONTH_KEY)?.value;
  const monthKeys = new Set(backup.data.months.map((month) => month.month));
  if (isValidMonthKey(metaMonth) && monthKeys.has(metaMonth)) return metaMonth;
  const latest = maxMonth(backup.data.months.map((month) => month.month));
  if (latest) return latest;
  return seoulMonthKey(now);
}

/**
 * 검증된 백업으로 전체 데이터를 단일 트랜잭션에서 교체한다.
 * 검증 실패 또는 저장 중 오류 발생 시 기존 데이터는 그대로 유지된다.
 */
export async function restoreBackup(
  raw: unknown,
  database: AppDatabase = db,
  now: Date = new Date(),
): Promise<RestoreSummary> {
  const result = validateBackup(raw);
  if (!result.ok) {
    throw new AppError('INVALID_BACKUP', result.errors.join('\n'));
  }
  const backup = result.value;
  const activeMonth = resolveRestoredActiveMonth(backup, now);

  await database.transaction(
    'rw',
    [
      database.cards,
      database.months,
      database.monthlyCards,
      database.entries,
      database.recurringItems,
      database.recurringCompletions,
      database.meta,
      database.dinnerCalculator,
    ],
    async () => {
      await database.entries.clear();
      await database.recurringCompletions.clear();
      await database.recurringItems.clear();
      await database.monthlyCards.clear();
      await database.months.clear();
      await database.cards.clear();
      await database.meta.clear();

      await database.cards.bulkAdd(backup.data.cards);
      await database.months.bulkAdd(backup.data.months);
      await database.monthlyCards.bulkAdd(backup.data.monthlyCards);
      await database.entries.bulkAdd(backup.data.entries);
      await database.recurringItems.bulkAdd(backup.data.recurringItems);
      await database.recurringCompletions.bulkAdd(backup.data.recurringCompletions);

      const otherMeta = backup.data.meta.filter((item) => item.key !== ACTIVE_MONTH_KEY);
      await database.meta.bulkAdd([...otherMeta, { key: ACTIVE_MONTH_KEY, value: activeMonth }]);

      if (result.includesDinnerCalculator) {
        await database.dinnerCalculator.put({
          id: DINNER_SETTINGS_ID,
          settings: backup.data.dinnerCalculator,
        });
      }
    },
  );

  return {
    cards: backup.data.cards.length,
    months: backup.data.months.length,
    monthlyCards: backup.data.monthlyCards.length,
    entries: backup.data.entries.length,
    recurringItems: backup.data.recurringItems.length,
    recurringCompletions: backup.data.recurringCompletions.length,
    activeMonth,
  };
}
