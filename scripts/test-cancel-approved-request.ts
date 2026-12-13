import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
async function main(){
 const dir=mkdtempSync(join(tmpdir(),"mc-cancel-request-"));writeFileSync(join(dir,"test.db"),"");process.env.DATABASE_URL=`file:${join(dir,"test.db")}`;process.env.JWT_SECRET="cancel-test-only";
 const m=spawnSync(process.execPath,["node_modules/prisma/build/index.js","migrate","deploy"],{env:process.env,encoding:"utf8"});assert.equal(m.status,0,m.stderr);
 const {prisma}=await import("../src/lib/prisma");const {cancelApprovedRequest}=await import("../src/lib/cancelApprovedRequest");const {requestEffectSnapshot}=await import("../src/lib/requestApprovalUndo");const {auditData}=await import("../src/lib/attendanceAudit");
 const admin={id:"test-admin",name:"Admin",role:"ADMIN",active:true};const day="2026-11-20",at=(time:string)=>new Date(`${day}T${time}:00+05:30`);
 let counter=0;
 async function user(){return prisma.user.create({data:{name:"Employee",employeeCode:`E${counter++}`,passwordHash:"none",approved:true,mustChangePassword:false,createdAt:new Date("2026-10-01")}});}
 async function cancel(id:string,actor=admin,note="Approved by mistake"){return prisma.$transaction(tx=>cancelApprovedRequest(tx,actor,id,note));}
 try{
 const u=await user();const leave=await prisma.staffRequest.create({data:{userId:u.id,kind:"LEAVE",fromDate:day,toDate:"2026-11-22",status:"APPROVED",reason:"Leave",reviewedBy:"Original approver",reviewNote:"Original note",reviewedAt:new Date()}});
 await assert.rejects(cancel(leave.id,{...admin,role:"EMPLOYEE"}),/admin/);await assert.rejects(cancel(leave.id,{...admin,active:false}),/admin/);await assert.rejects(cancel(leave.id,admin," "),/reason/);
 await cancel(leave.id);assert.equal((await prisma.staffRequest.findUniqueOrThrow({where:{id:leave.id}})).status,"CANCELLED");assert.equal(await prisma.staffRequest.count({where:{userId:u.id,kind:"LEAVE",status:"APPROVED",fromDate:{lte:day},toDate:{gte:day}}}),0);
 const audit=await prisma.policyAudit.findFirstOrThrow({where:{entityId:leave.id,action:"REQUEST_APPROVAL_CANCELLED"}});assert.equal(JSON.parse(audit.beforeJson).request.reviewedBy,"Original approver");assert.equal(JSON.parse(audit.beforeJson).request.reviewNote,"Original note");
 await cancel(leave.id);assert.equal(await prisma.policyAudit.count({where:{entityId:leave.id,action:"REQUEST_APPROVAL_CANCELLED"}}),1);
 for(const kind of ["CORRECTION","GPS_CLOCK_IN","GPS_CLOCK_OUT","SHIFT_CHANGE","LATE_ARRIVAL","EARLY_DEPARTURE","LATE_CLOCK_OUT","EXTRA_TIME"]){
  const employee=await user();
  const r=await prisma.staffRequest.create({data:{userId:employee.id,kind,fromDate:day,toDate:day,status:"APPROVED",reason:"Test",proposedIn:at("11:00"),proposedOut:at("20:00"),reviewedAt:new Date(),reviewedBy:admin.name}});
  if(kind!=="GPS_CLOCK_IN")await prisma.attendanceRecord.create({data:{userId:employee.id,workDate:day,clockInAt:at("10:00"),clockOutAt:kind==="GPS_CLOCK_OUT"?null:at("19:00"),scheduledEndAt:at("19:00"),lateClockOutStatus:kind==="LATE_CLOCK_OUT"?"PENDING":"NOT_REQUIRED"}});
  const before=await requestEffectSnapshot(prisma,r);
  if(kind==="GPS_CLOCK_IN")await prisma.attendanceRecord.create({data:{userId:employee.id,workDate:day,clockInAt:at("11:00"),clockInPhoto:"test-photo"}});
  else {
   const data=kind==="CORRECTION"?{clockInAt:at("11:00"),clockOutAt:at("20:00")}:kind==="GPS_CLOCK_OUT"?{clockOutAt:at("20:00"),clockOutPhoto:"test-photo"}:kind==="SHIFT_CHANGE"?{scheduledEndAt:at("20:00")}:kind==="LATE_ARRIVAL"?{lateExcused:true,lateArrivalRequestId:r.id}:kind==="EARLY_DEPARTURE"?{earlyExcused:true}:kind==="LATE_CLOCK_OUT"?{lateClockOutStatus:"APPROVED"}:{extraTimeStatus:"APPROVED"};
   await prisma.attendanceRecord.update({where:{userId_workDate:{userId:employee.id,workDate:day}},data});
  }
  if(kind==="SHIFT_CHANGE")await prisma.scheduledShift.create({data:{userId:employee.id,workDate:day,startsAt:at("11:00"),endsAt:at("20:00"),note:"Test"}});
  let childId:string|null=null;
  if(kind==="GPS_CLOCK_OUT")childId=(await prisma.staffRequest.create({data:{userId:employee.id,kind:"LATE_CLOCK_OUT",fromDate:day,toDate:day,reason:"Child",status:"PENDING"}})).id;
  const after=await requestEffectSnapshot(prisma,r);
  await prisma.policyAudit.create({data:{entityId:r.id,userId:employee.id,actorId:admin.id,actorName:admin.name,action:"REQUEST_APPROVAL_EFFECTS",beforeJson:JSON.stringify(before),afterJson:JSON.stringify(after)}});
  await cancel(r.id);
  const restored=await prisma.attendanceRecord.findUnique({where:{userId_workDate:{userId:employee.id,workDate:day}}});
  if(!before.attendance)assert.equal(restored,null);
  else {const {updatedAt:unused,...expected}=before.attendance;const {updatedAt:ignored,...actual}=restored!;void unused;void ignored;if(kind==="LATE_CLOCK_OUT")expected.lateClockOutStatus="REJECTED";assert.deepEqual(actual,expected);}
  assert.equal(await prisma.scheduledShift.count({where:{userId:employee.id}}),0);
  if(childId)assert.equal((await prisma.staffRequest.findUniqueOrThrow({where:{id:childId}})).status,"CANCELLED");
 }
 // Legacy correction has only attendance audit snapshots.
 const oldUser=await user();const original=await prisma.attendanceRecord.create({data:{userId:oldUser.id,workDate:day,clockInAt:at("10:00"),clockOutAt:at("19:00")}});
 const edited=await prisma.attendanceRecord.update({where:{id:original.id},data:{clockOutAt:at("20:00")}});
 await prisma.attendanceAudit.create({data:auditData(original,oldUser,admin,"CORRECTED",edited)});
 const old=await prisma.staffRequest.create({data:{userId:oldUser.id,kind:"CORRECTION",fromDate:day,toDate:day,reason:"Legacy",status:"APPROVED",reviewedAt:new Date(),reviewedBy:admin.name}});
 await cancel(old.id);assert.equal((await prisma.attendanceRecord.findUniqueOrThrow({where:{id:original.id}})).clockOutAt!.toISOString(),original.clockOutAt!.toISOString());
 // A later edit cannot be silently reverted, and failure rolls back cancellation.
 const conflictUser=await user();const r=await prisma.staffRequest.create({data:{userId:conflictUser.id,kind:"CORRECTION",fromDate:day,toDate:day,reason:"Test",status:"APPROVED"}});
 const before=await requestEffectSnapshot(prisma,r);const record=await prisma.attendanceRecord.create({data:{userId:conflictUser.id,workDate:day,clockInAt:at("10:00"),clockOutAt:at("19:00")}});const after=await requestEffectSnapshot(prisma,r);
 await prisma.policyAudit.create({data:{entityId:r.id,userId:conflictUser.id,actorId:admin.id,actorName:admin.name,action:"REQUEST_APPROVAL_EFFECTS",beforeJson:JSON.stringify(before),afterJson:JSON.stringify(after)}});
 await prisma.attendanceRecord.update({where:{id:record.id},data:{clockOutAt:at("21:00")}});
 await assert.rejects(cancel(r.id),/changed after approval/);assert.equal((await prisma.staffRequest.findUniqueOrThrow({where:{id:r.id}})).status,"APPROVED");assert.equal((await prisma.attendanceRecord.findUniqueOrThrow({where:{id:record.id}})).clockOutAt!.toISOString(),at("21:00").toISOString());
 console.log("PASS: all request kinds, admin-only access, required reason, leave unblocking, exact rollback, dependent reviews, legacy audits, original approval retention, idempotency and later-edit protection. No live data used.");
 }finally{await prisma.$disconnect();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
