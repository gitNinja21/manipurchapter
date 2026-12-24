import QRCode from "qrcode";
import { getCurrentUser } from "@/lib/auth";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { todayWorkDate } from "@/lib/time";
import { announcementSmsConfig } from "@/lib/announcementSms";
import { headers } from "next/headers";

export const dynamic = "force-dynamic";
export const metadata = {robots:{index:false,follow:false},referrer:"no-referrer" as const};

export default async function Ticket({params}:{params:Promise<{token:string}>}) {
  const {token} = await params;
  const order = await prisma.buffetOrder.findUnique({where:{token}});
  if (!order) notFound();
  // Guests and the counter scan the same ticket. Only the assigned employee
  // goes straight to the protected confirmation screen.
  const user = await getCurrentUser();
  const counterPath = "/employee/buffet?code=" + token;
  if (user?.role === "EMPLOYEE" && user.approved && !user.mustChangePassword) {
    const counter = await prisma.buffetCounter.findUnique({where:{date:todayWorkDate()}});
    if (counter?.employeeId === user.id) redirect(counterPath);
  }
  const state = order.redeemedAt ? "Already redeemed" : order.date !== todayWorkDate() ? "Expired" : "";
  const host = (await headers()).get("host");
  const origin = announcementSmsConfig()?.origin || (process.env.NODE_ENV === "production" ? "https://www.mcattendance.in" : "http://"+host);
  const qr = state ? null : await QRCode.toDataURL(origin+"/b/"+token,{width:480,margin:4});
  return <main className="min-h-screen bg-brand grid place-items-center px-5 py-10">
    <section className="w-full max-w-sm bg-white text-stone-900 text-center rounded-3xl p-6 shadow-xl">
      <p className="text-xs uppercase tracking-widest text-brand font-bold">Manipur Chapter</p>
      <h1 className="text-3xl font-bold mt-2">Buffet Day</h1>
      <p className="text-sm text-stone-600 mt-1">{order.date} · Paid ₹{(order.paise/100).toFixed(2)}</p>
      {qr ? <><img className="w-full" src={qr} alt="Single-use buffet collection QR code"/>
        <p>Show this QR at the buffet counter. Collect all plates together today.</p></> :
        <p className="my-10 font-bold text-xl text-red-800">{state}</p>}
      <div className="mt-5 border-t border-dashed pt-4 text-xl font-semibold">{order.veg} veg · {order.nonVeg} non-veg</div>
      {qr && !user && <a className="inline-block mt-4 text-sm underline" href={"/?next="+encodeURIComponent(counterPath)}>
        Counter staff sign in
      </a>}
    </section>
  </main>;
}
