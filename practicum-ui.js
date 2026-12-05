(() => {
  "use strict";
  const labels = {
    missing: "미작성", draft: "임시저장", submitted: "검토 대기",
    changes: "보완 요청", reviewed: "검토 완료", unlinked: "미연결",
    registered: "초대 대기", invited: "초대 발급", scheduled: "예정", active: "연결 완료", revoked: "접근 중지"
  };
  const clock = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const dateLabel = value => value ? clock.format(new Date(value)) : "—";
  const el = (tag, label, cls) => {
    const node = document.createElement(tag);
    if (label !== undefined && label !== null) node.textContent = label;
    if (cls) node.className = cls;
    return node;
  };
  function layout(cls, ...children) {
    const node = el("div", null, cls);
    node.append(...children);
    return node;
  }
  function button(label, onClick, primary = false) {
    const node = el("button", label, "pr-btn" + (primary ? " pr-primary" : ""));
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  function field(label, control) {
    const node = el("label", null, "pr-field");
    node.append(el("span", label), control);
    return node;
  }
  function input(type, value = "") {
    const node = el("input");
    node.type = type;
    node.value = value;
    return node;
  }
  function select(options, value) {
    const node = el("select");
    options.forEach(([id, label]) => {
      const option = el("option", label);
      option.value = id;
      node.append(option);
    });
    if (value != null && options.some(([id]) => id === value)) node.value = value;
    return node;
  }
  function badge(status) {
    const node = el("span", labels[status] || status, "pr-badge");
    node.dataset.state = status;
    return node;
  }
  function panel(...children) {
    const node = el("section", null, "pr-panel");
    node.append(...children);
    return node;
  }
  function message(target, value, error = false) {
    target.textContent = value;
    target.hidden = !value;
    target.className = error ? "pr-alert" : "pr-note";
    target.setAttribute("role", error ? "alert" : "status");
  }
  async function rpc(db, name, args) {
    const { data, error } = await db.rpc("practicum_" + name, args);
    if (error) {
      const publicError = error.message && /^[가-힣]/.test(error.message) ? error.message :
        "서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";
      throw new Error(publicError, { cause: error });
    }
    return data;
  }
  async function readAttachment(db, key) {
    const { data, error } = await db.storage.from("practicum-submissions").download(key);
    if (error) throw new Error("첨부파일을 열지 못했습니다.");
    return data;
  }

  async function download(db, key, name) {
    const data = await readAttachment(db, key);
    const url = URL.createObjectURL(data);
    const link = el("a");
    link.href = url;
    link.download = name || "실습보고서.pdf";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function formatMinutes(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (rest === 0) return hours + "시간";
    return (hours ? hours + "시간 " : "") + rest + "분";
  }

  const practiceStandards = Object.freeze({ days: 15, minutes: 130 * 60, minDayMinutes: 4 * 60, maxDayMinutes: 8 * 60 });

  function effectiveTargetMinutes(targetMinutes) {
    return Number.isSafeInteger(targetMinutes) && targetMinutes > 0
      ? Math.max(practiceStandards.minutes, targetMinutes) : practiceStandards.minutes;
  }
  function plannedPractice(days, targetMinutes) {
    const goalMinutes = effectiveTargetMinutes(targetMinutes);
    const unique = new Set((Array.isArray(days) ? days : []).filter(day => day && !day.cancelled && typeof day.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day.day)).map(day => day.day));
    const count = unique.size;
    const capacityMinutes = count * practiceStandards.maxDayMinutes;
    const requiredDays = Math.max(practiceStandards.days, Math.ceil(goalMinutes / practiceStandards.maxDayMinutes));
    return { days: count, targetMinutes: goalMinutes, capacityMinutes, requiredDays,
      missingDays: Math.max(0, requiredDays - count), missingMinutes: Math.max(0, goalMinutes - capacityMinutes) };
  }
  const taskCalendar = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  });
  function traineeTasks(items, today, canWrite, now = Date.now()) {
    const groups = { overdue: [], corrections: [], today: [], soon: [], later: [], unknown: [] };
    if (!canWrite) return groups;
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || (item.day && item.day > today) ||
          !["missing", "draft", "changes"].includes(item.status)) continue;
      const due = typeof item.due_at === "string" ? Date.parse(item.due_at) : NaN;
      const days = Number.isFinite(due) ? Math.round((Date.parse(taskCalendar.format(new Date(due))) - Date.parse(today)) / 86400000) : NaN;
      const group = item.status === "changes" ? "corrections"
        : !Number.isFinite(days) ? "unknown"
        : due <= now || days < 0 ? "overdue"
        : item.day === today || days === 0 ? "today"
        : days <= 2 ? "soon" : "later";
      groups[group].push({item, due, days});
    }
    for (const entries of Object.values(groups)) entries.sort((a,b) =>
      (Number.isFinite(a.due) ? a.due : Infinity) - (Number.isFinite(b.due) ? b.due : Infinity) ||
      String(a.item.day || a.item.title || "").localeCompare(String(b.item.day || b.item.title || ""), "ko"));
    return groups;
  }

  function reviewQueue(items, now = Date.now()) {
    const pending = (Array.isArray(items) ? items : []).filter(item =>
      item && item.status === "submitted" && item.can_review === true && item.work_id);
    const entries = pending.map(item => {
      const submitted = typeof item.submitted_at === "string" ? Date.parse(item.submitted_at) : NaN;
      const valid = Number.isFinite(submitted) && Number.isFinite(now) && submitted <= now;
      const waitHours = valid ? Math.floor((now - submitted) / 3600000) : null;
      return { item, submitted: valid ? submitted : null, waitHours,
        longWait: waitHours !== null && waitHours >= 72, resubmitted: Number.isInteger(item.version) && item.version > 1 };
    });
    entries.sort((a,b) => (a.submitted ?? Infinity) - (b.submitted ?? Infinity) ||
      String(a.item.work_id).localeCompare(String(b.item.work_id)));
    return { entries, total: entries.length, longWait: entries.filter(e => e.longWait).length,
      resubmitted: entries.filter(e => e.resubmitted).length,
      unknown: entries.filter(e => e.waitHours === null).length,
      learners: new Set(entries.map(e => e.item.person_id).filter(Boolean)).size };
  }

  function confirmedPractice(items, today, targetMinutes = practiceStandards.minutes) {
    const goalMinutes = effectiveTargetMinutes(targetMinutes);
    const dates = new Map();
    for (const item of items) {
      if (item.status !== "reviewed" || !item.day || item.day > today) continue;
      const prior = dates.get(item.day);
      if (prior) prior.count += 1;
      else dates.set(item.day, { count: 1, minutes: Number.isInteger(item.minutes) ? item.minutes : 0 });
    }
    let days = 0;
    let minutes = 0;
    let checkDays = 0;
    let duplicateDays = 0;
    for (const record of dates.values()) {
      // Never count the arbitrary first copy when two reviewed diaries share one practice day.
      if (record.count > 1) {
        duplicateDays += 1;
        checkDays += 1;
        continue;
      }
      const value = record.minutes;
      if (value > 0) {
        days += 1;
        minutes += value;
      }
      if (value < practiceStandards.minDayMinutes || value > practiceStandards.maxDayMinutes) checkDays += 1;
    }
    const missingDays = Math.max(0, practiceStandards.days - days);
    const missingMinutes = Math.max(0, goalMinutes - minutes);
    const missing = [
      ...(missingDays ? [missingDays + "일"] : []),
      ...(missingMinutes ? [formatMinutes(missingMinutes)] : [])
    ];
    const shortfall = [
      ...(missing.length ? [missing.join(" · ") + " 부족"] : []),
      ...(duplicateDays ? ["중복 검토 완료 실습일 " + duplicateDays + "일 확인"] : [])
    ].join(" · ");
    return { days, minutes, checkDays, duplicateDays, shortfall, targetMinutes: goalMinutes };
  }

  // Read-only summary of the cohort board, not a certification or a cross-institution query.
  function cohortOverview(board, targetMinutes, now = Date.now()) {
    if (board?.can_manage !== true) return null;
    const today = board.today;
    const roster = Array.isArray(board.roster) ? board.roster.filter(person => person?.id) : [];
    const people = new Map(roster.map(person => [person.id, { person, items: [] }]));
    const goal = effectiveTargetMinutes(targetMinutes);
    for (const item of Array.isArray(board.items) ? board.items : []) {
      if (item && (!item.day || item.day <= today)) people.get(item.person_id)?.items.push(item);
    }
    const summary = { learners: people.size, connected: 0, reviewerMissing: 0,
      confirmedMinutes: 0, cappedMinutes: 0, targetMinutes: goal * people.size,
      shortfallMinutes: 0, numericReached: 0, needsReview: 0, overdue: 0,
      submitted: 0, expected: 0, reviewed: 0, pending: 0, changes: 0, longWait: 0, rows: [], reviewers: [] };
    const reviewers = new Map();
    for (const {person, items} of people.values()) {
      const totals = confirmedPractice(items, today, goal);
      const submitted = items.filter(item => item.version > 0).length;
      const reviewed = items.filter(item => item.status === "reviewed").length;
      const pendingItems = items.filter(item => item.status === "submitted");
      const changes = items.filter(item => item.status === "changes").length;
      const overdue = items.filter(item => ["missing","draft"].includes(item.status) &&
        typeof item.due_at === "string" && Number.isFinite(Date.parse(item.due_at)) && Date.parse(item.due_at) <= now).length;
      const longWait = pendingItems.filter(item => typeof item.submitted_at === "string" &&
        Number.isFinite(Date.parse(item.submitted_at)) && now - Date.parse(item.submitted_at) >= 72 * 3600000).length;
      const unknownWait = pendingItems.filter(item => typeof item.submitted_at !== "string" ||
        !Number.isFinite(Date.parse(item.submitted_at)) || Date.parse(item.submitted_at) > now).length;
      const remaining = Math.max(0, goal - totals.minutes);
      const reached = !totals.shortfall && totals.checkDays === 0;
      const flags = [
        ...(person.account !== "active" ? ["계정 연결 확인"] : []),
        ...(!person.reviewer_id ? ["지도자 미지정"] : []),
        ...(overdue ? ["기한 경과 " + overdue + "건"] : []),
        ...(changes ? ["보완 요청 " + changes + "건"] : []),
        ...(longWait ? ["장기 검토대기 " + longWait + "건"] : []),
        ...(unknownWait ? ["제출시각 확인 " + unknownWait + "건"] : []),
        ...(totals.checkDays ? ["일별 기록 확인 " + totals.checkDays + "일"] : []),
        ...(!items.length ? ["실습자료 배정 확인"] : []),
        ...(board.today >= board.end_date && !reached ? ["종료일 기준 실습시간 확인"] : [])
      ];
      const row = {person, totals, submitted, reviewed, pending:pendingItems.length, changes, overdue, longWait, unknownWait,
        expected:items.length, remaining, reached, flags};
      summary.rows.push(row);
      summary.connected += person.account === "active" ? 1 : 0;
      summary.reviewerMissing += person.reviewer_id ? 0 : 1;
      summary.confirmedMinutes += totals.minutes;
      summary.cappedMinutes += Math.min(goal,totals.minutes);
      summary.shortfallMinutes += remaining;
      summary.numericReached += reached ? 1 : 0;
      summary.needsReview += flags.length ? 1 : 0;
      summary.expected += items.length;
      summary.submitted += submitted;
      summary.reviewed += reviewed;
      summary.pending += pendingItems.length;
      summary.changes += changes;
      summary.overdue += overdue;
      summary.longWait += longWait;
      const key = person.reviewer_id || "";
      if (!reviewers.has(key)) reviewers.set(key,{id:key, name:person.reviewer_name ||
        (Array.isArray(board.reviewers) ? board.reviewers.find(r=>r.id===key)?.label : null) ||
        (key ? "지정된 지도자" : "미지정"), learners:0, pending:0, longWait:0, unknownWait:0});
      const reviewer = reviewers.get(key);
      reviewer.learners += 1;
      reviewer.pending += pendingItems.length;
      reviewer.longWait += longWait;
      reviewer.unknownWait += unknownWait;
    }
    summary.rows.sort((a,b) => b.flags.length-a.flags.length || b.overdue-a.overdue ||
      b.longWait-a.longWait || String(a.person.name).localeCompare(String(b.person.name),"ko"));
    summary.reviewers = [...reviewers.values()].sort((a,b)=>b.pending-a.pending || b.longWait-a.longWait ||
      String(a.name).localeCompare(String(b.name),"ko"));
    return summary;
  }

  function diaryMinutes(start, end, rest) {
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    const pause = rest || "0";
    if (!clock.test(start) || !clock.test(end) || !/^\d{1,4}$/.test(pause)) return null;
    const toMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const duration = toMinutes(end) - toMinutes(start);
    return duration > 0 && Number(pause) <= duration ? duration - Number(pause) : null;
  }

  function textFields(fields, body) {
    return fields.map(def => {
      const section = el("section", null, "pr-body-field");
      section.append(el("h3", def.label), el("p", body[def.key] || "—", "pr-safe-text"));
      return section;
    });
  }
  const paperDate = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric"
  });
  const formatPaperDate = value => value ? paperDate.format(new Date(value)) : "—";

  function approvalTable() {
    const table = el("table", null, "pr-approval");
    table.setAttribute("aria-label", "결재란");
    const header = el("tr");
    const caption = el("th", "결재");
    caption.rowSpan = 2;
    caption.scope = "rowgroup";
    header.append(caption);
    ["담당", "부장", "센터장"].forEach(title => {
      const cell = el("th", title);
      cell.scope = "col";
      header.append(cell);
    });
    const signatures = el("tr", null, "pr-approval-signatures");
    for (let column = 0; column < 3; column += 1) signatures.append(el("td"));
    const body = el("tbody");
    body.append(header, signatures);
    table.append(body);
    return table;
  }

  function printRow(fields) {
    const row = el("tr");
    fields.forEach(([label, ...values]) => {
      const title = el("th", label);
      title.scope = "row";
      const content = el("td");
      content.append(...values);
      row.append(title, content);
    });
    return row;
  }

  function printTable(rows, className = "") {
    const table = el("table", null, "pr-print-table " + className);
    const body = el("tbody");
    rows.forEach(entry => body.append(printRow([entry])));
    table.append(body);
    return table;
  }

  function printDiary(item, version, cohort) {
    const { start_date: start, end_date: end } = cohort || {};
    const period = start && end ? formatPaperDate(start) + " ~ " + formatPaperDate(end) : "____________________";
    const offset = start ? Date.parse(item.day) - Date.parse(start) : -1;
    const week = offset >= 0 ? " (" + (Math.floor(offset / 604800000) + 1) + "주차)" : "";
    const institution = [item.institution || cohort?.institution, item.cohort || cohort?.cohort]
      .filter(Boolean).join(" / ") || "—";
    const duration = version.outcome === "reviewed" && version.minutes != null
      ? formatMinutes(version.minutes) : "________ 시간";
    const submitted = formatPaperDate(version.submitted_at) + " · " + version.number + "차 제출";

    const metadata = el("table", null, "pr-print-table pr-print-meta pr-print-diary-meta");
    metadata.setAttribute("aria-label", "실습일지 기본정보");
    const columns = el("colgroup");
    columns.append(el("col"), el("col"), el("col"), el("col"));
    const body = el("tbody");
    body.append(
      printRow([["기관·차수", institution], ["실습생", item.person_name]]),
      printRow([["실습기간", period + week], ["실습일", formatPaperDate(item.day)]]),
      printRow([["제출일", submitted], ["실습시간", duration]])
    );
    metadata.append(columns, body);
    const activityKeys = new Set(["goal", "activities", "observation"]);
    const activity = item.fields.filter(def => activityKeys.has(def.key));
    const reflection = item.fields.filter(def => !activityKeys.has(def.key));
    const rows = [
      ["실습내용", ...textFields(activity, version.body)],
      ["소감 및 자기평가", ...textFields(reflection, version.body)]
    ];
    if (version.feedback) rows.push(["지도자 피드백", el("p", version.feedback, "pr-safe-text")]);
    rows.push(["확인", layout("pr-print-signatures",
      el("span", "실습생 " + item.person_name + " __________ (서명)"),
      el("span", "실습지도자 __________ (서명)"))]);
    return [metadata, printTable(rows, "pr-print-diary")];
  }

  function printReport(item, version) {
    const metadata = printTable([
      ["실습기관 / 차수", [item.institution, item.cohort].filter(Boolean).join(" / ")],
      ["작성자", item.person_name],
      ["제출일", formatPaperDate(version.submitted_at) + " · " + version.number + "차 제출"]
    ], "pr-print-meta");
    const rows = item.fields
      .filter(def => !version.attachment_key || version.body[def.key]?.trim())
      .map(def => [def.label, el("p", version.body[def.key] || "—", "pr-safe-text")]);
    if (version.attachment_name) rows.push(["첨부 파일", el("p", version.attachment_name, "pr-safe-text")]);
    if (version.feedback) rows.push(["지도자 피드백", el("p", version.feedback, "pr-safe-text")]);
    return [metadata, printTable(rows, "pr-print-report")];
  }

  function printDocument(item, version, cohort) {
    const block = el("article", null, "pr-print-document");
    const formNumber = item.title.match(/\[서식 \d+\]$/)?.[0];
    const headline = formNumber ? item.title.slice(0, -formNumber.length).trim() : item.title;
    const header = el("header", null, "pr-print-header");
    const top = layout("pr-print-top");
    if (formNumber) top.append(el("span", formNumber, "pr-form-number"));
    top.append(approvalTable());
    header.append(top, el("h1", headline));
    block.append(header, ...(item.day ? printDiary(item, version, cohort) : printReport(item, version)));
    return block;
  }

  let clearPrint;
  function showPrint(block, release = () => {}) {
    clearPrint?.();
    document.body.append(block);
    document.body.classList.add("pr-printing");
    clearPrint = () => {
      window.removeEventListener("afterprint", clearPrint);
      block.remove();
      release();
      document.body.classList.remove("pr-printing");
      clearPrint = undefined;
    };
    window.addEventListener("afterprint", clearPrint, { once: true });
    try { window.print(); }
    catch (error) {
      clearPrint?.();
      throw error;
    }
  }
  function printVersion(item, version, cohort) {
    showPrint(layout("pr-print-only", printDocument(item, version, cohort)));
  }

  const pdfDist = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/";
  async function printAttachment(blob, objectUrls) {
    const pdf = await import(pdfDist + "legacy/build/pdf.min.mjs");
    pdf.GlobalWorkerOptions.workerSrc = pdfDist + "legacy/build/pdf.worker.min.mjs";
    const loading = pdf.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      cMapUrl: pdfDist + "cmaps/", cMapPacked: true,
      standardFontDataUrl: pdfDist + "standard_fonts/", wasmUrl: pdfDist + "wasm/",
      isEvalSupported: false
    });
    try {
      const documentPdf = await loading.promise;
      const sheets = [];
      for (let n = 1; n <= documentPdf.numPages; n += 1) {
        const page = await documentPdf.getPage(n);
        const pageSize = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 1400 / pageSize.width, 2000 / pageSize.height);
        const viewport = page.getViewport({ scale });
        const canvas = el("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport, intent: "print" }).promise;
        const imageBlob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.93));
        canvas.width = canvas.height = 0;
        page.cleanup();
        if (!imageBlob) throw new Error("PDF 페이지를 인쇄용으로 만들지 못했습니다.");
        const image = el("img");
        const url = URL.createObjectURL(imageBlob);
        objectUrls.push(url);
        image.alt = "첨부 PDF " + n + "쪽";
        image.src = url;
        await image.decode();
        sheets.push(layout("pr-print-attachment", image));
      }
      return sheets;
    } finally {
      await loading.destroy();
    }
  }

  async function printBundle(db, entries, cohort) {
    if (!entries.length) throw new Error("모아 인쇄할 제출본이 없습니다.");
    const output = layout("pr-print-only");
    const objectUrls = [];
    const omitted = [];
    const release = () => objectUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
    try {
      for (const { item, version } of entries) {
        const paper = printDocument(item, version, cohort);
        output.append(paper);
        if (!version.attachment_key) continue;
        try {
          const file = await readAttachment(db, version.attachment_key);
          const pages = await printAttachment(file, objectUrls);
          output.append(...pages);
        } catch {
          const name = version.attachment_name || item.title;
          omitted.push(name);
          paper.append(el("p", "첨부 원본을 이 출력에 불러오지 못했습니다. 제출 이력에서 PDF 원본을 내려받아 출력해 주세요."));
        }
      }
      showPrint(output, release);
      return omitted;
    } catch (error) {
      release();
      throw error;
    }
  }

  function versionList(db, item, notice, cohort) {
    const section = el("section");
    if (item.versions.length === 0) return section;
    section.append(el("h3", "제출 및 검토 이력"));
    item.versions.forEach((version, index) => {
      const detail = el("details", null, "pr-detail pr-card");
      detail.open = index === 0;
      const state = version.outcome ? " · " + labels[version.outcome] : "";
      detail.append(el("summary", "제출 " + version.number + "차 · " + dateLabel(version.submitted_at) + state +
        (version.late ? " · 제출 당시 기한 후" : "")));
      if (version.feedback) {
        detail.append(el("p", labels[version.outcome] + " · " + dateLabel(version.reviewed_at), "pr-muted"),
          el("p", version.feedback, "pr-safe-text pr-note"));
      }
      if (item.day && version.minutes != null) detail.append(el("p",
        (version.outcome === "reviewed" ? "확인 실습시간 " : "입력 실습시간 ") + formatMinutes(version.minutes), "pr-note"));
      detail.append(...textFields(item.fields, version.body));
      if (version.attachment_key) detail.append(button("PDF 내려받기 · " + version.attachment_name, async event => {
        event.currentTarget.disabled = true;
        try { await download(db, version.attachment_key, version.attachment_name); }
        catch (error) { message(notice, error.message, true); }
        finally { detail.querySelector("button").disabled = false; }
      }));
      detail.append(button("인쇄 / PDF 저장", () => printVersion(item, version, cohort)));
      section.append(detail);
    });
    return section;
  }
  window.EorapPracticum = { labels, el, layout, button, field, input, select, badge, panel, message, rpc, dateLabel, download, versionList, formatMinutes, diaryMinutes, printBundle, showPrint, practiceStandards, confirmedPractice, plannedPractice, traineeTasks, reviewQueue, cohortOverview };
})();
