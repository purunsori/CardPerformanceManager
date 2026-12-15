import type { Category } from '../domain/types';

export interface CategoryTheme {
  /** 카드/요약 패널의 배경과 테두리 */
  card: string;
  /** 카드 타일 상호작용 색상 */
  interactive: string;
  /** 분류 배지 */
  badge: string;
  /** 진행률 막대 채움색 */
  progress: string;
  /** 분류 요약 패널 */
  summary: string;
  /** 분류명 강조 텍스트 */
  label: string;
}

/**
 * 필수/선택 카드의 색상 체계.
 * 메인 화면과 카드 상세 화면이 같은 값을 사용하도록 한 곳에서 관리한다.
 * 완료 상태는 초록색 배지로 별도 표시하고, 분류 색상은 유지한다.
 */
export const CATEGORY_THEME: Record<Category, CategoryTheme> = {
  required: {
    card: 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/50',
    interactive:
      'hover:border-blue-400 active:bg-blue-100/70 dark:hover:border-blue-700 dark:active:bg-blue-900/50',
    badge: 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300',
    progress: 'bg-blue-500 dark:bg-blue-400',
    summary: 'border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950/40',
    label: 'text-blue-700 dark:text-blue-300',
  },
  optional: {
    card: 'border-orange-300 bg-orange-50 dark:border-orange-800 dark:bg-orange-950/50',
    interactive:
      'hover:border-orange-400 active:bg-orange-100/70 dark:hover:border-orange-700 dark:active:bg-orange-900/50',
    badge: 'bg-orange-100 text-orange-700 dark:bg-orange-900/60 dark:text-orange-300',
    progress: 'bg-orange-500 dark:bg-orange-400',
    summary: 'border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/40',
    label: 'text-orange-700 dark:text-orange-300',
  },
};
