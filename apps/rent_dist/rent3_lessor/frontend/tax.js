/* apps/rent_dist/rent3_lessor/frontend/tax.js — 세무(세금계산서·경비/면세·부가세·종소세), 대상 호실, 가맹비 증빙, 관리비 산출근거. */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const {
    APP_ID, elTabContent, state: S,
    fmtWon, $m, downloadWithAuth, openModal, closeModal,
  } = L;

  // 세무의 한 화면(예: 세금계산서)으로 곧장 간다. 메뉴·창에서 쓴다.
  function goTaxView(view) {
    S.taxView = view; S.taxMonth = 0;
    L.switchTab("tax");
    window.scrollTo(0, 0);
  }

  // 💳 가맹비 납부·세금계산서 내역과 종합소득세 증빙(CSV·인쇄). 발행된 세금계산서는 장부 경비로 자동 등록되어 세무 화면에도 들어간다.
  async function showFeeEvidenceModal(year) {
    const yr = year || Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
    const r = await Bass.api(APP_ID, `/franchise-fees?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}`);
    const E = Bass.escapeHtml, ev = r.evidence || {}, t = ev.totals || {}, pl = r.platform || {};
    const row = (f) => `<div style="padding:7px 0;border-bottom:1px solid var(--border);font-size:13px;line-height:1.6;">
        <strong>${E(f.billing_month)}</strong> · ${fmtWon(f.total_amount)} <span class="bass-muted">(공급가 ${fmtWon(f.supply_amount)} + 부가세 ${fmtWon(f.vat_amount)})</span><br>
        <span class="bass-badge ${f.status === "PAID" ? "bass-badge--ok" : "bass-badge--warn"}">${E(f.state_label)}</span>
        <span class="bass-badge ${f.invoice_status === "ISSUED" ? "bass-badge--ok" : ""}">🧾 ${E(f.invoice_label)}</span>
        ${f.status === "NOTICED" ? ` <span class="bass-muted">납부 기한 ${E(f.due_date)}</span>` : ""}${f.paid_at ? ` <span class="bass-muted">입금 ${E(f.paid_at)}</span>` : ""}
        ${f.invoice_nts_no ? `<br><span class="bass-muted">승인번호</span> <code>${E(f.invoice_nts_no)}</code> <span class="bass-muted">작성일 ${E(f.invoice_issue_date)}</span>` : ""}</div>`;
    const body = openModal("💳 가맹비 납부 · 세금계산서 · 종합소득세 증빙", `
      <div style="font-size:13px;line-height:1.7;margin-bottom:8px;">월 가맹비 <strong>${fmtWon(r.monthly_fee)}</strong>(부가세 포함) · 공급자 ${E(pl.name || "")} ${E(pl.business_number || "")}<br>
        <span class="bass-muted">입금이 확인되면 전자세금계산서가 발급되고, 발급된 건은 <strong>장부의 경비(증빙: 세금계산서)</strong>로 자동 등록되어 부가세 매입세액·종합소득세 경비에 들어갑니다.</span></div>
      ${(r.fees || []).map(row).join("") || '<div class="bass-muted">청구 내역이 없습니다.</div>'}
      <div class="bass-card" style="margin-top:12px;padding:10px 12px;">
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;align-items:center;">
          <strong>${yr}년 종합소득세 증빙</strong>
          <select id="feeYear" class="bass-select" style="min-height:44px;">${[yr + 1, yr, yr - 1, yr - 2].map((y) => `<option value="${y}" ${y === yr ? "selected" : ""}>${y}년</option>`).join("")}</select>
        </div>
        <div style="font-size:13.5px;line-height:1.8;margin-top:6px;">세금계산서 발행분 <strong>${t.count_issued || 0}건 · ${fmtWon(t.issued_total)}</strong> (공급가 ${fmtWon(t.issued_supply)} + 부가세 ${fmtWon(t.issued_vat)})<br>
          ${t.count_pending ? `<span style="color:var(--warn);font-weight:700;">발행 대기 ${t.count_pending}건 · ${fmtWon(t.pending_total)}</span> <span class="bass-muted">— 세금계산서가 발급되기 전에는 증빙이 아닙니다.</span>` : `<span class="bass-muted">발행 대기 없음</span>`}</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button id="feeCsvDl" type="button" class="bass-btn bass-btn--dl" style="min-height:46px;">📥 증빙 CSV 내려받기</button>
          <button id="feePrint" type="button" class="bass-btn" style="min-height:46px;">🖨️ 인쇄 / PDF 저장</button>
        </div>
        <div class="bass-muted" style="font-size:12px;margin-top:6px;">종합소득세 신고 때 CSV(또는 인쇄본)와 홈택스의 전자세금계산서 조회 내역을 함께 보관하세요. 세무 ▸ 경비·면세 자료에도 같은 금액이 들어 있습니다.</div>
      </div>`);
    body.querySelector("#feeYear").addEventListener("change", (e) => showFeeEvidenceModal(Number(e.target.value)).catch(Bass.showError));
    body.querySelector("#feeCsvDl").addEventListener("click", () => downloadWithAuth(`/franchise-fees/export-csv?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}`, `franchise_fee_evidence_${yr}.csv`));
    body.querySelector("#feePrint").addEventListener("click", () => window.print());
  }

  // 🧮 관리비 산출근거: 연간 공용 비용 항목별 합계 ÷ 종합소득세 적용 호실 수 = 호실당 금액
  async function showMgmtFeeModal(year) {
    const yr = Number(year) || Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
    const d = await Bass.api(APP_ID, `/mgmt-fee/basis?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}`);
    const E = Bass.escapeHtml;
    const cats = d.items || [];
    const evDefault = (c) => (c === "depreciation" ? "NONE" : "TAX_INVOICE");
    const rowsHtml = cats.map((i) => `<label class="mf-row"><input type="checkbox" class="mf-chk" data-cat="${E(i.category)}" ${i.included ? "checked" : ""}>
      <span class="mf-lbl">${E(i.label)}</span><span class="mf-cnt">${i.count ? i.count + "건" : "-"}</span><strong class="mf-amt" data-amt="${i.amount}">${fmtWon(i.amount)}</strong></label>`).join("");
    const yrs = [yr - 2, yr - 1, yr, yr + 1].filter((y) => y > 2000);
    const body = openModal(`🧮 ${E(d.year)}년 관리비 산출근거`, `
      <div class="bass-row" style="gap:8px;margin-bottom:6px;"><label class="r3-fld" style="flex:1;">기준 연도<select id="mfYear" class="bass-select">${yrs.map((y) => `<option value="${y}" ${y === d.year ? "selected" : ""}>${y}년</option>`).join("")}</select></label></div>
      <div style="font-size:12.5px;margin-bottom:6px;padding:6px 10px;border-radius:8px;background:#fef9c3;color:#713f12;">📌 이 산출 결과는 호실별 관리비 청구·수납에 반영되지 않습니다(계약서에 적힌 월세·관리비 금액을 그대로 따름). 여기서 등록한 항목은 세무 경비(종소세·부가세)에 자동으로 포함됩니다.</div>
      <div class="bass-muted" style="font-size:12.5px;margin-bottom:4px;">체크한 항목만 합계에 넣습니다. 금액은 세무의 경비(지출) 등록에서 가져옵니다.</div>
      <div>${rowsHtml}</div>
      <div class="mf-sum" id="mfSum"></div>
      <div class="bass-muted" style="font-size:12.5px;">${E(d.note || "")}</div>
      <details style="margin-top:10px;"><summary style="font-weight:700;cursor:pointer;">➕ 항목 금액 추가</summary>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">항목<select id="mfCat" class="bass-select">${cats.map((i) => `<option value="${E(i.category)}">${E(i.label)}</option>`).join("")}</select></label>
          <label class="r3-fld">날짜<input id="mfDate" class="bass-input" type="date" value="${E(S.dash.today || "")}"></label>
          <label class="r3-fld">금액(원)<input id="mfAmt" class="bass-input" type="number" inputmode="numeric" placeholder="예: 1200000"></label>
          <label class="r3-fld">증빙<select id="mfEv" class="bass-select"><option value="TAX_INVOICE">세금계산서</option><option value="CARD">카드·현금영수증</option><option value="NONE">증빙 없음(감가상각 등)</option></select></label>
        </div>
        <label class="r3-fld" style="margin-top:6px;">내용(메모)<input id="mfTitle" class="bass-input" type="text" placeholder="예: 5월 엘리베이터 점검"></label>
        <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:13px;"><input id="mfTax" type="checkbox" checked> 세무 경비(종소세·부가세)에 포함 <span class="bass-muted">— 기본 켜짐(감가상각비만 꺼짐) · 끄면 이 화면의 참고용으로만 저장</span></label>
        <button id="mfAdd" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:44px;margin-top:8px;">저장</button>
      </details>`);
    const sumEl = body.querySelector("#mfSum");
    const recalc = () => {
      let total = 0;
      body.querySelectorAll(".mf-row").forEach((row) => { if (row.querySelector(".mf-chk").checked) total += Number(row.querySelector(".mf-amt").dataset.amt || 0); });
      const n = d.room_count || 0;
      const py = n ? Math.round(total / n) : 0;
      const pm = Math.round(py / 12);
      sumEl.innerHTML = `포함 항목 합계 <strong>${fmtWon(total)}</strong><br>
        ÷ 종합소득세 적용 호실 <strong>${n}실</strong>${d.tax_rooms_configured ? "" : ` <span class="bass-muted">(호실을 따로 정하지 않아 전체 ${d.all_room_count}실 기준)</span>`}<br>
        = 호실당 연 <span class="mf-big">${fmtWon(py)}</span> · 월 <span class="mf-big">${fmtWon(pm)}</span><br>
        <span class="bass-muted" style="font-size:12.5px;">지금 청구 중인 관리비 평균: 월 ${fmtWon(d.charged_fee_avg)} ${pm > 0 ? (d.charged_fee_avg >= pm ? "(산출액 이상)" : `(산출액보다 ${fmtWon(pm - d.charged_fee_avg)} 적음)`) : ""}</span>`;
    };
    body.querySelectorAll(".mf-chk").forEach((c) => c.addEventListener("change", recalc));
    recalc();
    body.querySelector("#mfYear").addEventListener("change", (e) => showMgmtFeeModal(e.target.value).catch(Bass.showError));
    const syncTaxDefault = () => { const c = body.querySelector("#mfCat").value; body.querySelector("#mfTax").checked = c !== "depreciation"; body.querySelector("#mfEv").value = evDefault(c); };
    body.querySelector("#mfCat").addEventListener("change", syncTaxDefault);
    syncTaxDefault();
    body.querySelector("#mfAdd").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const amount = Number(body.querySelector("#mfAmt").value || 0);
        if (!(amount > 0)) { Bass.updateAppAlert("warning", "금액을 입력해 주세요."); return; }
        const cat = body.querySelector("#mfCat").value;
        const label = (cats.find((i) => i.category === cat) || {}).label || cat;
        const res = await Bass.api(APP_ID, "/outlays", { method: "POST", body: {
          branch: S.currentBranch, category: cat, title: body.querySelector("#mfTitle").value.trim() || label, amount,
          expense_date: body.querySelector("#mfDate").value || undefined, evidence_type: body.querySelector("#mfEv").value, reference_only: !body.querySelector("#mfTax").checked } });
        Bass.updateAppAlert("success", res.message);
        await showMgmtFeeModal(d.year);
      });
    });
  }

  // ── 더보기 ▸ 부가세 · 종소세 · 경비: 연도별 자료, 세금계산서 대장 & 홈택스 CSV, 면세 사업장현황신고, 경비 지출 ──
  async function renderTaxTab(useCache) {
    if (!useCache || !S.taxCache) elTabContent.innerHTML = '<div class="bass-muted" style="padding:14px;">불러오는 중...</div>';
    const yr = S.taxYear || Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
    const moParam = S.taxMonth > 0 ? `&month=${S.taxMonth}` : "";
    let d;
    const cacheKey = `${S.currentBranch}|${yr}|${S.taxMonth}`;
    if (useCache && S.taxCache && S.taxCache.key === cacheKey) {
      d = S.taxCache.d;
    } else {
      try {
        d = await Bass.api(APP_ID, `/tax/summary?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}${moParam}`);
      } catch (e) { Bass.showError(e); return; }
      S.taxCache = { key: cacheKey, d };
    }
    if (S.currentTab !== "tax") return;
    S.taxYear = d.year;
    const fin = d.summary || {};
    const bCfg = d.building_tax_config || {};
    const invReg = d.tax_invoice_register || {};
    const exemptRep = d.exempt_housing_report || {};
    const exemptRooms = exemptRep.rooms || [];
    const exemptTotals = exemptRep.totals || { room_count: 0, deposit_total: 0, annual_rent_total: 0 };
    const vatRoomsList = bCfg.vat_rooms || fin.vat_rooms || [];
    const incRoomsList = bCfg.income_tax_rooms || fin.income_tax_rooms || [];
    const vatRoomBreakdown = fin.vat_room_breakdown || [];
    const vatPayRows = fin.vat_payment_rows || [];
    const incRoomBreakdown = fin.income_tax_room_breakdown || [];
    const incPayRows = fin.income_tax_payment_rows || [];
    const stickyTh = 'style="position:sticky;top:0;background:var(--surface, #1e293b);z-index:1;"';
    const scrollBox5 = 'style="max-height:215px;overflow-y:auto;overflow-x:auto;border:1px solid var(--border, rgba(148,163,184,0.22));border-radius:8px;"';
    const invoices = invReg.invoices || [];
    const invTotals = invReg.totals || { count: 0, supply_amount: 0, tax_amount: 0, total_amount: 0, ready_for_export_count: 0, issued_count: 0, incomplete_count: 0 };
    const supInfo = invReg.supplier || {};
    const cats = d.expense_categories || {};
    const years = [d.year + 1, d.year, d.year - 1, d.year - 2].filter((v, i, a) => a.indexOf(v) === i && v <= Number((S.dash.today || "").slice(0, 4)) + 1);
    const inputVatTotal = fin.input_vat_deductible || 0;
    const rawInputVatTotal = fin.raw_input_vat_total || 0;
    const ratioPct = fin.taxable_supply_ratio_pct ?? 100;
    const disclaimerText = d.tax_disclaimer || fin.tax_disclaimer || "⚠️ 참고용 추정치입니다. 실제 신고 전 반드시 세무사·홈택스에서 확인하세요.";

    const statusBadge = (inv) => {
      if (inv.status === "ISSUED") return `<span class="bass-badge bass-badge--ok">발행완료${inv.nts_confirm_no ? ` (${Bass.escapeHtml(inv.nts_confirm_no)})` : ""}</span>`;
      if (inv.status === "MODIFIED") return `<span class="bass-badge bass-badge--info">수정발행${inv.nts_confirm_no ? ` (${Bass.escapeHtml(inv.nts_confirm_no)})` : ""}</span>`;
      if (inv.status === "CANCELLED") return `<span class="bass-badge bass-badge--err">발행취소</span>`;
      if (!inv.ready_for_hometax) return `<span class="bass-badge bass-badge--warn">⚠️ 미비(내보내기 제외): ${Bass.escapeHtml((inv.missing_fields || []).join(", "))}</span>`;
      return `<span class="bass-badge bass-badge--info">✅ 발급가능(미발행)</span>`;
    };

    const isSimple = S.taxSimple !== undefined
      ? Boolean(S.taxSimple)
      : (window.localStorage.getItem("r3_tax_simple") !== "0");
    S.taxSimple = isSimple;
    const openAttr = isSimple ? "" : " open";
    const allOutlays = d.outlays || [];
    const withReceiptCnt = allOutlays.filter((o) => o.receipt_files && o.receipt_files.length).length;
    const missingReceiptCnt = Math.max(0, allOutlays.length - withReceiptCnt);
    const missingOnly = Boolean(S.outlayMissingOnly) && missingReceiptCnt > 0;
    const shownOutlays = missingOnly ? allOutlays.filter((o) => !(o.receipt_files && o.receipt_files.length)) : allOutlays;

    const quickSummaryCard = `
      <section id="taxQuickSummary" class="bass-card" style="padding:12px;margin-bottom:10px;border:1.5px solid #cbd5e1;background:linear-gradient(180deg,#f8fafc,#ffffff);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15px;">🧾 세무 요약</strong>
            <select id="taxYearSel" class="bass-select" aria-label="귀속연도" style="width:auto;min-height:38px;font-size:14px;font-weight:700;">${years.map((y) => `<option value="${y}" ${y === d.year ? "selected" : ""}>${y}년</option>`).join("")}</select>
          </div>
          <button id="btnTaxSimpleToggle" type="button" class="bass-btn bass-btn--sm" style="min-height:38px;font-size:12.5px;border:1.5px solid ${isSimple ? "#93c5fd" : "#cbd5e1"};background:${isSimple ? "#eff6ff" : "#fff"};color:${isSimple ? "#1d4ed8" : "#334155"};font-weight:700;">
            ${isSimple ? "✨ 간편 보기 중 · 상세 펼치기" : "🔎 상세 보기 중 · 간편하게 접기"}
          </button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:10px;">
          <div style="padding:9px 10px;border-radius:10px;background:#fff;border:1px solid #e2e8f0;">
            <div class="bass-muted" style="font-size:12px;">연간 수입 (공급가)</div>
            <strong style="font-size:15px;color:#0f172a;">${fmtWon(fin.gross_revenue)}</strong>
            <div class="bass-muted" style="font-size:12px;">수납 ${fin.payment_count || 0}건</div>
          </div>
          <div style="padding:9px 10px;border-radius:10px;background:#fff;border:1px solid #e2e8f0;">
            <div class="bass-muted" style="font-size:12px;">연간 경비</div>
            <strong style="font-size:15px;color:#0f172a;">${fmtWon(fin.total_operating_expense)}</strong>
            <div class="bass-muted" style="font-size:12px;">지출 ${allOutlays.length}건</div>
          </div>
          <button type="button" id="btnQuickMissingEv" class="bass-btn" style="display:flex;flex-direction:column;align-items:flex-start;justify-content:center;padding:9px 10px;border-radius:10px;text-align:left;border:1.5px solid ${missingReceiptCnt > 0 ? "#f59e0b" : "#bbf7d0"};background:${missingReceiptCnt > 0 ? "#fffbeb" : "#f0fdf4"};">
            <span class="bass-muted" style="font-size:12px;">영수증 증빙</span>
            <strong style="font-size:15px;color:${missingReceiptCnt > 0 ? "#b45309" : "#15803d"};">${withReceiptCnt}/${allOutlays.length}건</strong>
            <span style="font-size:12px;color:${missingReceiptCnt > 0 ? "#b45309" : "#15803d"};font-weight:700;">${missingReceiptCnt > 0 ? `⚠️ 미첨부 ${missingReceiptCnt}건 →` : "모두 첨부 ✓"}</span>
          </button>
        </div>
        <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
          <button id="btnQuickTaxCsv" type="button" class="bass-btn bass-btn--sm bass-btn--dl" style="min-height:40px;">📦 세무사 전달 CSV</button>
          ${invoices.length ? `<button id="btnQuickHometaxCsv" type="button" class="bass-btn bass-btn--sm bass-btn--dl" style="min-height:40px;">📑 세금계산서 CSV</button>` : ""}
          ${(!L.modOn || L.modOn("expenses_ai")) ? `<button id="btnQuickAddExpense" type="button" class="bass-btn bass-btn--sm" style="min-height:40px;">💸 지출·영수증 추가</button>` : ""}
          <button id="btnQuickTaxMatrix" type="button" class="bass-btn bass-btn--sm" style="min-height:40px;">📑 호실별 과세 설정</button>
          ${S.CORP_ON ? `<a class="bass-btn bass-btn--sm" href="/rent3_corp/" style="min-height:40px;text-decoration:none;display:inline-flex;align-items:center;">🏛️ 법인 패키지 ↗</a>` : ""}
        </div>
      </section>`;

    const monthRow = `<div class="bass-row" style="gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap;">
        <label class="r3-lbl" for="taxMonthSel" style="margin:0;white-space:nowrap;">발급 대상 월</label>
        <select id="taxMonthSel" class="bass-select" style="width:auto;font-size:16px;">
          <option value="0" ${S.taxMonth === 0 ? "selected" : ""}>전체 월 (연간)</option>
          ${[1,2,3,4,5,6,7,8,9,10,11,12].map((m) => `<option value="${m}" ${m === S.taxMonth ? "selected" : ""}>${m}월</option>`).join("")}
        </select>
        <button id="btnDlHometaxCsv" class="bass-btn bass-btn--sm bass-btn--dl" type="button">📥 홈택스 세금계산서 일괄발급 CSV</button>
      </div>`;
    const incBtns = `<div class="bass-row" style="gap:8px;margin-bottom:10px;"><button id="btnDlTaxCsv" class="bass-btn bass-btn--sm bass-btn--dl" type="button">📥 종소세 명세서 CSV</button></div>`;
    const exeBtns = `<div class="bass-row" style="gap:8px;margin-bottom:10px;"><button id="btnDlExemptCsv" class="bass-btn bass-btn--sm bass-btn--dl" type="button">📥 면세 사업장현황신고 CSV</button></div>`;
    const invPendingCnt = Number(invTotals.ready_for_export_count || 0) + Number(invTotals.incomplete_count || 0);
    const TAX_VIEWS = [
      ["expense", missingReceiptCnt > 0 ? `경비·증빙 (${missingReceiptCnt})` : "경비·증빙"],
      ["invoice", invPendingCnt > 0 ? `세금계산서 (${invPendingCnt})` : "세금계산서"],
      ["vat", "부가세"],
      ["income", "종소세"],
    ];
    const taxBody = {
      income: incBtns + `      <div class="bass-card" style="margin-bottom:12px;">
        <h3 style="margin:0 0 6px;">🧮 종합소득세 요약 (${d.year}년)</h3>
        ${(() => {
          const compAll = fin.comprehensive_combined_estimate || {};
          const compComm = fin.commercial_comprehensive_estimate || {};
          return `<div style="font-size:14px;line-height:1.8;margin-bottom:6px;">
            수입 <strong>${fmtWon(fin.gross_revenue)}</strong> − 경비 <strong>${fmtWon(fin.total_operating_expense)}</strong> = 순임대소득(NOI) <strong style="color:var(--primary-2);">${fmtWon(fin.noi)}</strong><br>
            예상 종합소득세(지방세 포함) <strong style="color:var(--primary-2);">${fmtWon(compAll.total_tax_inc_local || 0)}</strong> <span class="bass-muted" style="font-size:12px;">(${Bass.escapeHtml(compAll.bracket_label || "-")} · 단독 기준 참고치)</span>
          </div>
          <details${openAttr} style="margin-top:4px;">
            <summary style="cursor:pointer;font-size:13px;font-weight:700;padding:4px 0;">▸ 주택·상가 구분 및 세액 산출 근거 보기</summary>
            <div style="font-size:13px;line-height:1.8;margin-top:6px;">
            • 연간 총수입금액(부가세 제외 공급가액) <strong>${fmtWon(fin.gross_revenue)}</strong>
              <span class="bass-muted" style="font-size:12px;">(부가세 포함 총수납액 ${fmtWon(fin.gross_receipts_inc_vat ?? fin.gross_revenue)} 중 부가세 예수금 ${fmtWon(fin.vat_collected || 0)} 제외 · 수납 ${fin.payment_count || 0}건)</span><br>
            ${d.co_owner_tax_split ? `<div style="margin:6px 0;padding:8px 10px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:12.5px;">
              <strong>👫 공동명의 지분별 종합소득세 분배 (${(d.co_owner_tax_split.owners || []).map((o) => `${Bass.escapeHtml(o.name)} ${o.share_pct}%`).join(" · ")})</strong><br>
              ${(d.co_owner_tax_split.owners || []).map((o) => `• ${Bass.escapeHtml(o.name)} (${o.share_pct}%): 순소득 ${fmtWon(o.noi)} → 예상 종소세 <strong>${fmtWon(o.estimated_tax)}</strong> (${Bass.escapeHtml(o.bracket_label)})`).join("<br>")}
              <br>단독 합산 대비 예상 절세액: <strong style="color:#15803d;">${fmtWon(d.co_owner_tax_split.estimated_tax_saving || 0)}</strong>
            </div>` : ""}
            ${d.nonprofit_accounting ? `<div style="margin:6px 0;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;">
              <strong>⛪ 비영리 · 종중 수익사업 회계 분리 (고유번호증 ${Bass.escapeHtml(d.nonprofit_accounting.unique_no || "미입력")})</strong><br>
              • 임대 수익사업 소득 <strong>${fmtWon(d.nonprofit_accounting.profit_income)}</strong> − 고유목적사업준비금(${d.nonprofit_accounting.reserve_rate_pct}% 참고) <strong>${fmtWon(d.nonprofit_accounting.reserve_estimate)}</strong> → 과세표준 <strong>${fmtWon(d.nonprofit_accounting.taxable_base_estimate)}</strong> · 예상 법인세 <strong>${fmtWon(d.nonprofit_accounting.corp_tax_estimate)}</strong>
            </div>` : ""}
            ${fin.carryover_excluded_amount ? `• <span style="color:var(--warn, #f59e0b);font-size:12.5px;">장부이관 과거 누적 이월 수납분(<strong>${fmtWon(fin.carryover_excluded_amount)}</strong>, ${fin.carryover_excluded_count || 0}건)은 연간 수입 왜곡 방지를 위해 당해 수입에서 자동 제외되었습니다.</span><br>` : ""}
            • <strong>① 주택임대 수입 (주거용 면세 호실)</strong>: <strong>${fmtWon(fin.housing_revenue || 0)}</strong>
              ${fin.housing_separate_eligible
                ? `→ 연 2,000만 원 이하 분리과세(15.4%) 선택 가능: 일반(필요경비율 50%·공제 200만) 예상 <strong>${fmtWon(fin.housing_separate_tax_general || 0)}</strong> / 등록임대(60%·400만) 예상 <strong>${fmtWon(fin.housing_separate_tax_registered || 0)}</strong>${fin.has_registered_rental ? `<br><span id="housingRegSplit" style="display:inline-block;margin:4px 0 0 14px;padding:6px 10px;border-radius:8px;background:#eff6ff;border:1px solid #93c5fd;font-size:12.5px;line-height:1.6;">🏛️ <strong>이 건물 적용(호실 구분)</strong>: 등록 민간임대 호실 수입 <strong>${fmtWon(fin.housing_registered_revenue || 0)}</strong>(필요경비율 60%·공제 400만) + 미등록 호실 수입 <strong>${fmtWon(fin.housing_unregistered_revenue || 0)}</strong>(50%·200만) → 분리과세 예상 <strong>${fmtWon(fin.housing_separate_tax_mixed || 0)}</strong><br><span class="bass-muted">등록 혜택은 세무서 사업자등록 등 요건 충족이 전제이며, 혼재 시 공제 적용은 참고용 추정입니다. 신고 전 세무사 확인.</span></span>` : ""}`
                : `→ 연 2,000만 원 초과로 분리과세 대상 아님 (아래 <strong>종합과세 누진세율 구간</strong>으로 합산 산출)`}<br>
            • <strong>② 상가·사무실 임대 수입 (과세 호실)</strong>: <strong>${fmtWon(fin.commercial_revenue || 0)}</strong>
              → 분리과세 불가 · 실제 필요경비(안분 ${fmtWon(fin.commercial_expense_allocated || 0)}) 차감 후 순소득 <strong>${fmtWon(fin.commercial_noi || 0)}</strong>
              ${fin.housing_separate_eligible && (fin.commercial_noi || 0) > 0
                ? `(상가 단독 종합과세 추정: <strong>${fmtWon(compComm.total_tax_inc_local || 0)}</strong> · ${Bass.escapeHtml(compComm.bracket_label || "")})`
                : ""}<br>
            • 건물 전체 실제 필요경비 합계: <strong>${fmtWon(fin.total_operating_expense)}</strong> · 전체 순임대소득(NOI): <strong style="color:var(--primary-2);">${fmtWon(fin.noi)}</strong><br>
            • <strong>③ 종합소득세 누진세율 추정 (주택+상가 합산 순임대소득 ${fmtWon(compAll.net_income || 0)} · 기본공제 ${fmtWon(compAll.basic_deduction || 0)} 반영 과세표준 ${fmtWon(compAll.taxable_base || 0)})</strong>:<br>
              &nbsp;&nbsp;적용 구간: <strong>${Bass.escapeHtml(compAll.bracket_label || "-")}</strong> →
              산출세액 ${fmtWon(compAll.income_tax || 0)} + 지방소득세(10%) ${fmtWon(compAll.local_income_tax || 0)} =
              예상 종합소득세 합계 <strong style="color:var(--primary-2);">${fmtWon(compAll.total_tax_inc_local || 0)}</strong>
              <span class="bass-muted" style="font-size:12px;">(타 소득 미합산 단독 임대소득 기준 참고용 추정치)</span>
            </div>
          </details>`;
        })()}
        <details${openAttr} style="margin-top:8px;">
          <summary style="cursor:pointer;font-size:13px;font-weight:700;padding:4px 0;">📊 종합소득세 호실별 수입 산출내역 (${incRoomBreakdown.length}호실 · 5줄 스크롤)</summary>
          <div style="margin-top:6px;">
        ${incRoomBreakdown.length ? `<div ${scrollBox5}>
          <table class="bass-table" style="width:100%;font-size:12.5px;margin:0;">
            <thead ${stickyTh}>
              <tr><th>호실</th><th>임차인</th><th>수납건수</th><th>월세 합계</th><th>관리비 합계</th><th>종소세 수입(공급가액)</th><th>총수납액(VAT포함)</th></tr>
            </thead>
            <tbody>
              ${incRoomBreakdown.map((rb) => `
                <tr>
                  <td><strong>${Bass.escapeHtml(rb.room_no)}호</strong></td>
                  <td>${Bass.escapeHtml(rb.tenant_name || "-")}</td>
                  <td>${rb.count}건</td>
                  <td>${fmtWon(rb.rent_amount)}</td>
                  <td>${fmtWon(rb.maintenance_amount)}</td>
                  <td><strong>${fmtWon(rb.supply_amount)}</strong></td>
                  <td>${fmtWon(rb.total_amount)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>` : '<div class="bass-muted" style="font-size:12.5px;">종소세 대상 호실 수납 내역이 없습니다.</div>'}
          </div>
        </details>
        <details style="margin-top:8px;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700;">🔍 호실별 월세·관리비 건별 납부 상세내역 보기 (${incPayRows.length}건)</summary>
          <div ${scrollBox5} style="max-height:215px;overflow-y:auto;overflow-x:auto;margin-top:6px;border:1px solid var(--border, rgba(148,163,184,0.22));border-radius:8px;">
            <table class="bass-table" style="width:100%;font-size:12px;margin:0;">
              <thead ${stickyTh}>
                <tr><th>납부일</th><th>귀속월(약정)</th><th>호실</th><th>입금자</th><th>월세</th><th>관리비</th><th>종소세 수입(공급가액)</th><th>부가세</th><th>총수납액</th></tr>
              </thead>
              <tbody>
                ${incPayRows.map((pr) => `
                  <tr>
                    <td>${Bass.escapeHtml(pr.paid_date)}</td>
                    <td>${Bass.escapeHtml(pr.billing_month)}</td>
                    <td><strong>${Bass.escapeHtml(pr.room_no)}호</strong></td>
                    <td>${Bass.escapeHtml(pr.payer_name || "-")}</td>
                    <td>${fmtWon(pr.rent_amount)}</td>
                    <td>${fmtWon(pr.maintenance_amount)}</td>
                    <td><strong>${fmtWon(pr.supply_amount)}</strong></td>
                    <td>${fmtWon(pr.vat_amount)}</td>
                    <td>${fmtWon(pr.total_amount)}</td>
                  </tr>
                `).join("") || '<tr><td colspan="9" class="bass-muted">내역 없음</td></tr>'}
              </tbody>
            </table>
          </div>
        </details>
      </div>`,
      vat: (() => {
        const qList = d.vat_quarters || [];
        const deemed = d.deemed_rent_summary || {};
        const deemedRows = deemed.rows || [];
        const isCorp = bCfg.taxpayer_type === "CORPORATION" || S.CORP_ON;
        const qTable = qList.length ? `
          <div style="overflow-x:auto;border:1px solid var(--border, rgba(148,163,184,0.22));border-radius:8px;margin-top:6px;">
            <table class="bass-table" style="width:100%;font-size:12.5px;margin:0;">
              <thead ${stickyTh}>
                <tr><th>분기 (신고기한)</th><th>과세 공급가액</th><th>매출세액</th><th>공제 매입세액</th><th>예상 납부세액</th><th>간주임대료 세액(참고)</th></tr>
              </thead>
              <tbody>
                ${qList.map((q, qi) => {
                  const dq = (deemed.quarters || [])[qi] || { vat: 0 };
                  const due = ["4/25", "7/25", "10/25", "익년 1/25"][qi] || "";
                  return `<tr>
                    <td><strong>${Bass.escapeHtml(q.label)}</strong> <span class="bass-muted" style="font-size:12px;">(${due})</span></td>
                    <td>${fmtWon(q.supply)}</td>
                    <td>${fmtWon(q.output_vat ?? q.vat)}</td>
                    <td>${fmtWon(q.input_vat || 0)}</td>
                    <td><strong style="color:var(--primary-2);">${fmtWon(q.net_vat_payable ?? q.vat)}</strong></td>
                    <td>${fmtWon(dq.vat || 0)}</td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>` : "";
        const corpQuarterCard = qList.length ? (isCorp
          ? `<div class="bass-card" style="margin-bottom:12px;border-left:4px solid var(--primary, #2563eb);">
              <h3 style="margin:0 0 4px;">🏛️ 법인 분기별 부가가치세 요약 (${d.year}년)</h3>
              ${qTable}
            </div>`
          : `<details style="margin-bottom:12px;"><summary style="cursor:pointer;font-size:13px;font-weight:700;">🏛️ 분기별(1~4분기) 부가세 참고 집계 보기</summary>${qTable}</details>`) : "";
        const deemedCard = deemedRows.length ? `
          <details style="margin-top:8px;"${!isSimple && isCorp ? " open" : ""}>
            <summary style="cursor:pointer;font-size:13px;font-weight:700;">💰 상가·과세 호실 보증금 간주임대료 추정 (연간 세액 ${fmtWon(deemed.total_deemed_vat || 0)} · 이자율 ${deemed.rate_pct || 3.1}% 참고)</summary>
            <div class="bass-muted" style="font-size:12px;margin:4px 0;">${Bass.escapeHtml(deemed.note || "")}</div>
            <div ${scrollBox5}>
              <table class="bass-table" style="width:100%;font-size:12px;margin:0;">
                <thead ${stickyTh}><tr><th>호실</th><th>임차인</th><th>보증금</th><th>보유기간(일)</th><th>연 간주임대료</th><th>간주 부가세(10%)</th></tr></thead>
                <tbody>${deemedRows.map((r) => `<tr><td><strong>${Bass.escapeHtml(r.room_no)}호</strong></td><td>${Bass.escapeHtml(r.tenant_name || "-")}</td><td>${fmtWon(r.deposit)}</td><td>${Bass.escapeHtml(r.period)} (${r.days}일)</td><td>${fmtWon(r.deemed_supply)}</td><td><strong>${fmtWon(r.deemed_vat)}</strong></td></tr>`).join("")}</tbody>
              </table>
            </div>
          </details>` : "";
        return `      <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <span class="bass-muted" style="font-size:13px;">부가세 대상 ${vatRoomsList.length}개 호실 · 종소세 대상 ${incRoomsList.length}개 호실</span>
        <button id="btnGoBldgTax" class="bass-btn bass-btn--sm" type="button">📑 대상 호실 설정 →</button>
      </div>` + corpQuarterCard + `      <div class="bass-card" style="margin-bottom:12px;">
        <h3 style="margin:0 0 6px;">🧾 부가가치세 요약 (${d.year}년)</h3>
        ${(d.vat_periods || []).map((p) => `<div style="font-size:13.5px;line-height:1.8;margin-bottom:4px;">
          <strong>${Bass.escapeHtml(p.label)}</strong> · 매출세액 <strong>${fmtWon(p.output_vat ?? p.vat)}</strong> − 공제 매입세액 <strong>${fmtWon(p.input_vat || 0)}</strong> =
          예상 납부세액 <strong style="color:var(--primary-2);">${fmtWon(p.net_vat_payable ?? p.vat)}</strong>
          ${p.non_deductible_expense ? `<span class="bass-muted" style="font-size:12px;">(불공제 ${fmtWon(p.non_deductible_expense)} 제외)</span>` : ""}
        </div>`).join("")}
        <details${openAttr} style="margin-top:6px;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700;">▸ 매입세액 안분계산·공제 기준 안내</summary>
          <div class="bass-muted" style="font-size:12px;margin-top:4px;line-height:1.6;">
            • 과세(상가·사무실)와 면세(주거)가 함께 있는 건물의 <strong>공통경비(엘리베이터·공용전기·청소 등) 매입세액은 과세공급비율(${ratioPct}%)로 안분</strong>하여 공제합니다 (원본 매입세액 ${fmtWon(rawInputVatTotal)} → 공제 가능 ${fmtWon(inputVatTotal)}).<br>
            • <strong>적격증빙(세금계산서·사업용카드·현금영수증) + 일반과세자 거래처</strong> 지출만 매입세액 공제되며, 간이과세자 영수증·면세(화재보험)·경조사비·주거전용 수리비는 매입세액에서 제외(종소세 경비로만 반영)됩니다.<br>
            • <strong>'부가세 포함' 계약</strong>의 수납은 받은 금액에서 부가세(1/11)를 떼어 집계합니다. 그 밖의 수납은 기록된 부가세만 집계합니다.
          </div>
        </details>
        ${deemedCard}
        <details${openAttr} style="margin-top:8px;">
          <summary style="cursor:pointer;font-size:13px;font-weight:700;">📊 부가세 호실별 산출내역 (${vatRoomBreakdown.length}호실 · 5줄 스크롤)</summary>
          <div style="margin-top:6px;">`;
      })() + `        ${vatRoomBreakdown.length ? `<div ${scrollBox5}>
          <table class="bass-table" style="width:100%;font-size:12.5px;margin:0;">
            <thead ${stickyTh}>
              <tr><th>호실</th><th>임차인</th><th>수납건수</th><th>1기 공급가액(세액)</th><th>2기 공급가액(세액)</th><th>연간 공급가액</th><th>연간 부가세(실수납)</th></tr>
            </thead>
            <tbody>
              ${vatRoomBreakdown.map((rb) => `
                <tr>
                  <td><strong>${Bass.escapeHtml(rb.room_no)}호</strong></td>
                  <td>${Bass.escapeHtml(rb.tenant_name || "-")}</td>
                  <td>${rb.count}건</td>
                  <td>${fmtWon(rb.h1_supply)} (${fmtWon(rb.h1_vat)})</td>
                  <td>${fmtWon(rb.h2_supply)} (${fmtWon(rb.h2_vat)})</td>
                  <td><strong>${fmtWon(rb.supply_amount)}</strong></td>
                  <td><strong>${fmtWon(rb.vat_amount)}</strong></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>` : '<div class="bass-muted" style="font-size:12.5px;">과세 호실 수납 내역이 없습니다.</div>'}
          </div>
        </details>
        <details style="margin-top:8px;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700;">🔍 과세 호실 건별 납부 상세내역 보기 (${vatPayRows.length}건)</summary>
          <div ${scrollBox5} style="max-height:215px;overflow-y:auto;overflow-x:auto;margin-top:6px;border:1px solid var(--border, rgba(148,163,184,0.22));border-radius:8px;">
            <table class="bass-table" style="width:100%;font-size:12px;margin:0;">
              <thead ${stickyTh}>
                <tr><th>납부일</th><th>귀속월(약정)</th><th>호실</th><th>입금자</th><th>월세</th><th>관리비</th><th>공급가액</th><th>부가세</th><th>합계</th></tr>
              </thead>
              <tbody>
                ${vatPayRows.map((pr) => `
                  <tr>
                    <td>${Bass.escapeHtml(pr.paid_date)}</td>
                    <td>${Bass.escapeHtml(pr.billing_month)}</td>
                    <td><strong>${Bass.escapeHtml(pr.room_no)}호</strong></td>
                    <td>${Bass.escapeHtml(pr.payer_name || "-")}</td>
                    <td>${fmtWon(pr.rent_amount)}</td>
                    <td>${fmtWon(pr.maintenance_amount)}</td>
                    <td>${fmtWon(pr.supply_amount)}</td>
                    <td>${fmtWon(pr.vat_amount)}</td>
                    <td><strong>${fmtWon(pr.total_amount)}</strong></td>
                  </tr>
                `).join("") || '<tr><td colspan="9" class="bass-muted">내역 없음</td></tr>'}
              </tbody>
            </table>
          </div>
        </details>
      </div>`,
      invoice: monthRow + `      <div class="bass-card" style="margin-bottom:12px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px;">
          <h3 style="margin:0;">📑 세금계산서 발급 리스트 (5줄 스크롤)</h3>
          <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
            ${invPendingCnt > 0 ? `<button id="btnBulkMarkIssued" class="bass-btn bass-btn--sm" type="button" style="min-height:40px;border:1.5px solid #2563eb;background:#eff6ff;color:#1d4ed8;font-weight:700;">✅ 오늘까지 일괄 발행완료 (${invPendingCnt}건)</button>` : ""}
            <button id="btnDlHometaxCsv2" class="bass-btn bass-btn--sm bass-btn--dl" type="button">📥 홈택스 일괄발급 포맷(CSV)</button>
          </div>
        </div>
        ${supInfo.supplier_ready === false ? `<div style="font-size:12.5px;color:var(--warn, #f59e0b);margin-bottom:6px;">⚠️ 공급자(임대인) 사업자등록번호(${Bass.escapeHtml(supInfo.business_number || "미입력")})를 확인해 주세요: ${Bass.escapeHtml((supInfo.supplier_issues || []).join(", "))}</div>` : ""}
        <div style="font-size:13.5px;margin-bottom:8px;">
          전체 <strong>${invTotals.count || 0}건</strong> (발급가능 <strong>${invTotals.ready_for_export_count || 0}건</strong> · 발행완료 <strong>${invTotals.issued_count || 0}건</strong> · 정보미비 <strong>${invTotals.incomplete_count || 0}건</strong>) ·
          합계 <strong>${fmtWon(invTotals.total_amount || 0)}</strong> <span class="bass-muted" style="font-size:12px;">(공급가 ${fmtWon(invTotals.supply_amount || 0)} + 세액 ${fmtWon(invTotals.tax_amount || 0)})</span>
        </div>
        <details${openAttr} style="margin-bottom:8px;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700;">▸ 발급 기준 · 정보 미비 보완 방법 보기</summary>
          <div class="bass-muted" style="font-size:12px;margin-top:4px;line-height:1.6;">
            • 월세 세금계산서는 입금 건별이 아니라 <strong>청구월(약정 지급일) 기준 호실당 월 1장</strong>으로 집계되며, 필수 정보(사업자번호 10자리·상호·대표자명·이메일)가 빠졌거나 이미 <strong>발행완료(ISSUED)</strong>인 건은 CSV 내보내기에서 자동 제외됩니다.<br>
            • 사업자번호가 없는 과세 호실은 아래에서 <strong>현금영수증</strong>을 기록할 수 있고, 사업자등록증 사진이 있으면 <strong>☰ 메뉴 ▸ 사업자등록증 촬영 ▸ 임차인용</strong>에서 자동으로 채울 수 있습니다.
          </div>
        </details>
        ${invoices.length ? `<div ${scrollBox5}>
          <table class="bass-table" style="width:100%;font-size:12.5px;margin:0;">
            <thead ${stickyTh}>
              <tr><th>귀속월(약정일)</th><th>호실 / 품목</th><th>사업자번호</th><th>상호 / 대표자</th><th>이메일</th><th>공급가액 / 세액</th><th>검증·발행상태</th><th>관리</th></tr>
            </thead>
            <tbody>
              ${invoices.map((inv, idx) => `
                <tr>
                  <td><strong>${Bass.escapeHtml(inv.billing_month)}</strong><br><span class="bass-muted" style="font-size:12.5px;">작성일 ${Bass.escapeHtml(inv.write_date)}</span></td>
                  <td><strong>${Bass.escapeHtml(inv.room_no)}호</strong><br><span class="bass-muted" style="font-size:12.5px;">${Bass.escapeHtml(inv.item_name || "")}</span></td>
                  <td>${Bass.escapeHtml(inv.buyer_business_number || "-")}${inv.buyer_biz_checksum_warning ? `<br><span style="color:var(--warn);font-size:12.5px;">${Bass.escapeHtml(inv.buyer_biz_checksum_warning)}</span>` : ""}</td>
                  <td>${Bass.escapeHtml(inv.buyer_company_name || "-")} (${Bass.escapeHtml(inv.buyer_ceo_name || "-")})</td>
                  <td>${Bass.escapeHtml(inv.buyer_email || "-")}</td>
                  <td>${fmtWon(inv.supply_amount)}<br><span class="bass-muted" style="font-size:12.5px;">세액 ${fmtWon(inv.tax_amount)}</span><br><span class="bass-badge ${inv.charge_type === "02" ? "bass-badge--warn" : "bass-badge--ok"}">${Bass.escapeHtml(inv.charge_type_label || (inv.charge_type === "02" ? "청구(02)" : "영수(01)"))}</span></td>
                  <td>${statusBadge(inv)}</td>
                  <td><button type="button" class="bass-btn bass-btn--sm bass-btn--primary btn-inv-card" data-idx="${idx}" style="min-height:44px;">${(inv.buyer_business_number_digits || "").length === 10 && inv.buyer_business_number_checksum_ok ? "📋 발급 정보·홈택스" : "💵 현금영수증 정보·홈택스"}</button><br><button type="button" class="bass-btn bass-btn--sm btn-inv-status" data-idx="${idx}" style="min-height:40px;margin-top:4px;">발행기록</button> <button type="button" class="bass-btn bass-btn--sm btn-inv-taxbiz" data-room="${Bass.escapeHtml(inv.room_no)}" style="min-height:40px;margin-top:4px;">⚙️ 정보수정</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>` : '<div class="bass-muted" style="font-size:13px;">해당 기간에 세금계산서 발급 대상 내역이 없습니다.</div>'}
      </div>`,
      expense: `      <div class="bass-card" style="margin-bottom:12px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <h3 style="margin:0;">📋 경비·증빙 내역 (${allOutlays.length}건) <span class="bass-muted" style="font-size:12px;">터치하여 수정·영수증 첨부 · 신규는 하단바 [💸 지출경비]</span></h3>
          <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
            ${missingReceiptCnt > 0 ? `<button id="btnFilterMissingEv" class="bass-btn bass-btn--sm${missingOnly ? " bass-btn--primary" : ""}" type="button" style="min-height:38px;border-color:#f59e0b;">${missingOnly ? `📎 미첨부만 보는 중 (${missingReceiptCnt}) · 전체` : `📎 증빙 미첨부만 보기 (${missingReceiptCnt})`}</button>` : ""}
            ${(!L.modOn || L.modOn("mgmt_fee_basis")) ? '<button id="btnMgmtFee" class="bass-btn bass-btn--sm" type="button" style="min-height:38px;">🧮 관리비 산출근거</button>' : ""}
          </div>
        </div>
        ${(fin.expenses_by_category || []).filter((c) => c.amount > 0).map((c) => `<span class="bass-badge bass-badge--info" style="margin:2px;">${Bass.escapeHtml(c.label)} ${fmtWon(c.amount)}</span>`).join("")}
        <div id="outlayList" style="margin-top:8px;">${shownOutlays.map((o) => {
          const hasRc = Boolean(o.receipt_files && o.receipt_files.length);
          return `
          <button type="button" class="outlay-row bass-btn" data-id="${o.id}" style="display:grid;grid-template-columns:78px 1fr auto;gap:6px;width:100%;text-align:left;margin-bottom:4px;font-size:13px;${hasRc ? "" : "border-left:3px solid #f59e0b;"}">
            <span>${Bass.escapeHtml(o.expense_date.slice(2).replace(/-/g, "."))}</span>
            <span>${Bass.escapeHtml(o.title)} ${hasRc ? `<span class="bass-badge bass-badge--ok" style="font-size:12px;">📎${o.receipt_files.length}</span>` : `<span class="bass-badge bass-badge--warn" style="font-size:12px;">증빙 미첨부</span>`}<br><span class="bass-muted" style="font-size:12.5px;">${Bass.escapeHtml(o.category_label)}${o.vendor ? " · " + Bass.escapeHtml(o.vendor) : ""} · ${o.is_vat_deductible === false ? "부가세 불공제(종소세 경비)" : `공제 매입세액 ${fmtWon(o.effective_input_vat ?? o.input_vat ?? 0)}`}</span></span>
            <strong>${fmtWon(o.amount)}</strong></button>`;
        }).join("") || '<div class="bass-muted">표시할 경비가 없습니다.</div>'}</div>
      </div>` + `      <details${openAttr} class="bass-card" style="margin-bottom:12px;padding:10px 12px;">
        <summary style="cursor:pointer;font-weight:800;font-size:13.5px;">🏠 주택임대(면세) 사업장현황신고 참고표 (${exemptTotals.room_count || 0}호실 · ${fmtWon(exemptTotals.annual_rent_total || 0)})</summary>
        <div style="margin-top:8px;">
          ${exeBtns}
          <div class="bass-row" style="justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;">
            <span class="bass-muted" style="font-size:12px;">면세 단독 개인사업자는 2월 10일 현황신고용, 겸영·법인은 부가세 신고서 면세수입 기재용 참고표입니다 (5줄 스크롤).</span>
            <button id="btnDlExemptCsv2" class="bass-btn bass-btn--sm bass-btn--dl" type="button">📥 사업장현황신고 CSV</button>
          </div>
          ${exemptRooms.length ? `<div ${scrollBox5}>
            <table class="bass-table" style="width:100%;font-size:12.5px;margin:0;">
              <thead ${stickyTh}>
                <tr><th>호실</th><th>임차인</th><th>임대기간</th><th>보증금</th><th>약정 월세</th><th>연간 월세수입</th><th>수납건수</th></tr>
              </thead>
              <tbody>
                ${exemptRooms.map((er) => `
                  <tr>
                    <td><strong>${Bass.escapeHtml(er.room_no)}호</strong></td>
                    <td>${Bass.escapeHtml(er.tenant_name || "-")}</td>
                    <td>${Bass.escapeHtml(er.move_in_date || "-")} ~ ${Bass.escapeHtml(er.expiry_date || "-")}</td>
                    <td>${fmtWon(er.deposit)}</td>
                    <td>${fmtWon(er.monthly_rent)}</td>
                    <td><strong>${fmtWon(er.annual_rent_revenue)}</strong></td>
                    <td>${er.payment_count}건</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>` : '<div class="bass-muted" style="font-size:12.5px;">면세 주거용 호실이 없습니다.</div>'}
        </div>
      </details>`,
    };
    if (!taxBody[S.taxView]) S.taxView = "expense";
    const viewRow = `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:10px;">${TAX_VIEWS.map(([v, label]) =>
      `<button type="button" class="bass-btn bass-btn--sm tax-view-btn${v === S.taxView ? " bass-btn--primary" : ""}" data-v="${v}" style="min-height:44px;padding:4px;">${label}</button>`).join("")}</div>`;
    elTabContent.innerHTML = `
      ${quickSummaryCard}
      <div id="corpSyncStrip" style="display:none;margin-bottom:10px;"></div>
      ${viewRow}
      ${taxBody[S.taxView]}
      <div class="bass-muted" style="margin-top:6px;padding:6px 10px;border-radius:8px;background:rgba(245,158,11,0.08);font-size:12px;">
        ${Bass.escapeHtml(disclaimerText)}
      </div>`;

    if (S.CORP_ON) {
      corpPolicy().then((pol) => {
        const strip = document.getElementById("corpSyncStrip");
        if (!strip || !pol || !pol.registered) return;
        const ss = pol.sync_summary;
        let badge = '<span class="r3-badge r3-badge-info">자동 연동 대기</span>';
        let info = "법인 화면을 열면 수납·지출이 자동 반영됩니다.";
        if (ss && ss.status === "OK") {
          badge = ss.reconciled
            ? '<span class="r3-badge r3-badge-ok">✅ 법인 장부 동기화 일치</span>'
            : `<span class="r3-badge r3-badge-warn">⚠️ 점검 필요 (${Number(ss.issues_count || 0)}건)</span>`;
          info = `최근 동기화 ${Bass.escapeHtml((ss.last_sync_at || "").replace("T", " "))}`;
        } else if (ss && ss.status === "ERROR") {
          badge = '<span class="r3-badge r3-badge-bad">❌ 동기화 확인 필요</span>';
          info = "법인 화면에서 다시 동기화를 눌러 주세요.";
        }
        strip.style.display = "";
        strip.innerHTML = `<div class="r3-sync-bar" style="margin:0;">
          <div class="r3-sync-bar-meta"><strong>🏛️ 법인 장부 연동</strong> ${badge} <span class="bass-muted">${info}</span></div>
          <a class="bass-btn bass-btn--sm" href="/rent3_corp/" style="min-height:36px;text-decoration:none;display:inline-flex;align-items:center;">🏛️ 법인 화면 열기 ↗</a>
        </div>`;
      }).catch(() => {});
    }

    const on = (id, ev, fn2) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn2); };
    on("taxYearSel", "change", (e) => { S.taxYear = Number(e.target.value); renderTaxTab(); });
    on("taxMonthSel", "change", (e) => { S.taxMonth = Number(e.target.value); renderTaxTab(); });
    on("btnTaxSimpleToggle", "click", () => {
      S.taxSimple = !isSimple;
      try { window.localStorage.setItem("r3_tax_simple", S.taxSimple ? "1" : "0"); } catch (_) {}
      renderTaxTab(true);
    });
    on("btnQuickMissingEv", "click", () => {
      S.taxView = "expense";
      S.outlayMissingOnly = missingReceiptCnt > 0;
      renderTaxTab(true);
    });
    on("btnFilterMissingEv", "click", () => {
      S.outlayMissingOnly = !S.outlayMissingOnly;
      renderTaxTab(true);
    });
    on("btnQuickAddExpense", "click", () => { showExpenseModal().catch(Bass.showError); });
    const dlTaxCsv = () => {
      downloadWithAuth(`/tax/export-csv?branch=${encodeURIComponent(S.currentBranch)}&year=${d.year}`, `rent3_tax_statement_${S.currentBranch}_${d.year}.csv`);
    };
    on("btnDlTaxCsv", "click", dlTaxCsv);
    on("btnQuickTaxCsv", "click", dlTaxCsv);
    const dlHometax = () => {
      const moQ = S.taxMonth > 0 ? `&month=${S.taxMonth}` : "";
      const moSuf = S.taxMonth > 0 ? `_${String(S.taxMonth).padStart(2, "0")}` : "";
      downloadWithAuth(`/tax/export-hometax-csv?branch=${encodeURIComponent(S.currentBranch)}&year=${d.year}${moQ}`, `hometax_tax_invoice_${S.currentBranch}_${d.year}${moSuf}.csv`);
    };
    on("btnDlHometaxCsv", "click", dlHometax);
    on("btnDlHometaxCsv2", "click", dlHometax);
    on("btnQuickHometaxCsv", "click", dlHometax);
    on("btnBulkMarkIssued", "click", function () {
      const todayStr = (S.dash && S.dash.today) || new Date().toISOString().slice(0, 10);
      if (!window.confirm(`${todayStr} 이전 미발행·정보미비 세금계산서를 모두 '발행완료(기존 홈택스 발행분)'로 일괄 처리할까요?\n(이후 새로 발생하는 월세부터 미발행으로 집계됩니다.)`)) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/tax/invoices/bulk-mark-issued", {
          method: "POST",
          body: { branch: S.currentBranch, year: d.year, up_to_date: todayStr },
        });
        S.taxCache = null;
        Bass.updateAppAlert("success", res.message || "일괄 발행완료 처리했습니다.");
        await L.refresh();
      });
    });
    const dlExempt = () => {
      downloadWithAuth(`/tax/export-exempt-csv?branch=${encodeURIComponent(S.currentBranch)}&year=${d.year}`, `exempt_housing_status_${S.currentBranch}_${d.year}.csv`);
    };
    on("btnDlExemptCsv", "click", dlExempt);
    on("btnDlExemptCsv2", "click", dlExempt);

    elTabContent.querySelectorAll(".tax-view-btn").forEach((b) => b.addEventListener("click", () => {
      S.taxView = b.dataset.v;
      if (S.taxView !== "invoice") S.taxMonth = 0;
      renderTaxTab(true);
    }));
    on("btnMgmtFee", "click", () => { showMgmtFeeModal(d.year).catch(Bass.showError); });

    elTabContent.querySelectorAll(".btn-inv-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inv = invoices[Number(btn.dataset.idx)];
        if (!inv) return;
        const wd = String(inv.write_date || "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
        const miss = [...(inv.missing_fields || [])];
        const bizOk = (inv.buyer_business_number_digits || "").length === 10 && Boolean(inv.buyer_business_number_checksum_ok);
        R3Tax.openCard({
          title: `${inv.billing_month} ${inv.room_no}호 임대료 세금계산서`, writeDate: wd, purpose: inv.charge_type === "01" ? "영수" : "청구", taxType: "과세",
          supplier: { business_number: supInfo.business_number, company_name: supInfo.company_name, ceo_name: supInfo.ceo_name, address: supInfo.address, biz_type: supInfo.biz_type, biz_item: supInfo.biz_item, email: supInfo.email },
          buyer: { business_number: inv.buyer_business_number, company_name: inv.buyer_company_name, ceo_name: inv.buyer_ceo_name, address: inv.buyer_address, email: inv.buyer_email },
          items: [{ name: inv.item_name, supply: inv.supply_amount, tax: inv.tax_amount }], missing: miss,
          taxAvailable: bizOk,
          cash: { kind: bizOk ? "지출증빙용" : "소득공제용", identifier: bizOk ? inv.buyer_business_number_digits : String(inv.tenant_phone || "").replace(/\D/g, ""), identifier_label: bizOk ? "사업자등록번호(지출증빙용)" : "휴대폰 번호(소득공제용)",
                  date: wd, amount: Number(inv.total_amount || 0), item: inv.item_name, email: inv.buyer_email },
          onRecord: (mode) => {
            if (mode !== "cash") { const rec = elTabContent.querySelectorAll(".btn-inv-status")[Number(btn.dataset.idx)]; if (rec) rec.click(); return; }
            const no = (window.prompt("홈택스 현금영수증 발급 후 승인번호 (숫자 6~12자리)") || "").trim();
            if (!no) return;
            Bass.withLock(null, async () => {
              const res = await Bass.api(APP_ID, "/tax/cash-receipt", { method: "POST", body: { branch: S.currentBranch, room_no: inv.room_no, billing_month: inv.billing_month, approval_no: no } });
              Bass.updateAppAlert("success", res.message);
            });
          },
        });
      });
    });
    elTabContent.querySelectorAll(".btn-inv-status").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inv = invoices[Number(btn.dataset.idx)];
        if (inv) showInvoiceStatusModal(inv);
      });
    });
    elTabContent.querySelectorAll(".btn-inv-taxbiz").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.room) showRoomTaxBizModal(btn.dataset.room);
      });
    });

    on("btnGoBldgTax", "click", () => L.switchTab("bldgtax"));
    on("btnQuickTaxMatrix", "click", () => L.switchTab("bldgtax"));
    elTabContent.querySelectorAll(".outlay-row").forEach((row) => row.addEventListener("click", () => {
      const o = (d.outlays || []).find((x) => x.id === row.dataset.id);
      if (o) showOutlayModal(o, cats);
    }));
    if (S.CORP_ON && elTabContent.querySelector("#outlayList")) {
      showRequests().catch(() => {});
      if (elTabContent.querySelector(".outlay-row")) markApprovals().catch(() => {});
    }
  }

  // 법인 건물: 결재 기준 금액 이상인 지출에 결재 상태를 붙인다
  async function markApprovals() {
    const d = await corpApprovals();
    const label = { NONE: "결재 필요", DRAFT: "결재 작성 중", REQUESTED: "결재 대기", APPROVED: "결재 완료", SELF: "대표 직접 지출", CONFIRMED: "결재 완료", REJECTED: "결재 반려 · 회수 대상", CANCELLED: "결재 취소", AMOUNT_CHANGED: "금액 변경 · 다시 결재" };
    elTabContent.querySelectorAll(".outlay-row").forEach((row) => {
      const item = d.items.find((i) => i.expense_id === row.dataset.id);
      if (item && !row.querySelector(".ap-badge")) row.children[1].insertAdjacentHTML("beforeend", `<br><span class="ap-badge bass-badge bass-badge--info">${label[item.status] || Bass.escapeHtml(item.status)}</span>`);
    });
  }

  const BLDG_CATS = new Set([
    "repair_maint", "electric_common", "water_common", "utility_common",
    "cleaning", "elevator", "safety_fire", "insurance", "internet_tv",
    "depreciation", "platform_fee",
  ]);
  const CAT_HINTS = {
    repair_maint: "💡 단순 수리·개별 보일러 교체·도배는 일반경비(수선비). 승강기·중앙보일러 전면교체 등 대규모 설비는 법인 '자산' 탭(감가상각)에 등록하세요.",
    salary: "💡 급여·상여·4대보험은 부가세 자동 불공제이며, 법인 임원 보수는 주총·서면결의서 한도 내에서 경비 인정됩니다.",
    welfare: "💡 임직원 식대·회식·건강검진 등 복리후생비. 건당 3만 원 초과는 법인카드·세금계산서 등 적격증빙이 필요합니다.",
    congrat_condol: "💡 업무추진비(접대비)·경조사비는 부가세 자동 불공제. 접대비 3만 원 초과는 법인카드 필수, 경조사비는 청첩장·부고장 보관(20만 원 한도).",
    interest_expense: "💡 대출 이자비용은 금융 면세로 부가세 자동 불공제이며, 법인세·종소세 필요경비로 반영됩니다.",
    taxes_dues: "💡 재산세·종부세 등 세금과공과는 부가세 자동 불공제입니다(법인세 자체·과태료·가산세는 경비 불인정).",
    tax_accounting: "💡 세무기장·법무·임대 중개수수료. 상가 임대는 과세전용, 주택 임대는 면세전용 선택(건물 매입 중개비는 '자산' 취득원가 합산).",
    vehicle: "💡 일반 승용차는 '임직원 전용 자동차보험' 가입 필수(부가세 불공제). 경차·9인승 승합·화물차는 전용보험 면제 및 부가세 공제 가능.",
    it_software: "💡 서버·클라우드·도메인·SW 구독료. 사업용 카드·세금계산서 수취 시 부가세 공제 가능(과세사업 전용이면 과세전용 선택).",
    goods_cost: "💡 판매용 PC·부품·장비 매입원가. 세금계산서·법인카드 수취 후 과세전용 선택 시 부가세 100% 매입공제.",
    insurance: "💡 건물 화재·배상책임보험은 면세로 부가세 자동 불공제이며, 법인세·종소세 경비로 반영됩니다.",
    depreciation: "💡 법인 건물은 '법인 임대 관리 ▸ 자산' 탭에서 감가상각이 자동 계산되므로 중복 입력하지 마세요.",
  };
  const DEFAULT_CAT_HINT = "💡 건당 3만 원 초과 지출은 세금계산서·법인카드·지출증빙 현금영수증 등 적격증빙을 보관하고 영수증 파일을 첨부해 두세요.";
  const renderCatOptions = (cats, selected) => {
    const entries = Object.entries(cats || {});
    const bldg = entries.filter(([k]) => BLDG_CATS.has(k));
    const corp = entries.filter(([k]) => !BLDG_CATS.has(k));
    const opt = ([k, v]) => `<option value="${k}"${k === selected ? " selected" : ""}>${Bass.escapeHtml(v)}</option>`;
    return `<optgroup label="🏢 건물·임대 공용경비">${bldg.map(opt).join("")}</optgroup>`
      + (corp.length ? `<optgroup label="🏛️ 법인·일반 사업경비">${corp.map(opt).join("")}</optgroup>` : "");
  };

  // 💸 지출경비 입력 단일 허브: 직접 입력 · 영수증/납부내역 AI 읽기 · 카드/통장 CSV·엑셀
  const expenseModeTabsHtml = (active) => `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:12px;">
      <button id="expTabManual" class="bass-btn bass-btn--sm${active === "manual" ? " bass-btn--primary" : ""}" type="button" style="min-height:44px;padding:6px 4px;font-size:12.5px;">✏️ 직접 입력</button>
      <button id="expTabOcr" class="bass-btn bass-btn--sm${active === "ocr" ? " bass-btn--primary" : ""}" type="button" style="min-height:44px;padding:6px 4px;font-size:12.5px;">🤖 영수증·납부내역 AI</button>
      <button id="expTabCsv" class="bass-btn bass-btn--sm${active === "csv" ? " bass-btn--primary" : ""}" type="button" style="min-height:44px;padding:6px 4px;font-size:12.5px;">📂 카드·통장 CSV/엑셀</button>
    </div>`;

  async function showExpenseModal() {
    let cats = S.taxCache && S.taxCache.d.expense_categories;
    if (!cats) {
      const yr = Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
      cats = (await Bass.api(APP_ID, `/tax/summary?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}`)).expense_categories || {};
    }
    const abExp = (S.dash && S.dash.action_badges) || {};
    const expMissingN = Number(abExp.expense || 0);
    const expCorpExtra = Number(abExp.expense_corp_extra || 0);
    const expTodoTotal = expMissingN + expCorpExtra;
    const expTodoStrip = expTodoTotal > 0 ? `
        <button id="btnExpModalMissing" type="button" class="bass-btn bass-btn--sm" style="width:100%;min-height:40px;margin-bottom:8px;justify-content:space-between;display:flex;align-items:center;border:1.5px solid #f59e0b;background:#fffbeb;color:#92400e;font-weight:700;">
          <span>📎 처리 필요 지출 ${expTodoTotal}건 (${expMissingN ? `증빙 미첨부 ${expMissingN}건` : ""}${expMissingN && expCorpExtra ? " · " : ""}${expCorpExtra ? `미결재 ${expCorpExtra}건` : ""})</span>
          <span>확인 →</span>
        </button>` : "";
    const body = openModal("💸 지출경비 입력", `
        ${expenseModeTabsHtml("manual")}
        ${expTodoStrip}
        <div class="r3-grid">
          <label class="r3-fld">지출일<input id="outDate" class="bass-input" type="date" value="${Bass.escapeHtml(S.dash.today || "")}"></label>
          <label class="r3-fld">분류<select id="outCat" class="bass-select">${renderCatOptions(cats, "repair_maint")}</select></label>
          <label class="r3-fld">적요<input id="outTitle" class="bass-input" placeholder="예: 202호 보일러 수리"></label>
          <label class="r3-fld">금액(원)<input id="outAmt" type="number" inputmode="numeric" min="1" class="bass-input" placeholder="0"></label>
          <label class="r3-fld">증빙유형
            <select id="outEvid" class="bass-select">
              <option value="TAX_INVOICE">전자세금계산서</option>
              <option value="CARD">사업용 신용카드</option>
              <option value="CASH_RECEIPT">지출증빙 현금영수증</option>
              <option value="SIMPLE_RECEIPT">간이영수증·계좌이체 (불공제)</option>
              <option value="EXEMPT">면세·경조사 청첩장 (불공제)</option>
            </select>
          </label>
        </div>
        <div id="outCatHint" class="bass-muted" style="font-size:12.5px;margin-top:6px;padding:7px 10px;border-radius:8px;background:rgba(37,99,235,0.06);border:1px solid rgba(37,99,235,0.18);line-height:1.5;">${Bass.escapeHtml(CAT_HINTS.repair_maint)}</div>
        <details style="margin-top:8px;">
          <summary style="cursor:pointer;min-height:44px;line-height:44px;font-weight:700;font-size:13px;">거래처 · 부가세 상세 (선택)</summary>
          <div class="r3-grid">
          <label class="r3-fld">거래처 상호<input id="outVendor" class="bass-input" placeholder="예: 한빛설비"></label>
          <label class="r3-fld">거래처 사업자번호<input id="outVendorBiz" class="bass-input" placeholder="예: 120-81-12345"></label>
          <label class="r3-fld">거래처 과세유형
            <select id="outVendorTax" class="bass-select">
              <option value="GENERAL">일반과세자 (매입공제 가능)</option>
              <option value="SIMPLIFIED">간이과세자 (영수증 불공제)</option>
              <option value="EXEMPT">면세사업자·비사업자 (불공제)</option>
            </select>
          </label>
          <label class="r3-fld">과세·면세 사용구분
            <select id="outScope" class="bass-select">
              <option value="COMMON">건물 공통경비 (과세비율 안분)</option>
              <option value="TAXABLE_ONLY">상가·과세호실 전용 (100% 공제)</option>
              <option value="EXEMPT_ONLY">주거·면세호실 전용 (부가세 불공제)</option>
            </select>
          </label>
          <label class="r3-fld">메모<input id="outMemo" class="bass-input"></label>
          </div>
        </details>
        <label class="r3-fld" style="margin-top:8px;">영수증·증빙 파일 첨부 (선택 · PDF/사진 10MB 이하 · 5년 보관 권장)
          <input id="outReceiptFile" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" class="bass-input">
        </label>
        ${S.CORP_ON ? '<label class="check-row" style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px;"><input id="outPaid" type="checkbox">이미 지급했습니다 (사후 결재)</label><div class="bass-muted" style="font-size:12px;">결재가 필요한 금액은 체크하지 않으면 지출 요청으로 올라가고, 승인 후 지급 완료할 때 지출경비에 등록됩니다.</div>' : ""}
        <div class="bass-row" style="gap:6px;margin-top:10px;flex-wrap:wrap;">
          <button id="btnAddOutlay" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:48px;">💾 저장</button>
        </div>`);
    const outCatSel = body.querySelector("#outCat");
    const outCatHint = body.querySelector("#outCatHint");
    if (outCatSel && outCatHint) {
      outCatSel.addEventListener("change", () => {
        outCatHint.textContent = CAT_HINTS[outCatSel.value] || DEFAULT_CAT_HINT;
      });
    }
    const btnExpMissing = body.querySelector("#btnExpModalMissing");
    if (btnExpMissing) {
      btnExpMissing.addEventListener("click", () => {
        closeModal();
        S.outlayMissingOnly = expMissingN > 0;
        goTaxView("expense");
      });
    }
    body.querySelector("#expTabOcr").addEventListener("click", () => showExpenseImportModal("ocr", cats).catch(Bass.showError));
    body.querySelector("#expTabCsv").addEventListener("click", () => showExpenseImportModal("csv", cats).catch(Bass.showError));
    body.querySelector("#btnAddOutlay").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const val = (id) => body.querySelector("#" + id).value.trim();
        const amount = Number(val("outAmt") || 0);
        if (!(amount > 0)) { Bass.updateAppAlert("warning", "금액을 입력해 주세요."); return; }
        const recFile = body.querySelector("#outReceiptFile") && body.querySelector("#outReceiptFile").files && body.querySelector("#outReceiptFile").files[0];
        const pre = Number(S.corpApprovalId || 0);
        const paid = !S.CORP_ON || Boolean(body.querySelector("#outPaid") && body.querySelector("#outPaid").checked) || pre > 0;
        const policy = S.CORP_ON ? await corpPolicy() : null;
        const needsApproval = Boolean(policy && policy.registered && policy.threshold != null && amount >= policy.threshold);
        if (needsApproval && !paid) {
          await requestExpense({
            category: val("outCat"), title: val("outTitle") || "유지보수", amount, vendor: val("outVendor"),
            vendor_business_number: val("outVendorBiz"), vendor_tax_type: val("outVendorTax"), evidence_type: val("outEvid"),
            usage_scope: val("outScope"), memo: val("outMemo"), expense_date: val("outDate"),
          }, recFile);
          return;
        }
        const res = await Bass.api(APP_ID, "/outlays", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            category: val("outCat"),
            title: val("outTitle") || "유지보수",
            amount,
            vendor: val("outVendor"),
            vendor_business_number: val("outVendorBiz"),
            vendor_tax_type: val("outVendorTax"),
            evidence_type: val("outEvid"),
            usage_scope: val("outScope"),
            memo: val("outMemo"),
            expense_date: val("outDate") || null,
          },
        });
        const eid = res.outlay && res.outlay.id;
        if (eid && recFile) {
          try {
            await Bass.api(APP_ID, `/outlays/${encodeURIComponent(eid)}/receipt`, {
              method: "POST",
              body: { branch: S.currentBranch, filename: recFile.name, content_b64: await fileData(recFile) },
            });
          } catch (e) { Bass.updateAppAlert("warning", `지출은 저장됐지만 영수증 첨부에 실패했습니다: ${e.message || e}`); }
        }
        Bass.updateAppAlert("success", res.message);
        S.taxCache = null;
        S.corpApprovalId = 0;
        if (S.CORP_ON && eid && pre) window.sessionStorage.setItem("r3_corp_link", JSON.stringify({ expense_id: eid, approval_id: pre }));
        if (needsApproval && eid && !pre) await requestApproval(eid, amount);
        else closeModal();
        await L.refresh();
      });
    });
  }

  const readAsDataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result || "")); r.onerror = no; r.readAsDataURL(f); });

  // 🤖 영수증·연간 납부내역 AI 읽기 / 📂 법인카드·통장 CSV·엑셀 일괄 가져오기
  async function showExpenseImportModal(mode, catsIn) {
    let cats = catsIn || (S.taxCache && S.taxCache.d.expense_categories);
    if (!cats) {
      const yr = Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
      cats = (await Bass.api(APP_ID, `/tax/summary?branch=${encodeURIComponent(S.currentBranch)}&year=${yr}`)).expense_categories || {};
    }
    const isOcr = mode === "ocr";
    const title = isOcr ? "🤖 영수증·납부내역 AI 자동 읽기" : "📂 법인카드·통장 CSV/엑셀 가져오기";
    const desc = isOcr
      ? "단일 영수증 사진이나 한전·상수도 <strong>월별/연간 납부내역서(PDF·캡처)</strong>를 올리면 AI가 일자별 지출로 자동 분리해 드립니다."
      : "은행·카드사에서 내려받은 <strong>거래내역 CSV 또는 엑셀(.xlsx)</strong>을 올리면 출금·결제 건을 자동 분류하고 중복 건을 표시합니다.";
    const accept = isOcr ? ".pdf,.jpg,.jpeg,.png,.webp" : ".csv,.xlsx,.xlsm";
    let parsedItems = [];
    let uploadedOcrFile = null;

    const body = openModal("💸 지출경비 입력", `
      ${expenseModeTabsHtml(isOcr ? "ocr" : "csv")}
      <p class="bass-muted" style="font-size:13px;line-height:1.6;margin:0 0 6px;">${desc}</p>
      <div class="bass-muted" style="font-size:12px;line-height:1.55;margin:0 0 8px;padding:7px 10px;border-radius:8px;background:rgba(37,99,235,0.06);border:1px solid rgba(37,99,235,0.18);">
        ${isOcr
          ? "📌 <strong>증빙 보관 안내:</strong> 종이 영수증·간이영수증·청첩장·납부내역서는 국세기본법상 <strong>5년 보관</strong> 대상입니다. 아래 '원본 영수증 첨부'를 켜 두시면 서버와 세무사 ZIP 패키지에 자동 보관됩니다."
          : "📌 <strong>증빙 보관 안내:</strong> 카드·통장 거래는 금융사 전산이 법적 원본이지만, 온라인 조회기한(3~5년) 만료 및 세무사 대조용으로 내려받은 CSV/엑셀 원본을 파일함에 함께 보관해 두시면 안전합니다."}
      </div>
      <div class="bass-row" style="gap:6px;align-items:center;flex-wrap:wrap;">
        <input id="impFile" type="file" accept="${accept}" class="bass-input" style="flex:1;">
        <button id="btnImpParse" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">${isOcr ? "🤖 AI 판독 시작" : "📂 파일 읽기"}</button>
      </div>
      <div id="impSummary" class="bass-muted" style="font-size:13px;margin:8px 0;"></div>
      <div id="impTableWrap" style="max-height:320px;overflow:auto;"></div>
      <div id="impFooter" style="margin-top:10px;" hidden>
        ${isOcr ? '<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;margin-bottom:6px;"><input id="impAttachOrig" type="checkbox" checked>원본 영수증 파일을 등록되는 지출에 함께 첨부 (5년 보관용)</label>' : ""}
        <button id="btnImpSave" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;">💾 선택한 항목 일괄 등록</button>
      </div>`);
    body.querySelector("#expTabManual").addEventListener("click", () => showExpenseModal().catch(Bass.showError));
    if (isOcr) body.querySelector("#expTabCsv").addEventListener("click", () => showExpenseImportModal("csv", cats).catch(Bass.showError));
    else body.querySelector("#expTabOcr").addEventListener("click", () => showExpenseImportModal("ocr", cats).catch(Bass.showError));

    const renderPreview = (summaryText) => {
      body.querySelector("#impSummary").innerHTML = summaryText;
      const wrap = body.querySelector("#impTableWrap");
      const foot = body.querySelector("#impFooter");
      if (!parsedItems.length) { wrap.innerHTML = ""; foot.hidden = true; return; }
      foot.hidden = false;
      wrap.innerHTML = `
        <table class="bass-table" style="width:100%;font-size:12px;">
          <thead><tr><th><input id="impChkAll" type="checkbox" checked></th><th>일자</th><th>분류</th><th>적요 / 거래처</th><th>금액(원)</th><th>증빙</th></tr></thead>
          <tbody>
            ${parsedItems.map((it, idx) => `
              <tr data-idx="${idx}" style="${it.duplicate ? "background:rgba(245,158,11,0.12);" : ""}">
                <td><input class="imp-chk" type="checkbox" ${it.duplicate ? "" : "checked"}></td>
                <td><input class="imp-dt bass-input" type="date" value="${Bass.escapeHtml(it.expense_date)}" style="width:126px;font-size:12px;padding:4px;"></td>
                <td><select class="imp-cat bass-select" style="width:155px;font-size:12px;padding:4px;">${renderCatOptions(cats, it.category)}</select></td>
                <td>
                  <input class="imp-title bass-input" value="${Bass.escapeHtml(it.title)}" style="width:150px;font-size:12px;padding:4px;">
                  <input class="imp-vendor bass-input" value="${Bass.escapeHtml(it.vendor || "")}" placeholder="거래처" style="width:110px;font-size:12px;padding:4px;margin-top:2px;">
                  ${it.duplicate ? '<div><span class="bass-badge bass-badge--warn" style="font-size:12px;">중복 의심(체크 해제됨)</span></div>' : ""}
                </td>
                <td><input class="imp-amt bass-input" type="number" min="1" value="${it.amount}" style="width:96px;font-size:12px;padding:4px;"></td>
                <td>
                  <select class="imp-evid bass-select" style="width:115px;font-size:12px;padding:4px;">
                    <option value="TAX_INVOICE" ${it.evidence_type === "TAX_INVOICE" ? "selected" : ""}>세금계산서</option>
                    <option value="CARD" ${it.evidence_type === "CARD" ? "selected" : ""}>법인카드</option>
                    <option value="CASH_RECEIPT" ${it.evidence_type === "CASH_RECEIPT" ? "selected" : ""}>현금영수증</option>
                    <option value="SIMPLE_RECEIPT" ${it.evidence_type === "SIMPLE_RECEIPT" ? "selected" : ""}>이체·간이</option>
                    <option value="EXEMPT" ${it.evidence_type === "EXEMPT" ? "selected" : ""}>면세·청첩장</option>
                  </select>
                </td>
              </tr>`).join("")}
          </tbody>
        </table>`;
      const allChk = wrap.querySelector("#impChkAll");
      if (allChk) allChk.addEventListener("change", () => {
        wrap.querySelectorAll(".imp-chk").forEach((c) => { c.checked = allChk.checked; });
      });
    };

    body.querySelector("#btnImpParse").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const f = body.querySelector("#impFile").files && body.querySelector("#impFile").files[0];
        if (!f) { Bass.updateAppAlert("warning", "파일을 먼저 선택해 주세요."); return; }
        if (isOcr) {
          body.querySelector("#impSummary").textContent = "⏳ AI가 문서를 읽고 있습니다...";
          const dataUrl = await readAsDataUrl(f);
          uploadedOcrFile = { filename: f.name, content_b64: dataUrl.split(",")[1] || "" };
          const res = await Bass.api(APP_ID, "/outlays/ocr", {
            method: "POST",
            body: { branch: S.currentBranch, filename: f.name, data_url: dataUrl },
          });
          if (!res.success) {
            Bass.updateAppAlert("warning", res.message || "AI 판독에 실패했습니다.");
            body.querySelector("#impSummary").textContent = res.message || "";
            parsedItems = [];
            renderPreview(res.message || "");
            return;
          }
          parsedItems = res.items || [];
          renderPreview(`✅ <strong>${parsedItems.length}건</strong> 추출 (합계 ${fmtWon(res.total_amount || 0)}${res.duplicate_count ? ` · 중복 의심 ${res.duplicate_count}건 자동 제외` : ""})${res.summary ? ` — ${Bass.escapeHtml(res.summary)}` : ""}`);
        } else {
          const b64 = await fileData(f);
          const res = await Bass.api(APP_ID, "/outlays/import-preview", {
            method: "POST",
            body: { branch: S.currentBranch, filename: f.name, content_b64: b64 },
          });
          parsedItems = res.items || [];
          const srcKo = res.detected_source === "BANK" ? "통장 출금" : "법인카드";
          renderPreview(`✅ ${srcKo} <strong>${parsedItems.length}건</strong> 읽음 (합계 ${fmtWon(res.total_amount || 0)} · 건너뜀 ${res.skipped || 0}건${res.duplicate_count ? ` · 중복 의심 ${res.duplicate_count}건 자동 해제` : ""})`);
        }
      });
    });

    body.querySelector("#btnImpSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const rows = [...body.querySelectorAll("#impTableWrap tbody tr")];
        const chosen = [];
        for (const tr of rows) {
          if (!tr.querySelector(".imp-chk").checked) continue;
          const orig = parsedItems[Number(tr.dataset.idx)] || {};
          const amt = Number(tr.querySelector(".imp-amt").value || 0);
          if (!(amt > 0)) continue;
          chosen.push({
            branch: S.currentBranch,
            expense_date: tr.querySelector(".imp-dt").value,
            category: tr.querySelector(".imp-cat").value,
            title: tr.querySelector(".imp-title").value.trim() || "경비 지출",
            amount: amt,
            vendor: tr.querySelector(".imp-vendor").value.trim(),
            vendor_business_number: orig.vendor_business_number || "",
            vendor_tax_type: orig.vendor_tax_type || "GENERAL",
            evidence_type: tr.querySelector(".imp-evid").value,
            usage_scope: orig.usage_scope || "COMMON",
            memo: orig.memo || "",
          });
        }
        if (!chosen.length) { Bass.updateAppAlert("warning", "등록할 항목을 1건 이상 체크해 주세요."); return; }
        const attachOrig = isOcr && uploadedOcrFile && body.querySelector("#impAttachOrig") && body.querySelector("#impAttachOrig").checked;
        const res = await Bass.api(APP_ID, "/outlays/bulk", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            items: chosen,
            attach_filename: attachOrig ? uploadedOcrFile.filename : "",
            attach_b64: attachOrig ? uploadedOcrFile.content_b64 : "",
          },
        });
        Bass.updateAppAlert("success", res.message);
        S.taxCache = null;
        closeModal();
        await L.refresh();
      });
    });
  }

  // 법인 건물의 결재 기준 금액과 지출별 결재 상태. 법인 앱에 로그인할 수 없으면 기준 금액만 기본값(100만 원)으로 쓴다
  async function corpToken() {
    const sso = await (await fetch("/api/rent3_corp/sso/exchange", { method: "POST", headers: { Authorization: `Bearer ${window.localStorage.getItem("bass_token")}` } })).json();
    // 토큰 없이 조회하면 401 이 임대인 화면까지 로그아웃시킨다
    if (!sso.token) throw new Error(sso.detail || "법인 앱에 연결되지 않은 계정입니다.");
    return sso.token;
  }

  const rent3Auth = () => ({ Authorization: `Bearer ${window.localStorage.getItem("bass_token")}` });

  // 이 건물이 법인으로 등록됐는지와 결재 기준 금액. 확인하지 못하면 저장을 막지 않는다
  async function corpPolicy() {
    try {
      const res = await fetch(`/api/rent3_corp/expense-policy?branch=${encodeURIComponent(S.currentBranch || "")}`, { headers: rent3Auth() });
      if (res.ok) return await res.json();
    } catch (_) {}
    return { registered: false };
  }

  async function corpCall(path, payload, token) {
    const t = token || await corpToken();
    const res = await fetch(`/api/rent3_corp${path}`, { method: payload ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` }, body: payload ? JSON.stringify(payload) : undefined });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(String(out.detail || "처리하지 못했습니다.").replace(/Rent3 /g, ""));
    return out;
  }

  const fileData = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(f); });

  // 선결재: 지출경비에는 아직 넣지 않고 요청만 올린다
  async function requestExpense(expense, preFile) {
    let out;
    try { out = await corpCall("/expense-requests", expense); }
    catch (e) { Bass.updateAppAlert("warning", `지출 요청을 올리지 못했습니다. ${e.message.replace(/Rent3 /g, "")} (이미 지급했다면 체크하고 저장해 주세요)`); return; }
    if (preFile && out && out.id) {
      try { await corpCall(`/expense-requests/${out.id}/file`, { filename: preFile.name, content_b64: await fileData(preFile) }); } catch (_) {}
    }
    const E = Bass.escapeHtml;
    const body = openModal(out.self_approved ? "📝 대표 직접 지출" : "📝 지출을 요청했습니다", `
        <p style="font-size:15px;line-height:1.7;">${out.self_approved ? "승인할 다른 사람이 없어 바로 승인됐습니다. 지급한 뒤 지출경비에서 <strong>지급 완료</strong>를 눌러 주세요."
          : `<strong>아직 지출경비에 등록되지 않았습니다.</strong><br>승인할 사람: ${E(out.approvers.join(", ") || "없음 — 본인이 아닌 임원·대표 계정이 필요합니다")}<br>승인되면 지급하고 <strong>지급 완료</strong>를 눌러 주세요.`}</p>
        <label class="r3-fld">견적서·청구서 (선택)<input id="apFile" type="file" accept=".pdf,.jpg,.jpeg,.png" class="bass-input"></label>
        <button id="btnApDone" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;margin-top:10px;">확인</button>`);
    body.querySelector("#btnApDone").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const f = body.querySelector("#apFile").files[0];
        if (f) await corpCall(`/expense-requests/${out.id}/file`, { filename: f.name, content_b64: await fileData(f) });
        closeModal();
        await L.refresh();
      });
    });
  }

  // 지출경비 화면 위쪽의 '지출 요청' 목록: 결재 대기 · 지급 대기 · 반려
  async function showRequests() {
    const list = elTabContent.querySelector("#outlayList");
    if (!list) return;
    const token = await corpToken();
    const { items } = await corpCall("/expense-requests", null, token);
    if (!items.length || list.parentNode.querySelector("#corpRequests")) return;
    const E = Bass.escapeHtml;
    const label = { REQUESTED: "결재 대기", TO_PAY: "승인 · 지급 대기", REJECTED: "반려" };
    list.insertAdjacentHTML("beforebegin", `<div id="corpRequests" style="margin-top:8px;"><strong style="font-size:13px;">지출 요청 (아직 경비에 미등록)</strong>${items.map((i) => `
        <div class="bass-card" data-rid="${i.id}" style="padding:8px 10px;margin-top:4px;font-size:13px;">
          <div style="display:flex;justify-content:space-between;gap:8px;"><span>${E(i.title)}</span><strong>${i.amount == null ? "" : fmtWon(i.amount)}</strong></div>
          <span class="bass-badge bass-badge--info">${label[i.status] || E(i.status)}</span>${i.reject_reason ? ` <span class="bass-muted">${E(i.reject_reason)}</span>` : ""}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">${i.status === "TO_PAY" ? `<input type="date" class="bass-input rq-date" value="${E(S.dash.today || "")}" aria-label="지급일" style="width:150px;"><button type="button" class="bass-btn bass-btn--sm bass-btn--primary rq-paid" style="min-height:44px;">지급 완료</button>` : ""}
          <button type="button" class="bass-btn bass-btn--sm rq-cancel" style="min-height:44px;">${i.status === "REJECTED" ? "목록에서 지우기" : "요청 취소"}</button></div></div>`).join("")}</div>`);
    list.parentNode.querySelectorAll("#corpRequests [data-rid]").forEach((card) => {
      const run = (btn, path, payload) => Bass.withLock(btn, async () => {
        try { await corpCall(`/expense-requests/${card.dataset.rid}/${path}`, payload, token); }
        catch (e) { Bass.updateAppAlert("warning", e.message); return; }
        S.taxCache = null;
        await L.refresh();
      });
      const paidBtn = card.querySelector(".rq-paid");
      if (paidBtn) paidBtn.addEventListener("click", () => run(paidBtn, "paid", { paid_date: card.querySelector(".rq-date").value }));
      card.querySelector(".rq-cancel").addEventListener("click", function () {
        if (window.confirm("이 지출 요청을 취소할까요? 지출경비에는 등록되지 않습니다.")) run(this, "cancel", {});
      });
    });
  }

  async function corpApprovals() {
    try {
      const res = await fetch("/api/rent3_corp/expense-approvals", { headers: { Authorization: `Bearer ${await corpToken()}` } });
      if (res.ok) return await res.json();
    } catch (_) {}
    return { threshold: 1000000, items: [] };
  }

  // 저장 직후 결재를 자동 요청한다. 요청하지 못하면 법인 화면에서 올릴 수 있게 안내한다
  async function requestApproval(expenseId, amount) {
    let token, out;
    try {
      token = await corpToken();
      const res = await fetch("/api/rent3_corp/expense-approvals", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ expense_id: expenseId, auto: true }) });
      out = await res.json();
      if (!res.ok) throw new Error(out.detail || "결재를 요청하지 못했습니다.");
    } catch (e) {
      askApproval(expenseId, amount, e.message.replace(/Rent3 /g, ""));
      return;
    }
    const E = Bass.escapeHtml;
    const body = openModal(out.self_approved ? "📝 대표 직접 지출" : "📝 결재를 요청했습니다", `
        <p style="font-size:15px;line-height:1.7;"><strong>지출은 저장됐습니다.</strong><br>${out.self_approved ? `${fmtWon(amount)}은 승인할 다른 사람이 없어 '대표 직접 지출'로 완료했습니다.` : `${fmtWon(amount)} 결재를 요청했습니다.<br>`}${out.self_approved ? "" : out.approvers.length ? `승인할 사람: ${E(out.approvers.join(", "))}` : "⚠️ 승인할 수 있는 사람이 없습니다. 본인이 아닌 임원·대표 계정이 필요합니다."}</p>
        <label class="r3-fld">증빙 사진·PDF (선택)<input id="apFile" type="file" accept=".pdf,.jpg,.jpeg,.png" class="bass-input"></label>
        <button id="btnApDone" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;margin-top:10px;">확인</button>`);
    body.querySelector("#btnApDone").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const f = body.querySelector("#apFile").files[0];
        if (f) {
          const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(f); });
          const res = await fetch(`/api/rent3_corp/expenses/attachment?sid=${encodeURIComponent(expenseId)}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ filename: f.name, content_b64: data }) });
          if (!res.ok) { Bass.updateAppAlert("warning", (await res.json()).detail || "증빙을 올리지 못했습니다."); return; }
        }
        closeModal();
      });
    });
  }

  function askApproval(expenseId, amount, why) {
    const body = openModal("📝 결재가 필요한 지출", `
        <p style="font-size:15px;line-height:1.7;"><strong>지출은 저장됐습니다.</strong><br>${fmtWon(amount)}은 결재가 필요한 금액입니다.${why ? `<br><span class="bass-muted" style="font-size:13px;">${Bass.escapeHtml(why)}</span>` : ""}</p>
        <button id="btnGoApproval" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;">결재 올리기</button>
        <button id="btnLaterApproval" class="bass-btn" type="button" style="width:100%;min-height:48px;margin-top:8px;">나중에</button>`);
    body.querySelector("#btnGoApproval").addEventListener("click", () => {
      if (window.R3Back && R3Back.leaving) R3Back.leaving();
      window.sessionStorage.setItem("r3_corp_link", JSON.stringify({ expense_id: expenseId }));
      window.location.assign("/rent3_corp/");
    });
    body.querySelector("#btnLaterApproval").addEventListener("click", closeModal);
  }

  // 건물 ▸ 부가세 · 소득세 대상 호실 설정 (설정 화면은 이곳 한 곳에만 둔다)
  async function renderBldgTaxTab() {
    elTabContent.innerHTML = '<div class="bass-muted" style="padding:14px;">불러오는 중...</div>';
    let d;
    try {
      d = await Bass.api(APP_ID, `/building/tax-matrix?branch=${encodeURIComponent(S.currentBranch)}`);
    } catch (e) { Bass.showError(e); return; }
    if (S.currentTab !== "bldgtax") return;
    const E = Bass.escapeHtml;
    const rows = d.rooms || [];
    const adminLocked = !L.ME_ADMIN;
    const scopeDis = adminLocked ? "disabled" : "";
    const isCorp = d.taxpayer_type === "CORPORATION" || S.CORP_ON;
    const incColLabel = isCorp ? "법인세·종소세" : "종소세 대상";

    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:12px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <h3 style="margin:0;">🏢 호실별 용도 · 과세 · 증빙 일괄 설정</h3>
          <button id="btnBackToTax" class="bass-btn bass-btn--sm" type="button" style="min-height:38px;">← 세무 요약으로</button>
        </div>
        <div style="margin-bottom:10px;padding:9px 11px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.6;">
          • <strong>${E(incColLabel)}</strong> 체크를 끄면 해당 호실은 <strong>부가세 · 종소세/법인세 · 세금계산서 · 면세현황신고 등 모든 과세자료에서 자동 제외</strong>됩니다.<br>
          • 용도를 <strong>상가·사무실</strong>로 지정하면 부가세 대상이 자동 추천되며, 원룸은 면세(부가세 제외)가 기본입니다.
        </div>
        ${adminLocked ? `
          <div id="txAdminConsultNotice" style="margin-bottom:10px;padding:10px 12px;border-radius:10px;border:1.5px solid #93c5fd;background:#eff6ff;color:#1e3a8a;font-size:12.5px;line-height:1.6;">
            <strong>ℹ️ 안내 — 과세·부가세 대상 여부는 관리인과 협의 후 변경합니다</strong><br>
            <strong>용도(원룸·상가·사무실) · 세금계산서 요청 · 현금영수증 요청</strong>은 바로 수정·저장할 수 있으며, ${E(incColLabel)}·부가세 대상 변경은 관리인과 협의해 주세요.
            <div style="margin-top:8px;">
              <button id="btnTxConsultAdmin" type="button" class="bass-btn bass-btn--sm bass-btn--primary" style="min-height:40px;">💬 관리인과 협의하기 (채팅 열기)</button>
            </div>
          </div>` : ""}
        <div id="tmSummaryChips" class="bass-row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px;"></div>
        <div style="overflow-x:auto;border:1px solid #e2e8f0;border-radius:10px;">
          <table class="bass-table" style="width:100%;font-size:13px;margin:0;min-width:560px;">
            <thead style="position:sticky;top:0;z-index:1;">
              <tr>
                <th style="text-align:left;">호실</th>
                <th>용도</th>
                <th>${E(incColLabel)}</th>
                <th>부가세 대상</th>
                <th>세금계산서 요청</th>
                <th>현금영수증 요청</th>
                <th>발행정보</th>
              </tr>
            </thead>
            <tbody id="tmBody">
              ${rows.map((r) => {
                const excl = !r.income_tax_target;
                const depDis = excl ? "disabled" : "";
                const vatDis = (adminLocked || excl) ? "disabled" : "";
                return `<tr class="tm-row" data-rn="${E(r.room_no)}" style="${excl ? "opacity:0.55;background:#f8fafc;" : ""}">
                  <td style="text-align:left;white-space:nowrap;">
                    <strong>${E(r.room_no)}호</strong>
                    <span class="tm-excl-tag bass-badge bass-badge--warn" style="font-size:12px;margin-left:4px;${excl ? "" : "display:none;"}">과세제외</span><br>
                    <span class="bass-muted" style="font-size:12px;">${r.is_occupied ? E(r.tenant_name || "입주중") : "공실"}</span>
                  </td>
                  <td style="text-align:center;">
                    <select class="bass-select tm-usage" aria-label="${E(r.room_no)}호 용도" style="min-height:38px;font-size:13px;width:auto;min-width:84px;">
                      <option value="원룸" ${r.usage === "원룸" ? "selected" : ""}>원룸</option>
                      <option value="상가" ${r.usage === "상가" ? "selected" : ""}>상가</option>
                      <option value="사무실" ${r.usage === "사무실" ? "selected" : ""}>사무실</option>
                    </select>
                  </td>
                  <td style="text-align:center;">
                    <input type="checkbox" class="tm-inc" aria-label="${E(r.room_no)}호 ${E(incColLabel)}" ${r.income_tax_target ? "checked" : ""} ${scopeDis} style="width:20px;height:20px;cursor:${adminLocked ? "not-allowed" : "pointer"};">
                  </td>
                  <td style="text-align:center;">
                    <input type="checkbox" class="tm-vat" aria-label="${E(r.room_no)}호 부가세 대상" ${r.vat_target ? "checked" : ""} ${vatDis} style="width:20px;height:20px;cursor:${(adminLocked || excl) ? "not-allowed" : "pointer"};">
                  </td>
                  <td style="text-align:center;">
                    <input type="checkbox" class="tm-ti" aria-label="${E(r.room_no)}호 세금계산서 요청" ${r.tax_invoice_requested ? "checked" : ""} ${depDis} style="width:20px;height:20px;cursor:${excl ? "not-allowed" : "pointer"};">
                  </td>
                  <td style="text-align:center;">
                    <input type="checkbox" class="tm-cr" aria-label="${E(r.room_no)}호 현금영수증 요청" ${r.cash_receipt_requested ? "checked" : ""} ${depDis} style="width:20px;height:20px;cursor:${excl ? "not-allowed" : "pointer"};">
                  </td>
                  <td style="text-align:center;">
                    <button type="button" class="bass-btn bass-btn--sm tm-taxbiz-btn" data-rn="${E(r.room_no)}" style="min-height:36px;">${r.has_biz_no ? "✅ 수정" : "⚙️ 입력"}</button>
                  </td>
                </tr>`;
              }).join("") || '<tr><td colspan="7" class="bass-muted">등록된 호실이 없습니다.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="bass-row" style="gap:10px;align-items:center;justify-content:space-between;margin-top:12px;flex-wrap:wrap;">
          <label style="font-size:13px;display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input id="txSyncContracts" type="checkbox" checked style="width:18px;height:18px;"> 현재 입주 계약에도 과세·증빙 설정 즉시 동기화
          </label>
          <button id="btnSaveTaxRooms" class="bass-btn bass-btn--primary" type="button" style="min-height:46px;">💾 호실별 과세·증빙 일괄 저장</button>
        </div>
      </div>
    `;

    const refreshSummary = () => {
      const trs = Array.from(elTabContent.querySelectorAll(".tm-row"));
      let incN = 0, vatN = 0, tiN = 0, crN = 0;
      trs.forEach((tr) => {
        const inc = tr.querySelector(".tm-inc").checked;
        if (inc) incN += 1;
        if (inc && tr.querySelector(".tm-vat").checked) vatN += 1;
        if (inc && tr.querySelector(".tm-ti").checked) tiN += 1;
        if (inc && tr.querySelector(".tm-cr").checked) crN += 1;
      });
      const exclN = trs.length - incN;
      const box = document.getElementById("tmSummaryChips");
      if (box) {
        box.innerHTML =
          `<span class="bass-badge bass-badge--info">전체 ${trs.length}실</span>` +
          `<span class="bass-badge bass-badge--ok">${E(incColLabel)} ${incN}실</span>` +
          (exclN > 0 ? `<span class="bass-badge bass-badge--warn">과세제외 ${exclN}실</span>` : "") +
          `<span class="bass-badge bass-badge--info">부가세 ${vatN}실</span>` +
          `<span class="bass-badge bass-badge--info">세금계산서 ${tiN}실</span>` +
          `<span class="bass-badge bass-badge--info">현금영수증 ${crN}실</span>`;
      }
    };

    elTabContent.querySelectorAll(".tm-row").forEach((tr) => {
      const incEl = tr.querySelector(".tm-inc");
      const vatEl = tr.querySelector(".tm-vat");
      const tiEl = tr.querySelector(".tm-ti");
      const crEl = tr.querySelector(".tm-cr");
      const usageEl = tr.querySelector(".tm-usage");
      const exclTag = tr.querySelector(".tm-excl-tag");

      const syncRowState = () => {
        const on = incEl.checked;
        tr.style.opacity = on ? "1" : "0.55";
        tr.style.background = on ? "" : "#f8fafc";
        if (exclTag) exclTag.style.display = on ? "none" : "";
        if (!on) {
          vatEl.checked = false;
          tiEl.checked = false;
          crEl.checked = false;
        }
        vatEl.disabled = adminLocked || !on;
        tiEl.disabled = !on;
        crEl.disabled = !on;
        refreshSummary();
      };

      incEl.addEventListener("change", syncRowState);
      usageEl.addEventListener("change", () => {
        if (!adminLocked && incEl.checked) {
          vatEl.checked = (usageEl.value === "상가" || usageEl.value === "사무실");
        }
        refreshSummary();
      });
      vatEl.addEventListener("change", refreshSummary);
      tiEl.addEventListener("change", refreshSummary);
      crEl.addEventListener("change", refreshSummary);
    });
    refreshSummary();

    const btnBack = document.getElementById("btnBackToTax");
    if (btnBack) btnBack.addEventListener("click", () => L.switchTab("tax"));
    elTabContent.querySelectorAll(".tm-taxbiz-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.rn) showRoomTaxBizModal(btn.dataset.rn);
      });
    });
    const btnConsult = document.getElementById("btnTxConsultAdmin");
    if (btnConsult) {
      btnConsult.addEventListener("click", () => {
        if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
        else if (window.R3Shell && R3Shell.openSupportChat) R3Shell.openSupportChat();
      });
    }
    const saveBtn = document.getElementById("btnSaveTaxRooms");
    if (saveBtn) saveBtn.addEventListener("click", function () {
      const payloadRooms = Array.from(elTabContent.querySelectorAll(".tm-row")).map((tr) => ({
        room_no: tr.dataset.rn,
        usage: tr.querySelector(".tm-usage").value,
        income_tax_target: tr.querySelector(".tm-inc").checked,
        vat_target: tr.querySelector(".tm-vat").checked,
        tax_invoice_requested: tr.querySelector(".tm-ti").checked,
        cash_receipt_requested: tr.querySelector(".tm-cr").checked,
      }));
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/building/tax-matrix", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            rooms: payloadRooms,
            sync_contracts: Boolean(document.getElementById("txSyncContracts").checked),
            update_tax_scope: !adminLocked,
          },
        });
        S.taxCache = null;
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        await renderBldgTaxTab();
      });
    });
  }

  function showInvoiceStatusModal(inv) {
    const hist = inv.history || [];
    openModal(`📑 ${Bass.escapeHtml(inv.room_no)}호 (${Bass.escapeHtml(inv.billing_month)}) 세금계산서 발행 상태 기록`, `
      <div class="bass-muted" style="font-size:12.5px;margin-bottom:8px;">
        작성일자(약정일): <strong>${Bass.escapeHtml(inv.write_date)}</strong> · 공급가액 ${fmtWon(inv.supply_amount)} · 세액 ${fmtWon(inv.tax_amount)}<br>
        공급받는자: ${Bass.escapeHtml(inv.buyer_company_name || "-")} (${Bass.escapeHtml(inv.buyer_business_number || "-")})
      </div>
      <div class="r3-grid">
        <label class="r3-fld">발행 상태
          <select id="isStatus" class="bass-select">
            <option value="DRAFT" ${inv.status === "DRAFT" ? "selected" : ""}>미발행 (작성대기 · CSV 포함)</option>
            <option value="ISSUED" ${inv.status === "ISSUED" ? "selected" : ""}>발행완료 (중복발행 방지 CSV 제외)</option>
            <option value="MODIFIED" ${inv.status === "MODIFIED" ? "selected" : ""}>수정발행</option>
            <option value="CANCELLED" ${inv.status === "CANCELLED" ? "selected" : ""}>발행취소 (CSV 제외)</option>
          </select>
        </label>
        <label class="r3-fld">국세청 승인번호 (24자리 등)
          <input id="isNtsNo" class="bass-input" value="${Bass.escapeHtml(inv.nts_confirm_no || "")}" placeholder="예: 20260715-41000000-12345678">
        </label>
      </div>
      <label class="r3-fld" style="margin-top:8px;">비고 / 수정·취소 사유
        <input id="isMemo" class="bass-input" placeholder="예: 홈택스 일괄발급 완료">
      </label>
      ${hist.length ? `<div class="bass-muted" style="font-size:12.5px;margin-top:8px;">
        <strong>상태 변경 이력:</strong><br>
        ${hist.map((h) => `• ${Bass.escapeHtml((h.at || "").slice(0, 16))} : ${Bass.escapeHtml(h.from_status)} → <strong>${Bass.escapeHtml(h.to_status)}</strong> ${h.nts_confirm_no ? `(${Bass.escapeHtml(h.nts_confirm_no)})` : ""} ${Bass.escapeHtml(h.memo || "")}`).join("<br>")}
      </div>` : ""}
      <div class="bass-row" style="gap:6px;margin-top:10px;">
        <button id="isSave" class="bass-btn bass-btn--sm bass-btn--primary" type="button">💾 발행 상태 저장</button>
      </div>`);
    $m("isSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/tax/invoices/status", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            room_no: inv.room_no,
            billing_month: inv.billing_month,
            status: $m("isStatus").value,
            nts_confirm_no: $m("isNtsNo").value.trim(),
            memo: $m("isMemo").value.trim(),
            write_date: inv.write_date,
            supply_amount: inv.supply_amount,
            tax_amount: inv.tax_amount,
          },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await renderTaxTab();
      });
    });
  }

  function showOutlayModal(o, cats) {
    openModal("✏️ 경비 내역 수정", `
      <div class="r3-grid">
        <label class="r3-fld">지출일<input id="oeDate" class="bass-input" type="date" value="${Bass.escapeHtml(o.expense_date)}"></label>
        <label class="r3-fld">분류<select id="oeCat" class="bass-select">${renderCatOptions(cats, o.category)}</select></label>
        <label class="r3-fld">적요<input id="oeTitle" class="bass-input" value="${Bass.escapeHtml(o.title)}"></label>
        <label class="r3-fld">금액(원)<input id="oeAmt" type="number" class="bass-input" value="${o.amount}"></label>
        <label class="r3-fld">거래처 상호<input id="oeVendor" class="bass-input" value="${Bass.escapeHtml(o.vendor || "")}"></label>
        <label class="r3-fld">거래처 사업자번호<input id="oeVendorBiz" class="bass-input" value="${Bass.escapeHtml(o.vendor_business_number || "")}"></label>
        <label class="r3-fld">거래처 과세유형
          <select id="oeVendorTax" class="bass-select">
            <option value="GENERAL" ${(o.vendor_tax_type || "GENERAL") === "GENERAL" ? "selected" : ""}>일반과세자</option>
            <option value="SIMPLIFIED" ${o.vendor_tax_type === "SIMPLIFIED" ? "selected" : ""}>간이과세자 (영수증 불공제)</option>
            <option value="EXEMPT" ${o.vendor_tax_type === "EXEMPT" ? "selected" : ""}>면세사업자·비사업자</option>
          </select>
        </label>
        <label class="r3-fld">증빙유형
          <select id="oeEvid" class="bass-select">
            <option value="TAX_INVOICE" ${(o.evidence_type || "TAX_INVOICE") === "TAX_INVOICE" ? "selected" : ""}>전자세금계산서</option>
            <option value="CARD" ${o.evidence_type === "CARD" ? "selected" : ""}>사업용 신용카드</option>
            <option value="CASH_RECEIPT" ${o.evidence_type === "CASH_RECEIPT" ? "selected" : ""}>지출증빙 현금영수증</option>
            <option value="SIMPLE_RECEIPT" ${o.evidence_type === "SIMPLE_RECEIPT" ? "selected" : ""}>간이영수증·계좌이체</option>
            <option value="EXEMPT" ${o.evidence_type === "EXEMPT" ? "selected" : ""}>면세·경조사 청첩장</option>
          </select>
        </label>
        <label class="r3-fld">사용구분
          <select id="oeScope" class="bass-select">
            <option value="COMMON" ${(o.usage_scope || "COMMON") === "COMMON" ? "selected" : ""}>건물 공통경비 (안분)</option>
            <option value="TAXABLE_ONLY" ${o.usage_scope === "TAXABLE_ONLY" ? "selected" : ""}>상가·과세호실 전용</option>
            <option value="EXEMPT_ONLY" ${o.usage_scope === "EXEMPT_ONLY" ? "selected" : ""}>주거·면세호실 전용</option>
          </select>
        </label>
        <label class="r3-fld">메모<input id="oeMemo" class="bass-input" value="${Bass.escapeHtml(o.memo || "")}"></label>
      </div>
      <div style="margin-top:10px;padding:10px;border:1px solid var(--border, rgba(148,163,184,0.25));border-radius:8px;">
        <div style="font-weight:700;font-size:13px;margin-bottom:6px;">📎 첨부 영수증·증빙 파일</div>
        <div id="oeRecList" style="margin-bottom:6px;"></div>
        <div class="bass-row" style="gap:6px;align-items:center;">
          <input id="oeRecFile" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" class="bass-input" style="flex:1;">
          <button id="oeRecUp" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">📤 첨부</button>
        </div>
      </div>
      <div class="bass-row" style="gap:6px;margin-top:10px;">
        <button id="oeSave" class="bass-btn bass-btn--sm bass-btn--primary" type="button">💾 저장</button>
        <button id="oeDel" class="bass-btn bass-btn--sm bass-btn--danger" type="button">🗑️ 삭제</button>
      </div>`);
    let recFiles = [...(o.receipt_files || [])];
    const renderReceipts = () => {
      const box = $m("oeRecList");
      if (!box) return;
      box.innerHTML = recFiles.length
        ? recFiles.map((f) => `<div class="bass-row" style="gap:6px;align-items:center;margin-bottom:4px;">
            <button type="button" class="bass-btn bass-btn--sm oe-rec-open" data-fid="${Bass.escapeHtml(f.id)}" data-fn="${Bass.escapeHtml(f.filename)}" style="min-height:40px;">📎 ${Bass.escapeHtml(f.filename)}</button>
            <button type="button" class="bass-btn bass-btn--sm bass-btn--danger oe-rec-del" data-fid="${Bass.escapeHtml(f.id)}" style="min-height:40px;">삭제</button>
          </div>`).join("")
        : '<div class="bass-muted" style="font-size:12px;">첨부된 영수증이 없습니다.</div>';
      box.querySelectorAll(".oe-rec-open").forEach((b) => b.addEventListener("click", async () => {
        const res = await fetch(`/api/${APP_ID}/outlays/${encodeURIComponent(o.id)}/receipt/${encodeURIComponent(b.dataset.fid)}?branch=${encodeURIComponent(S.currentBranch)}`, { headers: rent3Auth() });
        if (!res.ok) { Bass.updateAppAlert("warning", "영수증 파일을 열지 못했습니다."); return; }
        const url = URL.createObjectURL(await res.blob());
        const w = window.open(url, "_blank", "noopener");
        if (!w) { const a = document.createElement("a"); a.href = url; a.download = b.dataset.fn || "receipt"; a.click(); }
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }));
      box.querySelectorAll(".oe-rec-del").forEach((b) => b.addEventListener("click", async () => {
        if (!window.confirm("이 영수증 파일을 삭제할까요?")) return;
        const res = await Bass.api(APP_ID, `/outlays/${encodeURIComponent(o.id)}/receipt/${encodeURIComponent(b.dataset.fid)}?branch=${encodeURIComponent(S.currentBranch)}`, { method: "DELETE" });
        recFiles = res.receipt_files || [];
        o.receipt_files = recFiles;
        S.taxCache = null;
        renderReceipts();
        Bass.updateAppAlert("success", res.message);
      }));
    };
    renderReceipts();
    $m("oeRecUp").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const f = $m("oeRecFile").files && $m("oeRecFile").files[0];
        if (!f) { Bass.updateAppAlert("warning", "첨부할 파일을 선택해 주세요."); return; }
        const res = await Bass.api(APP_ID, `/outlays/${encodeURIComponent(o.id)}/receipt`, {
          method: "POST",
          body: { branch: S.currentBranch, filename: f.name, content_b64: await fileData(f) },
        });
        recFiles = res.receipt_files || [];
        o.receipt_files = recFiles;
        $m("oeRecFile").value = "";
        S.taxCache = null;
        renderReceipts();
        Bass.updateAppAlert("success", res.message);
      });
    });
    $m("oeSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/outlays/edit", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            outlay_id: o.id,
            category: $m("oeCat").value,
            title: $m("oeTitle").value,
            amount: Number($m("oeAmt").value || 0),
            vendor: $m("oeVendor").value,
            vendor_business_number: $m("oeVendorBiz").value,
            vendor_tax_type: $m("oeVendorTax").value,
            evidence_type: $m("oeEvid").value,
            usage_scope: $m("oeScope").value,
            expense_date: $m("oeDate").value,
            memo: $m("oeMemo").value,
          },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
    $m("oeDel").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        if (!window.confirm(`'${o.title}' (${fmtWon(o.amount)}) 지출을 지울까요?`)) return;
        const res = await Bass.api(APP_ID, "/outlays/delete", { method: "POST", body: { branch: S.currentBranch, outlay_id: o.id } });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  function showRoomTaxBizModal(roomNo) {
    const r = ((S.dash && S.dash.rooms) || []).find((x) => String(x.room_no) === String(roomNo));
    if (!r) { Bass.updateAppAlert("warning", `${roomNo}호 정보를 찾을 수 없습니다.`); return; }
    const ct = r.contract || {};
    const tn = r.tenant || {};
    const E = Bass.escapeHtml;
    const tiOn = Boolean(ct.tax_invoice_requested || r.tax_invoice_requested);
    const crOn = Boolean(ct.cash_receipt_requested || r.cash_receipt_requested);
    const bizNo = ct.tenant_business_number || tn.business_number || "";
    const compName = ct.tenant_company_name || tn.company_name || "";
    const ceoName = ct.tenant_ceo_name || tn.ceo_name || ct.tenant_name || "";
    const email = ct.tenant_email || tn.email || "";
    const bizAddr = ct.tenant_business_address || tn.business_address || "";
    const phone = ct.tenant_phone || tn.phone || "";

    const body = openModal(`🧾 ${E(r.room_no)}호 세금계산서 · 현금영수증 설정`, `
      <div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;line-height:1.5;">
        임차인: <strong>${E(ct.tenant_name || "공실")}</strong> · 저장한 정보는 홈택스 세금계산서·현금영수증 발행 및 CSV 내보내기에 바로 반영됩니다.
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:10px;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;">
        <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:700;cursor:pointer;">
          <input id="rtbTi" type="checkbox" ${tiOn ? "checked" : ""} style="width:18px;height:18px;"> 세금계산서 발행 요청
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:700;cursor:pointer;">
          <input id="rtbCr" type="checkbox" ${crOn ? "checked" : ""} style="width:18px;height:18px;"> 현금영수증 발행 요청
        </label>
      </div>
      <div style="margin-bottom:10px;">
        <button id="rtbScanBiz" type="button" class="bass-btn bass-btn--sm" style="width:100%;min-height:40px;">📷 사업자등록증 사진으로 자동 채우기</button>
      </div>
      <div class="r3-grid">
        <label class="r3-fld">사업자등록번호<input id="rtbBizNo" class="bass-input" value="${E(bizNo)}" placeholder="예: 214-86-12345"></label>
        <label class="r3-fld">상호 / 법인명<input id="rtbComp" class="bass-input" value="${E(compName)}" placeholder="예: (주)한빛상사"></label>
        <label class="r3-fld">대표자명<input id="rtbCeo" class="bass-input" value="${E(ceoName)}" placeholder="예: 홍길동"></label>
        <label class="r3-fld">세금계산서 수신 이메일<input id="rtbEmail" type="email" class="bass-input" value="${E(email)}" placeholder="tax@example.com"></label>
        <label class="r3-fld">현금영수증용 휴대폰번호<input id="rtbPhone" type="tel" class="bass-input" value="${E(phone)}" placeholder="010-0000-0000"></label>
      </div>
      <label class="r3-fld" style="margin-top:6px;">사업자등록상 주소 (미입력 시 호실 주소 사용)
        <input id="rtbAddr" class="bass-input" value="${E(bizAddr)}" placeholder="법인 본점 등 주소가 다를 때 입력">
      </label>
      <div class="bass-row" style="gap:8px;margin-top:12px;">
        <button id="rtbSave" type="button" class="bass-btn bass-btn--primary" style="flex:1;min-height:46px;">💾 저장</button>
      </div>`);

    const scanBtn = body.querySelector("#rtbScanBiz");
    if (scanBtn) {
      scanBtn.addEventListener("click", () => {
        closeModal();
        if (L.showTenantBizRegModal) L.showTenantBizRegModal().catch(Bass.showError);
        else if (L.showBizRegModal) L.showBizRegModal("tenant").catch(Bass.showError);
      });
    }
    body.querySelector("#rtbSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/tax/tenant-biz", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            room_no: String(r.room_no),
            tax_invoice_requested: body.querySelector("#rtbTi").checked,
            cash_receipt_requested: body.querySelector("#rtbCr").checked,
            business_number: body.querySelector("#rtbBizNo").value.trim(),
            company_name: body.querySelector("#rtbComp").value.trim(),
            ceo_name: body.querySelector("#rtbCeo").value.trim(),
            email: body.querySelector("#rtbEmail").value.trim(),
            cash_receipt_phone: body.querySelector("#rtbPhone").value.trim(),
            business_address: body.querySelector("#rtbAddr").value.trim(),
          },
        });
        S.taxCache = null;
        Bass.updateAppAlert("success", res.message || `${r.room_no}호 세금계산서·현금영수증 정보를 저장했습니다.`);
        closeModal();
        await L.refresh();
      });
    });
  }

  Object.assign(L, {
    goTaxView, showExpenseModal, showFeeEvidenceModal, showMgmtFeeModal,
    renderTaxTab, renderBldgTaxTab, showInvoiceStatusModal, showOutlayModal,
    showRoomTaxBizModal,
  });
})();
