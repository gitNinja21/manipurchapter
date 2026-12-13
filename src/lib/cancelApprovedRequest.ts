import type {Prisma} from "@prisma/client";
import {TeamError,notify,textField} from "./team";
import {undoApprovedRequest,requestEffectSnapshot} from "./requestApprovalUndo";
import {auditData} from "./attendanceAudit";
export async function cancelApprovedRequest(tx:Prisma.TransactionClient,actor:{id:string;name:string;role:string;active:boolean},id:string,reason:unknown){
 if(actor.role!=="ADMIN"||!actor.active)throw new TeamError("Only an active admin can cancel approval.",403);
 const note=textField(reason,"Cancellation reason",1000);
 const before=await tx.staffRequest.findUnique({where:{id},include:{user:{select:{id:true,role:true,name:true,employeeCode:true}}}});
 if(!before)throw new TeamError("Request not found.",404);
 if(before.status==="CANCELLED")return before;
 if(before.status!=="APPROVED")throw new TeamError("This request is no longer approved. Refresh the requests list.",409);
 if(!["LEAVE","CORRECTION","SHIFT_CHANGE","GPS_CLOCK_IN","GPS_CLOCK_OUT","LATE_ARRIVAL","EARLY_DEPARTURE","LATE_CLOCK_OUT","EXTRA_TIME"].includes(before.kind))throw new TeamError("This request type needs manual admin review.",409);
 const previous=await requestEffectSnapshot(tx,before);
 await undoApprovedRequest(tx,before);
 const changed=await tx.staffRequest.updateMany({where:{id,status:"APPROVED"},data:{status:"CANCELLED",reviewedBy:actor.name,reviewedAt:new Date(),reviewNote:note}});
 if(!changed.count)throw new TeamError("This request changed. Refresh before trying again.",409);
 const after=await tx.staffRequest.findUniqueOrThrow({where:{id}});
 const effects=await requestEffectSnapshot(tx,after);
 if(previous.attendance && JSON.stringify(previous.attendance)!==JSON.stringify(effects.attendance))await tx.attendanceAudit.create({data:auditData(previous.attendance,before.user,actor,"REQUEST_APPROVAL_CANCELLED",effects.attendance)});
 await tx.policyAudit.create({data:{userId:before.userId,entityId:id,actorId:actor.id,actorName:actor.name,action:"REQUEST_APPROVAL_CANCELLED",beforeJson:JSON.stringify({request:before,effects:previous}),afterJson:JSON.stringify({request:after,effects})}});
 await notify(tx,[before.user],"REQUEST_DECISION",`${id}:CANCELLED`,`Your ${before.kind.replaceAll("_"," ").toLowerCase()} request for ${before.fromDate}${before.toDate!==before.fromDate?` to ${before.toDate}`:""} was cancelled by admin`,"team?view=requests");
 return after;
}
