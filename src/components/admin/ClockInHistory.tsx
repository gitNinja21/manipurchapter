"use client";
import {useState} from "react";
import {useTeamData} from "@/components/team/useTeamData";
import {todayWorkDate} from "@/lib/time";

type Row={id:string;attempt:string;stage:string;detail:string|null;createdAt:string;deviceAt:string|null;user:{name:string;employeeCode:string}};
const time=(date:string)=>new Date(date).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour12:true});

function Events({date,q}:{date:string;q:string}) {
  const {data,error,loading,reload}=useTeamData<{events:Row[];more:boolean}>(`/api/attendance/attempts?date=${date}&q=${encodeURIComponent(q)}`);
  return <>
    <button type="button" className="underline" onClick={reload}>Refresh history</button>
    {loading && <p>Loading…</p>}
    {error && <p role="alert">{error}</p>}
    {data && !data.events.length && <p>No clock-in events received for this selection.</p>}
    {data?.more && <p>Showing the latest 500 events. Search by employee to narrow the results.</p>}
    <ul className="divide-y max-h-96 overflow-auto">{data?.events.map(e=>
      <li className="py-2" key={e.id}>
        <div className="flex flex-wrap gap-x-3"><strong>{e.user.name} · {e.user.employeeCode}</strong>
          <span>{time(e.createdAt)} IST</span><span>Attempt {e.attempt.slice(0,8)}</span></div>
        <p className="break-words">{e.deviceAt?"Phone · "+time(e.deviceAt):"Server"} · <strong>{e.stage}</strong>{e.detail?" · "+e.detail:""}</p>
      </li>)}</ul>
  </>;
}

export default function ClockInHistory() {
  const [open,setOpen]=useState(false);
  const [date,setDate]=useState(todayWorkDate);
  const [q,setQ]=useState("");
  return <details className="admin-panel p-4 text-sm space-y-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Clock-in attempts</summary>
    <p>Newest first by server receipt time. Phone steps may arrive late and do not prove attendance. Match the attempt number to follow one submission.</p>
    <div className="flex flex-wrap gap-3">
      <label>Received on (IST)<input className="input" type="date" value={date} max={todayWorkDate()} onChange={e=>setDate(e.target.value)}/></label>
      <label>Employee name or code<input className="input" value={q} onChange={e=>setQ(e.target.value)}/></label>
    </div>
    {open && date && <Events date={date} q={q}/>}
  </details>;
}
