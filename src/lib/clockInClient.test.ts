import test from "node:test";
import assert from "node:assert/strict";
import { submitArrival } from "./clockInClient";
import { todayWorkDate } from "./time";

const attempt={id:crypto.randomUUID(),owner:"test",day:todayWorkDate()};
const empty={owner:attempt.owner,record:null};
const saved={...empty,record:{id:"receipt",clockInAt:new Date().toISOString(),workDate:attempt.day,clockInAttempt:attempt.id}};
const lost=async()=>{throw new Error("connection lost");};
const noop=()=>{};

test("lost response with committed punch is confirmed without resending",async()=>{
  let calls=0;
  assert.equal(await submitArrival(attempt,"{}",false,async()=>saved,noop,async()=>{calls++;return lost();}),"confirmed");
  assert.equal(calls,1);
});

test("failed upload retries once with the same attempt only after checking attendance",async()=>{
  const steps:string[]=[];
  const result=await submitArrival(attempt,"{}",false,async()=>{
    steps.push("check");
    return steps.length===2?empty:saved;
  },noop,async(_,init)=>{
    assert.equal(new Headers(init?.headers).get("x-clock-attempt"),attempt.id);
    steps.push("post");
    return steps.length===1?lost():Response.json({ok:true});
  });
  assert.deepEqual(steps,["post","check","post","check"]);
  assert.equal(result,"confirmed");
});

test("GPS approval stays pending even if response is lost",async()=>{
  assert.equal(await submitArrival(attempt,"{}",true,async()=>({...empty,pendingGpsRequests:[{id:"1",kind:"GPS_CLOCK_IN"}]}),noop,lost),"pending");
});

test("no false receipt on absent record, inferred attendance or account switch",async()=>{
  for(const state of [empty,{...saved,record:{...saved.record,missingPunch:"IN"}},{...saved,owner:"different"}])
    await assert.rejects(submitArrival(attempt,"{}",false,async()=>state,noop,async()=>Response.json({ok:true})));
});

test("rejection never retries and transient failures stop after one retry",async()=>{
  let calls=0;
  await assert.rejects(submitArrival(attempt,"{}",false,async()=>empty,noop,async()=>{
    calls++;return Response.json({error:"Outside radius"},{status:403});
  }),/Outside radius/);
  assert.equal(calls,1);
  calls=0;
  await assert.rejects(submitArrival(attempt,"{}",false,async()=>empty,noop,async()=>{calls++;return lost();}));
  assert.equal(calls,2);
});
