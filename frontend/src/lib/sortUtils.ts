/**
 * Natural ascending comparator for student roll numbers (e.g., 26003, 26004, ..., 26126).
 * Keeps empty / missing roll numbers at the end.
 */
export function compareRollNumbers(
  aRoll: string | number | null | undefined,
  bRoll: string | number | null | undefined
): number {
  const aStr = (aRoll ?? "").toString().trim();
  const bStr = (bRoll ?? "").toString().trim();
  if (!aStr && !bStr) return 0;
  if (!aStr) return 1;
  if (!bStr) return -1;
  return aStr.localeCompare(bStr, undefined, { numeric: true, sensitivity: "base" });
}
