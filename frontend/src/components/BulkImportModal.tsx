"use client";

import { useState, useRef } from "react";
import { X, UploadCloud, FileSpreadsheet, Download, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import type ExcelJS from "exceljs";
// Bulk Import Modal Component
import { cleanPhoneNumber } from "@/lib/studentContact";
import { useModalBehavior } from "@/hooks";

let cachedExcelJS: typeof ExcelJS | null = null;

async function getExcelJS(): Promise<typeof ExcelJS> {
  if (!cachedExcelJS) {
    const mod = await import("exceljs");
    cachedExcelJS = ((mod as unknown as { default?: typeof ExcelJS }).default || mod) as typeof ExcelJS;
  }
  return cachedExcelJS;
}

interface BulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultAcademicYear?: string | null;
  onSuccess: () => void;
}

interface ParsedStudentRow {
  student_roll: string;
  full_name: string;
  academic_year: string;
  email?: string;
  parent_phone?: string;
  valid: boolean;
  error?: string;
}

export function BulkImportModal({
  isOpen,
  onClose,
  defaultAcademicYear,
  onSuccess,
}: BulkImportModalProps) {
  const [selectedYear, setSelectedYear] = useState<string>(defaultAcademicYear || "1st Year");
  const selectedBatch = "All";
  const useFileYear = !defaultAcademicYear;
  const [file, setFile] = useState<File | null>(null);
  const [parsedData, setParsedData] = useState<ParsedStudentRow[]>([]);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importStatus, setImportStatus] = useState<"idle" | "success" | "error">("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "invalid">("all");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const resetState = () => {
    setFile(null);
    setParsedData([]);
    setFilterStatus("all");
    setIsProcessingFile(false);
    setIsImporting(false);
    setImportProgress(0);
    setImportStatus("idle");
    setStatusMessage("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  useModalBehavior({
    isOpen,
    onClose: handleClose,
    modalRef,
    disableEscape: isImporting,
  });

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0];
    if (!uploadedFile) return;

    setFile(uploadedFile);
    setIsProcessingFile(true);
    setImportStatus("idle");
    setStatusMessage("");

    try {
      const buffer = await uploadedFile.arrayBuffer();
      const rawRows: Record<string, unknown>[] = [];

      if (uploadedFile.name.toLowerCase().endsWith(".csv")) {
        const text = new TextDecoder().decode(buffer);
        const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length > 0) {
          const headerCols = lines[0].split(",").map(c => c.replace(/^["']|["']$/g, "").trim());
          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(",").map(c => c.replace(/^["']|["']$/g, "").trim());
            const rowObj: Record<string, unknown> = {};
            headerCols.forEach((h, idx) => {
              if (h) rowObj[h] = cols[idx] || "";
            });
            if (Object.keys(rowObj).length > 0) rawRows.push(rowObj);
          }
        }
      } else {
        const ExcelJS = await getExcelJS();
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer);
        const worksheet = workbook.worksheets[0];

        if (worksheet) {
          const headers: Record<number, string> = {};
          worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) {
              row.eachCell((cell, colNumber) => {
                headers[colNumber] = String(cell.value ?? "").trim();
              });
            } else {
              const rowObj: Record<string, unknown> = {};
              row.eachCell((cell, colNumber) => {
                const header = headers[colNumber];
                if (header) {
                  let val: unknown = cell.value;
                  if (val && typeof val === "object") {
                    const obj = val as Record<string, unknown>;
                    if ("result" in obj) val = obj.result;
                    else if ("text" in obj) val = obj.text;
                    else if ("richText" in obj && Array.isArray(obj.richText)) {
                      val = (obj.richText as Array<{ text?: string }>).map((t) => t.text || "").join("");
                    }
                  }
                  rowObj[header] = val !== null && val !== undefined ? String(val).trim() : "";
                }
              });
              if (Object.keys(rowObj).length > 0) {
                rawRows.push(rowObj);
              }
            }
          });
        }
      }

      if (rawRows.length === 0) {
        setImportStatus("error");
        setStatusMessage("The uploaded file contains no data rows.");
        setIsProcessingFile(false);
        return;
      }

      // Auto-detect column headers
      const firstRow = rawRows[0];
      const keys = Object.keys(firstRow);

      const rollKey = keys.find(k => /roll|id|reg|number/i.test(k)) || keys[0];
      const nameKey = keys.find(k => /name|student|full/i.test(k)) || (keys.length > 1 ? keys[1] : "");
      const yearKey = keys.find(k => /year|academic|cohort|grade/i.test(k));
      const batchKey = keys.find(k => /batch|section|group|division|sec/i.test(k));
      const emailKey = keys.find(k => /email|mail/i.test(k));
      const phoneKey = keys.find(k => /phone|parent|guardian|mobile|whatsapp|contact/i.test(k));

      const parsed: ParsedStudentRow[] = rawRows.map((row) => {
        const roll = String(row[rollKey] || "").trim();
        const name = String(row[nameKey] || "").trim();
        let year = selectedYear;

        if (yearKey && row[yearKey]) {
          const rawYear = String(row[yearKey]).trim();
          if (/1|first/i.test(rawYear)) year = "1st Year";
          else if (/2|second/i.test(rawYear)) year = "2nd Year";
          else if (/3|third/i.test(rawYear)) year = "3rd Year";
          else if (/4|fourth/i.test(rawYear)) year = "4th Year";
          else year = rawYear;
        }

        let batch = selectedBatch;
        if (batchKey && row[batchKey]) {
          const rawBatch = String(row[batchKey]).trim();
          if (/a\b|group a|batch a/i.test(rawBatch)) batch = "Group A";
          else if (/b\b|group b|batch b/i.test(rawBatch)) batch = "Group B";
          else if (/c\b|group c|batch c/i.test(rawBatch)) batch = "Group C";
          else if (/d\b|group d|batch d/i.test(rawBatch)) batch = "Group D";
          else if (rawBatch) batch = rawBatch;
        }

        const finalYear = batch && batch !== "All" && !year.includes("(")
          ? `${year} (${batch})`
          : year;

        const rawPhone = phoneKey && row[phoneKey] ? String(row[phoneKey]).trim() : undefined;
        const parentPhone = rawPhone ? cleanPhoneNumber(rawPhone) : undefined;

        const valid = roll.length > 0 && name.length > 0;
        let error = "";
        if (!roll) error = "Missing Roll";
        else if (!name) error = "Missing Name";

        return {
          student_roll: roll,
          full_name: name,
          academic_year: finalYear,
          email: emailKey && row[emailKey] ? String(row[emailKey]).trim() : undefined,
          parent_phone: parentPhone,
          valid,
          error,
        };
      })
      .filter(r => r.student_roll || r.full_name) // Filter out totally blank rows
      .sort((a, b) => (a.student_roll || '').localeCompare(b.student_roll || '', undefined, { numeric: true, sensitivity: 'base' }));

      setParsedData(parsed);
    } catch (err: unknown) {
      console.error("Error reading file:", err);
      setImportStatus("error");
      setStatusMessage("Failed to parse the file. Please ensure it is a valid .xlsx, .xls, or .csv file.");
    } finally {
      setIsProcessingFile(false);
    }
  };

  const downloadSampleTemplate = async () => {
    try {
      const sampleData = [
        {
          roll: "26001",
          name: "MORSALIM MONDAL",
          year: selectedYear || "1st Year",
          group: "Group A",
        },
        {
          roll: "26101",
          name: "SK SAIFUDDIN",
          year: selectedYear || "1st Year",
          group: "Group B",
        },
        {
          roll: "26201",
          name: "RAHUL ROY",
          year: selectedYear || "1st Year",
          group: "Group C",
        },
        {
          roll: "26301",
          name: "ANANYA SEN",
          year: selectedYear || "1st Year",
          group: "Group D",
        },
      ];

      const ExcelJS = await getExcelJS();
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet("Students");
      worksheet.columns = [
        { header: "Roll Number", key: "roll", width: 15 },
        { header: "Full Name", key: "name", width: 25 },
        { header: "Academic Year", key: "year", width: 18 },
        { header: "Group", key: "group", width: 15 },
      ];

      sampleData.forEach((row) => worksheet.addRow(row));

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "student_import_template.xlsx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      console.error("Error generating sample template:", err);
      setImportStatus("error");
      setStatusMessage("Failed to generate sample template. Please try again.");
    }
  };

  const handleImportSubmit = async () => {
    const validStudents = parsedData.filter(p => p.valid);
    if (validStudents.length === 0) {
      setImportStatus("error");
      setStatusMessage("No valid student rows to import.");
      return;
    }

    setIsImporting(true);
    setImportStatus("idle");
    setImportProgress(25);

    try {
      setImportProgress(50);
      const res = await fetch('/api/students/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          students: validStudents,
          selectedYear,
          useFileYear,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to import students.');

      setImportProgress(100);
      setImportStatus("success");
      setStatusMessage(
        `Successfully imported ${validStudents.length} students (${data.insertedCount || 0} new enrolled, ${data.updatedCount || 0} updated). You can now setup their Face IDs anytime!`
      );

      setTimeout(() => {
        onSuccess();
        handleClose();
      }, 2000);
    } catch (err: unknown) {
      console.error("Error during bulk import:", err);
      setImportStatus("error");
      const message = err instanceof Error ? err.message : "Failed to import students. Please check your network and try again.";
      setStatusMessage(message);
    } finally {
      setIsImporting(false);
    }
  };

  const validCount = parsedData.filter(p => p.valid).length;
  const invalidCount = parsedData.length - validCount;
  const displayedRows = filterStatus === "invalid"
    ? parsedData.filter((p) => !p.valid)
    : parsedData;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isImporting) {
          handleClose();
        }
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col border border-gray-200 dark:border-gray-800 shadow-2xl overflow-hidden outline-none"
      >
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/30">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400">
              <FileSpreadsheet className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <h2 id="bulk-import-title" className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white">
                Bulk Import Students
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Upload Excel (.xlsx, .xls) or CSV file with names and roll numbers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            aria-label="Close bulk import modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          
          {/* Top Options: Academic Year selection & Sample download */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200/60 dark:border-gray-700/60">
            <div className="flex items-center space-x-2">
              <label htmlFor="year-select" className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                Target Year:
              </label>
              <select
                id="year-select"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="text-xs font-medium bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              >
                <option value="1st Year">1st Year</option>
                <option value="2nd Year">2nd Year</option>
                <option value="3rd Year">3rd Year</option>
                <option value="4th Year">4th Year</option>
              </select>
            </div>

            <button
              onClick={downloadSampleTemplate}
              className="inline-flex items-center text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Download Sample Excel
            </button>
          </div>

          {/* Upload Dropzone */}
          {!file ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-indigo-500 dark:hover:border-indigo-500 rounded-2xl p-8 flex flex-col items-center justify-center text-center cursor-pointer bg-gray-50/50 dark:bg-gray-800/20 hover:bg-indigo-50/20 dark:hover:bg-indigo-900/10 transition-all group"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx, .xls, .csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform shadow-inner">
                <UploadCloud className="w-7 h-7" />
              </div>
              <p className="text-sm font-semibold text-gray-900 dark:text-white">
                Click to browse or drag & drop Excel / CSV
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Supports columns: <span className="font-mono font-medium text-gray-700 dark:text-gray-300">Roll Number, Full Name, Academic Year</span>
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Selected File Summary */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/50">
                <div className="flex items-center space-x-3 truncate">
                  <FileSpreadsheet className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <div className="truncate">
                    <p className="text-xs font-bold text-gray-900 dark:text-white truncate">{file.name}</p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      {(file.size / 1024).toFixed(1)} KB • {parsedData.length} records parsed
                    </p>
                  </div>
                </div>
                <button
                  onClick={resetState}
                  disabled={isImporting}
                  className="text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400 hover:underline px-2 py-1"
                >
                  Change File
                </button>
              </div>

              {/* Status & Stats */}
              <div className="flex items-center justify-between text-xs flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-gray-600 dark:text-gray-300 font-medium">
                    Ready to import: <span className="text-emerald-600 dark:text-emerald-400 font-bold">{validCount} valid</span>
                  </span>
                  {invalidCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterStatus((prev) => (prev === "all" ? "invalid" : "all"))}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                        filterStatus === "invalid"
                          ? "bg-amber-600 text-white"
                          : "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60"
                      }`}
                    >
                      {filterStatus === "invalid" ? "Show All Rows" : `Show ${invalidCount} Invalid`}
                    </button>
                  )}
                </div>
                <span className="text-gray-500 dark:text-gray-400 text-[11px] font-medium">
                  Showing all {displayedRows.length} records (scroll to review)
                </span>
              </div>

              {/* Preview Table */}
              <div className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden max-h-64 sm:max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs divide-y divide-gray-200 dark:divide-gray-800">
                  <thead className="bg-slate-100 dark:bg-slate-800 sticky top-0 z-10 font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 shadow-sm">
                    <tr>
                      <th className="py-2.5 px-2.5 text-center text-gray-400 dark:text-gray-400 w-10">#</th>
                      <th className="py-2.5 px-3">Roll Number</th>
                      <th className="py-2.5 px-3">Full Name</th>
                      <th className="py-2.5 px-3">Year</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800/50 bg-white dark:bg-gray-900">
                    {displayedRows.map((row, i) => {
                      const originalIndex = parsedData.indexOf(row) + 1;
                      return (
                        <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors">
                          <td className="py-2 px-2.5 text-center text-[11px] font-mono text-gray-400 dark:text-gray-500 select-none">
                            {originalIndex}
                          </td>
                          <td className="py-2 px-3 font-mono font-medium text-gray-900 dark:text-gray-100">
                            {row.student_roll || <span className="text-red-500 italic">Empty</span>}
                          </td>
                          <td className="py-2 px-3 text-gray-800 dark:text-gray-200">
                            {row.full_name || <span className="text-red-500 italic">Empty</span>}
                          </td>
                          <td className="py-2 px-3 text-gray-500 dark:text-gray-400">
                            {row.academic_year}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {row.valid ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                                Valid
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-400">
                                {row.error}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Status / Error / Success Message */}
          {statusMessage && (
            <div
              className={`p-3.5 rounded-xl text-xs flex items-start space-x-2.5 ${
                importStatus === "success"
                  ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                  : importStatus === "error"
                  ? "bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800"
                  : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300"
              }`}
            >
              {importStatus === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : importStatus === "error" ? (
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              ) : null}
              <p className="flex-1 font-medium leading-relaxed">{statusMessage}</p>
            </div>
          )}

          {/* Progress bar during import */}
          {isImporting && (
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between text-xs font-semibold text-gray-700 dark:text-gray-300">
                <span>Importing records to database...</span>
                <span>{importProgress}%</span>
              </div>
              <div className="w-full bg-gray-200 dark:bg-gray-700 h-2 rounded-full overflow-hidden">
                <div
                  className="bg-indigo-600 h-2 rounded-full transition-all duration-300 ease-out"
                  style={{ width: `${importProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/30 flex items-center justify-between">
          <button
            type="button"
            onClick={handleClose}
            disabled={isImporting}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl transition-colors disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleImportSubmit}
            disabled={isImporting || validCount === 0 || isProcessingFile}
            className="inline-flex items-center px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isImporting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Importing ({validCount})...
              </>
            ) : (
              <>
                <FileSpreadsheet className="w-4 h-4 mr-2" />
                Import {validCount > 0 ? `${validCount} Students` : "Students"}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
