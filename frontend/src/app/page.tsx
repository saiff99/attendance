import { cookies } from "next/headers";
import Link from "next/link";
import nextDynamic from "next/dynamic";
import { Users, UserCheck, CalendarCheck, TrendingUp, ScanFace, ArrowRight } from "lucide-react";
import { supabaseServer } from "@/lib/supabaseServer";
import { getStartOfTodayISO } from "@/lib/dateUtils";
import { verifySessionToken, SESSION_COOKIE_NAME } from "@/lib/serverAuth";
import { RecentClassSessionsTable } from "@/components/RecentClassSessionsTable";
import { decodeSessionMetadata } from "@/lib/geofence";
import { getCachedUserMap } from "@/lib/userCache";

const AttendanceChart = nextDynamic(
  () => import("@/components/AttendanceChart").then((mod) => mod.AttendanceChart),
  {
    loading: () => (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8 animate-pulse">
        <div className="lg:col-span-2 h-72 bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800" />
        <div className="h-72 bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800" />
      </div>
    ),
  }
);

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Fetches attendance rows in 1,000-row chunks to bypass PostgREST's 1,000-row default cap,
 * bounded by MAX_ROWS so Dashboard Weekly Total and 7-day trends remain exact above 1,000 rows.
 */
async function fetchChunkedAttendance<T>(
  columns: string,
  sinceIso: string,
  onlyPresent: boolean
): Promise<T[]> {
  const CHUNK_SIZE = 1000;
  const MAX_ROWS = 20000;
  const rows: T[] = [];
  let from = 0;

  while (from < MAX_ROWS) {
    let query = supabaseServer
      .from('attendance')
      .select(columns)
      .gte('recorded_at', sinceIso)
      .order('recorded_at', { ascending: false })
      .range(from, from + CHUNK_SIZE - 1);

    if (onlyPresent) {
      query = query.eq('status', 'Present');
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < CHUNK_SIZE) break;
    from += CHUNK_SIZE;
  }

  return rows;
}

export default async function Dashboard() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const userSession = sessionCookie ? await verifySessionToken(sessionCookie) : null;
  const isFaculty = userSession?.role === 'Faculty';

  // Get start of today in IST local date
  const startOfToday = getStartOfTodayISO();

  // Fetch attendance for the last 7 days for the chart
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const startDate = sevenDaysAgo.toISOString();

  // Fetch all independent dashboard data concurrently via Promise.all (Eliminates async waterfall)
  const [
    totalStudentsRes,
    todayTotalPresentRes,
    todayAttendanceRecords,
    rawSessionsRes,
    userMap,
    recentAttendance,
  ] = await Promise.all([
    // 1. Total Registered Active Students Count (Excludes archived/graduated students)
    supabaseServer
      .from('students')
      .select('*', { count: 'exact', head: true })
      .eq('is_active', true),

    // 2. Today's Total Present Attendances (Cumulative sum of present records marked today)
    supabaseServer
      .from('attendance')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'Present')
      .gte('recorded_at', startOfToday),

    // 3. Today's Unique Attendance Records (Chunked to bypass 1,000-row cap; skipped for Faculty)
    isFaculty
      ? Promise.resolve([] as Array<{ student_id: string }>)
      : fetchChunkedAttendance<{ student_id: string }>('student_id', startOfToday, true),

    // 4. Recent Active Sessions (utilizes partial composite index idx_sessions_active_created)
    supabaseServer
      .from('sessions')
      .select('id, class_name, instructor_name, created_at, attendance(count)')
      .eq('is_archived', false)
      .neq('class_name', '__SYSTEM_CONFIG__')
      .neq('class_name', '__GEOFENCE_CONFIG__')
      .order('created_at', { ascending: false })
      .limit(80),

    // 5. In-Memory Cached User Map (5-minute TTL, eliminates redundant DB query on every page load)
    getCachedUserMap(),

    // 6. Last 7 days attendance records for Weekly Total & Trends chart (Chunked >1,000 rows; skipped for Faculty)
    isFaculty
      ? Promise.resolve([] as Array<{ status: string; recorded_at: string }>)
      : fetchChunkedAttendance<{ status: string; recorded_at: string }>('status, recorded_at', startDate, false),
  ]);

  const totalStudents = totalStudentsRes.count;
  const todayTotalPresent = todayTotalPresentRes.count;
  const rawSessions = rawSessionsRes.data;

  const uniquePresentStudentIds = new Set((todayAttendanceRecords || []).map(r => r.student_id));
  const todayUniquePresent = uniquePresentStudentIds.size;
  const totalRegistered = totalStudents || 0;
  const todayUniqueAbsent = Math.max(0, totalRegistered - todayUniquePresent);

  const currentFacultyUsername = (userSession?.username || '').trim().toLowerCase().replace(/^@/, '');

  const enrichedRawSessions = (rawSessions || []).map((s) => {
    const meta = decodeSessionMetadata(s.instructor_name || "");
    const rawFacUser = (meta.facultyUsername || "").trim().toLowerCase();
    const facUser = rawFacUser.startsWith("@") ? rawFacUser.slice(1) : rawFacUser;
    return {
      ...s,
      _facultyUsername: facUser,
      creator_name: userMap[facUser] || (meta.facultyUsername ? (meta.facultyUsername.startsWith("@") ? meta.facultyUsername.slice(1) : meta.facultyUsername) : null),
    };
  });

  const facultyOwnSessions = isFaculty && currentFacultyUsername
    ? enrichedRawSessions.filter((s) => s._facultyUsername === currentFacultyUsername)
    : enrichedRawSessions;

  const lastClassPresent = isFaculty
    ? (facultyOwnSessions.length > 0
        ? ((facultyOwnSessions[0].attendance as Array<{ count?: number }>)?.[0]?.count || 0)
        : 0)
    : (rawSessions && rawSessions.length > 0
        ? ((rawSessions[0].attendance as Array<{ count?: number }>)?.[0]?.count || 0)
        : 0);

  const startOfTodayMs = new Date(startOfToday).getTime();
  const facultyTodayTotalPresent = isFaculty
    ? facultyOwnSessions.reduce((sum, s) => {
        const createdMs = new Date(s.created_at).getTime();
        if (!Number.isNaN(createdMs) && createdMs >= startOfTodayMs) {
          return sum + ((s.attendance as Array<{ count?: number }>)?.[0]?.count || 0);
        }
        return sum;
      }, 0)
    : (todayTotalPresent || 0);

  const last7DaysMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    const weekdayStr = d.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' });
    last7DaysMap.set(dateStr, { date: weekdayStr, present: 0, absent: 0 });
  }

  let totalPresentCount = 0;

  if (recentAttendance) {
    recentAttendance.forEach((record) => {
      const dateStr = record.recorded_at.split('T')[0];
      if (last7DaysMap.has(dateStr)) {
        const entry = last7DaysMap.get(dateStr);
        if (record.status === 'Present') {
          entry.present++;
          totalPresentCount++;
        } else {
          entry.absent++;
        }
      }
    });
  }

  const chartData = Array.from(last7DaysMap.values());

  const stats = [
    { name: "Total Students", stat: totalStudents?.toString() || "0", icon: Users, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-100 dark:bg-blue-900/30" },
    { 
      name: "Present Last Class", 
      stat: lastClassPresent.toString(), 
      icon: UserCheck, 
      color: "text-green-600 dark:text-green-400", 
      bg: "bg-green-100 dark:bg-green-900/30" 
    },
    { name: "Today's Total", stat: (todayTotalPresent || 0).toString(), icon: CalendarCheck, color: "text-violet-600 dark:text-violet-400", bg: "bg-violet-100 dark:bg-violet-900/30" },
    { name: "Weekly Total", stat: totalPresentCount.toString(), icon: TrendingUp, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-100 dark:bg-emerald-900/30" },
  ];

  return (
    <div className="w-full min-h-screen bg-gray-50 dark:bg-gray-950 transition-colors duration-300">
      <div className="p-3 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        <div className="mb-6 sm:mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900 dark:text-white">Dashboard Overview</h1>
          <p className="mt-1 text-xs sm:text-sm text-gray-500 dark:text-gray-400">
            Monitor live attendance records and academic lecture sessions.
          </p>
        </div>

        {isFaculty ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6 mb-6 sm:mb-8">
            <div className="relative overflow-hidden rounded-xl bg-white dark:bg-gray-900 p-4 sm:p-6 shadow-sm border border-gray-100 dark:border-gray-800 flex items-center transition-colors duration-300">
              <div className="p-3 sm:p-4 rounded-xl bg-green-100 dark:bg-green-900/30 mr-3 sm:mr-4 shrink-0">
                <UserCheck className="h-6 w-6 sm:h-8 sm:w-8 text-green-600 dark:text-green-400" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">Present Last Class</p>
                <p className="mt-0.5 sm:mt-1 text-2xl sm:text-3xl font-semibold text-gray-900 dark:text-white">{lastClassPresent}</p>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-xl bg-white dark:bg-gray-900 p-4 sm:p-6 shadow-sm border border-gray-100 dark:border-gray-800 flex items-center transition-colors duration-300">
              <div className="p-3 sm:p-4 rounded-xl bg-violet-100 dark:bg-violet-900/30 mr-3 sm:mr-4 shrink-0">
                <CalendarCheck className="h-6 w-6 sm:h-8 sm:w-8 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">Today&apos;s Total</p>
                <p className="mt-0.5 sm:mt-1 text-2xl sm:text-3xl font-semibold text-gray-900 dark:text-white">{facultyTodayTotalPresent}</p>
              </div>
            </div>

            <Link
              href="/live-scan"
              className="group relative overflow-hidden rounded-xl bg-white dark:bg-gray-900 dark:bg-gradient-to-br dark:from-gray-900 dark:to-indigo-950/40 hover:bg-gray-50 dark:hover:to-indigo-950/60 p-4 sm:p-6 shadow-sm border border-indigo-200 dark:border-indigo-500/30 hover:border-indigo-400 dark:hover:border-indigo-400/60 flex items-center justify-between transition-all duration-200 active:scale-[0.98]"
            >
              <div className="flex items-center min-w-0">
                <div className="p-3 sm:p-4 rounded-xl bg-indigo-100 dark:bg-indigo-900/30 mr-3 sm:mr-4 shrink-0">
                  <ScanFace className="h-6 w-6 sm:h-8 sm:w-8 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm sm:text-base font-semibold text-gray-900 dark:text-white">Start Live Scan</p>
                  <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 truncate">Take classroom attendance</p>
                </div>
              </div>
              <ArrowRight className="h-5 w-5 text-indigo-600 dark:text-indigo-400 group-hover:translate-x-1 transition-transform shrink-0 ml-2" />
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6 mb-6 sm:mb-8">
              {stats.map((item) => (
                <div
                  key={item.name}
                  className="relative overflow-hidden rounded-xl bg-white dark:bg-gray-900 p-4 sm:p-6 shadow-sm border border-gray-100 dark:border-gray-800 flex items-center transition-colors duration-300"
                >
                  <div className={`p-3 sm:p-4 rounded-xl ${item.bg} mr-3 sm:mr-4 shrink-0`}>
                    <item.icon className={`h-6 w-6 sm:h-8 sm:w-8 ${item.color}`} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">{item.name}</p>
                    <p className="mt-0.5 sm:mt-1 text-2xl sm:text-3xl font-semibold text-gray-900 dark:text-white">{item.stat}</p>
                  </div>
                </div>
              ))}
            </div>

            <AttendanceChart data={chartData} todayPresent={todayUniquePresent} todayAbsent={todayUniqueAbsent} totalStudents={totalRegistered} />
          </>
        )}

        <RecentClassSessionsTable initialSessions={enrichedRawSessions || []} userRole={userSession?.role || null} />
      </div>
    </div>
  );
}
