"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import {
  X,
  Search,
  UserCheck,
  UserX,
  Loader2,
  RotateCcw,
  Check,
  ScanFace,
} from "lucide-react";
import { useModalBehavior } from "@/hooks";
import { isCohortMatching } from "@/lib/cohort";
import { compareRollNumbers } from "@/lib/sortUtils";
import { toast } from "@/components/Toast";

interface LogRecord {
  id: string;
  session_id: string;
  student_id: string;
  status?: string;
  capture_mode?: string;
  recorded_at: string;
  students?: {
    id?: string;
    student_roll?: string | number | null;
    full_name?: string | null;
  } | null;
}

interface StudentRecord {
  id: string;
  student_roll?: string | number | null;
  full_name?: string | null;
  academic_year?: string | null;
}

export interface ManageSessionAttendanceModalProps {
  isOpen: boolean;
  session: {
    id: string;
    class_name: string;
    created_at?: string;
  } | null;
  onClose: () => void;
  onAttendanceChanged?: () => void;
}

export function ManageSessionAttendanceModal({
  isOpen,
  session,
  onClose,
  onAttendanceChanged,
}: ManageSessionAttendanceModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<"absent" | "present">("absent");
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [cohortStudents, setCohortStudents] = useState<StudentRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [hasMutated, setHasMutated] = useState(false);

  const handleClose = useCallback(() => {
    if (hasMutated && onAttendanceChanged) {
      onAttendanceChanged();
    }
    setHasMutated(false);
    setSearchQuery("");
    onClose();
  }, [hasMutated, onAttendanceChanged, onClose]);

  useModalBehavior({
    isOpen,
    onClose: handleClose,
    modalRef,
  });

  useEffect(() => {
    if (!isOpen || !session?.id) return;
    let cancelled = false;
    const fetchRoster = async () => {
      setIsLoading(true);
      setErrorText(null);
      try {
        const [logsRes, sessionRes, studentsRes] = await Promise.all([
          fetch(`/api/attendance/session/${encodeURIComponent(session.id)}`),
          fetch(`/api/sessions/${encodeURIComponent(session.id)}`),
          fetch("/api/students"),
        ]);

        const logsData = await logsRes.json();
        if (!logsRes.ok) {
          throw new Error(logsData.error || "Failed to load attendance logs.");
        }

        const sessionData = sessionRes.ok ? await sessionRes.json() : null;
        const studentsData = studentsRes.ok ? await studentsRes.json() : null;

        const targetYear = sessionData?.session?.target_academic_year || "All";
        const allStudents: StudentRecord[] = studentsData?.students || [];
        const matching = allStudents.filter((s) =>
          isCohortMatching(targetYear, s.academic_year || undefined)
        );

        if (!cancelled) {
          setActiveTab("absent");
          setSearchQuery("");
          setHasMutated(false);
          setLogs(logsData.logs || []);
          setCohortStudents(matching);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorText(err instanceof Error ? err.message : "Failed to load session data.");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };
    void fetchRoster();
    return () => {
      cancelled = true;
    };
  }, [isOpen, session?.id]);

  const presentIds = useMemo(() => new Set(logs.map((l) => l.student_id)), [logs]);

  const sortedPresentLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = !q
      ? [...logs]
      : logs.filter((l) => {
          const name = (l.students?.full_name || "").toLowerCase();
          const roll = String(l.students?.student_roll || "").toLowerCase();
          return name.includes(q) || roll.includes(q);
        });
    return filtered.sort((a, b) =>
      compareRollNumbers(a.students?.student_roll, b.students?.student_roll)
    );
  }, [logs, searchQuery]);

  const absentStudents = useMemo(
    () => cohortStudents.filter((s) => !presentIds.has(s.id)),
    [cohortStudents, presentIds]
  );

  const sortedAbsentStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = !q
      ? [...absentStudents]
      : absentStudents.filter((s) => {
          const name = (s.full_name || "").toLowerCase();
          const roll = String(s.student_roll || "").toLowerCase();
          return name.includes(q) || roll.includes(q);
        });
    return filtered.sort((a, b) => compareRollNumbers(a.student_roll, b.student_roll));
  }, [absentStudents, searchQuery]);

  const handleMarkPresent = async (student: StudentRecord) => {
    if (!session?.id || busyId) return;
    setBusyId(student.id);
    try {
      const res = await fetch("/api/attendance/mark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: session.id,
          student_id: student.id,
          status: "Present",
          capture_mode: "Manual Entry",
          confidence_score: 1.0,
          recorded_at: new Date().toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to mark student present.");
      }

      const newLog: LogRecord = data.attendance || {
        id: data.id || `temp_${student.id}`,
        session_id: session.id,
        student_id: student.id,
        status: "Present",
        capture_mode: "Manual Entry",
        recorded_at: new Date().toISOString(),
        students: {
          id: student.id,
          student_roll: student.student_roll,
          full_name: student.full_name,
        },
      };

      if (!newLog.students) {
        newLog.students = {
          id: student.id,
          student_roll: student.student_roll,
          full_name: student.full_name,
        };
      }

      setLogs((prev) => {
        if (prev.some((l) => l.student_id === student.id)) return prev;
        return [...prev, newLog];
      });
      setHasMutated(true);
      toast.success(`Marked ${student.full_name || student.student_roll} present.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark present.");
    } finally {
      setBusyId(null);
    }
  };

  const handleUndoPresent = async (log: LogRecord) => {
    if (busyId) return;
    setBusyId(log.id);
    try {
      const res = await fetch(`/api/attendance/mark?id=${encodeURIComponent(log.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to remove attendance record.");
      }
      setLogs((prev) => prev.filter((item) => item.id !== log.id));
      setHasMutated(true);
      toast.success(
        `Moved ${log.students?.full_name || log.students?.student_roll || "student"} to Absent.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark absent.");
    } finally {
      setBusyId(null);
    }
  };

  if (!isOpen || !session) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="manage-session-attendance-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div
        ref={modalRef}
        className="w-full max-w-xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/90 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3
              id="manage-session-attendance-title"
              className="text-sm sm:text-base font-bold text-gray-900 dark:text-white truncate"
            >
              Edit Attendance
            </h3>
            <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">
              {session.class_name}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href={`/live-scan?session_id=${encodeURIComponent(session.id)}`}
              prefetch={false}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-600/15 hover:bg-indigo-600/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition"
              title="Open full Live Scan camera screen for this session"
            >
              <ScanFace className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open Live Scan</span>
            </Link>
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-800 transition cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs & Search */}
        <div className="p-3 sm:p-4 border-b border-gray-200 dark:border-slate-800/80 space-y-2.5 shrink-0 bg-white dark:bg-slate-950">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-gray-100 dark:bg-slate-900 border border-gray-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab("absent")}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === "absent"
                  ? "bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-sm border border-rose-500/20"
                  : "text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <UserX className="w-3.5 h-3.5" />
              <span>Absent ({absentStudents.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("present")}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === "present"
                  ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm border border-emerald-500/20"
                  : "text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Present ({logs.length})</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${activeTab} student name or roll...`}
              style={{ fontSize: "16px" }}
              className="w-full bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition"
            />
          </div>
        </div>

        {/* Body List */}
        <div className="flex-1 min-h-[200px] overflow-y-auto p-3 sm:p-4 space-y-1.5">
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-gray-500 dark:text-slate-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
              <span>Loading attendance roster...</span>
            </div>
          ) : errorText ? (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
              {errorText}
            </div>
          ) : activeTab === "absent" ? (
            sortedAbsentStudents.length === 0 ? (
              <p className="py-10 text-center text-xs text-gray-500 dark:text-slate-400">
                {searchQuery.trim()
                  ? "No matching absent students found."
                  : "All enrolled students are marked present!"}
              </p>
            ) : (
              sortedAbsentStudents.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-slate-900/70 border border-gray-200 dark:border-slate-800 hover:border-emerald-500/40 transition"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                      {s.full_name || "Unknown"}
                    </p>
                    <p className="text-[11px] font-mono text-gray-500 dark:text-slate-400">
                      Roll: {s.student_roll || "N/A"}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => handleMarkPresent(s)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {busyId === s.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Mark Present</span>
                  </button>
                </div>
              ))
            )
          ) : sortedPresentLogs.length === 0 ? (
            <p className="py-10 text-center text-xs text-gray-500 dark:text-slate-400">
              {searchQuery.trim()
                ? "No matching present students found."
                : "No students marked present in this session yet."}
            </p>
          ) : (
            sortedPresentLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-slate-900/70 border border-gray-200 dark:border-slate-800 hover:border-rose-500/40 transition"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                    {log.students?.full_name || "Unknown"}
                  </p>
                  <p className="text-[11px] font-mono text-gray-500 dark:text-slate-400">
                    Roll: {log.students?.student_roll || "N/A"}
                    {log.capture_mode ? ` • ${log.capture_mode}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleUndoPresent(log)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer disabled:opacity-50 shrink-0"
                  title="Move back to Absent"
                >
                  {busyId === log.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  <span>Mark Absent</span>
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/80 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-1.5 rounded-lg bg-gray-200 hover:bg-gray-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-gray-800 dark:text-slate-200 transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
