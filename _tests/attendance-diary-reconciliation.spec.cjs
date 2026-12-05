"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,"..");
function auditFixture(){
  const window={};
  vm.runInNewContext(fs.readFileSync(path.join(root,"practicum-attendance-audit.js"),"utf8"),{window});
  return window.EorapAttendanceAudit;
}
function uiFixture(){
  const window={};
  vm.runInNewContext(fs.readFileSync(path.join(root,"practicum-ui.js"),"utf8"),{window});
  return window.EorapPracticum;
}
function record(day,minutes,start="09:00",end="18:00",history=[]){
  return {day,minutes,entry:{start_time:start,end_time:end,history}};
}
function days130(){
  return Array.from({length:17},(_,i)=>record(
    "2026-11-"+String(i+1).padStart(2,"0"),
    i<15?480:300,"09:00",i<15?"18:00":"15:00"
  ));
}
test("exactly 130h on 17 unique approved dates passes numerical check without certifying completion",()=>{
  const result=auditFixture().reconcile({rows:days130()});
  assert.equal(result.confirmedDays,17);
  assert.equal(result.confirmedMinutes,7800);
  assert.equal(result.targetMinutes,7800);
  assert.equal(result.issues.length,0);
  assert.equal(result.flaggedDays,0);
  assert.equal(result.meetsNumbers,true);
  assert.equal(result.numericallyClear,true);
});
test("a higher cohort target preserves the minimum 130h and requires the actual target",()=>{
  const audit=auditFixture();
  const rows=days130();
  assert.equal(audit.reconcile({rows},{targetHours:140}).targetMinutes,8400);
  assert.equal(audit.reconcile({rows},{targetHours:140}).numericallyClear,false);
  assert.equal(audit.reconcile({rows},{targetHours:30}).targetMinutes,7800);
});
test("approved diary without checked-in and checked-out times flags a risk even if the 130h sum is met",()=>{
  const rows=days130();
  rows[0]=record(rows[0].day,480,null,null);
  const result=auditFixture().reconcile({rows});
  assert.equal(result.meetsNumbers,true);
  assert.equal(result.numericallyClear,false);
  assert.deepEqual(Array.from(new Set(result.issues.map(x=>x.code))),["no_attendance"]);
  assert.equal(result.flaggedDays,1);
});
test("approved diary minutes exceeding physical presence time is flagged; equal duration is not",()=>{
  const rows=days130();
  rows[0]=record(rows[0].day,480,"09:00","13:00");
  const result=auditFixture().reconcile({rows});
  assert.equal(result.issues.some(x=>x.code==="diary_exceeds_presence"),true);
  assert.equal(result.numericallyClear,false);
  assert.equal(auditFixture().reconcile({rows:[record("2026-11-01",240,"09:00","13:00")]}).issues.length,0);
});
test("malformed, reversed and absent times are distinct from pending corrections",()=>{
  const audit=auditFixture();
  const rows=[
    record("2026-11-01",480,"10:00","09:00"),
    record("2026-11-02",480,"24:01","18:00"),
    record("2026-11-03",null,"09:00","18:00",[{status:"pending"}])
  ];
  const result=audit.reconcile({rows});
  assert.equal(result.rows[0].flags.some(x=>x.code==="invalid_attendance"),true);
  assert.equal(result.rows[1].flags.some(x=>x.code==="no_attendance"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="unreviewed_attendance"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="pending_correction"),true);
});
test("only attendance records, unapproved diaries and pending approval never qualify as confirmed hours",()=>{
  const rows=days130();
  rows[3]=record(rows[3].day,null,"09:00","18:00",[{status:"pending"}]);
  const result=auditFixture().reconcile({rows});
  assert.equal(result.confirmedMinutes,7320);
  assert.equal(result.confirmedDays,16);
  assert.equal(result.numericallyClear,false);
  assert.equal(result.rows[3].flags.some(x=>x.code==="unreviewed_attendance"),true);
});
test("duplicate reviewed dates are excluded regardless of row order; no double counting into 130h",()=>{
  const audit=auditFixture();
  const rows=days130();
  rows.push(record(rows[0].day,240,"09:00","13:00"));
  const first=audit.reconcile({rows});
  const reversed=audit.reconcile({rows:rows.slice().reverse()});
  assert.equal(first.confirmedMinutes,7320);
  assert.equal(reversed.confirmedMinutes,7320);
  assert.equal(first.confirmedDays,16);
  assert.equal(first.issues.filter(x=>x.code==="duplicate_day").length,2);
  assert.equal(first.flaggedDays,1);
  assert.equal(first.numericallyClear,false);
});
test("4-to-8h daily boundary, zero, invalid minutes and submitted pending records are never treated as clear",()=>{
  const audit=auditFixture();
  const rows=[
    record("2026-11-01",239),
    record("2026-11-02",481),
    record("2026-11-03",0),
    record("2026-11-04","480"),
    record("2026-11-05",null)
  ];
  const result=audit.reconcile({rows});
  assert.equal(result.rows[0].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[1].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[3].flags.some(x=>x.code==="invalid_review_minutes"),true);
  assert.equal(result.rows[4].flags.some(x=>x.code==="unreviewed_attendance"),true);
  assert.equal(result.numericallyClear,false);
});
test("staff closeout cannot silently count duplicate reviewed dates as a numerical completion",()=>{
  const {confirmedPractice,practiceStandards}=uiFixture();
  const rows=days130().map(x=>({day:x.day,status:"reviewed",minutes:x.minutes}));
  const good=confirmedPractice(rows,"2026-12-05");
  assert.equal(good.minutes,7800);
  assert.equal(good.days,17);
  assert.equal(good.duplicateDays,0);
  assert.equal(good.shortfall,"");
  const bad=confirmedPractice([...rows,{...rows[0],minutes:240}],"2026-12-05");
  assert.equal(bad.days,16);
  assert.equal(bad.minutes,7320);
  assert.equal(bad.duplicateDays,1);
  assert.match(bad.shortfall,/중복 검토 완료 실습일 1일 확인/);
  assert.match(bad.shortfall,/부족/);
  const reordered=confirmedPractice([{...rows[0],minutes:240},...rows],"2026-12-05");
  assert.equal(reordered.minutes,bad.minutes);
  const notReviewed=confirmedPractice([...rows.slice(0,16),{...rows[16],status:"submitted"}],"2026-12-05");
  assert.equal(notReviewed.minutes,7500);
  assert.equal(practiceStandards.minutes,7800);
});
test("client uses read-only attendance_report RPC, and does not introduce a completion certificate or privileged write",()=>{
  const admin=fs.readFileSync(path.join(root,"admin.html"),"utf8");
  const trainee=fs.readFileSync(path.join(root,"trainee.html"),"utf8");
  const attendance=fs.readFileSync(path.join(root,"practicum-attendance.js"),"utf8");
  assert.match(admin,/practicum-attendance-audit\.js\?v=2/);
  assert.match(admin,/practicum-attendance\.js\?v=6/);
  assert.match(trainee,/practicum-attendance\.js\?v=6/);
  assert.match(admin,/practicum-ui\.js\?v=8/);
  assert.match(trainee,/practicum-ui\.js\?v=8/);
  assert.match(attendance,/출결·일지 불일치 점검/);
  assert.match(attendance,/rpc\(db, "attendance_report"/);
  assert.match(attendance,/공식 이수 확정이 아닙니다/);
  assert.doesNotMatch(attendance,/rpc\(db, "practicum_certify"|rpc\(db, "attendance_certify"/);
});

test("cohort goal above 130h is reflected consistently; lower or invalid target never reduces the minimum",()=>{
  const {confirmedPractice}=uiFixture();
  const rows=days130().map(x=>({day:x.day,status:"reviewed",minutes:x.minutes}));
  const higher=confirmedPractice(rows,"2026-12-05",8400);
  assert.equal(higher.targetMinutes,8400);
  assert.equal(higher.minutes,7800);
  assert.match(higher.shortfall,/10시간 부족/);
  assert.equal(confirmedPractice(rows,"2026-12-05",1800).targetMinutes,7800);
  assert.equal(confirmedPractice(rows,"2026-12-05",NaN).targetMinutes,7800);
  assert.equal(confirmedPractice(rows,"2026-12-05",7800).shortfall,"");
  const trainee=fs.readFileSync(path.join(root,"trainee.js"),"utf8");
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(trainee,/confirmedPractice\(eligible, today, target\)/);
  assert.match(trainee,/meter\.max = targetMinutes/);
  assert.match(trainee,/일별 시간 또는 중복 기록 확인 필요/);
  assert.match(review,/confirmedPractice\(records, today, cohort\.target_hours \* 60\)/);
});

test("planned calendar warns when even maximum daily hours cannot reach the cohort goal",()=>{
  const {plannedPractice}=uiFixture();
  const days=Array.from({length:18},(_,i)=>({day:"2027-01-"+String(i+1).padStart(2,"0"),cancelled:false}));
  const short=plannedPractice(days.slice(0,15),7800);
  assert.equal(short.days,15);
  assert.equal(short.requiredDays,17);
  assert.equal(short.capacityMinutes,7200);
  assert.equal(short.missingDays,2);
  assert.equal(short.missingMinutes,600);
  assert.equal(plannedPractice(days.slice(0,17),7800).missingMinutes,0);
  const higher=plannedPractice(days.slice(0,17),8400);
  assert.equal(higher.requiredDays,18);
  assert.equal(higher.missingMinutes,240);
  assert.equal(higher.missingDays,1);
  assert.equal(plannedPractice(days,8400).missingMinutes,0);
  assert.equal(plannedPractice([...days.slice(0,15),days[0],{...days[16],cancelled:true}],1800).days,15);
  assert.equal(plannedPractice([],NaN).requiredDays,17);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/plannedPractice\(days, cohort\.target_hours \* 60\)/);
  assert.match(review,/일정 상한은 이수 판정이 아닙니다/);
});

test("learner tasks distinguish overdue, correction, today, imminent, later and missing deadline in KST",()=>{
  const {traineeTasks}=uiFixture();
  const today="2027-01-05",now=Date.parse("2027-01-05T10:00:00+09:00");
  const row=(title,status,due_at,day=null)=>({title,status,due_at,day});
  const items=[
    row("late","draft","2027-01-05T09:00:00+09:00"),
    row("correction","changes","2027-01-01T18:00:00+09:00"),
    row("today diary","missing","2027-01-12T18:00:00+09:00",today),
    row("today report","missing","2027-01-05T18:00:00+09:00"),
    row("soon 2","draft","2027-01-07T18:00:00+09:00"),
    row("soon 1","draft","2027-01-06T18:00:00+09:00"),
    row("later diary","missing","2027-01-10T18:00:00+09:00","2027-01-04"),
    row("later report","missing","2027-01-12T18:00:00+09:00"),
    row("bad date","missing","not a date"),
    row("future diary","missing","2027-01-06T18:00:00+09:00","2027-01-06"),
    row("reviewed","reviewed","2027-01-01T18:00:00+09:00"),
    row("submitted","submitted","2027-01-01T18:00:00+09:00")
  ];
  const groups=traineeTasks(items,today,true,now);
  const names=key=>Array.from(groups[key],x=>x.item.title);
  assert.deepEqual(names("overdue"),["late"]);
  assert.deepEqual(names("corrections"),["correction"]);
  assert.deepEqual(names("today"),["today report","today diary"]);
  assert.deepEqual(names("soon"),["soon 1","soon 2"]);
  assert.deepEqual(names("later"),["later diary","later report"]);
  assert.deepEqual(names("unknown"),["bad date"]);
  assert.equal(Object.values(groups).flat().length,9);
  assert.equal(Object.values(traineeTasks(items,today,false,now)).flat().length,0);
  assert.equal(traineeTasks([row("KST midnight","missing","2027-01-05T15:00:00Z")],today,true,now).soon.length,1);
  assert.equal(traineeTasks([row("exact deadline","missing","2027-01-05T01:00:00Z")],today,true,now).overdue.length,1);
  const trainee=fs.readFileSync(path.join(root,"trainee.js"),"utf8");
  assert.match(trainee,/traineeTasks\(eligible, today, canWrite\)/);
  assert.match(trainee,/현재 조회만 가능합니다/);
  assert.match(trainee,/기존 제출기한/);
});

test("assigned review queue measures elapsed time from latest submission and excludes unassigned or nonpending items",()=>{
  const {reviewQueue}=uiFixture();
  const now=Date.parse("2027-01-05T12:00:00+09:00");
  const row=(work_id,submitted_at,opts={})=>({work_id,person_id:"p1",status:"submitted",can_review:true,version:1,submitted_at,...opts});
  const entries=[
    row("fresh","2027-01-05T11:30:00+09:00",{version:2,person_id:"p2"}),
    row("long","2027-01-02T12:00:00+09:00"),
    row("older","2027-01-01T12:00:00+09:00",{version:3}),
    row("unknown",null),
    row("future","2027-01-06T12:00:00+09:00"),
    row("not-mine","2027-01-01T12:00:00+09:00",{can_review:false}),
    row("reviewed","2027-01-01T12:00:00+09:00",{status:"reviewed"}),
    row("changes","2027-01-01T12:00:00+09:00",{status:"changes"}),
    row(null,"2027-01-01T12:00:00+09:00")
  ];
  const queue=reviewQueue(entries,now);
  assert.equal(queue.total,5);
  assert.equal(queue.longWait,2);
  assert.equal(queue.resubmitted,2);
  assert.equal(queue.unknown,2);
  assert.equal(queue.learners,2);
  assert.deepEqual(Array.from(queue.entries,e=>e.item.work_id),["older","long","fresh","future","unknown"]);
  assert.equal(queue.entries[1].waitHours,72);
  assert.equal(queue.entries[2].waitHours,0);
  assert.equal(queue.entries[3].waitHours,null);
  assert.equal(reviewQueue([],now).total,0);
  assert.equal(entries[0].work_id,"fresh");
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/reviewQueue\(relevant\)/);
  assert.match(review,/내 검토대기 전체 보기/);
  assert.match(review,/filter:"submitted", reviewOnly:true/);
  assert.match(review,/72시간은 내부 점검용 안내 기준/);
});

test("manager cohort overview keeps personal shortfalls separate, groups assigned workload and excludes out-of-scope items",()=>{
  const {cohortOverview}=uiFixture();
  const now=Date.parse("2027-01-05T12:00:00+09:00");
  const date=i=>"2026-12-"+String(i+1).padStart(2,"0");
  const reviewed=(id,count)=>Array.from({length:count},(_,i)=>({person_id:id,day:date(i),status:"reviewed",minutes:480,version:1}));
  const board={can_manage:true,today:"2027-01-05",end_date:"2027-01-20",
    roster:[{id:"a",name:"A",account:"active",reviewer_id:"r",reviewer_name:"지도자"},
      {id:"b",name:"B",account:"invited",reviewer_id:"r",reviewer_name:"지도자"},
      {id:"c",name:"C",account:"active"}],
    items:[...reviewed("a",18),...reviewed("b",16),
      {person_id:"b",status:"submitted",version:2,submitted_at:"2027-01-02T12:00:00+09:00"},
      {person_id:"b",status:"missing",version:0,due_at:"2027-01-04T18:00:00+09:00"},
      {person_id:"c",status:"changes",version:1},
      {person_id:"c",status:"submitted",version:1,submitted_at:null},
      {person_id:"c",day:"2027-01-06",status:"missing",version:0},
      {person_id:"other",status:"submitted",version:1}]};
  const data=cohortOverview(board,7800,now);
  assert.equal(data.learners,3);
  assert.equal(data.connected,2);
  assert.equal(data.reviewerMissing,1);
  assert.equal(data.confirmedMinutes,16320);
  assert.equal(data.cappedMinutes,15480);
  assert.equal(data.shortfallMinutes,7920);
  assert.equal(data.numericReached,1);
  assert.equal(data.expected,38);
  assert.equal(data.submitted,37);
  assert.equal(data.reviewed,34);
  assert.equal(data.pending,2);
  assert.equal(data.longWait,1);
  assert.equal(data.overdue,1);
  assert.equal(data.changes,1);
  assert.equal(data.needsReview,2);
  assert.equal(data.rows.find(r=>r.person.id==="a").flags.length,0);
  assert.equal(data.rows.find(r=>r.person.id==="b").flags.includes("종료일 기준 실습시간 확인"),false);
  assert.equal(cohortOverview({...board,end_date:board.today},7800,now).rows.find(r=>r.person.id==="b").flags.includes("종료일 기준 실습시간 확인"),true);
  assert.equal(data.reviewers.find(r=>r.id==="r").learners,2);
  assert.equal(data.reviewers.find(r=>r.id==="r").longWait,1);
  assert.equal(data.reviewers.find(r=>r.id==="").unknownWait,1);
  assert.equal(cohortOverview({...board,can_manage:false},7800,now),null);
  assert.equal(cohortOverview({can_manage:true,roster:[],items:[]},7800,now).targetMinutes,0);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/if \(state\.board\.can_manage\) tabs\.unshift\(\["overview", "차수 운영현황"\]\)/);
  assert.match(review,/cohortOverview\(\{\.\.\.state\.board, end_date:cohort\.end_date\}/);
  assert.match(review,/초과 실습시간은 다른 실습생의 부족시간을 상쇄하지 않습니다/);
});

test("closeout cross-check distinguishes missing coverage, conflicting diary snapshots and outstanding reports",()=>{
  const {crossCheck}=auditFixture();
  const today="2027-01-20";
  const rows=days130();
  const days=rows.map(r=>({day:r.day,cancelled:false}));
  const diaries=rows.map(r=>({day:r.day,status:"reviewed",minutes:r.minutes}));
  const reports=[{status:"reviewed"}];
  const run=(r,items=[...diaries,...reports],planned=days)=>crossCheck({today,rows:r},{items,days:planned,today,targetHours:130});
  const clear=run(rows);
  assert.equal(clear.available,true);
  assert.equal(clear.needsVerification,false);
  assert.equal(clear.expectedDays,17);
  assert.equal(clear.attendanceDays,17);
  const missing=run(rows.slice(1));
  assert.equal(missing.needsVerification,true);
  assert.equal(missing.issues.some(i=>i.label.includes("출결 조회 범위 누락")),true);
  const conflict=run(rows.map((r,i)=>i===0?{...r,minutes:240}:r));
  assert.equal(conflict.issues.some(i=>i.label.includes("인정시간 불일치")),true);
  const pending=run(rows,[...diaries,{status:"draft"},{status:"submitted"},{status:"changes"}]);
  assert.equal(pending.reportStats.outstanding,3);
  assert.equal(pending.reportStats.missing,1);
  assert.equal(pending.reportStats.pending,1);
  assert.equal(pending.reportStats.changes,1);
  assert.equal(pending.needsVerification,true);
  assert.equal(run(rows,diaries).needsVerification,true);
  assert.equal(run([],[]).needsVerification,true);
  assert.equal(run(rows,[...diaries.slice(1),...reports]).issues.some(i=>i.label.includes("실습일지 배정")),true);
  assert.equal(run(rows,[...diaries,...reports],days.map((d,i)=>i===0?{...d,cancelled:true}:d)).issues.some(i=>i.label.includes("유효 실습일 범위")),true);
  assert.equal(crossCheck({today:"2027-01-19",rows},{today,items:diaries,days}).available,false);
  assert.equal(crossCheck({today,rows:null},{today,items:diaries,days}).available,false);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/rpc\(db,"attendance_report",\{p_cohort:cohort\.id,p_person:person\}\)/);
  assert.match(review,/state\.board!==snapshot/);
  assert.match(review,/출결·일지·보고서 교차점검/);
});
