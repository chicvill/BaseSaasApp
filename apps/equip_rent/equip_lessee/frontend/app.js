/* apps/equip_rent/equip_lessee/frontend/app.js — 건설사 콘솔: 현장별 다중 장비 · 가동일지 · 월별 합산 청구 · 반납 정산. */
(function () {
  "use strict";
  const ER = window.ER;
  const { esc, won, api, lock, modal, badge } = ER;
  const APP = "equip_lessee";
  const view = document.getElementById("view");
  const tabs = document.getElementById("tabs");
  let tab = "dash";
  ER.topbar("EquipRent — 건설사 콘솔", "건설사 콘솔");

  function start() {
    const s = ER.session();
    if (!s || s.role !== "lessee") { tabs.hidden = true; ER.loginPanel(view, "lessee", start); return; }
    tabs.hidden = false; show(tab);
  }
  function fail(e) { ER.showError(e); if (e.status === 401) start(); }
  tabs.addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); });
  function show(t, arg) {
    tab = t; tabs.querySelectorAll(".er-tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    ({ dash, logs, bills, ret, sites })[t](arg).catch(fail);
  }
  const eqName = (c) => `${(c.equipment || {}).equipment_type || ""} ${(c.equipment || {}).equipment_name || ""}`;

  // ── 현장별 장비 대시보드 ──
  async function dash() {
    const d = await api(APP, "/dashboard");
    const t = d.totals, est = d.estimate;
    view.innerHTML = `<div class="er-card"><h2>👷 ${esc(d.company.company_name)} — 현장 ${d.sites.length}곳 · 투입 장비 ${d.active_equipment}대</h2>
      <div class="er-kpis">${[[`${esc(d.ym)} 예상 청구(VAT 포함)`, won(est.total)], ["누적 청구", won(t.billed)], ["납부", won(t.paid)], ["미지급", won(t.outstanding)], ["기한 초과", won(t.overdue)], ["지연이자", won(t.delay_interest)]]
        .map(([k, v]) => `<div class="er-kpi"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
      ${d.alerts.map((a) => `<div class="er-alertbox">⚠ ${esc(a.message)} (지연이자 ${won(a.delay_interest)})</div>`).join("")}
      <div class="er-row" style="margin-top:10px"><a class="er-btn" href="/equip_portal/">🏗️ 장비 추가 임차</a><a class="er-btn er-btn--ghost" href="/equip_contract/">🤝 계약방</a></div></div>
      ${d.sites.map((s) => `<div class="er-card"><h3>📍 ${esc(s.site_name)} <span class="er-muted">${esc(s.site_address)} · 발주 ${esc(s.prime_contractor || "-")} · 지급보증 ${esc(s.payment_guarantee_no || "-")}</span></h3>
        ${s.contracts.length ? `<div class="er-table-wrap"><table class="er-table"><thead><tr><th>장비</th><th>임대사</th><th>상태</th><th>기간</th><th>단가</th><th class="num">가동 누계</th><th></th></tr></thead><tbody>
        ${s.contracts.map((c) => `<tr><td><b>${esc(eqName(c))}</b><br><span class="er-muted">${esc((c.equipment || {}).reg_no || "")}</span></td><td>${esc(c.lessor_name)}</td><td>${badge(c.status)}</td>
          <td>${esc(c.start_date)} ~ ${esc(c.end_date)}</td><td>${c.billing_unit === "MONTHLY" ? "월대" : "일대"} ${won(c.unit_rate)}</td><td class="num">${c.total_hours}h</td>
          <td><button type="button" class="er-btn er-btn--sm" data-log="${c.id}">가동일지</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="er-muted">이 현장에 임차 중인 장비가 없습니다.</p>'}</div>`).join("")}`;
    view.querySelectorAll("[data-log]").forEach((b) => b.addEventListener("click", () => show("logs", b.dataset.log)));
  }

  // ── 가동일지 ──
  async function logs(cid) {
    const list = (await api(APP, "/contracts")).items.filter((c) => c.status !== "ENDED");
    cid = cid || (list[0] || {}).id;
    if (!cid) { view.innerHTML = '<div class="er-card">진행 중인 계약이 없습니다.</div>'; return; }
    const r = await api(APP, `/contracts/${cid}`);
    const c = r.item;
    view.innerHTML = `<div class="er-card"><h2>🗓 장비별 가동일지</h2><div class="er-row"><label class="er-field">장비 계약<select id="lc">${list.map((x) =>
      `<option value="${x.id}" ${x.id === cid ? "selected" : ""}>${esc((x.site || {}).site_name || "")} · ${esc(eqName(x))}</option>`).join("")}</select></label></div>
      <p class="er-muted">${c.billing_unit === "MONTHLY" ? `월대: 월 ${c.std_hours_month}h 초과분 할증` : `일대: 일 ${c.std_hours_day}h 초과분 할증`} · 초과 할증 ${won(c.overtime_rate_hr)}/h · 기간 ${esc(c.start_date)} ~ ${esc(c.end_date)}</p>
      <div class="er-row"><label class="er-field">작업일<input type="date" id="wd" value="${ER.today()}" min="${esc(c.start_date)}" max="${esc(c.end_date)}"></label>
      <label class="er-field">가동시간(h)<input type="number" id="hw" step="0.5" min="0" max="24" value="8"></label>
      <label class="er-field">초과시간(h, 비우면 자동)<input type="number" id="ot" step="0.5" min="0"></label>
      <label class="er-field">대기 사유<select id="ir"><option value="">-</option>${r.idle_reasons.map((x) => `<option>${esc(x)}</option>`).join("")}</select></label>
      <label class="er-field">메모<input id="mm"></label><button type="button" class="er-btn" id="addLog">기록</button></div></div>
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>작업일</th><th class="num">가동</th><th class="num">초과</th><th>대기 사유</th><th>메모</th><th>현장 확인</th><th>기사 확인</th><th></th></tr></thead><tbody>
      ${c.logs.slice().reverse().map((o) => `<tr><td>${esc(o.work_date)}</td><td class="num">${o.hours_worked}h</td><td class="num">${o.overtime_hours}h</td><td>${esc(o.idle_reason || "-")}</td><td>${esc(o.memo)}</td>
        <td>${o.site_mgr_ok ? "✓" : "-"}</td><td>${o.operator_ok ? "✓" : "대기"}</td><td><button type="button" class="er-btn er-btn--ghost er-btn--sm" data-del="${o.id}">삭제</button></td></tr>`).join("") || '<tr><td colspan="8">가동일지가 없습니다.</td></tr>'}</tbody></table></div>`;
    view.querySelector("#lc").addEventListener("change", (e) => show("logs", e.target.value));
    view.querySelector("#addLog").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      await api(APP, `/contracts/${cid}/logs`, { body: { work_date: view.querySelector("#wd").value, hours_worked: Number(view.querySelector("#hw").value || 0),
        overtime_hours: Number(view.querySelector("#ot").value || 0), idle_reason: view.querySelector("#ir").value, memo: view.querySelector("#mm").value } });
      show("logs", cid);
    }));
    view.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", (e) => lock(e.currentTarget, async () => { await api(APP, `/logs/${b.dataset.del}`, { method: "DELETE" }); show("logs", cid); })));
  }

  // ── 월별 합산 청구 ──
  async function bills(ym) {
    ym = ym || ER.ym();
    const [est, sum] = await Promise.all([api(APP, `/estimate?ym=${ym}`), api(APP, `/summary?ym=${ym}`)]);
    const e = est.estimate, s = sum.summary;
    view.innerHTML = `<div class="er-card"><h2>💳 회사 합산 청구</h2><div class="er-row"><label class="er-field">청구월<input type="month" id="ym" value="${esc(ym)}"></label>
      <button type="button" class="er-btn er-btn--ghost" id="pr">🖨 인쇄</button></div></div>
      <div class="er-card"><h3>확정 청구서 (임대사 월 마감분) — 합계 ${won(s.total)} · 미지급 ${won(s.outstanding)}</h3>
      ${s.sites.map((st) => `<h4>📍 ${esc(st.site_name)} — ${won(st.total)}</h4><div class="er-table-wrap"><table class="er-table"><thead><tr><th>장비</th><th>임대사</th><th>산출 내역</th><th class="num">공급가액</th><th class="num">부가세</th><th class="num">합계</th><th>지급기한</th><th>상태</th></tr></thead><tbody>
        ${st.lines.map((b) => `<tr><td>${esc(b.equipment_name)}</td><td>${esc(b.lessor_name)}</td><td class="er-muted" style="white-space:normal;min-width:220px">${b.detail.map(esc).join("<br>")}</td>
        <td class="num">${won(b.supply_amount)}</td><td class="num">${won(b.vat)}</td><td class="num"><b>${won(b.total)}</b></td><td>${esc(b.due_date)}</td><td>${badge(b.status_label)}</td></tr>`).join("")}</tbody></table></div>`).join("") || '<p class="er-muted">아직 마감된 청구서가 없습니다.</p>'}</div>
      <div class="er-card"><h3>예상 청구액 (현재 가동일지 기준 미리보기) — ${won(e.total)}</h3><div class="er-table-wrap"><table class="er-table"><thead><tr><th>현장</th><th>장비</th><th>임대사</th><th>구분</th><th class="num">가동일</th><th class="num">가동h</th><th class="num">초과h</th><th class="num">공급가액</th><th class="num">합계</th></tr></thead><tbody>
      ${e.lines.map((x) => `<tr><td>${esc(x.site_name)}</td><td>${esc(x.equipment_name)}</td><td>${esc(x.lessor_name)}</td><td>${x.billing_unit === "MONTHLY" ? "월대" : "일대"}</td>
        <td class="num">${x.work_days}</td><td class="num">${x.total_hours}</td><td class="num">${x.overtime_hours}</td><td class="num">${won(x.supply_amount)}</td><td class="num">${won(x.total)}</td></tr>`).join("") || '<tr><td colspan="9">해당 월 사용 장비가 없습니다.</td></tr>'}</tbody></table></div></div>`;
    view.querySelector("#ym").addEventListener("change", (ev) => show("bills", ev.target.value));
    view.querySelector("#pr").addEventListener("click", () => window.print());
  }

  // ── 반납 정산 ──
  async function ret(cid) {
    const list = (await api(APP, "/contracts")).items.filter((c) => c.status !== "ENDED");
    cid = cid || (list[0] || {}).id;
    if (!cid) { view.innerHTML = '<div class="er-card">반납할 장비 계약이 없습니다.</div>'; return; }
    const [d, cmp] = await Promise.all([api(APP, `/contracts/${cid}`), api(APP, `/contracts/${cid}/compare`)]);
    const c = d.item, k = cmp.compare;
    const photos = (ps) => ps.map((p) => `<figure class="er-photo"><img alt="${esc(p.label || "사진")}" src="${ER.fileUrl(APP, p.file)}"><figcaption>${esc(p.label || "")}<br><code>${esc(p.sha256.slice(0, 12))}…</code></figcaption></figure>`).join("") || '<span class="er-muted">없음</span>';
    const pending = c.status === "RETURN_PENDING";
    view.innerHTML = `<div class="er-card"><h2>🔁 반납 정산 — 출고 vs 반납 비교</h2><div class="er-row"><label class="er-field">장비 계약<select id="rc">${list.map((x) =>
      `<option value="${x.id}" ${x.id === cid ? "selected" : ""}>${esc((x.site || {}).site_name || "")} · ${esc(eqName(x))} (${x.status})</option>`).join("")}</select></label></div>
      <p>${badge(c.status)} 가동시간계: 출고 ${k.dispatch_hour_meter}h → 반납 ${k.return_hour_meter || "-"}h ${k.meter_hours_used != null ? `(계기 사용 ${k.meter_hours_used}h / 가동일지 합계 ${k.logged_hours}h)` : `(가동일지 합계 ${k.logged_hours}h)`}</p></div>
      <div class="er-card"><div class="er-row" style="align-items:flex-start"><div style="flex:1"><h3>출고 전 사진</h3><div class="er-photos">${photos(k.dispatch_photos)}</div></div>
      <div style="flex:1"><h3>반납 사진</h3><div class="er-photos" id="rph">${photos(k.return_photos)}</div>
      ${pending ? "" : '<div class="er-row" style="margin-top:8px"><input type="file" id="rfile" accept="image/*" capture="environment" multiple><input id="rlabel" placeholder="부위"></div>'}</div></div></div>
      <div class="er-card"><h3>점검표 비교</h3><div class="er-table-wrap"><table class="er-table"><thead><tr><th>항목</th><th>출고 시</th><th>반납 시</th></tr></thead><tbody>
      ${k.rows.map((r2, i) => `<tr><td>${esc(r2.item)}</td><td>${r2.dispatch.ok == null ? "-" : (r2.dispatch.ok ? "양호" : "이상")} ${esc(r2.dispatch.note || "")}</td>
        <td>${pending ? `${r2.return.ok == null ? "-" : (r2.return.ok ? "양호" : "이상")} ${esc(r2.return.note || "")}` : `<label><input type="checkbox" data-ok="${i}" checked> 양호</label> <input data-note="${i}" placeholder="특이사항">`}
        ${r2.changed ? ' <span class="er-badge er-badge--err">변동</span>' : ""}</td></tr>`).join("")}</tbody></table></div>
      ${pending ? '<p class="er-warnbox">반납 요청이 접수되었습니다. 임대사의 반납 확인을 기다리는 중입니다.</p>' : `<div class="er-row" style="margin-top:10px"><label class="er-field">반납 가동시간계(h)<input id="rhm" type="number" step="0.1" value="${k.dispatch_hour_meter}"></label>
      <label class="er-field" style="flex:3">반납 메모<input id="rnote"></label><button type="button" class="er-btn er-btn--ok" id="rsend">반납 요청</button></div>`}</div>`;
    view.querySelector("#rc").addEventListener("change", (e) => show("ret", e.target.value));
    if (pending) return;
    view.querySelector("#rfile").addEventListener("change", async (ev) => {
      for (const f of Array.from(ev.target.files || [])) {
        try { await api(APP, `/contracts/${cid}/return/photo`, { body: { data_url: await ER.readImage(f), label: view.querySelector("#rlabel").value } }); } catch (e) { ER.showError(e); }
      }
      show("ret", cid);
    });
    view.querySelector("#rsend").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      const checklist = {};
      k.rows.forEach((r2, i) => { checklist[r2.item] = { ok: view.querySelector(`[data-ok="${i}"]`).checked, note: view.querySelector(`[data-note="${i}"]`).value }; });
      await api(APP, `/contracts/${cid}/return`, { body: { return_hour_meter: Number(view.querySelector("#rhm").value || 0), checklist, note: view.querySelector("#rnote").value } });
      show("ret", cid);
    }));
  }

  // ── 현장 관리 ──
  async function sites() {
    const r = await api(APP, "/sites");
    view.innerHTML = `<div class="er-card"><div class="er-row"><h2 style="flex:1;margin:0">📍 공사 현장 ${r.items.length}곳</h2><button type="button" class="er-btn" id="addSite">＋ 현장 등록</button></div></div>
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>현장명</th><th>소재지</th><th>발주자(원청)</th><th>지급보증서</th><th></th></tr></thead><tbody>
      ${r.items.map((s) => `<tr><td><b>${esc(s.site_name)}</b></td><td>${esc(s.site_address)}</td><td>${esc(s.prime_contractor)}</td><td>${esc(s.payment_guarantee_no || "-")} ${esc(s.guarantee_issuer || "")}</td>
        <td><button type="button" class="er-btn er-btn--ghost er-btn--sm" data-e="${s.id}">수정</button></td></tr>`).join("") || '<tr><td colspan="5">등록된 현장이 없습니다.</td></tr>'}</tbody></table></div>`;
    view.querySelector("#addSite").addEventListener("click", () => siteForm(null));
    view.querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => siteForm(r.items.find((x) => x.id === b.dataset.e))));
  }
  function siteForm(s) {
    s = s || {};
    const f = (id, label) => `<label class="er-field">${label}<input id="s_${id}" value="${esc(s[id] || "")}"></label>`;
    const m = modal(s.id ? "현장 수정" : "현장 등록", `<div class="er-row">${f("site_name", "현장명")}${f("site_address", "현장 소재지")}</div>
      <div class="er-row">${f("prime_contractor", "발주자(원수급인)")}${f("payment_guarantee_no", "대여대금 지급보증서 번호")}${f("guarantee_issuer", "보증 발급기관")}</div>`,
      { foot: '<button type="button" class="er-btn" id="sSave">저장</button>' });
    m.querySelector("#sSave").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      const body = {}; ["site_name", "site_address", "prime_contractor", "payment_guarantee_no", "guarantee_issuer"].forEach((k) => { body[k] = m.querySelector(`#s_${k}`).value; });
      await api(APP, s.id ? `/sites/${s.id}` : "/sites", { method: s.id ? "PUT" : "POST", body }); m.close(); sites();
    }));
  }

  start();
})();
