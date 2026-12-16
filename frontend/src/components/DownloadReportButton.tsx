"use client";

import { useState } from "react";
import { DownloadCloud, Loader2 } from "lucide-react";
import { toast } from "@/components/Toast";
import { compareRollNumbers } from "@/lib/sortUtils";

export default function DownloadReportButton({ sessionId, sessionName }: { sessionId: string, sessionName: string }) {
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      // Fetch attendance records for this session via secure API route
      const res = await fetch(`/api/attendance/session/${sessionId}`);
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error || 'Failed to fetch attendance records.');
      const data = resData.logs || [];

      if (!data || data.length === 0) {
        toast.warning("No attendance records found for this session.");
        setIsDownloading(false);
        return;
      }

      // Generate CSV content
      const headers = ["Roll Number", "Student Name", "Date & Time Recorded", "Status"];
      
      const csvRows = [headers.join(",")];
      
      // Sort exported rows ascending by Roll Number
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sortedData = [...data].sort((a: any, b: any) =>
        compareRollNumbers(a.students?.student_roll, b.students?.student_roll)
      );

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sortedData.forEach((record: any) => {
        const roll = `"${record.students?.student_roll || "N/A"}"`;
        const name = `"${record.students?.full_name || "Unknown"}"`;
        const time = `"${new Date(record.recorded_at).toLocaleString([], {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
          hour12: true
        })}"`;
        const status = `"${record.status || "Present"}"`;
        
        csvRows.push([roll, name, time, status].join(","));
      });
      
      const csvContent = csvRows.join("\n");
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
