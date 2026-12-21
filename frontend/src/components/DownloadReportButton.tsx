"use client";

import { useState } from "react";
import { DownloadCloud, Loader2 } from "lucide-react";
import { toast } from "@/components/Toast";
import { buildSessionAttendanceCSV } from "@/lib/sortUtils";
import { isCohortMatching } from "@/lib/cohort";

export default function DownloadReportButton({ sessionId, sessionName }: { sessionId: string, sessionName: string }) {
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      // Fetch session logs, session cohort metadata, and active students in parallel
      const [logsRes, sessionRes, studentsRes] = await Promise.all([
        fetch(`/api/attendance/session/${sessionId}`),
        fetch(`/api/sessions/${sessionId}`).catch(() => null),
        fetch(`/api/students`).catch(() => null),
      ]);

      const resData = await logsRes.json();
      if (!logsRes.ok) throw new Error(resData.error || 'Failed to fetch attendance records.');
      const logs = resData.logs || [];

      // Compute absent students for this session's target cohort (graceful fallback if unavailable)
      let absentStudents: Array<{ full_name?: string | null; student_roll?: string | number | null }> = [];
      try {
        if (sessionRes?.ok && studentsRes?.ok) {
          const sessionData = await sessionRes.json();
          const studentsData = await studentsRes.json();
          const targetYear = sessionData?.session?.target_academic_year || "All";
          const allStudents = studentsData?.students || [];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const presentIds = new Set(logs.map((l: any) => l.student_id));
          absentStudents = allStudents.filter(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (s: any) => isCohortMatching(targetYear, s.academic_year) && !presentIds.has(s.id)
          );
        }
      } catch {
        // Proceed with Present-only CSV if cohort lookup fails
      }

      if (logs.length === 0 && absentStudents.length === 0) {
        toast.warning("No attendance records found for this session.");
        setIsDownloading(false);
        return;
      }

      // Generate the exact same CSV format as Live Scan Export (Present top + ABSENT (N) bottom, Roll-sorted)
      const csvContent = buildSessionAttendanceCSV(logs, absentStudents);
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      
      // Create a temporary link and trigger download
      const link = document.createElement("a");
      link.href = url;
      // Sanitize filename
      const safeName = sessionName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
      link.setAttribute("download", `attendance_report_${safeName}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success("Attendance report downloaded successfully.");
      
    } catch (error) {
      console.error("Error downloading report:", error);
      toast.error("Failed to download report.");
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <button
      onClick={handleDownload}
      disabled={isDownloading}
      className="inline-flex items-center px-3 py-1.5 border border-gray-300 dark:border-slate-700 shadow-sm text-xs font-medium rounded-md text-gray-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-gray-50 dark:hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      title="Download CSV Report"
    >
      {isDownloading ? (
        <Loader2 className="w-4 h-4 mr-1 animate-spin text-gray-400" />
      ) : (
        <DownloadCloud className="w-4 h-4 mr-1 text-gray-400" />
      )}
      Download
    </button>
  );
}
