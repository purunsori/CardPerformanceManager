import Dexie, { type Table } from 'dexie';
import type { DinnerSettings } from '../domain/dinnerCalculator';
import type {
  CardRecord,
  EntryRecord,
  MetaRecord,
  MonthRecord,
  MonthlyCardRecord,
  RecurringCompletionRecord,
  RecurringItemRecord,
  RestoreRecoveryRecord,
  RestoreSafetyRecord,
} from '../domain/types';

export const DB_NAME = 'card-performance-manager';

/**
 * IndexedDB(Dexie) 저장소.
 * 앱 업데이트로 service worker 캐시가 갱신되어도 IndexedDB 데이터는 보존된다.
 * 스키마 변경 시 version을 올리고 마이그레이션을 추가한다.
 */
export class AppDatabase extends Dexie {
  cards!: Table<CardRecord, string>;
  months!: Table<MonthRecord, string>;
  monthlyCards!: Table<MonthlyCardRecord, [string, string]>;
  entries!: Table<EntryRecord, string>;
  meta!: Table<MetaRecord, string>;
  recurringItems!: Table<RecurringItemRecord, string>;
  recurringCompletions!: Table<RecurringCompletionRecord, [string, string]>;
  dinnerCalculator!: Table<{ id: string; settings: DinnerSettings }, string>;
  restoreSafety!: Table<RestoreSafetyRecord, string>;
  restoreRecovery!: Table<RestoreRecoveryRecord, string>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores({
      cards: 'id, sortOrder, archivedAt',
      months: 'month, createdAt',
      monthlyCards: '[month+cardId], month, cardId, sortOrder',
      entries: 'id, month, [month+cardId], cardId, createdAt',
      meta: 'key',
    });
    // v2: 정기 결제 항목과 월별 완료 이력 테이블 추가. 기존 데이터는 그대로 보존된다.
    this.version(2).stores({
      cards: 'id, sortOrder, archivedAt',
      months: 'month, createdAt',
      monthlyCards: '[month+cardId], month, cardId, sortOrder',
      entries: 'id, month, [month+cardId], cardId, createdAt, recurringItemId',
      meta: 'key',
      recurringItems: 'id, cardId, sortOrder, createdAt',
      recurringCompletions: '[month+itemId], month, itemId, entryId, cardId',
    });
    this.version(3).stores({ dinnerCalculator: 'id' });
    // v4: 백업 복원 전 안전 사본을 별도 보관한다. 기존 테이블과 데이터는 유지된다.
    this.version(4).stores({ restoreSafety: 'id' });
    // v5: 검증 실패한 현재 데이터의 원본 복구 사본을 별도 보관한다.
    this.version(5).stores({ restoreRecovery: 'id' });
  }
}

export const db = new AppDatabase();
