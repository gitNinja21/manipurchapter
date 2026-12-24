import { type PhoneStage } from "./clockInEvents";
import { todayWorkDate } from "./time";

// Older mobile browsers may lack the convenience APIs.
export function arrivalId() {
  if (typeof crypto.randomUUID==="function") return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?"-":"")+b.toString(16).padStart(2,"0")).join("");
}
export function arrivalTimeout(ms:number) {
  if (typeof AbortSignal.timeout==="function") return AbortSignal.timeout(ms);
  const controller=new AbortController();
  setTimeout(()=>controller.abort(),ms);
  return controller.signal;
}

export type Attempt={id:string;owner:string;day:string};
type EventRow={id:string;attempt:string;stage:PhoneStage;at:number};
const key=(owner:string)=>"mc:clock-events:"+owner;
const pendingKey=(owner:string)=>"mc:clock-pending:"+owner;
const sending=new Set<string>();
function queue(owner:string):EventRow[] {
  try {
    return JSON.parse(localStorage.getItem(key(owner))||"[]").filter((e:EventRow)=>Math.abs(Date.now()-e.at)<86400000);
  } catch {return [];}
}
export function remember(a:Attempt,active:boolean) {
  try {
    if (active) localStorage.setItem(pendingKey(a.owner),JSON.stringify(a));
    else if (pendingAttempt(a.owner)?.id===a.id) localStorage.removeItem(pendingKey(a.owner));
  } catch { /* Private browsing may disable storage. */ }
}
export function pendingAttempt(owner:string):Attempt|null {
  try {
    const a=JSON.parse(localStorage.getItem(pendingKey(owner))||"null");
    return a?.owner===owner && a.day===todayWorkDate()?a:null;
  } catch {return null;}
}
async function send(owner:string,events:EventRow[]) {
  const res=await fetch("/api/attendance/attempts",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({owner,events}),keepalive:true,signal:arrivalTimeout(8000)});
  return res.ok;
}
export async function flushEvents(owner:string) {
  if (sending.has(owner)) return;
  sending.add(owner);
  try {
    for (;;) {
      const events=queue(owner).slice(0,20);
      if (!events.length || !await send(owner,events)) break;
      const ids=new Set(events.map(e=>e.id));
      localStorage.setItem(key(owner),JSON.stringify(queue(owner).filter(e=>!ids.has(e.id))));
    }
  } catch { /* Retry on reconnect or next page refresh. */ }
  finally {sending.delete(owner);}
}
export function track(a:Attempt|null,stage:PhoneStage) {
  if (!a) return;
  const event={id:arrivalId(),attempt:a.id,stage,at:Date.now()};
  try {
    localStorage.setItem(key(a.owner),JSON.stringify([...queue(a.owner),event].slice(-60)));
    void flushEvents(a.owner);
  } catch {void send(a.owner,[event]).catch(()=>{});}
}

type Snapshot={owner:string;record?:{clockInAt?:string;clockInAttempt?:string;workDate:string;id:string;missingPunch?:string}|null;
  pendingGpsRequests?:{kind:string;id:string}[]};
export async function submitArrival(a:Attempt,body:string,fallback:boolean,
  read:()=>Promise<Snapshot>,report:(stage:PhoneStage)=>void,request=fetch) {
  const deadline=Date.now()+60000;
  const unknown="Clock-in not confirmed. Check attendance before retrying. If no time appears, take a fresh selfie.";
  for (let round=0;round<2;round++) {
    let rejection="",accepted=false;
    try {
      const response=await request(fallback?"/api/attendance/location-fallback":"/api/attendance/clock-in",{
        method:"POST",headers:{"Content-Type":"application/json","x-clock-attempt":a.id,"x-clock-owner":a.owner,"x-clock-day":a.day},
        body,signal:arrivalTimeout(25000)});
      const data=await response.json();
      accepted=response.ok;
      if (!accepted && response.status<500 && response.status!==408)
        rejection=data.error || "Clock-in rejected. Please try again.";
    } catch { /* The server may have committed before the connection dropped. */ }
    if (!accepted && !rejection) report("Connection interrupted");
    for (;;) {
      let snapshot:Snapshot;
      try {snapshot=await read();}
      catch {
        if (rejection || Date.now()>=deadline) throw new Error(rejection || unknown);
        await new Promise(resolve=>setTimeout(resolve,2500));
        continue;
      }
      if (snapshot.owner!==a.owner || todayWorkDate()!==a.day) throw new Error("Account or day changed. Refresh attendance.");
      const record=snapshot.record;
      if (record?.clockInAt && record.workDate===a.day && record.missingPunch!=="IN") {
        return record.clockInAttempt===a.id?"confirmed":"existing";
      }
      if (fallback && snapshot.pendingGpsRequests?.some(r=>r.kind==="GPS_CLOCK_IN")) return "pending";
      if (rejection || accepted || record || round || Date.now()>=deadline) throw new Error(rejection || unknown);
      report("Retrying upload");
      break;
    }
  }
  throw new Error(unknown);
}
