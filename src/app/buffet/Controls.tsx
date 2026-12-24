"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { buffetPrices, buffetTotal } from "@/lib/buffetPricing";
import { useRouter } from "next/navigation";

export function PrivateAmount({amount,label}:{amount:string;label:string}) {
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if (!visible) return;
    const hide=()=>setVisible(false);
    const timer=window.setTimeout(hide,10000);
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("blur",hide);
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",hide);
      window.removeEventListener("blur",hide);
    };
  },[visible]);
  return <button type="button" className="inline-flex items-center gap-2 rounded-lg px-2 py-1 text-brand hover:bg-brand/10"
    onClick={()=>setVisible(!visible)} aria-label={visible?`Hide ${label}, ₹${amount}`:`Show ${label}`}>
    {visible?"₹"+amount:"₹••••"} <span className="text-xs underline">{visible?"Hide":"Show"}</span>
  </button>;
}

export function Action({action,data,label,children}:{
  action:"redeem"|"paid"|"assign"|"resend";
  data:Record<string,string>;
  label:string;
  children?:ReactNode;
}) {
  const router = useRouter();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [failure,setFailure] = useState("");
  const [plates,setPlates] = useState({veg:"0",nonVeg:"0"});
  const total = buffetTotal(Number(plates.veg),Number(plates.nonVeg));
  const submission = useRef("");
  const counter = action==="redeem";
  useEffect(()=>{
    if (!counter || !message) return;
    const clear = () => location.replace("/employee/buffet");
    const timer = window.setTimeout(clear, 15000);
    window.addEventListener("pageshow", clear);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", clear);
    };
  },[counter,message]);
  if (counter && message) return <div role="status" className="bg-green-100 text-green-900 p-5 rounded-xl font-bold">
    {message}<a href="/employee/buffet" className="block underline mt-4">Ready for next guest</a>
  </div>;
  return <form className="space-y-3" onSubmit={async event=>{
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body:Record<string,unknown> = {...Object.fromEntries(fields),...data,action};
    if (action==="paid") {
      submission.current ||= crypto.randomUUID();
      Object.assign(body,{submission:submission.current,veg:Number(body.veg),nonVeg:Number(body.nonVeg),confirmed:fields.has("confirmed")});
    }
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch("/api/buffet",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result = await response.json();
      if (!response.ok) {
        setFailure(result.error || "Could not complete this action.");
        return;
      }
      if (action==="paid") {
        form.reset();
        setPlates({veg:"0",nonVeg:"0"});
        submission.current="";
      }
      setMessage(result.message);
      if (!counter) router.refresh();
    } catch {
      setFailure(counter ? "Result unknown. Check the ticket again before issuing plates." : "Result unknown. Check the order list before trying again.");
    } finally {setBusy(false);}
  }}>
    {children && <fieldset disabled={busy} className="space-y-3">
      {action==="paid" && <>
        <div className="grid grid-cols-2 gap-3">
          {(["veg","nonVeg"] as const).map(k=><div key={k}>
            <label htmlFor={k}>{k==="veg"?"Veg":"Non-veg"}</label>
            <PrivateAmount amount={String(buffetPrices[k])} label={k==="veg"?"veg price":"non-veg price"}/>
            <input className="input mt-1" id={k} name={k} required type="number" min="0" max="999"
              value={plates[k]} onChange={e=>setPlates({...plates,[k]:e.target.value})}/>
          </div>)}
        </div>
        <div className="flex justify-between rounded-xl bg-brand/5 p-3 font-semibold">
          Total to collect <PrivateAmount key={total} amount={total.toLocaleString("en-IN")} label="total to collect"/>
        </div>
      </>}
      {children}
    </fieldset>}
    <button className={action==="resend" ? "text-brand underline disabled:opacity-50" : "w-full rounded-xl bg-brand px-4 py-3 font-semibold text-white disabled:opacity-50"} disabled={busy}>
      {busy?"Working…":label}
    </button>
    {failure && <p role="alert" className="text-red-800 font-semibold">{failure}</p>}
    {message && <p role="status" className="text-green-800 font-semibold">{message}</p>}
  </form>;
}

export function Refresh({watch}:{watch:boolean}) {
  const router = useRouter();
  useEffect(()=>{
    if (!watch) return;
    const refresh=()=>{ if (!document.hidden) router.refresh(); };
    const timer=window.setInterval(refresh,5000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[watch,router]);
  return <button className="underline text-sm" onClick={()=>router.refresh()}>Refresh orders</button>;
}
