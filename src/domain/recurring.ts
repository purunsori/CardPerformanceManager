/** 정기 결제 항목명 검증 */
export function parseRecurringItemName(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length === 0) return { ok: false, error: '결제 항목명을 입력해 주세요.' };
  if (value.length > 40) return { ok: false, error: '결제 항목명은 40자 이내로 입력해 주세요.' };
  return { ok: true, value };
}

export const RECURRING_NAME_MAX_LENGTH = 40;
