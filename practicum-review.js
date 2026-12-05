(() => {
  "use strict";
  const { el, layout, button, field, input, select, badge, panel, message, rpc, dateLabel, versionList,
    printBundle, showPrint, formatMinutes, practiceStandards, confirmedPractice, plannedPractice, reviewQueue, cohortOverview } = window.EorapPracticum;
  const names = {
    missing: "미작성", draft: "임시저장", submitted: "검토 대기",
    changes: "보완 요청", reviewed: "검토 완료", scheduled: "예정"
  };
  const rowStatus = (row, today) => row.day && row.day > today && !row.work_id ? "scheduled" : row.status;
  function formSubmit(label, callback) {
    const submit = el("button", label, "pr-btn pr-primary");
    submit.type = "submit";
    const form = el("form");
    form.addEventListener("submit", event => {
      event.preventDefault();
      callback(submit);
    });
    return { form, submit };
  }
  function table(headers, rows, toCells) {
    const node = el("table", null, "pr-table");
    const head = el("thead");
    const header = el("tr");
    headers.forEach(title => {
      const th = el("th", title);
      th.scope = "col";
      header.append(th);
    });
    head.append(header);
    const body = el("tbody");
    rows.forEach(row => {
      const line = el("tr");
      toCells(row).forEach(value => {
        const td = el("td");
        td.append(value ?? "—");
        line.append(td);
      });
      body.append(line);
    });
    node.append(head, body);
    return layout("pr-scroll", node);
  }

  const cohortFields = "id,institution_id,year,name,start_date,end_date,target_hours";
  const minimumLabel = "공식 최소 기준은 " + practiceStandards.days + "일 · " + formatMinutes(practiceStandards.minutes) + "입니다.";

  function cohortForm({ centers, institution, record, label, onSave }) {
    const center = select(centers, institution);
    center.disabled = !!record;
    const name = input("text", record?.name || "");
    name.required = true;
    name.maxLength = 80;
    const start = input("date", record?.start_date || "");
    const end = input("date", record?.end_date || "");
    start.required = end.required = !record;
    const hours = input("number", String(record?.target_hours ?? practiceStandards.minutes / 60));
    hours.min = "1";
    hours.step = "1";
    hours.required = true;
    const { form, submit } = formSubmit(label, control => onSave({
      institution_id: record?.institution_id || center.value,
      year: record?.year ?? Number(start.value.slice(0, 4)), name: name.value.trim(),
      start_date: start.value || null, end_date: end.value || null, target_hours: hours.valueAsNumber
    }, control));
    const goalNote = el("p");
    const updateGoalNote = () => {
      const belowMinimum = hours.valueAsNumber > 0 && hours.valueAsNumber * 60 < practiceStandards.minutes;
      goalNote.className = belowMinimum ? "pr-alert" : "pr-muted";
      goalNote.textContent = belowMinimum ? "입력한 목표시간이 " + formatMinutes(practiceStandards.minutes)
        + "보다 적습니다. 공식 현장실습 차수의 목표시간을 확인해 주세요." : minimumLabel;
    };
    hours.addEventListener("input", updateGoalNote);
    updateGoalNote();
    form.append(layout("pr-grid", field("기관", center), field("차수명", name),
      field("시작일", start), field("종료일", end), field("목표 실습시간 (시간)", hours)), goalNote, submit);
    return form;
  }

  async function saveCohort(db, values, record) {
    if (!values.institution_id || !values.name || (!record && (!values.start_date || !values.end_date)) ||
      (values.start_date && values.end_date && values.start_date > values.end_date) ||
      !Number.isInteger(values.target_hours) || values.target_hours < 1) {
      throw new Error("기관, 차수명, 실습기간과 목표시간을 확인해 주세요.");
    }
    const records = db.from("cohorts");
    const action = record ? records.update(values).eq("id", record.id) : records.insert(values);
    const { data, error } = await action.select(cohortFields).single();
    if (error?.code === "23505") throw new Error("같은 기관과 연도에 같은 이름의 차수가 있습니다. 실습 목록에서 해당 차수를 선택해 주세요.");
    if (error || !data) throw new Error("차수를 저장하지 못했습니다. 기관과 기간을 확인해 주세요.");
    return data;
  }

  function create({ db, box, centers, institution, onBack }) {
    const notice = el("p");
    notice.hidden = true;
    const form = cohortForm({
      centers, institution, label: "실습 만들기", onSave: async (values, control) => {
        control.disabled = true;
        message(notice, "");
        try {
          const data = await saveCohort(db, values);
          mount({ db, box, cohort: data, onBack, centers, initialTab: "prepare" });
        } catch (error) { message(notice, error.message, true); }
        finally { control.disabled = false; }
      }
    });
    box.replaceChildren(layout("pr-app",
      layout("pr-row pr-between", el("h2", "새 실습 만들기"), button("실습 목록", onBack)), notice,
      panel(el("h3", "차수와 실습기간"), form)));
  }

  function parseRoster(value, today) {
    return value.split(/\r?\n/).flatMap((line, index) => {
      if (!line.trim()) return [];
      const columns = line.includes("\t") ? line.split("\t") :
        line.includes(",") ? line.split(",") : line.trim().match(/^(.+?)\s+(\S+)$/)?.slice(1);
      const [name, contact] = (columns || []).map(cell => cell.trim());
      if (/^(이름|성명)$/.test(name) && /^(이메일|휴대전화|연락처)/.test(contact)) return [];
      if (columns?.length !== 2 || !contact)
        throw new Error((index + 1) + "번째 줄에 이름과 이메일 또는 휴대전화 번호를 입력해 주세요.");
      const { entry, issues } = window.EorapPracticumRoster.validate({
        name, [contact.includes("@") ? "email" : "mobile"]: contact
      }, today);
      if (issues.length) throw new Error((index + 1) + "번째 줄 · " + issues.join(" "));
      return [entry];
    });
  }

  function mount({ db, box, cohort, onBack, centers = [], initialTab = "progress", initialTask, attendanceDay, backLabel = "실습 목록" }) {
    const notice = el("p");
    notice.hidden = true;
    const body = el("div");
    const heading = el("h2");
    heading.tabIndex = -1;
    const root = layout("pr-app", layout("pr-row pr-between", heading,
      button(backLabel, onBack)), notice, body);
    box.replaceChildren(root);
    const assignedDiaries = initialTask === "diaries";
    const state = {
      board: null, tab: initialTab, learner: "", kind: assignedDiaries ? "diary" : "",
      filter: assignedDiaries ? "submitted" : "", reviewOnly: assignedDiaries, page: 0,
      link: null, issuingLink: false, calendarDates: "", rosterText: "", invitee: "",
      rosterMode: "direct", rosterProfile: null, profileRequest: null, rosterSearch: "", rosterStatus: ""
    };
    const attendanceSelection = initialTab === "attendance" ? { day: attendanceDay, task: initialTask } : {};
    const attendance = window.EorapPracticumAttendance;
    const say = (text, error) => message(notice, text, error);
    async function run(task, control) {
      if (control) control.disabled = true;
      say("");
      try { return await task(); }
      catch (error) { say(error.message || "작업을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.", true); }
      finally { if (control) control.disabled = false; }
    }
    async function fetchBoard() {
      state.board = await rpc(db, "board", { p_cohort: cohort.id });
      render();
    }
    function render() {
      const tabs = [["progress", "일지·보고서 검토"]];
      if (state.board.can_manage) tabs.unshift(["overview", "차수 운영현황"]);
      if (state.board.can_manage) tabs.push(["prepare", "실습 준비"], ["access", "실습생 등록·계정"],
        ["calendar", "실습일·일지 마감"], ["reports", "제출할 보고서 설정"]);
      if (state.board.can_manage && attendance) tabs.push(["attendance", "출석·퇴근 기록"]);
    if (state.board.can_manage) tabs.push(["closeout", "실습 마감 확인"]);
      if (!tabs.some(([key]) => key === state.tab)) state.tab = "progress";
      heading.textContent = cohort.name + " · " + tabs.find(([key]) => key === state.tab)[1];
      const nav = el("nav", null, "pr-row pr-nav");
      nav.setAttribute("aria-label", "실습 운영 메뉴");
      tabs.forEach(([key, title]) => {
        const item = button(title, () => {
          state.tab = key;
          state.link = null;
          state.rosterProfile = null;
          state.profileRequest = null;
          say("");
          render();
        }, state.tab === key);
        if (state.tab === key) item.setAttribute("aria-current", "page");
        nav.append(item);
      });
      const view = { overview, progress, prepare, access, calendar, reports, closeout,
        attendance: () => attendance.managerPanel({ db, cohort, table, roster: state.board.roster,
          institution: centers.find(([id]) => id === cohort.institution_id)?.[1], selection: attendanceSelection })
      }[state.tab];
      body.replaceChildren(nav, view());
    }

    function overview() {
      const data = cohortOverview({...state.board, end_date:cohort.end_date}, cohort.target_hours * 60);
      if (!data) return panel(el("p", "운영현황 조회 권한이 없습니다.", "pr-muted"));
      const pct = (n,d) => d > 0 ? (n/d*100).toFixed(1) + "%" : "—";
      const go = (tab, learner = "", filter = "") => {
        Object.assign(state,{tab, learner, kind:"", filter, reviewOnly:false, page:0});
        render();
        heading.focus();
      };
      const stats = [
        ["계정 연결", data.connected + " / " + data.learners + "명"],
        ["지도자 미지정", data.reviewerMissing + "명"],
        ["개인별 목표시간 달성률", pct(data.cappedMinutes,data.targetMinutes)],
        ["개인별 부족시간 합계", formatMinutes(data.shortfallMinutes)],
        ["제출 이력 비율", pct(data.submitted,data.expected)],
        ["검토 완료 비율", pct(data.reviewed,data.expected)],
        ["검토대기 / 장기대기", data.pending + " / " + data.longWait + "건"],
        ["확인 필요 실습생", data.needsReview + "명"]
      ];
      const summary = panel(el("h3","차수 운영현황"),
        el("p","조회 시점의 등록 자료 기준입니다. 제출·검토 비율의 분모는 당일까지 등록된 일지와 배정 보고서이며, 초과 실습시간은 다른 실습생의 부족시간을 상쇄하지 않습니다.", "pr-muted"),
        layout("pr-grid",...stats.map(([title,value])=>layout("pr-stat",el("span",title),el("strong",value)))),
        el("p","시간·일수 수치 기준 도달 " + data.numericReached + " / " + data.learners +
          "명 · 기한 경과 " + data.overdue + "건 · 보완 요청 " + data.changes + "건", "pr-note"),
        layout("pr-row",button("현황 새로고침",event=>run(fetchBoard,event.currentTarget)),
          button("계정·지도자 관리",()=>go("access")),button("전체 검토대기",()=>go("progress","","submitted")),
          button("실습 마감 점검",()=>go("closeout")),
          ...(attendance ? [button("출결·정정 확인",()=>go("attendance"))] : [])));
      const priority = panel(el("h3","실습생별 확인사항"),
        el("p","확인사항이 많은 실습생부터 표시합니다. 진행 중인 실습의 목표시간 미달 자체는 이상으로 분류하지 않습니다. 출결 및 공식 행정증빙은 별도 확인이 필요합니다.", "pr-muted"));
      const flagged = data.rows.filter(row=>row.flags.length);
      if (flagged.length) priority.append(table(["실습생","확인 시간 / 목표","확인사항","업무"],flagged,row=>[
        row.person.name,formatMinutes(row.totals.minutes)+" / "+formatMinutes(row.totals.targetMinutes),
        row.flags.join(" · "),button("진행 상황 보기",()=>go("progress",row.person.id))
      ]));
      else priority.append(el("p",data.learners ? "현재 집계 기준에서 별도 확인사항이 없습니다." : "등록된 실습생이 없습니다.", "pr-muted"));
      const workload = panel(el("h3","지도자별 검토대기"),
        el("p","실습생의 지정 지도자 기준 배정 건수입니다. 공동 검토권한이나 실제 개인별 처리 실적을 뜻하지 않습니다. 72시간은 내부 점검용 안내 기준입니다.", "pr-muted"));
      if(data.reviewers.length) workload.append(table(["지도자","배정 실습생","검토대기","72시간 이상","제출시각 확인"],data.reviewers,row=>[
        row.name,row.learners+"명",row.pending+"건",row.longWait+"건",row.unknownWait+"건"
      ]));
      else workload.append(el("p","배정된 실습생이 없습니다.","pr-muted"));
      return layout("",summary,priority,workload);
    }

    function prepare() {
      const centerName = centers.find(([id]) => id === cohort.institution_id)?.[1] || cohort.institution_id;
      const available = [[cohort.institution_id, centerName]];
      const period = cohortForm({
        centers: available, institution: cohort.institution_id, record: cohort, label: "차수 저장",
        onSave: (values, control) => run(async () => {
          if (state.board.days.some(date => !date.cancelled &&
            ((values.start_date && date.day < values.start_date) || (values.end_date && date.day > values.end_date))))
            throw new Error("기간을 변경하려면 차수 밖에 남는 실습일을 먼저 조정해 주세요.");
          cohort = await saveCohort(db, values, cohort);
          await fetchBoard();
          say("차수와 목표 실습시간을 저장했습니다.");
        }, control)
      });
      return layout("", panel(el("h3", "차수와 실습기간"), period), calendar(), reports(), access());
    }

    function closeout() {
      const { roster, items, today } = state.board;
      const learnerItems = new Map(roster.map(person => [person.id, []]));
      for (const item of items) learnerItems.get(item.person_id)?.push(item);
      const rows = roster.map(person => {
        const records = learnerItems.get(person.id);
        const totals = confirmedPractice(records, today, cohort.target_hours * 60);
        const outstanding = records.filter(item => (!item.day || item.day <= today) && item.status !== "reviewed").length;
        return { person, totals, outstanding };
      });
      const guide = el("a", "공식 이력 등록·확인서 안내", "pr-btn");
      guide.href = "./index.html#official";
      const controls = layout("pr-row", guide);
      const summary = panel(el("h3", "실습생별 마감 확인"),
        el("p", minimumLabel + " 차수 적용 목표: " + formatMinutes(Math.max(practiceStandards.minutes, (cohort.target_hours || 0) * 60)) + ". 검토 완료 일지에 기록된 일수와 시간을 모았습니다.", "pr-note"),
        el("p", "하루 인정시간은 원칙적으로 4~8시간입니다. 범위를 벗어나거나 시간이 비어 있는 기록은 운영계획과 대조해 주세요.", "pr-muted"),
        controls);
      if (!rows.length) {
        summary.append(el("p", "이 차수에 등록된 실습생이 없습니다.", "pr-muted"));
        return summary;
      }

      const status = ({ shortfall, checkDays }) =>
        [shortfall, checkDays ? "일별 시간 확인 " + checkDays + "일" : ""].filter(Boolean).join(" · ") || "최소 일수·적용 목표시간 도달";
      summary.append(table(
        ["실습생", "확인 일수", "확인 시간", "기준 점검", "미완료 일지·보고서", "기록"],
        rows, ({ person, totals, outstanding }) => [
          person.name, totals.days + "일", formatMinutes(totals.minutes), status(totals), outstanding + "건",
          button("일지·보고서 보기", () => {
            Object.assign(state, { tab: "progress", learner: person.id, kind: "", filter: "", reviewOnly: false, page: 0 });
            render();
            heading.focus();
          })
        ]));
      controls.append(button("마감 점검표 인쇄", event => run(() => {
        const institution = centers.find(([id]) => id === cohort.institution_id)?.[1] || cohort.institution_id;
        const record = table(["실습생", "일수", "시간", "기준 점검", "평가서 발송일", "이력 등록일", "확인서 발급일"],
          rows, ({ person, totals }) => [
            person.name, totals.days + "일", formatMinutes(totals.minutes), status(totals), "", "", ""
          ]);
        const sheet = layout("pr-attendance-print", el("h1", "현장실습 마감 점검표"),
          el("p", [institution, cohort.name, today].join(" · ")),
          el("p", "검토 완료 일지 집계입니다. 대학에 평가서를 발송하고 공식 시스템에서 처리한 날짜를 기재하세요."),
          record);
        showPrint(layout("pr-print-only", sheet));
      }, event.currentTarget)));
      const selected = select(rows.map(row=>[row.person.id,row.person.name]),rows[0].person.id);
      const findings = el("div");
      findings.setAttribute("aria-live","polite");
      let request = 0;
      selected.addEventListener("change",()=>{request++;findings.replaceChildren();});
      const inspect = button("출결·일지·보고서 교차점검",event=>run(async()=>{
        const token=++request;
        const person=selected.value;
        const snapshot=state.board;
        findings.replaceChildren(el("p","선택한 실습생의 출결기록을 확인 중입니다.","pr-muted"));
        try {
          const report=await rpc(db,"attendance_report",{p_cohort:cohort.id,p_person:person});
          if(token!==request||selected.value!==person||state.board!==snapshot||!findings.isConnected)return;
          const audit=window.EorapAttendanceAudit;
          if(!audit?.crossCheck)throw new Error("교차점검 기능을 불러오지 못했습니다. 화면을 새로고침해 주세요.");
          const result=audit.crossCheck(report,{items:learnerItems.get(person),days:snapshot.days,today:snapshot.today,targetHours:cohort.target_hours});
          if(!result.available){findings.replaceChildren(el("p",result.reason,"pr-alert"));return;}
          const stats=result.reportStats;
          const resultPanel=panel(el("h4","개인별 교차점검 결과"),
            el("p","등록 실습일 "+result.expectedDays+"일 · 출결 조회일 "+result.attendanceDays+"일 · 확인 필요 "+result.flaggedDays+"일"),
            el("p","미완료 일지 "+result.diaryOutstanding+"건 · 보고서 "+stats.reviewed+" / "+stats.total+"건 검토 완료"),
            el("p","보고서 미작성·임시저장 "+stats.missing+"건 · 검토대기 "+stats.pending+"건 · 보완 요청 "+stats.changes+"건","pr-muted"),
            el("p",result.needsVerification?"추가 확인이 필요합니다.":"현재 조회 자료의 교차점검에서 추가 경고가 없습니다.",result.needsVerification?"pr-alert":"pr-note"),
            el("p","보고서 미배정·출결 조회 범위 부족도 확인 대상입니다. 현재 조회 결과는 공식 이수 확정이나 행정 처리 승인으로 저장되지 않습니다.","pr-muted"));
          if(!stats.total)resultPanel.append(el("p","배정된 보고서가 없습니다. 차수 운영계획을 확인해 주세요.","pr-note"));
          if(result.issues.length)resultPanel.append(table(["실습일","확인사항"],result.issues,issue=>[issue.day||"날짜 확인",issue.label]));
          findings.replaceChildren(resultPanel);
        } catch(error) {
          if(token!==request||!findings.isConnected)return;
          findings.replaceChildren(el("p","교차점검을 완료하지 못했습니다. 출결 설정·조회 권한 및 연결 상태를 확인하고 다시 시도해 주세요.","pr-alert"));
        }
      },event.currentTarget));
      summary.append(panel(el("h3","출결·일지·보고서 교차점검"),
        el("p","실습생을 선택하여 조회할 때만 기존 출석부 RPC를 호출합니다. 출결 설정 이전 기록이나 조회 실패는 정상으로 판정하지 않습니다.","pr-muted"),
        field("교차점검 대상 실습생",selected),inspect,findings));
      summary.append(el("p", "종료 처리 후 평가서 발송일, 공식 이력 등록일, 확인서 발급일을 점검표에 기재할 수 있습니다.", "pr-muted"));
      if (window.EorapCloseout) summary.append(window.EorapCloseout.mount({ db, cohort, rows }));
      return summary;
    }

    function progress() {
      const { roster, items, today, can_manage: canManage } = state.board;
      const student = select([["", "전체 실습생"], ...roster.map(person => [person.id, person.name])], state.learner);
      const kind = select([["", "일지·보고서"], ["diary", "일지"], ["report", "보고서"]], state.kind);
      const status = select([["", "전체 상태"], ...Object.entries(names)], state.filter);
      [[student, "learner"], [kind, "kind"], [status, "filter"]].forEach(([control, key]) =>
        control.addEventListener("change", () => {
          state[key] = control.value;
          state.page = 0;
          render();
        }));
      const mine = input("checkbox");
      mine.checked = state.reviewOnly;
      mine.addEventListener("change", () => {
        state.reviewOnly = mine.checked;
        state.page = 0;
        render();
      });
      const mineLabel = el("label", null, "pr-row");
      mineLabel.append(mine, el("span", "내가 검토할 항목만 보기"));
      const relevant = items.filter(item => (!state.learner || item.person_id === state.learner) &&
        (!state.kind || state.kind === (item.day ? "diary" : "report")) &&
        (!state.reviewOnly || item.can_review));
      const due = relevant.filter(i => !i.day || i.day <= today);
      const stats = [
        ["제출 이력", due.filter(i => i.version > 0).length + " / " + due.length + "건"],
        ["검토 대기", due.filter(i => i.status === "submitted").length + "건"],
        ["보완 요청", due.filter(i => i.status === "changes").length + "건"],
        ["검토 완료", due.filter(i => i.status === "reviewed").length + "건"]
      ];
      const queue = reviewQueue(relevant);
      const queueByWork = new Map(queue.entries.map(entry => [entry.item.work_id, entry]));
      const matching = relevant.filter(i => !state.filter || rowStatus(i, today) === state.filter);
      if (state.filter === "submitted") {
        const rank = new Map(queue.entries.map((entry,index) => [entry.item.work_id,index]));
        matching.sort((a,b) => (rank.get(a.work_id) ?? Infinity) - (rank.get(b.work_id) ?? Infinity));
      }
      const size = 30;
      const count = Math.ceil(matching.length / size);
      state.page = Math.min(state.page, Math.max(0, count - 1));
      const shown = matching.slice(state.page * size, (state.page + 1) * size);
      const content = panel(el("h3", "실습생별 진행 상황"),
        el("p", "본문과 검토 의견은 배정된 지도자가 제출 후 확인할 수 있습니다.", "pr-muted"),
        layout("pr-grid", field("실습생", student), field("종류", kind), field("상태", status)),
        mineLabel,
        layout("pr-grid", ...stats.map(([title, value]) =>
          layout("pr-stat", el("span", title), el("strong", value)))));
      const queueStats = [["검토 가능 대기", queue.total + "건"], ["72시간 이상 대기", queue.longWait + "건"],
        ["재제출", queue.resubmitted + "건"], ["대상 실습생", queue.learners + "명"]];
      const queuePanel = panel(el("h4", "나의 검토 업무"),
        el("p", "현재 실습생·종류 조회 조건 기준입니다. 대기기간은 최신 제출시각부터 계산하며, 72시간은 내부 점검용 안내 기준입니다.", "pr-muted"),
        layout("pr-grid", ...queueStats.map(([title,value]) => layout("pr-stat", el("span",title), el("strong",value)))),
        button("내 검토대기 전체 보기", () => {
          Object.assign(state, {learner:"", kind:"", filter:"submitted", reviewOnly:true, page:0});
          render();
          heading.focus();
        }, state.filter === "submitted" && state.reviewOnly && !state.learner && !state.kind));
      if (queue.unknown) queuePanel.append(el("p", "제출시각 확인 필요 " + queue.unknown + "건", "pr-note"));
      content.append(queuePanel);
      if (state.learner && items.some(item => item.person_id === state.learner && item.can_review)) {
        content.append(layout("pr-row pr-print-actions", button("일지·보고서 모아 인쇄", event => run(async () => {
          say("선택한 실습생의 제출본과 첨부 PDF를 준비하고 있습니다.");
          const entries = await rpc(db, "print_bundle", { p_person: state.learner });
          const omitted = await printBundle(db, entries, cohort);
          say(omitted.length ? "첨부 PDF " + omitted.length + "건을 불러오지 못했습니다. 제출 이력에서 원본을 내려받아 주세요."
            : "제출본을 날짜순으로 묶었습니다. 인쇄 또는 PDF로 저장해 주세요.", omitted.length > 0);
        }, event.currentTarget))));
      }
      if (!matching.length) {
        content.append(el("p", roster.length
          ? "조회 조건에 해당하는 항목이 없습니다." : canManage
            ? "등록된 실습생이 없습니다. ‘실습생 등록·계정’에서 명단을 등록해 주세요."
            : "이 차수에 배정된 실습생이 없습니다.", "pr-muted"));
        return content;
      }
      content.append(table(["실습생", "일지·보고서", "기한", "상태", "최근 제출·대기", "제출본"], shown, item => [
        item.person_name,
        item.day ? item.day + " 일지" : item.title + (item.individual ? " · 개별" : ""),
        dateLabel(item.due_at),
        layout("pr-row", badge(rowStatus(item, today)), ...(item.late ? [el("small", "제출 당시 기한 후")] : [])),
        (() => {
          const entry = queueByWork.get(item.work_id);
          if (!entry) return "—";
          const wait = entry.waitHours === null ? "제출시각 확인 필요" : entry.waitHours < 1 ? "1시간 미만 대기"
            : Math.floor(entry.waitHours / 24) + "일 " + (entry.waitHours % 24) + "시간 대기";
          return layout("", el("span", entry.submitted === null ? "—" : dateLabel(item.submitted_at)),
            el("small", wait + (entry.longWait ? " · 장기대기" : ""), entry.longWait ? "pr-alert" : "pr-muted"),
            ...(entry.resubmitted ? [el("small", "재제출 · " + item.version + "차")] : []));
        })(),
        item.can_review ? button(item.status === "submitted" ? "검토하기" : "이력 보기", event =>
          run(() => open(item.work_id), event.currentTarget), item.status === "submitted") : "—"
      ]));
      if (count > 1) {
        const move = delta => {
          state.page += delta;
          render();
        };
        const prev = button("이전", () => move(-1));
        const next = button("다음", () => move(1));
        prev.disabled = state.page === 0;
        next.disabled = state.page >= count - 1;
        content.append(layout("pr-row", prev, el("span", state.page + 1 + " / " + count + "쪽 · " + matching.length + "건"), next));
      }
      return content;
    }

    async function open(workId) {
      const item = await rpc(db, "item", { p_work: workId });
      const overview = panel(layout("pr-row pr-between",
        el("h3", item.person_name + " · " + item.title + (item.day ? " · " + item.day : "")),
        button("현황으로", () => { say(""); render(); })),
        layout("pr-row", badge(item.status), el("span", "제출기한 " + dateLabel(item.due_at), "pr-muted")));
      body.replaceChildren(overview, panel(versionList(db, item, notice, cohort)));
      overview.querySelector("button").focus();
      if (!item.can_review) return;
      const outcome = select([["reviewed", "검토 완료"], ["changes", "보완 요청"]]);
      const note = el("textarea");
      note.maxLength = 4000;
      const { form, submit } = formSubmit("검토 결과 저장", control => run(async () => {
        if (outcome.value === "changes" && !note.value.trim()) throw new Error("실습생이 보완할 내용을 입력해 주세요.");
        await rpc(db, "review", {
          p_work: item.id, p_version: item.version, p_outcome: outcome.value, p_feedback: note.value
        });
        await fetchBoard();
        say("검토 결과를 저장했습니다. 실습생 화면에 반영됩니다.");
      }, control));
      form.append(field("검토 결과", outcome), field("실습생에게 남길 의견", note), submit);
      body.append(panel(el("h3", "검토 의견 작성"), form));
    }

    async function registerStudents(rows, reviewer) {
      const result = await rpc(db, "register_roster", { p_cohort: cohort.id, p_reviewer: reviewer || null, p_rows: rows });
      state.rosterText = "";
      await fetchBoard();
      say(result.added + "명을 등록했습니다. 기존 등록 " + result.existing + "명은 건너뛰었습니다. 명단에서 초대할 실습생을 선택해 주세요.");
    }

    function registrationPanel(roster, reviewers) {
      const modes = [["direct", "직접 입력"], ["excel", "엑셀 업로드"], ["paste", "명단 붙여넣기"]];
      const modeBar = layout("pr-row");
      modes.forEach(([key, title]) => {
        const tab = button(title, () => {
          state.rosterMode = key;
          state.rosterProfile = null;
          state.profileRequest = null;
          say("");
          render();
        }, state.rosterMode === key);
        tab.setAttribute("aria-pressed", String(state.rosterMode === key));
        modeBar.append(tab);
      });
      const { directForm, excelForm } = window.EorapPracticumRoster;
      let form;
      if (state.rosterMode === "excel") {
        form = excelForm({ cohort, reviewers, people: roster, today: state.board.today, table, run, save: registerStudents });
      } else if (state.rosterMode === "paste") {
        form = rosterForm(reviewers);
      } else {
        form = directForm({
          today: state.board.today, profile: state.rosterProfile, reviewers, run,
          cancel: () => {
            state.rosterProfile = null;
            state.profileRequest = null;
            render();
          },
          save: async (values, reviewer, profile) => {
            if (!profile) {
              await registerStudents([values], reviewer);
              return;
            }
            await rpc(db, "update_roster_profile", {
              p_cohort: cohort.id, p_person: profile.person_id, p_reviewer: reviewer, p_profile: values
            });
            state.rosterProfile = null;
            state.profileRequest = null;
            await fetchBoard();
            say("기본정보를 저장했습니다.");
          }
        });
      }
      const region = layout("pr-roster-registration", el("h3", "실습생 등록·기본정보"), modeBar, form);
      region.id = "pr-roster-registration";
      region.tabIndex = -1;
      return region;
    }

    async function editProfile(person) {
      const request = { person: person.id };
      state.profileRequest = request;
      const profile = await rpc(db, "roster_profile", { p_cohort: cohort.id, p_person: person.id });
      if (state.profileRequest !== request) return;
      state.rosterProfile = profile;
      state.rosterMode = "direct";
      render();
      body.querySelector("#pr-roster-registration")?.focus();
    }

    function rosterForm(reviewers) {
      const area = el("textarea");
      area.value = state.rosterText;
      area.required = true;
      area.placeholder = "김실습, 01012345678";
      area.addEventListener("input", () => { state.rosterText = area.value; });
      const reviewer = window.EorapPracticumRoster.reviewerInput(reviewers);
      const { form, submit } = formSubmit("명단 등록", control => run(async () => {
        const rows = parseRoster(area.value, state.board.today);
        if (!rows.length) throw new Error("등록할 실습생 명단을 입력해 주세요.");
        await registerStudents(rows, reviewer.value);
      }, control));
      form.append(el("h4", "실습생 명단 등록"),
        el("p", "이름과 개인·학교 이메일 또는 휴대전화 번호를 한 줄에 한 명씩 입력하세요.", "pr-muted"),
        field("명단 붙여넣기", area), field("실습지도자", reviewer), submit);
      return form;
    }

    function access() {
      const { roster, reviewers } = state.board;
      const content = panel(el("h3", "실습생 등록·계정"),
        el("p", "가입된 실습생의 계정을 선택하면 비밀번호 초기화 링크를 발급할 수 있습니다.", "pr-muted"));
      content.append(registrationPanel(roster, reviewers));
      if (!roster.length) return content;
      const search = input("search", state.rosterSearch);
      const accounts = select([["", "전체 가입 상태"], ["unlinked", "미연결"], ["registered", "초대 대기"],
        ["invited", "초대 발급"], ["active", "연결 완료"], ["revoked", "접근 중지"]], state.rosterStatus);
      const rosterBox = el("div");
      const rosterCount = el("p", null, "pr-muted");
      rosterCount.setAttribute("role", "status");
      content.append(layout("pr-grid", field("이름으로 검색", search), field("가입 상태", accounts)),
        rosterCount, rosterBox);
      search.addEventListener("input", drawRoster);
      accounts.addEventListener("change", drawRoster);

      function drawRoster() {
        state.rosterSearch = search.value;
        state.rosterStatus = accounts.value;
        const match = search.value.trim().normalize().toLowerCase();
        const shown = roster.filter(entry => entry.name.normalize().toLowerCase().includes(match) &&
          (!accounts.value || entry.account === accounts.value));
        rosterCount.textContent = shown.length + "명 표시 · 전체 " + roster.length + "명";
        rosterBox.replaceChildren(shown.length ? table(["실습생", "가입 연락처", "지도자", "가입 상태", "관리"], shown, entry => {
          const actions = layout("pr-row", button("기본정보 수정", event => run(() => editProfile(entry), event.currentTarget)));
          if (entry.account === "active" || canInvite(entry)) {
            const label = entry.account === "active" ? "비밀번호 초기화" : "가입 링크 발급";
            actions.append(button(label, event => run(() => quickIssue(entry), event.currentTarget)));
          }
          const guide = entry.reviewer_name || reviewers.find(r => r.id === entry.reviewer_id)?.label || "지정됨";
          return [entry.name, [entry.email, entry.mobile].filter(Boolean).join(" · ") || "—",
            entry.reviewer_id ? guide : "추후 지정", badge(entry.account), actions];
        }) : el("p", "검색 조건에 해당하는 실습생이 없습니다.", "pr-muted"));
      }
      const person = select(roster.map(p => [p.id, p.name]), state.link?.person || state.invitee);
      const email = input("email");
      email.maxLength = 254;
      const mobile = input("tel");
      mobile.readOnly = true;
      const emailField = field("실습생 이메일", email);
      const mobileField = field("등록 휴대전화", mobile);
      const reviewer = window.EorapPracticumRoster.reviewerInput(reviewers);
      const saveReviewer = button("지도자 지정 저장", event => run(async () => {
        const personId = person.value;
        await rpc(db, "assign_reviewer", { p_cohort: cohort.id, p_person: personId, p_reviewer: reviewer.value || null });
        state.invitee = personId;
        await fetchBoard();
        say("실습지도자 지정을 저장했습니다.");
      }, event.currentTarget));
      const disable = button("접근 중지", event => run(async () => {
        if (!window.confirm("이 실습생의 접속을 중지하시겠습니까? 작성 기록은 보관됩니다.")) return;
        await rpc(db, "revoke", { p_person: person.value });
        state.link = null;
        await fetchBoard();
        say("실습생의 접속을 중지했습니다.");
      }, event.currentTarget));
      const linkResult = layout("pr-note");
      linkResult.id = "pr-account-link";
      linkResult.tabIndex = -1;
      const accountFields = el("fieldset", null, "pr-account-controls");
      const current = () => roster.find(p => p.id === person.value);
      const canInvite = entry => entry.practice_status !== "completed" && entry.account !== "active";
      function sync() {
        const selected = current();
        email.value = selected.email || "";
        mobile.value = selected.mobile || "";
        emailField.hidden = !!selected.mobile && !selected.email;
        mobileField.hidden = !selected.mobile;
        emailField.style.display = emailField.hidden ? "none" : "";
        mobileField.style.display = mobileField.hidden ? "none" : "";
        email.required = !selected.mobile;
        email.readOnly = ["active", "revoked"].includes(selected.account) && !!selected.email;
        reviewer.value = reviewers.some(item => item.id === selected.reviewer_id) ? selected.reviewer_id : "";
        saveReviewer.hidden = selected.account === "unlinked";
        const completed = selected.practice_status === "completed";
        submit.hidden = !canInvite(selected);
        submit.style.display = submit.hidden ? "none" : "";
        submit.disabled = submit.hidden;
        reset.hidden = selected.account !== "active";
        reset.style.display = reset.hidden ? "none" : "";
        reset.disabled = reset.hidden;
        email.disabled = submit.hidden || emailField.hidden;
        disable.hidden = completed || !["active", "invited"].includes(selected.account);
        linkResult.hidden = state.link?.person !== selected.id;
        if (linkResult.hidden) linkResult.replaceChildren();
      }
      function choose(selected) {
        person.value = selected.id;
        state.invitee = selected.id;
        state.link = null;
        sync();
      }
      person.addEventListener("change", () => {
        choose(current());
        say("");
      });

      const invite = () => issueLink({ email: email.value.trim(), reviewerId: reviewer.value || null });
      const resetPassword = () => issueLink({ action: "reset", cohortId: cohort.id });
      async function quickIssue(selected) {
        if (state.issuingLink) return;
        choose(selected);
        if (selected.account === "active") return resetPassword();
        if (!selected.email && !selected.mobile) {
          email.focus();
          say("가입 링크를 발급하려면 실습생 이메일을 입력해 주세요.");
          return;
        }
        if (selected.account === "revoked") {
          submit.focus();
          say("접근을 재개하려면 개별 가입 링크를 발급해 주세요.");
          return;
        }
        if (form.reportValidity()) return invite();
      }

      async function issueLink(payload) {
        if (state.issuingLink) return;
        const selected = current();
        state.issuingLink = true;
        state.invitee = selected.id;
        state.link = null;
        accountFields.disabled = true;
        rosterBox.inert = true;
        linkResult.hidden = true;
        linkResult.replaceChildren();
        say(selected.name + " 실습생의 개별 링크를 발급하고 있습니다.");
        try {
          const { data, error } = await db.functions.invoke("practicum-invite", {
            body: { personId: selected.id, ...payload }
          });
          if (error) {
            const details = await error.context?.json?.().catch(() => null);
            throw new Error(details?.error || "계정 링크를 발급하지 못했습니다. 다시 시도해 주세요.");
          }
          const url = new URL(data.url);
          if (url.origin !== location.origin || url.pathname !== new URL("./trainee.html", location.href).pathname)
            throw new Error("실습생 링크 주소를 확인해 주세요.");
          if (!form.isConnected) return;
          const issued = { person: selected.id, url: url.href, setup: data.setup === true, reset: data.reset === true };
          state.link = issued;
          let refreshed = true;
          try { await fetchBoard(); }
          catch {
            refreshed = false;
            if (form.isConnected) render();
          }
          if (state.link === issued && root.isConnected) {
            body.querySelector("#pr-account-link")?.focus();
            say(selected.name + (issued.reset ? " 실습생의 비밀번호 재설정 링크를 발급했습니다." : " 실습생의 가입 링크를 발급했습니다.") +
              (refreshed ? "" : " 최신 가입 상태는 화면을 다시 열어 확인해 주세요."));
          }
        } finally {
          state.issuingLink = false;
          accountFields.disabled = false;
          rosterBox.inert = false;
        }
      }

      const { form, submit } = formSubmit("개별 가입 링크 발급", control => run(invite, control));
      const reset = button("비밀번호 초기화", event => run(resetPassword, event.currentTarget), true);
      sync();
      drawRoster();
      if (!linkResult.hidden) {
        const issued = state.link;
        const name = current().name;
        const link = input("text", issued.url);
        link.readOnly = true;
        const title = issued.reset ? "비밀번호 재설정" : "어랍쇼 가입";
        const needsPassword = issued.reset || issued.setup;
        const instructions = el("textarea");
        instructions.readOnly = true;
        instructions.rows = 6;
        instructions.value = [
          name + " 실습생님, " + title + " 안내입니다.",
          "아래 개별 링크를 열어 주세요.", issued.url,
          needsPassword
            ? "개별 링크에서 임시 비밀번호 111111을 입력하고, 111111과 다른 새 비밀번호를 6자 이상으로 설정해 주세요."
            : "등록한 이메일 또는 휴대전화 번호로 로그인해 주세요.",
          ...(needsPassword ? ["설정 후에는 등록한 이메일 또는 휴대전화 번호와 새 비밀번호로 로그인해 주세요."] : [])
        ].join("\n");
        const instructionsField = field("복사할 안내문", instructions);
        instructionsField.hidden = true;
        function copy(label, control) {
          return button(label, event => run(async () => {
            try {
              await navigator.clipboard.writeText(control.value);
              say("클립보드에 복사했습니다.");
            } catch {
              if (control === instructions) instructionsField.hidden = false;
              control.focus();
              control.select();
              say("선택된 내용을 복사해 주세요.");
            }
          }, event.currentTarget));
        }
        if (needsPassword)
          linkResult.append(el("p", name + " 실습생에게 개별 링크와 임시 비밀번호 111111을 직접 전달하세요."));
        if (issued.reset)
          linkResult.append(el("p", "실습생이 새 비밀번호를 저장하면 기존 비밀번호가 교체됩니다.", "pr-muted"));
        linkResult.append(field(issued.reset ? "비밀번호 재설정 링크" : "개별 가입 링크", link),
          layout("pr-row", copy("링크 복사", link), copy("안내문 복사", instructions)), instructionsField);
      }
      accountFields.append(layout("pr-grid", field("실습생 선택", person), emailField, mobileField, field("실습지도자", reviewer)),
        layout("pr-row", submit, reset, saveReviewer, disable));
      form.append(accountFields, linkResult);
      content.append(form);
      return content;
    }

    function calendar() {
      const { days, diary_deadline: deadline } = state.board;
      const dates = el("textarea");
      dates.required = true;
      dates.placeholder = "YYYY-MM-DD";
      dates.value = state.calendarDates;
      const delay = input("number", String(deadline.delay_days));
      delay.required = true;
      delay.min = "0";
      delay.step = "1";
      const time = input("time", deadline.cutoff.slice(0, 5));
      time.required = true;

      const toDates = () => [...new Set(dates.value.trim().split(/[\s,]+/).filter(Boolean))];
      const saveDates = (cancel, control) => run(async () => {
        const listed = toDates();
        if (!listed.length || listed.length > 150 || listed.some(value => !/^\d{4}-\d{2}-\d{2}$/.test(value)))
          throw new Error("실습일을 YYYY-MM-DD 형식으로 최대 150개까지 입력해 주세요.");
        await rpc(db, "set_days", { p_cohort: cohort.id, p_dates: listed, p_time: null, p_cancel: cancel });
        state.calendarDates = "";
        await fetchBoard();
        say(cancel ? "선택한 실습일을 취소했습니다." : "실습일을 저장했습니다. 각 날짜에 이 차수의 일지 마감 기준을 적용했습니다.");
      }, control);
      const { form: dateForm, submit: dateSubmit } = formSubmit("실습일 저장", control => saveDates(false, control));

      function fillDates(firstWeekday, lastWeekday) {
        const first = new Date(cohort.start_date + "T00:00:00Z");
        const last = new Date(cohort.end_date + "T00:00:00Z");
        if (!Number.isFinite(first.valueOf()) || !Number.isFinite(last.valueOf()) || first > last) {
          say("차수의 시작일과 종료일을 확인하거나 실습일을 직접 입력해 주세요.", true);
          return;
        }
        const values = [];
        for (const day = first; day <= last && values.length <= 150; day.setUTCDate(day.getUTCDate() + 1)) {
          const weekday = day.getUTCDay();
          if (weekday >= firstWeekday && weekday <= lastWeekday) values.push(day.toISOString().slice(0, 10));
        }
        if (values.length > 150) {
          say("실습일이 150개를 넘습니다. 기간을 나눠 날짜를 입력해 주세요.", true);
          return;
        }
        dates.value = state.calendarDates = values.join("\n");
        say(values.length
          ? "실습일 " + values.length + "개를 채웠습니다. 실제 휴무일을 목록에서 조정한 뒤 저장해 주세요."
          : "차수 기간에 선택한 요일의 날짜가 없습니다.");
      }
      dates.addEventListener("input", () => { state.calendarDates = dates.value; });
      const fill = layout("pr-row", button("화~토요일 날짜 채우기", () => fillDates(2, 6)),
        button("월~금요일 날짜 채우기", () => fillDates(1, 5)));
      fill.hidden = !cohort.start_date || !cohort.end_date;
      dateForm.append(fill, field("실습 날짜 (한 줄에 하나)", dates),
        layout("pr-row", dateSubmit, button("입력한 실습일 취소", event => saveDates(true, event.currentTarget))));

      const { form: deadlineForm, submit: deadlineSubmit } = formSubmit("마감 기준 저장", control => run(async () => {
        const delayDays = delay.valueAsNumber;
        if (!Number.isInteger(delayDays) || delayDays < 0 || !time.value)
          throw new Error("마감 일수와 시각을 입력해 주세요. 당일 마감은 0일입니다.");
        await rpc(db, "set_diary_deadline", { p_cohort: cohort.id, p_delay_days: delayDays, p_cutoff: time.value });
        await fetchBoard();
        say("일지 마감 기준을 저장했습니다. 이 차수에 등록된 실습일의 마감이 갱신됐습니다.");
      }, control));
      deadlineForm.append(layout("pr-grid", field("실습일로부터 며칠 뒤", delay),
        field("일지 마감 시각 (한국시간)", time)), deadlineSubmit);

      const plan = plannedPractice(days, cohort.target_hours * 60);
      const dayNote = "저장된 실습일 " + plan.days + "일 · 적용 목표 " + formatMinutes(plan.targetMinutes)
        + " · 하루 최대 8시간 기준 필요 " + plan.requiredDays + "일";
      const capacityNote = "하루 최대 인정시간 기준 예상 상한: " + formatMinutes(plan.capacityMinutes);
      const capacityStatus = plan.missingDays || plan.missingMinutes
        ? "현재 일정으로는 적용 기준 충족이 어렵습니다. 최소 " + plan.missingDays + "일 추가 · 시간 상한 " + formatMinutes(plan.missingMinutes) + " 부족"
        : "등록된 일수의 시간 상한은 적용 기준을 충족합니다. 실제 인정시간은 별도로 확인해야 합니다.";
      const schedule = panel(el("h3", "실습일 등록"),
        el("p", "센터 운영일인 화~토요일을 기준으로 채우거나, 실제 일정을 직접 입력할 수 있습니다.", "pr-muted"),
        el("p", dayNote, "pr-note"),
        el("p", capacityNote, "pr-muted"),
        el("p", capacityStatus, plan.missingDays || plan.missingMinutes ? "pr-alert" : "pr-note"),
        el("p", "일정 상한은 이수 판정이 아닙니다. 휴게시간을 제외한 실제 실습시간과 지도자 검토를 확인해 주세요.", "pr-muted"),
        dateForm);
      const settings = panel(el("h3", "일지 마감 기준"),
        el("p", "기본은 실습일 7일 뒤 오후 6시입니다. 0일은 실습일 당일을 뜻합니다. 기준을 바꾸면 이 차수에 등록된 실습일에도 적용됩니다.", "pr-muted"),
        deadlineForm);
      const content = layout("", schedule, settings);
      if (days.length) {
        const detail = el("details", null, "pr-detail");
        detail.append(el("summary", "등록한 실습일 " + days.length + "개"),
          table(["실습일", "일지 마감", "상태"], days, day => [day.day, dateLabel(day.due_at), day.cancelled ? "취소" : "등록"]));
        content.append(panel(detail));
      }
      return content;
    }

    function reports() {
      const { roster, templates, today, assignments } = state.board;
      const person = select([["", "차수 전체"], ...roster.map(p => [p.id, p.name])]);
      const type = select(templates.map(t => [t.code, t.title]));
      const due = input("datetime-local", (cohort.end_date || today) + "T18:00");
      due.required = true;
      const instructions = el("textarea");
      instructions.maxLength = 2000;
      const { form, submit } = formSubmit("제출할 보고서 설정 저장", control => run(async () => {
        await rpc(db, "assign", {
          p_cohort: cohort.id, p_template: type.value, p_person: person.value || null,
          p_due: due.value + "+09:00", p_note: instructions.value
        });
        await fetchBoard();
        say("제출할 보고서 설정을 저장했습니다.");
      }, control));
      form.append(layout("pr-grid", field("제출 대상", person), field("보고서 양식", type), field("제출기한 (한국시간)", due)),
        field("작성 안내", instructions), submit);
      const content = panel(el("h3", "보고서 양식과 제출기한"),
        el("p", "차수 공통 또는 실습생 개인에게 배정합니다. 같은 양식과 대상을 다시 저장하면 제출기한과 작성 안내가 갱신됩니다.", "pr-muted"), form);
      if (assignments.length) content.append(table(["배정 대상", "보고서", "제출기한"], assignments, report =>
        [report.individual ? report.person_name : "차수 전체", report.title, dateLabel(report.due_at)]));
      return content;
    }

    body.append(el("p", "일지·보고서 제출 내역을 불러오고 있습니다.", "pr-muted"));
    run(async () => {
      try {
        await fetchBoard();
        if (initialTask && root.isConnected) heading.focus();
      } catch (error) {
        body.replaceChildren(button("다시 불러오기", event => run(fetchBoard, event.currentTarget)));
        throw error;
      }
    });
  }
  window.EorapPracticumReview = { mount, create };
})();
