(() => {
  "use strict";
  const ui = window.EorapPracticum;
  const attendance = window.EorapPracticumAttendance;
  const { el, layout, button, field, input, select, badge, panel, message, rpc, dateLabel, download, versionList,
    formatMinutes, diaryMinutes, practiceStandards, confirmedPractice, traineeTasks } = ui;
  const $ = id => document.getElementById(id);
  const box = $("trainee-content");
  const notice = $("trainee-notice");
  const controls = $("trainee-session");
  const main = $("trainee-main");
  const config = window.EORAPSHOW_CONFIG;
  const pages = [["today", "오늘의 실습"], ["diaries", "내 실습일지"], ["reports", "내 보고서"], ["feedback", "지도자 의견"]];
  const encouragement = {
    welcome: "진로가 아직 선명하지 않아도 괜찮아요. 이번 실습에서 내가 궁금해하는 일부터 하나씩 살펴봐요.",
    attendance: "오늘 만나는 청소년의 말이나 행동 중 마음에 남는 장면이 있다면, 잠시 기억해 두어도 좋아요.",
    diary: "오늘 유독 마음에 남은 장면은 무엇이었나요? 그 장면을 한 문장으로 적는 것부터 시작해도 좋아요.",
    report: "현장에서 ‘왜 그럴까?’ 싶었던 질문 하나면 보고서를 시작하기에 충분해요.",
    feedback: "지금 이해한 부분부터 한 가지씩 다듬어도 괜찮아요. 막히는 곳은 지도자와 함께 이야기해 봐요.",
    time: "청소년을 만나면서 나에 대해 새롭게 알게 된 것이 있나요? 실습이 끝난 뒤에도 더 알아보고 싶은 일 하나를 떠올려 보세요."
  };
  const encouragementNote = key => el("p", encouragement[key], "pr-encouragement");
  const state = { db: null, memberships: [], person: null, progress: null, page: "today", editor: null, openRequest: null, previewBox: null };
  const show = (...children) => {
    const target = state.previewBox || box;
    target.replaceChildren(...children);
    target.removeAttribute("aria-busy");
  };
  function errorText(error) {
    if (error?.status === 400 || error?.status === 422) return "이메일, 비밀번호 또는 초대 링크의 유효기간을 확인해 주세요.";
    return error?.message && /^[가-힣]/.test(error.message) ? error.message : "서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";
  }
  async function run(fn, node) {
    if (node) node.disabled = true;
    message(notice, "");
    try { return await fn(); }
    catch (error) { message(notice, errorText(error), true); }
    finally { if (node) node.disabled = false; }
  }
  function login() {
    controls.hidden = true;
    // Store only a warning flag, never diary text, credentials or identifiers.
    try {
      if (sessionStorage.getItem("bridge-trainee-unsaved-warning") === "1") {
        sessionStorage.removeItem("bridge-trainee-unsaved-warning");
        message(notice, "인증이 종료되었습니다. 저장되지 않은 내용이 있을 수 있습니다. 다시 로그인하여 마지막 서버 저장 내용을 확인해 주세요.", true);
      }
    } catch { /* storage may be unavailable */ }
    const loginId = input("text");
    loginId.autocomplete = "username";
    loginId.autocapitalize = "none";
    loginId.spellcheck = false;
    loginId.required = true;
    loginId.maxLength = 254;
    const password = input("password");
    password.autocomplete = "current-password";
    password.required = true;
    const signIn = el("button", "로그인", "pr-btn pr-primary");
    signIn.type = "submit";
    const form = el("form");
    form.append(field("이메일 또는 휴대전화 번호", loginId), field("비밀번호", password), signIn);
    form.addEventListener("submit", event => {
      event.preventDefault();
      run(async () => {
        const identifier = loginId.value.trim();
        const suppliedPassword = password.value;
        password.value = "";
        if (identifier.includes("@")) {
          const result = await state.db.auth.signInWithPassword({ email: identifier, password: suppliedPassword });
          if (result.error) throw new Error(result.error.status === 429
            ? "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요."
            : "로그인 정보를 확인해 주세요. 비밀번호 재설정 링크는 기관 실습담당자에게 요청할 수 있습니다.");
        } else {
          const {data, error} = await state.db.functions.invoke("practicum-phone-login", {
            body: { phone: identifier, password: suppliedPassword }
          });
          if (error?.context?.status === 429)
            throw new Error("로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
          if (error?.context?.status >= 500)
            throw new Error("로그인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
          if (error || !data?.access_token || !data?.refresh_token)
            throw new Error("휴대전화 번호 또는 비밀번호를 확인해 주세요.");
          const session = await state.db.auth.setSession({
            access_token: data.access_token, refresh_token: data.refresh_token
          });
          if (session.error) throw new Error("로그인하지 못했습니다. 다시 시도해 주세요.");
        }
        await connected();
      }, signIn);
    });
    const card = panel(el("h1", "실습생 로그인"),
      el("p", "처음에는 기관 담당자가 전달한 개별 가입 링크에서 비밀번호를 설정하세요. 가입 후에는 등록한 이메일이나 휴대전화 번호로 로그인할 수 있습니다.", "pr-muted"), form);
    const observerLogin = el("a", "운영 점검 로그인", "pr-btn");
    observerLogin.href = "./trainee.html?mode=observer";
    card.append(layout("pr-row", observerLogin), encouragementNote("welcome"));
    card.classList.add("pr-start");
    show(card);
  }

  function setPassword(fromInvite, setup = null) {
    const recovery = setup?.type === "recovery";
    if (setup) controls.hidden = true;
    const password = input("password");
    const confirm = input("password");
    [password, confirm].forEach(control => {
      control.autocomplete = "new-password";
      control.required = true;
      control.minLength = 10;
    });
    const save = el("button", "비밀번호 저장", "pr-btn pr-primary");
    save.type = "submit";
    const actions = layout("pr-row", save);
    if (!fromInvite) actions.append(button("돌아가기", () => render()));
    const form = el("form");
    form.append(field("새 비밀번호 (10자 이상)", password), field("비밀번호 확인", confirm), actions);
    form.addEventListener("submit", event => {
      event.preventDefault();
      run(async () => {
        // Keep a single transient value for the request; clear shared-PC inputs before any network call.
        const proposedPassword = password.value;
        const confirmedPassword = confirm.value;
        password.value = "";
        confirm.value = "";
        if (proposedPassword !== confirmedPassword) throw new Error("입력한 비밀번호가 서로 다릅니다.");
        if (setup) {
          const { data, error } = await state.db.functions.invoke("practicum-invite", {
            body: { action: "activate", tokenHash: setup.token, type: setup.type,
              password: proposedPassword }
          });
          if (error || !data?.access_token || !data?.refresh_token) {
            const detail = await error?.context?.json?.().catch(() => null);
            throw new Error(detail?.error || (recovery
              ? "비밀번호를 재설정하지 못했습니다. 재설정 링크를 확인해 주세요."
              : "실습생 가입을 완료하지 못했습니다. 가입 링크를 확인해 주세요."));
          }
          const result = await state.db.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
          if (result.error) throw new Error("설정한 새 비밀번호로 로그인해 주세요.");
        } else {
          const result = await state.db.auth.updateUser({ password: proposedPassword });
          if (result.error) throw new Error("비밀번호를 저장하지 못했습니다. 10자 이상으로 확인해 주세요.");
        }
        await connected();
        if (state.memberships.length) message(notice, "비밀번호를 저장했습니다.");
      }, save);
    });
    const title = recovery ? "실습생 비밀번호 재설정" : setup ? "실습생 회원 등록" :
      fromInvite ? "실습생 비밀번호 설정" : "비밀번호 변경";
    const card = panel(el("h1", title),
      ...(setup ? [el("p", "개별 가입·재설정 링크로 인증합니다. 새 비밀번호를 입력하세요. 공통 초기 비밀번호는 필요하지 않습니다.", "pr-muted")] : []),
      form);
    if (fromInvite && !recovery) card.append(encouragementNote("welcome"));
    card.classList.add("pr-start");
    show(card);
  }

  async function connected() {
    state.memberships = await rpc(state.db, "home");
    if (!state.memberships.length) {
      await state.db.auth.signOut({ scope: "local" });
      state.person = null;
      login();
      message(notice, "이 계정에 연결된 실습 차수가 없습니다. 기관 실습담당자에게 확인해 주세요.", true);
      return;
    }
    controls.hidden = false;
    if (!state.memberships.some(member => member.id === state.person?.id)) {
      state.person = await attendance?.findMembership(state.db, state.memberships) ?? state.memberships[0];
    }
    await refresh();
  }

  async function refresh() {
    state.progress = await rpc(state.db, "student", { p_person: state.person.id });
    render();
  }

  function dueLabel(item, prefix) {
    const valid = typeof item.due_at === "string" && Number.isFinite(Date.parse(item.due_at));
    const time = el("time", valid ? dateLabel(item.due_at) : "확인 필요");
    if (valid) time.dateTime = item.due_at;
    if (item.day) time.dataset.diaryDay = item.day;
    const label = el("span", null, "pr-muted");
    label.append(prefix, time);
    if (item.late) label.append(" · 제출 당시 기한 후");
    return label;
  }

  let checkingDeadlines = false;
  async function syncDiaryDeadlines() {
    if (state.previewBox) return;
    const person = state.person;
    const labels = box.querySelectorAll("time[data-diary-day]");
    if (document.hidden || !person || (!labels.length && !box.querySelector("#trainee-today")) || checkingDeadlines) return;
    checkingDeadlines = true;
    try {
      const current = await rpc(state.db, "student", { p_person: person.id });
      if (state.person !== person) return;
      const today = box.querySelector("#trainee-today");
      if (today) {
        const changed = JSON.stringify(state.progress) !== JSON.stringify(current);
        state.progress = current;
        if (changed) today.replaceChildren(...showToday(current.items));
        return;
      }
      const dates = new Map(current.items.filter(item => item.day).map(item => [item.day, item.due_at]));
      // Update the visible dates in place so the student's editor keeps its current input.
      box.querySelectorAll("time[data-diary-day]").forEach(time => {
        const due = dates.get(time.dataset.diaryDay);
        if (!due || time.dateTime === due) return;
        time.dateTime = due;
        time.textContent = dateLabel(due);
      });
      state.progress = current;
    } catch {
      // Retry the background refresh when the page is focused or the next interval runs.
    } finally {
      checkingDeadlines = false;
    }
  }

  function workCard(item, title) {
    const label = item.day || item.title + (item.individual ? " · 개별 배정" : "");
    const card = el("article", null, "pr-card pr-row pr-between");
    const detail = layout("", el("p", title || label, "pr-card-title"),
      dueLabel(item, item.status === "changes" ? "기존 제출기한 " : "기한 "));
    const actions = layout("pr-row", badge(item.day && item.day > state.progress.today && !item.work_id ? "scheduled" : item.status));
    const writable = state.progress.can_write && (!item.day || item.day <= state.progress.today);
    if (item.work_id || writable) {
      const label = item.status === "changes" && writable ? "고쳐 쓰기" :
        item.status === "draft" && writable ? "이어서 작성" : item.work_id ? "보기" : "작성";
      actions.append(button(label, event => run(() => open(item), event.currentTarget), !item.work_id));
    }
    card.append(detail, actions);
    if (item.day) card.dataset.diaryDay = item.day;
    return card;
  }

  const koreaDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  });

  function showToday(items) {
    const { today, can_write: canWrite, target_minutes: target } = state.progress;
    const eligible = items.filter(item => !item.day || item.day <= today);
    const current = eligible.find(item => item.day === today);
    const tasks = traineeTasks(eligible, today, canWrite);
    const groupLabels = [
      ["overdue", "제출기한 경과"], ["corrections", "보완 요청"],
      ["today", "오늘 작성·제출"], ["soon", "2일 이내 마감"], ["unknown", "제출기한 확인 필요"]
    ];
    const actions = [];
    const counts = groupLabels.map(([key, label]) => [label, tasks[key].length]);
    const taskGroups = [];
    for (const [key, label] of groupLabels) {
      if (!tasks[key].length) continue;
      const cards = tasks[key].map(({item}) => workCard(item, item === current ? "오늘 실습일지" : undefined));
      actions.push(...cards);
      taskGroups.push(el("h3", label + " (" + cards.length + "건)"), ...cards);
    }
    const later = tasks.later.map(({item}) => workCard(item));
    if (later.length) {
      const more = el("details", null, "pr-detail");
      more.append(el("summary", "이후 작성·제출 " + later.length + "건"), ...later);
      taskGroups.push(more);
      actions.push(...later);
    }
    const taskSummary = counts.filter(([,count]) => count > 0).map(([label,count]) => label + " " + count + "건");
    if (later.length) taskSummary.push("이후 " + later.length + "건");
    const { days, minutes: confirmed, shortfall, checkDays, targetMinutes } = confirmedPractice(eligible, today, target);
    const awaiting = eligible.filter(item => item.day && item.status === "submitted")
      .reduce((total, item) => total + (item.minutes ?? 0), 0);
    const time = panel(el("h2", "내 실습시간"), el("p", "확인 " + formatMinutes(confirmed) +
      " / 적용 목표 " + formatMinutes(targetMinutes), "pr-time-total"));
    const meter = el("progress", null, "pr-time-meter");
    meter.max = targetMinutes;
    meter.value = Math.min(confirmed, targetMinutes);
    meter.setAttribute("aria-label", "목표 대비 확인된 실습시간");
    time.append(meter,
      el("p", "지도자 확인 " + days + "일 · 공식 최소 기준 " + practiceStandards.days + "일과 "
        + formatMinutes(practiceStandards.minutes), "pr-muted"),
      el("p", shortfall ? "적용 기준 점검: " + shortfall : "최소 일수·적용 목표시간에 도달했습니다. 이수 여부는 실습기관에서 확인합니다.", "pr-note"));
    if (checkDays) time.append(el("p", "일별 시간 또는 중복 기록 확인 필요: " + checkDays + "일. 실습지도자와 확인해 주세요.", "pr-alert"));
    if (awaiting) time.append(el("p", "검토 대기 " + formatMinutes(awaiting), "pr-muted"));
    const timeNote = confirmed > 0 ? encouragementNote("time") : null;
    if (timeNote) time.append(timeNote);
    const stats = [
      ["일지 제출", eligible.filter(i => i.day && i.version > 0).length + " / " + eligible.filter(i => i.day).length + "일"],
      ["보고서 제출", eligible.filter(i => !i.day && i.version > 0).length + " / " + eligible.filter(i => !i.day).length + "건"],
      ["보완 요청", eligible.filter(i => i.status === "changes").length + "건"]
    ];
    return [
      ...(attendance ? [attendance.studentPanel({
        db: state.db, person: state.person.id, day: today, todayView: true,
        openDiary: current ? (event, times) => run(() => open(current, times), event.currentTarget) : null,
        refreshPage: () => run(refresh),
        renderFooter(status) {
          const inProgress = Boolean(status.configured && status.available && status.entry?.start_time && !status.entry.end_time);
          if (timeNote) timeNote.hidden = inProgress;
          return inProgress ? encouragementNote("attendance") : null;
        }
      })] : []),
      panel(el("h2", "지금 할 일"),
        el("p", !canWrite ? "현재 조회만 가능합니다. 작성 가능 여부는 기관 담당자에게 확인해 주세요." :
          taskSummary.length ? taskSummary.join(" · ") : "지금 처리할 제출·보완 항목이 없습니다.", "pr-note"),
        ...taskGroups),
      ...(current && !actions.some(card => card.dataset.diaryDay === today)
        ? [panel(el("h2", "오늘의 실습일지"), workCard(current))] : []),
      time,
      panel(el("h2", "내 제출 현황"), layout("pr-grid", ...stats.map(([title, value]) =>
        layout("pr-stat", el("span", title), el("strong", value)))))
    ];
  }

  function showWorkList(items, kind, empty, encourageChanges = false) {
    const list = items.filter(kind);
    if (!list.length) return panel(el("p", empty, "pr-muted"));
    const cards = list.map(item => workCard(item));
    if (encourageChanges) {
      const firstChange = list.findIndex(item => item.status === "changes");
      if (firstChange !== -1) cards.splice(firstChange + 1, 0, encouragementNote("feedback"));
    }
    return panel(...cards);
  }

  function render() {
    state.openRequest = null;
    const { person, page, progress } = state;
    if (!person || !progress) return;
    const nav = el("nav", null, "pr-row pr-nav");
    nav.setAttribute("aria-label", "실습생 메뉴");
    pages.forEach(([key, title]) => {
      const tab = button(title, () => {
        state.page = key;
        message(notice, "");
        render();
        main.focus();
        syncDiaryDeadlines();
      }, page === key);
      if (page === key) tab.setAttribute("aria-current", "page");
      nav.append(tab);
    });
    const title = layout("", el("h1", pages.find(([key]) => key === page)[1]),
      el("p", [person.name, person.institution, person.cohort].join(" · "), "pr-muted"));
    if (state.memberships.length > 1) {
      const group = select(state.memberships.map(m => [m.id, m.institution + " · " + m.cohort]), person.id);
      group.addEventListener("change", () => run(async () => {
        const next = state.memberships.find(m => m.id === group.value);
        const nextProgress = await rpc(state.db, "student", { p_person: next.id });
        state.person = next;
        state.progress = nextProgress;
        render();
      }, group));
      title.append(field("실습 차수", group));
    }
    const views = {
      today: () => {
        const today = layout("", ...showToday(progress.items));
        today.id = "trainee-today";
        return [today];
      },
      diaries: () => [showWorkList(progress.items, i => i.day, "등록된 실습일이 없습니다.")],
      reports: () => [showWorkList(progress.items, i => !i.day, "배정된 보고서가 없습니다.")],
      feedback: () => [showWorkList(progress.items, i => i.status === "changes" || i.status === "reviewed" ||
        (i.status === "submitted" && i.version > 1), "받은 검토 의견이 없습니다.", true)]
    };
    show(title, nav, ...views[page]());
  }

  async function open(row, attendanceTimes) {
    const person = state.person;
    const request = {};
    state.openRequest = request;
    const work = row.work_id ? await rpc(state.db, "item", { p_work: row.work_id }) : await rpc(state.db, "open", {
      p_person: person.id, p_day: row.day, p_assignment: row.assignment_id
    });
    if (state.openRequest !== request || state.person !== person) return;
    drawWork(work, attendanceTimes);
    main.focus();
  }

  function drawWork(work, attendanceTimes) {
    const back = button("목록으로", event => run(async () => {
      if (state.editor) await state.editor.flush();
      await refresh();
      state.editor = null;
      main.focus();
    }, event.currentTarget));
    const head = layout("pr-row pr-between", el("h1", work.title + (work.day ? " · " + work.day : "")), back);
    const context = layout("pr-row", badge(work.status), dueLabel(work, "제출기한 "));
    const header = panel(head, context);
    if (work.instructions) header.append(el("p", work.instructions, "pr-note pr-safe-text"));
    const versions = versionList(state.db, work, notice, state.person);
    if (!work.can_write) {
      state.editor = null;
      const record = work.day && attendance?.studentPanel({ db: state.db, person: state.person.id, day: work.day });
      show(header, ...(record ? [record] : []), panel(versions));
      return;
    }
    const editable = editor(work, attendanceTimes);
    show(header, editable, ...(work.versions.length ? [panel(versions)] : []));
  }

  function editor(work, attendanceTimes) {
    const db = state.db;
    let revision = work.revision;
    let attachment = work.attachment_key ? { key: work.attachment_key, name: work.attachment_name } : null;
    let changed = 0;
    let saved = 0;
    let uploading = false;
    let submitting = false;
    let timer;
    let stopped = false;
    let queue = Promise.resolve();
    const status = el("p", state.previewBox ? "입력하면 이 연습 화면에 자동 저장됩니다." : "입력하면 서버에 자동 저장됩니다.", "pr-muted");
    status.setAttribute("role", "status");
    const form = el("form");
    const inputs = el("fieldset");
    inputs.style.cssText = "border:0;padding:0;margin:0;min-width:0";
    const controls = new Map();
    const attachmentBox = layout("pr-row");
    let attendanceRecord;
    const hint = el("p", "이용자와 청소년의 이름·연락처 등 개인을 식별할 수 있는 정보는 입력하지 마세요.", "pr-note");
    function save(isSubmit = false) {
      clearTimeout(timer);
      const operation = queue.then(async () => {
        if (stopped) throw new Error("인증이 종료되었습니다. 다시 로그인해 주세요.");
        if (!isSubmit && changed === saved) return;
        const version = changed;
        status.textContent = isSubmit ? "제출 중…" : "자동 저장 중…";
        const result = await rpc(db, "save", {
          p_work: work.id, p_revision: revision,
          p_body: Object.fromEntries([...controls].map(([key, control]) => [key, control.value])),
          p_file_key: attachment?.key || null, p_file_name: attachment?.name || null, p_submit: isSubmit
        });
        revision = result.revision;
        saved = version;
        status.textContent = isSubmit ? "제출 완료" : "저장됨 · " + dateLabel(result.saved_at);
        return result;
      });
      queue = operation.catch(error => {
        status.textContent = errorText(error) + " · 입력 내용이 화면에 남아 있습니다.";
      });
      return operation;
    }
    function markChanged() {
      if (stopped) return;
      changed += 1;
      status.textContent = "저장 대기 중…";
      clearTimeout(timer);
      timer = setTimeout(() => save().catch(() => {}), 900);
    }
    function timeValues() {
      return ["start_time", "end_time", "break_minutes"].map(key => controls.get(key)?.value || "");
    }
    if (work.day) {
      const timeInputs = [
        ["start_time", "시작 시각", input("time", work.draft.start_time || "")],
        ["end_time", "종료 시각", input("time", work.draft.end_time || "")],
        ["break_minutes", "휴게시간 (분)", input("number", work.draft.break_minutes ?? "0")]
      ];
      const rest = timeInputs[2][2];
      rest.min = "0";
      rest.step = "1";
      let restEdited = work.draft.break_minutes != null;
      rest.addEventListener("input", () => { restEdited = true; });
      const total = el("p", null, "pr-note");
      total.setAttribute("role", "status");
      const showDuration = () => {
        const minutes = diaryMinutes(...timeValues());
        total.textContent = minutes == null
          ? "시작·종료 시각을 입력하면 휴게시간을 빼고 계산합니다."
          : "당일 실습시간 " + formatMinutes(minutes);
      };
      const fields = timeInputs.map(([key, label, control]) => {
        controls.set(key, control);
        control.addEventListener("input", () => {
          showDuration();
          markChanged();
        });
        return field(label, control);
      });
      let filledFromAttendance = false;
      if (attendanceTimes?.day === work.day && diaryMinutes(attendanceTimes.start, attendanceTimes.end, "0") != null) {
        for (const [key, time] of [["start_time", attendanceTimes.start], ["end_time", attendanceTimes.end]]) {
          const control = controls.get(key);
          if (work.draft[key] || control.value) continue;
          control.value = time;
          filledFromAttendance = true;
        }
      }
      showDuration();
      inputs.append(el("h3", "실습시간"), layout("pr-grid", ...fields), total);
      if (filledFromAttendance) {
        inputs.append(el("p", "출석 기록으로 빈 시각을 채웠습니다. 실제 휴게시간을 확인해 주세요.", "pr-muted"));
        markChanged();
      }
      if (attendance) attendanceRecord = attendance.studentPanel({
        db, person: state.person.id, day: work.day,
        importTimes(start, end, defaultRest) {
          controls.get("start_time").value = start;
          controls.get("end_time").value = end;
          if (!restEdited) {
            const minutes = diaryMinutes(start, end, "0");
            if (minutes != null && defaultRest <= minutes) rest.value = String(defaultRest);
          }
          showDuration();
          markChanged();
        }
      });
    }
    const writingNote = work.day ? "diary" : "report";
    inputs.append(encouragementNote(work.status === "changes" ? "feedback" : writingNote));
    const diaryLabels = {
      goal: "오늘의 목표",
      activities: "오늘 한 일과 맡은 역할",
      learning: "배운 점과 느낀 점"
    };
    const fieldLabel = def => (work.day && diaryLabels[def.key]) || def.label;
    const additional = work.day && work.fields.some(def => !def.required) ? el("details", null, "pr-detail") : null;
    if (additional) additional.append(el("summary", "추가 기록(선택)"));
    work.fields.forEach(def => {
      const area = el("textarea");
      area.value = work.draft[def.key] || "";
      area.maxLength = 24000;
      area.addEventListener("input", markChanged);
      controls.set(def.key, area);
      const entry = field(fieldLabel(def) + (def.required ? " *" : ""), area);
      if (additional && !def.required) {
        additional.append(entry);
        if (area.value.trim()) additional.open = true;
      } else {
        inputs.append(entry);
      }
    });
    if (additional) inputs.append(additional);
    if (!work.day && !state.previewBox) {
      const upload = input("file");
      upload.accept = ".pdf,application/pdf";
      function renderAttachment() {
        const current = attachment;
        attachmentBox.replaceChildren();
        if (!current) return;
        attachmentBox.append(el("span", current.name, "pr-muted"),
          button("내려받기", event => run(() => download(db, current.key, current.name), event.currentTarget)),
          button("첨부 제거", () => {
            attachment = null;
            renderAttachment();
            markChanged();
          }));
      }
      upload.addEventListener("change", () => {
        const file = upload.files[0];
        if (!file) return;
        run(async () => {
          uploading = true;
          inputs.disabled = true;
          try {
            if (file.size > 10485760 || new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()) !== "%PDF-")
              throw new Error("10MB 이하 PDF 파일을 선택해 주세요.");
            await save();
            status.textContent = "PDF를 올리고 있습니다…";
            const path = work.person_id + "/" + work.id + "/" + crypto.randomUUID() + ".pdf";
            const { error } = await db.storage.from("practicum-submissions").upload(path, file, {
              contentType: "application/pdf", upsert: false
            });
            if (error) throw new Error("PDF를 올리지 못했습니다. 다시 시도해 주세요.");
            attachment = { key: path, name: file.name.slice(0, 180) };
            renderAttachment();
            changed += 1;
          } finally {
            uploading = false;
            inputs.disabled = false;
            upload.value = "";
          }
          await save();
        }, upload);
      });
      inputs.append(el("p", "웹에서 본문을 작성하거나 보고서 PDF를 첨부해 제출할 수 있습니다. PDF는 최대 10MB입니다.", "pr-muted"),
        field("보고서 PDF 첨부", upload), attachmentBox);
      renderAttachment();
    }
    const manualSave = button("임시저장", event => run(() => save(), event.currentTarget));
    const submit = el("button", work.status === "changes" ? "다시 제출" : "제출하기", "pr-btn pr-primary");
    submit.type = "submit";
    inputs.append(layout("pr-row", manualSave, submit));
    form.append(inputs, status);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (submitting || uploading) return;
      if (!attachment) {
        const empty = work.fields.find(def => def.required && !controls.get(def.key).value.trim());
        if (empty) {
          message(notice, fieldLabel(empty) + " 항목을 작성해 주세요.", true);
          controls.get(empty.key).focus();
          return;
        }
      }
      if (work.day) {
        const [start, end, rest] = timeValues();
        if ((start || end || (rest && rest !== "0")) && diaryMinutes(start, end, rest) == null) {
          message(notice, "시작·종료 시각과 휴게시간을 확인해 주세요.", true);
          controls.get("start_time").focus();
          return;
        }
      }
      if (!window.confirm("현재 내용을 제출하시겠습니까? 지도자가 이 제출본을 확인할 수 있습니다.")) return;
      run(async () => {
        submitting = true;
        inputs.disabled = true;
        try {
          await save(true);
          const result = await rpc(db, "item", { p_work: work.id });
          drawWork(result);
          main.focus();
          message(notice, "제출했습니다. 검토 결과는 ‘지도자 의견’에서 확인할 수 있습니다.");
        } finally {
          submitting = false;
          inputs.disabled = false;
        }
      });
    });
    state.editor = {
      flush: () => uploading || submitting ? Promise.reject(new Error("첨부 또는 제출 처리 중입니다.")) : save(),
      dirty: () => uploading || submitting || changed !== saved,
      stop: () => { stopped = true; clearTimeout(timer); }
    };
    return panel(el("h2", work.status === "changes" ? "내용 고쳐 쓰기" : "본문 작성"), hint,
      ...(attendanceRecord ? [attendanceRecord] : []), form);
  }

  $("trainee-logout").addEventListener("click", event => run(async () => {
    if (state.editor) await state.editor.flush();
    const result = await state.db.auth.signOut({ scope: "local" });
    if (result.error) throw result.error;
    window.EorapAttendanceReader?.clear(state.person?.id);
    Object.assign(state, { editor: null, person: null, progress: null, memberships: [], page: "today" });
    login();
  }, event.currentTarget));
  $("trainee-password").addEventListener("click", event => run(async () => {
    if (state.editor) await state.editor.flush();
    state.editor = null;
    setPassword(false);
  }, event.currentTarget));
  window.addEventListener("beforeunload", event => {
    if (!state.editor?.dirty()) return;
    event.preventDefault();
    event.returnValue = "";
  });

  document.addEventListener("visibilitychange", syncDiaryDeadlines);
  window.addEventListener("focus", syncDiaryDeadlines);
  window.setInterval(syncDiaryDeadlines, 60000);

  async function showObserverPreview(target) {
    let mountDemo;
    try {
      ({ mountDemo } = await import("./practicum-demo.js?v=1"));
    } catch {
      target.replaceChildren(panel(el("p", "연습 화면을 불러오지 못했습니다. 새로고침 후 다시 열어 주세요.", "pr-note")));
      return;
    }
    if (!target.isConnected) return;
    mountDemo(target, {
      today: koreaDate.format(new Date()),
      async leaveStudent() {
        if (state.editor) await state.editor.flush();
        state.openRequest = null;
        state.editor = null;
        message(notice, "");
      },
      showStudent(container, demo) {
        Object.assign(state, {
          db: demo.db, person: demo.person, memberships: [demo.person], progress: demo.progress(),
          previewBox: container, page: "today"
        });
        render();
      }
    });
  }

  async function start() {
    if (!config?.url || !config?.publishableKey || !window.supabase) {
      show(panel(el("h1", "실습 서버 연결 확인"), el("p", "실습생 공간을 불러오지 못했습니다. 새로고침해 주세요.")));
      return;
    }
    const observer = window.EorapPracticumObserver;
    if (observer?.enabled()) {
      await observer.start(box, config, "trainee", showObserverPreview);
      return;
    }
    state.db = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { storageKey: "eorapshow-trainee-session", detectSessionInUrl: false }
    });
    state.db.auth.onAuthStateChange(event => {
      if (event !== "SIGNED_OUT") return;
      const unsaved = state.editor?.dirty();
      state.editor?.stop();
      window.EorapAttendanceReader?.clear(state.person?.id);
      Object.assign(state, { editor: null, person: null, progress: null, memberships: [], page: "today", openRequest: null });
      controls.hidden = true;
      box.replaceChildren();
      document.querySelectorAll(".pr-print-only").forEach(node => node.remove());
      if (unsaved) {
        try { sessionStorage.setItem("bridge-trainee-unsaved-warning", "1"); } catch {}
      }
      // Discard in-flight UI state; do not call Auth APIs from this callback.
      location.reload();
    });
    const hash = new URLSearchParams(location.hash.slice(1));
    const resetToken = hash.get("reset_token");
    const setupToken = hash.get("setup_token");
    const token = hash.get("token_hash");
    const type = hash.get("type");
    if (resetToken || setupToken) {
      history.replaceState(null, "", location.pathname + location.search);
      const validType = resetToken ? type === "recovery" && !setupToken : ["invite", "magiclink"].includes(type);
      if (!validType) {
        login();
        message(notice, "담당자가 전달한 계정 링크를 확인해 주세요.", true);
        return;
      }
      setPassword(true, { token: resetToken || setupToken, type });
      return;
    }
    if (token) {
      history.replaceState(null, "", location.pathname + location.search);
      const result = ["invite", "magiclink"].includes(type)
        ? await state.db.auth.verifyOtp({ token_hash: token, type }) : { error: true };
      if (result.error || !result.data?.session) {
        login();
        message(notice, "초대 링크를 확인할 수 없습니다. 다시 발급받거나 이미 등록한 비밀번호로 로그인해 주세요.", true);
        return;
      }
      state.memberships = await rpc(state.db, "home");
      if (!state.memberships.length) {
        await connected();
        return;
      }
      setPassword(true);
      return;
    }
    const { data } = await state.db.auth.getUser();
    if (data.user) await connected();
    else login();
  }
  start().catch(error => {
    login();
    message(notice, errorText(error), true);
  });
})();
