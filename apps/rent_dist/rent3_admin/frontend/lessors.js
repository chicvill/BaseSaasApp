/* apps/rent3_admin/frontend/lessors.js — 가맹 임대인 심사 · 월 가맹비 수납/세금계산서 · 전 지점 건물 현황 */
(function () {
  "use strict";
  const A = window.R3A;
  const { APP_ID, elTabContent, fmtWon } = A;
  const S = A.state;

  const FR_LABEL = { PENDING_APPROVAL: "⏳ 가맹 심사 중", ACTIVE: "✅ 가맹 승인", SUSPENDED: "⛔ 이용 정지", REJECTED: "❌ 가맹 반려" };
  const FR_BADGE = { PENDING_APPROVAL: "bass-badge--warn", ACTIVE: "bass-badge--ok", SUSPENDED: "bass-badge--warn", REJECTED: "bass-badge--warn" };

  // 인터넷등기소 발급확인: 번호 복사 → 등기소 열기 → 원본 대조 결과 기록 (누가·언제 확인했는지 남는다)
  function iirosHtml(l, a) {
    const reg = a.registry || {};
    const v = reg.verification;
    const num = reg.issue_number || "";
    return `<div style="border:1px dashed var(--border, #475569);border-radius:8px;padding:6px 8px;margin-top:6px;">
      <div><strong>등기부 원본 확인</strong> (인터넷등기소 발급문서 진위확인)</div>
      <div>AI가 읽은 발급확인번호: <code>${Bass.escapeHtml(num || "읽지 못함 — 서류에서 직접 확인")}</code>
        ${num ? `<button class="bass-btn bass-btn--sm btn-copy-num" data-num="${Bass.escapeHtml(num)}" type="button">번호 복사</button>` : ""}
        <button class="bass-btn bass-btn--sm btn-open-iros" data-num="${Bass.escapeHtml(num)}" type="button">인터넷등기소 열기 ↗</button></div>
      ${v ? `<div style="margin-top:4px;">${v.verified ? "✅ 원본 대조 완료" : "⚠️ 원본과 다름으로 기록"} — ${Bass.escapeHtml(v.verified_by || "")} · ${Bass.escapeHtml(String(v.verified_at || "").slice(0, 16).replace("T", " "))}
        · 조회 번호 <code>${Bass.escapeHtml(v.issue_number || "-")}</code>${v.matches_ai_number ? "" : " (AI가 읽은 번호와 다름)"}${v.note ? `<br>메모: ${Bass.escapeHtml(v.note)}` : ""}</div>` : `<div class="bass-muted" style="margin-top:4px;">아직 원본 대조를 기록하지 않았습니다. 승인하려면 먼저 기록해야 합니다.</div>`}
      <button class="bass-btn bass-btn--sm bass-btn--primary btn-reg-verify" data-id="${l.id}" data-num="${Bass.escapeHtml(num)}" type="button">📝 원본 대조 결과 기록</button>
    </div>`;
  }

  // 국세청 홈택스 사업자등록증 확인: 번호 복사 → 홈택스 열기 → 확인·승인 결과 기록 (승인 시 장부 사업자번호 자동 반영)
  function hometaxBizHtml(l, a) {
    const biz = a.bizreg || {};
    const bchk = biz.check;
    const bv = biz.verification;
    const bno = biz.business_number || "";
    const col = bchk ? ({ ok: "var(--ok)", caution: "var(--warn)", high: "var(--err)" }[bchk.level] || "var(--warn)") : "var(--warn)";
    return `<div style="border:1px dashed var(--border, #475569);border-radius:8px;padding:6px 8px;margin-top:6px;">
      <div><strong>📷 사업자등록증 홈택스 확인·승인</strong> (국세청 홈택스 사업자상태·진위확인)</div>
      <div>사업자등록번호: <code>${Bass.escapeHtml(bno || "미입력 — 원본 사진에서 확인")}</code>
        ${biz.representative_name ? ` · 대표자: <b>${Bass.escapeHtml(biz.representative_name)}</b>` : ""}
        ${biz.company_name ? ` · 상호: ${Bass.escapeHtml(biz.company_name)}` : ""}
        ${biz.tax_type ? ` · (${Bass.escapeHtml(biz.tax_type)})` : ""}
        ${bno ? `<button class="bass-btn bass-btn--sm btn-copy-biz" data-num="${Bass.escapeHtml(bno)}" type="button">사업자번호 복사</button>` : ""}
        <button class="bass-btn bass-btn--sm btn-open-hometax" data-num="${Bass.escapeHtml(bno)}" type="button">국세청 홈택스 열기 ↗</button>
      </div>
      ${bchk ? `<div style="border-left:4px solid ${col};padding:4px 8px;margin-top:4px;">${bchk.auto_pass ? "🟢 10자리 체크섬·대표자 일치" : "🟠 수동 확인 필요"} — ${Bass.escapeHtml(bchk.message)}</div>` : ""}
      ${bv ? `<div style="margin-top:4px;">${bv.verified ? "✅ 홈택스 확인·승인 완료" : "⚠️ 반려됨"} — ${Bass.escapeHtml(bv.verified_by || "")} · ${Bass.escapeHtml(String(bv.verified_at || "").slice(0, 16).replace("T", " "))}
        · 번호 <code>${Bass.escapeHtml(bv.business_number || "-")}</code> (${Bass.escapeHtml(bv.hometax_status || "")})${bv.note ? `<br>메모: ${Bass.escapeHtml(bv.note)}` : ""}</div>`
        : `<div class="bass-muted" style="margin-top:4px;">아직 홈택스 확인·승인을 기록하지 않았습니다. 승인하면 임대인 장부 사업자번호에 반영됩니다.</div>`}
      <button class="bass-btn bass-btn--sm bass-btn--primary btn-biz-verify" data-id="${l.id}" data-num="${Bass.escapeHtml(bno)}" type="button">✅ 홈택스 확인·승인 기록</button>
    </div>`;
  }

  // 가맹 신청 요약: 본인인증·건물·등기부·사업자등록증 자동 대조 결과와 제출된 원본 링크
  function appSummaryHtml(l) {
    const a = l.application || {};
    const s = a.steps || {};
    const chk = (a.registry || {}).check;
    const mark = (ok) => (ok ? "✅" : "⬜");
    const col = chk ? ({ ok: "var(--ok)", caution: "var(--warn)", high: "var(--err)" }[chk.level] || "var(--warn)") : "";
    const idn = a.identity || {};
    return `<div style="font-size:12.5px;margin:4px 0;line-height:1.6;">
      ${mark(s.identity)} 본인인증${idn.verified ? ` (${Bass.escapeHtml(idn.name)}${idn.fake ? " · <b>시연용 가짜 인증</b>" : ""})` : ""}
      · ${mark(s.building)} 건물 주소 · ${mark(s.registry)} 등기부 · ${mark(s.bizreg)} 사업자등록증 · ${mark(s.submitted)} 제출
      ${s.registry ? ` · <button class="bass-btn bass-btn--sm btn-view-reg-att" data-id="${Bass.escapeHtml(l.id)}" type="button">등기부 원본 보기</button>` : ""}
      ${s.bizreg ? ` · <button class="bass-btn bass-btn--sm btn-view-biz-att" data-id="${Bass.escapeHtml(l.id)}" type="button">사업자등록증 원본 보기</button>` : ""}
      ${chk ? `<div style="border-left:4px solid ${col};padding:4px 8px;margin-top:4px;">${chk.auto_pass ? "🟢 자동 대조 일치 (심사 우선)" : "🟠 수동 확인 필요"} — ${Bass.escapeHtml(chk.message)}</div>` : ""}
      ${s.registry ? iirosHtml(l, a) : ""}
      ${s.bizreg ? hometaxBizHtml(l, a) : ""}
    </div>`;
  }

  async function openAuthAttachment(path, errLabel) {
    const tk = Bass.token();
    const resp = await fetch(`${Bass.apiBase(APP_ID)}${path}`, { headers: tk ? { Authorization: "Bearer " + tk } : {} });
    if (!resp.ok) throw new Error(`${errLabel}을 불러오지 못했습니다 (${resp.status})`);
    const blobUrl = URL.createObjectURL(await resp.blob());
    window.open(blobUrl, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  }

  // 💳 가맹비 징수 통보·납부 등록·세금계산서 기록 (앱은 국세청에 직접 발행하지 않는다 — 홈택스에서 발행한 뒤 승인번호를 기록)
  async function loadFeeBox() {
    const box = document.getElementById("feeBox");
    if (!box) return;
    const E = Bass.escapeHtml;
    const won = fmtWon;
    const r = await Bass.api(APP_ID, "/fees");
    const sm = r.summary || {};
    const pl = r.platform || {};
    const et = r.etax || {};
    const chip = (f) => `<span class="bass-badge ${f.status === "PAID" ? "bass-badge--ok" : "bass-badge--warn"}">${E(f.state_label)}</span> <span class="bass-badge ${f.invoice_status === "ISSUED" ? "bass-badge--ok" : ""}">🧾 ${E(f.invoice_label)}</span>`;
    box.innerHTML = `
      <div style="font-size:13px;line-height:1.7;margin-bottom:6px;">청구 <strong>${won(sm.billed)}</strong> · 입금 <strong>${won(sm.paid)}</strong> · 미납 <strong>${won(sm.unpaid)}</strong>${sm.overdue ? ` · <span style="color:var(--err);font-weight:700;">연체 ${sm.overdue}건</span>` : ""}
        ${sm.invoice_waiting ? ` · <span style="color:var(--warn);font-weight:700;">🧾 세금계산서 발행 대기 ${sm.invoice_waiting}건</span>` : ""}</div>
      <div class="bass-muted" style="font-size:12px;margin-bottom:6px;">${et.enabled ? `🧾 전자세금계산서 API 연계 켜짐(${et.sandbox ? "테스트 키 · 국세청 미연동" : "운영 키"}) — ${et.auto ? "납부 등록 즉시 자동 발행" : "[🧾 API로 발행] 단추로 발행"}${et.webhook_configured ? "" : " · ⚠️ 웹훅 서명 키 없음(상태 확인 단추로만 결과 반영)"}` : `⚪ 전자세금계산서 API 연계 꺼짐 — 홈택스에서 발행한 뒤 승인번호를 기록하세요.${(et.missing || []).length ? ` (설정 필요: ${E((et.missing || []).join(", "))})` : ""}`}</div>
      <div class="bass-muted" style="font-size:12px;margin-bottom:6px;">${r.auto ? "🟢 자동 청구·통보 켜짐 — 매달 화면을 열 때 이번 달 청구가 없으면 만들어 통보합니다." : "⚪ 자동 청구·통보 꺼짐 — 월 가맹비 금액과 공급자 사업자번호를 확인한 뒤 서버 환경변수 RENT3_FEE_AUTO=1 로 켜세요. 그 전에는 아래 [이번 달 청구·통보 만들기]로 직접 만듭니다."}</div>
      ${pl.business_number ? "" : `<div class="bass-muted" style="font-size:12px;margin-bottom:6px;">⚠️ 공급자(플랫폼) 사업자번호가 서버 환경변수(RENT3_PLATFORM_BIZ_NO)에 없어 CSV·장부 경비에 비어 보입니다.</div>`}
      ${(r.fees || []).map((f) => `<div class="fee-row" data-id="${E(f.id)}" style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;line-height:1.6;">
          <strong>${E(f.billing_month)}</strong> · ${E(f.lessor_name)} (${E(f.branch)}) · <strong>${won(f.total_amount)}</strong> <span class="bass-muted">(공급가 ${won(f.supply_amount)} + 부가세 ${won(f.vat_amount)})</span> · 기한 ${E(f.due_date)}<br>
          ${chip(f)}${f.receipt_type === "CASH_RECEIPT" && f.invoice_status === "ISSUED" ? ` <span class="bass-badge">💵 현금영수증</span>` : ""}${f.paid_at ? ` <span class="bass-muted">입금 ${E(f.paid_at)}</span>` : ""}${f.invoice_nts_no ? ` <code>${E(f.invoice_nts_no)}</code>` : ""}<br>
          ${f.status === "NOTICED" ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary fee-paid" style="min-height:44px;">💰 납부 등록</button>` : ""}
          ${f.invoice_error ? `<span style="color:var(--err);font-size:12.5px;">⚠️ ${E(f.invoice_error)}</span><br>` : ""}
          ${f.status === "PAID" && ["NONE", "FAILED"].includes(f.invoice_status) ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary fee-card" style="min-height:44px;">📋 발급 정보 · 홈택스</button>` : ""}
          ${f.status === "PAID" && ["NONE", "FAILED"].includes(f.invoice_status) && et.enabled ? `<button type="button" class="bass-btn bass-btn--sm fee-api" style="min-height:44px;">🧾 API로 발행</button>` : ""}
          ${f.invoice_status === "PENDING" ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary fee-refresh" style="min-height:44px;">🔄 발행 상태 확인</button>` : ""}
          ${f.status === "PAID" && ["NONE", "FAILED"].includes(f.invoice_status) ? `<button type="button" class="bass-btn bass-btn--sm fee-inv" style="min-height:44px;">✍️ 홈택스 발행분 승인번호 기록</button>` : ""}
          ${f.invoice_status === "ISSUED" ? `<button type="button" class="bass-btn bass-btn--sm fee-invcancel" style="min-height:44px;">✖ 발행 기록 취소</button>` : ""}
        </div>`).join("") || '<div class="bass-muted">청구 내역이 없습니다. 월 가맹비가 있는 가맹 임대인에게 매달 자동으로 청구됩니다.</div>'}
      <div class="bass-row" style="gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button id="feeGen" type="button" class="bass-btn bass-btn--sm" style="min-height:44px;">🔔 이번 달 청구·통보 만들기</button>
        <button id="feeCsv" type="button" class="bass-btn bass-btn--sm" style="min-height:44px;">📥 홈택스 발행용 목록(CSV)</button>
        <select id="feeLessor" class="bass-select" style="min-height:44px;">${(r.lessors || []).map((l) => `<option value="${E(l.id)}">${E(l.name)} · ${E(l.branch)} (${won(l.app_fee)})</option>`).join("")}</select>
        <button id="feePlan" type="button" class="bass-btn bass-btn--sm" style="min-height:44px;">⚙️ 월 가맹비 설정</button>
      </div>`;
    const fid = (el) => el.closest(".fee-row").dataset.id;
    box.querySelectorAll(".fee-paid").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      const amt = Number((window.prompt(`입금액(원) — 청구액 ${won(f.total_amount)}과 같아야 합니다.`, String(f.total_amount)) || "").replace(/\D/g, ""));
      if (!amt) return;
      const date = (window.prompt("입금일 (YYYY-MM-DD)", new Date().toISOString().slice(0, 10)) || "").trim();
      if (!date) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/paid`, { method: "POST", body: { amount: amt, paid_date: date } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    }));
    // 📋 홈택스 수동 발급: 값을 복사해 홈택스에 입력하고, 끝나면 승인번호를 기록한다(앱은 국세청에 직접 발행하지 않음)
    const recordFee = (f) => {
      const no = (window.prompt("홈택스 발급 후 국세청 승인번호 24자리 (예: 20261116-41000000-12345678)") || "").trim();
      if (!no) return;
      const date = (window.prompt("작성일 (YYYY-MM-DD)", new Date().toISOString().slice(0, 10)) || "").trim();
      Bass.withLock(null, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/invoice`, { method: "POST", body: { nts_confirm_no: no, issue_date: date } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    };
    const recordCash = (f) => {
      const no = (window.prompt("홈택스 현금영수증 발급 후 승인번호 (숫자 6~12자리)") || "").trim();
      if (!no) return;
      const date = (window.prompt("발급일 (YYYY-MM-DD)", new Date().toISOString().slice(0, 10)) || "").trim();
      Bass.withLock(null, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/cash-receipt`, { method: "POST", body: { approval_no: no, issue_date: date } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    };
    box.querySelectorAll(".fee-card").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      Bass.withLock(this, async () => {
        const { card } = await Bass.api(APP_ID, `/fees/${f.id}/invoice-card`);
        R3Tax.openCard({
          title: card.title, writeDate: card.write_date, purpose: card.purpose, taxType: card.tax_type,
          supplier: card.supplier, buyer: card.buyer, items: card.items, note: card.note,
          missing: card.missing, cash: card.cash, taxAvailable: card.tax_available,
          onRecord: (mode) => (mode === "cash" ? recordCash(f) : recordFee(f)),
        });
      });
    }));
    box.querySelectorAll(".fee-api").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      if (!window.confirm(`${f.lessor_name}에게 ${won(f.total_amount)} 전자세금계산서를 API로 발행합니다.${et.sandbox ? "\n(테스트 키라 국세청에는 전송되지 않습니다)" : "\n발행하면 국세청에 전송됩니다."}\n계속할까요?`)) return;
      Bass.withLock(this, async () => {
        try { const res = await Bass.api(APP_ID, `/fees/${f.id}/invoice-auto`, { method: "POST", body: {} }); Bass.updateAppAlert("success", res.message); }
        finally { await loadFeeBox(); }
      });
    }));
    box.querySelectorAll(".fee-refresh").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/invoice-refresh`, { method: "POST", body: {} });
        Bass.updateAppAlert(res.fee.invoice_status === "ISSUED" ? "success" : "warning", res.message);
        await loadFeeBox();
      });
    }));
    box.querySelectorAll(".fee-inv").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      window.alert(`홈택스에서 ${f.lessor_name} (사업자번호 ${f.lessor_business_number || "미승인"})에게 ${won(f.total_amount)}(공급가 ${won(f.supply_amount)} + 부가세 ${won(f.vat_amount)}) 전자세금계산서를 발행한 뒤, 승인번호 24자리를 입력해 주세요.`);
      const no = (window.prompt("국세청 승인번호 24자리 (예: 20261116-41000000-12345678)") || "").trim();
      if (!no) return;
      const date = (window.prompt("작성일 (YYYY-MM-DD)", new Date().toISOString().slice(0, 10)) || "").trim();
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/invoice`, { method: "POST", body: { nts_confirm_no: no, issue_date: date } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    }));
    box.querySelectorAll(".fee-invcancel").forEach((b) => b.addEventListener("click", function () {
      const f = r.fees.find((x) => x.id === fid(this));
      const memo = (window.prompt(`세금계산서(${f.invoice_nts_no}) 기록을 취소합니다. 취소 사유를 적어 주세요.`) || "").trim();
      if (!memo) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/fees/${f.id}/invoice-cancel`, { method: "POST", body: { memo } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    }));
    document.getElementById("feeGen").addEventListener("click", function () {
      Bass.withLock(this, async () => { const res = await Bass.api(APP_ID, "/fees/generate", { method: "POST", body: {} }); Bass.updateAppAlert("success", res.message); await loadFeeBox(); });
    });
    document.getElementById("feeCsv").addEventListener("click", async () => {
      const resp = await fetch(`${Bass.apiBase(APP_ID)}/fees/export-hometax-csv`, { headers: { Authorization: "Bearer " + Bass.token() } });
      if (!resp.ok) { Bass.updateAppAlert("error", "내려받지 못했습니다."); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await resp.blob());
      a.download = "franchise_fee_hometax.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    document.getElementById("feePlan").addEventListener("click", function () {
      const id = document.getElementById("feeLessor").value;
      const cur = (r.lessors.find((l) => l.id === id) || {}).app_fee || 0;
      const v = window.prompt("월 가맹비(원, 부가세 포함 금액). 0 이면 청구하지 않습니다.", String(cur));
      if (v === null) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/lessors/${encodeURIComponent(id)}/fee-plan`, { method: "POST", body: { app_fee: Number(String(v).replace(/\D/g, "") || 0) } });
        Bass.updateAppAlert("success", res.message);
        await loadFeeBox();
      });
    });
  }

  const TP_BADGE_LBL = {
    UNREGISTERED: "개인(비사업자)",
    INDIVIDUAL_EXEMPT: "개인 면세(주택임대)",
    INDIVIDUAL_TAXABLE: "개인 과세·겸영",
    CORPORATION: "법인 임대사업자",
    NONPROFIT_CLAN: "종중·비영리",
  };

  function profileBadgeHtml(bp) {
    if (!bp) return "";
    const tags = [];
    const op = bp.operating_profile || {};
    const own = Array.isArray(op.ownership_options) ? op.ownership_options : [];
    const props = Array.isArray(op.property_types) ? op.property_types : [];
    const ctrs = Array.isArray(op.contract_modes) ? op.contract_modes : [];
    if (bp.taxpayer_type && TP_BADGE_LBL[bp.taxpayer_type]) tags.push(TP_BADGE_LBL[bp.taxpayer_type]);
    if (bp.is_registered_rental) tags.push("🏛️ 등록임대");
    if (own.includes("co_ownership")) tags.push("👫 공동명의");
    if (own.includes("entrusted_mgmt")) tags.push("🤝 위탁관리");
    if (bp.is_multifamily) tags.push("다가구");
    if (props.includes("commercial_law_pro")) tags.push("🏪 상가특화");
    if (props.includes("short_term_goshiwon")) tags.push("🏨 단기·고시원");
    if (props.includes("special_nonres")) tags.push("🅿️ 특수자산");
    if (ctrs.includes("sublease")) tags.push("전대차");
    if (ctrs.includes("public_three_party")) tags.push("LH·SH 3자");
    const mods = Array.isArray(op.modules) ? op.modules : [];
    if (mods.length) tags.push(`모듈 ${mods.length}개`);
    if (!tags.length) return "";
    return `<div style="margin:3px 0;">${tags.map((t) => `<span class="op-chip">${Bass.escapeHtml(t)}</span>`).join("")}</div>`;
  }

  function renderOnboardTab() {
    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>➕ 1단계: 신규 임대인(로그인 계정) 및 건물 등록</h3>
        <div class="bass-muted" style="font-size:12.5px;margin-bottom:8px;">관리인이 임대인 로그인 계정과 건물을 먼저 생성하고, 아래 2단계에서 호실을 일괄 생성하면 <strong>임대인이 로그인 후 사진·방향·임대조건을 수정·보완</strong>할 수 있습니다.</div>
        <div class="field-grid" style="margin:10px 0;">
          <div><label class="bass-label">지점 코드 *</label><input id="nlBranch" class="bass-input" placeholder="예: gangnam"></div>
          <div><label class="bass-label">건물명 *</label><input id="nlBldg" class="bass-input" placeholder="예: 강남스타빌"></div>
          <div><label class="bass-label">임대인 성명 *</label><input id="nlName" class="bass-input" placeholder="예: 오건물"></div>
          <div><label class="bass-label">로그인 아이디 (미입력 시 지점코드)</label><input id="nlUser" class="bass-input" placeholder="예: gangnam_owner"></div>
          <div><label class="bass-label">초기 비밀번호 (미입력 시 자동발급)</label><input id="nlPass" class="bass-input" placeholder="비워두면 안전한 임시비번 발급"></div>
          <div><label class="bass-label">연락처</label><input id="nlPhone" class="bass-input" placeholder="010-5555-7777"></div>
          <div><label class="bass-label">소재지 주소</label><input id="nlAddr" class="bass-input" placeholder="서울 강남구 역삼동 ..."></div>
          <div><label class="bass-label">월 SaaS 이용료(원)</label><input id="nlFee" type="number" class="bass-input" value="33000"></div>
        </div>

        <div id="nlProfilePanel" class="op-panel">
          <div class="op-head">
            <strong style="font-size:14.5px;color:#0f172a;">🧩 임대 및 관리 유형 선택 (3축 맞춤 구성 · 7종 전체 지원)</strong>
            <span class="bass-muted" style="font-size:12px;">대표 프리셋을 고른 뒤 아래 3축에서 법인+다가구+등록임대 등 자유롭게 복합 선택할 수 있습니다.</span>
          </div>

          <div class="op-sub" style="margin-top:0;">0. 빠른 프리셋 (1클릭 자동 선택)</div>
          <div class="op-presets" id="nlPresets">
            <button type="button" class="op-preset is-on" data-op-preset="personal_housing">🏠 개인 원룸·다가구</button>
            <button type="button" class="op-preset" data-op-preset="co_ownership">👫 부부·가족 공동명의</button>
            <button type="button" class="op-preset" data-op-preset="commercial_mixed">🏪 상가·겸영 (상임법 특화)</button>
            <button type="button" class="op-preset" data-op-preset="registered_rental">🏛️ 지자체 등록 주택임대</button>
            <button type="button" class="op-preset" data-op-preset="corporation">🏢 법인 임대사업자</button>
            <button type="button" class="op-preset" data-op-preset="short_term_goshiwon">🏨 고시원·단기임대</button>
            <button type="button" class="op-preset" data-op-preset="entrusted_mgmt">🤝 위탁관리·대행</button>
          </div>

          <div class="op-grid">
            <div class="op-axis">
              <div class="op-axis__title">축 ① 소유 · 사업자 구조</div>
              <div class="op-sub">(A) 세무 · 사업자 형태 (택 1)</div>
              <label class="op-opt"><input type="radio" name="nlTaxpayer" value="UNREGISTERED" checked><span><strong>개인 (비사업자)</strong> · 수납·계약·연말정산</span></label>
              <label class="op-opt"><input type="radio" name="nlTaxpayer" value="INDIVIDUAL_EXEMPT"><span><strong>개인 면세사업자</strong> · 2월 주택임대 현황신고</span></label>
              <label class="op-opt"><input type="radio" name="nlTaxpayer" value="INDIVIDUAL_TAXABLE"><span><strong>개인 과세·겸영사업자</strong> · 부가세·세금계산서</span></label>
              <label class="op-opt"><input type="radio" name="nlTaxpayer" value="CORPORATION"><span><strong>법인 임대사업자</strong> · 결재·의사록·세무사 ZIP</span></label>
              <label class="op-opt"><input type="radio" name="nlTaxpayer" value="NONPROFIT_CLAN"><span><strong>종중 · 종교단체 · 비영리법인</strong> · 고유번호증 수익사업 분리</span></label>

              <div id="nlCorpRolesBox" class="op-subbox" style="display:none;">
                <div style="font-weight:800;margin-bottom:4px;">법인 구성원 (결재선 · 계정 범위)</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px 12px;">
                  <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="nl-corp-role" value="대표" checked disabled> 대표(필수)</label>
                  <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="nl-corp-role" value="임원"> 임원</label>
                  <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="nl-corp-role" value="경리"> 경리</label>
                  <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="nl-corp-role" value="현장 관리인"> 현장 관리인</label>
                  <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="nl-corp-role" value="세무사"> 세무사</label>
                </div>
              </div>

              <div id="nlNonprofitBox" class="op-subbox" style="display:none;">
                <div style="font-weight:800;margin-bottom:4px;">⛪ 비영리·종중 수익사업 설정</div>
                <div style="display:grid;grid-template-columns:1fr 90px;gap:6px;">
                  <input id="nlNpUniqueNo" class="bass-input" placeholder="고유번호증 (예: 123-82-00000)" style="min-height:34px;font-size:12.5px;">
                  <input id="nlNpReserve" type="number" class="bass-input" value="50" min="0" max="100" title="준비금 비율(%)" style="min-height:34px;font-size:12.5px;">
                </div>
              </div>

              <div class="op-sub">(B) 소유 · 법정 의무 추가 옵션</div>
              <label class="op-opt"><input type="checkbox" class="nl-own-opt" value="registered_rental"><span><strong>지자체 등록 주택임대사업자</strong> · 5% 상한·3개월 신고·보증보험</span></label>
              <div id="nlRegTypeBox" class="op-subbox" style="display:none;">
                <label style="display:inline-flex;align-items:center;gap:6px;">등록 유형:
                  <select id="nlRegType" class="bass-select" style="width:auto;min-height:32px;padding:2px 8px;font-size:12.5px;">
                    <option value="LONG_10Y">10년 장기 일반민간임대</option>
                    <option value="SHORT_6Y">6년 단기 민간임대</option>
                  </select>
                </label>
              </div>
              <label class="op-opt"><input type="checkbox" class="nl-own-opt" value="co_ownership"><span><strong>공동명의 (부부·가족)</strong> · 지분율(%)별 종소세 자동 안분</span></label>
              <div id="nlCoOwnerBox" class="op-subbox" style="display:none;">
                <div style="font-weight:800;margin-bottom:4px;">👫 공동소유자 지분 설정 (합계 100%)</div>
                <div style="display:grid;grid-template-columns:1fr 74px;gap:5px;margin-bottom:4px;">
                  <input id="nlCo1Name" class="bass-input" placeholder="대표 소유자명" style="min-height:34px;font-size:12.5px;">
                  <input id="nlCo1Pct" type="number" class="bass-input" value="50" min="1" max="99" style="min-height:34px;font-size:12.5px;">
                </div>
                <div style="display:grid;grid-template-columns:1fr 74px;gap:5px;">
                  <input id="nlCo2Name" class="bass-input" placeholder="공동 소유자명" style="min-height:34px;font-size:12.5px;">
                  <input id="nlCo2Pct" type="number" class="bass-input" value="50" min="1" max="99" style="min-height:34px;font-size:12.5px;">
                </div>
              </div>
              <label class="op-opt"><input type="checkbox" class="nl-own-opt" value="entrusted_mgmt"><span><strong>위탁관리 · 대리 운영</strong> · 관리수수료(%)·소유자 월 정산서</span></label>
              <div id="nlEntrustBox" class="op-subbox" style="display:none;">
                <div style="font-weight:800;margin-bottom:4px;">🤝 위탁관리 정산 설정</div>
                <div style="display:grid;grid-template-columns:1fr 80px;gap:5px;margin-bottom:4px;">
                  <input id="nlEnOwner" class="bass-input" placeholder="원소유자(건물주) 성명" style="min-height:34px;font-size:12.5px;">
                  <input id="nlEnFee" type="number" step="0.5" class="bass-input" value="5" min="0" max="50" title="수수료율(%)" style="min-height:34px;font-size:12.5px;">
                </div>
                <input id="nlEnAcct" class="bass-input" placeholder="소유자 정산 송금 계좌 (선택)" style="min-height:34px;font-size:12.5px;">
              </div>
            </div>

            <div class="op-axis">
              <div class="op-axis__title">축 ② 물건 · 적용 법령 (중복 가능)</div>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="residential_housing" checked><span><strong>주거용 주택</strong> · 원룸·다세대·오피스텔(주임법 2기 연체)</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="multifamily_single_reg"><span><strong>다가구주택 (단일 등기부)</strong> · 등기부 1회 갱신 시 전 호실 반영</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="commercial_basic"><span><strong>상가 · 사무실 (기본)</strong> · 부가세 10% · 전자세금계산서</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="commercial_law_pro"><span><strong>상가임대차 특화</strong> · 3기 연체·10년 갱신·환산보증금 5%·권리금·계량기 검침</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="short_term_goshiwon"><span><strong>단기임대 · 고시원 · 원룸텔 · 기숙사</strong> · 일/주/월 선불·예치금·입퇴실판</span></label>
              <div id="nlShortTermBox" class="op-subbox" style="display:none;">
                <label style="display:inline-flex;align-items:center;gap:6px;">선불 과금 단위:
                  <select id="nlStUnit" class="bass-select" style="width:auto;min-height:32px;padding:2px 8px;font-size:12.5px;">
                    <option value="MONTHLY">월 단위(30일 일할)</option>
                    <option value="WEEKLY">주 단위(7일)</option>
                    <option value="DAILY">일 단위</option>
                  </select>
                </label>
              </div>
              <label class="op-opt"><input type="checkbox" class="nl-prop-opt" value="special_nonres"><span><strong>비주거 특수자산</strong> · 월정기 주차장·창고·지산·토지 대장</span></label>
              <div id="nlSpecialBox" class="op-subbox" style="display:none;">
                <label style="display:inline-flex;align-items:center;gap:6px;">대표 자산:
                  <select id="nlSpecKind" class="bass-select" style="width:auto;min-height:32px;padding:2px 8px;font-size:12.5px;">
                    <option value="PARKING">월정기 주차장 (차량번호·구획)</option>
                    <option value="STORAGE">공유창고·물류창고</option>
                    <option value="KNOWLEDGE_CENTER">지식산업센터·공장</option>
                    <option value="LAND">토지·나대지·농지</option>
                  </select>
                </label>
              </div>
            </div>

            <div class="op-axis">
              <div class="op-axis__title">축 ③ 계약 구조 &amp; 업무 모듈 ON/OFF</div>
              <div class="op-sub">(A) 계약 당사자 구조</div>
              <label class="op-opt"><input type="checkbox" class="nl-ctr-opt" value="direct_two_party" checked><span><strong>일반 직거래 (임대인 ↔ 임차인 2자)</strong></span></label>
              <label class="op-opt"><input type="checkbox" class="nl-ctr-opt" value="sublease"><span><strong>전대차 · 서브리스</strong> · 원임대인 전대 동의서 관리</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-ctr-opt" value="public_three_party"><span><strong>공공지원 3자 계약 (LH·SH)</strong> · 공사 보증금 · 입주자 월세 분리 원장</span></label>

              <div class="op-sub">(B) 사용할 업무 모듈 (체크한 메뉴만 구성)</div>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="ledger_billing" checked disabled><span><strong>호실 · 수납 장부 · 연체 관리</strong> <span class="op-badge-ok">필수</span></span></label>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="tenant_chat" checked><span>임차인 채팅 · 고장/수리 요청</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="direct_contract" checked><span>직거래 전자계약 · 공실 포털 홍보</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="sms_auto_match" checked><span>SMS 입금 자동 매칭</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="expenses_ai" checked><span>지출경비 · AI 영수증 / 카드·통장 엑셀</span></label>
              <label class="op-opt"><input type="checkbox" class="nl-mod-opt" value="mgmt_fee_basis"><span>관리비 산출근거</span></label>
              <label class="op-opt" id="nlModNonRentalLbl"><input type="checkbox" class="nl-mod-opt" value="non_rental_sales" disabled><span>법인 외 겸업 매출 (SW · 제품 판매 등)</span></label>
            </div>
          </div>

          <div id="nlProfilePreview" class="op-preview"></div>
        </div>

        <button id="btnAddLessor" class="bass-btn bass-btn--primary" type="button">🏢 임대인(로그인 가능) 및 건물 생성</button>
        <div id="nlCreatedCreds" style="display:none;margin-top:10px;padding:10px 12px;border-radius:12px;background:#f0fdf4;border:1px solid #86efac;font-size:13px;line-height:1.6;"></div>
      </div>

      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🏢 2단계: 호실 일괄 생성 (자동 생성 / 엑셀 업로드 선택)</h3>
        <div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;">신축·공실 건물은 <strong>자동 생성</strong>, 호실별 조건이 제각각인 건물은 <strong>엑셀(CSV/XLSX) 업로드</strong> 중 편한 방법을 선택해 생성하세요.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
          <label class="bass-label" style="margin:0;">대상 건물</label>
          <select id="rgBranch" class="bass-select" style="min-width:200px;">
            ${((S.ov && S.ov.branches) || []).map((b) => `<option value="${Bass.escapeHtml(b.branch)}">${Bass.escapeHtml(b.building_name)} (${Bass.escapeHtml(b.branch)})</option>`).join("")}
          </select>
          <button id="rgTabAuto" type="button" class="bass-btn bass-btn--sm bass-btn--primary">⚡ 층·호실 자동 생성</button>
          <button id="rgTabExcel" type="button" class="bass-btn bass-btn--sm">📊 엑셀(CSV/XLSX) 업로드</button>
        </div>

        <div id="rgPanelAuto">
          <div class="field-grid" style="margin:8px 0;">
            <div><label class="bass-label">시작 층</label><input id="rgFloorStart" type="number" class="bass-input" value="2" min="1" max="50"></div>
            <div><label class="bass-label">종료 층</label><input id="rgFloorEnd" type="number" class="bass-input" value="5" min="1" max="50"></div>
            <div><label class="bass-label">층당 호실 수</label><input id="rgPerFloor" type="number" class="bass-input" value="4" min="1" max="50"></div>
            <div><label class="bass-label">기본 전용면적(㎡)</label><input id="rgArea" type="number" step="0.5" class="bass-input" value="23.0"></div>
            <div><label class="bass-label">기본 방향</label><input id="rgDir" class="bass-input" value="남향" placeholder="예: 남향"></div>
            <div><label class="bass-label">기본 보증금(원)</label><input id="rgDep" type="number" class="bass-input" value="5000000"></div>
            <div><label class="bass-label">기본 월세(원)</label><input id="rgRent" type="number" class="bass-input" value="450000"></div>
            <div><label class="bass-label">기본 관리비(원)</label><input id="rgMaint" type="number" class="bass-input" value="60000"></div>
            <div><label class="bass-label">기본 청소비(원)</label><input id="rgClean" type="number" class="bass-input" value="70000"></div>
            <div><label class="bass-label">유형</label>
              <select id="rgCat" class="bass-select">
                <option value="주거용 원룸">주거용 원룸</option>
                <option value="오피스텔">오피스텔</option>
                <option value="상가/사무실">상가/사무실</option>
              </select>
            </div>
          </div>
          <div style="margin:6px 0 10px;">
            <label class="bass-label">기본 옵션 (쉼표 구분)</label>
            <input id="rgOpts" class="bass-input" style="width:100%;" value="시스템 에어컨,드럼 세탁기,빌트인 냉장고,인덕션 쿡탑,디지털 도어락">
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;margin-bottom:10px;cursor:pointer;">
            <input id="rgPubAuto" type="checkbox"> 생성 즉시 공개 매물로 게시 (체크 해제 시 비공개 생성 → 임대인 보완 후 공개)
          </label>
          <button id="btnAutoGenRooms" type="button" class="bass-btn bass-btn--primary">⚡ 호실 일괄 자동 생성</button>
        </div>

        <div id="rgPanelExcel" style="display:none;">
          <div class="bass-row" style="gap:8px;flex-wrap:wrap;margin:8px 0;">
            <button id="btnDlRoomTpl" type="button" class="bass-btn bass-btn--sm">📥 표준 엑셀 양식 다운로드 (.csv)</button>
            <span class="bass-muted" style="font-size:12px;">열: 호실 · 층 · 전용면적(㎡) · 방향 · 보증금 · 월세 · 관리비 · 청소비 · 옵션 · 유형 · 비고</span>
          </div>
          <div class="bass-row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0;">
            <input id="rgExcelFile" type="file" accept=".xlsx,.csv" class="bass-input" style="max-width:320px;">
            <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;">
              <input id="rgOverwrite" type="checkbox"> 기존 공실 호실 덮어쓰기
            </label>
            <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;">
              <input id="rgPubExcel" type="checkbox"> 생성 즉시 공개
            </label>
          </div>
          <button id="btnUploadRoomExcel" type="button" class="bass-btn bass-btn--primary">📤 엑셀 파일로 호실 일괄 생성</button>
        </div>
      </div>
    `;

    const OP_TP_LABEL = {
      UNREGISTERED: "개인(비사업자)",
      INDIVIDUAL_EXEMPT: "개인 면세(주택임대)",
      INDIVIDUAL_TAXABLE: "개인 과세·겸영",
      CORPORATION: "법인 임대사업자",
      NONPROFIT_CLAN: "종중·비영리법인",
    };
    const OP_MOD_LABEL = {
      ledger_billing: "호실·수납",
      tenant_chat: "임차인 채팅",
      direct_contract: "직거래 전자계약",
      sms_auto_match: "SMS 자동매칭",
      expenses_ai: "지출·AI 영수증",
      mgmt_fee_basis: "관리비 산출근거",
      non_rental_sales: "법인 겸업매출",
    };
    const OP_PRESETS = {
      personal_housing: {
        taxpayer: "UNREGISTERED",
        own: [],
        props: ["residential_housing", "multifamily_single_reg"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
        corpRoles: ["대표"],
      },
      co_ownership: {
        taxpayer: "INDIVIDUAL_EXEMPT",
        own: ["co_ownership"],
        props: ["residential_housing", "multifamily_single_reg"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
        corpRoles: ["대표"],
      },
      commercial_mixed: {
        taxpayer: "INDIVIDUAL_TAXABLE",
        own: [],
        props: ["residential_housing", "commercial_basic", "commercial_law_pro"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis"],
        corpRoles: ["대표"],
      },
      registered_rental: {
        taxpayer: "INDIVIDUAL_EXEMPT",
        own: ["registered_rental"],
        props: ["residential_housing"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
        corpRoles: ["대표"],
      },
      corporation: {
        taxpayer: "CORPORATION",
        own: [],
        props: ["residential_housing", "commercial_basic", "commercial_law_pro"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis", "non_rental_sales"],
        corpRoles: ["대표", "임원", "경리", "세무사"],
      },
      short_term_goshiwon: {
        taxpayer: "INDIVIDUAL_TAXABLE",
        own: [],
        props: ["residential_housing", "short_term_goshiwon"],
        ctrs: ["direct_two_party"],
        mods: ["ledger_billing", "tenant_chat", "sms_auto_match", "expenses_ai"],
        corpRoles: ["대표"],
      },
      entrusted_mgmt: {
        taxpayer: "INDIVIDUAL_TAXABLE",
        own: ["entrusted_mgmt"],
        props: ["residential_housing", "commercial_basic"],
        ctrs: ["direct_two_party", "sublease"],
        mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis"],
        corpRoles: ["대표"],
      },
    };
    let activeOpPreset = "personal_housing";

    function readOperatingProfile() {
      const tpEl = elTabContent.querySelector('input[name="nlTaxpayer"]:checked');
      const taxpayer_type = tpEl ? tpEl.value : "UNREGISTERED";
      const ownership_options = [...elTabContent.querySelectorAll(".nl-own-opt:checked")].map((i) => i.value);
      const property_types = [...elTabContent.querySelectorAll(".nl-prop-opt:checked")].map((i) => i.value);
      const contract_modes = [...elTabContent.querySelectorAll(".nl-ctr-opt:checked")].map((i) => i.value);
      const modules = [...elTabContent.querySelectorAll(".nl-mod-opt:checked")].filter((i) => !i.disabled || i.value === "ledger_billing").map((i) => i.value);
      const corp_roles = taxpayer_type === "CORPORATION"
        ? [...elTabContent.querySelectorAll(".nl-corp-role:checked")].map((i) => i.value)
        : [];
      const regTypeEl = document.getElementById("nlRegType");
      const co_owners = ownership_options.includes("co_ownership") ? [
        { name: (document.getElementById("nlCo1Name") && document.getElementById("nlCo1Name").value.trim()) || (document.getElementById("nlName") && document.getElementById("nlName").value.trim()) || "대표 소유자", share_pct: Number((document.getElementById("nlCo1Pct") && document.getElementById("nlCo1Pct").value) || 50), is_representative: true },
        { name: (document.getElementById("nlCo2Name") && document.getElementById("nlCo2Name").value.trim()) || "공동 소유자", share_pct: Number((document.getElementById("nlCo2Pct") && document.getElementById("nlCo2Pct").value) || 50), is_representative: false },
      ] : [];
      const entrust_config = (ownership_options.includes("entrusted_mgmt") || contract_modes.includes("sublease")) ? {
        owner_name: (document.getElementById("nlEnOwner") && document.getElementById("nlEnOwner").value.trim()) || "",
        owner_account: (document.getElementById("nlEnAcct") && document.getElementById("nlEnAcct").value.trim()) || "",
        fee_rate_pct: Number((document.getElementById("nlEnFee") && document.getElementById("nlEnFee").value) || 5),
      } : {};
      const short_term_config = property_types.includes("short_term_goshiwon") ? {
        billing_unit: (document.getElementById("nlStUnit") && document.getElementById("nlStUnit").value) || "MONTHLY",
        default_deposit: 0,
        default_cleaning_fee: 50000,
      } : {};
      const nonprofit_config = taxpayer_type === "NONPROFIT_CLAN" ? {
        unique_no: (document.getElementById("nlNpUniqueNo") && document.getElementById("nlNpUniqueNo").value.trim()) || "",
        profit_biz_started: true,
        reserve_rate_pct: Number((document.getElementById("nlNpReserve") && document.getElementById("nlNpReserve").value) || 50),
      } : {};
      return {
        preset: activeOpPreset,
        taxpayer_type,
        ownership_options,
        rental_reg_type: ownership_options.includes("registered_rental") && regTypeEl ? regTypeEl.value : "",
        property_types: property_types.length ? property_types : ["residential_housing"],
        contract_modes: contract_modes.length ? contract_modes : ["direct_two_party"],
        modules: modules.includes("ledger_billing") ? modules : ["ledger_billing", ...modules],
        corp_roles,
        co_owners,
        entrust_config,
        short_term_config,
        nonprofit_config,
        special_asset_kind: property_types.includes("special_nonres") && document.getElementById("nlSpecKind") ? document.getElementById("nlSpecKind").value : "",
      };
    }

    function syncOperatingProfileUi() {
      const tpEl = elTabContent.querySelector('input[name="nlTaxpayer"]:checked');
      const tp = tpEl ? tpEl.value : "UNREGISTERED";
      const isCorp = tp === "CORPORATION";
      const toggleBox = (id, show) => { const el = document.getElementById(id); if (el) el.style.display = show ? "block" : "none"; };
      const isChk = (sel) => { const el = elTabContent.querySelector(sel); return Boolean(el && el.checked); };
      toggleBox("nlCorpRolesBox", isCorp);
      toggleBox("nlNonprofitBox", tp === "NONPROFIT_CLAN");
      toggleBox("nlRegTypeBox", isChk('.nl-own-opt[value="registered_rental"]'));
      toggleBox("nlCoOwnerBox", isChk('.nl-own-opt[value="co_ownership"]'));
      toggleBox("nlEntrustBox", isChk('.nl-own-opt[value="entrusted_mgmt"]') || isChk('.nl-ctr-opt[value="sublease"]'));
      toggleBox("nlShortTermBox", isChk('.nl-prop-opt[value="short_term_goshiwon"]'));
      toggleBox("nlSpecialBox", isChk('.nl-prop-opt[value="special_nonres"]'));

      const nonRentalChk = elTabContent.querySelector('.nl-mod-opt[value="non_rental_sales"]');
      const nonRentalLbl = document.getElementById("nlModNonRentalLbl");
      if (nonRentalChk && nonRentalLbl) {
        nonRentalChk.disabled = !isCorp;
        if (!isCorp) nonRentalChk.checked = false;
        nonRentalLbl.classList.toggle("is-disabled", !isCorp);
      }

      const p = readOperatingProfile();
      const onList = [];
      const offList = [];
      onList.push(OP_TP_LABEL[p.taxpayer_type] || p.taxpayer_type);
      if (p.ownership_options.includes("registered_rental")) onList.push(`등록임대(${p.rental_reg_type === "SHORT_6Y" ? "6년" : "10년"})`);
      else offList.push("등록임대");
      if (p.ownership_options.includes("co_ownership")) onList.push("공동명의 지분안분");
      if (p.ownership_options.includes("entrusted_mgmt")) onList.push("위탁관리 정산서");
      if (p.taxpayer_type === "CORPORATION") onList.push(`법인관리(${p.corp_roles.join("·")})`);
      else offList.push("법인 결재·의사록");
      if (p.taxpayer_type === "NONPROFIT_CLAN") onList.push("비영리 수익사업 회계");
      if (p.property_types.includes("multifamily_single_reg")) onList.push("다가구 단일등기부");
      if (p.property_types.includes("commercial_law_pro")) onList.push("상가3기·10년·권리금·검침");
      if (p.property_types.includes("short_term_goshiwon")) onList.push("단기·고시원 입퇴실");
      if (p.property_types.includes("special_nonres")) onList.push("특수자산 대장");
      if (p.contract_modes.includes("sublease")) onList.push("전대차 동의");
      if (p.contract_modes.includes("public_three_party")) onList.push("LH·SH 3자 원장");
      Object.keys(OP_MOD_LABEL).forEach((k) => {
        if (p.modules.includes(k)) onList.push(OP_MOD_LABEL[k]);
        else if (k !== "non_rental_sales" || p.taxpayer_type === "CORPORATION") offList.push(OP_MOD_LABEL[k]);
      });

      const pv = document.getElementById("nlProfilePreview");
      if (pv) {
        pv.innerHTML =
          `<div><strong>✅ 생성될 임대인 앱 활성 기능:</strong> ${onList.map((t) => `<span class="op-chip">${Bass.escapeHtml(t)}</span>`).join("")}</div>` +
          `<div style="margin-top:4px;"><strong>🙈 숨김(간소화) 기능:</strong> ${offList.length ? offList.map((t) => `<span class="op-chip op-chip--off">${Bass.escapeHtml(t)}</span>`).join("") : '<span class="bass-muted">없음(전체 활성)</span>'}</div>`;
      }
    }

    function applyOperatingPreset(key) {
      const cfg = OP_PRESETS[key];
      if (!cfg) return;
      activeOpPreset = key;
      elTabContent.querySelectorAll("#nlPresets [data-op-preset]").forEach((b) => {
        b.classList.toggle("is-on", b.dataset.opPreset === key);
      });
      const tpRadio = elTabContent.querySelector(`input[name="nlTaxpayer"][value="${cfg.taxpayer}"]`);
      if (tpRadio) tpRadio.checked = true;
      elTabContent.querySelectorAll(".nl-own-opt").forEach((c) => { c.checked = cfg.own.includes(c.value); });
      elTabContent.querySelectorAll(".nl-prop-opt").forEach((c) => { c.checked = cfg.props.includes(c.value); });
      elTabContent.querySelectorAll(".nl-ctr-opt").forEach((c) => { c.checked = (cfg.ctrs || ["direct_two_party"]).includes(c.value); });
      elTabContent.querySelectorAll(".nl-mod-opt").forEach((c) => {
        if (c.value === "ledger_billing") { c.checked = true; return; }
        c.checked = cfg.mods.includes(c.value);
      });
      elTabContent.querySelectorAll(".nl-corp-role").forEach((c) => {
        if (c.value === "대표") { c.checked = true; return; }
        c.checked = cfg.corpRoles.includes(c.value);
      });
      syncOperatingProfileUi();
    }

    elTabContent.querySelectorAll("#nlPresets [data-op-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyOperatingPreset(btn.dataset.opPreset));
    });
    const profPanel = document.getElementById("nlProfilePanel");
    if (profPanel) {
      profPanel.addEventListener("change", () => {
        activeOpPreset = "custom";
        elTabContent.querySelectorAll("#nlPresets [data-op-preset]").forEach((b) => b.classList.remove("is-on"));
        syncOperatingProfileUi();
      });
    }
    applyOperatingPreset("personal_housing");

    document.getElementById("btnAddLessor").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const branch = document.getElementById("nlBranch").value.trim();
        const bldg = document.getElementById("nlBldg").value.trim();
        const name = document.getElementById("nlName").value.trim();
        if (!branch || !bldg || !name) {
          Bass.updateAppAlert("warning", "지점 코드, 건물명, 임대인 성명은 필수 항목입니다.");
          return;
        }
        const operating_profile = readOperatingProfile();
        const res = await Bass.api(APP_ID, "/lessors", {
          method: "POST",
          body: {
            username: (document.getElementById("nlUser").value || "").trim() || branch,
            password: (document.getElementById("nlPass").value || "").trim(),
            branch,
            building_name: bldg,
            name,
            phone: document.getElementById("nlPhone").value.trim(),
            address: document.getElementById("nlAddr").value.trim(),
            app_fee: Number(document.getElementById("nlFee").value || 33000),
            operating_profile,
          },
        });
        Bass.updateAppAlert("success", `${res.message} (초기 비밀번호: ${res.initial_password})`);
        S.lastCreatedCreds = {
          login_id: res.login_id,
          initial_password: res.initial_password,
          branch: res.building && res.building.branch,
          building_name: bldg,
          name,
          profile_summary: `${OP_TP_LABEL[operating_profile.taxpayer_type] || operating_profile.taxpayer_type}${operating_profile.ownership_options.includes("registered_rental") ? " · 등록임대" : ""}${operating_profile.property_types.includes("multifamily_single_reg") ? " · 다가구" : ""} · 모듈 ${operating_profile.modules.length}개`,
        };
        await A.refresh();
      });
    });

    if (S.lastCreatedCreds) {
      const box = document.getElementById("nlCreatedCreds");
      if (box) {
        const c = S.lastCreatedCreds;
        box.style.display = "block";
        box.innerHTML = `✅ <strong>${Bass.escapeHtml(c.name)}</strong> (${Bass.escapeHtml(c.building_name)}) 임대인 로그인 계정 생성 완료<br>
          · 로그인 아이디: <code>${Bass.escapeHtml(c.login_id)}</code> · 초기 비밀번호: <code>${Bass.escapeHtml(c.initial_password)}</code><br>
          ${c.profile_summary ? `· 적용된 임대·관리 유형: <strong>${Bass.escapeHtml(c.profile_summary)}</strong><br>` : ""}
          <span class="bass-muted">임대인에게 위 아이디·초기 비밀번호를 전달하면 로그인 후 호실 정보를 수정·보완할 수 있습니다.</span>`;
      }
      const sel = document.getElementById("rgBranch");
      if (sel && S.lastCreatedCreds.branch) sel.value = S.lastCreatedCreds.branch;
    }

    const tabAuto = document.getElementById("rgTabAuto");
    const tabExcel = document.getElementById("rgTabExcel");
    const panelAuto = document.getElementById("rgPanelAuto");
    const panelExcel = document.getElementById("rgPanelExcel");
    if (tabAuto && tabExcel && panelAuto && panelExcel) {
      tabAuto.addEventListener("click", () => {
        panelAuto.style.display = "block";
        panelExcel.style.display = "none";
        tabAuto.classList.add("bass-btn--primary");
        tabExcel.classList.remove("bass-btn--primary");
      });
      tabExcel.addEventListener("click", () => {
        panelAuto.style.display = "none";
        panelExcel.style.display = "block";
        tabExcel.classList.add("bass-btn--primary");
        tabAuto.classList.remove("bass-btn--primary");
      });
    }

    const btnAutoGen = document.getElementById("btnAutoGenRooms");
    if (btnAutoGen) {
      btnAutoGen.addEventListener("click", function () {
        const branch = (document.getElementById("rgBranch") || {}).value;
        if (!branch) { Bass.updateAppAlert("warning", "대상 건물을 먼저 선택해 주세요."); return; }
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/branches/${encodeURIComponent(branch)}/rooms/auto-generate`, {
            method: "POST",
            body: {
              floor_start: Number(document.getElementById("rgFloorStart").value || 2),
              floor_end: Number(document.getElementById("rgFloorEnd").value || 5),
              rooms_per_floor: Number(document.getElementById("rgPerFloor").value || 4),
              area_sqm: Number(document.getElementById("rgArea").value || 23.0),
              direction: document.getElementById("rgDir").value.trim(),
              deposit: Number(document.getElementById("rgDep").value || 0),
              monthly_rent: Number(document.getElementById("rgRent").value || 0),
              maintenance_fee: Number(document.getElementById("rgMaint").value || 0),
              cleaning_fee: Number(document.getElementById("rgClean").value || 0),
              room_category: document.getElementById("rgCat").value,
              options_csv: document.getElementById("rgOpts").value,
              is_published: Boolean(document.getElementById("rgPubAuto").checked),
            },
          });
          Bass.updateAppAlert("success", res.message);
          await A.refresh();
        });
      });
    }

    const btnDlTpl = document.getElementById("btnDlRoomTpl");
    if (btnDlTpl) {
      btnDlTpl.addEventListener("click", async () => {
        const resp = await fetch(`${Bass.apiBase(APP_ID)}/rooms/template.csv`, { headers: { Authorization: "Bearer " + Bass.token() } });
        if (!resp.ok) { Bass.updateAppAlert("error", "표준 양식을 내려받지 못했습니다."); return; }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await resp.blob());
        a.download = "rent3_rooms_template.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      });
    }

    const btnUpExcel = document.getElementById("btnUploadRoomExcel");
    if (btnUpExcel) {
      btnUpExcel.addEventListener("click", function () {
        const branch = (document.getElementById("rgBranch") || {}).value;
        const inp = document.getElementById("rgExcelFile");
        const file = inp && inp.files && inp.files[0];
        if (!branch) { Bass.updateAppAlert("warning", "대상 건물을 먼저 선택해 주세요."); return; }
        if (!file) { Bass.updateAppAlert("warning", "엑셀(.xlsx) 또는 CSV 파일을 선택해 주세요."); return; }
        Bass.withLock(this, async () => {
          const fd = new FormData();
          fd.append("file", file);
          const ow = document.getElementById("rgOverwrite").checked ? 1 : 0;
          const pub = document.getElementById("rgPubExcel").checked ? 1 : 0;
          const resp = await fetch(
            `${Bass.apiBase(APP_ID)}/branches/${encodeURIComponent(branch)}/rooms/import-excel?overwrite=${ow}&is_published=${pub}`,
            { method: "POST", headers: { Authorization: "Bearer " + Bass.token() }, body: fd },
          );
          const res = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(res.detail || res.message || `업로드 실패 (${resp.status})`);
          Bass.updateAppAlert("success", res.message);
          await A.refresh();
        });
      });
    }
  }

  function renderLessorsTab() {
    const lessors = (S.ov && S.ov.lessors) || [];
    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>💳 가맹비 징수 · 납부 등록 · 세금계산서</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:6px;">매달 가맹 임대인에게 <strong>자동으로 청구·통보</strong>됩니다. 입금을 확인하면 <strong>납부 등록</strong>, 홈택스에서 전자세금계산서를 발행한 뒤 <strong>승인번호를 기록</strong>하면 임대인 장부의 경비로 자동 등록되어 종합소득세 증빙이 됩니다. (앱이 국세청에 직접 발행하지는 않습니다.)</div>
        <div id="feeBox" class="bass-muted">불러오는 중...</div>
      </div>

      <div class="bass-card">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h3 style="margin:0;">👑 가맹 임대인 목록 &amp; 월 SaaS 솔루션 이용료 정산</h3>
          <button id="btnGoOnboardTab" type="button" class="bass-btn bass-btn--sm bass-btn--primary">➕ 신규 가맹점 등록</button>
        </div>
        <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">건물 전체 임대차관리를 맡기는 <strong>승인된 가맹점만</strong> 매물을 공개하고 직거래 계약을 할 수 있습니다. 가입 직후는 "심사 중"입니다.</div>
        ${lessors.slice().sort((a, b) => (a.status === "PENDING_APPROVAL" ? 0 : 1) - (b.status === "PENDING_APPROVAL" ? 0 : 1)).map((l) => `
          <div class="item-card" style="margin-top:10px;">
            <div class="bass-row" style="justify-content:space-between;">
              <div>
                <strong>${Bass.escapeHtml(l.name)}</strong> (지점: <code>${Bass.escapeHtml(l.branch)}</code> · 연락처: ${Bass.escapeHtml(l.phone)})
                <div class="bass-muted" style="font-size:12.5px;">사업자: ${Bass.escapeHtml(l.business_number || "-")} · 계좌: ${Bass.escapeHtml(l.account_number || "-")} · 월 사용료: ${fmtWon(l.app_fee)}</div>
                ${profileBadgeHtml(l.building_profile)}
                ${l.status === "PENDING_APPROVAL" || l.status === "REJECTED" ? appSummaryHtml(l) : ""}
                <div class="bass-muted" style="font-size:12.5px;">호실 ${l.room_count}/${l.room_limit}실 등록 · 공개 ${l.published_count}실${l.status_note ? ` · 사유: ${Bass.escapeHtml(l.status_note)}` : ""}</div>
              </div>
              <div class="bass-row" style="flex-wrap:wrap;">
                <span class="bass-badge ${FR_BADGE[l.status] || ""}">${FR_LABEL[l.status] || Bass.escapeHtml(l.status)}</span>
                ${l.status !== "ACTIVE" ? `<button class="bass-btn bass-btn--sm bass-btn--primary btn-decide" data-id="${l.id}" data-d="approve" type="button">✅ 가맹 승인</button>` : ""}
                ${l.status === "PENDING_APPROVAL" ? `<button class="bass-btn bass-btn--sm btn-decide" data-id="${l.id}" data-d="reject" type="button">반려</button>` : ""}
                ${l.status === "ACTIVE" ? `<button class="bass-btn bass-btn--sm btn-decide" data-id="${l.id}" data-d="suspend" type="button">⛔ 정지</button>` : ""}
                <button class="bass-btn bass-btn--sm btn-edit-bldg-prof" data-id="${l.id}" type="button">⚙️ 건물·계좌·과세 수정</button>
                <button class="bass-btn bass-btn--sm btn-limit" data-id="${l.id}" data-limit="${l.room_limit}" type="button">호실 한도</button>
                <span class="bass-badge ${l.app_fee_status === "PAID" ? "bass-badge--ok" : "bass-badge--warn"}">사용료 ${l.app_fee_status}</span>
                ${l.app_fee_status !== "PAID" ? `<span class="bass-muted" style="font-size:12px;">납부 등록은 위 💳 가맹비 청구에서</span>` : ""}
              </div>
            </div>
          </div>
        `).join("")}
      </div>
    `;

    loadFeeBox().catch(Bass.showError);
    const goOnb = document.getElementById("btnGoOnboardTab");
    if (goOnb) goOnb.addEventListener("click", () => { if (A.switchAdminTab) A.switchAdminTab("onboard"); });

    elTabContent.querySelectorAll(".btn-decide").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const d = btn.dataset.d;
          let note = "";
          if (d !== "approve") {
            note = (window.prompt(d === "reject" ? "반려 사유 (임대인에게 표시됩니다)" : "정지 사유 (임대인에게 표시됩니다)") || "").trim();
            if (!note) { Bass.updateAppAlert("warning", "사유를 입력해야 합니다."); return; }
          }
          const cur = (S.ov.lessors || []).find((x) => x.id === btn.dataset.id) || {};
          const app = cur.application || {};
          let force = false;
          if (d === "approve" && cur.status === "PENDING_APPROVAL" && !(app.steps && app.steps.submitted && app.ready_to_submit)) {
            note = (window.prompt("가맹 신청 서류가 완료되지 않았습니다. 그래도 승인하려면 사유를 입력하세요 (기록으로 남습니다).") || "").trim();
            if (!note) { Bass.updateAppAlert("warning", "사유 없이는 서류 미비 상태로 승인할 수 없습니다."); return; }
            force = true;
          }
          const res = await Bass.api(APP_ID, `/lessors/${btn.dataset.id}/decision`, { method: "POST", body: { decision: d, note, force } });
          Bass.updateAppAlert("success", res.message);
          await A.refresh();
        });
      });
    });

    elTabContent.querySelectorAll(".btn-copy-num").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.num); Bass.updateAppAlert("success", "발급확인번호를 복사했습니다. 인터넷등기소 입력칸에 붙여 넣으세요."); }
        catch (_) { Bass.updateAppAlert("warning", "복사하지 못했습니다. 번호를 직접 선택해 복사해 주세요."); }
      });
    });

    elTabContent.querySelectorAll(".btn-open-iros").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.num && navigator.clipboard) navigator.clipboard.writeText(btn.dataset.num).catch(() => {});
        window.open("https://www.iros.go.kr/", "_blank", "noopener");
      });
    });

    elTabContent.querySelectorAll(".btn-view-reg-att").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, () => openAuthAttachment(`/lessors/${encodeURIComponent(btn.dataset.id)}/registry-attachment`, "등기부 원본"));
      });
    });

    elTabContent.querySelectorAll(".btn-reg-verify").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const num = (window.prompt("인터넷등기소에서 조회한 발급확인번호를 입력하세요.", btn.dataset.num || "") || "").trim();
          if (!num) return;
          const same = window.confirm("조회된 원본이 제출 서류와 같습니까? (소유자·소재지·근저당·발급일시)\n\n확인 = 같음 / 취소 = 다름");
          const note = (window.prompt(same ? "대조 메모 (예: 소유자·소재지·발급일시 모두 일치)" : "다른 점을 적어 주세요") || "").trim();
          if (!note) { Bass.updateAppAlert("warning", "메모를 남겨야 기록됩니다."); return; }
          const res = await Bass.api(APP_ID, `/lessors/${btn.dataset.id}/registry-verify`, { method: "POST", body: { verified: same, issue_number: num, note } });
          Bass.updateAppAlert(same ? "success" : "warning", res.message);
          await A.refresh();
        });
      });
    });

    elTabContent.querySelectorAll(".btn-copy-biz").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.num); Bass.updateAppAlert("success", "사업자등록번호를 복사했습니다. 국세청 홈택스 조회창에 붙여 넣으세요."); }
        catch (_) { Bass.updateAppAlert("warning", "복사하지 못했습니다. 번호를 직접 복사해 주세요."); }
      });
    });

    elTabContent.querySelectorAll(".btn-open-hometax").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.num && navigator.clipboard) navigator.clipboard.writeText(btn.dataset.num).catch(() => {});
        window.open("https://www.hometax.go.kr/", "_blank", "noopener");
      });
    });

    elTabContent.querySelectorAll(".btn-view-biz-att").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, () => openAuthAttachment(`/lessors/${encodeURIComponent(btn.dataset.id)}/bizreg-attachment`, "사업자등록증 원본"));
      });
    });

    elTabContent.querySelectorAll(".btn-biz-verify").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const num = (window.prompt("국세청 홈택스에서 확인한 사업자등록번호(10자리)를 입력하세요.", btn.dataset.num || "") || "").trim();
          if (!num) return;
          const same = window.confirm("국세청 홈택스 조회 결과 정상 '계속사업자'이며 대표자 성명이 일치합니까?\n\n확인 = 승인(장부 반영) / 취소 = 반려");
          const hometaxStatus = same ? ((window.prompt("홈택스 사업자 상태 (예: 계속사업자(면세), 계속사업자(일반))", "계속사업자") || "").trim() || "계속사업자") : "반려";
          const note = (window.prompt(same ? "홈택스 확인 메모 (예: 계속사업자·대표자 성명 일치 확인)" : "반려 사유를 적어 주세요 (예: 휴·폐업 또는 대표자 불일치)") || "").trim();
          if (!note) { Bass.updateAppAlert("warning", "확인 메모(또는 반려 사유)를 남겨야 기록됩니다."); return; }
          const res = await Bass.api(APP_ID, `/lessors/${btn.dataset.id}/bizreg-verify`, {
            method: "POST",
            body: { verified: same, business_number: num, hometax_status: hometaxStatus, note },
          });
          Bass.updateAppAlert(same ? "success" : "warning", res.message);
          await A.refresh();
        });
      });
    });

    elTabContent.querySelectorAll(".btn-edit-bldg-prof").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, () => openAdminBuildingProfileModal(btn.dataset.id));
      });
    });

    elTabContent.querySelectorAll(".btn-limit").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const v = Number(window.prompt("가맹점당 등록 가능 호실 수", btn.dataset.limit) || 0);
          if (!v || v < 1) return;
          const res = await Bass.api(APP_ID, `/lessors/${btn.dataset.id}/room-limit`, { method: "POST", body: { room_limit: v } });
          Bass.updateAppAlert("success", res.message);
          await A.refresh();
        });
      });
    });
  }

  async function openAdminBuildingProfileModal(lessorId) {
    const res = await Bass.api(APP_ID, `/lessors/${encodeURIComponent(lessorId)}/building-profile`);
    const lsr = res.lessor || {};
    const b = res.building || {};
    const op = b.operating_profile || {};
    const own = Array.isArray(op.ownership_options) ? op.ownership_options : [];
    const prp = Array.isArray(op.property_types) ? op.property_types : [];
    const ctr = Array.isArray(op.contract_modes) ? op.contract_modes : [];
    const E = Bass.escapeHtml;
    const tp = b.taxpayer_type || "UNREGISTERED";
    const body = R3.openModal(`⚙️ 건물·계좌·과세·임대유형 수정 — ${E(b.building_name || lsr.branch)}`, `
      <div class="bass-muted" style="font-size:12.5px;margin-bottom:8px;line-height:1.5;">
        임대인 화면에서 비활성화된 기준 항목을 관리인이 협의 후 안전하게 수정합니다.
      </div>
      <div class="field-grid">
        <label class="r3-fld">건물명 *<input id="abName" class="bass-input" value="${E(b.building_name || "")}"></label>
        <label class="r3-fld">부동산 종류
          <select id="abType" class="bass-select">
            <option value="">자동/미지정</option>
            <option value="MULTIFAMILY" ${b.building_type === "MULTIFAMILY" ? "selected" : ""}>다가구주택(단일등기)</option>
            <option value="ROW_VILLA" ${b.building_type === "ROW_VILLA" ? "selected" : ""}>다세대·연립(구분등기)</option>
            <option value="OFFICETEL" ${b.building_type === "OFFICETEL" ? "selected" : ""}>오피스텔(구분등기)</option>
            <option value="APARTMENT" ${b.building_type === "APARTMENT" ? "selected" : ""}>아파트(구분등기)</option>
            <option value="MIXED" ${b.building_type === "MIXED" ? "selected" : ""}>상가주택·복합</option>
            <option value="COMMERCIAL" ${b.building_type === "COMMERCIAL" ? "selected" : ""}>상가·사무실 전용</option>
            <option value="DETACHED" ${b.building_type === "DETACHED" ? "selected" : ""}>단독주택</option>
          </select>
        </label>
        <label class="r3-fld">건물주 성명 *<input id="abOwner" class="bass-input" value="${E(lsr.name || "")}"></label>
        <label class="r3-fld">연락처<input id="abPhone" class="bass-input" value="${E(lsr.phone || "")}"></label>
        <label class="r3-fld">임대료 수납 계좌<input id="abAccount" class="bass-input" value="${E(lsr.account_number || "")}" placeholder="예: 국민 123-45-678901"></label>
        <label class="r3-fld">이메일<input id="abEmail" class="bass-input" value="${E(lsr.email || "")}"></label>
      </div>
      <label class="r3-fld" style="margin-top:6px;">소재지 주소<input id="abAddr" class="bass-input" value="${E(b.address || "")}"></label>
      <label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:13px;cursor:pointer;">
        <input id="abMulti" type="checkbox" ${b.is_multifamily ? "checked" : ""}> 🏠 단일 등기부 건물 (다가구·단독)
      </label>

      <div style="margin-top:10px;padding:10px;border:1px solid var(--border);border-radius:10px;background:#f8fafc;">
        <div style="font-weight:800;font-size:13px;margin-bottom:6px;">세무서 사업자 구분 · 사업자등록정보</div>
        <div class="field-grid">
          <label class="r3-fld">사업자 유형
            <select id="abTaxpayer" class="bass-select">
              <option value="UNREGISTERED" ${tp === "UNREGISTERED" ? "selected" : ""}>개인(비사업자)</option>
              <option value="INDIVIDUAL_EXEMPT" ${tp === "INDIVIDUAL_EXEMPT" ? "selected" : ""}>개인 면세사업자(주택임대)</option>
              <option value="INDIVIDUAL_TAXABLE" ${tp === "INDIVIDUAL_TAXABLE" ? "selected" : ""}>개인 과세·겸영사업자</option>
              <option value="CORPORATION" ${tp === "CORPORATION" ? "selected" : ""}>법인 임대사업자</option>
              <option value="NONPROFIT_CLAN" ${tp === "NONPROFIT_CLAN" ? "selected" : ""}>종중·종교단체·비영리법인</option>
            </select>
          </label>
          <label class="r3-fld">사업자등록번호<input id="abBizNo" class="bass-input" value="${E(lsr.business_number || "")}"></label>
          <label class="r3-fld">상호/법인명<input id="abBizComp" class="bass-input" value="${E(b.biz_company_name || "")}"></label>
          <label class="r3-fld">업태<input id="abBizType" class="bass-input" value="${E(b.biz_type || "")}"></label>
          <label class="r3-fld">종목<input id="abBizItem" class="bass-input" value="${E(b.biz_item || "")}"></label>
        </div>
      </div>

      <div style="margin-top:10px;padding:10px;border:1px solid #93c5fd;border-radius:10px;background:#eff6ff;">
        <label style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:13px;cursor:pointer;color:#1e3a8a;">
          <input id="abReg" type="checkbox" ${b.is_registered_rental ? "checked" : ""}> 🏛️ 지자체 등록 주택임대사업자 (렌트홈)
        </label>
        <div class="field-grid" style="margin-top:6px;">
          <label class="r3-fld">등록 유형
            <select id="abRegType" class="bass-select">
              <option value="SHORT_6Y" ${(b.rental_reg_type || "") === "SHORT_6Y" ? "selected" : ""}>6년 단기</option>
              <option value="LONG_10Y" ${(b.rental_reg_type || "LONG_10Y") === "LONG_10Y" ? "selected" : ""}>10년 장기</option>
            </select>
          </label>
          <label class="r3-fld">등록번호<input id="abRegNo" class="bass-input" value="${E(b.rental_reg_number || "")}"></label>
          <label class="r3-fld">의무기간 시작<input id="abRegStart" type="date" class="bass-input" value="${E(b.rental_obligation_start || "")}"></label>
          <label class="r3-fld">의무기간 만료<input id="abRegEnd" type="date" class="bass-input" value="${E(b.rental_obligation_end || "")}"></label>
        </div>
        <label class="r3-fld" style="margin-top:6px;">등록 대상 호실 (쉼표 구분 · 비우면 전체)<input id="abRegRooms" class="bass-input" value="${E((b.registered_rental_rooms || []).join(", "))}"></label>
      </div>

      <div style="margin-top:10px;padding:10px;border:1px solid var(--border);border-radius:10px;">
        <div style="font-weight:800;font-size:13px;margin-bottom:6px;">과세 대상 호실 (부가세 · 소득세/법인세)</div>
        <label class="r3-fld">부가세 납부 대상 호실 (쉼표 구분)
          <input id="abVatRooms" class="bass-input" value="${E((b.vat_rooms || []).join(", "))}" placeholder="예: 201, 202, 301">
        </label>
        <label class="r3-fld" style="margin-top:6px;">종합소득세/법인세 신고 대상 호실 (쉼표 구분 · 비우면 전체)
          <input id="abIncRooms" class="bass-input" value="${E((b.income_tax_rooms || []).join(", "))}" placeholder="예: 101, 102, 201...">
        </label>
        <label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:12.5px;cursor:pointer;">
          <input id="abSyncCt" type="checkbox" checked> 입주 중인 계약의 부가세 자동 규칙도 함께 동기화
        </label>
      </div>

      <div style="margin-top:10px;padding:10px;border:1px solid var(--border);border-radius:10px;background:#f8fafc;">
        <div style="font-weight:800;font-size:13px;margin-bottom:6px;">🌐 확장 임대 유형 ON/OFF (7종)</div>
        <div style="display:grid;gap:4px;font-size:13px;">
          ${[
            ["own", "co_ownership", "👫 공동명의 (부부·가족 지분별 종소세 분배)", own.includes("co_ownership")],
            ["own", "entrusted_mgmt", "🤝 위탁관리 · 대리 운영 (소유자 월 정산서)", own.includes("entrusted_mgmt")],
            ["prop", "commercial_law_pro", "🏪 상가임대차 특화 (3기 연체·10년 갱신·권리금·계량기)", prp.includes("commercial_law_pro")],
            ["prop", "short_term_goshiwon", "🏨 단기임대 · 고시원 · 원룸텔", prp.includes("short_term_goshiwon")],
            ["prop", "special_nonres", "🅿️ 비주거 특수자산 (주차장·창고·지산·토지)", prp.includes("special_nonres")],
            ["ctr", "sublease", "🔁 전대차 · 서브리스", ctr.includes("sublease")],
            ["ctr", "public_three_party", "🏛️ 공공지원 3자 계약 (LH·SH)", ctr.includes("public_three_party")],
          ].map(([grp, val, lbl, on]) =>
            `<label style="display:flex;align-items:center;gap:6px;min-height:32px;cursor:pointer;"><input type="checkbox" class="ab-ext" data-grp="${grp}" value="${val}" ${on ? "checked" : ""}><span>${lbl}</span></label>`
          ).join("")}
        </div>
      </div>

      <button id="abSave" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;margin-top:12px;">💾 관리인 권한으로 저장</button>
    `);

    const $q = (id) => body.querySelector("#" + id);
    $q("abSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const nextOwn = new Set((op.ownership_options || []).filter((x) => !["co_ownership", "entrusted_mgmt"].includes(x)));
        const nextPrp = new Set((op.property_types || ["residential_housing"]).filter((x) => !["commercial_law_pro", "short_term_goshiwon", "special_nonres"].includes(x)));
        const nextCtr = new Set((op.contract_modes || ["direct_two_party"]).filter((x) => !["sublease", "public_three_party"].includes(x)));
        body.querySelectorAll(".ab-ext:checked").forEach((el) => {
          if (el.dataset.grp === "own") nextOwn.add(el.value);
          else if (el.dataset.grp === "prop") nextPrp.add(el.value);
          else if (el.dataset.grp === "ctr") nextCtr.add(el.value);
        });
        const out = await Bass.api(APP_ID, `/lessors/${encodeURIComponent(lessorId)}/building-profile`, {
          method: "POST",
          body: {
            building_name: $q("abName").value,
            address: $q("abAddr").value,
            building_type: $q("abType").value,
            is_multifamily: Boolean($q("abMulti").checked),
            taxpayer_type: $q("abTaxpayer").value,
            corp_roles: b.corp_roles || [],
            owner_name: $q("abOwner").value,
            owner_phone: $q("abPhone").value,
            owner_account: $q("abAccount").value,
            owner_email: $q("abEmail").value,
            owner_business_number: $q("abBizNo").value,
            biz_company_name: $q("abBizComp").value,
            biz_type: $q("abBizType").value,
            biz_item: $q("abBizItem").value,
            is_registered_rental: Boolean($q("abReg").checked),
            rental_reg_type: $q("abRegType").value,
            rental_reg_number: $q("abRegNo").value,
            rental_obligation_start: $q("abRegStart").value,
            rental_obligation_end: $q("abRegEnd").value,
            registered_rental_rooms: $q("abRegRooms").value,
            rental_region: b.rental_region || "",
            rental_boki_registered: b.rental_boki_registered || "",
            vat_rooms: $q("abVatRooms").value,
            income_tax_rooms: $q("abIncRooms").value,
            sync_contracts: Boolean($q("abSyncCt").checked),
            operating_profile: {
              ...op,
              ownership_options: [...nextOwn],
              property_types: [...nextPrp],
              contract_modes: [...nextCtr],
            },
          },
        });
        Bass.updateAppAlert("success", out.message);
        R3.closeModal();
        await A.refresh();
      });
    });
  }

  function renderPortfolioTab() {
    const branches = (S.ov && S.ov.branches) || [];
    const rtms = (S.ov && S.ov.rtms_reports) || [];
    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🏛️ 전 지점 건물별 가동률 · 총수입 · 공용경비 · NOI 비교</h3>
        ${branches.map((b) => `
          <div class="item-card" style="margin-top:10px;">
            <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
              <strong>${Bass.escapeHtml(b.building_name)} (<code>${Bass.escapeHtml(b.branch)}</code>)</strong>
              <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
                <span class="bass-badge bass-badge--info">가동률 ${b.occupancy_rate}% (${b.occupied_rooms}/${b.total_rooms}실) · Cap Rate ${b.cap_rate_pct}%</span>
                <button type="button" class="bass-btn bass-btn--sm btn-adm-branch-chat" data-branch="${Bass.escapeHtml(b.branch)}">⋯ 💬 임대인 채팅</button>
              </div>
            </div>
            <div class="bass-muted" style="font-size:13px;margin-top:4px;">
              총수입 ${fmtWon(b.gross_revenue)} − 공용경비 ${fmtWon(b.total_operating_expense)} = <strong>순이익(NOI) ${fmtWon(b.noi)}</strong> (부가세 예수금 ${fmtWon(b.vat_collected)})
            </div>
          </div>
        `).join("")}
      </div>

      <div class="bass-card">
        <h3>🛡️ 국토교통부 전월세 신고제(RTMS) 30일 마감 & 대법원 확정일자 관제</h3>
        ${rtms.map((r) => `
          <div class="item-card" style="margin-top:10px;">
            <div class="bass-row" style="justify-content:space-between;">
              <div>
                <strong>[${Bass.escapeHtml(r.branch)} · ${Bass.escapeHtml(r.room_no)}호]</strong> 임대인 ${Bass.escapeHtml(r.lessor_name)} ↔ 임차인 ${Bass.escapeHtml(r.tenant_name)}
                <div class="bass-muted" style="font-size:12.5px;">보증금 ${fmtWon(r.deposit)} / 월세 ${fmtWon(r.monthly_rent)} · 체결일 ${Bass.escapeHtml(r.contract_date)} · 신고기한 ${Bass.escapeHtml(r.deadline_date)}</div>
              </div>
              ${r.status === "FILED"
                ? `<span class="bass-badge bass-badge--ok">확정일자 ${Bass.escapeHtml(r.fixed_date_no || "신고완료")} (FILED)</span>`
                : `<span class="bass-badge bass-badge--warn">⚠️ 미신고 D-${r.days_left}일 · 30일내 신고필수 (PENDING)</span>`
              }
            </div>
          </div>
        `).join("")}
      </div>
    `;
    elTabContent.querySelectorAll(".btn-adm-branch-chat").forEach((btn) => {
      btn.addEventListener("click", () => {
        const br = btn.dataset.branch || "";
        if (window.R3ChatHub && br) R3ChatHub.open({ tid: `support:branch:${br}` });
      });
    });
  }

  Object.assign(A, { loadFeeBox, renderLessorsTab, renderOnboardTab, renderPortfolioTab });
})();
