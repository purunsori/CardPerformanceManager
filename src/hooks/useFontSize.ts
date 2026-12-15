import { useLayoutEffect, useState } from 'react';

export const FONT_SIZE_OPTIONS = [
  { value: '100', label: '기본' },
  { value: '115', label: '크게' },
  { value: '130', label: '매우 크게' },
] as const;

export type FontSize = (typeof FONT_SIZE_OPTIONS)[number]['value'];
const STORAGE_KEY = 'cpm.fontSize';

export function useFontSize() {
  const [fontSize, setFontSize] = useState<FontSize>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return FONT_SIZE_OPTIONS.find(({ value }) => value === saved)?.value ?? '115';
    } catch {
      return '115';
    }
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.fontSize = fontSize;
    try {
      window.localStorage.setItem(STORAGE_KEY, fontSize);
    } catch {
      // 저장소가 차단되어도 현재 세션에는 적용한다.
    }
  }, [fontSize]);

  return { fontSize, setFontSize };
}
