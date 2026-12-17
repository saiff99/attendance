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

/**
 * Generates a Roll-Number-sorted CSV string containing both Present and ABSENT students
 * in the main register, followed by a dedicated Absent Roll Call summary section at the bottom.
 */
export function buildSessionAttendanceCSV(
  logs: Array<{
    status?: string | null;
    capture_mode?: string | null;
    recorded_at: string;
    students?: { full_name?: string | null; student_roll?: string | number | null } | null;
  }>,
  absentStudents: Array<{ full_name?: string | null; student_roll?: string | number | null }>
): string {
  const headers = ["Roll Number", "Full Name", "Status", "Capture Mode", "Date & Time Recorded"];

  const presentEntries = (logs || []).map((log) => ({
    roll: log.students?.student_roll || "N/A",
    name: log.students?.full_name || "Unknown",
    status: log.status || "Present",
    captureMode: log.capture_mode || "Live Scan",
    time: new Date(log.recorded_at).toLocaleString([], {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }),
  }));

  const sortedAbsent = [...(absentStudents || [])].sort((a, b) =>
    compareRollNumbers(a.student_roll, b.student_roll)
  );

  const absentEntries = sortedAbsent.map((s) => ({
    roll: s.student_roll || "N/A",
    name: s.full_name || "Unknown",
    status: "ABSENT",
    captureMode: "—",
    time: "—",
  }));

  // 1. Top Section: Only Present students sorted ascending by Roll Number
  const sortedPresentEntries = [...presentEntries].sort((a, b) =>
    compareRollNumbers(a.roll, b.roll)
  );

  const formatCsvRow = (e: {
    roll: string | number;
    name: string;
    status: string;
    captureMode: string;
    time: string;
  }) =>
    [e.roll, e.name, e.status, e.captureMode, e.time]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(",");

  const presentRows = sortedPresentEntries.map(formatCsvRow);

  // 2. Bottom Section: Dedicated ABSENT (N) list sorted ascending by Roll Number
  const absentSectionRows =
    absentEntries.length > 0
      ? [
          "",
          `"ABSENT (${absentEntries.length})","","","",""`,
          headers.join(","),
          ...absentEntries.map(formatCsvRow),
        ]
      : [
          "",
          `"ABSENT (0)","","","",""`,
          `"All enrolled students are present","","","",""`,
        ];

  return [headers.join(","), ...presentRows, ...absentSectionRows].join("\n");
}
