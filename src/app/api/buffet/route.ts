import { randomBytes } from "node:crypto";
import twilio from "twilio";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { requireAnalytics } from "@/lib/analytics/auth";
import { announcementSmsConfig } from "@/lib/announcementSms";
import { todayWorkDate } from "@/lib/time";

function error(message: string, status = 400) {
  return NextResponse.json({error: message}, {status});
}

async function textTicket(id: string, first: boolean) {
  const config = announcementSmsConfig();
  if (!config) return error("SMS unavailable. Check the Twilio settings.", 503);
  const now = new Date();
  // Claim delivery before contacting Twilio. A retry always uses the original ticket.
  const claim = await prisma.buffetOrder.updateMany({
    where: {id, date: todayWorkDate(), redeemedAt: null,
      ...(first ? {attemptedAt: null} : {OR: [{attemptedAt:null}, {attemptedAt:{lt:new Date(+now-60000)}}]})},
    data: {attemptedAt: now, sms:"Sending"}
  });
  if (!claim.count) return first ? NextResponse.json({message:"Order already recorded. Check the list before resending."})
    : error("Only uncollected tickets from today can be resent. Wait a minute between sends.",409);
  const order = await prisma.buffetOrder.findUniqueOrThrow({where:{id}});
  let sms = "Unconfirmed";
  try {
    const result = await twilio(config.sid, config.token, {timeout:15000,autoRetry:false}).messages.create({
      to:order.phone, ...config.sender,
      body:`Manipur Chapter Buffet Day - ${order.veg} veg, ${order.nonVeg} non-veg. Show this QR at the counter today: ${config.origin}/b/${order.token}`
    });
    sms = ["failed","undelivered","canceled"].includes(result.status) ? "Failed" : "Accepted by Twilio";
  } catch (e) {
    const status = (e as {status?:number})?.status;
    if (status && status >= 400 && status < 500) sms = "Failed";
  }
  await prisma.buffetOrder.updateMany({where:{id,attemptedAt:now},data:{sms}});
  return NextResponse.json({message:`Payment recorded. SMS — ${sms}. No further payment needed.`});
}

export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) return error("Expected JSON.");
  const body = await req.json().catch(()=>null);
  if (!body || typeof body !== "object") return error("Invalid request.");
  const date = todayWorkDate();

  if (body.action === "redeem") {
    const user = await getCurrentUser();
    if (!user || user.role !== "EMPLOYEE" || !user.approved || user.mustChangePassword)
      return error("Only the assigned employee can redeem.",403);
    if (typeof body.token !== "string" || !/^[\w-]{32}$/.test(body.token)) return error("Invalid ticket.");
    // Test today's assignment and consume the unused ticket in one SQLite statement.
    const count = await prisma.$executeRaw`
      UPDATE "BuffetOrder" SET "redeemedAt" = ${new Date()}, "redeemedBy" = ${user.id}
      WHERE "token" = ${body.token} AND "date" = ${date} AND "redeemedAt" IS NULL
      AND EXISTS (SELECT 1 FROM "BuffetCounter" c JOIN "User" u ON u.id = c.employeeId
        WHERE c.date = ${date} AND u.id = ${user.id} AND u.active = 1 AND u.approved = 1
        AND u.role = 'EMPLOYEE' AND u.mustChangePassword = 0 AND u.authVersion = ${user.authVersion})`;
    return count === 1 ? NextResponse.json({message:"Redeemed. Hand out the plates now."})
      : error("Do not issue plates. Ticket already used, expired or counter reassigned.",409);
  }

  const actor = await requireAnalytics();
  if (!actor) return error("Captain or admin sign-in required.",403);
  if (body.date !== date) return error("The day has changed. Refresh before continuing.",409);
  if (body.action === "assign") {
    if (actor.kind !== "ADMIN") return error("Admin access required.",403);
    const employeeId = body.employeeId;
    if (typeof employeeId !== "string") return error("Choose a counter employee.");
    if (!employeeId) {
      await prisma.buffetCounter.deleteMany({where:{date}});
      return NextResponse.json({message:"Counter access removed."});
    }
    const employee = await prisma.user.findFirst({where:{id:employeeId,active:true,approved:true,role:"EMPLOYEE",mustChangePassword:false}});
    if (!employee) return error("Choose an active employee who has completed onboarding.");
    const data = {employeeId,assignedBy:actor.id};
    await prisma.buffetCounter.upsert({where:{date},create:{date,...data},update:data});
    return NextResponse.json({message:`${employee.name} can now redeem today's tickets.`});
  }
  if (body.action === "resend" && typeof body.id === "string") return textTicket(body.id,false);
  if (body.action !== "paid" || body.confirmed !== true) return error("Confirm payment first.");
  const {veg,nonVeg,submission,amount} = body;
  const mobile = typeof body.phone === "string" ? body.phone.replace(/[\s()-]/g,"").replace(/^(?:\+?91)?([6-9]\d{9})$/,"$1") : "";
  if (!/^[6-9]\d{9}$/.test(mobile)) return error("Enter a valid Indian mobile number.");
  if (![veg,nonVeg].every(n=>Number.isInteger(n) && n>=0 && n<=999) || veg+nonVeg<1)
    return error("Enter whole plate counts and at least one plate.");
  if (typeof amount !== "string" || !/^\d{1,7}(\.\d{1,2})?$/.test(amount) || Number(amount)<=0)
    return error("Enter the total collected in rupees.");
  if (typeof submission !== "string" || !/^[a-f0-9-]{36}$/i.test(submission)) return error("Invalid order reference.");
  const phone = "+91"+mobile, paise = Math.round(Number(amount)*100);
  const paidBy = actor.kind+":"+actor.id;
  const order = await prisma.buffetOrder.upsert({where:{submission},update:{},
    create:{submission,date,phone,veg,nonVeg,paise,paidBy,token:randomBytes(24).toString("base64url")}});
  if (order.paidBy!==paidBy || order.date!==date || order.phone!==phone || order.veg!==veg || order.nonVeg!==nonVeg || order.paise!==paise)
    return error("Order reference already used. Check the history before starting another order.",409);
  if (!announcementSmsConfig()) return NextResponse.json({message:"Payment saved. SMS not configured. Open the ticket below."});
  return textTicket(order.id,true);
}
