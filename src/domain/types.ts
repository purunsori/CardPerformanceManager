import type { DinnerSettings } from './dinnerCalculator';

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
  /** 할인율(표시용), 0~100%, 소수점 첫째 자리까지 */
  rate: number;
  /** 월 목표 실적(원), 1~999,999,999원 */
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
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EntryRecord {
  id: string;
  month: string;
  cardId: string;
  /** 사용금액(원), 양의 정수 */
  amount: number;
  /** 정기 결제 완료로 생성된 내역 구분. 일반 입력은 생략한다. */
  source?: 'manual' | 'recurring';
  /** 정기 결제 항목 id (연결된 경우) */
  recurringItemId?: string;
  /** 정기 결제 항목명 스냅샷 (사용내역 표시용) */
  label?: string;
  createdAt: string;
  updatedAt: string;
}

/** 정기 결제 항목. 특정 월에 종속되지 않는 공통 데이터. */
export interface RecurringItemRecord {
  id: string;
  /** 결제 대상 카드 id */
  cardId: string;
  /** 결제 항목명 */
  name: string;
  /** 예정 결제금액(원), 양의 정수 */
  amount: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** 월별 정기 결제 완료 이력. 완료 당시 카드/항목명/금액 스냅샷을 보존한다. */
export interface RecurringCompletionRecord {
  /** YYYY-MM */
  month: string;
  itemId: string;
  cardId: string;
  cardName: string;
  itemName: string;
  /** 완료 당시 예정 금액 */
  plannedAmount: number;
  /** 실제 결제금액(사용내역과 동일) */
  amount: number;
  /** 연결된 사용내역 id */
  entryId: string;
  completedAt: string;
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
  recurringItems: RecurringItemRecord[];
  recurringCompletions: RecurringCompletionRecord[];
  dinnerCalculator: DinnerSettings;
  meta: MetaRecord[];
}

export interface BackupFile {
  app: 'CardPerformanceManager';
  version: number;
  exportedAt: string;
  data: BackupPayload;
}

/** 복원 전 전체 데이터를 이 기기에 보관하는 안전 사본. 백업 파일에는 포함하지 않는다. */
export interface RestoreSafetyRecord {
  id: string;
  createdAt: string;
  backup: BackupFile;
}

/** 검증에 실패한 현재 데이터를 원본 그대로 보관하는 복구용 사본. 운영 테이블로 복원하지 않는다. */
export interface RestoreRecoveryRecord {
  id: string;
  createdAt: string;
  backup: unknown;
  validationErrors: string[];
}
