import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { todayWorkDate, formatIstTime } from "@/lib/time";
import { Action } from "@/app/buffet/Controls";

export default async function Counter({searchParams}:{searchParams:Promise<{code?:string}>}) {
  const user = await getCurrentUser();
  const date = todayWorkDate();
  const assignment = await prisma.buffetCounter.findUnique({where:{date}});
  if (!user || user.role!=="EMPLOYEE" || !user.approved || user.mustChangePassword || assignment?.employeeId!==user.id)
    return <p>Only today’s assigned buffet counter employee can open this ticket.</p>;
  const {code} = await searchParams;
  const order = typeof code==="string" ? await prisma.buffetOrder.findUnique({where:{token:code}}) : null;
  return <section className="max-w-md mx-auto p-6 bg-surface rounded-2xl shadow-sm space-y-5 text-center">
    <h1 className="text-2xl font-bold">Buffet counter</h1>
    <p>{user.name} · {date}</p>
    {!code ? <p>Scan the guest’s QR using your phone camera. Open the link in this signed-in browser.</p>
      : !order || order.date!==date ? <p role="alert" className="text-red-800 font-bold">Invalid or expired ticket. Do not issue plates.</p>
      : order.redeemedAt ? <p className="text-red-800 font-bold">Already redeemed at {formatIstTime(order.redeemedAt)}. Do not issue plates again.</p>
      : <><p>Paid at {formatIstTime(order.paidAt)} · Mobile ending {order.phone.slice(-4)}</p>
        <p className="text-3xl font-bold">{order.veg} veg · {order.nonVeg} non-veg</p>
        <p className="font-semibold text-amber-800">Not redeemed yet. Tap below and wait for confirmation before handing out plates.</p>
        <Action key={code} action="redeem" data={{token:code}} label="Redeem all plates"/></>}
  </section>;
}
