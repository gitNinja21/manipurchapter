import Link from "next/link";
import { requireAnalytics } from "@/lib/analytics/auth";
import { prisma } from "@/lib/prisma";
import { todayWorkDate, formatIstTime } from "@/lib/time";
import { announcementSmsConfig } from "@/lib/announcementSms";
import { validDate } from "@/lib/analytics/calendar";
import CaptainLogin from "@/components/CaptainLogin";
import AnalyticsLogout from "@/components/AnalyticsLogout";
import { Action, Refresh } from "./Controls";

export default async function Buffet({searchParams}:{searchParams:Promise<{date?:string}>}) {
  const actor = await requireAnalytics();
  if (!actor) return <main className="max-w-md mx-auto p-6 space-y-5">
    <h1 className="text-2xl font-bold">Buffet Day</h1><CaptainLogin/><Link href="/">Admin sign in</Link>
  </main>;
  const admin = actor.kind==="ADMIN";
  const today = todayWorkDate();
  const requested = (await searchParams).date;
  const date = typeof requested==="string" && validDate(requested) && requested<=today ? requested : today;
  const [orders,assignment,employees] = await Promise.all([
    prisma.buffetOrder.findMany({where:{date},orderBy:{paidAt:"desc"}}),
    prisma.buffetCounter.findUnique({where:{date:today}}),
    prisma.user.findMany({where:{role:"EMPLOYEE",approved:true,active:true,mustChangePassword:false},select:{id:true,name:true,employeeCode:true},orderBy:{name:"asc"}})
  ]);
  const counter = employees.find(e=>e.id===assignment?.employeeId);
  const veg = orders.reduce((n,o)=>n+o.veg,0);
  const nonVeg = orders.reduce((n,o)=>n+o.nonVeg,0);
  const collected = orders.filter(o=>o.redeemedAt).length;
  const sales = orders.reduce((n,o)=>n+o.paise,0);
  const card = "rounded-2xl bg-surface border border-foreground/10 p-5 space-y-4";
  return <div className="min-h-screen bg-background">
    <header className="bg-brand text-white"><div className="max-w-6xl mx-auto px-5 py-4 flex flex-wrap gap-4 items-center">
      <strong className="mr-auto">Manipur Chapter</strong>
      {admin && <Link href="/admin">Admin</Link>}<Link href="/analytics">Analytics</Link><AnalyticsLogout/>
    </div></header>
    <main className="max-w-6xl mx-auto p-5 space-y-6">
      <h1 className="text-3xl font-bold">Buffet Day</h1>
      <div className="grid gap-5 md:grid-cols-2">
        <section className={card}>
          <h2 className="text-xl font-semibold">New order · {today}</h2>
          {!announcementSmsConfig() && <p role="alert" className="text-red-800">SMS unavailable. Select Show QR beside the saved order so the guest can photograph it.</p>}
          <Action key={today} action="paid" data={{date:today}} label="Save payment & send ticket">
            <div className="grid grid-cols-2 gap-3">
              {["veg","nonVeg"].map(k=><label key={k}>{k==="veg"?"Veg":"Non-veg"}
                <input className="input mt-1" name={k} required type="number" min="0" max="999" defaultValue="0"/>
              </label>)}
            </div>
            <label className="block">Customer mobile (+91)<input name="phone" className="input mt-1" required type="tel" autoComplete="off" placeholder="10-digit mobile number"/></label>
            <label className="block">Total collected (₹)<input name="amount" className="input mt-1" required type="number" step="0.01" min="0.01" max="9999999.99"/></label>
            <label className="flex gap-2 items-center"><input type="checkbox" name="confirmed" required/>Payment received for all plates</label>
          </Action>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Today’s buffet counter</h2>
          <p className={counter?"text-brand font-semibold":"text-red-800"}>{counter?counter.name:"No employee assigned. Redemption is disabled."}</p>
          {admin && <Action key={today+counter?.id} action="assign" data={{date:today}} label="Assign counter">
            <label className="block">Employee
              <select name="employeeId" className="input mt-1" defaultValue={counter?.id || ""}>
                <option value="">No one — disable redemption</option>
                {employees.map(e=><option key={e.id} value={e.id}>{e.name} ({e.employeeCode})</option>)}
              </select>
            </label>
          </Action>}
          <p className="text-sm">Only the assigned employee can redeem tickets. Changing the assignment removes the previous employee’s access immediately. Access ends at midnight IST.</p>
          <p className="text-sm">Sign in as the assigned employee on the counter phone. Scan the guest’s QR with the phone camera, open the link and tap Redeem. Wait for confirmation before handing out plates.</p>
        </section>
      </div>
      <section className={card}>
        <div className="flex gap-4 items-center flex-wrap">
          <h2 className="mr-auto font-semibold text-xl">Order history</h2>
          <form className="flex items-center gap-2"><input aria-label="Order date" type="date" name="date" defaultValue={date} max={today} className="input"/><button className="underline">View</button></form>
          <Refresh/>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[["Guests",veg+nonVeg],["Veg / non-veg",veg+" / "+nonVeg],["Sales","₹"+(sales/100).toFixed(2)],[date===today?"Awaiting pickup":"Uncollected",orders.length-collected],["Redeemed",collected]].map(([label,value])=>
            <div key={label} className="bg-brand/5 rounded-xl p-3"><p className="text-sm">{label}</p><strong className="text-xl">{value}</strong></div>)}
        </div>
        {!orders.length && <p>No paid orders for {date}.</p>}
        {orders.map(o=><div key={o.id} className="border-t border-foreground/10 py-3 flex flex-wrap items-center gap-4 text-sm">
          <div className="mr-auto"><strong>{o.veg} veg · {o.nonVeg} non-veg · ₹{(o.paise/100).toFixed(2)}</strong>
            <p>{formatIstTime(o.paidAt)} · •••• {o.phone.slice(-4)} · SMS {o.sms}</p></div>
          {o.redeemedAt ? <strong>Redeemed {formatIstTime(o.redeemedAt)}</strong> : date!==today ? "Expired" :
            <><span>Awaiting pickup</span><a className="rounded-xl bg-brand px-4 py-2 font-semibold text-white" target="_blank" rel="noreferrer" href={"/b/"+o.token}>Show QR</a>
            <Action action="resend" data={{id:o.id,date}} label="Resend SMS"/></>}
        </div>)}
      </section>
    </main>
  </div>;
}
