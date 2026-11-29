/* apps/equip_rent/equip_contract/frontend/app.js — 채팅 기반 건설기계 스마트 계약 (Step 0~5, 3초 폴링 미러링). */
(function () {
  "use strict";
  const ER = window.ER;
  const { esc, won, api, lock, modal, badge } = ER;
  const APP = "equip_contract";
  const root = document.getElementById("root");
  const PARTY_KO = { lessor: "임대사", lessee: "임차사", system: "앱" };
  let cur = null;     // 현재 세션 view
  let me = "";        // lessor | lessee
  let timer = null;

  ER.topbar("EquipRent — 건설기계 스마트 전자계약", "스마트 전자계약");

  function start() {
    if (!ER.session()) { ER.loginPanel(root, null, start); return; }
    const sid = new URLSearchParams(location.search).get("s");
    if (sid) room(sid); else home();
  }

  // ── 홈: 내 계약방 · 코드로 참가 · (임대사) 새 계약방 ──
  async function home() {
    clearInterval(timer);
    const s = ER.session();
    root.innerHTML = `<div class="er-card"><h2>🤝 건설기계 스마트 전자계약</h2>
      <p class="er-muted">임대사·임차사가 같은 계약방에서 채팅하며 적격 확인 → 출고 점검 → 공정위 표준계약서 동의 → 전자서명 → 현장 인도를 완료합니다.</p>
      <div class="er-row"><label class="er-field">초대 코드(6자리)<input id="joinCode" inputmode="numeric" maxlength="6" placeholder="123456"></label>
      <button type="button" class="er-btn" id="btnJoin">계약방 참가</button></div></div>
      <div class="er-card" id="newBox"></div><div class="er-card"><h3>내 계약방</h3><div id="mySessions">불러오는 중…</div></div>`;
    document.getElementById("btnJoin").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      const r = await api(APP, "/sessions/join", { body: { code: document.getElementById("joinCode").value } });
      go(r.session.id);
    }));
    const nb = document.getElementById("newBox");
    if (s.role === "lessor") {
      const eq = await api("equip_lessor", "/equipment").catch((e) => { ER.showError(e); return { items: [] }; });
      const av = eq.items.filter((x) => x.status === "AVAILABLE");
      nb.innerHTML = `<h3>새 계약방 열기 (자사 임대 가능 장비)</h3>${av.length ? `<div class="er-row"><select id="newEq">${av.map((x) =>
        `<option value="${x.id}">${esc(x.equipment_type)} · ${esc(x.equipment_name)} (${esc(x.reg_no)})</option>`).join("")}</select>
        <button type="button" class="er-btn" id="btnOpen">계약방 열기</button></div>` : '<p class="er-muted">임대 가능(AVAILABLE) 장비가 없습니다.</p>'}`;
      const bo = document.getElementById("btnOpen");
      if (bo) bo.addEventListener("click", (e) => lock(e.currentTarget, async () => {
        const r = await api(APP, "/sessions", { body: { equipment_id: document.getElementById("newEq").value } }); go(r.session.id);
      }));
    } else {
      nb.innerHTML = '<h3>새 계약 요청</h3><p class="er-muted">장비 탐색 포털에서 원하는 장비의 <b>🤝 계약 요청</b>을 누르거나, 임대사에게 받은 초대 코드로 참가하세요.</p><a class="er-btn" href="/equip_portal/">🏗️ 장비 탐색 포털</a>';
    }
    const my = await api(APP, "/sessions");
    document.getElementById("mySessions").innerHTML = my.items.length ? `<div class="er-table-wrap"><table class="er-table"><thead><tr><th>장비</th><th>코드</th><th>상태</th><th>진행</th><th>생성</th><th></th></tr></thead><tbody>${my.items.map((x) =>
      `<tr><td>${esc(x.equipment_name)} <span class="er-muted">${esc(x.reg_no)}</span></td><td><code>${esc(x.code)}</code></td><td>${badge(x.status)}</td>
      <td>Step ${x.step}</td><td>${esc(x.created_at.slice(0, 16).replace("T", " "))}</td><td><button type="button" class="er-btn er-btn--sm" data-go="${x.id}">열기</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="er-muted">아직 계약방이 없습니다.</p>';
    root.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  }
  function go(id) { history.pushState(null, "", `?s=${encodeURIComponent(id)}`); room(id); }
  window.addEventListener("popstate", start);

  // ── 계약방 ──
  async function room(id) {
    clearInterval(timer);
    try {
      const r = await api(APP, `/sessions/${id}`);
      cur = r.session; me = r.me;
    } catch (e) { ER.showError(e); home(); return; }
    root.innerHTML = `<div class="er-card"><div class="er-row"><button type="button" class="er-btn er-btn--ghost er-btn--sm" id="back">← 목록</button>
      <h2 style="margin:0;flex:1" id="title"></h2><span id="stBadge"></span></div><div class="er-steps" id="steps" style="margin-top:10px"></div>
      <p class="er-muted" id="parties" style="margin:8px 0 0"></p></div>
      <div class="er-card"><div class="er-chat" id="chat"></div>
      <div class="er-row" style="margin-top:10px"><input id="msg" style="flex:1" placeholder="메시지 입력 (Enter 전송)" maxlength="1000">
      <button type="button" class="er-btn" id="send">전송</button></div></div>
      <div class="er-row"><button type="button" class="er-btn er-btn--ghost er-btn--sm" id="docBtn">📜 표준계약서 미리보기</button>
      <button type="button" class="er-btn er-btn--danger er-btn--sm" id="cancelBtn">계약방 종료</button></div>`;
    document.getElementById("back").addEventListener("click", () => { history.pushState(null, "", location.pathname); home(); });
    document.getElementById("send").addEventListener("click", send);
    document.getElementById("msg").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) send(); });
    document.getElementById("docBtn").addEventListener("click", termsModal);
    document.getElementById("cancelBtn").addEventListener("click", (e) => {
      const m = modal("계약방 종료", "<p>계약방을 종료하면 장비 예약이 해제되고 다시 열 수 없습니다. 종료할까요?</p>",
        { foot: '<button type="button" class="er-btn er-btn--ghost" data-close>취소</button><button type="button" class="er-btn er-btn--danger" id="cfCancel">종료</button>' });
      m.querySelector("#cfCancel").addEventListener("click", (ev) => lock(ev.currentTarget, async () => { set((await api(APP, `/sessions/${cur.id}/cancel`, { body: {} })).session); m.close(); }));
    });
    render(true);
    timer = setInterval(poll, 3000);
  }

  async function poll() {
    if (!cur || document.hidden) return;
    try {
      const r = await api(APP, `/sessions/${cur.id}`, { silent: true });
      if (r.session.updated_at !== cur.updated_at || r.session.messages.length !== cur.messages.length) { cur = r.session; render(); }
    } catch (e) { /* 일시 오류는 다음 주기에 재시도 */ }
  }
  function set(s) { cur = s; render(); }
  async function send() {
    const el = document.getElementById("msg");
    if (!el.value.trim()) return;
    const text = el.value; el.value = "";
    try { set((await api(APP, `/sessions/${cur.id}/messages`, { body: { text }, silent: true })).session); } catch (e) { el.value = text; ER.showError(e); }
  }

  function render(scroll) {
    const s = cur;
    document.getElementById("title").textContent = `${s.equipment ? s.equipment.equipment_name : ""} (${s.equipment ? s.equipment.reg_no : ""})`;
    document.getElementById("stBadge").innerHTML = badge(s.status);
    document.getElementById("steps").innerHTML = s.step_titles.map((t, i) => `<span class="er-step ${s.step_done[i] ? "done" : (i === s.step && s.status === "IN_PROGRESS" ? "cur" : "")}">Step ${i} ${esc(t)}${s.step_done[i] ? " ✓" : ""}</span>`).join("");
    document.getElementById("parties").innerHTML = `임대사 <b>${esc(s.lessor_name)}</b> · 임차사 <b>${esc(s.lessee_name || "(미연결)")}</b> · 나: <b>${PARTY_KO[me]}</b> · 초대 코드 <code>${esc(s.code)}</code>`;
    document.getElementById("cancelBtn").hidden = s.status !== "IN_PROGRESS";
    const chat = document.getElementById("chat");
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 80;
    chat.innerHTML = s.messages.map((m) => m.by === "system" ? `<div class="er-msg er-msg--system">🛠 ${esc(m.text)}</div>` :
      `<div class="er-msg ${m.by === me ? "er-msg--me" : ""}"><small>${PARTY_KO[m.by]} · ${esc(m.at.slice(11, 16))}</small>${esc(m.text)}</div>`).join("") + appCard(s);
    bindCard(chat);
    if (scroll || nearBottom) chat.scrollTop = chat.scrollHeight;
  }

  const mark = (ok) => ok ? '<span class="er-badge er-badge--ok">✓</span>' : '<span class="er-badge">대기</span>';
  function both(obj, f) { return `임대사 ${mark(f ? f(obj.lessor) : obj.lessor)} · 임차사 ${mark(f ? f(obj.lessee) : obj.lessee)}`; }

  function appCard(s) {
    if (s.status === "COMPLETED") return `<div class="er-appcard"><h4>✅ Step 5 · 현장 인도 & 계약 체결 완료</h4>
      <p>EquipContract <code>${esc(s.contract_id)}</code> 가 활성화되어 다중 장비 임차료 장부에 추가되었습니다.</p>
      <p class="er-muted">무결성 해시 <code>${esc(s.integrity_hash)}</code></p>
      <div class="er-row"><a class="er-btn" href="${me === "lessor" ? "/equip_lessor/" : "/equip_lessee/"}">${me === "lessor" ? "🚜 임대사 콘솔" : "👷 건설사 콘솔"}에서 보기</a></div></div>`;
    if (s.status === "CANCELLED") return '<div class="er-appcard"><h4>계약방이 종료되었습니다.</h4></div>';
    const st = s.step;
    if (st === 0) return `<div class="er-appcard"><h4>Step 0 · 연결</h4><p>상대방에게 초대 코드 <b style="font-size:20px">${esc(s.code)}</b> 를 전달해 주세요.
      상대방은 EquipRent 스마트 계약 화면에서 회사 계정으로 로그인 후 코드를 입력하면 연결됩니다.</p>
      <div class="er-row"><button type="button" class="er-btn er-btn--ghost er-btn--sm" data-act="copy">초대 링크 복사</button></div></div>`;
    if (st === 1) return `<div class="er-appcard"><h4>Step 1 · 적격·안전 확인</h4><p>지금부터 장비 스마트 계약을 시작합니다. 상호 담당자·사업자를 확인해 주세요.</p>
      <p>담당자·사업자 확인: ${both(s.identity_ok)} ${s.identity_ok[me] ? "" : '<button type="button" class="er-btn er-btn--sm" data-act="identity">내 확인 [✓]</button>'}</p>
      <p>적격 승인: ${both(s.eligibility_confirmed)}</p>
      <button type="button" class="er-btn" data-act="elig">[ 건설기계 적격·보험 확인 모달 ]</button></div>`;
    if (st === 2) return `<div class="er-appcard"><h4>Step 2 · 출고 전 상태 점검</h4>
      <p>점검표 ${Object.keys(s.dispatch.checklist).length}/${s.check_items.length} · 사진 ${s.dispatch.photos.length}/${s.max_photos}장 (SHA-256 봉인) · 가동시간계 ${s.dispatch.hour_meter}h</p>
      <p>확인: ${both(s.dispatch_confirmed)}</p><button type="button" class="er-btn" data-act="dispatch">[ 출고 전 장비 점검표·사진 확인 ]</button></div>`;
    if (st === 3) return `<div class="er-appcard"><h4>Step 3 · 표준계약서 확인·동의 (조건 r${s.terms_revision})</h4>
      <p>${s.terms.billing_unit === "MONTHLY" ? "월대" : "일대"} ${won(s.terms.unit_rate)} · ${esc(s.terms.start_date)} ~ ${esc(s.terms.end_date)} · 현장 ${esc(s.terms.site_name || "(미지정)")}</p>
      <p>임대인 동의 ${mark(s.consents.lessor === s.terms_revision)} / 임차인 동의 ${mark(s.consents.lessee === s.terms_revision)}</p>
      <button type="button" class="er-btn" data-act="terms">[ 공정위 건설기계임대차 표준계약서 확인 ]</button></div>`;
    if (st === 4) return `<div class="er-appcard"><h4>Step 4 · 전자서명</h4><p><b>상기 내용에 동의합니다.</b> · ${ER.today()}</p>
      <p>임대사 서명 ${mark(s.signatures.lessor)} · 임차사 서명 ${mark(s.signatures.lessee)}</p>
      ${s.signatures[me] ? "" : '<button type="button" class="er-btn" data-act="sign">✍️ 자필 전자서명</button>'}</div>`;
    return `<div class="er-appcard"><h4>Step 5 · 현장 인도 & 장부 개설</h4><p>장비 인도(키 전달·운행 개시)를 확인하면 계약이 활성화되고 장부가 개설됩니다.</p>
      <p>인도 확인: 임대사 ${mark(s.delivery.lessor)} · 임차사 ${mark(s.delivery.lessee)}</p>
      ${s.delivery[me] ? "" : `<div class="er-row"><label class="er-field">운행 개시 가동시간계(h)<input id="hmStart" type="number" step="0.1" value="${s.dispatch.hour_meter}"></label>
      <button type="button" class="er-btn er-btn--ok" data-act="deliver">🔑 장비 인도 확인</button></div>`}
      <p class="er-muted">※ RTMS 신고·전입신고·확정일자·주임법 5% 상한·도어락 절차는 건설기계 임대차에 적용하지 않습니다.</p></div>`;
  }

  function bindCard(chat) {
    chat.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", (e) => {
      const a = b.dataset.act;
      if (a === "copy") { navigator.clipboard && navigator.clipboard.writeText(`${location.origin}/equip_contract/ (초대 코드 ${cur.code})`); ER.notify("success", "초대 안내를 복사했습니다."); }
      if (a === "identity") lock(e.currentTarget, async () => set((await api(APP, `/sessions/${cur.id}/identity`, { body: {} })).session));
      if (a === "elig") eligibilityModal();
      if (a === "dispatch") dispatchModal();
      if (a === "terms") termsModal();
      if (a === "sign") signModal();
      if (a === "deliver") lock(e.currentTarget, async () => set((await api(APP, `/sessions/${cur.id}/delivery`, { body: { hour_meter_start: Number(document.getElementById("hmStart").value || 0) } })).session));
    }));
  }

  // ── Step 1 모달 ──
  function eligibilityModal() {
    const e = cur.eligibility, eq = cur.equipment || {}, isL = me === "lessor";
    const m = modal("건설기계 적격·보험·지급보증 확인", `
      <h4>① 건설기계등록원부 (소유자·저당/압류)</h4>
      <label class="er-row"><input type="checkbox" id="ownerOk" ${e.registry_owner_ok ? "checked" : ""} ${isL ? "" : "disabled"}> 등록원부 소유자가 임대사(${esc(cur.lessor_name)})와 일치</label>
      <label class="er-row"><input type="checkbox" id="lienFree" ${e.lien_free ? "checked" : ""} ${isL ? "" : "disabled"}> 저당·압류·가압류 없음</label>
      <details style="margin:8px 0"><summary>🤖 서류 텍스트 자동 읽기 (선택)</summary>
        <textarea id="aiText" style="width:100%" placeholder="등록원부·검사증·보험증 내용을 붙여넣으세요"></textarea>
        <button type="button" class="er-btn er-btn--ghost er-btn--sm" id="aiRead">읽기</button><div id="aiOut" class="er-muted">${e.ai_read && e.ai_read.reg_no ? fmtAi(e.ai_read) : ""}</div></details>
      <h4>② 정기검사 유효기간</h4><p>${esc(eq.inspection_until || "미등록")} ${mark(e.inspection_ok)} <span class="er-muted">(사용 종료일까지 유효해야 함)</span></p>
      <h4>③ 의무보험(공제) 가입</h4><p>${esc((eq.insurance_info || {}).provider || "미등록")} · 만료 ${esc((eq.insurance_info || {}).valid_until || "-")} ${mark(e.insurance_ok)}</p>
      <h4>④ 대여대금 지급보증서 ${cur.guarantee_required ? '<span class="er-badge er-badge--warn">필수</span>' : '<span class="er-badge">선택</span>'}</h4>
      <div class="er-row"><label class="er-field">보증서 번호<input id="gNo" value="${esc(e.guarantee_no)}" ${isL ? "disabled" : ""}></label>
      <label class="er-field">발급기관<input id="gIss" value="${esc(e.guarantee_issuer)}" ${isL ? "disabled" : ""} placeholder="건설공제조합 등"></label></div>
      <label class="er-row"><input type="checkbox" id="gOk" ${e.guarantee_ok ? "checked" : ""}> 지급보증서 발급·교부 확인</label>
      <p class="er-muted">${isL ? "임대사는 ①을, 임차사는 ④를 입력합니다." : "임차사는 ④ 지급보증서를 입력합니다. ①은 임대사가 확인합니다."} 항목을 바꾸면 양측 승인이 초기화됩니다.</p>`,
      { foot: '<button type="button" class="er-btn er-btn--ghost" id="eSave">저장</button><button type="button" class="er-btn er-btn--ok" id="eConfirm">적격 확인 승인</button>' });
    const payload = () => isL ? { registry_owner_ok: m.querySelector("#ownerOk").checked, lien_free: m.querySelector("#lienFree").checked, guarantee_ok: m.querySelector("#gOk").checked }
      : { guarantee_no: m.querySelector("#gNo").value, guarantee_issuer: m.querySelector("#gIss").value, guarantee_ok: m.querySelector("#gOk").checked };
    m.querySelector("#eSave").addEventListener("click", (ev) => lock(ev.currentTarget, async () => { set((await api(APP, `/sessions/${cur.id}/eligibility`, { body: payload() })).session); ER.notify("success", "저장했습니다."); }));
    m.querySelector("#eConfirm").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      set((await api(APP, `/sessions/${cur.id}/eligibility`, { body: payload(), silent: true })).session);
      set((await api(APP, `/sessions/${cur.id}/eligibility/confirm`, { body: {} })).session); m.close();
    }));
    m.querySelector("#aiRead").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      const r = await api(APP, `/sessions/${cur.id}/eligibility/ai-read`, { body: { text: m.querySelector("#aiText").value } });
      m.querySelector("#aiOut").innerHTML = fmtAi(r.result);
      if (isL && r.result.lien_free_suggest) m.querySelector("#lienFree").checked = true;
      cur = r.session;
    }));
  }
  function fmtAi(a) { return `등록번호 <b>${esc(a.reg_no || "?")}</b> ${a.reg_no_match ? "✓ 일치" : "⚠ 불일치/미확인"} · 소유자 ${esc(a.owner_name || "?")} · 검사유효 ${esc(a.inspection_until || "?")} · 저당/압류 표기 ${a.lien_or_seizure_words && a.lien_or_seizure_words.length ? esc(a.lien_or_seizure_words.join(",")) : "없음"}<br>${esc(a.note || "")}`; }

  // ── Step 2 모달 ──
  function dispatchModal() {
    const d = cur.dispatch;
    const rows = cur.check_items.map((k, i) => { const v = d.checklist[k] || {}; return `<tr><td>${esc(k)}</td>
      <td><label><input type="checkbox" data-ok="${i}" ${v.ok ? "checked" : ""}> 양호</label></td><td><input data-note="${i}" value="${esc(v.note || "")}" style="width:100%" placeholder="특이사항"></td></tr>`; }).join("");
    const m = modal("출고 전 장비 점검표·사진 (SHA-256 봉인)", `
      <div class="er-table-wrap"><table class="er-table"><thead><tr><th>점검 항목</th><th>상태</th><th>메모</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="er-row" style="margin-top:10px"><label class="er-field">계기판 가동시간(h)<input id="hm" type="number" step="0.1" value="${d.hour_meter}"></label>
      <label class="er-field" style="flex:3">점검 메모<input id="memo" value="${esc(d.memo)}"></label></div>
      <h4>출고 전 현장 사진 (최대 ${cur.max_photos}장)</h4>
      <div class="er-row"><input type="file" id="ph" accept="image/*" capture="environment" multiple><input id="phLabel" placeholder="부위 (예: 붐·와이어)"></div>
      <div class="er-photos" id="phList" style="margin-top:8px">${photoList(d.photos)}</div>
      <p class="er-muted">점검표·사진을 바꾸면 양측 확인과 서명이 초기화됩니다. 사진 원본의 SHA-256 해시가 계약서 무결성 해시에 포함됩니다.</p>`,
      { foot: '<button type="button" class="er-btn er-btn--ghost" id="dSave">점검표 저장</button><button type="button" class="er-btn er-btn--ok" id="dConfirm">점검 내용 확인 [✓]</button>' });
    const collect = () => {
      const checklist = {};
      cur.check_items.forEach((k, i) => { checklist[k] = { ok: m.querySelector(`[data-ok="${i}"]`).checked, note: m.querySelector(`[data-note="${i}"]`).value }; });
      return { checklist, hour_meter: Number(m.querySelector("#hm").value || 0), memo: m.querySelector("#memo").value };
    };
    m.querySelector("#dSave").addEventListener("click", (ev) => lock(ev.currentTarget, async () => { set((await api(APP, `/sessions/${cur.id}/dispatch`, { body: collect() })).session); ER.notify("success", "점검표를 저장했습니다."); }));
    m.querySelector("#dConfirm").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      set((await api(APP, `/sessions/${cur.id}/dispatch`, { body: collect(), silent: true })).session);
      set((await api(APP, `/sessions/${cur.id}/dispatch/confirm`, { body: {} })).session); m.close();
    }));
    m.querySelector("#ph").addEventListener("change", async (ev) => {
      for (const f of Array.from(ev.target.files || [])) {
        try {
          const data = await ER.readImage(f);
          const r = await api(APP, `/sessions/${cur.id}/dispatch/photo`, { body: { data_url: data, label: m.querySelector("#phLabel").value } });
          set(r.session); m.querySelector("#phList").innerHTML = photoList(cur.dispatch.photos);
        } catch (e) { ER.showError(e); }
      }
      ev.target.value = "";
    });
  }
  function photoList(ps) { return ps.map((p) => `<figure class="er-photo"><img alt="${esc(p.label || "사진")}" src="${ER.fileUrl(APP, p.file)}"><figcaption>${esc(p.label || "")}<br><code>${esc(p.sha256.slice(0, 16))}…</code></figcaption></figure>`).join("") || '<span class="er-muted">아직 사진이 없습니다.</span>'; }

  // ── Step 3 모달: 조건 제시 + 4방향 스크롤 표준계약서 ──
  async function termsModal() {
    let doc, sites = [];
    try {
      doc = (await api(APP, `/sessions/${cur.id}/document`)).document;
      sites = (await api(APP, `/sessions/${cur.id}/sites`)).items;
    } catch (e) { ER.showError(e); return; }
    const t = cur.terms, ct = t.cost_terms || {}, editable = cur.status === "IN_PROGRESS" && cur.step === 3;
    const f = (id, label, v, type) => `<label class="er-field">${label}<input id="t_${id}" type="${type || "text"}" value="${esc(v)}" ${editable ? "" : "disabled"}></label>`;
    const form = `<h4>채팅 내 조건 일괄 제시 (현재 r${cur.terms_revision})</h4>
      <div class="er-row"><label class="er-field">청구 단위<select id="t_billing_unit" ${editable ? "" : "disabled"}><option value="MONTHLY" ${t.billing_unit === "MONTHLY" ? "selected" : ""}>월대</option><option value="DAILY" ${t.billing_unit === "DAILY" ? "selected" : ""}>일대</option></select></label>
      ${f("unit_rate", "약정 단가(원)", t.unit_rate, "number")}${f("start_date", "시작일", t.start_date, "date")}${f("end_date", "종료일", t.end_date, "date")}
      <label class="er-field">부가세<select id="t_vat_separate" ${editable ? "" : "disabled"}><option value="1" ${t.vat_separate ? "selected" : ""}>별도(10%)</option><option value="0" ${t.vat_separate ? "" : "selected"}>포함</option></select></label></div>
      <div class="er-row">${f("std_hours_day", "기준 h/일", t.std_hours_day, "number")}${f("std_hours_month", "기준 h/월", t.std_hours_month, "number")}${f("overtime_rate_hr", "초과 할증(원/h)", t.overtime_rate_hr, "number")}
      ${f("payment_due_days", "지급기한(일)", t.payment_due_days, "number")}${f("delay_interest_pct", "지연이자(연%)", t.delay_interest_pct, "number")}${f("transport_fee", "운반비(원)", t.transport_fee, "number")}</div>
      <div class="er-row"><label class="er-field">기사 포함<select id="t_operator" ${editable ? "" : "disabled"}><option value="1" ${ct.operator_included ? "selected" : ""}>포함</option><option value="0" ${ct.operator_included ? "" : "selected"}>미포함</option></select></label>
      ${f("fuel_payer", "유류비 부담", ct.fuel_payer || "")}${f("transport_payer", "운반비 부담", ct.transport_payer || "")}${f("lodging_payer", "숙식비 부담", ct.lodging_payer || "")}</div>
      <div class="er-row"><label class="er-field">공사 현장<select id="t_site_id" ${editable ? "" : "disabled"}><option value="">＋ 새 현장 직접 입력</option>${sites.map((x) => `<option value="${x.id}" ${t.site_id === x.id ? "selected" : ""}>${esc(x.site_name)}</option>`).join("")}</select></label>
      ${f("site_name", "현장명", t.site_name)}${f("site_address", "현장 소재지", t.site_address)}${f("prime_contractor", "발주자(원청)", t.prime_contractor)}</div>
      <label class="er-field">특약사항<textarea id="t_custom_clauses" ${editable ? "" : "disabled"}>${esc(t.custom_clauses || "")}</textarea></label>`;
    const sheet = `<h3 style="margin:0">${esc(doc.title)}</h3><p class="er-muted">${esc(doc.notice)}</p>
      ${doc.sections.map((sec) => `<h4>${esc(sec.title)}</h4><table>${sec.rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`).join("")}</table>`).join("")}
      <h4>8. 일반조건 (공정위 표준약관 제10059호 요지)</h4><table>${doc.general_terms.map((g) => `<tr><td>제${g.no}조 ${esc(g.title)}</td><td style="white-space:normal">${esc(g.text)}</td></tr>`).join("")}</table>
      <h4>9. 특약사항</h4><p>${esc(doc.special_terms || "없음")}</p>
      <h4>10. 출고 전 점검 · 서명 · 봉인</h4><table><tr><td>출고 가동시간계</td><td>${doc.dispatch.hour_meter}h</td></tr>
      <tr><td>봉인 사진</td><td>${doc.dispatch.photos.map((p) => esc(p.sha256.slice(0, 20)) + "…").join("<br>") || "-"}</td></tr>
      <tr><td>전자서명</td><td>${["lessor", "lessee"].map((p) => doc.signatures[p] ? `${PARTY_KO[p]} ${esc(doc.signatures[p].name)} (${esc(doc.signatures[p].signed_at)})` : `${PARTY_KO[p]} 미서명`).join("<br>")}</td></tr>
      <tr><td>무결성 해시(SHA-256)</td><td><code>${esc(doc.integrity_hash || "서명 완료 시 생성")}</code></td></tr></table>`;
    const myOk = cur.consents[me] === cur.terms_revision;
    const m = modal("공정위 건설기계임대차 표준계약서 (제10059호)", (editable ? form + "<hr>" : "") + sheet, { wide: true,
      foot: editable ? `<button type="button" class="er-btn er-btn--ghost" id="tPrint">🖨 인쇄</button><button type="button" class="er-btn er-btn--ghost" id="tPropose">조건 제시(수정)</button>
        <button type="button" class="er-btn er-btn--ok" id="tConsent" ${myOk ? "disabled" : ""}>${me === "lessor" ? "임대인" : "임차인"} 동의 [✓] r${cur.terms_revision}</button>` : '<button type="button" class="er-btn er-btn--ghost" id="tPrint">🖨 인쇄</button>' });
    m.querySelector("#tPrint").addEventListener("click", () => window.print());
    if (!editable) return;
    const siteSel = m.querySelector("#t_site_id");
    siteSel.addEventListener("change", () => { const x = sites.find((y) => y.id === siteSel.value); if (x) { m.querySelector("#t_site_name").value = x.site_name; m.querySelector("#t_site_address").value = x.site_address; m.querySelector("#t_prime_contractor").value = x.prime_contractor; } });
    const v = (id) => m.querySelector(`#t_${id}`).value;
    const changes = () => ({ billing_unit: v("billing_unit"), unit_rate: Number(v("unit_rate")), start_date: v("start_date"), end_date: v("end_date"),
      vat_separate: v("vat_separate") === "1", std_hours_day: Number(v("std_hours_day")), std_hours_month: Number(v("std_hours_month")),
      overtime_rate_hr: Number(v("overtime_rate_hr")), payment_due_days: Number(v("payment_due_days")), delay_interest_pct: Number(v("delay_interest_pct")),
      transport_fee: Number(v("transport_fee")), site_id: v("site_id"), site_name: v("site_name"), site_address: v("site_address"), prime_contractor: v("prime_contractor"),
      custom_clauses: v("custom_clauses"), cost_terms: { operator_included: v("operator") === "1", fuel_payer: v("fuel_payer"), transport_payer: v("transport_payer"), lodging_payer: v("lodging_payer") } });
    m.querySelector("#tPropose").addEventListener("click", (ev) => lock(ev.currentTarget, async () => { set((await api(APP, `/sessions/${cur.id}/terms`, { body: changes() })).session); m.close(); termsModal(); }));
    m.querySelector("#tConsent").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      const before = cur.terms_revision;
      set((await api(APP, `/sessions/${cur.id}/terms`, { body: changes(), silent: true })).session);
      if (cur.terms_revision !== before) { ER.notify("warning", "조건이 변경되어 새 개정본으로 제시되었습니다.", "상대방도 다시 동의해야 합니다."); }
      set((await api(APP, `/sessions/${cur.id}/consent`, { body: { revision: cur.terms_revision } })).session); m.close();
    }));
  }

  // ── Step 4 모달: 자필 서명 캔버스 ──
  function signModal() {
    const m = modal("자필 전자서명", `<p><b>상기 내용에 동의합니다.</b> (${ER.today()}, 조건 r${cur.terms_revision})</p>
      <label class="er-field">서명자 성명<input id="sgName" maxlength="30"></label>
      <canvas class="er-sig" id="sg" width="480" height="170" aria-label="서명란"></canvas>
      <div class="er-row"><button type="button" class="er-btn er-btn--ghost er-btn--sm" id="sgClear">지우기</button></div>
      <p class="er-muted">서명 이미지의 SHA-256 과 계약 전체 내용이 함께 봉인됩니다.</p>`,
      { foot: '<button type="button" class="er-btn er-btn--ok" id="sgSubmit">서명 제출</button>' });
    const cv = m.querySelector("#sg"), ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height); ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.strokeStyle = "#0f172a";
    let drawing = false, strokes = 0;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.addEventListener("pointerdown", (e) => { drawing = true; strokes++; ctx.beginPath(); ctx.moveTo(...pos(e)); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", (e) => { if (drawing) { ctx.lineTo(...pos(e)); ctx.stroke(); } });
    cv.addEventListener("pointerup", () => { drawing = false; });
    m.querySelector("#sgClear").addEventListener("click", () => { ctx.fillRect(0, 0, cv.width, cv.height); strokes = 0; });
    m.querySelector("#sgSubmit").addEventListener("click", (ev) => lock(ev.currentTarget, async () => {
      if (!strokes) throw new ER.ERError("diff", "서명란에 직접 서명해 주세요.");
      set((await api(APP, `/sessions/${cur.id}/sign`, { body: { signer_name: m.querySelector("#sgName").value, image: cv.toDataURL("image/png") } })).session); m.close();
    }));
  }

  start();
})();
