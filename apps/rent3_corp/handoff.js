// 법인 화면의 수납·지출 저장 → 임대인 화면의 입력 창으로 넘기고, 그 창을 닫으면 되돌아온다.
(function () {
  const TASK = "r3_corp_task", SCREEN = "r3_corp_screen", LINK = "r3_corp_link";
  const LABEL = { NONE: "결재 필요", DRAFT: "작성 중", REQUESTED: "결재 대기", APPROVED: "결재 완료", SELF: "대표 직접 지출", CONFIRMED: "결재 완료", REJECTED: "반려", CANCELLED: "취소", AMOUNT_CHANGED: "금액 변경(다시 결재)" };
  const OPEN = ["NONE", "REJECTED", "CANCELLED", "AMOUNT_CHANGED"];
  const save = window.send, open = window.show;
  window.send = async function (path, body) {
    const isExpense = path === "/api/expenses";
    if (!isExpense && path !== "/api/payments") return save(path, body);
    let link, task;
    try {
      link = await api("/api/rent3");
      if (!link.enabled || !link.branch) return save(path, body);
      if (isExpense) task = Object.assign({ type: "expense" }, body);
      else {
        const c = (await api("/api/contracts")).find((x) => x.id === body.contract_id);
        task = { type: "payment", room: c ? c.unit_no : "" };
      }
    } catch (e) { return save(path, body); }
    sessionStorage.setItem(TASK, JSON.stringify(task));
    sessionStorage.setItem(SCREEN, "입력");
    location.href = "/rent3_lessor/?branch=" + encodeURIComponent(link.branch);
  };
  // 결재 올리기: 지출 한 건의 내용을 보여 주고 결재를 요청하거나, 미리 받은 결재 건을 연결한다
  async function approvalForm(link) {
    const main = document.getElementById("main");
    let item;
    try { item = (await api("/api/expense-approvals")).items.find((i) => i.expense_id === link.expense_id); }
    catch (e) { main.innerHTML = "<p class=bad>" + esc(e) + "</p>"; return; }
    if (!item || !OPEN.includes(item.status)) { sessionStorage.removeItem(LINK); return open("지출"); }
    main.innerHTML = "<h4>지출 결재 올리기</h4><p class=ok>지출은 이미 저장됐습니다.</p>"
      + "<div class=card>" + esc(item.expense_date) + "<br><b>" + esc(item.title) + "</b><br>" + won(item.amount) + " · " + item.steps + "단계 결재</div>"
      + "<p><button class=act id=apSend>결재 요청</button> <button class=act id=apLater>나중에</button></p>"
      + "<p class=note>미리 받은 결재가 있으면 번호를 넣고 연결하세요. <input id=apNo type=number placeholder=\"결재 번호\"><button class=act id=apLink>연결</button></p>"
      + "<p class=note>본인이 올린 결재는 본인이 승인할 수 없습니다.</p><div id=msg></div>";
    const post = async (approvalId) => {
      try {
        await api("/api/expense-approvals", { method: "POST", body: JSON.stringify({ expense_id: item.expense_id, approval_id: approvalId }) });
        sessionStorage.removeItem(LINK);
        open("지출");
      } catch (e) { document.getElementById("msg").innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
    };
    document.getElementById("apSend").onclick = () => post(null);
    document.getElementById("apLink").onclick = () => { const n = Number(document.getElementById("apNo").value); if (n) post(n); };
    document.getElementById("apLater").onclick = () => { sessionStorage.removeItem(LINK); open("지출"); };
  }
  window.r3Approve = (expenseId) => approvalForm({ expense_id: expenseId });
  const expenseList = SCREENS["지출"];
  SCREENS["지출"] = async () => {
    const d = await api("/api/expense-approvals");
    const rows = d.items.map((i) => "<tr><td>" + esc(i.expense_date) + "</td><td>" + esc(i.title) + "</td><td class=n>" + won(i.amount) + "</td><td>"
      + esc(LABEL[i.status] || i.status) + (i.approval_id ? " <button class=act onclick=\"r3Review(" + i.approval_id + ")\">#" + i.approval_id + " 보기</button>" : "") + "</td><td>"
      + (OPEN.includes(i.status) ? "<button class=act data-eid=\"" + esc(i.expense_id) + "\" onclick=\"r3Approve(this.dataset.eid)\">결재 올리기</button>" : "") + "</td></tr>").join("");
    const head = rows ? "<h4>결재 대상 지출</h4><table><tr><th>일자</th><th>내용</th><th>금액</th><th>결재</th><th></th></tr>" + rows + "</table><h4>전체 지출</h4>" : "";
    return head + await expenseList();
  };
  // 결재 확인: 내용과 증빙을 보고 비밀번호를 다시 넣어 승인하거나 반려한다
  async function reviewScreen(id) {
    const main = document.getElementById("main");
    let r;
    try { r = await api("/api/expense-approvals/review/" + id); }
    catch (e) { main.innerHTML = "<p class=bad>" + esc(e) + "</p>"; return; }
    const x = r.expense;
    main.innerHTML = "<h4>결재 확인 #" + r.id + "</h4>"
      + "<div class=card><b>" + esc(r.title) + "</b><br>" + won(r.amount) + (x ? "<br>지출일 " + esc(x.expense_date) + (x.vendor ? " · " + esc(x.vendor) : "") + (x.paid ? " · 이미 지출됨" : " (지급 예정) · 지급 전") : "")
      + "<br>요청 " + esc(r.requester) + " · " + esc(LABEL[r.status] || r.status) + (r.status === "REQUESTED" ? " (" + r.step + "/" + r.steps + "단계)" : "")
      + (r.reject_reason ? "<br>반려 사유: " + esc(r.reject_reason) : "") + "</div>"
      + (x && x.amount !== r.amount ? "<p class=bad>지출 금액(" + won(x.amount) + ")이 결재 금액과 다릅니다.</p>" : "")
      + "<p>" + (r.files.length ? r.files.map((f) => "<button class=act data-f=" + f.id + ">📎 " + esc(f.filename) + "</button>").join("") : "<span class=warn>첨부된 증빙이 없습니다.</span>") + "</p>"
      + (r.can_decide ? "<p><input id=apPw type=password placeholder=\"비밀번호 다시 입력\" autocomplete=current-password> <input id=apWhy placeholder=\"반려 사유(반려할 때 필수)\"></p><p><button class=act id=apYes>승인</button> <button class=act id=apNope>반려</button></p>"
        : "<p class=note>" + (r.status === "REQUESTED" ? "승인할 사람: " + esc(r.approvers.join(", ") || "없음 — 요청자가 아닌 승인 권한자 계정이 필요합니다") : "처리할 내용이 없습니다.") + "</p>")
      + "<div id=msg></div>";
    main.querySelectorAll("[data-f]").forEach((b) => b.onclick = async () => {
      const res = await fetch(U("/api/expense-approvals/file/" + b.dataset.f), { headers: { Authorization: "Bearer " + T } });
      if (!res.ok) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = b.textContent.replace("📎 ", "");
      a.click();
    });
    const decide = async (approve) => {
      try {
        await api("/api/expense-approvals/review/" + id, { method: "POST", body: JSON.stringify({ password: document.getElementById("apPw").value, approve, reason: document.getElementById("apWhy").value }) });
        history.replaceState({}, "", location.pathname);
        reviewScreen(id);
      } catch (e) { document.getElementById("msg").innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
    };
    if (r.can_decide) {
      document.getElementById("apYes").onclick = () => decide(true);
      document.getElementById("apNope").onclick = () => decide(false);
    }
  }
  window.r3Review = reviewScreen;
  const KIND_KO = {
    EXPENSE: "일반 지출 (경비)",
    DEPOSIT_REFUND: "보증금 반환",
    CONTRACT_SIGN: "계약 체결",
    CONTRACT_TERMINATE: "계약 해지",
    CHARGE_CANCEL: "청구 취소",
    CHARGE_CORRECT: "청구 금액 정정",
  };
  const KIND_NOTE = {
    EXPENSE: "💡 100만 원 미만은 결재 불필요 · 100만~1,000만 미만 1단계 · 1,000만 원 이상 2단계 결재 (지출은 임대인 화면 '지출경비' 입력 권장)",
    DEPOSIT_REFUND: "⚠️ 보증금 반환은 항상 1단계 결재 필요 · 결의 기준액 이상 시 지배구조 탭의 주주총회 결의서(증빙 포함) 필수",
    CONTRACT_SIGN: "💡 임대차 계약 체결은 금액과 무관하게 임원 또는 대표의 1단계 승인이 필요합니다.",
    CONTRACT_TERMINATE: "💡 임대차 계약 해지는 금액과 무관하게 임원 또는 대표의 1단계 승인이 필요합니다.",
    CHARGE_CANCEL: "💡 발행된 월세·관리비 청구를 취소할 때 사용하며, 임원 또는 대표의 1단계 승인이 필요합니다.",
    CHARGE_CORRECT: "💡 청구 금액을 정정(변경)할 때 사용하며, 임원 또는 대표의 1단계 승인이 필요합니다.",
  };
  window.r3ApKindNote = () => {
    const sel = document.getElementById("ak");
    const box = document.getElementById("akNote");
    if (sel && box) box.textContent = KIND_NOTE[sel.value] || "";
  };
  SCREENS["결재"] = async () => {
    const rows = await api("/api/approvals");
    const kindOpts = Object.entries(KIND_KO).map(([k, v]) => "<option value='" + k + "'>" + esc(v) + "</option>").join("");
    const stText = (r) => {
      const base = LABEL[r.status] || r.status;
      return r.status === "REQUESTED" ? base + " (" + r.current_step + "/" + r.steps + "단계)" : base;
    };
    const btns = (r) => {
      const out = [];
      if (r.status === "DRAFT") out.push("<button class=act onclick=\"apAct(" + r.id + ",'request')\">요청</button>");
      if (r.status === "REQUESTED") {
        out.push("<button class=act onclick=\"apAct(" + r.id + ",'approve')\">승인</button>");
        out.push("<button class=act onclick=\"apAct(" + r.id + ",'reject')\">반려</button>");
      } else {
        out.push("<button class=act onclick=\"r3Review(" + r.id + ")\">보기</button>");
      }
      if (r.status === "APPROVED") out.push("<button class=act onclick=\"apAct(" + r.id + ",'confirm')\">확정</button>");
      return out.join(" ");
    };
    const table = rows.length
      ? "<table><tr><th>번호</th><th>종류</th><th>제목</th><th>금액</th><th>상태</th><th>요청자</th><th>처리</th></tr>"
        + rows.map((r) => "<tr><td>#" + r.id + "</td><td>" + esc(KIND_KO[r.kind] || r.kind) + "</td><td>" + esc(r.title) + "</td><td class=n>"
          + won(r.amount) + "</td><td>" + esc(stText(r)) + "</td><td>" + esc(r.requester) + "</td><td>" + btns(r) + "</td></tr>").join("") + "</table>"
      : "<p class=note>결재 내역이 없습니다.</p>";
    return "<div style='margin-bottom:4px;display:flex;flex-wrap:wrap;gap:4px;align-items:center'>"
      + "<select id=ak onchange='r3ApKindNote()'>" + kindOpts + "</select> "
      + "<input id=at placeholder='제목' style='width:200px'> "
      + "<input id=aa type=number placeholder='금액(원)' style='width:130px'> "
      + "<button class=act onclick='newAp()'>작성</button></div>"
      + "<div id=akNote class=note style='margin:0 0 10px'>" + esc(KIND_NOTE.EXPENSE) + "</div>"
      + table;
  };

  // 지배구조: 주주 · 임원(임기) · 이사회/주주총회 결의서 조회 + 대표 전용 등록·삭제
  const DIR_ROLE = { REP: "대표이사", DIRECTOR: "이사", AUDITOR: "감사" };
  const RES_KIND = {
    REP_DIRECTOR: "대표이사 선임·해임",
    SHARE_TRANSFER: "주식 양도 승인",
    NEW_SHARES: "신주 발행",
    BONDS: "사채 발행",
    DIRECTOR_TRANSACTION: "이사 거래·경업 승인",
    PROPERTY_DEAL: "부동산 취득·처분·담보 제공",
    BORROWING: "차입·보증",
    DEPOSIT_BULK_REFUND: "임대보증금 일괄 반환",
    OTHER: "기타 결의",
  };
  async function govCall(path, method, body) {
    const box = document.getElementById("govMsg");
    try {
      await api("/api/governance" + path, { method, body: body ? JSON.stringify(body) : undefined });
      await open("지배구조");
      const m = document.getElementById("govMsg");
      if (m) m.innerHTML = "<p class=ok>반영되었습니다.</p>";
    } catch (e) {
      if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>";
      else alert(e);
    }
  }
  window.r3GovSaveEnt = () => govCall("/entity", "POST", {
    capital: Number(document.getElementById("gvCap").value || 0),
    shareholder_approval_threshold: Number(document.getElementById("gvThr").value || 0),
  });
  window.r3GovAddSh = () => govCall("/shareholders", "POST", {
    name: document.getElementById("gvShName").value,
    shares: Number(document.getElementById("gvShCnt").value || 0),
  });
  window.r3GovDelSh = (id) => { if (confirm("이 주주 정보를 삭제할까요?")) govCall("/shareholders/" + id, "DELETE"); };
  window.r3GovAddDir = () => govCall("/directors", "POST", {
    name: document.getElementById("gvDirName").value,
    role: document.getElementById("gvDirRole").value,
    term_start: document.getElementById("gvDirStart").value,
    term_end: document.getElementById("gvDirEnd").value,
  });
  window.r3GovDelDir = (id) => { if (confirm("이 임원 정보를 삭제할까요?")) govCall("/directors/" + id, "DELETE"); };
  const readFileB64 = (f) => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] || "");
    r.onerror = no;
    r.readAsDataURL(f);
  });
  window.r3GovAddRes = async () => {
    const box = document.getElementById("govMsg");
    try {
      const created = await api("/api/governance/resolutions", {
        method: "POST",
        body: JSON.stringify({
          kind: document.getElementById("gvResKind").value,
          resolved_on: document.getElementById("gvResDate").value,
          title: document.getElementById("gvResTitle").value,
          amount: Number(document.getElementById("gvResAmt").value || 0),
          evidence_ref: document.getElementById("gvResRef").value,
        }),
      });
      const fInput = document.getElementById("gvResFile");
      const file = fInput && fInput.files && fInput.files[0];
      if (file && created && created.id) {
        await api("/api/governance/resolutions/" + created.id + "/file", {
          method: "POST",
          body: JSON.stringify({ filename: file.name, content_b64: await readFileB64(file) }),
        });
      }
      await open("지배구조");
      const m = document.getElementById("govMsg");
      if (m) m.innerHTML = "<p class=ok>결의서를 등록했습니다.</p>";
    } catch (e) {
      if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>";
      else alert(e);
    }
  };
  window.r3GovUploadResFile = (resId) => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".pdf,.jpg,.jpeg,.png";
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const box = document.getElementById("govMsg");
      try {
        await api("/api/governance/resolutions/" + resId + "/file", {
          method: "POST",
          body: JSON.stringify({ filename: f.name, content_b64: await readFileB64(f) }),
        });
        await open("지배구조");
        const m = document.getElementById("govMsg");
        if (m) m.innerHTML = "<p class=ok>의사록 파일을 첨부했습니다.</p>";
      } catch (e) {
        if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>";
        else alert(e);
      }
    };
    inp.click();
  };
  window.r3GovOpenResFile = async (fileId, filename) => {
    const res = await fetch(U("/api/governance/resolutions/file/" + fileId), { headers: { Authorization: "Bearer " + T } });
    if (!res.ok) { alert("파일을 열 수 없습니다."); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const w = window.open(url, "_blank", "noopener");
    if (!w) {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || "minutes";
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  window.r3GovDelResFile = (fileId) => { if (confirm("이 첨부 파일을 삭제할까요?")) govCall("/resolutions/file/" + fileId, "DELETE"); };
  window.r3GovDelRes = (id) => { if (confirm("이 결의서를 삭제할까요?")) govCall("/resolutions/" + id, "DELETE"); };

  SCREENS["지배구조"] = async () => {
    const [g, rf] = await Promise.all([api("/api/governance"), api("/api/governance/resolutions/files")]);
    const fileMap = (rf && rf.files) || {};
    const isRep = Boolean(ME && ME.can && ME.can.manage_users);
    const today = new Date().toISOString().slice(0, 10);
    const totalShares = g.shareholders.reduce((s, r) => s + Number(r.shares || 0), 0);
    const termBadge = (end) => {
      if (!end) return "";
      const diff = Math.ceil((new Date(end + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
      if (diff < 0) return " <span class=bad>(임기 만료)</span>";
      if (diff <= 90) return " <span class=warn>(D-" + diff + ")</span>";
      return "";
    };
    const delBtn = (fn, id) => "<button class=act onclick=\"" + fn + "(" + id + ")\">삭제</button>";

    const entHtml = "<div class=card><b>" + esc(g.entity.name) + "</b> · 자본금 <b>" + won(g.entity.capital) + "</b> · 결의서 요구 기준 <b>" + won(g.entity.shareholder_approval_threshold) + "</b>"
      + (isRep
        ? "<div style='margin-top:8px'>자본금 <input id=gvCap type=number value=" + Number(g.entity.capital || 0) + " style='width:130px'> 결의 기준 <input id=gvThr type=number value=" + Number(g.entity.shareholder_approval_threshold || 0) + " style='width:140px'> <button class=act onclick='r3GovSaveEnt()'>기준 저장</button></div>"
        : "<div class=note style='margin-top:4px'>주주·임원·결의서 등록 및 삭제는 대표 계정에서만 할 수 있습니다.</div>")
      + "</div><div id=govMsg></div>";

    const shForm = isRep
      ? "<div style='margin:6px 0'><input id=gvShName placeholder='주주 이름' style='width:130px'> <input id=gvShCnt type=number min=1 placeholder='주식수' style='width:110px'> <button class=act onclick='r3GovAddSh()'>주주 추가</button></div>"
      : "";
    const shRows = g.shareholders.length
      ? "<table><tr><th>이름</th><th>주식수</th><th>지분율</th>" + (isRep ? "<th></th>" : "") + "</tr>"
        + g.shareholders.map((r) => "<tr><td>" + esc(r.name) + "</td><td class=n>" + Number(r.shares).toLocaleString() + "주</td><td class=n>"
          + (totalShares ? (Number(r.shares) * 100 / totalShares).toFixed(1) + "%" : "-") + "</td>"
          + (isRep ? "<td>" + delBtn("r3GovDelSh", r.id) + "</td>" : "") + "</tr>").join("") + "</table>"
      : "<p class=note>등록된 주주가 없습니다.</p>";

    const dirForm = isRep
      ? "<div style='margin:6px 0'><input id=gvDirName placeholder='임원 이름' style='width:110px'> "
        + "<select id=gvDirRole><option value=REP>대표이사</option><option value=DIRECTOR>이사</option><option value=AUDITOR>감사</option></select> "
        + "임기 <input id=gvDirStart type=date title='임기 시작일'> ~ <input id=gvDirEnd type=date title='임기 종료일'> "
        + "<button class=act onclick='r3GovAddDir()'>임원 추가</button></div>"
      : "";
    const dirRows = g.directors.length
      ? "<table><tr><th>이름</th><th>직책</th><th>임기</th>" + (isRep ? "<th></th>" : "") + "</tr>"
        + g.directors.map((r) => "<tr><td>" + esc(r.name) + "</td><td>" + esc(DIR_ROLE[r.role] || r.role) + "</td><td>"
          + esc(r.term_start || "-") + " ~ " + esc(r.term_end || "-") + termBadge(r.term_end) + "</td>"
          + (isRep ? "<td>" + delBtn("r3GovDelDir", r.id) + "</td>" : "") + "</tr>").join("") + "</table>"
      : "<p class=note>등록된 임원이 없습니다.</p>";

    const resOpts = Object.entries(RES_KIND).map(([k, v]) => "<option value='" + k + "'>" + esc(v) + "</option>").join("");
    const resForm = isRep
      ? "<div style='margin:6px 0;display:flex;flex-wrap:wrap;gap:4px;align-items:center'><select id=gvResKind>" + resOpts + "</select> "
        + "<input id=gvResDate type=date value='" + today + "'> "
        + "<input id=gvResTitle placeholder='결의 제목 (예: 임원 보수 한도 승인)' style='width:200px'> "
        + "<input id=gvResAmt type=number min=0 placeholder='금액(선택)' style='width:110px'> "
        + "<input id=gvResRef placeholder='증빙 참조 (예: 의사록 2026-01호)' style='width:170px'> "
        + "<input id=gvResFile type=file accept='.pdf,.jpg,.jpeg,.png' title='의사록 PDF·사진 첨부(선택)'> "
        + "<button class=act onclick='r3GovAddRes()'>결의서 추가</button></div>"
      : "";
    const renderResEvidence = (r) => {
      const files = fileMap[String(r.id)] || [];
      const refHtml = r.evidence_ref ? "<div>" + esc(r.evidence_ref) + "</div>" : "";
      const fHtml = files.map((f) => "<div style='margin-top:3px'><button class=act onclick=\"r3GovOpenResFile(" + f.id + ",'" + esc(f.filename).replace(/'/g, "") + "')\">📎 " + esc(f.filename) + "</button>"
        + (isRep ? " <button class=act onclick='r3GovDelResFile(" + f.id + ")' title='첨부 삭제'>×</button>" : "") + "</div>").join("");
      const upHtml = isRep ? "<div style='margin-top:3px'><button class=act onclick='r3GovUploadResFile(" + r.id + ")'>📤 파일 첨부</button></div>" : "";
      return (refHtml || fHtml || upHtml) ? (refHtml + fHtml + upHtml) : "-";
    };
    const resRows = g.resolutions.length
      ? "<table><tr><th>번호</th><th>종류</th><th>결의일</th><th>제목</th><th>금액</th><th>증빙 · 의사록 파일</th>" + (isRep ? "<th></th>" : "") + "</tr>"
        + g.resolutions.map((r) => "<tr><td>#" + r.id + "</td><td>" + esc(RES_KIND[r.kind] || r.kind) + "</td><td>" + esc(r.resolved_on) + "</td><td>"
          + esc(r.title) + "</td><td class=n>" + (Number(r.amount) ? won(r.amount) : "-") + "</td><td>" + renderResEvidence(r) + "</td>"
          + (isRep ? "<td>" + delBtn("r3GovDelRes", r.id) + "</td>" : "") + "</tr>").join("") + "</table>"
      : "<p class=note>등록된 이사회·주주총회 결의서가 없습니다.</p>";

    return entHtml + "<h4>주주 명부</h4>" + shForm + shRows
      + "<h4>임원 · 임기</h4>" + dirForm + dirRows
      + "<h4>이사회 · 주주총회 결의서</h4>" + resForm + resRows;
  };

  // 사용자 관리: 건물 설정에서 체크한 역할만 고를 수 있고, 아직 계정이 없는 역할을 알려 준다
  const userScreen = SCREENS["사용자 관리"];
  SCREENS["사용자 관리"] = async () => {
    const [html, m] = await Promise.all([userScreen(), api("/api/member-roles")]);
    if (!m.checked.length) return "<p class=note>건물 정보 ▸ 법인 구성원을 체크하면 필요한 역할만 만들 수 있습니다.</p>" + html;
    const box = document.createElement("div");
    box.innerHTML = html;
    box.querySelectorAll("select[id=nr] option, select[id^=r_] option").forEach((o) => { if (!m.checked.includes(o.textContent) && !o.selected) o.remove(); });
    box.querySelectorAll("#nr option").forEach((o) => { if (!m.checked.includes(o.textContent)) o.remove(); });
    return (m.missing.length ? "<p class=warn>아직 계정이 없는 구성원: <b>" + esc(m.missing.join(", ")) + "</b> — 아래 '새 사용자'에서 만들어 초대해 주세요.</p>" : "") + box.innerHTML;
  };
  const act = window.apAct;
  window.apAct = (id, what) => (what === "approve" || what === "reject" ? reviewScreen(id) : act(id, what));
  window.show = function (name, forced) {          // 돌아오면 결재 창이나 입력 화면을 연다
    const asked = Number(new URLSearchParams(location.search).get("approval") || 0);
    if (asked && ME && !ME.must_change) {
      history.replaceState({}, "", location.pathname);
      document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.textContent === "결재"));
      return reviewScreen(asked);
    }
    const link = JSON.parse(sessionStorage.getItem(LINK) || "null");
    if (link && ME && !ME.must_change) {
      sessionStorage.removeItem(SCREEN);
      document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.textContent === "지출"));
      if (!link.approval_id) return approvalForm(link);
      sessionStorage.removeItem(LINK);             // 미리 받은 결재는 바로 연결한다
      return api("/api/expense-approvals", { method: "POST", body: JSON.stringify(link) })
        .then(() => open("지출"), async (e) => { await open("지출"); alert(e); });
    }
    const back = sessionStorage.getItem(SCREEN);
    if (back && ME && !ME.must_change) { sessionStorage.removeItem(SCREEN); name = back; }
    return open(name, forced);
  };
})();
