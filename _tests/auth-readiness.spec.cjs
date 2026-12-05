"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {renderCandidate}=require("../scripts/render-purge-mfa-review.cjs");
const {validateAcceptance,loadTemplate}=require("../scripts/check-auth-acceptance.cjs");

const source=fs.readFileSync(path.resolve(__dirname,"..","backend","eorapshow_practicum_purge_cohort.sql"),"utf8");
const mutatePurge=(oldText,newText)=>{
  const begin=source.indexOf("create function private.practicum_purge_cohort(");
  assert.ok(begin>0);
  const tail=source.slice(begin);
  assert.ok(tail.includes(oldText));
  return source.slice(0,begin)+tail.replace(oldText,newText);
};

test("staged MFA SQL is generated from the reviewed actual purge function, not a fabricated wrapper",()=>{
  const sql=renderCandidate(source);
  assert.match(sql,/REVIEW-ONLY SQL CANDIDATE/);
  assert.match(sql,/create or replace function private\.practicum_purge_cohort\(/);
  assert.match(sql,/private\.practicum_can_purge_cohort\(\)/);
  assert.match(sql,/private\.practicum_high_risk_aal2_allowed\(\)/);
  assert.match(sql,/p_expected_impact is distinct from private\.practicum_cohort_purge_impact\(p_cohort\)/);
  assert.match(sql,/return private\.practicum_delete_cohort\(p_cohort, p_name\)/);
  assert.doesNotMatch(sql,/^commit;|^begin;|service.role|SUPABASE_SERVICE_ROLE_KEY/gm);
  assert.equal((sql.match(/create or replace function/g)||[]).length,1);
});

test("business authorization and AAL2 both precede the very first destructive lock",()=>{
  const sql=renderCandidate(source);
  const business=sql.indexOf("if not private.practicum_can_purge_cohort()");
  const aal2=sql.indexOf("if not private.practicum_high_risk_aal2_allowed()");
  const lock=sql.indexOf("for update;");
  const queue=sql.indexOf("insert into private.practicum_cohort_file_cleanup");
  const deletion=sql.indexOf("delete from private.practicum_reviews");
  assert.ok(business>0&&aal2>business&&lock>aal2&&queue>lock&&deletion>queue);
});

test("SQL review generator fails closed when source no longer matches live-review baseline",()=>{
  assert.throws(()=>renderCandidate(mutatePurge(
    "if not private.practicum_can_purge_cohort()",
    "if true")),/authorization differs/);
  assert.throws(()=>renderCandidate(mutatePurge(
    "perform 1 from public.cohorts c where c.id = p_cohort and c.name = p_name for update;",
    "perform 1 from public.cohorts for update;")),/first lock/);
  assert.throws(()=>renderCandidate(mutatePurge(
    "if not private.practicum_can_purge_cohort() then",
    "if not private.practicum_high_risk_aal2_allowed() then")),/authorization differs/);
});

test("public acceptance checklist starts not-ready and never claims live E2E completion",()=>{
  const data=loadTemplate();
  const result=validateAcceptance(data);
  assert.equal(result.case_count,8);
  assert.equal(result.passed,0);
  assert.equal(result.ready,false);
  assert.throws(()=>validateAcceptance(data,{strict:true}),/NOT READY/);
});

test("redacted evidence IDs are required for passed cases; PII and rogue fields are rejected",()=>{
  const data=loadTemplate();
  data.cases[0].status="passed";
  assert.throws(()=>validateAcceptance(data),/evidence ID/);
  data.cases[0].evidence_id="student@example.invalid";
  assert.throws(()=>validateAcceptance(data),/redacted QA ID/);
  data.cases[0].evidence_id="QA-20261205-01";
  assert.equal(validateAcceptance(data).passed,1);
  data.cases[0].email="student@example.invalid";
  assert.throws(()=>validateAcceptance(data),/unexpected fields/);
});

test("approval gate requires isolation, recovery drill, evidence for all cases and both approvals",()=>{
  const data=loadTemplate();
  for(const c of data.cases){ c.status="passed";c.evidence_id="QA-20261205-"+c.id.slice(-2); }
  assert.equal(validateAcceptance(data).ready,false);
  assert.throws(()=>validateAcceptance(data,{strict:true}),/NOT READY/);
  data.environment.separate_from_production=true;
  data.environment.approved=true;
  data.environment.destruction_plan_approved=true;
  data.environment.recovery_drill_passed=true;
  data.approvals.operations=true;
  data.approvals.security=true;
  assert.equal(validateAcceptance(data,{strict:true}).ready,true);
  data.cases[7].status="blocked";
  assert.equal(validateAcceptance(data).ready,false);
});

test("all eight distinct role scenarios are mandatory",()=>{
  const data=loadTemplate();
  data.cases[7].id="E2E-07";
  assert.throws(()=>validateAcceptance(data),/exactly E2E/);
  data.cases.pop();
  assert.throws(()=>validateAcceptance(data),/Exactly eight/);
});


test("public deployment smoke derives the trainee/admin cache references from the checked-out revision",()=>{
  const workflow=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-public-deployment.yml"),"utf8");
  assert.match(workflow,/Checkout the exact source revision under test/);
  assert.match(workflow,/expected_trainee_ref/);
  assert.match(workflow,/expected_observer_ref/);
  assert.match(workflow,/expected_admin_ref/);
  assert.match(workflow,/grep -Fq "\$expected_trainee_ref"/);
  assert.match(workflow,/grep -Fq "\$expected_admin_ref"/);
  assert.doesNotMatch(workflow,/grep -Fq 'trainee\.js\?v=18'/);
  const currentHtml=fs.readFileSync(path.resolve(__dirname,"..","trainee.html"),"utf8");
  assert.match(currentHtml,/trainee\.js\?v=20/);
});


test("isolated real-GoTrue verification cannot contact hosted Auth or send email",()=>{
  const workflow=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  const suite=fs.readFileSync(path.resolve(__dirname,"..","_tests","isolated-gotrue-auth.spec.cjs"),"utf8");
  assert.match(workflow,/image: postgres:17\.11/);
  assert.match(workflow,/supabase\/auth:v2\.197\.0/);
  assert.match(workflow,/BRIDGE_LOCAL_GOTRUE_URL: http:\/\/127\.0\.0\.1:9999/);
  assert.match(workflow,/GOTRUE_SMTP_HOST=127\.0\.0\.1/);
  assert.match(workflow,/GOTRUE_SMTP_PORT=1/);
  assert.match(workflow,/docker rm --force bridge-local-gotrue/);
  assert.match(suite,/\["127\.0\.0\.1", "localhost", "::1"\]/);
  assert.match(suite,/local\.protocol !== "http:"/);
  assert.match(suite,/pathname\.startsWith\("\/auth\/v1\/"\)/);
  assert.doesNotMatch(workflow,/SUPABASE_SERVICE_ROLE_KEY|\.supabase\.co|PROJECT_REF/);
});


test("real PostgREST gate verifies GoTrue JWTs against disposable institution RLS",()=>{
  const wf=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  const sql=fs.readFileSync(path.resolve(__dirname,"..","supabase","tests","isolated","gotrue-postgrest-rls-fixture.sql"),"utf8");
  const suite=fs.readFileSync(path.resolve(__dirname,"..","_tests","isolated-postgrest-rls.spec.cjs"),"utf8");
  assert.match(wf,/postgrest\/postgrest:v12\.2\.12/);
  assert.match(wf,/PGRST_DB_SCHEMAS=public/);
  assert.match(wf,/PGRST_JWT_SECRET="\$BRIDGE_LOCAL_GOTRUE_JWT_SECRET"/);
  assert.match(wf,/BRIDGE_LOCAL_POSTGREST_URL: http:\/\/127\.0\.0\.1:3000/);
  assert.match(wf,/node --test _tests\/isolated-postgrest-rls\.spec\.cjs/);
  assert.match(wf,/docker rm --force bridge-local-postgrest/);
  assert.match(sql,/current_database\(\) <> 'bridge_auth_fixture'/);
  assert.match(sql,/to_regclass\('auth\.users'\)/);
  assert.match(sql,/CREATE POLICY people_read/);
  assert.match(sql,/CREATE POLICY people_update/);
  assert.match(sql,/WITH CHECK\(private\.can_write\(institution_id\)\)/);
  assert.match(sql,/REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.fixture_revoke_person\(uuid\) TO service_role/);
  assert.match(suite,/Refusing outgoing call outside local fixtures/);
  assert.match(suite,/PostgREST must verify JWT signature/);
  assert.match(suite,/Revocation must affect old valid JWT immediately/);
  assert.doesNotMatch(sql,/yopweozdrvhfiiqohkwe|@bwyf\.or\.kr/);
});


test("review workflow fixture runs original stored SQL, not a hand-written copy of privileged functions",()=>{
  const {render,selected,extractFunction}=require("../scripts/render-real-practicum-fixture.cjs");
  const sql=render();
  assert.equal(selected.length,8);
  for(const name of ["practicum_diary_minutes","practicum_open","practicum_save",
    "practicum_review","practicum_attendance_minutes","practicum_reviewer"]) {
    assert.match(sql,new RegExp("FUNCTION private\\."+name+"\\(","i"));
  }
  assert.match(sql,/current_database\(\) <> 'bridge_auth_fixture'/);
  assert.match(sql,/private\.practicum_owner\(person_id,true\)/);
  assert.match(sql,/w\.status not in \('draft','changes'\)/);
  assert.match(sql,/private\.practicum_reviewer\(person_id\)/);
  assert.match(sql,/w\.status = 'reviewed'/);
  assert.match(sql,/private\.practicum_diary_minutes\(v\.body\)/);
  assert.throws(()=>extractFunction("create function private.practicum_save() returns text as $$ select 'x' $$;","practicum_save"),/Search path unset/);
  assert.throws(()=>extractFunction("","practicum_save"),/exactly one/);
  const wf=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  for(const name of ["diary-130hours-schema.sql","render-real-practicum-fixture.cjs","diary-130hours-rpc.sql"])
    assert.ok(wf.includes(name),"Workflow must install "+name);
});

test("the learner UI requires reviewed diary time, at least 15 valid days and 130 hours",()=>{
  const {runInNewContext}=require("node:vm");
  const window={};
  runInNewContext(fs.readFileSync(path.resolve(__dirname,"..","practicum-ui.js"),"utf8"),{window});
  const {practiceStandards,confirmedPractice}=window.EorapPracticum;
  assert.equal(practiceStandards.days,15);
  assert.equal(practiceStandards.minutes,7800);
  assert.equal(practiceStandards.minDayMinutes,240);
  assert.equal(practiceStandards.maxDayMinutes,480);
  const all=Array.from({length:17},(_,i)=>({
    day:"2026-11-"+String(i+1).padStart(2,"0"),
    status:"reviewed",
    minutes:i<15?480:300
  }));
  const complete=confirmedPractice(all,"2026-12-05");
  assert.equal(complete.days,17);
  assert.equal(complete.minutes,7800);
  assert.equal(complete.checkDays,0);
  assert.equal(complete.shortfall,"");
  const pending=confirmedPractice([...all.slice(0,16),{...all[16],status:"submitted"}],"2026-12-05");
  assert.equal(pending.minutes,7500);
  assert.match(pending.shortfall,/5시간/);
  const outlier=confirmedPractice([{...all[0],minutes:600}],"2026-12-05");
  assert.equal(outlier.checkDays,1);
});


test("stale work/review/purge conflicts never use retryable SQLSTATE 40001",()=>{
  const sources=[
    "backend/eorapshow_practicum_workflow.sql",
    "backend/eorapshow_practicum_portal_v1.sql",
    "backend/eorapshow_practicum_purge_cohort.sql"
  ];
  for(const file of sources){
    const sql=fs.readFileSync(path.resolve(__dirname,"..",file),"utf8");
    assert.doesNotMatch(sql,/errcode\s*=\s*'40001'/,
      file+": serialization_failure is retryable by PostgREST");
    assert.match(sql,/errcode\s*=\s*'PT422'/,
      file+": stale revisions need non-retryable 422 response");
  }
  const original=require("../scripts/render-real-practicum-fixture.cjs").render();
  assert.doesNotMatch(original,/errcode\s*=\s*'40001'/);
  assert.match(original,/errcode\s*=\s*'PT422'/);
});


test("live-role closeout acceptance uses exact staged SQL, genuine GoTrue logins and localhost-only RPCs",()=>{
  const workflow=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  const suite=fs.readFileSync(path.resolve(__dirname,"..","_tests","isolated-closeout-live-auth.spec.cjs"),"utf8");
  assert.match(workflow,/eorapshow_practicum_closeout_preflight_readonly\.sql/);
  assert.match(workflow,/eorapshow_practicum_closeout_candidate\.sql/);
  assert.match(workflow,/node --test _tests\/isolated-closeout-live-auth\.spec\.cjs/);
  assert.match(workflow,/closeout-auth-preflight\.txt/);
  assert.match(workflow,/PGRST_JWT_SECRET="\$BRIDGE_LOCAL_GOTRUE_JWT_SECRET"/);
  assert.match(suite,/\/admin\/users/);
  assert.match(suite,/\/token\?grant_type=password/);
  assert.match(suite,/Only disposable localhost endpoints are allowed/);
  assert.match(suite,/Previously valid JWT cannot mutate after staff suspension/);
  assert.match(suite,/Prior evidence must stay immutable after reopening/);
  assert.match(suite,/Trainee cannot access final closeout administration/);
  assert.doesNotMatch(workflow,/\.supabase\.co|SUPABASE_SERVICE_ROLE_KEY/);
});


test("real TOTP MFA gate stays on disposable GoTrue with an unchanged original AAL2 candidate",()=>{
  const wf=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  const fixture=fs.readFileSync(path.resolve(__dirname,"..","supabase","tests","isolated","gotrue-totp-aal2-fixture.sql"),"utf8");
  const spec=fs.readFileSync(path.resolve(__dirname,"..","_tests","isolated-gotrue-totp-aal2.spec.cjs"),"utf8");
  assert.match(wf,/GOTRUE_MFA_TOTP_ENROLL_ENABLED=true/);
  assert.match(wf,/GOTRUE_MFA_TOTP_VERIFY_ENABLED=true/);
  assert.match(wf,/supabase\/tests\/isolated\/high-risk-aal2-candidate\.sql/);
  assert.match(wf,/node --test _tests\/isolated-gotrue-totp-aal2\.spec\.cjs/);
  assert.match(fixture,/current_database\(\) <> 'bridge_auth_fixture'/);
  assert.match(fixture,/\\ir high-risk-aal2-candidate\.sql/);
  assert.match(fixture,/SELECT private\.practicum_high_risk_aal2_allowed\(\)/i);
  assert.match(fixture,/REVOKE ALL ON FUNCTION public\.bridge_fixture_high_risk_gate/);
  assert.match(fixture,/GRANT EXECUTE ON FUNCTION public\.bridge_fixture_expire_mfa_session\(uuid\) TO service_role/);
  assert.match(spec,/Refuse MFA testing against non-loopback endpoints/);
  assert.match(spec,/Real GoTrue TOTP enrollment available/);
  assert.match(spec,/Original AAL1 token cannot piggyback on upgraded session/);
  assert.match(spec,/Expired underlying session blocks otherwise valid AAL2 JWT/);
  assert.match(spec,/different-fixture-key-not-real-secret-2026/);
  assert.doesNotMatch(spec,/delete from public\.cohorts|practicum_purge_cohort/);
});


test("isolated GoTrue dual-factor recovery is real MFA, never a production or physical-device claim",()=>{
  const source=fs.readFileSync(path.resolve(__dirname,"..","_tests","isolated-gotrue-totp-aal2.spec.cjs"),"utf8");
  const workflow=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-gotrue-isolated.yml"),"utf8");
  assert.match(workflow,/GOTRUE_MFA_MAX_ENROLLED_FACTORS=10/);
  assert.match(workflow,/node --test _tests\/isolated-gotrue-totp-aal2\.spec\.cjs/);
  assert.match(source,/two actual GoTrue TOTP factors:/);
  assert.match(source,/Recovery factor has a different seed/);
  assert.match(source,/AAL1 cannot remove an already verified second factor/);
  assert.match(source,/Removed factor can never be challenged again/);
  assert.match(source,/Surviving recovery factor restores AAL2/);
  assert.match(source,/Recovered AAL2 never bypasses staff suspension/);
  assert.match(source,/afterTotpStep\(\)/);
  assert.match(source,/Refuse MFA testing against non-loopback endpoints/);
  assert.doesNotMatch(source,/https:\/\/[a-z0-9]{20}\.supabase\.co|SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(source,/console\.log\([^)]*(?:password|secret|factorId|access_token)/);
});


test("purge AAL2 candidate preserves original business SQL and fails closed on source drift",()=>{
  const {candidate,render,anchor,guard}=require("../scripts/render-purge-aal2-fixture.cjs");
  const sql=fs.readFileSync(path.resolve(__dirname,"..","backend","eorapshow_practicum_purge_cohort.sql"),"utf8");
  const {original,body}=candidate(sql);
  assert.equal(body.replace(guard,""),original,"Only AAL2 guard may be inserted");
  assert.ok(body.indexOf("if not private.practicum_can_purge_cohort()")<body.indexOf(guard));
  assert.ok(body.indexOf(guard)<body.indexOf(anchor));
  assert.ok(body.indexOf(anchor)<body.indexOf("insert into private.practicum_cohort_file_cleanup"));
  assert.ok(body.indexOf(anchor)<body.indexOf("delete from private.practicum_reviews"));
  assert.match(body,/p_expected_impact is distinct from private\.practicum_cohort_purge_impact/);
  assert.match(body,/errcode='PT422'/);
  assert.match(body,/return private\.practicum_delete_cohort\(p_cohort, p_name\)/);
  assert.throws(()=>candidate(sql.replace(anchor,"  perform 2;")),/anchor drift/);
  assert.throws(()=>candidate(sql.replace("if not private.practicum_can_purge_cohort() then","if false then")),/business guard drift/);
  assert.throws(()=>candidate(sql.replace(anchor,guard+anchor)),/Already modified/);
  const artifact=render();
  assert.match(artifact,/current_database\(\) <> 'bridge_auth_fixture'/);
  assert.match(artifact,/to_regprocedure\('private\.practicum_high_risk_aal2_allowed\(\)'\)/);
  assert.match(artifact,/revoke all on function private\.practicum_purge_cohort/);
  assert.doesNotMatch(artifact,/create (?:or replace )?function public\./i);
});
