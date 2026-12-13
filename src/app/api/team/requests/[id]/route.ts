import {cancelApprovedRequest} from "@/lib/cancelApprovedRequest";
import {requestEffectSnapshot} from "@/lib/requestApprovalUndo";
import {weeklyApplies} from "@/lib/weeklySchedulePolicy";
import { approveLocationFallback } from "@/lib/locationFallback";
import { lateClockOutRule } from "@/lib/attendanceTime";
import { effectiveSchedule, validateShift, policyAudit, penaltyContext, syncMeetings } from "@/lib/performanceServer";
import { extraCutoff, durationSnapshot } from "@/lib/performance";
import { retireExtraTimeRequests } from "@/lib/workPolicyServer";
import { prisma } from "@/lib/prisma";
import { teamRoute, jsonBody, TeamError, notify } from "@/lib/team";
import { auditData } from "@/lib/attendanceAudit";
export const PATCH = teamRoute(async (u, req) => {
  const id = req.nextUrl.pathname.split("/").pop()!,
    b = await jsonBody(req),
    status = String(b.status),
    reviewNote = typeof b.reviewNote === "string" ? b.reviewNote.trim() : "";
  if (
    !["APPROVED", "REJECTED", "CANCELLED"].includes(status) ||
    reviewNote.length > 1000
  )
    throw new TeamError("Invalid decision or note.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.staffRequest.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            employeeCode: true,
            role: true,
            active: true,
            approved: true,
            unpaidBreakFrom: true, scheduledUnpaidBreakMinutes: true, scheduleHistoryJson: true, masterScheduleFrom: true, masterScheduleJson: true, weeklyScheduleJson: true,
            attendancePolicyFrom: true,
            attendanceStartMinute: true,
            attendanceLatestMinute: true,
            attendanceEndMinute: true,
            attendanceAllowEarly: true,
          },
        },
      },
    });
    if (!r) throw new TeamError("Request not found.", 404);
    if(u.role==="ADMIN" && status==="CANCELLED" && ["APPROVED","CANCELLED"].includes(r.status)){
      await cancelApprovedRequest(tx,u,id,reviewNote);
      return;
    }
    if (status === "CANCELLED" ? r.userId !== u.id : u.role !== "ADMIN")
      throw new TeamError("Not permitted.", 403);
    if (r.kind === "LATE_CLOCK_OUT" && status === "CANCELLED") throw new TeamError("Only an admin may decide a late clock-out review.",403);
    if (r.kind === "EXTRA_TIME")
      throw new TeamError("Extra-time review has been removed. Eligible hours count automatically; use an attendance correction to fix recorded times.", 410);
    if (r.status !== "PENDING")
      throw new TeamError("This request has already been decided.", 409);
    const effectsBefore=status==="APPROVED"?await requestEffectSnapshot(tx,r):null;
    if (status === "APPROVED" && (!r.user.active || !r.user.approved))
      throw new TeamError("This employee is not active and approved.", 409);
    if (
      status === "APPROVED" &&
      r.kind === "LEAVE" &&
      (await tx.scheduledShift.findFirst({
        where: {
          userId: r.userId,
          workDate: { gte: r.fromDate, lte: r.toDate },
        },
      }))
    )
      throw new TeamError(
        "This employee has assigned shifts during the leave. Cancel or reassign those shifts before approving.",
        409,
      );
    if (["GPS_CLOCK_IN", "GPS_CLOCK_OUT"].includes(r.kind) && status === "APPROVED") {
      if (b.physicalPresenceVerified !== true || !reviewNote) throw new TeamError("Confirm you reviewed this attendance request and add a review note.");
      await approveLocationFallback(tx, r, u);
    }
    if (r.kind === "LATE_CLOCK_OUT") {
      const record = r.expectedRecordId ? await tx.attendanceRecord.findUnique({where:{id:r.expectedRecordId}}) : null;
      if (!record || record.userId !== r.userId || record.lateClockOutStatus !== "PENDING" || record.clockOutAt?.toISOString() !== r.proposedOut?.toISOString())
        throw new TeamError("This attendance record changed. Review its current times in Attendance.",409);
      const after = await tx.attendanceRecord.update({where:{id:record.id},data:{lateClockOutStatus:status}});
      await tx.attendanceAudit.create({data:auditData(record,r.user,u,`LATE_CLOCK_OUT_${status}`,after)});
    }
    if (status === "APPROVED" && r.kind === "SHIFT_CHANGE" && weeklyApplies(r.fromDate)) throw new TeamError("Weekly schedules now control future shifts. Reject this old request and have the employee update their weekly schedule; use Attendance Management for current/past times.",409);
    if (status === "APPROVED" && r.kind === "SHIFT_CHANGE") {
      if (!r.proposedIn || !r.proposedOut) throw new TeamError("Shift times are missing.");
      await validateShift(tx, r.userId, r.fromDate, r.proposedIn, r.proposedOut, true);
      const before = await tx.scheduledShift.findUnique({where: {userId_workDate: {userId: r.userId, workDate: r.fromDate}}});
      const after = await tx.scheduledShift.upsert({where: {userId_workDate: {userId: r.userId, workDate: r.fromDate}},
        create: {userId: r.userId, workDate: r.fromDate, startsAt: r.proposedIn, endsAt: r.proposedOut, note: r.reason},
        update: {startsAt: r.proposedIn, endsAt: r.proposedOut, note: r.reason}});
      await policyAudit(tx, u, r.userId, after.id, "SHIFT_CHANGE_APPROVED", before, after);
      const attendance = await tx.attendanceRecord.findUnique({
        where: {userId_workDate: {userId: r.userId, workDate: r.fromDate}},
      });
      if (attendance) {
        if (![2,3].includes(attendance.policyVersion))
          throw new TeamError("Use an attendance correction for this legacy attendance record.", 409);
        // Approve the replacement schedule, never invent an earlier clock-in.
        // Duration, breaks, clock times and existing approval decisions stay intact.
        const updated = await tx.attendanceRecord.update({where: {id: attendance.id},
          data: {scheduledStartAt: r.proposedIn, ...(attendance.policyVersion === 3 ? {scheduledEndAt:r.proposedOut,extraTimeCutoff:r.proposedOut} : {})}});
        await tx.attendanceAudit.create({data: auditData(attendance, r.user, u, "SHIFT_CHANGE_APPROVED", updated)});
      }
    }
    if (status === "APPROVED" && ["LATE_ARRIVAL", "EARLY_DEPARTURE"].includes(r.kind)) {
      const record = await tx.attendanceRecord.findUnique({where: {userId_workDate: {userId: r.userId, workDate: r.fromDate}}});
      if (record) {
        const after = await tx.attendanceRecord.update({where: {id: record.id}, data: {
          ...(r.kind === "LATE_ARRIVAL" ? {lateExcused: true, lateArrivalRequestId: r.id} : {earlyExcused: true}), approvalStatus: record.approvalStatus}});
        await tx.attendanceAudit.create({data: auditData(record, r.user, u, "EXCEPTION_APPROVED", after)});
      }
    }
    if (status === "APPROVED" && r.kind === "CORRECTION") {
      const record = await tx.attendanceRecord.findUnique({
        where: { userId_workDate: { userId: r.userId, workDate: r.fromDate } },
      });
      if (
        (record?.id ?? null) !== r.expectedRecordId ||
        (record?.updatedAt?.toISOString() ?? null) !==
          (r.expectedUpdatedAt?.toISOString() ?? null)
      )
        throw new TeamError(
          "Attendance changed after this request. Reject it and ask for a fresh request.",
          409,
        );
      const schedule = await effectiveSchedule(tx, r.user, r.fromDate);
      const breakMinutes = record ? record.unpaidBreakMinutes : schedule?.breakMinutes ?? 60;
      const version = record ? record.policyVersion : 2;
      const end = record ? record.scheduledEndAt : schedule?.end;
      const v2 = version >= 2 ? durationSnapshot(r.proposedIn!, schedule, record) : null;
      const extraTimeCutoff = v2 ? v2.extraTimeCutoff : version ? extraCutoff(r.proposedIn!, breakMinutes, end) : record?.extraTimeCutoff ?? null;
      const needsExtra = !!extraTimeCutoff && !!r.proposedOut && r.proposedOut > extraTimeCutoff;
      const workRules = {
        ...(record ? {} : await penaltyContext(tx, r.userId, r.fromDate)),
        ...(v2 ?? {policyVersion:version,scheduledStartAt:record ? record.scheduledStartAt : schedule?.start,scheduledEndAt:end,unpaidBreakMinutes:breakMinutes}),
        extraTimeCutoff,
        extraTimeStatus: needsExtra ? "AUTOMATIC" : "NOT_REQUIRED",
        ...lateClockOutRule(r.fromDate, r.proposedOut, true),
        extraTimeReason: needsExtra ? r.reason : null,
      };
      const after = await tx.attendanceRecord.upsert({
        where: { userId_workDate: { userId: r.userId, workDate: r.fromDate } },
        create: {
          userId: r.userId,
          workDate: r.fromDate,
          ...workRules,
          clockInAt: r.proposedIn,
          clockOutAt: r.proposedOut,
          autoClockOut: false,
          approvalStatus: "PENDING",
        },
        update: {
          ...workRules,
          clockInAt: r.proposedIn,
          clockOutAt: r.proposedOut,
          autoClockOut: false,
          approvalStatus: "PENDING",
        },
      });
      await retireExtraTimeRequests(tx, r.userId, r.fromDate);
      await tx.attendanceAudit.create({
        data: record
          ? auditData(record, r.user, u, "CORRECTED", after)
          : {
              recordId: after.id,
              userId: r.userId,
              employeeName: r.user.name,
              employeeCode: r.user.employeeCode,
              workDate: r.fromDate,
              actorId: u.id,
              actorName: u.name,
              action: "CORRECTED",
              beforeJson: "null",
              afterJson: JSON.stringify({
                clockInAt: after.clockInAt,
                clockOutAt: after.clockOutAt,
                approvalStatus: after.approvalStatus,
                ...workRules,
              }),
            },
      });
    }
    const changed = await tx.staffRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status, reviewNote, reviewedAt: new Date(), reviewedBy: u.name },
    });
    if (!changed.count) throw new TeamError("Request already changed.", 409);
    await syncMeetings(tx, r.userId);
    if(effectsBefore)await policyAudit(tx,u,r.userId,id,"REQUEST_APPROVAL_EFFECTS",effectsBefore,await requestEffectSnapshot(tx,r));
    await notify(
      tx,
      [r.user],
      "REQUEST_DECISION",
      `${id}:${status}`,
      `Your ${r.kind.startsWith("GPS_CLOCK_") ? "GPS fallback" : r.kind === "LEAVE" ? "leave" : r.kind === "LATE_ARRIVAL" ? "late-arrival" : r.kind === "SHIFT_CHANGE" ? "shift change" : r.kind === "EARLY_DEPARTURE" ? "early departure" : r.kind === "LATE_CLOCK_OUT" ? "late clock-out" : r.kind === "EXTRA_TIME" ? "extra-time" : "correction"} request was ${status.toLowerCase()}`,
      "team?view=requests",
    );
  });
  return { ok: true };
});
