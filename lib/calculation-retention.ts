export const RETENTION_UNITS = ["days", "months", "years"] as const;
export type RetentionUnit = (typeof RETENTION_UNITS)[number];

export type RetentionPolicy = {
  enabled: boolean;
  amount: number;
  unit: RetentionUnit;
};

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  enabled: false,
  amount: 30,
  unit: "days",
};

export const MAX_RETENTION_AMOUNT: Record<RetentionUnit, number> = {
  days: 36_500,
  months: 1_200,
  years: 100,
};

export function validRetentionPolicy(value: unknown): value is RetentionPolicy {
  if (!value || typeof value !== "object") return false;
  const policy = value as Partial<RetentionPolicy>;
  return (
    typeof policy.enabled === "boolean" &&
    Number.isInteger(policy.amount) &&
    RETENTION_UNITS.includes(policy.unit as RetentionUnit) &&
    (policy.amount ?? 0) >= 1 &&
    (policy.amount ?? 0) <= MAX_RETENTION_AMOUNT[policy.unit as RetentionUnit]
  );
}

export function retentionCutoff(savedAt: Date, amount: number, unit: RetentionUnit) {
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_RETENTION_AMOUNT[unit])
    throw new RangeError("Retention amount must be a positive 32-bit integer.");
  if (!RETENTION_UNITS.includes(unit)) throw new RangeError("Invalid retention unit.");

  const cutoff = new Date(savedAt.getTime());
  if (unit === "days") {
    cutoff.setUTCDate(cutoff.getUTCDate() - amount);
    return cutoff;
  }

  const monthIndex = cutoff.getUTCFullYear() * 12 + cutoff.getUTCMonth();
  const shiftedMonth = monthIndex - amount * (unit === "years" ? 12 : 1);
  const year = Math.floor(shiftedMonth / 12);
  const month = shiftedMonth - year * 12;
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCFullYear(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  cutoff.setUTCDate(Math.min(day, lastDay));
  return cutoff;
}
