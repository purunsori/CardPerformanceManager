import { compareMonths, seoulMonthKey } from '../domain/month';
import type { Category } from '../domain/types';

export interface CategoryTheme {
  /** 카드/요약 패널의 배경과 테두리 */
  card: string;
  /** 분류 배지 */
  badge: string;
  /** 진행률 막대 채움색 */
  progress: string;
  /** 분류명 강조 텍스트 */
  label: string;
}

/**
 * 필수/선택 카드의 색상 체계.
 * 메인 화면과 카드 상세 화면이 같은 값을 사용하도록 한 곳에서 관리한다.
 * 카드 목록, 상세, 분류 요약에 같은 배경과 왼쪽 강조선을 적용한다.
 */
export const CATEGORY_THEME: Record<Category, CategoryTheme> = {
  required: {
    card: 'category-surface border-blue-300 border-l-[6px] border-l-blue-700 bg-[#DBEAFE] dark:border-blue-800 dark:border-l-blue-300 dark:bg-[#193B70]',
    badge: 'bg-blue-200 text-blue-900 dark:bg-blue-950 dark:text-blue-100',
    progress: 'bg-blue-700 dark:bg-blue-300',
    label: 'text-blue-900 dark:text-blue-100',
  },
  optional: {
    card: 'category-surface border-orange-300 border-l-[6px] border-l-orange-700 bg-orange-100 dark:border-orange-800 dark:border-l-orange-300 dark:bg-orange-950',
    badge: 'bg-orange-200 text-orange-900 dark:bg-orange-900 dark:text-orange-100',
    progress: 'bg-orange-700 dark:bg-orange-300',
    label: 'text-orange-900 dark:text-orange-100',
  },
};

export const COMPLETED_BADGE = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200';

/** 열람 중인 월과 실제 현재 월, 보관 월을 구분해 보관 카드 안내 문구를 만든다. */
export function archivedCardNotice(month: string, archivedAt: string | null | undefined): string | null {
  if (!archivedAt) return null;
  const archivedMonth = seoulMonthKey(new Date(archivedAt));
  const actualMonth = seoulMonthKey();
  if (month === actualMonth && month === archivedMonth) {
    return '이번 달 집계 포함 · 다음 달부터 제외';
  }
  if (compareMonths(month, actualMonth) < 0) {
    return '과거 기록 · 해당 월 집계 포함';
  }
  return '보관됨 · 기존 내역만 표시';
}
