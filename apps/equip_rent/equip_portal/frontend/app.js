/* apps/equip_rent/equip_portal/frontend/app.js — 공개 장비 탐색 포털. */
(function () {
  "use strict";
  const { esc, won, api, lock, modal, badge, session, loginPanel } = window.ER;
  const state = { type: "" };
  window.ER.topbar("EquipRent — 건설장비 직거래 포털", "건설장비 직거래");

  async function loadMeta() {
    const m = await api("equip_portal", "/meta");
    const chips = document.getElementById("typeChips");
    chips.innerHTML = ["", ...m.equipment_types].map((t) => `<button type="button" class="er-chip ${t === state.type ? "on" : ""}" data-t="${esc(t)}">${t || "전체"}</button>`).join("");
    chips.addEventListener("click", (e) => {
      const b = e.target.closest("[data-t]"); if (!b) return;
      state.type = b.dataset.t; chips.querySelectorAll(".er-chip").forEach((c) => c.classList.toggle("on", c === b)); search();
    });
    document.getElementById("fRegion").innerHTML += m.regions.map((r) => `<option>${esc(r)}</option>`).join("");
    const s = await api("equip_portal", "/stats");
    document.getElementById("stats").innerHTML = [["등록 장비", s.equipment + "대"], ["지금 임대 가능", s.available + "대"], ["임대사", s.lessors + "곳"],
      ["건설사", s.lessees + "곳"], ["진행 중 계약", s.active_contracts + "건"]].map(([k, v]) => `<div class="er-kpi"><span>${k}</span><b>${v}</b></div>`).join("");
  }

  async function search() {
    const q = new URLSearchParams({ type: state.type, region: val("fRegion"), q: val("fQ"), billing: val("fBilling"),
      min_ton: val("fMin") || 0, max_ton: val("fMax") || 0, available_only: document.getElementById("fAvail").checked });
    try {
      const r = await api("equip_portal", "/equipment?" + q.toString());
      document.getElementById("resultCount").textContent = `${r.count}대`;
      lastItems = r.items;
      document.getElementById("results").innerHTML = r.items.length ? r.items.map(card).join("") :
        '<div class="er-card">조건에 맞는 장비가 없습니다. 필터를 조정해 보세요.</div>';
    } catch (e) { window.ER.showError(e); }
  }
  function val(id) { return document.getElementById(id).value.trim(); }

  function card(e) {
    return `<article class="er-card er-eq">
      <div class="er-eq__cover"><img loading="lazy" alt="${esc(e.equipment_name)} 사진" src="${esc(e.cover_url)}">
        ${e.cover_is_sample ? '<span class="er-eq__tag">유형 예시 사진</span>' : e.photos.length > 1 ? `<button type="button" class="er-eq__tag er-eq__more" data-gal="${e.id}">📷 ${e.photos.length}장 보기</button>` : ""}</div>
      <div class="er-row"><span class="er-eq__type">${esc(e.equipment_type)}</span>${badge(e.status)}</div>
      <div class="er-eq__name">${esc(e.equipment_name)}</div>
      <div class="er-muted">${esc(e.model_spec)}</div>
      <div class="er-muted">📍 ${esc(e.region || "-")} · ${e.year_made || "-"}년식 · ${esc(e.lessor_name)}</div>
      <div class="er-eq__rates">${e.rate_monthly ? `월대 <b>${won(e.rate_monthly)}</b>` : ""} ${e.rate_daily ? ` · 일대 <b>${won(e.rate_daily)}</b>` : ""} <span class="er-muted">(VAT 별도)</span></div>
      <div class="er-row">
        <span class="er-badge ${e.inspection_ok ? "er-badge--ok" : "er-badge--err"}">정기검사 ${e.inspection_ok ? "유효" : "만료"}</span>
        <span class="er-badge ${e.insurance_ok ? "er-badge--ok" : "er-badge--err"}">의무보험 ${e.insurance_ok ? "유효" : "만료"}</span>
        ${e.cost_terms && e.cost_terms.operator_included ? '<span class="er-badge er-badge--info">기사 포함</span>' : ""}
      </div>
      <div class="er-row" style="margin-top:6px">
        <button type="button" class="er-btn er-btn--ghost er-btn--sm" data-pdf="${e.id}" data-name="${esc(e.equipment_name)}">📄 사양·임대조건서</button>
        ${e.status === "AVAILABLE" ? `<button type="button" class="er-btn er-btn--sm" data-req="${e.id}">🤝 계약 요청</button>` : ""}
      </div></article>`;
  }

  let lastItems = [];
  document.getElementById("results").addEventListener("click", (ev) => {
    const gal = ev.target.closest("[data-gal]");
    if (gal) {
      const e = lastItems.find((x) => x.id === gal.dataset.gal);
      if (e) modal(`${e.equipment_name} — 매물 사진 ${e.photos.length}장`, `<div class="er-gallery">${e.photos.map((p) =>
        `<figure><img alt="${esc(p.label || e.equipment_name)}" src="${esc(p.url)}"><figcaption>${esc(p.label || "")}</figcaption></figure>`).join("")}</div>`);
      return;
    }
    const pdf = ev.target.closest("[data-pdf]");
    if (pdf) {
      const url = `/api/equip_portal/equipment/${pdf.dataset.pdf}/spec.pdf`;
      modal(`${pdf.dataset.name} — 사양·표준 임대조건서`,
        `<iframe title="사양서 PDF" src="${url}" style="width:880px;height:1180px;border:1px solid #cbd5e1;border-radius:8px"></iframe>`,
        { wide: true, foot: `<a class="er-btn er-btn--ghost" href="${url}" target="_blank" rel="noopener">새 창에서 열기 / 다운로드</a>` });
      return;
    }
    const req = ev.target.closest("[data-req]");
    if (req) requestContract(req, req.dataset.req);
  });

  function requestContract(btn, equipmentId) {
    const s = session();
    if (!s || s.role !== "lessee") {
      const m = modal("건설사 계정으로 로그인", '<div id="loginBox"></div>');
      loginPanel(m.querySelector("#loginBox"), "lessee", () => { m.close(); requestContract(btn, equipmentId); });
      return;
    }
    lock(btn, async () => {
      const r = await api("equip_contract", "/sessions", { body: { equipment_id: equipmentId } });
      window.location.href = `/equip_contract/?s=${encodeURIComponent(r.session.id)}`;
    });
  }

  ["fRegion", "fBilling", "fAvail"].forEach((id) => document.getElementById(id).addEventListener("change", search));
  ["fQ", "fMin", "fMax"].forEach((id) => document.getElementById(id).addEventListener("input", debounce(search, 300)));
  function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

  loadMeta().then(search).catch(window.ER.showError);
})();
