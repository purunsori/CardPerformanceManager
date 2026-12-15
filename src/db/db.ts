import Dexie, { type Table } from 'dexie';
import type {
  CardRecord,
  EntryRecord,
  MetaRecord,
  MonthRecord,
  MonthlyCardRecord,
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

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores({
      cards: 'id, sortOrder, archivedAt',
      months: 'month, createdAt',
      monthlyCards: '[month+cardId], month, cardId, sortOrder',
      entries: 'id, month, [month+cardId], cardId, createdAt',
      meta: 'key',
    });
  }
}

export const db = new AppDatabase();
