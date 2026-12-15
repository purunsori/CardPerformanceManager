import {
  DEFAULT_DINNER_SETTINGS,
  isDinnerSettings,
  normalizeDinnerSettings,
} from '../domain/dinnerCalculator';
import { AppError } from '../domain/errors';
import { isValidAmount, isValidRate, RATE_VALIDATION_MESSAGE } from '../domain/money';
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
  BackupPayload,
  RecurringCompletionRecord,
  RecurringItemRecord,
  RestoreRecoveryRecord,
  RestoreSafetyRecord,
} from '../domain/types';
import { db, type AppDatabase } from './db';
import { DINNER_SETTINGS_ID } from './dinnerRepo';
import { ACTIVE_MONTH_KEY, LAST_BACKUP_AT_KEY } from './metaRepo';

export const BACKUP_APP = 'CardPerformanceManager' as const;
export const BACKUP_VERSION = 3;
export const SUPPORTED_BACKUP_VERSIONS: readonly number[] = [1, 2, 3];
/** 정상 백업을 막지 않으면서 손상·과대 파일의 파싱을 제한하는 상한(25MiB). */
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
export const RESTORE_SAFETY_ID = 'current';
export const RESTORE_RECOVERY_ID = 'current';

export interface RestoreBackupOptions {
  /** 현재 데이터가 검증에 실패했을 때 원본 복구 사본을 남기고 정상 백업으로 복구한다. */
  allowCorruptedCurrentRecovery?: boolean;
  /** 기존 안전 사본을 새 안전 사본으로 덮어쓰는 것을 확인했다. */
  overwriteSafetyConfirmed?: boolean;
  /** 기존 원본 복구 사본을 새 사본으로 덮어쓰는 것을 확인했다. */
  overwriteRecoveryConfirmed?: boolean;
  /** 확인 시점의 안전 사본 지문. 트랜잭션 내 현재 사본과 다르면 오래된 확인으로 보고 중단한다. */
  expectedSafetyFingerprint?: string | null;
  /** 확인 시점의 원본 복구 사본 지문. */
  expectedRecoveryFingerprint?: string | null;
}

export interface ValidateBackupOptions {
  /** 내부 현재 DB 검증에는 파일 크기 상한을 적용하지 않는다. */
  skipSizeLimit?: boolean;
}

/** 사본 내용 변경을 감지하기 위한 짧은 지문(보안용 해시는 아님). */
export function fingerprintRestoreCopy(value: unknown): string {
  let text = '';
  try {
    text = JSON.stringify(value) ?? '';
  } catch {
    text = String(value);
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length}:${hash.toString(16)}`;
}

export interface CurrentBackupValidation {
  ok: boolean;
  errors: string[];
}

export interface RestoreSummary {
  cards: number;
  months: number;
  monthlyCards: number;
  entries: number;
  recurringItems: number;
  recurringCompletions: number;
  activeMonth: string;
}

export interface BackupRecordCounts {
  cards: number;
  months: number;
  monthlyCards: number;
  entries: number;
  recurringItems: number;
  recurringCompletions: number;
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
  sawUnknownField?: boolean;
}

function noteUnknownFields(
  context: ValidationContext,
  raw: Record<string, unknown>,
  allowedFields: readonly string[],
): void {
  if (Object.keys(raw).some((key) => !allowedFields.includes(key))) {
    context.sawUnknownField = true;
  }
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
  noteUnknownFields(context, raw, [
    'id', 'name', 'rate', 'target', 'category', 'sortOrder', 'archivedAt', 'createdAt', 'updatedAt',
  ]);
  let valid = true;
  if (!isNonEmptyString(raw.id)) {
    pushError(context, `${label}: id가 없습니다.`);
    valid = false;
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.trim().length > 30) {
    pushError(context, `${label}: 이름은 1~30자여야 합니다.`);
    valid = false;
  }
  if (!isValidRate(raw.rate)) {
    pushError(context, `${label}: ${RATE_VALIDATION_MESSAGE}`);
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
  noteUnknownFields(context, raw, ['month', 'createdAt', 'source']);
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
  noteUnknownFields(context, raw, [
    'month', 'cardId', 'name', 'rate', 'target', 'category', 'sortOrder', 'archivedAt', 'createdAt', 'updatedAt',
  ]);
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
  if (!isValidRate(raw.rate)) {
    pushError(context, `${label}: ${RATE_VALIDATION_MESSAGE}`);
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
  if (
    raw.archivedAt !== undefined &&
    raw.archivedAt !== null &&
    !isIsoDateString(raw.archivedAt)
  ) {
    pushError(context, `${label}: 보관 시각이 올바르지 않습니다.`);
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
  noteUnknownFields(context, raw, [
    'id', 'month', 'cardId', 'amount', 'source', 'recurringItemId', 'label', 'createdAt', 'updatedAt',
  ]);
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
  noteUnknownFields(context, raw, [
    'id', 'cardId', 'name', 'amount', 'sortOrder', 'createdAt', 'updatedAt',
  ]);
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
  noteUnknownFields(context, raw, [
    'month', 'itemId', 'cardId', 'cardName', 'itemName', 'plannedAmount', 'amount', 'entryId',
    'completedAt', 'updatedAt',
  ]);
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
    noteUnknownFields(context, item, ['key', 'value']);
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

function normalizeCard(raw: CardRecord): CardRecord {
  return {
    id: raw.id,
    name: raw.name,
    rate: raw.rate,
    target: raw.target,
    category: raw.category,
    sortOrder: raw.sortOrder,
    archivedAt: raw.archivedAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeMonth(raw: MonthRecord): MonthRecord {
  return { month: raw.month, createdAt: raw.createdAt, source: raw.source };
}

function normalizeMonthlyCard(raw: MonthlyCardRecord): MonthlyCardRecord {
  return {
    month: raw.month,
    cardId: raw.cardId,
    name: raw.name,
    rate: raw.rate,
    target: raw.target,
    category: raw.category,
    sortOrder: raw.sortOrder,
    ...(raw.archivedAt === undefined ? {} : { archivedAt: raw.archivedAt }),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeEntry(raw: EntryRecord): EntryRecord {
  return {
    id: raw.id,
    month: raw.month,
    cardId: raw.cardId,
    amount: raw.amount,
    ...(raw.source === undefined ? {} : { source: raw.source }),
    ...(raw.recurringItemId === undefined ? {} : { recurringItemId: raw.recurringItemId }),
    ...(raw.label === undefined ? {} : { label: raw.label }),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeRecurringItem(raw: RecurringItemRecord): RecurringItemRecord {
  return {
    id: raw.id,
    cardId: raw.cardId,
    name: raw.name,
    amount: raw.amount,
    sortOrder: raw.sortOrder,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeRecurringCompletion(raw: RecurringCompletionRecord): RecurringCompletionRecord {
  return {
    month: raw.month,
    itemId: raw.itemId,
    cardId: raw.cardId,
    cardName: raw.cardName,
    itemName: raw.itemName,
    plannedAmount: raw.plannedAmount,
    amount: raw.amount,
    entryId: raw.entryId,
    completedAt: raw.completedAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeMeta(raw: MetaRecord): MetaRecord {
  return { key: raw.key, value: raw.value };
}

function normalizeBackupData(
  data: BackupPayload,
  dinnerCalculator: BackupPayload['dinnerCalculator'],
): BackupPayload {
  return {
    cards: data.cards.map(normalizeCard),
    months: data.months.map(normalizeMonth),
    monthlyCards: data.monthlyCards.map(normalizeMonthlyCard),
    entries: data.entries.map(normalizeEntry),
    recurringItems: data.recurringItems.map(normalizeRecurringItem),
    recurringCompletions: data.recurringCompletions.map(normalizeRecurringCompletion),
    dinnerCalculator: normalizeDinnerSettings(dinnerCalculator),
    meta: data.meta.map(normalizeMeta),
  };
}

/**
 * 백업 JSON을 검증한다.
 * 버전/필드/참조/중복/금액 합계를 확인하고, 문제가 있으면 아무 것도 수정하지 않는다.
 */
export function validateBackup(
  raw: unknown,
  options: ValidateBackupOptions = {},
): BackupValidationResult {
  const context: ValidationContext = { errors: [], warnings: [] };

  if (!isRecord(raw)) {
    return { ok: false, errors: ['백업 파일 형식이 아닙니다.'] };
  }
  noteUnknownFields(context, raw, ['app', 'version', 'exportedAt', 'data']);
  if (!options.skipSizeLimit) {
    try {
      const serialized = JSON.stringify(raw);
      if (typeof serialized === 'string' && new TextEncoder().encode(serialized).byteLength > MAX_BACKUP_BYTES) {
        pushError(context, '백업 파일이 너무 큽니다. 파일 크기를 확인한 뒤 다시 시도해 주세요.');
      }
    } catch {
      pushError(context, '백업 데이터를 읽을 수 없습니다.');
    }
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
  noteUnknownFields(context, raw.data, [
    'cards', 'months', 'monthlyCards', 'entries', 'recurringItems', 'recurringCompletions',
    'dinnerCalculator', 'meta',
  ]);

  const {
    cards, months, monthlyCards, entries, meta, recurringItems, recurringCompletions, dinnerCalculator,
  } = raw.data;
  if (isRecord(dinnerCalculator)) {
    noteUnknownFields(context, dinnerCalculator, [
      'mealPrice', 'teamFund', 'teamMembers', 'groupLeaders', 'contractors',
    ]);
  }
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
  if (context.sawUnknownField) {
    context.warnings.push('백업의 알 수 없는 필드는 복원에 사용하지 않습니다.');
  }

  const normalizedData = normalizeBackupData(
    {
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
    includesDinnerCalculator && validDinnerSettings
      ? dinnerCalculator
      : { ...DEFAULT_DINNER_SETTINGS },
  );

  return {
    ok: true,
    warnings: context.warnings,
    includesDinnerCalculator,
    value: {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: raw.exportedAt as string,
      data: normalizedData,
    },
  };
}

function backupTables(database: AppDatabase) {
  return [
    database.cards,
    database.months,
    database.monthlyCards,
    database.entries,
    database.recurringItems,
    database.recurringCompletions,
    database.meta,
    database.dinnerCalculator,
  ];
}

/** 호출자가 시작한 트랜잭션 안에서 일관되게 현재 데이터를 읽는다. */
async function readBackupPayload(
  database: AppDatabase,
  preserveRawDinner = false,
): Promise<BackupPayload> {
  const [
    cards,
    months,
    monthlyCards,
    entries,
    recurringItems,
    recurringCompletions,
    meta,
    dinnerRecord,
  ] = await Promise.all([
    database.cards.toArray(),
    database.months.toArray(),
    database.monthlyCards.toArray(),
    database.entries.toArray(),
    database.recurringItems.toArray(),
    database.recurringCompletions.toArray(),
    database.meta.toArray(),
    database.dinnerCalculator.get(DINNER_SETTINGS_ID),
  ]);

  return {
    cards,
    months,
    monthlyCards,
    entries,
    recurringItems,
    recurringCompletions,
    meta,
    dinnerCalculator:
      preserveRawDinner && dinnerRecord
        ? (dinnerRecord.settings as BackupPayload['dinnerCalculator'])
        : normalizeDinnerSettings(dinnerRecord?.settings),
  };
}

export function countBackupRecords(data: BackupPayload): BackupRecordCounts {
  return {
    cards: data.cards.length,
    months: data.months.length,
    monthlyCards: data.monthlyCards.length,
    entries: data.entries.length,
    recurringItems: data.recurringItems.length,
    recurringCompletions: data.recurringCompletions.length,
  };
}

export async function getCurrentRecordCounts(
  database: AppDatabase = db,
): Promise<BackupRecordCounts> {
  return database.transaction('r', backupTables(database), async () => {
    const [cards, months, monthlyCards, entries, recurringItems, recurringCompletions] =
      await Promise.all([
        database.cards.count(),
        database.months.count(),
        database.monthlyCards.count(),
        database.entries.count(),
        database.recurringItems.count(),
        database.recurringCompletions.count(),
      ]);
    return { cards, months, monthlyCards, entries, recurringItems, recurringCompletions };
  });
}

export async function createBackup(
  database: AppDatabase = db,
  now: Date = new Date(),
): Promise<BackupFile> {
  const data = await database.transaction('r', backupTables(database), async () =>
    readBackupPayload(database),
  );

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data,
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

async function applyBackup(
  database: AppDatabase,
  backup: BackupFile,
  activeMonth: string,
  includesDinnerCalculator: boolean,
): Promise<void> {
  const currentLastBackup = await database.meta.get(LAST_BACKUP_AT_KEY);
  const preservedLastBackup =
    currentLastBackup &&
    typeof currentLastBackup.value === 'string' &&
    !Number.isNaN(Date.parse(currentLastBackup.value))
      ? { key: LAST_BACKUP_AT_KEY, value: currentLastBackup.value }
      : null;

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

  const otherMeta = backup.data.meta.filter(
    (item) => item.key !== ACTIVE_MONTH_KEY && item.key !== LAST_BACKUP_AT_KEY,
  );
  await database.meta.bulkAdd([
    ...otherMeta,
    { key: ACTIVE_MONTH_KEY, value: activeMonth },
    ...(preservedLastBackup ? [preservedLastBackup] : []),
  ]);

  if (includesDinnerCalculator) {
    await database.dinnerCalculator.put({
      id: DINNER_SETTINGS_ID,
      settings: backup.data.dinnerCalculator,
    });
  }
}

function restoreSummary(backup: BackupFile, activeMonth: string): RestoreSummary {
  return {
    ...countBackupRecords(backup.data),
    activeMonth,
  };
}

export async function hasRestoreSafetySnapshot(database: AppDatabase = db): Promise<boolean> {
  return Boolean(await database.restoreSafety.get(RESTORE_SAFETY_ID));
}

export async function getCurrentBackupValidation(
  database: AppDatabase = db,
): Promise<CurrentBackupValidation> {
  return database.transaction('r', backupTables(database), async () => {
    const payload = await readBackupPayload(database, true);
    const validated = validateBackup(
      {
        app: BACKUP_APP,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: payload,
      },
      { skipSizeLimit: true },
    );
    return validated.ok
      ? { ok: true, errors: [] }
      : { ok: false, errors: validated.errors };
  });
}

export async function hasRestoreRecoverySnapshot(database: AppDatabase = db): Promise<boolean> {
  return Boolean(await database.restoreRecovery.get(RESTORE_RECOVERY_ID));
}

export async function getRestoreRecoverySnapshot(
  database: AppDatabase = db,
): Promise<RestoreRecoveryRecord | null> {
  return (await database.restoreRecovery.get(RESTORE_RECOVERY_ID)) ?? null;
}

export function serializeRestoreRecoverySnapshot(record: RestoreRecoveryRecord): string {
  return `${JSON.stringify(
    {
      app: 'CardPerformanceManagerRecovery',
      version: 1,
      exportedAt: record.createdAt,
      data: record.backup,
      validationErrors: record.validationErrors,
    },
    null,
    2,
  )}\n`;
}

export function restoreRecoveryFileName(now: Date = new Date()): string {
  return backupFileName(now).replace('backup', 'recovery');
}

export async function getRestoreSafetyRecord(
  database: AppDatabase = db,
): Promise<RestoreSafetyRecord | null> {
  return (await database.restoreSafety.get(RESTORE_SAFETY_ID)) ?? null;
}

export async function getRestoreSafetySnapshot(
  database: AppDatabase = db,
): Promise<BackupFile | null> {
  const record = await getRestoreSafetyRecord(database);
  if (!record) return null;
  const validated = validateBackup(record.backup);
  if (!validated.ok) {
    throw new AppError(
      'INVALID_RESTORE_SAFETY_SNAPSHOT',
      `복원 전 안전 사본을 검증할 수 없습니다. ${validated.errors.join('\n')}`,
    );
  }
  return validated.value;
}

/**
 * 복원 전 안전 사본을 생성·검증한 뒤 검증된 백업으로 단일 트랜잭션에서 교체한다.
 * 현재 데이터가 손상된 경우 명시적 확인이 있을 때만 원본을 별도 복구 사본으로 보존하고 복구한다.
 * 안전·복구 사본 테이블은 삭제 대상에서 제외되며, 오류 시 전체 트랜잭션이 롤백된다.
 */
export async function restoreBackup(
  raw: unknown,
  database: AppDatabase = db,
  now: Date = new Date(),
  options: RestoreBackupOptions = {},
): Promise<RestoreSummary> {
  const result = validateBackup(raw);
  if (!result.ok) {
    throw new AppError('INVALID_BACKUP', result.errors.join('\n'));
  }
  const backup = result.value;
  const activeMonth = resolveRestoredActiveMonth(backup, now);
  const nowIso = now.toISOString();

  await database.transaction(
    'rw',
    [...backupTables(database), database.restoreSafety, database.restoreRecovery],
    async () => {
      const current = await readBackupPayload(database, true);
      const safetyResult = validateBackup(
        {
          app: BACKUP_APP,
          version: BACKUP_VERSION,
          exportedAt: nowIso,
          data: current,
        },
        { skipSizeLimit: true },
      );

      const staleConfirmation = () =>
        new AppError(
          'STALE_RESTORE_CONFIRMATION',
          '다른 탭에서 사본이 변경되었습니다. 복원 위험을 다시 확인해 주세요.',
        );

      if (safetyResult.ok) {
        const existingSafety = await database.restoreSafety.get(RESTORE_SAFETY_ID);
        if (existingSafety) {
          if (!options.overwriteSafetyConfirmed) {
            throw new AppError(
              'RESTORE_SAFETY_OVERWRITE_CONFIRMATION_REQUIRED',
              '기존 복원 안전 사본이 있습니다. 덮어쓰기 전에 내보내거나 명시적으로 확인해 주세요.',
            );
          }
          if (
            options.expectedSafetyFingerprint !== undefined &&
            options.expectedSafetyFingerprint !== fingerprintRestoreCopy(existingSafety.backup)
          ) {
            throw staleConfirmation();
          }
        } else if (
          options.expectedSafetyFingerprint !== undefined &&
          options.expectedSafetyFingerprint !== null
        ) {
          throw staleConfirmation();
        }
        await database.restoreSafety.put({
          id: RESTORE_SAFETY_ID,
          createdAt: nowIso,
          backup: safetyResult.value,
        });
      } else {
        if (!options.allowCorruptedCurrentRecovery) {
          throw new AppError(
            'CURRENT_DATA_CORRUPTED',
            `현재 데이터 검증에 실패했습니다. 위험을 확인한 뒤 복구해야 합니다. ${safetyResult.errors.join('\n')}`,
          );
        }
        const existingRecovery = await database.restoreRecovery.get(RESTORE_RECOVERY_ID);
        if (existingRecovery) {
          if (!options.overwriteRecoveryConfirmed) {
            throw new AppError(
              'RESTORE_RECOVERY_OVERWRITE_CONFIRMATION_REQUIRED',
              '기존 손상 데이터 원본 복구 사본이 있습니다. 덮어쓰기 전에 내보내거나 명시적으로 확인해 주세요.',
            );
          }
          if (
            options.expectedRecoveryFingerprint !== undefined &&
            options.expectedRecoveryFingerprint !== fingerprintRestoreCopy(existingRecovery.backup)
          ) {
            throw staleConfirmation();
          }
        } else if (
          options.expectedRecoveryFingerprint !== undefined &&
          options.expectedRecoveryFingerprint !== null
        ) {
          throw staleConfirmation();
        }
        // 정상 안전 사본은 손상 복구로 지우지 않고 독립적으로 보존한다.
        await database.restoreRecovery.put({
          id: RESTORE_RECOVERY_ID,
          createdAt: nowIso,
          backup: current,
          validationErrors: safetyResult.errors,
        });
      }

      await applyBackup(database, backup, activeMonth, result.includesDinnerCalculator);
    },
  );

  return restoreSummary(backup, activeMonth);
}

/** 가장 최근 복원 직전 안전 사본으로 되돌리고 해당 사본을 소비한다. */
export async function undoLastRestore(
  database: AppDatabase = db,
  now: Date = new Date(),
): Promise<RestoreSummary> {
  let summary: RestoreSummary | null = null;
  await database.transaction(
    'rw',
    [...backupTables(database), database.restoreSafety],
    async () => {
      const record = await database.restoreSafety.get(RESTORE_SAFETY_ID);
      if (!record) {
        throw new AppError('NO_RESTORE_SAFETY_SNAPSHOT', '되돌릴 복원 전 안전 사본이 없습니다.');
      }
      const validated = validateBackup(record.backup);
      if (!validated.ok) {
        throw new AppError(
          'INVALID_RESTORE_SAFETY_SNAPSHOT',
          `복원 전 안전 사본을 검증할 수 없습니다. ${validated.errors.join('\n')}`,
        );
      }
      const backup = validated.value;
      const activeMonth = resolveRestoredActiveMonth(backup, now);
      await applyBackup(database, backup, activeMonth, true);
      await database.restoreSafety.delete(RESTORE_SAFETY_ID);
      summary = restoreSummary(backup, activeMonth);
    },
  );
  if (!summary) throw new AppError('NO_RESTORE_SAFETY_SNAPSHOT', '되돌릴 복원 전 안전 사본이 없습니다.');
  return summary;
}
