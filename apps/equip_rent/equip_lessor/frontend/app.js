/* apps/equip_rent/equip_lessor/frontend/app.js — 임대사 콘솔: 보유 장비 · 계약/현장 · FIFO 수납장부 · 체불 경보 · 홈택스 CSV. */
(function () {
  "use strict";
  const ER = window.ER;
  const { esc, won, api, lock, modal, badge } = ER;
  const APP = "equip_lessor";
  const view = document.getElementById("view");
  const tabs = document.getElementById("tabs");
  let tab = "dash";
  let lessees = [];
  const TYPES = ["크레인", "굴착기", "지게차", "콘크리트펌프", "고소작업대", "덤프트럭", "로더", "롤러", "항타기", "기타"];
  ER.topbar("EquipRent — 임대사 콘솔", "임대사 콘솔");

  function start() {
    const s = ER.session();
    if (!s || s.role !== "lessor") { tabs.hidden = true; ER.loginPanel(view, "lessor", start); return; }
    tabs.hidden = false;
    api(APP, "/lessees").then((r) => { lessees = r.items; show(tab); }).catch(fail);
  }
  function fail(e) { ER.showError(e); if (e.status === 401) start(); }
  tabs.addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); });
  function show(t) {
    tab = t; tabs.querySelectorAll(".er-tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    ({ dash, equip, contracts, ledger, tax })[t]().catch(fail);
  }
  const lesseeOpts = (sel) => `<option value="">전체 건설사</option>${lessees.map((l) => `<option value="${l.id}" ${sel === l.id ? "selected" : ""}>${esc(l.company_name)}</option>`).join("")}`;
  const siteOpts = (lid, sel) => `<option value="">전체 현장</option>${lessees.filter((l) => !lid || l.id === lid).flatMap((l) => l.sites).map((s) => `<option value="${s.id}" ${sel === s.id ? "selected" : ""}>${esc(s.site_name)}</option>`).join("")}`;

  // ── 대시보드 ──
  async function dash() {
    const d = await api(APP, "/dashboard");
    const t = d.totals, bs = d.by_status;
    view.innerHTML = `<div class="er-card"><h2>🚜 ${esc(d.company.company_name)} 임대사 대시보드</h2>
      <div class="er-kpis">${[["보유 장비", d.equipment_total + "대"], ["가동률(투입)", d.utilization_pct + "%"], ["임대 가능", (bs.AVAILABLE || 0) + "대"], ["현장 투입", (bs.DEPLOYED || 0) + "대"],
        ["정비중", (bs.MAINTENANCE || 0) + "대"], ["진행 계약", d.active_contracts + "건"], ["반납 확인 대기", d.return_pending + "건"],
        ["누적 청구", won(t.billed)], ["입금", won(t.paid)], ["미수금", won(t.outstanding)], ["체불(기한 초과)", won(t.overdue)], ["지연이자", won(t.delay_interest)]]
        .map(([k, v]) => `<div class="er-kpi"><span>${k}</span><b>${v}</b></div>`).join("")}</div></div>
      <div class="er-card"><h3>🚨 체불 경보 (지급기한 초과)</h3>${d.alerts.length ? d.alerts.map((a) => `<div class="er-alertbox">${esc(a.message)} · 지연이자 ${won(a.delay_interest)}</div>`).join("") : '<p class="er-muted">지급기한을 넘긴 미수금이 없습니다.</p>'}</div>
      <div class="er-card"><h3>🛡 정기검사·보험 만료 경고</h3>${d.compliance_warnings.length ? d.compliance_warnings.map((w) => `<div class="er-warnbox">${esc(w)}</div>`).join("") : '<p class="er-muted">30일 이내 만료 예정 장비가 없습니다.</p>'}</div>`;
  }

  // ── 보유 장비 ──
  async function equip() {
    const r = await api(APP, "/equipment");
    view.innerHTML = `<div class="er-card"><div class="er-row"><h2 style="flex:1;margin:0">보유 장비 ${r.items.length}대</h2>
      <button type="button" class="er-btn" id="addEq">＋ 장비 등록</button><a class="er-btn er-btn--ghost" href="/equip_contract/">🤝 계약방 열기</a></div></div>
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>사진</th><th>유형</th><th>장비명 / 등록번호</th><th>상태</th><th>투입 현장 · 건설사</th><th class="num">월대</th><th class="num">일대</th><th>검사</th><th>보험</th><th></th></tr></thead><tbody>
      ${r.items.map((e) => `<tr><td><img class="er-thumb" loading="lazy" alt="${esc(e.equipment_name)}" src="${esc(e.cover_url)}"><span class="er-muted">${e.cover_is_sample ? "예시" : e.photos.length + "장"}</span></td><td>${esc(e.equipment_type)}</td><td><b>${esc(e.equipment_name)}</b><br><span class="er-muted">${esc(e.reg_no)} · ${esc(e.model_spec)}</span></td><td>${badge(e.status)}${e.published ? "" : ' <span class="er-badge">비공개</span>'}</td>
        <td>${e.current_contract ? `${esc((e.current_contract.site || {}).site_name || "")}<br><span class="er-muted">${esc(e.current_contract.lessee_name)}</span>` : "-"}</td>
        <td class="num">${e.rate_monthly ? won(e.rate_monthly) : "-"}</td><td class="num">${e.rate_daily ? won(e.rate_daily) : "-"}</td>
        <td>${e.inspection_ok ? "✓ " : "⚠ "}${esc(e.inspection_until)}</td><td>${e.insurance_ok ? "✓ " : "⚠ "}${esc(e.insurance_info.valid_until || "")}</td>
        <td><button type="button" class="er-btn er-btn--ghost er-btn--sm" data-edit="${e.id}">수정</button>
        <button type="button" class="er-btn er-btn--ghost er-btn--sm" data-photo="${e.id}">📷 사진</button>
        ${e.status === "AVAILABLE" ? `<button type="button" class="er-btn er-btn--ghost er-btn--sm" data-st="${e.id}" data-to="MAINTENANCE">정비 전환</button>` : ""}
        ${e.status === "MAINTENANCE" ? `<button type="button" class="er-btn er-btn--ghost er-btn--sm" data-st="${e.id}" data-to="AVAILABLE">임대 가능 전환</button>` : ""}
        <a class="er-btn er-btn--ghost er-btn--sm" href="/api/equip_portal/equipment/${e.id}/spec.pdf" target="_blank" rel="noopener">PDF</a></td></tr>`).join("")}</tbody></table></div>`;
    view.querySelector("#addEq").addEventListener("click", () => eqForm(null));
    view.querySelectorAll("[data-photo]").forEach((b) => b.addEventListener("click", () => photoModal(r.items.find((x) => x.id === b.dataset.photo))));
    view.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => eqForm(r.items.find((x) => x.id === b.dataset.edit))));
    view.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, `/equipment/${b.dataset.st}/status`, { body: { status: b.dataset.to } }); equip(); })));
  }

  const MAX_EQ_PHOTOS = 8;
  function photoModal(e) {
    const m = modal(`${e.equipment_name} — 매물 사진`, `<div id="phBody"></div>`);
    const body = m.querySelector("#phBody");
    function paint() {
      body.innerHTML = `<p class="er-muted">포털 매물 카드·사양 PDF 에 표시됩니다. 첫 번째 사진이 대표 사진입니다 (최대 ${MAX_EQ_PHOTOS}장, 긴 변 1600px 로 자동 축소).</p>
        ${e.photos.length ? "" : `<p class="er-muted">아직 올린 사진이 없어 '${esc(e.equipment_type)}' 유형 예시 사진이 표시되고 있습니다.</p>`}
        <div class="er-gallery">${e.photos.map((p, i) => `<figure><img alt="${esc(p.label || e.equipment_name)}" src="${esc(p.url)}">
          <figcaption>${i === 0 ? '<span class="er-badge er-badge--ok">대표</span> ' : ""}${esc(p.label || "")}<br><div class="er-row" style="margin-top:4px">
          ${i ? `<button type="button" class="er-btn er-btn--ghost er-btn--sm" data-cover="${p.sha256}">대표로 지정</button>` : ""}
          <button type="button" class="er-btn er-btn--ghost er-btn--sm" data-rm="${p.sha256}">삭제</button></div></figcaption></figure>`).join("")}</div>
        ${e.photos.length < MAX_EQ_PHOTOS ? `<div class="er-row" style="margin-top:12px"><label class="er-field">사진 설명(선택)<input id="phLabel" maxlength="40" placeholder="예: 좌측 외관, 붐 전개"></label>
          <label class="er-btn">＋ 사진 선택<input id="phFile" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></label></div>` : ""}`;
      const f = body.querySelector("#phFile");
      if (f) f.addEventListener("change", async () => {
        const files = [...f.files].slice(0, MAX_EQ_PHOTOS - e.photos.length);
        const label = body.querySelector("#phLabel").value.trim();
        try {
          for (const file of files) {
            const r = await api(APP, `/equipment/${e.id}/photos`, { body: { data_url: await ER.readImage(file, 1600), label } });
            e = r.item;
          }
        } catch (err) { ER.showError(err); }
        paint(); equip();
      });
      body.querySelectorAll("[data-cover]").forEach((b) => b.addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
        e = (await api(APP, `/equipment/${e.id}/photos/${b.dataset.cover}/cover`, { body: {} })).item; paint(); equip(); })));
      body.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
        e = (await api(APP, `/equipment/${e.id}/photos/${b.dataset.rm}`, { method: "DELETE" })).item; paint(); equip(); })));
    }
    paint();
  }

  function eqForm(e) {
    e = e || { equipment_type: "크레인", std_hours_day: 8, std_hours_month: 174, payment_due_days: 15, payment_guarantee_required: true, published: true,
      insurance_info: { provider: "건설기계공제조합", policy_no: "", valid_until: "" }, registry: { owner_name: "", lien: false, seizure: false },
      cost_terms: { operator_included: true, fuel_payer: "임차인(건설사)", transport_payer: "임차인(건설사)", lodging_payer: "현장 제공" } };
    const ins = e.insurance_info || {}, ct = e.cost_terms || {};
    const f = (id, label, v, type) => `<label class="er-field">${label}<input id="e_${id}" type="${type || "text"}" value="${esc(v == null ? "" : v)}"></label>`;
    const m = modal(e.id ? "장비 정보 수정" : "장비 등록", `
      <div class="er-row"><label class="er-field">유형<select id="e_equipment_type">${TYPES.map((t) => `<option ${t === e.equipment_type ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      ${f("equipment_name", "장비명", e.equipment_name)}${f("reg_no", "건설기계 등록번호", e.reg_no)}</div>
      <div class="er-row">${f("model_spec", "형식·규격", e.model_spec)}${f("tonnage", "톤수", e.tonnage, "number")}${f("year_made", "제작연식", e.year_made, "number")}${f("region", "지역", e.region)}</div>
      <div class="er-row">${f("rate_monthly", "월대(원)", e.rate_monthly, "number")}${f("rate_daily", "일대(원)", e.rate_daily, "number")}${f("overtime_rate_hr", "초과 할증(원/h)", e.overtime_rate_hr, "number")}
      ${f("std_hours_day", "기준 h/일", e.std_hours_day, "number")}${f("std_hours_month", "기준 h/월", e.std_hours_month, "number")}${f("payment_due_days", "지급기한(일)", e.payment_due_days, "number")}</div>
      <div class="er-row">${f("inspection_until", "정기검사 유효기간", e.inspection_until, "date")}${f("ins_provider", "보험(공제)사", ins.provider)}${f("ins_no", "증권번호", ins.policy_no)}${f("ins_until", "보험 만료일", ins.valid_until, "date")}</div>
      <div class="er-row"><label class="er-field">기사 포함<select id="e_op"><option value="1" ${ct.operator_included ? "selected" : ""}>포함</option><option value="0" ${ct.operator_included ? "" : "selected"}>미포함</option></select></label>
      ${f("fuel", "유류비 부담", ct.fuel_payer)}${f("trans", "운반비 부담", ct.transport_payer)}${f("lodg", "숙식비 부담", ct.lodging_payer)}</div>
      <div class="er-row"><label class="er-row"><input type="checkbox" id="e_pg" ${e.payment_guarantee_required ? "checked" : ""}> 대여대금 지급보증서 필수</label>
      <label class="er-row"><input type="checkbox" id="e_pub" ${e.published ? "checked" : ""}> 포털 공개</label></div>
      <label class="er-field">특약사항<textarea id="e_custom">${esc(e.custom_clauses || "")}</textarea></label>`,
      { foot: `${e.id ? '<button type="button" class="er-btn er-btn--danger" id="eDel">삭제</button>' : ""}<button type="button" class="er-btn" id="eSave">저장</button>` });
    const v = (id) => m.querySelector(`#e_${id}`).value;
    const n = (id) => Number(v(id) || 0);
    m.querySelector("#eSave").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      const body = { equipment_type: v("equipment_type"), equipment_name: v("equipment_name"), reg_no: v("reg_no"), model_spec: v("model_spec"), tonnage: n("tonnage"),
        year_made: n("year_made"), region: v("region"), rate_monthly: n("rate_monthly"), rate_daily: n("rate_daily"), overtime_rate_hr: n("overtime_rate_hr"),
        std_hours_day: n("std_hours_day"), std_hours_month: n("std_hours_month"), payment_due_days: n("payment_due_days"), inspection_until: v("inspection_until"),
        insurance_info: { provider: v("ins_provider"), policy_no: v("ins_no"), valid_until: v("ins_until") },
        cost_terms: { operator_included: v("op") === "1", fuel_payer: v("fuel"), transport_payer: v("trans"), lodging_payer: v("lodg") },
        payment_guarantee_required: m.querySelector("#e_pg").checked, published: m.querySelector("#e_pub").checked, custom_clauses: v("custom") };
      await api(APP, e.id ? `/equipment/${e.id}` : "/equipment", { method: e.id ? "PUT" : "POST", body }); m.close(); equip();
    }));
    const del = m.querySelector("#eDel");
    if (del) del.addEventListener("click", (ev) => lock(ev.currentTarget, async () => { await api(APP, `/equipment/${e.id}`, { method: "DELETE" }); m.close(); equip(); }));
  }

  // ── 계약·현장 ──
  async function contracts(f) {
    f = f || {};
    const q = new URLSearchParams({ lessee_id: f.lessee_id || "", site_id: f.site_id || "", status: f.status || "" });
    const r = await api(APP, "/contracts?" + q);
    view.innerHTML = `<div class="er-card"><h2>계약·현장 (${r.items.length}건)</h2><div class="er-row">
      <label class="er-field">건설사<select id="fL">${lesseeOpts(f.lessee_id)}</select></label><label class="er-field">현장<select id="fS">${siteOpts(f.lessee_id, f.site_id)}</select></label>
      <label class="er-field">상태<select id="fSt"><option value="">전체</option>${["ACTIVE", "RETURN_PENDING", "ENDED"].map((s) => `<option value="${s}" ${f.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div></div>
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>건설사 · 현장</th><th>장비</th><th>상태</th><th>기간</th><th>단가</th><th class="num">가동 누계</th><th></th></tr></thead><tbody>
      ${r.items.map((c) => `<tr><td><b>${esc(c.lessee_name)}</b><br><span class="er-muted">${esc((c.site || {}).site_name || "")}</span></td>
        <td>${esc((c.equipment || {}).equipment_name || "")}<br><span class="er-muted">${esc((c.equipment || {}).reg_no || "")}</span></td><td>${badge(c.status)}</td>
        <td>${esc(c.start_date)} ~ ${esc(c.end_date)}</td><td>${c.billing_unit === "MONTHLY" ? "월대" : "일대"} ${won(c.unit_rate)}</td>
        <td class="num">${c.total_hours}h (${c.log_count}일)</td><td><button type="button" class="er-btn er-btn--sm" data-c="${c.id}">상세</button></td></tr>`).join("") || '<tr><td colspan="7">계약이 없습니다.</td></tr>'}</tbody></table></div>`;
    const re = () => contracts({ lessee_id: view.querySelector("#fL").value, site_id: view.querySelector("#fS").value, status: view.querySelector("#fSt").value }).catch(fail);
    ["fL", "fS", "fSt"].forEach((id) => view.querySelector("#" + id).addEventListener("change", re));
    view.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => contractModal(b.dataset.c, re)));
  }

  async function contractModal(id, refresh) {
    const c = (await api(APP, `/contracts/${id}`)).item;
    const photos = (ps) => ps.map((p) => `<figure class="er-photo"><img alt="${esc(p.label || "사진")}" src="${ER.fileUrl(APP, p.file)}"><figcaption>${esc(p.label || "")}<br><code>${esc(p.sha256.slice(0, 12))}…</code></figcaption></figure>`).join("") || '<span class="er-muted">없음</span>';
    const m = modal(`계약 상세 — ${(c.equipment || {}).equipment_name || ""}`, `
      <p>${badge(c.status)} ${esc(c.lessee_name)} · ${esc((c.site || {}).site_name || "")} · ${esc(c.start_date)} ~ ${esc(c.end_date)} · ${c.billing_unit === "MONTHLY" ? "월대" : "일대"} ${won(c.unit_rate)} · 지연이자 연 ${c.delay_interest_pct}%</p>
      <p class="er-muted">무결성 해시 <code>${esc(c.integrity_hash || "(시드/직접 생성 계약)")}</code> · 지급보증서 ${esc(c.payment_guarantee_no || "-")}</p>
      <h4>📷 출고 vs 반납 사진 비교</h4><div class="er-row" style="align-items:flex-start"><div style="flex:1"><b>출고 전 (${c.dispatch_hour_meter}h)</b><div class="er-photos">${photos(c.dispatch_photos)}</div></div>
      <div style="flex:1"><b>반납 시 (${c.return_hour_meter || "-"}h)</b><div class="er-photos">${photos(c.return_photos)}</div></div></div>
      ${c.return_note ? `<div class="er-warnbox">반납 메모: ${esc(c.return_note)}</div>` : ""}
      <h4>🗓 가동일지 (${c.logs.length}일 · ${c.total_hours}h)</h4><div class="er-table-wrap" style="max-height:260px"><table class="er-table"><thead><tr><th>작업일</th><th class="num">가동</th><th class="num">초과</th><th>대기 사유</th><th>현장 확인</th><th>기사 확인</th></tr></thead><tbody>
      ${c.logs.map((o) => `<tr><td>${esc(o.work_date)}</td><td class="num">${o.hours_worked}h</td><td class="num">${o.overtime_hours}h</td><td>${esc(o.idle_reason || "-")}</td><td>${o.site_mgr_ok ? "✓" : "-"}</td>
        <td>${o.operator_ok ? "✓" : `<button type="button" class="er-btn er-btn--ghost er-btn--sm" data-op="${o.id}">기사 확인</button>`}</td></tr>`).join("") || '<tr><td colspan="6">가동일지가 없습니다.</td></tr>'}</tbody></table></div>
      <h4>➕ 부대비 추가</h4><div class="er-row"><label class="er-field">청구월<input id="xYm" type="month" value="${ER.ym()}"></label><label class="er-field">항목<input id="xLabel" placeholder="회송비, 야간 할증 등"></label>
      <label class="er-field">금액(원)<input id="xAmt" type="number"></label><button type="button" class="er-btn er-btn--ghost" id="xAdd">추가</button></div>
      <p class="er-muted">${c.extras.map((x) => `${esc(x.ym)} ${esc(x.label)} ${won(x.amount)}`).join(" · ") || "부대비 없음"}</p>`,
      { foot: c.status === "RETURN_PENDING" ? '<button type="button" class="er-btn er-btn--ok" id="rConfirm">✅ 반납 확인 · 계약 종료</button>' : "" });
    m.querySelectorAll("[data-op]").forEach((b) => b.addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, `/oplogs/${b.dataset.op}/operator-ok`, { body: {} }); b.replaceWith("✓"); })));
    m.querySelector("#xAdd").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      await api(APP, `/contracts/${id}/extras`, { body: { ym: m.querySelector("#xYm").value, label: m.querySelector("#xLabel").value, amount: Number(m.querySelector("#xAmt").value || 0) } }); m.close(); contractModal(id, refresh);
    }));
    const rc = m.querySelector("#rConfirm");
    if (rc) rc.addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, `/contracts/${id}/return/confirm`, { body: { note: "" } }); m.close(); refresh(); }));
  }

  // ── 수납장부 ──
  async function ledger(f) {
    f = f || { ym: "" };
    const q = new URLSearchParams({ lessee_id: f.lessee_id || "", site_id: f.site_id || "", ym: f.ym || "" });
    const [r, pays] = await Promise.all([api(APP, "/ledger?" + q), api(APP, "/payments?lessee_id=" + encodeURIComponent(f.lessee_id || ""))]);
    const t = r.totals;
    view.innerHTML = `<div class="er-card"><h2>💰 장비별 임차료 수납장부 (FIFO)</h2>
      <div class="er-row"><label class="er-field">월 마감<input type="month" id="closeYm" value="${ER.ym()}"></label><button type="button" class="er-btn" id="btnClose">월 마감 · 청구서 생성</button>
      <span class="er-muted">가동일지 수정 후 다시 마감하면 재계산됩니다.</span></div>
      <div class="er-row" style="margin-top:8px"><label class="er-field">건설사<select id="fL">${lesseeOpts(f.lessee_id)}</select></label><label class="er-field">현장<select id="fS">${siteOpts(f.lessee_id, f.site_id)}</select></label>
      <label class="er-field">청구월<input type="month" id="fYm" value="${esc(f.ym || "")}"></label></div>
      <div class="er-kpis" style="margin-top:10px">${[["청구", won(t.billed)], ["입금", won(t.paid)], ["미수금", won(t.outstanding)], ["체불", won(t.overdue)], ["지연이자", won(t.delay_interest)], ["선수금(초과입금)", won(t.credit)]].map(([k, v]) => `<div class="er-kpi"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
      ${r.alerts.map((a) => `<div class="er-alertbox">🚨 ${esc(a.message)} · 지연이자 ${won(a.delay_interest)}</div>`).join("")}</div>
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>청구월</th><th>건설사 · 현장</th><th>장비</th><th>산출 내역</th><th class="num">공급가액</th><th class="num">부가세</th><th class="num">합계</th><th class="num">입금</th><th class="num">미수</th><th>지급기한</th><th>상태</th><th class="num">지연이자</th></tr></thead><tbody>
      ${r.bills.map((b) => `<tr><td>${esc(b.ym)}</td><td>${esc(b.lessee_name)}<br><span class="er-muted">${esc(b.site_name)}</span></td><td>${esc(b.equipment_name)}</td>
        <td class="er-muted" style="white-space:normal;min-width:240px">${b.detail.map(esc).join("<br>")}</td><td class="num">${won(b.supply_amount)}</td><td class="num">${won(b.vat)}</td><td class="num"><b>${won(b.total)}</b></td>
        <td class="num">${won(b.paid)}</td><td class="num">${won(b.outstanding)}</td><td>${esc(b.due_date)}${b.overdue_days ? `<br><span class="er-badge er-badge--err">+${b.overdue_days}일</span>` : ""}</td><td>${badge(b.status_label)}</td><td class="num">${won(b.delay_interest)}</td></tr>`).join("") || '<tr><td colspan="12">청구서가 없습니다. 월 마감을 실행해 주세요.</td></tr>'}</tbody></table></div>
      <div class="er-card" style="margin-top:14px"><h3>입금 등록</h3><div class="er-row">
        <label class="er-field">건설사<select id="pL">${lessees.map((l) => `<option value="${l.id}">${esc(l.company_name)}</option>`).join("")}</select></label>
        <label class="er-field">장비 지정(선택)<select id="pC"><option value="">지정 안 함 (지급기한 순 FIFO)</option></select></label>
        <label class="er-field">입금액(원)<input id="pAmt" type="number"></label><label class="er-field">입금일<input id="pDate" type="date" value="${ER.today()}"></label>
        <label class="er-field">메모<input id="pMemo"></label><button type="button" class="er-btn er-btn--ok" id="pAdd">입금 등록</button></div>
        <h3 style="margin-top:14px">입금 내역</h3><div class="er-table-wrap"><table class="er-table"><thead><tr><th>입금일</th><th>건설사</th><th class="num">금액</th><th>장비 지정</th><th>메모</th><th></th></tr></thead><tbody>
        ${pays.items.map((p) => `<tr><td>${esc(p.paid_date)}</td><td>${esc(p.lessee_name)}</td><td class="num">${won(p.amount)}</td><td>${p.contract_id ? "지정" : "FIFO"}</td><td>${esc(p.memo)}</td>
          <td><button type="button" class="er-btn er-btn--ghost er-btn--sm" data-del="${p.id}">삭제</button></td></tr>`).join("") || '<tr><td colspan="6">입금 내역이 없습니다.</td></tr>'}</tbody></table></div></div>`;
    const re = () => ledger({ lessee_id: view.querySelector("#fL").value, site_id: view.querySelector("#fS").value, ym: view.querySelector("#fYm").value }).catch(fail);
    ["fL", "fS", "fYm"].forEach((id) => view.querySelector("#" + id).addEventListener("change", re));
    view.querySelector("#btnClose").addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, "/billing/close", { body: { ym: view.querySelector("#closeYm").value } }); re(); }));
    const fillContracts = async () => {
      const lid = view.querySelector("#pL").value;
      const cs = lid ? (await api(APP, "/contracts?lessee_id=" + encodeURIComponent(lid))).items : [];
      view.querySelector("#pC").innerHTML = '<option value="">지정 안 함 (지급기한 순 FIFO)</option>' + cs.map((c) => `<option value="${c.id}">${esc((c.equipment || {}).equipment_name || "")} · ${esc((c.site || {}).site_name || "")}</option>`).join("");
    };
    view.querySelector("#pL").addEventListener("change", fillContracts); fillContracts().catch(fail);
    view.querySelector("#pAdd").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      await api(APP, "/payments", { body: { lessee_id: view.querySelector("#pL").value, contract_id: view.querySelector("#pC").value, amount: Number(view.querySelector("#pAmt").value || 0),
        paid_date: view.querySelector("#pDate").value, memo: view.querySelector("#pMemo").value } }); re();
    }));
    view.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, `/payments/${b.dataset.del}`, { method: "DELETE" }); re(); })));
  }

  // ── 세금계산서 ──
  async function tax(f) {
    f = f || { ym: ER.ym(), lessee_id: (lessees[0] || {}).id || "" };
    const s = f.lessee_id ? (await api(APP, `/company-summary?lessee_id=${encodeURIComponent(f.lessee_id)}&ym=${encodeURIComponent(f.ym)}`)).summary : null;
    view.innerHTML = `<div class="er-card"><h2>🧾 회사별 합산 청구서 · 전자세금계산서</h2>
      <div class="er-row"><label class="er-field">청구월<input type="month" id="tYm" value="${esc(f.ym)}"></label><label class="er-field">건설사<select id="tL">${lessees.map((l) => `<option value="${l.id}" ${l.id === f.lessee_id ? "selected" : ""}>${esc(l.company_name)}</option>`).join("")}</select></label>
      <button type="button" class="er-btn" id="csv">⬇ 홈택스 일괄발행 CSV (건설사별 1장 합산)</button></div>
      <p class="er-muted">CSV 는 해당 월 마감된 청구서를 건설사별로 합산합니다(품목 4개 초과 시 현장 단위로 묶음). 내려받으면 해당 청구서는 '발행됨'으로 표시되어 가동일지 수정이 잠깁니다.</p></div>
      ${s ? `<div class="er-card"><h3>${esc(s.lessee_name)} · ${esc(s.ym)} 합산 청구서 (장비 ${s.equipment_count}대)</h3>
      <div class="er-kpis">${[["공급가액", won(s.supply_amount)], ["부가세", won(s.vat)], ["합계", won(s.total)], ["미수", won(s.outstanding)], ["지연이자", won(s.delay_interest)]].map(([k, v]) => `<div class="er-kpi"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
      ${s.sites.map((st) => `<h4>📍 ${esc(st.site_name)} — ${won(st.total)}</h4><div class="er-table-wrap"><table class="er-table"><thead><tr><th>장비</th><th>기간</th><th class="num">공급가액</th><th class="num">부가세</th><th class="num">합계</th><th>상태</th></tr></thead><tbody>
        ${st.lines.map((b) => `<tr><td>${esc(b.equipment_name)}</td><td>${esc(b.period_start)} ~ ${esc(b.period_end)}</td><td class="num">${won(b.supply_amount)}</td><td class="num">${won(b.vat)}</td><td class="num">${won(b.total)}</td><td>${badge(b.status_label)}${b.tax_invoice_exported_at ? ' <span class="er-badge er-badge--info">발행됨</span>' : ""}</td></tr>`).join("")}</tbody></table></div>`).join("") || '<p class="er-muted">해당 월 마감 청구서가 없습니다.</p>'}
      <div class="er-row" style="margin-top:10px"><button type="button" class="er-btn er-btn--ghost" id="pr">🖨 청구서 인쇄</button></div></div>` : '<div class="er-card">거래 중인 건설사가 없습니다.</div>'}`;
    const re = () => tax({ ym: view.querySelector("#tYm").value, lessee_id: view.querySelector("#tL").value }).catch(fail);
    view.querySelector("#tYm").addEventListener("change", re); view.querySelector("#tL").addEventListener("change", re);
    const pr = view.querySelector("#pr"); if (pr) pr.addEventListener("click", () => window.print());
    view.querySelector("#csv").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      const ym = view.querySelector("#tYm").value;
      const res = await api(APP, `/hometax.csv?ym=${encodeURIComponent(ym)}`, { raw: true });
      const blob = await res.blob();
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `hometax_${ym}.csv`; a.click(); URL.revokeObjectURL(a.href);
      ER.notify("success", `세금계산서 ${res.headers.get("X-Invoice-Count") || 0}장 분량 CSV 를 내려받았습니다.`, "홈택스 › 전자(세금)계산서 › 일괄발행 에서 업로드하세요.");
      re();
    }));
  }

  start();
})();
