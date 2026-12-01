/* apps/rent_dist/rent3_contract/frontend/convo.js — 대화형 스마트 계약 화면 (CHAT_FLOW_PLAN.md Phase 3).
 *
 * 서버 대본(GET /sessions/{id} 의 script)을 그대로 그린다.
 *   - 대화 기록: AI 진행자 질문 · 당사자 답변 · 일반 대화(제안·수정 요청 포함)를 시각순 말풍선으로
 *   - 진행 막대: 화면 위쪽, 탭하면 단계 목록
 *   - 액션 독: 입력창 바로 위 고정 — '지금 할 일'만, 내 차례가 아니면 "○○님이 진행 중" + 다시 알림
 *   - 글자로 답하기: 내 차례 질문이면 입력창 글을 /script/parse 로 해석 → (되묻기) → /script/answer
 * 예전 카드 화면은 주소에 ?ui=cards 를 붙이면 그대로 쓸 수 있다(?ui=chat 으로 되돌림).
 */
(function () {
  "use strict";
  const C = window.R3C;
  if (!C) return;
  const { APP_ID, adminProxy, currentRole, state: S, esc, fmtWon, hhmm, FIELD_LABEL } = C;

  // ── 화면 방식 선택 (기본: 대화형) ──
  const KEY = "rent3_contract_ui";
  let mode = "chat";
  try {
    const q = C.params.get("ui");
    if (q === "cards" || q === "chat") window.localStorage.setItem(KEY, q);
    mode = window.localStorage.getItem(KEY) || "chat";
  } catch (_) { mode = C.params.get("ui") === "cards" ? "cards" : "chat"; }
  C.convoMode = mode !== "cards";
  if (!C.convoMode) return;
  document.body.classList.add("cv-convo");

  const ROLE_KO = { lessor: "임대인", tenant: "임차인" };
  let busy = false;
  let lastSig = "";
  let lastStage = "";
  let pendingConfirm = null;   // 글자 답 되묻기 {stage, action, value, text}
  let forceChat = false;       // '일반 대화로 보내기' 토글
  let dockSig = "";            // 액션 독 마지막 그림 서명
  let autoRecheckedKey = "";   // 당일 등기부 확인 완료 시 재열람 자동 통과 키(sid:rev)

  // ── 레이아웃: 진행 막대 · 고정 하단(독 + 입력창) ──
  function ensureLayout() {
    if (document.getElementById("cvDock")) return;
    const head = document.getElementById("cvHead");
    const prog = document.createElement("div");
    prog.id = "cvProgress";
    prog.className = "cv-progress";
    head.appendChild(prog);

    const ws = document.getElementById("chatWorkspace");
    const comp = document.getElementById("wsChatComposer");
    const footer = document.createElement("div");
    footer.id = "cvFooter";
    footer.className = "cv-footer";
    footer.innerHTML = `<button type="button" id="cvJump" class="cv-jump" hidden>⬇ 지금 할 일</button>
      <div id="cvDock" class="cv-dock" aria-live="polite"></div>`;
    ws.appendChild(footer);
    footer.appendChild(comp);

    // 입력창 위: '일반 대화로 보내기' 토글
    const tog = document.createElement("label");
    tog.className = "cv-chat-toggle";
    tog.hidden = true;
    tog.innerHTML = `<input type="checkbox" id="cvForceChat"> 💬 일반 대화로 보내기`;
    comp.insertBefore(tog, comp.firstChild);
    tog.querySelector("input").addEventListener("change", (e) => { forceChat = e.target.checked; updateComposerHint(); });

    // 보내기 버튼: 기존 리스너를 떼고 대화형 전송으로 바꾼다
    const oldBtn = document.getElementById("wsChatSend");
    const btn = oldBtn.cloneNode(true);
    oldBtn.replaceWith(btn);
    btn.addEventListener("click", () => onSend(btn));
    const inp = document.getElementById("wsChatMsg");
    inp.rows = 1;
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); onSend(btn); }
    });

    document.getElementById("cvJump").addEventListener("click", () => scrollToBottom(true));
    const list = document.getElementById("wsChatList");
    if (list) list.addEventListener("scroll", updateJump, { passive: true });
    window.addEventListener("resize", updateJump, { passive: true });
  }

  function nearBottom() {
    const list = document.getElementById("wsChatList");
    if (!list) return true;
    return list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  }
  function scrollToBottom(smooth) {
    const list = document.getElementById("wsChatList");
    if (!list) return;
    if (typeof list.scrollTo === "function") {
      list.scrollTo({ top: list.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    } else {
      list.scrollTop = list.scrollHeight;
    }
  }
  function updateJump() {
    const j = document.getElementById("cvJump");
    if (j) j.hidden = nearBottom();
  }

  // ── 서버 호출 ──
  function sid() { return S.activeSession && S.activeSession.id; }
  async function answer(btn, stage, action, value) {
    const run = async () => {
      const res = await Bass.api(APP_ID, `/sessions/${sid()}/script/answer`, {
        method: "POST", body: { stage, action, value: value || {}, rev: (S.script && S.script.rev) || "" },
      });
      pendingConfirm = null;
      if (res.message) Bass.updateAppAlert(res.level || "success", res.message);
      if (res.script) S.script = res.script;
      await C.fetchActiveSession(true);
    };
    if (btn) return Bass.withLock(btn, run);
    try { await run(); } catch (e) { Bass.showError(e); }
  }
  async function sendChat(text) {
    await Bass.api(APP_ID, `/sessions/${sid()}/messages`, { method: "POST", body: { kind: "question", body: text } });
  }

  // ── 글자로 답하기 ──
  function myCurrent() {
    const cur = S.script && S.script.current;
    return cur && cur.my_turn ? cur : null;
  }
  const TEXT_WIDGETS = ["account", "code4", "buttons", "agree", "recheck", "deposit_send"];
  const NO_TEXT_STAGES = ["join", "deposit_confirm"];   // 입장(본인인증 관문)·체결(입금 확인)은 버튼으로만
  function updateComposerHint() {
    const inp = document.getElementById("wsChatMsg");
    const tog = document.querySelector(".cv-chat-toggle");
    if (!inp) return;
    const cur = myCurrent();
    const wt = cur && cur.widget && cur.widget.type;
    const textable = Boolean(cur && TEXT_WIDGETS.includes(wt) && !NO_TEXT_STAGES.includes(cur.key));
    if (tog) tog.hidden = !textable;
    if (!textable || forceChat) { inp.placeholder = "상대방에게 보낼 메시지를 입력하세요"; return; }
    inp.placeholder = {
      account: cur.widget.placeholder || "예: 농협 123-4567-4567",
      code4: "통장에 찍힌 숫자 4자리 (예: 4821)",
      deposit_send: "예: 송금했어요",
    }[wt] || "답을 적거나 버튼을 눌러 주세요";
  }
  async function onSend(btn) {
    const inp = document.getElementById("wsChatMsg");
    const text = (inp.value || "").trim();
    if (!text || !sid()) return;
    await Bass.withLock(btn, async () => {
      const cur = myCurrent();
      if (cur && !forceChat && !NO_TEXT_STAGES.includes(cur.key) && TEXT_WIDGETS.includes(cur.widget.type)) {
        const p = await Bass.api(APP_ID, `/sessions/${sid()}/script/parse`, { method: "POST", body: { text } });
        if (p.ok) {
          inp.value = "";
          if (p.needs_confirm) {
            pendingConfirm = { stage: p.stage, action: p.action, value: p.value, text: p.confirm_text };
            renderDock(true);
            return;
          }
          await answer(null, p.stage, p.action, p.value);
          return;
        }
        if (p.hint) Bass.updateAppAlert("warning", p.hint);
      }
      await sendChat(text);
      inp.value = "";
      await refresh(true);
    });
  }

  // ── 대화 기록 ──
  function aiBubble(text, at, extraCls) {
    return `<div class="cv-row cv-row--ai ${extraCls || ""}"><span class="cv-ava" aria-hidden="true">🤖</span>
      <div class="cv-bubble"><div class="cv-meta">AI 진행자${at ? ` · ${esc(hhmm(at))}` : ""}</div>${esc(text)}</div></div>`;
  }
  function partyBubble(m) {
    const mine = m.by === currentRole;
    return `<div class="cv-row ${mine ? "cv-row--mine" : ""}">
      <div class="cv-bubble ${mine ? "cv-bubble--mine" : ""}"><div class="cv-meta">${esc(m.name || ROLE_KO[m.by])}${mine ? "(나)" : ` · ${ROLE_KO[m.by]}`} · ${esc(hhmm(m.at))}</div>${esc(m.text)}</div></div>`;
  }
  function transcriptHtml(sc, msgs, d) {
    const items = [];
    const isNow = (m) => Boolean(sc.current && m.by === "ai" && m.stage === sc.current.key && m.text === sc.current.ask);
    // 지금 질문은 언제나 맨 아래(입력 영역 바로 위)에 둔다 — 스크롤하지 않아도 보이게
    (sc.transcript || []).forEach((m, i) => items.push({ at: isNow(m) ? "\uffff" : (m.at || ""), ord: 0, i, html: m.by === "ai"
      ? aiBubble(m.text, m.at, isNow(m) ? "is-now" : "")
      : (m.by === "system" ? `<div class="cm-sys">${esc(m.text)}</div>` : partyBubble(m)) }));
    msgs.forEach((m, i) => items.push({ at: m.created_at || "", ord: 1, i, html: C.renderChatBubble(m, d) }));
    items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.ord - b.ord) || (a.i - b.i)));
    return items.map((x) => x.html).join("");
  }

  // ── 진행 막대 ──
  function renderProgress(sc) {
    const el = document.getElementById("cvProgress");
    if (!el) return;
    const prog = (sc.progress || []).filter((p) => p.key !== "enter");
    const cur = prog.find((p) => p.state === "current");
    const idx = cur ? prog.indexOf(cur) + 1 : prog.filter((p) => p.state !== "pending").length;
    el.innerHTML = `<button type="button" class="cv-progress__btn" aria-expanded="false">
        <span class="cv-progress__dots">${prog.map((p) => `<i class="cv-dot is-${p.state}" title="${esc(p.title)}"></i>`).join("")}</span>
        <span class="cv-progress__label">${sc.status === "COMPLETED" ? "체결 완료" : `${Math.min(idx, prog.length)}/${prog.length} ${esc(cur ? cur.title : "")}`}</span>
        <span aria-hidden="true">▾</span></button>
      <ol class="cv-progress__list" hidden>${prog.map((p) => `<li class="is-${p.state}">${{ done: "✅", skipped: "⏭️", current: "👉", pending: "⬜" }[p.state] || ""} ${esc(p.title)}</li>`).join("")}</ol>`;
    const btn = el.querySelector(".cv-progress__btn");
    btn.addEventListener("click", () => {
      const list = el.querySelector(".cv-progress__list");
      list.hidden = !list.hidden;
      btn.setAttribute("aria-expanded", String(!list.hidden));
    });
  }

  // ── 액션 독 ──
  function btnHtml(label, attrs, primary) {
    return `<button type="button" class="bass-btn bass-btn--sm ${primary ? "bass-btn--primary" : ""}" ${attrs}>${label}</button>`;
  }
  function optionListHtml(w) {
    const items = Array.isArray(w.option_items) ? w.option_items : null;
    if (!items) return "";
    const chips = items.length
      ? items.map((o) => {
          const qty = o.quantity && Number(o.quantity) > 1 ? ` ×${o.quantity}` : "";
          const cond = o.condition || "정상";
          const mark = o.checked === false ? "⚠️" : "✓";
          return `<span class="cv-opt-chip ${o.checked === false ? "is-warn" : ""}">${mark} ${esc(o.item || "옵션")}${esc(qty)} <em>(${esc(cond)})</em></span>`;
        }).join("")
      : `<span class="cv-opt-empty">등록된 옵션 항목이 없습니다.</span>`;
    const notes = (w.facility_notes || "").trim();
    return `<div class="cv-opts">
      <div class="cv-opts__head">🛋️ 옵션 리스트 (${items.length}개) · 사진 ${w.photos || 0}장</div>
      <div class="cv-opts__list">${chips}</div>
      ${notes ? `<div class="cv-opts__notes">📝 시설 메모: ${esc(notes)}</div>` : ""}
    </div>`;
  }
  function widgetHtml(s, cur) {
    const w = cur.widget || {};
    const bv = s.bank_verify || {};
    const skip = w.skip ? btnHtml(esc(w.skip.label), `data-cv="skip"`) : "";
    switch (w.type) {
      case "buttons":
        return `${optionListHtml(w)}<div class="cv-acts">${(w.buttons || []).map((b, i) => btnHtml(esc(b.label), `data-cv="btn" data-i="${i}"`, i === 0)).join("")}
          ${w.detail ? btnHtml(esc(w.detail.label), `data-cv="facility-open"`) : ""}</div>
          ${(w.links || []).length ? `<div class="cv-links">${w.links.map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}</div>` : ""}`;
      case "account":
        return `<div class="cv-form"><input class="bass-input" id="cvBank" placeholder="은행 (예: 농협)" autocomplete="off" style="flex:0 1 120px">
          <input class="bass-input" id="cvAcct" placeholder="계좌번호 (숫자·-)" inputmode="numeric" autocomplete="off" style="flex:1 1 160px">
          ${btnHtml("등록", `data-cv="account"`, true)}</div>
          <div class="cv-note">예금주: ${esc(w.holder || "")} 본인 명의 계좌만 등록할 수 있어요. 아래 입력창에 '농협 123-4567-4567'처럼 적어도 됩니다.</div>`;
      case "one_won_send": {
        const code = currentRole === "tenant" ? bv.to_lessor_code : bv.to_tenant_code;
        return `<div class="cv-note">받는 분 <strong>${esc(w.to_name)}</strong> · <strong>${esc(w.to_account || "-")}</strong> ${btnHtml("📋 계좌 복사", `data-cv="copy" data-text="${esc(w.to_account || "")}"`)}</div>
          <div class="cv-note">은행 앱에서 1원을 보내며 <strong>받는 분 통장 표시</strong>에 숫자 <strong class="cv-code">${esc(code || "----")}</strong>를 적어 주세요.</div>
          <label class="cv-check"><input type="checkbox" id="cvHolder"><span>송금 화면에서 예금주가 ${esc(w.to_name)}님인 것을 확인했습니다</span></label>
          <div class="cv-acts">${btnHtml("💸 1원 보냈어요", `data-cv="send"`, true)}${skip}</div>`;
      }
      case "code4":
        return `<div class="cv-form"><input class="bass-input cv-code-input" id="cvCode" maxlength="4" inputmode="numeric" placeholder="4자리" autocomplete="one-time-code">
          ${btnHtml("확인", `data-cv="code"`, true)}${skip}</div>
          <div class="cv-note">내 은행 앱 입금 내역(1원)의 받는 분 표시에 찍힌 숫자 4자리를 입력해 주세요.</div>`;
      case "registry":
        return `<div class="cv-note">📍 <strong>${esc(w.address || "")} ${esc(w.room_no || "")}호</strong></div>
          <div class="cv-acts">${btnHtml("📋 주소 복사", `data-cv="copy" data-text="${esc(`${w.address || ""} ${w.room_no || ""}호`.trim())}"`)}
          ${btnHtml("📄 등기부등본 열람 방법", `data-cv="iros"`, true)}${btnHtml("📝 열람 결과 입력·PDF 올리기", `data-cv="reg-form"`)}
          ${btnHtml("열람 생략 (본인 선택)", `data-cv="reg-skip"`)}</div>`;
      case "facility":
        return `${optionListHtml(w)}
          <div class="cv-acts">${btnHtml("🛋️ 점검표·사진 작성", `data-cv="facility-open"`)}${btnHtml("✅ 점검 완료", `data-cv="inspect"`, true)}</div>`;
      case "agree": {
        const t = s.terms || {};
        const rows = ["deposit", "contract_deposit", "monthly_rent", "maintenance_fee", "move_in_date", "lease_term_months"]
          .map((f) => `<span>${esc(FIELD_LABEL[f])}</span><strong>${esc(C.fmtField(f, t[f] != null ? t[f] : "-"))}</strong>`).join("");
        return `<div class="cv-terms">${rows}</div>
          ${w.open_requests ? `<div class="cv-note cv-warn">답하지 않은 제안·수정 요청 ${w.open_requests}건이 있어요. 위 대화에서 먼저 답해 주세요.</div>` : ""}
          <div class="cv-acts">${btnHtml("📄 표준계약서 열기", `data-cv="doc"`)}${btnHtml("✏️ 조건 수정 제안", `data-cv="propose"`)}
          ${btnHtml(`✅ 동의합니다 (v${w.revision})`, `data-cv="agree" ${w.open_requests ? "disabled" : ""}`, true)}</div>`;
      }
      case "sign":
        return `<div class="cv-acts">${btnHtml("✍️ 서명하기", `data-cv="sign"`, true)}${btnHtml("📄 표준계약서 다시 보기", `data-cv="doc"`)}</div>`;
      case "recheck":
        if (w.viewed_today) {
          return `<div class="cv-note">오늘 계약 중 확인하신 등기부등본으로 자동 확인을 진행합니다. (3차 확인은 잔금 처리 전 진행)</div>
            <div class="cv-acts">${btnHtml("✅ 변동 없음 · 계속 진행", `data-cv="recheck-ok"`, true)}</div>`;
        }
        return `<div class="cv-acts">${btnHtml("📄 다시 열람 방법", `data-cv="iros"`)}${btnHtml("✅ 변동 없음", `data-cv="recheck-ok"`, true)}
          ${btnHtml("⛔ 변동 있음 · 계약 중단", `data-cv="recheck-bad"`)}</div>`;
      case "deposit_send":
        return `<div class="cv-note">계약금 <strong>${esc(fmtWon(w.amount))}</strong> → <strong>${esc(w.account || "-")}</strong> (${esc(w.holder || "")})
          ${btnHtml("📋 계좌 복사", `data-cv="copy" data-text="${esc(w.account || "")}"`)}</div>
          <div class="cv-acts">${btnHtml("💸 송금했어요", `data-cv="sent"`, true)}</div>`;
      default:
        return "";
    }
  }
  function completeHtml() {
    return `<label class="cv-check"><input type="checkbox" id="cvOwnAcct"><span>내 은행 앱 <strong>입금 내역</strong>에서 계약금이 들어온 것을 직접 확인했습니다 (상대가 보여 주는 이체 화면은 위조될 수 있어요)</span></label>
      <div class="cv-acts">${btnHtml("💰 입금 확인 · 계약 체결", `data-cv="complete"`, true)}</div>`;
  }

  function renderDock(force) {
    const dock = document.getElementById("cvDock");
    const s = S.activeSession;
    const sc = S.script;
    if (!dock || !s || !sc) return;
    const active = dock.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
    if (active && !force) return;                       // 입력 중에는 다시 그리지 않는다
    const cur = sc.current;
    // 바뀐 것이 없으면 다시 그리지 않는다(2.5초 폴링마다 버튼이 새로 생기면 누르는 순간 사라질 수 있다)
    const bv = s.bank_verify || {};
    const dsig = [sc.rev, s.revision, s.status, s.pause_reason || "", JSON.stringify(pendingConfirm),
      bv.to_lessor_code || "", bv.to_tenant_code || "", JSON.stringify(s.option_checks || []), s.facility_notes || "", (s.facility_photos || []).length].join("|");
    if (!force && dsig === dockSig) return;
    dockSig = dsig;
    let html = "";
    if (sc.paused) {
      html = `<div class="cv-dock__head is-wait">⏸ 보류 중 · ${esc(s.pause_reason || "사유 없음")}</div>
        ${!adminProxy && currentRole ? `<div class="cv-acts">${btnHtml("▶️ 이어서 진행하기", `data-cv="resume"`, true)}</div>` : ""}`;
    } else if (!cur) {
      html = sc.status === "CANCELLED" ? `<div class="cv-dock__head is-wait">⛔ 중단된 계약입니다</div>` : "";
    } else if (pendingConfirm && pendingConfirm.stage === cur.key) {
      html = `<div class="cv-dock__head is-mine">🤖 ${esc(pendingConfirm.text)}</div>
        <div class="cv-acts">${btnHtml("예", `data-cv="pc-yes"`, true)}${btnHtml("다시 입력", `data-cv="pc-no"`)}</div>`;
    } else if (cur.my_turn) {
      const body = cur.key === "deposit_confirm" ? completeHtml() : widgetHtml(s, cur);
      html = `<div class="cv-dock__head is-mine">🟠 내 차례 · ${esc(cur.title)}</div>${body}`;
    } else if (!currentRole || adminProxy) {
      html = `<div class="cv-dock__head is-wait">👀 보기 전용 · 지금 단계: ${esc(cur.title)}</div>`;
    } else {
      html = `<div class="cv-dock__head is-wait">⏳ ${esc(cur.wait_text || `${cur.title} 진행을 기다리는 중`)}</div>
        ${(cur.waiting_on || []).length ? `<div class="cv-acts">${btnHtml("🔔 다시 알림", `data-cv="nudge"`)}</div>` : ""}`;
    }
    dock.innerHTML = html;
    dock.hidden = !html;
    bindDock(dock, s, cur);
    updateComposerHint();
  }

  function riskSkipModal(onOk) {
    const body = R3.openModal("⚠️ 등기부등본 열람을 생략할까요?", `
      <div class="cv-risk">
        <p><strong>등기부를 보지 않으면 다음을 확인할 수 없습니다.</strong></p>
        <ul><li>집주인이 실제 소유자인지 (사칭 임대인)</li><li>근저당(대출)이 얼마나 잡혀 있는지 — 경매 시 보증금을 돌려받지 못할 수 있어요</li>
        <li>압류·가압류·신탁 여부</li></ul>
        <p>열람 수수료는 700원이고 5분 정도 걸립니다. 그래도 생략하면 대화 기록에 <strong>"임차인 본인 선택으로 생략"</strong>이 남습니다.</p>
        <div class="cv-acts"><button type="button" class="bass-btn bass-btn--primary" id="cvRiskBack">등기부를 열람할게요</button>
        <button type="button" class="bass-btn" id="cvRiskOk">이해했으며 생략합니다</button></div>
      </div>`);
    body.querySelector("#cvRiskBack").addEventListener("click", () => R3.closeModal());
    body.querySelector("#cvRiskOk").addEventListener("click", function () { R3.closeModal(); onOk(this); });
  }
  function confirmModal(title, text, okLabel, onOk) {
    const body = R3.openModal(title, `<div class="cv-risk"><p>${text}</p><div class="cv-acts">
      <button type="button" class="bass-btn" id="cvCfNo">취소</button><button type="button" class="bass-btn bass-btn--primary" id="cvCfOk">${okLabel}</button></div></div>`);
    body.querySelector("#cvCfNo").addEventListener("click", () => R3.closeModal());
    body.querySelector("#cvCfOk").addEventListener("click", () => { R3.closeModal(); onOk(); });
  }
  function proposeChooser(s) {
    if (currentRole === "lessor") { C.openBundleDialog(s); return; }
    const fields = ["deposit", "contract_deposit", "monthly_rent", "maintenance_fee", "move_in_date", "lease_term_months"];
    const body = R3.openModal("✏️ 어떤 조건을 바꾸자고 할까요?", `<div class="cv-acts">${fields.map((f) =>
      `<button type="button" class="bass-btn" data-f="${f}">${esc(FIELD_LABEL[f])}</button>`).join("")}
      <button type="button" class="bass-btn" data-f="_req">특약·기타 문구</button></div>`);
    body.querySelectorAll("[data-f]").forEach((b) => b.addEventListener("click", () => {
      R3.closeModal();
      if (b.dataset.f === "_req") C.openRequestDialog(s); else C.openProposeDialog(s, b.dataset.f);
    }));
  }

  function bindDock(dock, s, cur) {
    const q = (sel) => dock.querySelector(sel);
    dock.querySelectorAll("[data-cv]").forEach((b) => b.addEventListener("click", function () {
      const k = this.dataset.cv;
      const stage = cur && cur.key;
      switch (k) {
        case "btn": {
          const def = cur.widget.buttons[Number(this.dataset.i)];
          if (def.endpoint === "respond") { C.respondToIncomingCall(this, s.id); return; }
          answer(this, stage, def.action, {});
          return;
        }
        case "account": answer(this, stage, "account", { bank_name: q("#cvBank").value.trim(), account_no: q("#cvAcct").value.trim() }); return;
        case "send": answer(this, stage, "send", { holder_name_checked: Boolean(q("#cvHolder") && q("#cvHolder").checked) }); return;
        case "code": answer(this, stage, "code", { code: q("#cvCode").value.trim() }); return;
        case "skip":
          if (stage === "one_won") {
            confirmModal("1원 확인을 생략할까요?", "상대방도 생략에 동의해야 생략됩니다. 대면 실물 신분증 확인으로 대신합니다.", "생략에 동의", () => answer(null, stage, "skip", {}));
          }
          return;
        case "copy":
          R3.copyText(this.dataset.text || "").then((ok) => Bass.updateAppAlert(ok ? "success" : "warning", ok ? "복사했습니다." : "복사에 실패했습니다. 길게 눌러 직접 복사해 주세요."));
          return;
        case "iros": C.openIrosGuideModal(s); return;
        case "reg-form": C.openStepModal(1, { forceDoc: true }); return;
        case "reg-skip": riskSkipModal((btn) => answer(btn, stage, "skip", { acknowledged: true })); return;
        case "facility-open": C.openStepModal(2, { forceDoc: true }); return;
        case "inspect": answer(this, stage, "inspect", {}); return;
        case "doc": C.openStepModal(s.current_step >= 4 ? 4 : 3, { forceDoc: true }); return;
        case "propose": proposeChooser(s); return;
        case "agree": answer(this, stage, "agree", { revision: s.revision }); return;
        case "sign": C.openStepModal(4, { forceDoc: true }); return;
        case "recheck-ok": answer(this, stage, "recheck", { changed: false }); return;
        case "recheck-bad":
          confirmModal("⛔ 등기부에 변동이 있나요?", "근저당·압류·소유자 변경이 새로 생겼다면 계약을 <strong>중단</strong>합니다. 되돌릴 수 없어요.", "변동 있음 · 계약 중단",
            () => answer(null, stage, "recheck", { changed: true, confirm_cancel: true }));
          return;
        case "sent": answer(this, stage, "sent", {}); return;
        case "complete": answer(this, stage, "complete", { own_account_checked: Boolean(q("#cvOwnAcct") && q("#cvOwnAcct").checked) }); return;
        case "nudge":
          Bass.withLock(this, async () => {
            const r = await Bass.api(APP_ID, `/sessions/${s.id}/nudge`, { method: "POST", body: {} });
            Bass.updateAppAlert("success", r.message);
            await refresh(false);
          });
          return;
        case "resume": document.getElementById("btnPauseContract").click(); return;
        case "pc-yes": { const pc = pendingConfirm; answer(this, pc.stage, pc.action, pc.value); return; }
        case "pc-no": pendingConfirm = null; renderDock(true); document.getElementById("wsChatMsg").focus(); return;
        default:
      }
    }));
  }

  // ── 새로 그리기 (chat.js 의 refreshInlineChat 대신) ──
  async function refresh(markRead = true) {
    const list = document.getElementById("wsChatList");
    const s = S.activeSession;
    if (!s || !list || busy) return;
    busy = true;
    let shouldAutoRecheck = false;
    try {
      ensureLayout();
      if (!S.script || S.scriptFor !== s.id) {
        const r = await Bass.api(APP_ID, `/sessions/${s.id}/script`);
        S.script = r.script;
      }
      S.scriptFor = s.id;
      const d = await Bass.api(APP_ID, `/sessions/${s.id}/messages?mark_read=${markRead ? "true" : "false"}`);
      S.latestChatMessages = d.messages || [];
      const comp = document.getElementById("wsChatComposer");
      if (comp) comp.hidden = d.read_only || adminProxy || !currentRole;
      const note = document.getElementById("wsChatNote");
      if (note) note.textContent = d.purged ? d.purged_note : "";
      const sc = S.script;
      renderProgress(sc);
      const sig = `${sc.rev}|${JSON.stringify((d.messages || []).map((m) => [m.id, m.status]))}`;
      const stage = (sc.current && sc.current.key) || sc.status;
      if (sig !== lastSig) {
        const stick = !lastSig || stage !== lastStage || nearBottom();
        lastSig = sig;
        if (stage !== lastStage) pendingConfirm = null;
        lastStage = stage;
        list.innerHTML = transcriptHtml(sc, d.messages || [], d);
        list.querySelectorAll(".cm-act").forEach((btn) => btn.addEventListener("click", () => {
          Bass.withLock(btn, async () => {
            const res = await Bass.api(APP_ID, `/sessions/${s.id}/messages/${btn.dataset.id}/respond`, { method: "POST", body: { action: btn.dataset.act } });
            Bass.updateAppAlert("success", res.message);
            await C.fetchActiveSession(true);
          });
        }));
        renderDock(false);
        if (stick) requestAnimationFrame(() => scrollToBottom(false));
      } else {
        renderDock(false);
      }
      updateJump();
      // 당일 계약 중 이미 등기부등본을 직접 확인한 경우, 서명 직후 중복 재열람을 자동 통과(3차 확인은 잔금 처리 전 진행)
      const rc = sc && !sc.paused && sc.current;
      const rcKey = `${s.id}:${s.revision}`;
      if (rc && rc.key === "recheck" && rc.my_turn && !adminProxy && rc.widget && rc.widget.viewed_today && autoRecheckedKey !== rcKey) {
        autoRecheckedKey = rcKey;
        shouldAutoRecheck = true;
      }
    } catch (e) {
      Bass.showError(e);
    } finally {
      busy = false;
    }
    if (shouldAutoRecheck) {
      await answer(null, "recheck", "recheck", { changed: false });
    }
  }

  C.convoRefresh = refresh;
  C.renderWsActionBar = function () {};
})();
