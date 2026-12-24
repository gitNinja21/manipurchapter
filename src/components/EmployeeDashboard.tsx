"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import WeeklySchedule from "@/components/WeeklySchedule";
import {WEEKLY_SCHEDULE_FROM} from "@/lib/weeklySchedulePolicy";
import HomeSummary from "@/components/team/HomeSummary";
import ThemedFaceCapture from "@/components/ThemedFaceCapture";
import { locateDevice } from "@/lib/deviceLocation";
import { todayWorkDate, formatIstTime } from "@/lib/time";

import { type Attempt, arrivalId, arrivalTimeout, flushEvents, pendingAttempt, remember, submitArrival, track } from "@/lib/clockInClient";
import type { PhoneStage } from "@/lib/clockInEvents";

type TodayRecord = {
  id?: string;
  clockInAttempt?: string;
  clockInFaceMatch?: boolean;
  clockInAt: string | null;
  clockOutAt: string | null;
  autoClockOut?: boolean;
  missingPunch?: string;
  missingPunchWaived?: boolean;
  workDate: string;
  unpaidBreakMinutes: number;
  policyVersion: number;
  extraTimeCutoff: string | null;
  extraTimeStatus: string;
  lateClockOutStatus?: string;
} | null;

type Announcement = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  author: { name: string };
};

const ANNOUNCEMENTS_PREVIEW_COUNT = 3;

export default function EmployeeDashboard({ previewEmployeeId }: { previewEmployeeId?: string }) {
  const preview = !!previewEmployeeId;
  const employeeQuery = encodeURIComponent(previewEmployeeId ?? "");
  const todayUrl = preview ? `/api/admin/employee-dashboard?employeeId=${employeeQuery}&section=today` : "/api/attendance/today";
  const [serverTime, setServerTime] = useState<string | null>(null);
  const [lateness, setLateness] = useState<{lateDays:number;lateMinutes:number;awardEligible:boolean;lateWarning:boolean} | null>(null);
  const [meetings, setMeetings] = useState<{ id: string; kind: string }[]>([]);
  const [schedule, setSchedule] = useState<{arrival: string; latest: string; opening: string; finish: string; fixed: boolean; allowEarly: boolean; durationHours: number; unpaidBreakMinutes: number; policyVersion?: number; breakExpectation?: string} | null>(null);
  const [weekSubmitted,setWeekSubmitted]=useState(false);
  const [flexibleNineHours,setFlexibleNineHours]=useState(false);
  const [policy, setPolicy] = useState(false);
  const [arrival, setArrival] = useState<string | null>(null);
  const [lateStatus, setLateStatus] = useState<string | null>(null);
  const [extraTimeReason, setExtraTimeReason] = useState("");
  const [record, setRecord] = useState<TodayRecord>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<
    "idle" | "locating" | "capturing" | "submitting"
  >("idle");
  const [action, setAction] = useState<"in" | "out" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [announcementsLoading, setAnnouncementsLoading] = useState(true);
  const [gpsFailed, setGpsFailed] = useState<"in" | "out" | null>(null);
  const [pendingGpsRequests,setPendingGpsRequests] = useState<{id:string;kind:string;proposedIn:string|null;proposedOut:string|null}[]>([]);
  const [gpsFallback, setGpsFallback] = useState(false);
  const coordsRef = useRef<{ lat: number; lng: number } | null>(null);

  const owner=useRef("");
  const attempt=useRef<Attempt|null>(null);
  const sequence=useRef(0);
  const submittingIn=useRef(false);
  const [loadError,setLoadError]=useState("");
  const [unverified,setUnverified]=useState(false);
  const report=useCallback((stage:PhoneStage)=>track(attempt.current,stage),[]);
  const readToday=useCallback(async()=>{
    const res=await fetch(todayUrl,{cache:"no-store",signal:arrivalTimeout(10000)});
    const data=await res.json();
    if (!res.ok || !data.serverTime || !("record" in data)) throw new Error(data.error || "Could not verify attendance.");
    return data;
  },[todayUrl]);
  const refresh = useCallback(async (quiet = false) => {
    if (submittingIn.current) return;
    const version=++sequence.current;
    if (!quiet) setLoading(true);
    try {
      const data=await readToday();
      if (version!==sequence.current) return;
      setLoadError("");
      if (!preview && data.owner) {
        owner.current=data.owner;
        void flushEvents(data.owner);
        const pending=pendingAttempt(data.owner);
        const saved=data.record?.clockInAt && data.record.missingPunch!=="IN";
        const awaiting=data.pendingGpsRequests?.some((r:{kind:string})=>r.kind==="GPS_CLOCK_IN");
        if (pending && (saved || awaiting)) {
          remember(pending,false);
          setError(null);
        }
        setUnverified(!!pending && !saved && !awaiting);
      }
      setRecord(data.record ?? null);
      setPendingGpsRequests(data.pendingGpsRequests ?? []);
      setServerTime(data.serverTime ?? null);
      setMeetings(data.meetings ?? []);
      setLateness(data.lateness ?? null);
      setPolicy(!!data.policy);
      setWeekSubmitted(!!data.weekSubmitted);
      setFlexibleNineHours(!!data.flexibleNineHours);
      setSchedule(data.schedule ?? null);
      setArrival(data.arrivalState);
      setLateStatus(data.lateRequest?.status ?? null);
    } catch (e) {
      if (version===sequence.current) setLoadError(e instanceof Error ? e.message : "Could not load attendance. Please refresh.");
    } finally { if (version===sequence.current) setLoading(false); }
  }, [readToday,preview]);

  useEffect(() => {
    const versions=sequence;
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(true); }, 30000);
    const recheck=()=>{if (!document.hidden) void refresh(true);};
    window.addEventListener("online",recheck);
    window.addEventListener("pageshow",recheck);
    document.addEventListener("visibilitychange",recheck);
    return () => {
      ++versions.current;
      clearInterval(timer);
      window.removeEventListener("online",recheck);
      window.removeEventListener("pageshow",recheck);
      document.removeEventListener("visibilitychange",recheck);
    };
  }, [refresh]);

  useEffect(() => {
    fetch("/api/announcements")
      .then((r) => r.json())
      .then((data) =>
        setAnnouncements(
          (data.announcements ?? []).slice(0, ANNOUNCEMENTS_PREVIEW_COUNT),
        ),
      )
      .finally(() => setAnnouncementsLoading(false));
  }, []);

  const hourly = record ? record.policyVersion===4 : schedule?.policyVersion===4;
  const master = record ? record.policyVersion === 3 : schedule?.policyVersion === 3;
  const hasClockedIn = !!record?.clockInAt;
  const hasClockedOut = !!record?.clockOutAt;

  const pendingGps = pendingGpsRequests.find(r=>r.kind === (hasClockedIn ? "GPS_CLOCK_OUT" : "GPS_CLOCK_IN")) ?? pendingGpsRequests[0];

  async function startCapture(which: "in" | "out") {
    if (preview) return;
    attempt.current=null;
    if (which==="in") {
      if (!owner.current) {setError("Reload attendance before clocking in.");return;}
      attempt.current={id:arrivalId(),owner:owner.current,day:todayWorkDate()};
      report("Clock In tapped");
    }
    setGpsFailed(null);
    setGpsFallback(false);
    setError(null);
    setMessage(null);
    coordsRef.current = null;

    // Grab the device's location before opening the camera. This is only
    // ever enforced server-side if the restaurant's location has been
    // configured — but we ask for it up front either way, so a genuinely
    // out-of-range employee finds out immediately instead of after going
    // through the whole photo flow.
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      setMode("locating");
      try {
        const position = await locateDevice(navigator.geolocation);
        report("GPS located");
        coordsRef.current = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
      } catch (locationError) {
        const code =
          typeof locationError === "object" &&
          locationError !== null &&
          "code" in locationError
            ? locationError.code
            : undefined;
        report(code===1?"GPS blocked":code===3?"GPS timed out":"GPS unavailable");
        const retryAction = which === "in" ? "Clock In" : "Clock Out";
        const guidance =
          code === 1
            ? "Location access is blocked. Turn on Location Services on your phone and allow location for this website in your browser's site settings."
            : code === 2
              ? "Your phone couldn't find your location. Check that Location Services and Precise Location are on, then try again near a window or the entrance."
              : code === 3
                ? "Both location attempts timed out. Turn on Location Services and Precise Location, keep Wi-Fi or mobile data on, and retry near the entrance. If you opened this link inside WhatsApp or another app, open it directly in Chrome or Safari."
                : "We couldn't check your location. Check your phone's Location Services and this website's location permission. If you opened the link inside another app, open it directly in Chrome or Safari.";
        setError(`${guidance} Then tap ${retryAction} to retry. Your attendance has not been saved.`);
        setGpsFailed(which);
        setMode("idle");
        return;
      }
    } else {
      report("GPS unavailable");
      setGpsFailed(which);
      setError("Location is unavailable in this browser. You can request manager verification.");
      return;
    }

    setAction(which);
    setMode("capturing");
  }

  async function handleCaptured(photoDataUrl: string, descriptor: number[],poseReceipt?:string|null) {
    if (preview) return;
    if (submittingIn.current) return;
    setMode("submitting");
    if (action==="in" && attempt.current) {
      const current=attempt.current;
      submittingIn.current=true;
      ++sequence.current;
      setLoading(false);
      setUnverified(false);
      remember(current,true);
      report(gpsFallback?"Requesting GPS review":"Uploading selfie");
      try {
        const result=await submitArrival(current,JSON.stringify({action,photoDataUrl,poseReceipt,descriptor,
          lat:coordsRef.current?.lat,lng:coordsRef.current?.lng}),gpsFallback,async()=>{
          const snapshot=await readToday();
          if (snapshot.owner===current.owner) {
            setRecord(snapshot.record);
            setPendingGpsRequests(snapshot.pendingGpsRequests ?? []);
            setLoadError("");
          }
          return snapshot;
        },report);
        remember(current,false);
        if (result!=="pending") {
          if (result==="confirmed") report("Receipt confirmed");
          window.dispatchEvent(new Event("attendance-updated"));
        }
      } catch(e) {
        report("Confirmation unavailable");
        setError(e instanceof Error ? e.message : "Could not verify clock-in. Check attendance.");
      } finally {
        submittingIn.current=false;
        setMode("idle"); setAction(null); setGpsFailed(null); setGpsFallback(false);
        void refresh(true);
      }
      return;
    }
    if (action!=="out") {
      setError("Please start a fresh clock-in.");
      setMode("idle");return;
    }
    try {
      const res = await fetch(gpsFallback ? "/api/attendance/location-fallback" : `/api/attendance/clock-${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(gpsFallback ? {action} : {}),
          photoDataUrl,
          poseReceipt,
          descriptor,
          lat: coordsRef.current?.lat,
          lng: coordsRef.current?.lng,
          ...(action === "out" ? {extraTimeReason} : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong.");
        setMode("idle");
        if (gpsFallback) void refresh(true);
        return;
      }
      if (gpsFallback) {
        setMessage("Selfie sent. Attendance is pending admin review in Team → Requests. Your admin can approve later, even remotely. The submission time is recorded; approval will use that time.");
        setMode("idle"); setAction(null); setGpsFailed(null); setGpsFallback(false);
        await refresh(true);
        return;
      }
      window.dispatchEvent(new Event("attendance-updated"));
      setMessage(
        data.record?.lateClockOutStatus === "PENDING" ? "Clock-out recorded. Time after 10:45 pm is awaiting admin approval." : "Clocked out. See you next time!",
      );
      setMode("idle");
      setAction(null);
      setExtraTimeReason("");
      refresh();
    } catch {
      setError("Could not reach the server. Please try again.");
      setMode("idle");
    }
  }

  return (
    <div className="max-w-md mx-auto space-y-6">
      <div className="text-center">
        <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
          Today
        </h1>
        <p className="text-sm text-foreground/55 mt-1">
          {serverTime ? new Date(serverTime).toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
            weekday: "long",
            day: "numeric",
            month: "long",
          }) : "Loading date…"}
        </p>
      </div>

      {!preview && mode==="idle" && record?.clockInAt && record.id && record.missingPunch!=="IN" && (
        <section role="status" className="rounded-xl bg-green-50 text-green-900 border border-green-200 p-4">
          <strong>{record.clockInFaceMatch?"Clock-in confirmed":"Attendance recorded"} · {formatIstTime(new Date(record.clockInAt))} IST</strong>
          <p className="text-xs break-all">{record.workDate} · Receipt {record.id}</p>
        </section>
      )}
      {loadError && <div className="admin-panel p-3 text-danger" role="alert">
        {loadError} Attendance may be out of date. <button className="underline" onClick={()=>void refresh()}>Check again</button>
      </div>}
      {unverified && !error && mode==="idle" && !hasClockedIn && <p role="alert" className="admin-panel p-3 text-danger">
        No saved clock-in found for your last attempt. Please clock in again or contact admin.
      </p>}
      {error && (
        <p role="alert" className="text-sm text-danger bg-danger/10 border border-danger/20 rounded-lg px-3 py-2 text-center">
          {error}
          {!preview && <button type="button" className="block mx-auto underline" onClick={()=>void refresh()}>Check attendance</button>}
        </p>
      )}
      {!preview && !flexibleNineHours && <WeeklySchedule onSaved={()=>void refresh()}/>}
      <Link className="text-brand underline block" href={preview ? `/admin/team?view=performance&employeeId=${employeeQuery}` : "/employee/team?view=performance"}>My points and award eligibility</Link>
      {!policy && <p className="text-sm text-foreground/60">{!weekSubmitted && todayWorkDate()>=WEEKLY_SCHEDULE_FROM ? "Submit this week’s schedule above to unlock clock-in." : arrival === "OFF" ? "Today is closed or has no scheduled shift. Ask your admin to review the date if you are working." : "Complete your scheduled hours from clock-in, including the one-hour break."}</p>}
      {record && record.policyVersion < 2 && <p className="text-sm text-accent">This record uses an earlier attendance policy. Ask your manager if its schedule needs correction.</p>}
      {policy && (!record || record.policyVersion >= 2) && (
        <section className="admin-panel p-4 space-y-2 text-sm">
          <h2 className="font-semibold">Your daily attendance rules · IST</h2>
          {flexibleNineHours ? <p>Flexible attendance: no weekly schedule needed. Clock in and out at your actual times. Up to 9 hours inside 9:30 am–10:30 pm are regular paid time; excess time inside that window is unpaid. Time worked before 9:30 am and after 10:30 pm earns bonus. Time after 10:45 pm still needs admin review.</p> : hourly ? <p>Flexible hourly day: clock in and out at your actual times. Pay includes the one-hour paid break and deducts only the unpaid break entered by admin. No fixed finish, late penalty or overtime conversion.</p> : master ? <>
            <p>{schedule?.arrival}–{schedule?.finish} IST · Planned shift · 15-minute paid arrival grace.</p>
            <p>{schedule?.durationHours} scheduled hours · {schedule?.breakExpectation}.</p>
            <p>Bonus hours start only after you complete your full shift duration. If you arrive late, staying past the planned finish first completes your regular hours. Paid arrival grace does not bring bonus hours forward. Every 7 bonus hours earns one day’s pay.</p>
            <p>Clock-in opens at {schedule?.opening}. You must clock out yourself using location and selfie verification. From 4 November, a missing clock-out is filled from your saved shift end after the day ends and counts as an incident. Missing-punch incidents do not carry a salary penalty. Record your actual leaving time; time after 10:45 pm needs admin review.</p>
            {lateness && <p className={lateness.lateWarning ? "text-accent font-medium" : ""}>{lateness.lateDays} late days this month · {Math.round(lateness.lateMinutes)} late minutes after grace. {lateness.awardEligible ? (lateness.lateWarning ? "Warning: five late days removes Best Employee eligibility." : "Eligible for Best Employee.") : "Not eligible for Best Employee this month. Your points and earned bonus pay are retained."}</p>}
          </> : <p>Complete {schedule?.durationHours} hours from actual clock-in. Required finish: {schedule?.finish}. This record retains its earlier rules.</p>}
          {!preview && !hourly && todayWorkDate()<WEEKLY_SCHEDULE_FROM && <Link className="text-brand underline block" href="/employee/team?view=requests&kind=SHIFT_CHANGE">Request an earlier start / shift change</Link>}
          {!hasClockedIn && arrival === "EARLY" && <p>Clock-in opens at {schedule?.opening}.</p>}
          {!hasClockedIn && lateStatus && <p>Today’s late-arrival request: <strong>{lateStatus}</strong>.</p>}
          {!hasClockedIn && !preview && !hourly && !flexibleNineHours && <Link className="text-brand underline block" href="/employee/team?view=requests&kind=LATE_ARRIVAL">Request an excused late arrival</Link>}
          {!master && !hasClockedIn && arrival === "LATE" && lateStatus !== "APPROVED" && <p className="text-accent">Clock in when you arrive. More than 15 minutes late is an incident; after three consecutive incidents, manager clearance is required. After that meeting, further late arrivals receive negative points.</p>}
        </section>
      )}
      {!preview && record?.clockInAt && !record.clockOutAt && mode !== "submitting" && (
        <label className="admin-panel p-4 block text-sm">
          Reason (optional)
          <textarea className="input mt-2" rows={3} maxLength={1000} value={extraTimeReason} onChange={e => setExtraTimeReason(e.target.value)} placeholder="Add a note about your clock-out, if needed" />
          <span className="block text-xs text-foreground/60 mt-2">{hourly ? "You can leave this blank. All clocked time counts, minus the unpaid break entered by admin." : "You can leave this blank. If you leave after 10:45 pm, your clock-out will be sent for admin approval."}</span>
        </label>
      )}
      {pendingGps && !hasClockedOut && <section className="admin-panel p-4 space-y-2" role="status">
        <h2 className="font-semibold">Clock-{pendingGps.kind === "GPS_CLOCK_IN" ? "in" : "out"} request saved · awaiting admin approval</h2>
        <p className="text-sm">Your selfie and submission time ({formatIstTime(new Date((pendingGps.kind === "GPS_CLOCK_IN" ? pendingGps.proposedIn : pendingGps.proposedOut)!))} IST) are saved. You do not need to take another selfie or retry GPS. Admin approval will record attendance using that time.</p>
        <Link href={preview ? "/admin/team?view=requests" : "/employee/team?view=requests"} className="text-sm text-brand underline">View verification request</Link>
        <button className="admin-button block" disabled={loading} onClick={()=>void refresh()}>Check approval status</button>
      </section>}
      {gpsFailed && !pendingGps && mode === "idle" && !preview && <div className="admin-panel p-4 space-y-2">
        <button className="admin-button" onClick={() => {setAction(gpsFailed);setGpsFallback(true);setError(null);setMode("capturing");}}>Can’t get location? Ask manager to verify</button>
        <p className="text-sm text-foreground/60">Take a selfie. Your admin can review the request later, even remotely. Approval uses your saved submission time for clock-{gpsFailed}.</p>
        <Link className="text-sm text-brand underline" href="/employee/team?view=requests">View my requests</Link>
      </div>}
      {loading ? (
        <div className="bg-surface border border-border rounded-2xl p-8 text-center text-sm text-foreground/50">
          Loading…
        </div>
      ) : mode === "locating" ? (
        <div className="bg-surface border border-border rounded-2xl p-8 text-center text-sm text-foreground/50">
          <p role="status">Checking your location…</p>
          <p className="mt-2 text-xs leading-relaxed">
            If your browser asks for location access, choose Allow so we can
            check that you are at the restaurant.
          </p>
        </div>
      ) : mode === "capturing" ? (
        <div className="bg-surface border border-border rounded-2xl p-6">
          <p className="text-center text-sm font-medium text-foreground/70 mb-4">
            {gpsFallback ? "Selfie for manager verification" : action === "in" ? "Clocking in" : "Clocking out"}
          </p>
          <ThemedFaceCapture
            action={action!}
            onCaptured={handleCaptured}
            onIssue={report}
            onCancel={() => {
              report("Cancelled");
              setMode("idle");
              setAction(null);
            }}
          />
        </div>
      ) : (
        <div className="bg-surface border border-border rounded-2xl p-6 space-y-5">
          <StatusRow
            label={hasClockedIn?"Clocked in":"No clock-in recorded"}
            time={
              record?.clockInAt
                ? formatIstTime(new Date(record.clockInAt))
                : null
            }
          />
          <StatusRow
            label={record?.autoClockOut ? "Automatically clocked out" : "Clocked out"}
            time={
              record?.clockOutAt
                ? formatIstTime(new Date(record.clockOutAt))
                : null
            }
          />

          {mode === "submitting" ? (
            <div className="text-center text-sm text-foreground/55 py-2">
              {action==="in"?"Saving and verifying. Keep this page open until you see a receipt or approval request.":"Saving…"}
            </div>
          ) : !hasClockedIn ? (
            <button
              onClick={() => startCapture("in")}
              disabled={preview || !serverTime || (!weekSubmitted && todayWorkDate()>=WEEKLY_SCHEDULE_FROM) || arrival === "OFF" || (policy && arrival === "EARLY")}
              className="w-full rounded-lg bg-brand text-white font-medium py-3 hover:bg-brand-dark transition-colors disabled:opacity-50"
            >
              {!weekSubmitted && todayWorkDate()>=WEEKLY_SCHEDULE_FROM ? "Submit weekly schedule first" : pendingGps ? "Try normal Clock In instead" : "Clock In"}
            </button>
          ) : !hasClockedOut ? (
            <button
              onClick={() => startCapture("out")}
              disabled={preview}
              className="w-full rounded-lg bg-accent text-white font-medium py-3 hover:brightness-95 transition-[filter] disabled:opacity-50"
            >
              {pendingGps ? "Try normal Clock Out instead" : "Clock Out"}
            </button>
          ) : (
            <p className="text-center text-sm text-success bg-success/10 border border-success/20 rounded-lg py-2.5">
              You&apos;re all done for today. 🎉
            </p>
          )}
        </div>
      )}

      {!preview && !hasClockedIn && !hasClockedOut && !loading && mode === "idle" && serverTime && todayWorkDate()>=WEEKLY_SCHEDULE_FROM && <section className="admin-panel p-4 space-y-2"><button className="admin-button" disabled={!weekSubmitted} onClick={()=>startCapture("out")}>Forgot clock-in? Clock out now</button><p className="text-sm">Verify your selfie and location. Your saved shift start will be used, and this counts as one missing-punch incident.</p></section>}
      {record?.missingPunch && record.missingPunch!=="NONE" && <p className="admin-panel p-4 text-sm">The clock-{record.missingPunch.toLowerCase()} time was taken from your saved schedule. {record.missingPunchWaived?"Admin has waived this missing-punch incident.":"This counts as one missing-punch incident. Ask admin for a correction if needed."}</p>}
      {record?.lateClockOutStatus === "PENDING" && <p className="admin-panel p-4 text-sm text-accent">Your clock-out after 10:45 pm is awaiting admin approval. See Team → Requests.</p>}
      {record?.lateClockOutStatus === "REJECTED" && <p className="admin-panel p-4 text-sm text-accent">The time after 10:45 pm was not approved. See Team → Requests.</p>}
      {preview && meetings.length > 0 && (
        <div className="admin-panel p-4 text-sm text-accent">
          Manager clearance pending: {meetings.map(m => m.kind === "LATE" ? "Late arrivals" : "Early departures").join(", ")}. Open points and attendance above to review.
        </div>
      )}
      {message && (
        <p className="text-sm text-success bg-success/10 border border-success/20 rounded-lg px-3 py-2 text-center">
          {message}
        </p>
      )}

      {mode !== "capturing" && mode !== "locating" && (
        <>
          <HomeSummary previewEmployeeId={previewEmployeeId} />
          <AnnouncementsPreview
            items={announcements}
            preview={preview}
            loading={announcementsLoading}
          />
        </>
      )}
    </div>
  );
}

function AnnouncementsPreview({
  items,
  loading,
  preview = false,
}: {
  preview?: boolean;
  items: Announcement[];
  loading: boolean;
}) {
  if (loading) return null;
  if (items.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground/70">
          Announcements
        </h2>
        <Link
          href={preview ? "/admin/announcements" : "/employee/announcements"}
          className="text-xs text-brand underline underline-offset-2 hover:text-brand-dark"
        >
          See all
        </Link>
      </div>
      <div className="space-y-2.5">
        {items.map((a) => (
          <div
            key={a.id}
            className="bg-surface border border-border rounded-2xl p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-medium text-foreground text-sm">{a.title}</h3>
              <span className="text-xs text-foreground/40 whitespace-nowrap">
                {new Date(a.createdAt).toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                })}
              </span>
            </div>
            <p className="text-sm text-foreground/65 leading-relaxed mt-1 line-clamp-2">
              {a.body}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusRow({ label, time }: { label: string; time: string | null }) {
  return (
    <div className="flex items-center justify-between">
      <p className="text-sm text-foreground/55">{label}</p>
      <p className="text-lg font-semibold">{time ?? "—"}</p>
    </div>
  );
}
