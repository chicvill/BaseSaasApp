/* apps/rent_dist/rent3/frontend/terms_form.js
 * 매물 등록(임시 표준임대조건서 PDF)과 스마트 계약 3단계(임대조건 조율)가 함께 쓰는 공용 임대조건·시설설비 폼 모듈 (window.R3TermsForm)
 * - 매물 등록 시 저장된 임시 조건(next_listing / listing_spec)은 현재 거주 임차인 계약과 분리 보관되며,
 *   스마트 계약 시작 시 동일한 필드 구조로 그대로 승계된다.
 */
(function () {
  "use strict";

  function esc(v) {
    if (window.Bass && Bass.escapeHtml) return Bass.escapeHtml(v == null ? "" : String(v));
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  const FACILITY_DEFS = [
    { key: "cable_tv", tag: "[설비] 케이블 TV", icon: "📺", label: "케이블 TV", choices: ["설치됨", "미설치", "별도신청"], def: "설치됨" },
    { key: "internet", tag: "[설비] 인터넷/Wi-Fi", icon: "🌐", label: "인터넷 / Wi-Fi", choices: ["설치됨", "미설치", "별도신청"], def: "설치됨" },
    { key: "elevator", tag: "[설비] 엘리베이터", icon: "🛗", label: "엘리베이터", choices: ["설치됨", "없음"], def: "설치됨" },
    { key: "parking", tag: "[설비] 주차 가능", icon: "🚗", label: "주차 가능", choices: ["가능", "불가", "협의"], def: "가능" },
  ];

  function normFacility(key, val) {
    const fd = FACILITY_DEFS.find((x) => x.key === key);
    if (!fd) return String(val || "");
    const s = String(val || "").trim();
    return (s && s !== "미확인" && fd.choices.includes(s)) ? s : fd.def;
  }

  function renderFacilitySelectsHtml(opts) {
    const o = opts || {};
    const ids = o.ids || { cable_tv: "nrCableTv", internet: "nrInternet", elevator: "nrElevator", parking: "nrParking" };
    const vals = o.values || {};
    const cls = o.selectClass || "bass-select";
    const dis = o.readOnly ? "disabled" : "";
    return `
      <div class="field-grid" style="margin-bottom:10px;">
        ${FACILITY_DEFS.map((fd) => {
          const cur = normFacility(fd.key, vals[fd.key]);
          const idAttr = ids[fd.key] ? `id="${esc(ids[fd.key])}"` : "";
          return `<div>
            <label class="bass-label">${fd.icon} ${esc(fd.label)}</label>
            <select ${idAttr} class="${esc(cls)}" data-fac-key="${fd.key}" ${dis}>
              ${fd.choices.map((c) => `<option value="${esc(c)}" ${cur === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </div>`;
        }).join("")}
      </div>`;
  }

  function renderCoreTermsGridHtml(opts) {
    const o = opts || {};
    const t = o.values || {};
    const ids = o.ids || {
      deposit: "tDeposit",
      contract_deposit: "tContractDeposit",
      monthly_rent: "tMonthlyRent",
      maintenance_fee: "tMaintenance",
      cleaning_fee: "tCleaning",
      move_in_date: "tMoveIn",
      lease_term_months: "tTermMonths",
      pay_timing: "tPayTiming",
    };
    const inpCls = o.inputClass || "bass-input term-input";
    const selCls = o.selectClass || "bass-select term-input";
    const ro = o.readOnly ? "readonly disabled" : "";
    const dis = o.readOnly ? "disabled" : "";
    const showCdep = o.showContractDeposit !== false;
    const showMoveIn = o.showMoveInDate !== false;
    const isRen = Boolean(o.isRenewal);
    return `
      <div class="field-grid" style="margin:8px 0 10px;">
        <div><label class="bass-label">보증금 (원)</label><input id="${esc(ids.deposit)}" type="number" class="${esc(inpCls)}" value="${Number(t.deposit || 0)}" ${ro}></div>
        ${showCdep ? `<div><label class="bass-label">${isRen ? "계약금 (재계약 0원)" : "계약금 (보증금 10%)"}</label><input id="${esc(ids.contract_deposit)}" type="number" class="${esc(inpCls)}" value="${Number(t.contract_deposit || 0)}" ${ro}></div>` : ""}
        <div><label class="bass-label">월세 (원)</label><input id="${esc(ids.monthly_rent)}" type="number" class="${esc(inpCls)}" value="${Number(t.monthly_rent || 0)}" ${ro}></div>
        <div><label class="bass-label">관리비 (원)</label><input id="${esc(ids.maintenance_fee)}" type="number" class="${esc(inpCls)}" value="${Number(t.maintenance_fee || 0)}" ${ro}></div>
        <div><label class="bass-label">퇴실 청소비 (원)</label><input id="${esc(ids.cleaning_fee)}" type="number" class="${esc(inpCls)}" value="${Number(t.cleaning_fee || 0)}" min="0" step="10000" ${ro}></div>
        ${showMoveIn ? `<div><label class="bass-label">입주일</label><input id="${esc(ids.move_in_date)}" type="date" class="${esc(inpCls)}" value="${esc(t.move_in_date || "")}" ${ro}></div>` : ""}
        <div><label class="bass-label">계약기간 (개월)</label><input id="${esc(ids.lease_term_months)}" type="number" min="1" max="60" class="${esc(inpCls)}" value="${Number(t.lease_term_months || 12)}" ${ro}></div>
        <div>
          <label class="bass-label">임대 구분 / 납부 시점</label>
          <select id="${esc(ids.pay_timing)}" class="${esc(selCls)}" ${dis}>
            <option value="후불" ${t.pay_timing !== "선불" ? "selected" : ""}>월세 후불 (입주월 비과세 · 익월 청구)</option>
            <option value="선불" ${t.pay_timing === "선불" ? "selected" : ""}>월세 선불 (입주월부터 당월 청구)</option>
          </select>
        </div>
      </div>`;
  }

  function bindDepositAuto10Pct(depEl, cdepEl, enabled) {
    if (!enabled || !depEl || !cdepEl) return;
    depEl.addEventListener("input", () => {
      cdepEl.value = String(Math.floor(Math.max(0, Number(depEl.value || 0)) / 10));
    });
  }

  window.R3TermsForm = {
    FACILITY_DEFS,
    normFacility,
    renderFacilitySelectsHtml,
    renderCoreTermsGridHtml,
    bindDepositAuto10Pct,
  };
})();
