import { prisma } from "@/lib/prisma";
import { adminOnly, jsonBody, teamRoute, TeamError } from "@/lib/team";
import { phoneStages, validAttempt } from "@/lib/clockInEvents";
import { validDate } from "@/lib/analytics/calendar";

export const POST = teamRoute(async (user,req)=>{
  const {owner,events} = await jsonBody(req);
  if (user.role!=="EMPLOYEE" || owner!==user.id) throw new TeamError("Sign in again.",403);
  if (!Array.isArray(events) || !events.length || events.length>20) throw new TeamError("Invalid event batch.");
  const rows=events.map(e=>{
    if (!validAttempt(e?.attempt) || !validAttempt(e.id) || !phoneStages.includes(e.stage) ||
        !Number.isSafeInteger(e.at) || Math.abs(Date.now()-e.at)>86400000)
      throw new TeamError("Invalid device event.");
    return {id:e.id,userId:user.id,attempt:e.attempt,stage:e.stage,deviceAt:new Date(e.at)};
  });
  const recent=await prisma.clockInEvent.count({where:{userId:user.id,deviceAt:{not:null},createdAt:{gt:new Date(Date.now()-60000)}}});
  if (recent>=100) throw new TeamError("Too many device events.",429);
  await prisma.$transaction(rows.map(data=>prisma.clockInEvent.upsert({where:{id:data.id},create:data,update:{}})));
  return {ok:true};
});

export const GET = teamRoute(async (user,req)=>{
  adminOnly(user);
  const date=req.nextUrl.searchParams.get("date");
  const q=req.nextUrl.searchParams.get("q")?.trim().slice(0,80);
  if (!date || !validDate(date)) throw new TeamError("Choose a date.");
  const start=new Date(date+"T00:00:00+05:30");
  const events=await prisma.clockInEvent.findMany({
    where:{createdAt:{gte:start,lt:new Date(+start+86400000)},
      ...(q?{user:{OR:[{name:{contains:q}},{employeeCode:{contains:q}}]}}:{})},
    orderBy:[{createdAt:"desc"},{id:"desc"}],take:501,
    select:{id:true,attempt:true,createdAt:true,deviceAt:true,stage:true,detail:true,user:{select:{name:true,employeeCode:true}}}
  });
  return {events:events.slice(0,500),more:events.length>500};
});
