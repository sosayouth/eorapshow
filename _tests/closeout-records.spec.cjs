"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,"..");
const source=fs.readFileSync(path.join(root,"practicum-closeout.js"),"utf8");
function panel(){
 const window={};
 vm.runInNewContext(source,{window});
 return window.EorapCloseout;
}
const learner="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function recorded(stage,revision=1){
 return {person_id:learner,stage,status:"recorded",revision,
   evidence_ref:"QA-20261205-EXAMPLE",event_date:"2026-12-05"};
}
test("four administrative stages are distinct from a statutory qualification verdict",()=>{
 const m=panel();
 assert.deepEqual(Array.from(m.steps.map(row=>row[0])),[
   "discrepancy_reviewed","evaluation_sent","official_registered","certificate_issued"
 ]);
 assert.doesNotMatch(source,/function\s+certify|function\s+awardQualification/);
 assert.match(source,/자동 이수 확정 기능이 아닙니다/);
});
test("missing record is a pending revision-zero state, never an invented completed action",()=>{
 const state=panel().stepState([],learner,"evaluation_sent");
 assert.equal(state.status,"pending");
 assert.equal(state.revision,0);
 assert.equal(state.evidence_ref,null);
 assert.equal(state.event_date,null);
});
test("reopened discrepancy stage warns even when evaluation and official registration have earlier evidence",()=>{
 const m=panel();
 const items=[
   {...recorded("discrepancy_reviewed",2),status:"pending"},
   recorded("evaluation_sent"),recorded("official_registered"),recorded("certificate_issued")
 ];
 assert.equal(m.stageWarnings(items,learner).length,1);
 assert.match(m.stageWarnings(items,learner)[0],/재검토/);
});
test("a separate trainee or a fully recorded series never inherits unrelated progress",()=>{
 const m=panel();
 const items=[recorded("discrepancy_reviewed"),recorded("evaluation_sent"),
   recorded("official_registered"),recorded("certificate_issued")];
 assert.equal(m.stageWarnings(items,learner).length,0);
 assert.equal(m.stepState(items,"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","certificate_issued").status,"pending");
});
test("13-hour and duplicate-reviewed-day conditions remain staff review flags",()=>{
 const m=panel();
 assert.equal(m.readiness({
   totals:{days:17,minutes:7800,shortfall:"중복 검토 완료 실습일 1일 확인",checkDays:1},
   outstanding:2
 }).reviewNeeded,true);
 const result=m.readiness({
   totals:{days:15,minutes:7800,shortfall:"",checkDays:0},
   outstanding:0
 });
 assert.equal(result.reviewNeeded,false);
 assert.equal(result.notes.length,0);
});
test("UI does not silently save without deployed server RPC, or issue a trainee certificate",()=>{
 const html=fs.readFileSync(path.join(root,"admin.html"),"utf8");
 const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
 assert.match(html,/practicum-closeout\.js\?v=1/);
 assert.match(html,/practicum-review\.js\?v=13/);
 assert.ok(html.indexOf("practicum-closeout.js")<html.indexOf("practicum-review.js"));
 assert.match(review,/EorapCloseout\.mount\(\{ db, cohort, rows \}\)/);
 assert.match(source,/PGRST202/);
 assert.match(source,/if\(!available\)/);
 assert.match(source,/여기서 처리 이력을 저장하지는 않습니다/);
 assert.match(source,/rpc\(db,"closeout_record",args\)/);
 assert.doesNotMatch(source,/localStorage|sessionStorage/);
});
test("candidate SQL enforces tenant manager, optimistic revision, evidence and append-only history",()=>{
 const sql=fs.readFileSync(path.join(root,"backend","eorapshow_practicum_closeout_candidate.sql"),"utf8");
 assert.match(sql,/private\.practicum_manager\(learner\.institution_id\)/);
 assert.match(sql,/private\.practicum_manager\(org\)/);
 assert.match(sql,/p_expected_revision/);
 assert.match(sql,/for update of p/);
 assert.match(sql,/using errcode='PT422'/);
 assert.match(sql,/private\.practicum_closeout_events/);
 assert.match(sql,/p_evidence_ref !~ /);
 assert.match(sql,/p_event_date>timezone\('Asia\/Seoul',now\(\)\)::date/);
 assert.match(sql,/revoke all on private\.practicum_closeout_state,private\.practicum_closeout_events/);
 assert.match(sql,/alter table private\.practicum_closeout_events enable row level security/);
 assert.match(sql,/grant execute on function[\s\S]*to authenticated;/);
 assert.doesNotMatch(sql,/grant\s+(insert|update|delete)\s+on\s+private\.practicum_closeout_events\s+to\s+authenticated/i);
});
test("the isolated CI gate refuses any non-disposable PostgreSQL database",()=>{
 const candidate=fs.readFileSync(path.join(root,"backend","eorapshow_practicum_closeout_candidate.sql"),"utf8");
 const fixture=fs.readFileSync(path.join(root,"supabase","tests","isolated","closeout-prerequisites.sql"),"utf8");
 const wf=fs.readFileSync(path.join(root,".github","workflows","bridge-closeout-isolated.yml"),"utf8");
 assert.match(fixture,/current_database\(\)<>'bridge_closeout_fixture'/);
 assert.match(wf,/POSTGRES_DB: bridge_closeout_fixture/);
 assert.match(wf,/postgres:17\.11/);
 assert.match(wf,/closeout-ledger-test\.sql/);
 assert.match(candidate,/create table private\.practicum_closeout_state/);
 assert.doesNotMatch(wf,/SUPABASE_SERVICE_ROLE_KEY|\.supabase\.co/);
});


test("release preflight is read-only and fail-closed on existing functions, schema drift and grants",()=>{
 const sql=fs.readFileSync(path.join(root,"backend","eorapshow_practicum_closeout_preflight_readonly.sql"),"utf8");
 assert.match(sql,/people\/cohorts target columns/);
 assert.match(sql,/staff profile authorization fields/);
 assert.match(sql,/active institution manager SQL signature/);
 assert.match(sql,/authenticated has private schema usage; anon denied/);
 assert.match(sql,/no existing closeout tables \(refuse partial rollout\)/);
 assert.match(sql,/no existing closeout RPCs \(refuse conflicting release\)/);
 assert.match(sql,/p\.prosecdef=true/);
 assert.match(sql,/private\.current_role\(\)/);
 assert.match(sql,/private\.current_institution\(\)/);
 assert.match(sql,/auth\.uid\(\)/);
 assert.doesNotMatch(sql,/^\s*(?:create|alter|insert|update|delete|truncate|drop|grant|revoke)\s/mi);
});
test("rollback is opt-in, takes an exclusive lock, and blocks any preserved administrative evidence",()=>{
 const sql=fs.readFileSync(path.join(root,"backend","eorapshow_practicum_closeout_rollback_empty_only.sql"),"utf8");
 assert.match(sql,/bridge\.closeout_rollback_approved/);
 assert.match(sql,/<> 'YES'/);
 assert.match(sql,/lock table private\.practicum_closeout_state,private\.practicum_closeout_events/);
 assert.match(sql,/in access exclusive mode/);
 assert.match(sql,/exists\(select 1 from private\.practicum_closeout_state limit 1\)/);
 assert.match(sql,/exists\(select 1 from private\.practicum_closeout_events limit 1\)/);
 assert.match(sql,/using errcode='PT422'/);
 assert.match(sql,/lock_timeout='5s'/);
 assert.doesNotMatch(sql,/\bcascade\b/i);
});
test("isolated closeout CI exercises preflight before and after install and denies populated rollback",()=>{
 const wf=fs.readFileSync(path.join(root,".github","workflows","bridge-closeout-isolated.yml"),"utf8");
 assert.match(wf,/POSTGRES_DB: bridge_closeout_fixture/);
 assert.match(wf,/preflight-before\.txt/);
 assert.match(wf,/preflight-after\.txt/);
 assert.match(wf,/preflight-restored\.txt/);
 assert.match(wf,/Rollback deleted historical closeout evidence/);
 assert.match(wf,/Rollback unexpectedly bypassed explicit approval/);
 assert.match(wf,/bridge\.closeout_rollback_approved='YES'/);
 assert.match(wf,/closeout-ledger-test\.sql/);
 assert.doesNotMatch(wf,/SUPABASE_SERVICE_ROLE_KEY|\.supabase\.co/);
});
