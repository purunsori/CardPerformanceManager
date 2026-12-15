export type Category = 'required' | 'optional';

export const CATEGORIES: readonly Category[] = ['required', 'optional'];

export const CATEGORY_LABELS: Record<Category, string> = {
  required: '필수',
  optional: '선택',
};

/** 카드 기본 설정. 미래 월의 기본값으로 사용된다. */
export interface CardRecord {
  id: string;
  name: string;
  /** 할인율(표시용), 0~100 정수 */
  rate: number;
  /** 월 목표 실적(원), 양의 정수 */
  target: number;
  category: Category;
  sortOrder: number;
  /** 삭제(보관) 처리 시각. null이면 활성 카드 */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 생성된 월. 기존 월은 덮어쓰지 않는다. */
export interface MonthRecord {
  /** YYYY-MM */
  month: string;
  createdAt: string;
  source: 'auto' | 'manual';
}

/** 해당 월의 카드 스냅샷. 과거 월 보존을 위해 카드 설정을 복사해 둔다. */
export interface MonthlyCardRecord {
  month: string;
  cardId: string;
  name: string;
  rate: number;
  target: number;
  category: Category;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface EntryRecord {
  id: string;
  month: string;
  cardId: string;
  /** 사용금액(원), 양의 정수 */
  amount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MetaRecord {
  key: string;
  value: string;
}

export interface BackupPayload {
  cards: CardRecord[];
  months: MonthRecord[];
  monthlyCards: MonthlyCardRecord[];
  entries: EntryRecord[];
  meta: MetaRecord[];
}

export interface BackupFile {
  app: 'CardPerformanceManager';
  version: number;
  exportedAt: string;
  data: BackupPayload;
}
