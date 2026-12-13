import type {Prisma,StaffRequest} from "@prisma/client";
import {TeamError} from "./team";
const conflict=()=>new TeamError("Attendance or shifts changed after approval, so cancellation cannot safely undo this request. Correct the affected date in Attendance Management first, or contact admin support to review its audit history.",409);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const dates=new Set(["clockInAt","clockOutAt","extraTimeCutoff","lateClockOutCutoff","scheduledStartAt","scheduledEndAt","startsAt","endsAt","reviewedAt","expectedUpdatedAt"]);
const recordFields=["clockInAt","clockOutAt","clockInPhoto","clockOutPhoto","clockInGesture","clockOutGesture","clockInFaceMatch","clockOutFaceMatch","clockInFaceDistance","clockOutFaceDistance","autoClockOut","missingPunch","missingPunchWaived","approvalStatus","paidBreakMinutes","unpaidBreakMinutes","extraTimeCutoff","extraTimeStatus","extraTimeReason","lateClockOutCutoff","lateClockOutStatus","lateArrivalRequestId","policyVersion","shiftDurationMinutes","scheduledStartAt","scheduledEndAt","latePenaltyActive","earlyPenaltyActive","lateExcused","earlyExcused"];
type Row=Record<string,unknown>;
function values(row:Row,fields:string[]){return Object.fromEntries(fields.filter(k=>k in row).map(k=>[k,dates.has(k)&&row[k]!==null?new Date(String(row[k])):row[k]]));}
function matches(current:unknown,expected:Row){const row=JSON.parse(JSON.stringify(current)) as Row;return Object.entries(expected).every(([k,v])=>k==="createdAt"||same(row[k],v));}
export async function requestEffectSnapshot(tx:Prisma.TransactionClient,r:StaffRequest){
 return {
  attendance:await tx.attendanceRecord.findUnique({where:{userId_workDate:{userId:r.userId,workDate:r.fromDate}}}),
  shift:await tx.scheduledShift.findUnique({where:{userId_workDate:{userId:r.userId,workDate:r.fromDate}}}),
  related:await tx.staffRequest.findMany({where:{userId:r.userId,fromDate:r.fromDate,id:{not:r.id},kind:{in:["EXTRA_TIME","LATE_CLOCK_OUT"]}},orderBy:{id:"asc"}})
 };
}
async function restoreRecord(tx:Prisma.TransactionClient,userId:string,date:string,before:Row|null,after:Row|null){
 if(same(before,after))return;
 const current=await tx.attendanceRecord.findUnique({where:{userId_workDate:{userId,workDate:date}}});
 if(!after||!current||!matches(current,after))throw conflict();
 if(before)await tx.attendanceRecord.update({where:{id:current.id},data:values(before,recordFields) as Prisma.AttendanceRecordUncheckedUpdateInput});
 else await tx.attendanceRecord.delete({where:{id:current.id}});
}
async function restoreShift(tx:Prisma.TransactionClient,userId:string,date:string,before:Row|null,after:Row|null){
 if(same(before,after))return;
 const current=await tx.scheduledShift.findUnique({where:{userId_workDate:{userId,workDate:date}}});
 if(!after||!current||!matches(current,after))throw conflict();
 if(before)await tx.scheduledShift.update({where:{id:current.id},data:values(before,["startsAt","endsAt","note"]) as Prisma.ScheduledShiftUncheckedUpdateInput});
 else await tx.scheduledShift.delete({where:{id:current.id}});
}
export async function undoApprovedRequest(tx:Prisma.TransactionClient,r:StaffRequest){
 if(r.kind==="LEAVE")return;
 const snapshot=await tx.policyAudit.findFirst({where:{entityId:r.id,userId:r.userId,action:"REQUEST_APPROVAL_EFFECTS"},orderBy:{createdAt:"desc"}});
 if(snapshot){
  const before=JSON.parse(snapshot.beforeJson),after=JSON.parse(snapshot.afterJson);
  if(r.kind==="LATE_CLOCK_OUT"&&before.attendance)before.attendance.lateClockOutStatus="REJECTED";
  await restoreRecord(tx,r.userId,r.fromDate,before.attendance,after.attendance);
  await restoreShift(tx,r.userId,r.fromDate,before.shift,after.shift);
  for(const item of after.related as Row[]){
   const old=(before.related as Row[]).find(x=>x.id===item.id);
   if(same(old,item))continue;
   const current=await tx.staffRequest.findUnique({where:{id:String(item.id)}});
   if(!current||!matches(current,item))throw conflict();
   await tx.staffRequest.update({where:{id:current.id},data:old?values(old,["status","reviewedAt","reviewedBy","reviewNote"]) as Prisma.StaffRequestUncheckedUpdateInput:{status:"CANCELLED",reviewNote:"Parent GPS/correction approval was cancelled.",reviewedAt:new Date()}});
  }
  return;
 }
 // Older approvals: use the recorded before/after audit, only if it is unambiguous
 // and no later attendance edit has happened. Never infer a previous clock time.
 const current=await tx.attendanceRecord.findUnique({where:{userId_workDate:{userId:r.userId,workDate:r.fromDate}}});
 if(["LATE_ARRIVAL","EARLY_DEPARTURE"].includes(r.kind)&&!current)return;
 if(r.kind==="EXTRA_TIME")return; // Retired approvals no longer grant overtime; the engine calculates it.
 if(!r.reviewedAt)throw conflict();
 if(current&&current.updatedAt>r.reviewedAt)throw conflict();
 const action=r.kind==="CORRECTION"?"CORRECTED":r.kind.startsWith("GPS_CLOCK_")?"GPS_FALLBACK_APPROVED":r.kind==="SHIFT_CHANGE"?"SHIFT_CHANGE_APPROVED":r.kind==="LATE_CLOCK_OUT"?"LATE_CLOCK_OUT_APPROVED":"EXCEPTION_APPROVED";
 const audits=await tx.attendanceAudit.findMany({where:{userId:r.userId,workDate:r.fromDate,action,actorName:r.reviewedBy??undefined,createdAt:{gte:new Date(+r.reviewedAt-60000),lte:new Date(+r.reviewedAt+1000)}},orderBy:{createdAt:"desc"},take:2});
 if(current){
  if(audits.length!==1||!audits[0].afterJson)throw conflict();
  const before=JSON.parse(audits[0].beforeJson) as Row|null,after=JSON.parse(audits[0].afterJson) as Row;
  delete after.requestId;
  if(r.kind==="GPS_CLOCK_IN"&&before){before.clockInPhoto=null;before.clockInFaceMatch=null;before.clockInFaceDistance=null;}
  if(r.kind==="GPS_CLOCK_OUT"&&before){before.clockOutPhoto=null;before.clockOutFaceMatch=null;before.clockOutFaceDistance=null;}
  // Withdrawing a late-time approval keeps the real punch but excludes unapproved late time.
  if(r.kind==="LATE_CLOCK_OUT"&&before)before.lateClockOutStatus="REJECTED";
  await restoreRecord(tx,r.userId,r.fromDate,before,after);
 }else if(r.kind!=="SHIFT_CHANGE")throw conflict();
 if(r.kind==="SHIFT_CHANGE"){
  const audits=await tx.policyAudit.findMany({where:{userId:r.userId,action:"SHIFT_CHANGE_APPROVED",actorName:r.reviewedBy??undefined,createdAt:{gte:new Date(+r.reviewedAt-60000),lte:new Date(+r.reviewedAt+1000)}},orderBy:{createdAt:"desc"},take:2});
  if(audits.length!==1)throw conflict();
  const before=JSON.parse(audits[0].beforeJson),after=JSON.parse(audits[0].afterJson);
  if(after.workDate!==r.fromDate)throw conflict();
  await restoreShift(tx,r.userId,r.fromDate,before,after);
 }
 if(r.kind.startsWith("GPS_CLOCK_")){
  const children=await tx.staffRequest.findMany({where:{userId:r.userId,fromDate:r.fromDate,kind:"LATE_CLOCK_OUT",createdAt:{gte:new Date(+r.reviewedAt-60000),lte:new Date(+r.reviewedAt+1000)}}});
  if(children.some(c=>c.status!=="PENDING"))throw conflict();
  for(const child of children)await tx.staffRequest.update({where:{id:child.id},data:{status:"CANCELLED",reviewNote:"Parent GPS approval cancelled.",reviewedAt:new Date()}});
 }
}
