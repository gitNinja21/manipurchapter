import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

test("rotating an attendant QR preserves earlier scans and independent one-use review sessions", async t => {
  const dir = mkdtempSync(join(tmpdir(),"review-invites-"));
  writeFileSync(join(dir,"test.db"),"");
  process.env.DATABASE_URL = "file:" + join(dir,"test.db");
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  execFileSync(process.execPath,[require.resolve("prisma"),"db","push","--skip-generate"],{stdio:"pipe"});
  const {prisma} = await import("./prisma");
  t.after(()=>prisma.$disconnect());
  const {issueReviewCode,claimReviewCode,submitReview,REVIEW_COOKIE} = await import("./customerReviewServer");
  const {id} = await prisma.user.create({data:{employeeCode:"TEST",name:"Server",passwordHash:"unused",approved:true,mustChangePassword:false}});
  const first = await issueReviewCode(id);
  const second = await issueReviewCode(id,first.id);
  assert.notEqual(second.code,first.code);
  assert.equal((await issueReviewCode(id,first.id)).id,second.id);
  const a = await claimReviewCode(first.code,first.id);
  const b = await claimReviewCode(second.code,second.id);
  const third = await issueReviewCode(id,second.id);
  assert.notEqual(third.id,second.id);
  await assert.rejects(claimReviewCode(first.code,first.id),/already been used/);
  const submit = (token:string)=>submitReview(new NextRequest("https://example.org/api/reviews/submit",
    {headers:{cookie:REVIEW_COOKIE+"="+token}}),{friendliness:5,attentiveness:5,accuracy:5,speed:5,overall:5});
  await submit(b.token);
  await submit(a.token);
  await submit(a.token);
  assert.equal(await prisma.customerReview.count({where:{userId:id}}),2);
  assert.equal((await issueReviewCode(id)).id,third.id);
});
