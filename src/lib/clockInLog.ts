import { prisma } from "./prisma";
import { validAttempt } from "./clockInEvents";
import type { NextRequest } from "next/server";

// Logging must never turn a successful punch into an error.
export async function logClockIn(req:NextRequest,userId:string,stage:string,detail?:string) {
  const attempt=req.headers.get("x-clock-attempt");
  if (!validAttempt(attempt)) return;
  try {
    await prisma.clockInEvent.create({data:{userId,attempt,stage,detail:detail?.slice(0,300)}});
  } catch { console.warn("Could not record clock-in diagnostic",stage); }
}
