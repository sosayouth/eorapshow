(() => {
  "use strict";
  // Advisory reconciliation only. This module never changes attendance, diary or completion status.
  const standard=Object.freeze({days:15,minutes:7800,minDailyMinutes:240,maxDailyMinutes:480});
  const labels=Object.freeze({
    duplicate_day:"동일 실습일 중복",
    no_attendance:"출결 시작·종료 누락",
    invalid_attendance:"출결 시각 역전·형식 오류",
    diary_exceeds_presence:"승인 일지시간이 체류시간 초과",
    unreviewed_attendance:"출결은 있으나 승인 일지 없음",
    invalid_review_minutes:"승인시간 값 오류",
    daily_range:"일일 4~8시간 기준 확인",
    pending_correction:"출결 정정 승인 대기"
  });
  const hhmm=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  function clock(value) {
    if(typeof value!=="string"||!hhmm.test(value))return null;
    return Number(value.slice(0,2))*60+Number(value.slice(3));
  }
  function reconcile(report,{targetHours=130}={}) {
    const rows=Array.isArray(report?.rows)?report.rows:[];
    const goal=Math.max(standard.minutes,Number.isInteger(targetHours)&&targetHours>0?targetHours*60:standard.minutes);
    const counts=new Map();
    for(const row of rows) {
      if(typeof row?.day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(row.day))
        counts.set(row.day,(counts.get(row.day)||0)+1);
    }
    let confirmedMinutes=0,confirmedDays=0;
    const issues=[];
    const checked=rows.map(row=>{
      const day=typeof row?.day==="string"?row.day:"";
      const entry=row?.entry||{};
      const start=clock(entry.start_time);
      const end=clock(entry.end_time);
      const rawPresent=Boolean(entry.raw_start||entry.raw_end||entry.start_time||entry.end_time);
      const minuteValue=row?.minutes;
      const reviewed=minuteValue!==null&&minuteValue!==undefined;
      const validMinutes=reviewed&&Number.isInteger(minuteValue)&&minuteValue>=0;
      const rowIssues=[];
      const add=code=>{
        if(!rowIssues.includes(code))rowIssues.push(code);
      };
      if(counts.get(day)>1||!counts.has(day))add("duplicate_day");
      const histories=Array.isArray(entry.history)?entry.history:[];
      if(histories.some(item=>item?.status==="pending"))add("pending_correction");
      if(reviewed) {
        if(!validMinutes)add("invalid_review_minutes");
        else {
          if(minuteValue<standard.minDailyMinutes||minuteValue>standard.maxDailyMinutes)add("daily_range");
          if(start===null||end===null)add("no_attendance");
          else if(end<=start)add("invalid_attendance");
          else if(minuteValue>end-start)add("diary_exceeds_presence");
          // A duplicated or invalid reviewed day must not silently satisfy the numerical gate.
          if(!rowIssues.includes("duplicate_day")&&minuteValue>0) {
            confirmedDays++;
            confirmedMinutes+=minuteValue;
          }
        }
      } else if(rawPresent) {
        add("unreviewed_attendance");
        if(start!==null&&end!==null&&end<=start)add("invalid_attendance");
      }
      const summary={day,minutes:validMinutes?minuteValue:null,
        flags:rowIssues.map(code=>({code,label:labels[code]}))};
      for(const flag of summary.flags)issues.push({day,code:flag.code,label:flag.label});
      return summary;
    });
    const flaggedDays=new Set(issues.map(x=>x.day)).size;
    const meetsNumbers=confirmedMinutes>=goal&&confirmedDays>=standard.days;
    // "reviewable" is explicitly NOT an official completion / qualification determination.
    return Object.freeze({
      targetMinutes:goal,confirmedMinutes,confirmedDays,flaggedDays,
      issues,rows:checked,meetsNumbers,needsVerification:issues.length>0,
      numericallyClear:meetsNumbers&&issues.length===0
    });
  }
  // Cross-check two read-only snapshots for the selected learner; never imply official completion.
  function crossCheck(report, {items, days, today, targetHours=130}={}) {
    if (!Array.isArray(report?.rows) || !Array.isArray(items) || !Array.isArray(days) ||
        typeof today !== "string" || report.today !== today) {
      return {available:false,reason:"조회 자료 또는 기준일이 일치하지 않습니다. 운영현황을 새로고침해 주세요."};
    }
    const expected = new Set(days.filter(d=>d && !d.cancelled && typeof d.day==="string" && d.day<=today).map(d=>d.day));
    const diary = new Map();
    const reports = items.filter(i=>i && !i.day);
    for (const item of items) {
      if (!item?.day || item.day>today) continue;
      if (!diary.has(item.day)) diary.set(item.day,[]);
      diary.get(item.day).push(item);
    }
    const byDate=new Map();
    for (const row of report.rows) {
      if (!row || typeof row.day!=="string" || row.day>today) continue;
      if (!byDate.has(row.day)) byDate.set(row.day,[]);
      byDate.get(row.day).push(row);
    }
    const issues=[];
    const add=(day,label)=>issues.push({day,label});
    const audit=reconcile(report,{targetHours});
    for(const issue of audit.issues)add(issue.day,issue.label);
    for(const day of new Set([...expected,...diary.keys(),...byDate.keys()])) {
      const records=diary.get(day)||[];
      const rows=byDate.get(day)||[];
      if (expected.has(day)&&!rows.length) add(day,"출결 조회 범위 누락·출결 설정 확인");
      if (expected.has(day)&&!records.length) add(day,"실습일지 배정 또는 조회 범위 확인");
      if (!expected.has(day)) add(day,"등록된 유효 실습일 범위와 불일치");
      if (records.length>1) add(day,"일지 목록 동일 날짜 중복");
      if (records.length===1&&rows.length===1) {
        const item=records[0],value=rows[0].minutes;
        if (item.status==="reviewed") {
          if (!Number.isInteger(item.minutes)||item.minutes<0||value!==item.minutes)
            add(day,"검토 완료 일지시간과 출결 조회의 인정시간 불일치");
        } else if(value!==null&&value!==undefined) add(day,"일지 검토상태와 출결 조회의 인정시간 불일치");
      }
    }
    const reportStats={total:reports.length,missing:reports.filter(i=>["missing","draft"].includes(i.status)).length,
      pending:reports.filter(i=>i.status==="submitted").length,changes:reports.filter(i=>i.status==="changes").length,
      reviewed:reports.filter(i=>i.status==="reviewed").length};
    reportStats.outstanding=reportStats.total-reportStats.reviewed;
    const diaryOutstanding=[...diary.values()].flat().filter(i=>i.status!=="reviewed").length;
    return {available:true,expectedDays:expected.size,attendanceDays:byDate.size,diaryOutstanding,
      reportStats,audit,issues,flaggedDays:new Set(issues.map(i=>i.day)).size,
      needsVerification:!expected.size||!byDate.size||!reports.length||issues.length>0||diaryOutstanding>0||
        reportStats.outstanding>0||!audit.numericallyClear};
  }
  window.EorapAttendanceAudit=Object.freeze({reconcile,labels,standard,crossCheck});
})();