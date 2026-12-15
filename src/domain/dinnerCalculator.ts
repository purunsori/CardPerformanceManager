export const DINNER_GROUPS = [
  { field: 'teamMembers', label: '팀원' },
  { field: 'groupLeaders', label: '그룹장' },
  { field: 'contractors', label: '외주' },
] as const;

export const EMPTY_DINNER_COUNTS = {
  teamMembers: 0,
  groupLeaders: 0,
  contractors: 0,
};

export interface DinnerSettings {
  mealPrice: number;
  teamFund: number;
  teamMembers: number;
  groupLeaders: number;
  contractors: number;
}

export const DEFAULT_DINNER_SETTINGS: Readonly<DinnerSettings> = {
  mealPrice: 0,
  teamFund: 0,
  ...EMPTY_DINNER_COUNTS,
};

export function isDinnerNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function parseDinnerNumber(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d*$/.test(text)) return null;
  const value = Number(text);
  return isDinnerNumber(value) ? value : null;
}

export function isDinnerSettings(value: unknown): value is DinnerSettings {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(DEFAULT_DINNER_SETTINGS).every((key) =>
      isDinnerNumber((value as Record<string, unknown>)[key]),
    )
  );
}

/** 손상된 저장값은 필드별로 기본값으로 바꿔 앱이 중단되지 않게 한다. */
export function normalizeDinnerSettings(value: unknown): DinnerSettings {
  const source = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    mealPrice: isDinnerNumber(source.mealPrice) ? source.mealPrice : 0,
    teamFund: isDinnerNumber(source.teamFund) ? source.teamFund : 0,
    teamMembers: isDinnerNumber(source.teamMembers) ? source.teamMembers : 0,
    groupLeaders: isDinnerNumber(source.groupLeaders) ? source.groupLeaders : 0,
    contractors: isDinnerNumber(source.contractors) ? source.contractors : 0,
  };
}

const integerFormat = new Intl.NumberFormat('ko-KR');

export function formatDinnerManwon(won: bigint): string {
  const whole = integerFormat.format(won / 10_000n);
  const fraction = String(won % 10_000n).padStart(4, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export function calculateDinner(settings: DinnerSettings) {
  const mealPrice = BigInt(settings.mealPrice);
  const teamFund = BigInt(settings.teamFund);
  const groups = DINNER_GROUPS.map(({ field, label }) => {
    const count = BigInt(settings[field]);
    return { label, count, cost: count * mealPrice };
  });
  const totalCount = groups.reduce((total, group) => total + group.count, 0n);
  const mealTotal = totalCount * mealPrice;
  return { groups, totalCount, mealTotal, teamFund, total: teamFund + mealTotal };
}

export function dinnerReportLines(settings: DinnerSettings) {
  const { groups, totalCount, mealTotal, teamFund, total } = calculateDinner(settings);
  const breakdown = groups.map(
    (group) => `${group.label} ${integerFormat.format(group.count)}명 (${formatDinnerManwon(group.cost)})`,
  );

  return {
    people: `총 ${integerFormat.format(totalCount)}명 (${formatDinnerManwon(mealTotal)}) / ${breakdown.join(' + ')}`,
    unit: '금액 단위: 만원',
    total: `총 저녁 회식 금액: ${integerFormat.format(total)}원`,
    amounts: `= 팀비 ${integerFormat.format(teamFund)}원 + 총 저녁식대 ${integerFormat.format(mealTotal)}원`,
  };
}
