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
  const toast = (m, lv) => (window.r3CorpToast ? window.r3CorpToast(m, lv) : undefined);
  const enhanceMainDom = () => (window.r3EnhanceCorpDom ? window.r3EnhanceCorpDom() : undefined);
  const renderSyncBar = (sync) => (window.r3RenderSyncBar ? window.r3RenderSyncBar(sync) : "");

  window.r3OpenExpReceipt = async (src, outlayId, fileId, filename) => {
    const urlPath = src === "rent3"
      ? "/api/expense-receipts/rent3/" + encodeURIComponent(outlayId) + "/" + encodeURIComponent(fileId)
      : "/api/expense-approvals/file/" + encodeURIComponent(fileId);
    const res = await fetch(U(urlPath), { headers: { Authorization: "Bearer " + T } });
    if (!res.ok) { toast("영수증 파일을 열 수 없습니다.", "bad"); return; }
    const url = URL.createObjectURL(await res.blob());
    const w = window.open(url, "_blank", "noopener");
    if (!w) { const a = document.createElement("a"); a.href = url; a.download = filename || "receipt"; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  // 헤더 '임대인 화면' 복귀 및 안심 허브 바로가기 버튼 주입 (스타일은 corp_theme.css에서 제공)
  const hdrSpan = document.querySelector("header span");
  if (hdrSpan && !document.getElementById("r3GoLessor")) {
    const backBtn = document.createElement("button");
    backBtn.id = "r3GoLessor";
    backBtn.textContent = "🏢 임대인 화면";
    backBtn.onclick = async () => {
      try {
        const l = await api("/api/rent3");
        location.href = l && l.branch ? "/rent3_lessor/?branch=" + encodeURIComponent(l.branch) : "/rent3_lessor/";
      } catch (_) { location.href = "/rent3_lessor/"; }
    };
    hdrSpan.prepend(backBtn);
  }
  const EVID_KO = { TAX_INVOICE: "전자세금계산서", INVOICE: "계산서(면세)", CARD: "사업용카드", CASH_RECEIPT: "현금영수증", SIMPLE_RECEIPT: "간이·계좌이체", RECEIPT: "영수증", EXEMPT: "면세·경조사", EXEMPT_RECEIPT: "면세·간이", NONE: "증빙 없음" };
  const INV_ST_KO = { READY: "발급 대상", ISSUED: "발행 완료", HOLD: "보류(정보 확인)", MODIFIED: "수정 발행", CANCELLED: "발행 취소" };
  const ASSET_KIND_KO = { BUILDING: "건물", LAND: "토지", EQUIPMENT: "설비·기계", STRUCTURE: "구축물" };
  const EXP_CAT_KO = {
    depreciation: "감가상각비", electric_common: "공동 전기료", water_common: "공동 수도료",
    utility_common: "공용 전기·수도·가스", cleaning: "정기 청소비", elevator: "승강기 유지",
    safety_fire: "소방·전기안전", insurance: "화재·배상보험", repair_maint: "수선·소모품",
    internet_tv: "인터넷·IPTV", platform_fee: "플랫폼 가맹비", salary: "급여·상여·4대보험",
    welfare: "복리후생비", congrat_condol: "경조사·접대비", interest_expense: "대출 이자비용",
    taxes_dues: "세금과공과", tax_accounting: "세무·법무·중개", vehicle: "차량유지비",
    it_software: "서버·SW·클라우드", goods_cost: "상품·부품 매입", office_admin: "사무·비품·택배",
    advertising: "광고선전비", other: "기타 잡비",
  };
  SCREENS["지출"] = async () => {
    const [d, exps, rdata] = await Promise.all([
      api("/api/expense-approvals"),
      api("/api/expenses"),
      api("/api/expense-receipts").catch(() => ({ receipts: {} })),
    ]);
    const rmap = (rdata && rdata.receipts) || {};
    const rows = d.items.map((i) => "<tr><td>" + esc(i.expense_date) + "</td><td>" + esc(i.title) + "</td><td class=n>" + won(i.amount) + "</td><td>"
      + esc(LABEL[i.status] || i.status) + (i.approval_id ? " <button class=act onclick=\"r3Review(" + i.approval_id + ")\">#" + i.approval_id + " 보기</button>" : "") + "</td><td>"
      + (OPEN.includes(i.status) ? "<button class=act data-eid=\"" + esc(i.expense_id) + "\" onclick=\"r3Approve(this.dataset.eid)\">결재 올리기</button>" : "") + "</td></tr>").join("");
    const head = rows ? "<h4>결재 대상 지출</h4><div class=r3-tbl-wrap><table><tr><th>일자</th><th>내용</th><th>금액</th><th>결재</th><th></th></tr>" + rows + "</table></div><h4>전체 지출</h4>" : "";
    const recCell = (sid) => {
      const fs = rmap[sid] || [];
      if (!fs.length) return "<span class=note>-</span>";
      return fs.map((f) => "<button class=act onclick=\"r3OpenExpReceipt('" + esc(f.source) + "','" + esc(f.outlay_id || sid) + "','" + esc(f.id) + "','" + esc(f.filename).replace(/'/g, "") + "')\">📎 " + esc(f.filename) + "</button>").join(" ");
    };
    const allTbl = exps.length
      ? "<div class=r3-tbl-wrap><table><tr><th>일자</th><th>분류</th><th>내용</th><th>금액</th><th>거래처</th><th>증빙</th><th>첨부 파일</th></tr>"
        + exps.map((x) => "<tr><td>" + esc(x.expense_date) + "</td><td>" + esc(EXP_CAT_KO[x.category] || x.category) + "</td><td>" + esc(x.title) + "</td><td class=n>"
          + won(x.amount) + "</td><td>" + esc(x.vendor || "-") + "</td><td>" + esc(EVID_KO[x.evidence_type] || x.evidence_type) + "</td><td>" + recCell(x.source_id) + "</td></tr>").join("") + "</table></div>"
      : "<p class=note>등록된 지출이 없습니다. 임대인 화면 ▸ 💸 지출경비에서 입력하면 자동으로 들어옵니다.</p>";
    return head + allTbl;
  };
  SCREENS["세금계산서"] = async () => {
    const rows = await api("/api/invoices");
    return "<div class=r3-guide>💡 전자세금계산서 실제 발행은 <b>홈택스</b>(또는 임대인 화면 ▸ 세무 ▸ 홈택스 일괄발급 CSV)에서 진행하며, 이 화면은 발급 대상·보류 사유·발행 완료 현황 확인용입니다.</div>"
      + (rows.length
        ? "<div class=r3-tbl-wrap><table><tr><th>귀속월</th><th>거래처</th><th>공급가액</th><th>세액</th><th>상태</th><th>사유 / 안내</th></tr>"
          + rows.map((r) => "<tr><td>" + esc(r.ym) + "</td><td>" + esc(r.buyer_name || r.contract_source_id) + "</td><td class=n>"
            + won(r.supply_amount) + "</td><td class=n>" + won(r.tax_amount) + "</td><td><b class=" + (r.status === "ISSUED" ? "ok" : r.status === "HOLD" ? "warn" : "") + ">"
            + esc(INV_ST_KO[r.status] || r.status) + "</b></td><td class=note>" + esc((JSON.parse(r.reasons_json || "[]")).map((x) => x.msg || x.code).join(" / ") || "-") + "</td></tr>").join("") + "</table></div>"
        : "<p class=note>세금계산서 대상 내역이 없습니다.</p>");
  };
  window.r3AddAsset = async () => {
    const box = document.getElementById("asMsg");
    try {
      await api("/api/assets", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("asName").value,
          kind: document.getElementById("asKind").value,
          acquired_on: document.getElementById("asAcq").value,
          cost: Number(document.getElementById("asCost").value || 0),
          life_years: Number(document.getElementById("asLife").value || 0) || null,
        }),
      });
      await open("자산");
      const m = document.getElementById("asMsg");
      if (m) m.innerHTML = "<p class=ok>자산을 등록했습니다. 손익계산서와 세무사 자료 ZIP 감가상각표에 자동 반영됩니다.</p>";
    } catch (e) { if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  SCREENS["자산"] = async () => {
    const a = await api("/api/assets");
    const canEnter = Boolean(ME && ME.can && ME.can.enter);
    const guide = "<div class=r3-guide><b>💡 자산 등록 vs 일반 수선비 구분:</b> 건물·토지 취득이나 <b>승강기·중앙보일러 전면 교체</b> 같은 대규모 자본적 지출은 여기 등록해 감가상각합니다. 호실별 보일러 수리·개별 1대 교체·도배 등 일반 수선은 임대인 화면 <b>💸 지출경비(수선비)</b>로 바로 비용 처리하세요.</div>";
    const form = canEnter
      ? "<div style='margin:6px 0 10px;display:flex;flex-wrap:wrap;gap:4px;align-items:center'>"
        + "<input id=asName placeholder='자산명 (예: 본관 건물, 승강기 교체)' style='width:210px'>"
        + "<select id=asKind><option value=BUILDING>건물 (기본 40년)</option><option value=LAND>토지 (비상각)</option><option value=EQUIPMENT>설비·기계 (예: 10년)</option><option value=STRUCTURE>구축물</option></select>"
        + "<input id=asAcq placeholder='취득월 2026-01' style='width:115px'>"
        + "<input id=asCost type=number min=1 placeholder='취득가(원)' style='width:130px'>"
        + "<input id=asLife type=number min=1 placeholder='내용연수(비우면 기본)' style='width:140px'>"
        + "<button class=act onclick='r3AddAsset()'>자산 등록</button></div><div id=asMsg></div>"
      : "<div id=asMsg></div>";
    const list = a.length
      ? "<div class=r3-tbl-wrap><table><tr><th>자산명</th><th>구분</th><th>취득월</th><th>내용연수</th><th>취득가</th><th>상각누계</th><th>장부가</th></tr>"
        + a.map((r) => {
          const last = r.schedule && r.schedule.length ? r.schedule[r.schedule.length - 1] : null;
          return "<tr><td><b>" + esc(r.name) + "</b></td><td>" + esc(ASSET_KIND_KO[r.kind] || r.kind) + "</td><td>" + esc(r.acquired_on) + "</td><td>"
            + (r.kind === "LAND" ? "비상각" : (r.life_years ? r.life_years + "년" : "-")) + "</td><td class=n>" + won(r.cost) + "</td><td class=n>"
            + won(last ? last.accumulated : 0) + "</td><td class=n><b>" + won(last ? last.book_value : r.cost) + "</b></td></tr>";
        }).join("") + "</table></div>"
      : "<p class=note>등록된 자산이 없습니다.</p>";
    return guide + form + list;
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
  const KIND_SCOPE = {
    EXPENSE: "건물 수선·방수·설비 교체, 공동전기·수도·청소·승강기 유지비, 급여·복리후생·차량유지비, 세무기장·중개수수료, 서버·SW·PC/장비 매입 등 일반 경비 일체",
    DEPOSIT_REFUND: "퇴실 임차인 임차보증금 반환, 계약 해제·합의 해지에 따른 계약금·보증금 반환, 보증금 감액 차액 반환",
    CONTRACT_SIGN: "신규 임대차 계약 체결, 연장(재계약) 체결, 상가·사무실 임대 조건 변경 계약",
    CONTRACT_TERMINATE: "만기 전 중도 해지, 합의 퇴실, 차임 연체·계약 위반에 따른 임대차 계약 해지",
    CHARGE_CANCEL: "오발행·이중 생성된 월세·관리비 청구 취소, 퇴실·공실 이후 잘못 잡힌 청구 취소",
    CHARGE_CORRECT: "중도 입·퇴실 일할 정산, 관리비 조정, 부가세 별도/포함 정정 등 월 청구 금액 변경",
  };
  const KIND_NOTE = {
    EXPENSE: "100만 원 미만 결재 불필요 · 100만~1,000만 미만 1단계 · 1,000만 원 이상 2단계 결재 (지출은 임대인 화면 '지출경비'에서 입력하면 자동 연동됩니다)",
    DEPOSIT_REFUND: "금액과 무관하게 항상 1단계 결재 필요 · 결의 기준액 이상 시 지배구조 탭의 주주총회 결의서(증빙 포함) 필수 · 반환 후 '보증금' 탭에 출금 기록",
    CONTRACT_SIGN: "금액과 무관하게 임원 또는 대표의 1단계 승인 필요 · 체결 전 등기부·임차인 정보 확인 권장",
    CONTRACT_TERMINATE: "금액과 무관하게 임원 또는 대표의 1단계 승인 필요 · 보증금 반환이 함께 발생하면 '보증금 반환' 결재와 정산 내역도 확인",
    CHARGE_CANCEL: "임원 또는 대표의 1단계 승인 필요 · 이미 홈택스 세금계산서를 발행한 건이면 수정세금계산서(취소) 발행 필요",
    CHARGE_CORRECT: "임원 또는 대표의 1단계 승인 필요 · 발행 완료된 세금계산서 금액이 달라지면 수정세금계산서 발행 필요",
  };
  const renderApKindHelp = (k) => "<div><b>📋 적용 내역:</b> " + esc(KIND_SCOPE[k] || "") + "</div>"
    + "<div style='margin-top:2px'><b>⚠️ 주의 사항:</b> " + esc(KIND_NOTE[k] || "") + "</div>";
  window.r3ApKindNote = () => {
    const sel = document.getElementById("ak");
    const box = document.getElementById("akNote");
    if (sel && box) box.innerHTML = renderApKindHelp(sel.value);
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
      + "<div id=akNote class=note style='margin:0 0 10px;padding:8px 10px;background:#fff;border:1px solid #dde;border-radius:6px;line-height:1.55'>" + renderApKindHelp("EXPENSE") + "</div>"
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
  const MINUTES_PRESETS = {
    WRITTEN_1P: {
      meeting_type: "WRITTEN", kind: "OTHER", title: "임원 보수 한도 및 사업연도 결산 승인의 건 (주주 전원 서면결의)",
      body: "당 회사는 자본금 10억 원 미만의 소규모 법인으로서 상법 제363조 제4항에 따라 주주총회 소집을 생략하고 주주 전원의 서면 동의로 아래 안건을 결의한다.\n\n1. 당해 사업연도 대표이사(이사) 보수 한도: 연 금 ○○,○○○,○○○원 이내\n2. 직전 사업연도 재무제표 및 결산 보고서 승인\n3. 세부 집행은 대표이사에게 위임한다.\n\n주주 전원이 위 안건에 이의 없이 서면 동의하여 원안대로 가결한다.",
    },
    SALARY: {
      meeting_type: "AGM", kind: "OTHER", title: "임원 보수 한도 승인의 건",
      body: "의장은 당해 사업연도 이사 및 감사의 보수 한도를 아래와 같이 제안하고 심의를 구하였다.\n\n1. 이사 보수 한도: 연 금 ○○,○○○,○○○원 이내\n2. 감사 보수 한도: 연 금 ○,○○○,○○○원 이내\n3. 지급 시기 및 세부 배분은 이사회(또는 대표이사)에 위임한다.\n\n출석 주주 전원이 이에 찬성하여 원안대로 가결되었다.",
    },
    AGM_CLOSE: {
      meeting_type: "AGM", kind: "OTHER", title: "재무제표 승인 및 결산 보고의 건",
      body: "의장은 직전 사업연도 재무상태표, 손익계산서 및 결산 보고서를 상정하고 감사 보고 후 승인을 구하였다.\n\n출석 주주 전원 찬성으로 원안대로 승인 가결되었다.",
    },
    PROPERTY: {
      meeting_type: "BOARD", kind: "PROPERTY_DEAL", title: "건물 주요 공사(또는 부동산 처분·담보) 승인의 건",
      body: "의장은 법인 소유 건물의 주요 시설 교체(또는 부동산 거래) 계획을 설명하고 예산 및 계약 체결 승인을 구하였다.\n\n1. 대상 및 내용: (구체적 내용 입력)\n2. 예산 한도: 금 ○○,○○○,○○○원\n3. 세부 집행 및 계약 체결은 대표이사에게 위임한다.\n\n출석 이사 전원 찬성으로 원안대로 가결되었다.",
    },
    DEPOSIT: {
      meeting_type: "EGM", kind: "DEPOSIT_BULK_REFUND", title: "임대보증금 반환 승인의 건",
      body: "의장은 임차인 퇴실에 따른 임대보증금 반환 내역 및 자금 집행 계획을 설명하고 승인을 구하였다.\n\n1. 대상 호실 및 임차인: (호실·임차인명 입력)\n2. 반환 금액: 금 ○○,○○○,○○○원\n\n출석 주주 전원 찬성으로 원안대로 가결되었다.",
    },
    DIRECTOR: {
      meeting_type: "EGM", kind: "REP_DIRECTOR", title: "임원 중임(선임)의 건",
      body: "의장은 임기 만료 예정 임원의 중임(또는 신규 선임)을 상정하고 심의를 구하였다.\n\n1. 대상자 성명 및 직책: (성명·직책 입력)\n2. 임기: 취임일로부터 3년\n\n출석 주주 전원 찬성으로 원안대로 가결되었으며 피선임자는 즉석에서 취임을 승낙하였다.",
    },
  };
  window.r3GovApplyPreset = () => {
    const k = document.getElementById("mnPreset").value;
    const p = MINUTES_PRESETS[k];
    if (!p) return;
    document.getElementById("mnType").value = p.meeting_type;
    document.getElementById("mnKind").value = p.kind;
    document.getElementById("mnTitle").value = p.title;
    document.getElementById("mnBody").value = p.body;
  };
  window.r3GovComposeMinutes = async () => {
    const box = document.getElementById("govMsg");
    try {
      const res = await api("/api/governance/resolutions/compose", {
        method: "POST",
        body: JSON.stringify({
          meeting_type: document.getElementById("mnType").value,
          kind: document.getElementById("mnKind").value,
          resolved_on: document.getElementById("mnDate").value,
          meeting_time: document.getElementById("mnTime").value,
          location: document.getElementById("mnLoc").value,
          doc_no: document.getElementById("mnNo").value,
          title: document.getElementById("mnTitle").value,
          amount: Number(document.getElementById("mnAmt").value || 0),
          attendance: document.getElementById("mnAtt").value,
          body: document.getElementById("mnBody").value,
          signers: document.getElementById("mnSign").value,
        }),
      });
      await open("지배구조");
      const m = document.getElementById("govMsg");
      if (m) m.innerHTML = "<p class=ok>회의록 PDF(" + esc(res.filename) + ")를 생성하고 결의서 #" + res.id + "에 자동 첨부했습니다."
        + (res.file_id ? " <button class=act onclick=\"r3GovOpenResFile(" + res.file_id + ",'" + esc(res.filename).replace(/'/g, "") + "')\">📄 생성된 PDF 바로 보기</button>" : "") + "</p>";
    } catch (e) {
      if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>";
      else alert(e);
    }
  };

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

    const defaultAtt = (totalShares ? "발행주식총수 " + totalShares.toLocaleString() + "주 중 출석 주주 " + g.shareholders.length + "명(" + totalShares.toLocaleString() + "주, 100%)" : "")
      + (g.directors.length ? (totalShares ? " / " : "") + "출석 임원: " + g.directors.map((d) => (DIR_ROLE[d.role] || d.role) + " " + d.name).join(", ") : "");
    const defaultDirSign = g.directors.length
      ? g.directors.map((d) => (d.role === "REP" ? "의장 대표이사 " : (DIR_ROLE[d.role] || d.role) + " ") + d.name).join(", ")
      : "의장 대표이사";
    const defaultShSign = g.shareholders.length
      ? g.shareholders.map((s) => "주주 " + s.name + " (" + Number(s.shares).toLocaleString() + "주)").join(", ")
      : defaultDirSign;
    const isSmallCorp = g.directors.length <= 2 || Number(g.entity.capital || 0) < 1000000000;
    const defaultSign = isSmallCorp ? defaultShSign : defaultDirSign;
    window.r3GovTypeChanged = () => {
      const t = document.getElementById("mnType");
      const sg = document.getElementById("mnSign");
      if (!t || !sg) return;
      if (t.value === "WRITTEN" && sg.value === defaultDirSign) sg.value = defaultShSign;
      else if (t.value !== "WRITTEN" && sg.value === defaultShSign) sg.value = defaultDirSign;
    };
    const minutesComposer = isRep
      ? "<details style='margin:8px 0;padding:10px 12px;background:#fff;border:1px solid #cbd5e1;border-radius:8px'>"
        + "<summary style='cursor:pointer;font-weight:700'>📝 회의록(의사록 · 서면결의서) 직접 작성 · A4 PDF 자동 생성</summary>"
        + "<div style='margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center'>"
        + "<select id=mnPreset onchange='r3GovApplyPreset();r3GovTypeChanged()'><option value=''>-- 상용 양식 불러오기 (선택) --</option>"
        + "<option value=WRITTEN_1P>주주 전원 서면결의서 (1인·소규모 법인 추천)</option>"
        + "<option value=SALARY>임원 보수 한도 승인 (정기주총)</option><option value=AGM_CLOSE>결산 재무제표 승인 (정기주총)</option>"
        + "<option value=PROPERTY>건물 주요 공사·부동산 승인 (이사회)</option><option value=DEPOSIT>임대보증금 반환 결의 (임시주총)</option>"
        + "<option value=DIRECTOR>임원 중임·선임 (임시주총)</option></select>"
        + "<select id=mnType onchange='r3GovTypeChanged()'><option value=WRITTEN" + (isSmallCorp ? " selected" : "") + ">주주 전원 서면결의서 (자본금 10억 미만)</option>"
        + "<option value=AGM>정기주주총회 의사록</option><option value=EGM>임시주주총회 의사록</option><option value=BOARD" + (!isSmallCorp ? " selected" : "") + ">이사회 의사록</option></select>"
        + "<select id=mnKind>" + resOpts + "</select>"
        + "<input id=mnNo placeholder='문서번호 (예: 제2026-01호)' style='width:165px'>"
        + "</div>"
        + "<div style='margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center'>"
        + "일자 <input id=mnDate type=date value='" + today + "'>"
        + "시간 <input id=mnTime placeholder='14:00 ~ 15:00' value='14:00 ~ 15:00' style='width:120px'>"
        + "장소 <input id=mnLoc placeholder='본점 회의실' value='본점 회의실' style='width:170px'>"
        + "금액(선택) <input id=mnAmt type=number min=0 placeholder='0' style='width:110px'>"
        + "</div>"
        + "<div style='margin-top:6px'><input id=mnAtt placeholder='출석 현황' value=\"" + esc(defaultAtt) + "\" style='width:98%'></div>"
        + "<div style='margin-top:6px'><input id=mnTitle placeholder='안건 제목 (예: 제1호 의안: 2026년도 임원 보수 한도 승인의 건)' style='width:98%'></div>"
        + "<div style='margin-top:6px'><textarea id=mnBody rows=6 placeholder='회의 경과 및 결의 내용을 입력하세요.' style='width:98%;padding:6px;font-family:inherit'></textarea></div>"
        + "<div style='margin-top:6px'><input id=mnSign placeholder='기명날인자 (쉼표 구분)' value=\"" + esc(defaultSign) + "\" style='width:98%'></div>"
        + "<div style='margin-top:8px'><button class=act onclick='r3GovComposeMinutes()'>📄 회의록 A4 PDF 생성 및 결의서 자동 등록</button></div>"
        + "</details>"
      : "";

    return entHtml + "<h4>주주 명부</h4>" + shForm + shRows
      + "<h4>임원 · 임기</h4>" + dirForm + dirRows
      + "<h4>이사회 · 주주총회 결의서</h4>" + minutesComposer + resForm + resRows;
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

  // ---- 8) 대시보드 강화: 세무·지배구조 D-day 캘린더(절차 안내 펼침 포함) + 보증금·임대외매출 요약 ----
  const CAL_PROCEDURES = {
    "원천세": { steps: "① 매월 급여·인건비 지급 내역을 세무사에게 전달(지급액 0원이면 신고 없음)<br>② 세무사가 홈택스 신고 후 보내준 원천세+지방소득세 납부서를 다음 달 10일까지 법인통장에서 납부<br>③ 앱: 임대인 화면 <b>지출경비 ▸ 급여·상여·4대보험</b>에 기록", tab: "지출" },
    "부가세": { steps: "① 신고월 10일까지 과세 호실 전자세금계산서 홈택스 발행 완료<br>② 신고월 15일경 <b>보고 탭</b>에서 분기 선택 → 체크리스트 확인 → <b>세무사 자료 ZIP</b> 전달<br>③ 신고월 25일까지 납부서 금액 입금 후 해당 분기 <b>마감 잠금</b> (직전 매출 1.5억 미만 소규모 법인은 예정고지 가능)", tab: "보고" },
    "면세신고": { steps: "① 법인은 개인처럼 2/10 별도 사업장현황신고 의무는 없고 3월 법인세에 합산됩니다.<br>② 참고용으로 임대인 화면 <b>세무 ▸ 경비·면세</b>에서 주택임대 수입금액 검토표 CSV를 내려받아 3월 결산 시 세무사에게 함께 전달하세요.", tab: "보고" },
    "임원임기": { steps: "① 임기 만료 전 <b>지배구조 탭 ▸ 회의록(서면결의서) 직접 작성</b>에서 중임/선임 서면결의서 PDF 생성·인감 날인<br>② <b>만료 후 2주 이내</b> 법무사(또는 인터넷등기소)에서 임원 중임·변경 등기 완료 (지연 시 과태료 발생)<br>③ 등기 후 지배구조 탭 임기 갱신", tab: "지배구조" },
    "지배구조": { steps: "① 3월 중순경 세무사가 작성한 전년도 결산 재무제표 확인<br>② <b>지배구조 탭 ▸ 회의록(서면결의서) 직접 작성</b>에서 <b>결산 승인 + 올해 임원 보수 한도</b> 서면결의서(또는 정기주총 의사록) PDF 생성·날인<br>③ 회사 보관 및 세무사 사본 전달 (임원 급여 경비 인정 필수 근거)", tab: "지배구조" },
    "법인세": { steps: "① 2월 말~3월 초 <b>보고 탭</b>에서 전년도 연간 <b>세무사 자료 ZIP</b> + 12/31 통장 잔액증명서 + 주총/서면결의서 사본을 세무사에게 전달<br>② 3/31까지 세무사가 보내준 법인세 납부서 입금 후 전년도 <b>마감 잠금</b>", tab: "보고" },
    "지방세": { steps: "① 3월 법인세 신고 완료 후 세무사가 위택스(지자체)에 법인지방소득세(법인세의 10%) 신고<br>② 4/30까지 전달받은 지방세 납부서 금액을 법인통장에서 납부", tab: "보고" },
  };
  window.r3ToggleCalStep = (idx) => {
    const el = document.getElementById("calStep_" + idx);
    if (el) el.style.display = el.style.display === "none" ? "" : "none";
  };
  // ---- 동기화 이력 화면 연동 (UI 로직은 frontend/corp_sync_ui.js 모듈로 분리) ----
  const baseImport = SCREENS["자료 가져오기"];
  if (baseImport) {
    SCREENS["자료 가져오기"] = async () => {
      const [baseHtml, sync] = await Promise.all([
        baseImport(),
        api("/api/sync/status").catch(() => null),
      ]);
      const hist = (sync && sync.history) || [];
      const histHtml = "<h4>📋 최근 동기화 이력 (최대 10건)</h4>"
        + (hist.length
          ? tbl([
              ["시각", (r) => (r.finished_at || "").replace("T", " ")],
              ["유형", (r) => r.trigger === "auto-sync" ? "자동" : r.trigger],
              ["상태", (r) => r.status === "OK" ? (r.reconciled ? "정상(일치)" : "점검(" + r.issues_count + "건)") : r.status],
              ["풀 해시", (r) => r.pool_hash || "-"],
              ["수납 합계", (r) => r.payments_total, 1],
              ["비고", (r) => r.error_message || ""],
            ], hist)
          : '<div class="r3-empty">아직 동기화 이력이 없습니다.</div>');
      return renderSyncBar(sync) + baseHtml + histHtml;
    };
  }

  const baseDash = SCREENS["대시보드"];
  SCREENS["대시보드"] = async () => {
    const yr = new Date().getFullYear();
    const canAmt = Boolean(ME && ME.can && ME.can.view_amount);
    const [baseHtml, cal, dep, orev, sync] = await Promise.all([
      baseDash(),
      api("/api/tax-calendar").catch(() => ({ items: [] })),
      canAmt ? api("/api/deposits?year=" + yr).catch(() => null) : Promise.resolve(null),
      canAmt ? api("/api/other-revenues?year=" + yr).catch(() => null) : Promise.resolve(null),
      api("/api/sync/status").catch(() => null),
    ]);
    const extraCards = (dep ? "<div class=card>보증금 부채 잔액<br><b>" + won(dep.totals.ledger_balance) + "</b>"
      + (dep.totals.unrecorded_count ? "<br><span class=warn style='font-size:12px'>미기입 계약 " + dep.totals.unrecorded_count + "건</span>" : "") + "</div>" : "")
      + (orev ? "<div class=card>" + yr + " 임대 외 매출<br><b>" + won(orev.summary.total_supply) + "</b><br><span class=note>" + orev.summary.count + "건</span></div>" : "");
    const uCls = (u) => u === "OVERDUE" || u === "URGENT" ? "bad" : u === "SOON" ? "warn" : "ok";
    const calItems = (cal && cal.items) || [];
    const calHtml = "<h4>📅 법인 필수 세무 · 지배구조 일정 (D-day) <span class=note>· 각 일정의 '절차 보기'를 누르면 실행 단계가 펼쳐집니다</span></h4>"
      + (calItems.length
        ? "<div class=r3-tbl-wrap><table><tr><th>기한</th><th>D-day</th><th>구분</th><th>일정</th><th>안내</th><th>절차</th></tr>"
          + calItems.slice(0, 12).map((it, idx) => {
            const proc = CAL_PROCEDURES[it.category];
            return "<tr><td>" + esc(it.due_date) + "</td><td><b class=" + uCls(it.urgency) + ">" + esc(it.dday_label) + "</b></td><td>"
              + esc(it.category) + "</td><td><b>" + esc(it.title) + "</b></td><td class=note>" + esc(it.detail) + "</td><td>"
              + (proc ? "<button class=act onclick='r3ToggleCalStep(" + idx + ")'>절차 ▾</button>" : "-") + "</td></tr>"
              + (proc ? "<tr id='calStep_" + idx + "' style='display:none'><td colspan=6 class=r3-cal-detail>" + proc.steps
                + (canAmt ? " <button class=act style='margin-left:8px' onclick=\"show('" + proc.tab + "')\">→ " + proc.tab + " 탭 이동</button>" : "")
                + "</td></tr>" : "");
          }).join("") + "</table></div>"
        : "<p class=note>다가오는 세무·지배구조 일정이 없습니다.</p>");
    return renderSyncBar(sync) + baseHtml + (extraCards ? "<div style='margin-top:4px'>" + extraCards + "</div>" : "") + calHtml;
  };

  // ---- 4) 기타매출 (SW · PC 판매 · 용역 등 임대 외 매출) ----
  window.r3PreviewOtherRev = () => {
    const pv = document.getElementById("orPreview");
    if (!pv) return;
    const sup = Number((document.getElementById("orSup") || {}).value || 0);
    const tx = (document.getElementById("orTax") || {}).value || "TAXABLE";
    const vRaw = ((document.getElementById("orVat") || {}).value || "").trim();
    if (!(sup > 0)) { pv.textContent = ""; return; }
    const vatAmt = tx === "EXEMPT" ? 0 : (vRaw === "" ? Math.round(sup * 0.1) : Number(vRaw));
    pv.textContent = "💡 자동 계산 미리보기: 공급가액 " + won(sup) + " + 부가세 " + won(vatAmt) + " = 합계 " + won(sup + vatAmt);
  };
  window.r3AddOtherRev = async () => {
    const box = document.getElementById("orMsg");
    try {
      const supply = Number(document.getElementById("orSup").value || 0);
      const taxType = document.getElementById("orTax").value;
      const vatRaw = document.getElementById("orVat").value.trim();
      await api("/api/other-revenues", {
        method: "POST",
        body: JSON.stringify({
          revenue_date: document.getElementById("orDate").value,
          category: document.getElementById("orCat").value,
          tax_type: taxType,
          title: document.getElementById("orTitle").value,
          customer: document.getElementById("orCust").value,
          supply_amount: supply,
          vat_amount: taxType === "EXEMPT" ? 0 : (vatRaw === "" ? null : Number(vatRaw)),
          evidence_type: document.getElementById("orEvid").value,
          memo: document.getElementById("orMemo").value,
        }),
      });
      await open("기타매출");
      const m = document.getElementById("orMsg");
      if (m) m.innerHTML = "<p class=ok>임대 외 매출을 등록했습니다.</p>";
    } catch (e) { if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  window.r3DelOtherRev = async (id) => {
    if (!confirm("이 매출 내역을 삭제할까요?")) return;
    try { await api("/api/other-revenues/" + id, { method: "DELETE" }); await open("기타매출"); }
    catch (e) { const m = document.getElementById("orMsg"); if (m) m.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  SCREENS["기타매출"] = async () => {
    const yr = new Date().getFullYear();
    const d = await api("/api/other-revenues?year=" + yr);
    const today = new Date().toISOString().slice(0, 10);
    const canEnter = Boolean(ME && ME.can && ME.can.enter);
    const catOpts = Object.entries(d.categories || {}).map(([k, v]) => "<option value='" + k + "'>" + esc(v) + "</option>").join("");
    const cards = "<div class=card>과세 공급가액<br><b>" + won(d.summary.taxable_supply) + "</b></div>"
      + "<div class=card>매출 부가세<br><b>" + won(d.summary.taxable_vat) + "</b></div>"
      + "<div class=card>면세 매출<br><b>" + won(d.summary.exempt_supply) + "</b></div>"
      + "<div class=card>총 매출(공급가)<br><b>" + won(d.summary.total_supply) + "</b></div>";
    const form = canEnter
      ? "<h4>임대 외 매출 등록 (SW · PC 판매 · 용역)</h4><div style='display:flex;flex-wrap:wrap;gap:4px;align-items:center'>"
        + "<input id=orDate type=date value='" + today + "'>"
        + "<select id=orCat>" + catOpts + "</select>"
        + "<select id=orTax onchange='r3PreviewOtherRev()'><option value=TAXABLE>과세(부가세 10%)</option><option value=EXEMPT>면세(0%)</option></select>"
        + "<input id=orTitle placeholder='내용 (예: PC 납품 2대)' style='width:190px'>"
        + "<input id=orCust placeholder='거래처' style='width:120px'>"
        + "<input id=orSup type=number min=1 placeholder='공급가액(원)' oninput='r3PreviewOtherRev()' style='width:120px'>"
        + "<input id=orVat type=number min=0 placeholder='부가세(비우면 10%)' oninput='r3PreviewOtherRev()' style='width:130px'>"
        + "<select id=orEvid><option value=TAX_INVOICE>전자세금계산서</option><option value=CARD>카드매출</option><option value=CASH_RECEIPT>현금영수증</option><option value=OTHER>기타</option></select>"
        + "<input id=orMemo placeholder='메모' style='width:120px'>"
        + "<button class=act onclick='r3AddOtherRev()'>등록</button></div><div id=orPreview class=note style='margin:4px 0'></div><div id=orMsg></div>"
      : "<div id=orMsg></div>";
    const list = d.items.length
      ? "<table><tr><th>일자</th><th>분류</th><th>내용</th><th>거래처</th><th>구분</th><th>공급가액</th><th>부가세</th><th>합계</th>" + (canEnter ? "<th></th>" : "") + "</tr>"
        + d.items.map((r) => "<tr><td>" + esc(r.revenue_date) + "</td><td>" + esc(r.category_label) + "</td><td>" + esc(r.title) + "</td><td>"
          + esc(r.customer || "-") + "</td><td>" + (r.tax_type === "TAXABLE" ? "과세" : "면세") + "</td><td class=n>" + won(r.supply_amount) + "</td><td class=n>"
          + won(r.vat_amount) + "</td><td class=n><b>" + won(r.total_amount) + "</b></td>"
          + (canEnter ? "<td><button class=act onclick='r3DelOtherRev(" + r.id + ")'>삭제</button></td>" : "") + "</tr>").join("") + "</table>"
      : "<p class=note>" + yr + "년 등록된 임대 외 매출이 없습니다. 등록된 금액은 보고 ▸ 손익계산서와 분기 부가세에 자동 합산됩니다.</p>";
    return cards + form + "<h4>" + yr + "년 임대 외 매출 내역</h4>" + list;
  };

  // ---- 5) 보증금 원장 & 상가 간주임대료 ----
  window.r3SyncDeposits = async () => {
    const box = document.getElementById("depMsg");
    try {
      const r = await api("/api/deposits/sync-from-contracts", { method: "POST", body: "{}" });
      await open("보증금");
      const m = document.getElementById("depMsg");
      if (m) m.innerHTML = "<p class=ok>계약서 기준 초기 보증금 " + r.added + "건을 원장에 반영했습니다." + (r.skipped_locked ? " (마감 잠금 월 " + r.skipped_locked + "건 제외)" : "") + "</p>";
    } catch (e) { if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  window.r3AddDeposit = async () => {
    const box = document.getElementById("depMsg");
    try {
      await api("/api/deposits", {
        method: "POST",
        body: JSON.stringify({
          contract_source_id: document.getElementById("dpCt").value,
          event_type: document.getElementById("dpType").value,
          event_date: document.getElementById("dpDate").value,
          amount: Number(document.getElementById("dpAmt").value || 0),
          bank_account: document.getElementById("dpAcct").value,
          memo: document.getElementById("dpMemo").value,
        }),
      });
      await open("보증금");
      const m = document.getElementById("depMsg");
      if (m) m.innerHTML = "<p class=ok>보증금 내역을 기록했습니다.</p>";
    } catch (e) { if (box) box.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  window.r3DelDeposit = async (id) => {
    if (!confirm("이 보증금 거래 기록을 삭제할까요?")) return;
    try { await api("/api/deposits/" + id, { method: "DELETE" }); await open("보증금"); }
    catch (e) { const m = document.getElementById("depMsg"); if (m) m.innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
  };
  SCREENS["보증금"] = async () => {
    const yr = new Date().getFullYear();
    const [d, cs] = await Promise.all([api("/api/deposits?year=" + yr), api("/api/contracts")]);
    const today = new Date().toISOString().slice(0, 10);
    const canEnter = Boolean(ME && ME.can && ME.can.enter);
    const deemed = d.deemed_rent || { rows: [], total_deemed_vat: 0, rate_pct: 3.1 };
    const cards = "<div class=card>활성 계약 보증금<br><b>" + won(d.totals.active_contract_deposit) + "</b></div>"
      + "<div class=card>원장 부채 잔액<br><b>" + won(d.totals.ledger_balance) + "</b></div>"
      + "<div class=card>미기입 계약<br><b class=" + (d.totals.unrecorded_count ? "warn" : "ok") + ">" + d.totals.unrecorded_count + "건</b></div>"
      + "<div class=card>" + yr + " 간주임대료 부가세<br><b>" + won(deemed.total_deemed_vat) + "</b></div>";
    const syncBar = canEnter && d.totals.unrecorded_count
      ? "<p><button class=act onclick='r3SyncDeposits()'>🔄 활성 계약서 보증금 일괄 초기 반영 (" + d.totals.unrecorded_count + "건)</button> <span class=note>아직 원장에 없는 활성 계약의 보증금 수납을 계약 시작일 기준으로 한 번에 기입합니다.</span></p>"
      : "";
    const ctOpts = "<option value=''>직접(계약 미연결)</option>" + cs.map((c) => "<option value='" + esc(c.id) + "'>" + esc(c.unit_no) + "호 " + esc(c.tenant) + "</option>").join("");
    const form = canEnter
      ? "<h4>보증금 수납 · 반환 기록</h4><div style='display:flex;flex-wrap:wrap;gap:4px;align-items:center'>"
        + "<select id=dpCt>" + ctOpts + "</select>"
        + "<select id=dpType><option value=RECEIVE>보증금 수납(입금)</option><option value=REFUND>보증금 반환(출금)</option><option value=ADJUST>보증금 조정</option></select>"
        + "<input id=dpDate type=date value='" + today + "'>"
        + "<input id=dpAmt type=number placeholder='금액(원)' style='width:130px'>"
        + "<input id=dpAcct placeholder='입출금 계좌(선택)' style='width:160px'>"
        + "<input id=dpMemo placeholder='메모 (예: 신규계약 잔금)' style='width:170px'>"
        + "<button class=act onclick='r3AddDeposit()'>기록</button></div><div id=depMsg></div>"
      : "<div id=depMsg></div>";
    const balTbl = d.balances.length
      ? "<table><tr><th>호실</th><th>임차인</th><th>과세</th><th>계약 보증금</th><th>수납 누계</th><th>반환 누계</th><th>현재 부채 잔액</th><th>상태</th></tr>"
        + d.balances.map((b) => "<tr><td>" + esc(b.unit_no) + "호</td><td>" + esc(b.tenant_name) + "</td><td>" + (b.vat_target ? "과세" : "면세") + "</td><td class=n>"
          + won(b.contract_deposit) + "</td><td class=n>" + won(b.received) + "</td><td class=n>" + won(b.refunded) + "</td><td class=n><b>" + won(b.balance) + "</b></td><td>"
          + (b.unrecorded ? "<span class=warn>수납 미기입</span>" : (b.balance === b.expected_balance ? "<span class=ok>일치</span>" : "<span class=warn>차액 확인</span>")) + "</td></tr>").join("") + "</table>"
      : "<p class=note>보증금이 있는 계약이 없습니다.</p>";
    const deemedTbl = deemed.rows.length
      ? "<p class=note>" + esc(deemed.note || "") + "</p><table><tr><th>호실</th><th>임차인</th><th>보증금</th><th>보유기간(일)</th><th>연 간주임대료</th><th>부가세(10%)</th></tr>"
        + deemed.rows.map((r) => "<tr><td>" + esc(r.room_no) + "호</td><td>" + esc(r.tenant_name) + "</td><td class=n>" + won(r.deposit) + "</td><td>"
          + esc(r.period) + " (" + r.days + "일)</td><td class=n>" + won(r.deemed_supply) + "</td><td class=n><b>" + won(r.deemed_vat) + "</b></td></tr>").join("") + "</table>"
      : "<p class=note>과세(상가·사무실) 보증금 계약이 없어 간주임대료가 0원입니다.</p>";
    const evTbl = d.events.length
      ? "<table><tr><th>일자</th><th>호실</th><th>임차인</th><th>구분</th><th>금액</th><th>계좌 / 메모</th>" + (canEnter ? "<th></th>" : "") + "</tr>"
        + d.events.map((e) => "<tr><td>" + esc(e.event_date) + "</td><td>" + esc(e.unit_no || "-") + "</td><td>" + esc(e.tenant_name || "-") + "</td><td>"
          + esc(e.event_label) + "</td><td class=n><b>" + won(e.amount) + "</b></td><td>" + esc([e.bank_account, e.memo].filter(Boolean).join(" · ") || "-") + "</td>"
          + (canEnter ? "<td><button class=act onclick='r3DelDeposit(" + e.id + ")'>삭제</button></td>" : "") + "</tr>").join("") + "</table>"
      : "<p class=note>기록된 보증금 수납·반환 이력이 없습니다.</p>";
    return cards + syncBar + form + "<h4>계약별 임대보증금 부채 잔액표</h4>" + balTbl
      + "<h4>" + yr + "년 상가 보증금 간주임대료 추정</h4>" + deemedTbl
      + "<h4>보증금 수납 · 반환 이력</h4>" + evTbl;
  };

  // ---- 6·7) 보고 화면 강화: 분기 부가세 + 세무사 전달 체크리스트 + 월 마감 잠금 + 영수증 포함 ZIP ----
  let RPT_YEAR = new Date().getFullYear();
  let RPT_Q = "ALL";
  const rptRange = (y, q) => q === "Q1" ? [y + "-01", y + "-03"] : q === "Q2" ? [y + "-04", y + "-06"]
    : q === "Q3" ? [y + "-07", y + "-09"] : q === "Q4" ? [y + "-10", y + "-12"] : [y + "-01", y + "-12"];
  window.r3RptChange = () => {
    RPT_YEAR = Number(document.getElementById("rptYr").value || new Date().getFullYear());
    RPT_Q = document.getElementById("rptQ").value || "ALL";
    open("보고");
  };
  window.r3LockRange = async () => {
    const box = document.getElementById("clsMsg");
    const [s, e] = rptRange(RPT_YEAR, RPT_Q);
    const sy = Number(s.slice(0, 4)), sm = Number(s.slice(5, 7)), em = Number(e.slice(5, 7));
    const yms = [];
    for (let m = sm; m <= em; m++) yms.push(sy + "-" + String(m).padStart(2, "0"));
    const note = prompt("마감 잠금 메모 (예: 1기 세무사 전달 완료)", "세무사 전달 완료") || "";
    try {
      await api("/api/closing/lock", { method: "POST", body: JSON.stringify({ yms, note }) });
      await open("보고");
      const m = document.getElementById("clsMsg");
      if (m) m.innerHTML = "<p class=ok>" + esc(s) + " ~ " + esc(e) + " 기간을 마감 잠금했습니다.</p>";
    } catch (err) { if (box) box.innerHTML = "<p class=bad>" + esc(err) + "</p>"; }
  };
  window.r3UnlockMonth = async (ym) => {
    const why = prompt(ym + "월 마감 잠금을 해제할 사유를 입력하세요 (대표 전용, 감사 로그 기록)");
    if (!why) return;
    try {
      await api("/api/closing/unlock", { method: "POST", body: JSON.stringify({ ym, reason: why }) });
      await open("보고");
    } catch (err) { const m = document.getElementById("clsMsg"); if (m) m.innerHTML = "<p class=bad>" + esc(err) + "</p>"; }
  };
  window.r3DlFullPkg = async () => {
    const [s, e] = rptRange(RPT_YEAR, RPT_Q);
    const r = await fetch(U("/api/package-full?start=" + s + "&end=" + e), { headers: { Authorization: "Bearer " + T } });
    if (!r.ok) { r3CorpToast((await r.json().catch(() => ({}))).detail || "내려받지 못했습니다.", "bad"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = "세무사자료_" + s + "_" + e + ".zip";
    a.click();
    r3CorpToast("세무사 자료 ZIP 내려받기를 시작했습니다.", "ok");
  };
  SCREENS["보고"] = async () => {
    const [sYm, eYm] = rptRange(RPT_YEAR, RPT_Q);
    const [p, a, vq, chk] = await Promise.all([
      api("/api/reports/pnl?year=" + RPT_YEAR),
      api("/api/reports/aging"),
      api("/api/reports/vat-quarters?year=" + RPT_YEAR),
      api("/api/closing/checklist?start=" + sYm + "&end=" + eYm),
    ]);
    const isRep = Boolean(ME && ME.can && ME.can.manage_users);
    const canLock = Boolean(ME && ["대표", "임원", "경리"].includes(ME.role));
    const curY = new Date().getFullYear();
    const yrOpts = [curY + 1, curY, curY - 1, curY - 2].map((y) => "<option value=" + y + (y === RPT_YEAR ? " selected" : "") + ">" + y + "년</option>").join("");
    const qOpts = [["ALL", "연간 (1~12월)"], ["Q1", "1기 예정 (1~3월)"], ["Q2", "1기 확정 (4~6월)"], ["Q3", "2기 예정 (7~9월)"], ["Q4", "2기 확정 (10~12월)"]]
      .map(([k, v]) => "<option value='" + k + "'" + (k === RPT_Q ? " selected" : "") + ">" + v + "</option>").join("");
    const ctrl = "<div style='margin-bottom:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center'>"
      + "<b>대상 기간</b> <select id=rptYr onchange='r3RptChange()'>" + yrOpts + "</select>"
      + "<select id=rptQ onchange='r3RptChange()'>" + qOpts + "</select>"
      + "<button class=act onclick='r3DlFullPkg()'>📦 세무사 자료 ZIP 내려받기 (" + esc(sYm) + "~" + esc(eYm) + " · 영수증 포함)</button>"
      + (canLock ? "<button class=act onclick='r3LockRange()'>🔒 이 기간 마감 잠금</button>" : "")
      + "</div><div id=clsMsg></div>";

    const pnlHtml = "<h4>" + esc(p.period.join(" ~ ")) + " 손익 요약</h4>"
      + "<div class=card>임대료·관리비<br><b>" + won((p.revenue["임대료"] || 0) + (p.revenue["관리비"] || 0)) + "</b></div>"
      + "<div class=card>임대 외 매출<br><b>" + won(p.revenue["임대 외 매출"] || 0) + "</b></div>"
      + "<div class=card>총 수익<br><b>" + won(p.revenue["계"]) + "</b></div>"
      + "<div class=card>총 비용(상각 포함)<br><b>" + won(p.total_expenses) + "</b></div>"
      + "<div class=card>영업이익<br><b>" + won(p.operating_profit) + "</b></div>"
      + "<p class=note>" + p.notes.map(esc).join(" · ") + "</p>";

    const vqTbl = "<h4>🏛️ " + RPT_YEAR + "년 법인 4분기 부가세 요약 (임대 + 임대 외 매출 + 간주임대료)</h4>"
      + "<table><tr><th>분기 (신고기한)</th><th>과세비율</th><th>임대·기타 매출세액</th><th>간주임대료 세액</th><th>공제 매입세액</th><th>예상 납부세액</th></tr>"
      + (vq.quarters || []).map((q) => "<tr><td><b>" + esc(q.label) + "</b> <span class=note>(" + esc(q.due_date) + ")</span></td><td class=n>"
        + q.taxable_ratio_pct + "%</td><td class=n>" + won((q.output_vat_rent || 0) + (q.output_vat_other || 0)) + "</td><td class=n>"
        + won(q.output_vat_deemed || 0) + "</td><td class=n>" + won(q.input_vat_deductible || 0) + "</td><td class=n><b>" + won(q.net_vat_payable || 0) + "</b></td></tr>").join("") + "</table>";

    const chkTbl = "<h4>✅ 세무사 전달 전 마감 체크리스트 (" + esc(sYm) + " ~ " + esc(eYm) + ")</h4>"
      + "<table><tr><th>점검 항목</th><th>건수</th><th>상태</th><th>안내</th></tr>"
      + (chk.checks || []).map((c) => "<tr><td>" + esc(c.label) + "</td><td class=n>" + c.count + "건</td><td><b class=" + (c.ok ? "ok" : "warn") + ">"
        + (c.ok ? "정상" : "확인 필요") + "</b></td><td class=note>" + esc(c.hint) + "</td></tr>").join("") + "</table>";

    const lockBadges = "<h4>🔒 월별 마감 잠금 상태</h4><div>"
      + (chk.months || []).map((m) => "<span class=card style='min-width:110px;padding:8px 10px'><b>" + esc(m.ym) + "</b><br>"
        + (m.locked ? "<span class=ok>🔒 마감됨</span>" + (m.locked_by ? "<br><span class=note>" + esc(m.locked_by) + "</span>" : "")
          + (isRep ? "<br><button class=act onclick=\"r3UnlockMonth('" + esc(m.ym) + "')\">해제</button>" : "")
          : "<span class=note>열림(수정 가능)</span>") + "</span>").join("") + "</div>";

    const agingHtml = "<h4>미수금 연령</h4>" + tbl([["구간", (r) => r[0]], ["금액", (r) => r[1], 1]], Object.entries(a.buckets));
    return ctrl + pnlHtml + vqTbl + chkTbl + lockBadges + agingHtml;
  };

  // 상단 탭 순서를 업무 흐름에 맞게 정리
  const ORDER = ["대시보드", "입력", "자료 가져오기", "청구·수납", "기타매출", "보증금", "세금계산서", "지출", "결재", "자산", "보고", "지배구조", "내 비밀번호", "사용자 관리", "감사 로그"];
  const snap = { ...SCREENS };
  Object.keys(SCREENS).forEach((k) => { delete SCREENS[k]; });
  ORDER.forEach((k) => { if (snap[k]) SCREENS[k] = snap[k]; });
  Object.keys(snap).forEach((k) => { if (!SCREENS[k]) SCREENS[k] = snap[k]; });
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
        .then(() => open("지출").then(enhanceMainDom), async (e) => { await open("지출"); enhanceMainDom(); r3CorpToast(e, "bad"); });
    }
    const back = sessionStorage.getItem(SCREEN);
    if (back && ME && !ME.must_change) { sessionStorage.removeItem(SCREEN); name = back; }
    const main = document.getElementById("main");
    if (main) main.innerHTML = '<div class="r3-loading"><span class="r3-spinner"></span><span>불러오는 중...</span></div>';
    return Promise.resolve(open(name, forced)).then((res) => { enhanceMainDom(); return res; });
  };
})();
