/* apps/rent_dist/rent3_contract/frontend/wizard.js — 대면 스마트 계약 13단계 가로 탭 + 3컬럼(합의 사항·임대인·임차인) 체크 테이블 UI.
 *
 * 원칙:
 *   - 대면 계약이므로 채팅창·말풍선 없이 상단 가로 스크롤 탭 + 깔끔한 3컬럼 합의 테이블만 표시한다.
 *   - 이전 단계가 완료되어야 다음 단계 탭이 활성화되며, 서명 전에는 완료된 앞 탭을 눌러 수정할 수 있다.
 *   - 세부 작업(등기부 발급·AI분석, 옵션 체크, 상태 점검, 표준계약서, 전자서명 등)은 전용 모달에서 처리하고
 *     확인을 누르면 모달이 닫히며 메인 테이블에는 결과(✅)만 깔끔하게 표시된다.
 *   - 예전 화면은 ?ui=chat (대화형) 또는 ?ui=cards (카드형) 으로 언제든 전환할 수 있다.
 */
(function () {
  "use strict";
  const C = window.R3C;
  if (!C) return;
  const { APP_ID, adminProxy, currentRole, state: S, esc, fmtWon, hhmm } = C;

  const UI_KEY = "rent3_contract_ui";
  let uiMode = "wizard";
  try {
    const q = C.params.get("ui");
    if (q === "wizard" || q === "chat" || q === "cards") window.localStorage.setItem(UI_KEY, q);
    uiMode = window.localStorage.getItem(UI_KEY) || "wizard";
  } catch (_) {
    uiMode = C.params.get("ui") || "wizard";
  }
  C.wizardMode = uiMode !== "chat" && uiMode !== "cards";
  if (!C.wizardMode) return;

  // 대화형(convo.js) 대신 위저드 모드를 활성화한다
  C.convoMode = true;
  document.body.classList.remove("cv-convo");
  document.body.classList.add("wz-mode");

  let selectedKey = "";
  let lastAutoKey = "";
  let autoRecheckedKey = "";
  let autoLessorRegKey = "";
  let autoModalOpenedKey = "";
  let lastRenderSig = "";
  let busy = false;

  // ── 도우미 ──
  function lessorName(s) { return (s && s.lessor_name) || "임대인"; }
  function tenantName(s) { return (s && s.terms && s.terms.tenant_name) || "임차인"; }
  function isRenewal(s) { return Boolean(s && s.mode === "RENEWAL"); }
  function bankSkip(s) { return s.current_step >= 2 && s.bank_verify_mode !== "REQUIRED"; }
  function bankDone(s) {
    if (s.bank_verify_mode === "NOT_REQUIRED" || s.bank_verify_mode === "SKIPPED_MUTUAL") return true;
    const bv = s.bank_verify || {};
    if (bv.to_lessor_verified && bv.to_tenant_verified) return true;
    return bankSkip(s);
  }
  function regDone(s) {
    return s.registry_check_mode === "SKIPPED_BY_TENANT" || (Boolean(s.step1_lessor_confirmed) && Boolean(s.step1_tenant_locked));
  }
  function facilityDone(s) {
    return Boolean(s.step2_lessor_confirmed) && Boolean(s.step2_tenant_locked);
  }
  function agreeDone(s) {
    return Boolean(s.step3_lessor_agreed) && Boolean(s.step3_tenant_agreed);
  }
  function signDone(s) {
    return Boolean(s.lessor_signature) && Boolean(s.tenant_signature);
  }
  function completed(s) { return s.status === "COMPLETED"; }
  function balRegObj() {
    const ct = S.sealedContract;
    return (ct && (ct.balance_registry || ct.balance_registry_check)) || null;
  }
  function balRegDone(s) {
    const bc = balRegObj();
    return Boolean(bc && bc.checked_at && !bc.changed);
  }
  function keysReleased() {
    const ct = S.sealedContract;
    return Boolean(ct && ct.keys_released === true);
  }

  function optionItems(s) {
    const raw = (s.option_checks && s.option_checks.length)
      ? s.option_checks
      : ((S.roomInfo && S.roomInfo.listing_spec && S.roomInfo.listing_spec.options) || []);
    return raw.map((o) => (typeof o === "string"
      ? { item: o, quantity: 1, condition: "정상", checked: true }
      : { item: o.item || o.name || "옵션", quantity: Number(o.quantity || 1), condition: o.condition || "정상", checked: o.checked !== false }));
  }

  // ── 13단계 정의 (연장 재계약은 4단계 축약) ──
  function buildSteps(s) {
    const callDone = s.call_status === "CONNECTED";
    const idDone = Boolean(s.lessor_checked_tenant_id) && Boolean(s.tenant_checked_lessor_id);
    const defs = isRenewal(s)
      ? [
          { key: "enter", label: "① 입장", done: callDone },
          { key: "renewal_reg", label: "② 등기부 확인", done: Boolean(s.renewal_registry_checked_at) || completed(s) },
          { key: "terms", label: "③ 표준계약서", done: agreeDone(s) || completed(s) },
          { key: "sign", label: "④ 전자서명", done: signDone(s) || completed(s) },
          { key: "completed", label: "⑤ 계약 완료", done: completed(s) },
        ]
      : [
          { key: "enter", label: "① 입장", done: callDone },
          { key: "id_check", label: "② 신분 확인", done: idDone || completed(s) },
          { key: "bank_1won", label: "③ 계좌·1원", done: bankDone(s) || completed(s) },
          { key: "registry1", label: "④ 등기부1", done: regDone(s) || completed(s) },
          { key: "options", label: "⑤ 옵션 확인", done: facilityDone(s) || completed(s) },
          { key: "facility", label: "⑥ 상태 확인", done: facilityDone(s) || completed(s) },
          { key: "terms", label: "⑦ 표준계약서", done: agreeDone(s) || completed(s) },
          { key: "sign", label: "⑧ 전자서명", done: signDone(s) || completed(s) },
          { key: "deposit", label: "⑨ 계약금", done: completed(s) },
          { key: "completed", label: "⑩ 계약 완료", done: completed(s) },
          { key: "registry2", label: "⑪ 등기부2", done: completed(s) && balRegDone(s) },
          { key: "balance", label: "⑫ 잔금 송금", done: completed(s) && keysReleased() },
          { key: "movein", label: "⑬ 입주·인도", done: completed(s) && keysReleased() },
        ];

    let foundCurrent = false;
    return defs.map((d) => {
      if (d.done) return { ...d, state: "done" };
      if (!foundCurrent) {
        foundCurrent = true;
        return { ...d, state: "current" };
      }
      return { ...d, state: "locked" };
    });
  }

  // ── 레이아웃 ──
  function ensureLayout() {
    if (document.getElementById("wzRoot")) return;
    const ws = document.getElementById("chatWorkspace");
    if (!ws) return;
    const root = document.createElement("div");
    root.id = "wzRoot";
    root.className = "wz-root";
    root.innerHTML = `
      <nav id="wzTabs" class="wz-tabs" role="tablist" aria-label="스마트 계약 진행 단계"></nav>
      <div id="wzBody" class="wz-body"></div>
    `;
    ws.insertBefore(root, ws.firstChild);
  }

  // ── 서버 호출 ──
  async function apiPost(path, body) {
    const res = await Bass.api(APP_ID, path, { method: "POST", body: body || {} });
    if (res.message) Bass.updateAppAlert(res.level || "success", res.message);
    if (res.script) S.script = res.script;
    await C.fetchActiveSession(true);
    return res;
  }

  async function scriptAnswer(stage, action, value) {
    return apiPost(`/sessions/${S.activeSession.id}/script/answer`, {
      stage, action, value: value || {}, rev: (S.script && S.script.rev) || "",
    });
  }

  // ── 셀/버튼 헬퍼 ──
  const badgeOk = (txt, at) => `<span class="wz-ok">✅ ${esc(txt || "완료")}${at ? `<small>${esc(hhmm(at))}</small>` : ""}</span>`;
  const badgeWait = (txt) => `<span class="wz-wait">⏳ ${esc(txt || "대기")}</span>`;
  const dash = () => `<span class="wz-dash">—</span>`;
  const actBtn = (label, act, primary, extra) =>
    `<button type="button" class="bass-btn bass-btn--sm ${primary ? "bass-btn--primary" : ""}" data-wz="${act}" ${extra || ""}>${label}</button>`;

  const BANK_LINKS = [
    [/농협|nh/i, "NH농협", "https://banking.nonghyup.com"],
    [/국민|kb/i, "KB국민", "https://obank.kbstar.com"],
    [/신한/i, "신한은행", "https://bank.shinhan.com"],
    [/우리/i, "우리은행", "https://spot.wooribank.com"],
    [/하나|keb/i, "하나은행", "https://www.kebhana.com"],
    [/기업|ibk/i, "IBK기업", "https://mybank.ibk.co.kr"],
    [/카카오/i, "카카오뱅크", "https://www.kakaobank.com"],
    [/토스/i, "토스뱅크", "https://www.tossbank.com"],
    [/케이|k뱅크|kbank/i, "케이뱅크", "https://www.kbanknow.com"],
    [/새마을|mg/i, "새마을금고", "https://ibs.kfcc.co.kr"],
    [/신협/i, "신협", "https://openbank.cu.co.kr"],
    [/우체국/i, "우체국", "https://epostbank.go.kr"],
    [/sc|제일/i, "SC제일", "https://www.standardchartered.co.kr"],
    [/대구|im/i, "iM뱅크", "https://www.imbank.co.kr"],
    [/부산/i, "부산은행", "https://www.busanbank.co.kr"],
    [/경남/i, "경남은행", "https://www.knbank.co.kr"],
    [/광주/i, "광주은행", "https://www.kjbank.com"],
    [/전북/i, "전북은행", "https://www.jbbank.co.kr"],
    [/수협/i, "수협은행", "https://www.suhyup-bank.com"],
    [/제주/i, "제주은행", "https://www.e-jejubank.com"],
    [/산업|kdb/i, "KDB산업", "https://banking.kdb.co.kr"],
  ];

  function resolveBankLink(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    for (const [re, name, url] of BANK_LINKS) {
      if (re.test(s)) return { name, url };
    }
    return null;
  }

  function bankOpenBtnHtml(bankRaw, copyAcct) {
    const info = resolveBankLink(bankRaw);
    if (!info) return "";
    return `<button type="button" class="bass-btn bass-btn--sm" data-wz="open_banking" data-url="${esc(info.url)}" data-copy="${esc(copyAcct || "")}" style="margin-bottom:4px;">🏦 ${esc(info.name)} 열기 ↗</button>`;
  }

  function isDemoBranch(b) {
    const v = String(b || "");
    return v === "demo" || v.startsWith("demo_");
  }

  function isPostSealDemoActive(s) {
    return Boolean(s && isDemoBranch(s.branch) && s.status === "COMPLETED" && S.sealedContract && S.sealedContract.keys_released === false);
  }

  function cellFor(role, done, doneText, doneAt, myActionHtml, waitText) {
    if (done) return badgeOk(doneText, doneAt);
    if (!adminProxy && currentRole === role && myActionHtml) return myActionHtml;
    const s = S.activeSession;
    if (!adminProxy && s && isDemoBranch(s.branch) && (s.status === "IN_PROGRESS" || isPostSealDemoActive(s)) && role !== currentRole) {
      return `<button type="button" class="bass-btn bass-btn--sm" data-wz="demo_peer" style="background:#eff6ff;border:1.5px solid #93c5fd;color:#1d4ed8;font-weight:800;">💬 ${esc(waitText || "응답 메시지")}</button>`;
    }
    return badgeWait(waitText || "대기");
  }

  function demoPeerNextPreview(s, peerKo, peerName) {
    const peer = currentRole === "lessor" ? "tenant" : "lessor";
    const bv = s.bank_verify || {};
    if (s.call_status === "CALLING") {
      return `“안녕하세요! ${peerName} ${peerKo}입니다. ${s.building_name || "샘플빌"} ${s.room_no}호 스마트 계약방에 입장하겠습니다.”`;
    }
    if ((peer === "tenant" && !s.tenant_checked_lessor_id) || (peer === "lessor" && !s.lessor_checked_tenant_id)) {
      return `“상대방 실물 신분증을 대면 확인했습니다. 다음 단계로 진행해 주세요.”`;
    }
    if (s.bank_verify_mode === "REQUIRED" && !((peer === "tenant" && bv.skip_tenant_agreed) || (peer === "lessor" && bv.skip_lessor_agreed))) {
      return `“계좌 정보를 등록했고, 대면 확인 1원 생략에 합의합니다.”`;
    }
    if (peer === "tenant" && !s.step1_tenant_locked && s.registry_check_mode !== "SKIPPED_BY_TENANT") {
      return `“등기부등본 권리관계 확인을 마쳤습니다.”`;
    }
    if (peer === "lessor" && !s.step1_lessor_confirmed) {
      return `“등기부등본 제시 확인을 마쳤습니다.”`;
    }
    if (Number(s.current_step || 1) <= 2 && ((peer === "lessor" && !s.step2_lessor_confirmed) || (peer === "tenant" && !s.step2_tenant_locked))) {
      return `“호실 옵션·시설설비 상태 점검 확인을 완료했습니다.”`;
    }
    if (Number(s.current_step || 1) === 3 && ((peer === "lessor" && !s.step3_lessor_agreed) || (peer === "tenant" && !s.step3_tenant_agreed))) {
      return `“표준임대차계약서(v${s.revision || 1}) 조건과 특약에 동의합니다.”`;
    }
    if (Number(s.current_step || 1) === 4 && ((peer === "lessor" && !s.lessor_signature) || (peer === "tenant" && !s.tenant_signature))) {
      return `“계약 내용을 최종 확인하고 자필 전자서명을 완료했습니다.”`;
    }
    if (Number(s.current_step || 1) === 5) {
      return peer === "lessor"
        ? `“계약금 입금을 통장에서 확인했습니다. 계약을 최종 체결합니다!”`
        : `“체결 직전 등기부 재확인 및 계약금 송금을 완료했습니다.”`;
    }
    if (s.status === "COMPLETED") {
      const ct = S.sealedContract || {};
      const br = ct.balance_registry || {};
      if (peer === "tenant" && !br.checked_at) {
        return `“잔금 송금 직전 등기부등본을 재확인했습니다(변동 없음). 이어서 잔금을 송금하겠습니다!”`;
      }
      if (peer === "tenant" && !ct.balance_sent_at) {
        return `“잔금을 지정 계좌로 송금 완료했습니다. 입금 확인 부탁드립니다!”`;
      }
      if (peer === "lessor") {
        return `“잔금 입금을 통장에서 확인했습니다. 출입문 비밀번호와 전기·가스 사용자 등록 안내를 전달해 드립니다!”`;
      }
    }
    return `“현재 단계 응답을 마쳤습니다. 이제 내 차례를 진행해 주세요.”`;
  }

  function openDemoPeerModal(s) {
    const peerKo = currentRole === "lessor" ? "임차인" : "임대인";
    const peerName = currentRole === "lessor" ? tenantName(s) : lessorName(s);
    const preview = demoPeerNextPreview(s, peerKo, peerName);
    const body = R3.openModal(`💬 ${peerKo}(${esc(peerName)}) 응답 메시지 창`, `
      <div class="wz-modal">
        <div class="wz-hint" style="margin-bottom:10px;">
          체험 모드(샘플빌)에서는 상대방(<strong>${peerKo} · ${esc(peerName)}</strong>)이 실제로 접속하지 않아도, 아래 응답 메시지를 보내 현재 단계를 바로 진행할 수 있습니다.
        </div>
        <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:14px;padding:12px 14px;margin-bottom:12px;">
          <div style="font-size:12px;font-weight:800;color:#475569;margin-bottom:6px;">🙋 ${peerKo} · ${esc(peerName)}의 다음 응답 메시지</div>
          <div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:12px;padding:10px 12px;font-size:13.5px;line-height:1.55;font-weight:600;">
            ${esc(preview)}
          </div>
        </div>
        <div class="wz-row" style="justify-content:flex-end;gap:8px;margin-top:12px;">
          <button type="button" id="wzDemoPeerClose" class="bass-btn bass-btn--sm">닫기</button>
          <button type="button" id="wzDemoPeerRun" class="bass-btn bass-btn--sm bass-btn--primary">✅ ${peerKo} 응답 보내기</button>
        </div>
      </div>
    `);
    body.querySelector("#wzDemoPeerClose").addEventListener("click", () => R3.closeModal());
    body.querySelector("#wzDemoPeerRun").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/demo-peer-step`, { my_role: currentRole });
        R3.closeModal();
      }, `${peerKo} 응답 전송 중... ⏳`);
    });
  }

  function tableHtml(s, rows, footerHtml) {
    const ln = lessorName(s);
    const tn = tenantName(s);
    return `
      <table class="wz-table">
        <thead>
          <tr>
            <th class="wz-col-item">합의 사항</th>
            <th class="wz-col-party ${currentRole === "lessor" ? "is-me" : ""}">${esc(ln)}<small>임대인${currentRole === "lessor" ? " (나)" : ""}</small></th>
            <th class="wz-col-party ${currentRole === "tenant" ? "is-me" : ""}">${esc(tn)}<small>임차인${currentRole === "tenant" ? " (나)" : ""}</small></th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r) => `<tr><td class="wz-item">${r[0]}</td><td class="wz-cell">${r[1]}</td><td class="wz-cell">${r[2]}</td></tr>`).join("")}
        </tbody>
      </table>
      ${footerHtml ? `<div class="wz-foot">${footerHtml}</div>` : ""}
    `;
  }

  // ── 단계별 모달 ──
  function openBankModal(s) {
    const bv = s.bank_verify || {};
    const myRecvVerified = currentRole === "lessor" ? Boolean(bv.to_lessor_verified) : Boolean(bv.to_tenant_verified);
    const myBank = currentRole === "lessor" ? (bv.lessor_bank || "") : (bv.tenant_bank || "");
    const myAcct = currentRole === "lessor" ? (bv.lessor_account_no || "") : (bv.tenant_account_no || "");
    const sendKey = currentRole === "lessor" ? "to_tenant" : "to_lessor";
    const recvKey = currentRole === "lessor" ? "to_lessor" : "to_tenant";
    const toName = currentRole === "lessor" ? tenantName(s) : lessorName(s);
    const toAcct = currentRole === "lessor"
      ? `${bv.tenant_bank || ""} ${bv.tenant_account_no || ""}`.trim()
      : `${bv.lessor_bank || ""} ${bv.lessor_account_no || ""}`.trim() || s.lessor_account || "";
    const sendCode = currentRole === "lessor" ? bv.to_tenant_code : bv.to_lessor_code;
    const sent = Boolean(bv[`${sendKey}_sent_at`]);
    const otherSent = Boolean(bv[`${recvKey}_sent_at`]);
    const codeIssued = Boolean(bv[`${recvKey}_code_issued`]);
    const myBankInfo = resolveBankLink(myBank || (currentRole === "lessor" ? s.lessor_account : s.tenant_refund_account));

    const body = R3.openModal("🏦 계좌 등록 · 1원 확인", `
      <div class="wz-modal">
        <div class="wz-sec">
          <strong>1) 내 ${currentRole === "lessor" ? "수납" : "보증금 환불"} 계좌 등록</strong>
          <div class="wz-row" style="margin-top:6px;">
            <input id="wzBank" class="bass-input" placeholder="은행 (예: 농협)" value="${esc(myBank)}" style="flex:0 1 120px;">
            <input id="wzAcct" class="bass-input" placeholder="계좌번호" value="${esc(myAcct)}" style="flex:1;">
            <button type="button" id="wzSaveAcct" class="bass-btn bass-btn--sm bass-btn--primary">저장</button>
          </div>
        </div>
        ${myAcct && toAcct ? `
          <div class="wz-sec">
            <strong>2) 1원 송금 (상대 계좌 확인)</strong>
            <div class="wz-hint">${esc(toName)}님 계좌: <strong>${esc(toAcct)}</strong> · 받는 분 표시 숫자: <strong style="color:#c2410c;font-size:16px;">${esc(sendCode || "----")}</strong></div>
            ${!sent ? `
              ${myBankInfo ? `<div style="margin-top:6px;"><button type="button" id="wzOpenBankSend" class="bass-btn bass-btn--sm">🏦 ${esc(myBankInfo.name)} 열기 (계좌 복사) ↗</button></div>` : ""}
              <label class="wz-chk"><input type="checkbox" id="wzHolderOk"><span>예금주가 ${esc(toName)}님임을 확인했습니다</span></label>
              <button type="button" id="wzSend1Won" class="bass-btn bass-btn--sm bass-btn--primary" style="margin-top:6px;">💸 1원 보냈어요</button>
            ` : `<div class="wz-ok" style="margin-top:4px;">✅ 1원 송금 완료</div>`}
          </div>
          <div class="wz-sec">
            <strong>3) 받은 1원 숫자 4자리 입력</strong>
            ${myRecvVerified ? `<div class="wz-ok" style="margin-top:4px;">✅ 4자리 코드 확인 완료</div>` : (
              (otherSent || codeIssued) ? `
                ${!otherSent ? `<div class="wz-hint" style="color:#b45309;">상대방이 아직 [1원 보냈어요]를 누르지 않았습니다. 이미 통장으로 1원을 받으셨다면 아래에 바로 입력할 수 있습니다.</div>` : ""}
                ${myBankInfo ? `<div style="margin-top:6px;"><a class="bass-btn bass-btn--sm" href="${esc(myBankInfo.url)}" target="_blank" rel="noopener">🏦 ${esc(myBankInfo.name)} 입금 확인 열기 ↗</a></div>` : ""}
                <div class="wz-row" style="margin-top:6px;">
                  <input id="wzCode4" class="bass-input" maxlength="4" inputmode="numeric" placeholder="4자리 숫자" style="width:120px;text-align:center;font-size:16px;">
                  <button type="button" id="wzVerifyCode" class="bass-btn bass-btn--sm bass-btn--primary">확인</button>
                </div>
              ` : `<div class="wz-hint">상대방이 계좌를 등록하고 1원을 보낼 때까지 기다려 주세요.</div>`
            )}
          </div>
        ` : `<div class="wz-hint">임대인과 임차인 모두 계좌를 등록하면 1원 확인 단계가 열립니다.</div>`}
        <div class="wz-sec" style="border-top:1px dashed #cbd5e1;padding-top:10px;">
          <div class="wz-hint">대면으로 실물 신분증과 통장을 직접 확인하셨다면 양측 합의로 1원 확인을 생략할 수 있습니다.</div>
          <button type="button" id="wzSkip1Won" class="bass-btn bass-btn--sm" style="margin-top:6px;">양측 합의로 1원 확인 생략</button>
        </div>
      </div>
    `);
    const openSendBankBtn = body.querySelector("#wzOpenBankSend");
    if (openSendBankBtn && myBankInfo) {
      openSendBankBtn.addEventListener("click", () => {
        if (toAcct && window.R3 && R3.copyText) {
          R3.copyText(toAcct).then((ok) => {
            if (ok) Bass.updateAppAlert("success", `📋 상대 계좌(${toAcct})를 복사했습니다. 받는 분 표시 숫자 ${sendCode || ""}을 적어 1원을 보내세요.`);
          });
        }
        const w = window.open(myBankInfo.url, "_blank");
        if (w) { try { w.opener = null; } catch (_) {} }
      });
    }
    body.querySelector("#wzSaveAcct").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/bank-account`, {
          role: currentRole, bank_name: body.querySelector("#wzBank").value.trim(), account_no: body.querySelector("#wzAcct").value.trim(),
        });
        R3.closeModal();
      });
    });
    const sendBtn = body.querySelector("#wzSend1Won");
    if (sendBtn) sendBtn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/bank-verify/sent`, { role: currentRole, holder_name_checked: Boolean(body.querySelector("#wzHolderOk").checked) });
        R3.closeModal();
      });
    });
    const verBtn = body.querySelector("#wzVerifyCode");
    if (verBtn) verBtn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/bank-verify/confirm`, { role: currentRole, code: body.querySelector("#wzCode4").value.trim() });
        R3.closeModal();
      });
    });
    body.querySelector("#wzSkip1Won").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/bank-verify/skip`, { role: currentRole, agree: true, reason: "대면 실물 신분증 확인 대체" });
        R3.closeModal();
      });
    });
  }

  const FACILITY_DEFS = (window.R3TermsForm && window.R3TermsForm.FACILITY_DEFS) || [
    { key: "cable_tv", tag: "[설비] 케이블 TV", icon: "📺", label: "케이블 TV", choices: ["설치됨", "미설치", "별도신청"], def: "설치됨" },
    { key: "internet", tag: "[설비] 인터넷/Wi-Fi", icon: "🌐", label: "인터넷 / Wi-Fi", choices: ["설치됨", "미설치", "별도신청"], def: "설치됨" },
    { key: "elevator", tag: "[설비] 엘리베이터", icon: "🛗", label: "엘리베이터", choices: ["설치됨", "없음"], def: "설치됨" },
    { key: "parking", tag: "[설비] 주차 가능", icon: "🚗", label: "주차 가능", choices: ["가능", "불가", "협의"], def: "가능" },
  ];

  function facilityEquipItems(s) {
    const saved = Array.isArray(s.option_checks) ? s.option_checks : [];
    const spec = (S.roomInfo && S.roomInfo.listing_spec) || {};
    return FACILITY_DEFS.map((fd) => {
      const hit = saved.find((x) => x && x.item === fd.tag);
      const rawSpec = spec[fd.key];
      const specVal = rawSpec && rawSpec !== "미확인" ? rawSpec : fd.def;
      const cond = (hit && hit.condition && hit.condition !== "미확인") ? hit.condition : specVal;
      return { ...fd, condition: cond, checked: hit ? Boolean(hit.checked) : true };
    });
  }

  function openOptionsModal(s) {
    const allItems = optionItems(s);
    const items = allItems.filter((o) => !String(o.item || "").startsWith("[설비]"));
    const facItems = facilityEquipItems(s);
    const canEdit = currentRole === "lessor" && s.current_step <= 2 && !s.step2_lessor_confirmed && !adminProxy;
    const canConfirm = !adminProxy && s.current_step <= 2 && ((currentRole === "lessor" && !s.step2_lessor_confirmed) || (currentRole === "tenant" && s.step2_lessor_confirmed && !s.step2_tenant_locked));
    const body = R3.openModal("🛋️ 옵션 · 시설설비 확인", `
      <div class="wz-modal">
        <div class="wz-hint" style="margin-bottom:8px;">건물·호실 <strong>시설설비(기본값: 설치됨)</strong>와 <strong>내부 옵션</strong>을 함께 확인한 뒤 아래 <strong>확인 완료</strong>를 눌러 주세요.</div>
        <div style="font-size:13px;font-weight:800;color:#0f172a;margin:4px 0 6px;">🏢 건물 · 호실 시설설비 확인</div>
        <div class="wz-opt-table" style="margin-bottom:12px;">
          ${facItems.map((f, i) => `
            <label class="wz-opt-row">
              <input type="checkbox" class="wz-fac-cb" data-fi="${i}" ${f.checked ? "checked" : ""}>
              <span class="wz-opt-name"><strong>${f.icon} ${esc(f.label)}</strong></span>
              ${canEdit
                ? `<select class="bass-select wz-fac-cond" data-fi="${i}" style="width:104px;min-height:34px;font-size:12.5px;">${f.choices.map((c) => `<option value="${esc(c)}" ${f.condition === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>`
                : `<span class="bass-badge ${f.condition === "설치됨" || f.condition === "가능" ? "bass-badge--ok" : ""}">${esc(f.condition)}</span>`}
            </label>
          `).join("")}
        </div>
        <div style="font-size:13px;font-weight:800;color:#0f172a;margin:4px 0 6px;">🛋️ 내부 옵션 리스트</div>
        <div class="wz-opt-table">
          ${items.length ? items.map((o, i) => `
            <label class="wz-opt-row">
              <input type="checkbox" class="wz-opt-cb" data-i="${i}" ${o.checked ? "checked" : ""}>
              <span class="wz-opt-name"><strong>${esc(o.item)}</strong>${o.quantity > 1 ? ` ×${o.quantity}` : ""}</span>
              ${canEdit
                ? `<input type="text" class="bass-input wz-opt-cond" data-i="${i}" value="${esc(o.condition)}" style="width:96px;min-height:34px;font-size:12.5px;">`
                : `<span class="bass-badge">${esc(o.condition)}</span>`}
            </label>
          `).join("") : `<div class="wz-hint">등록된 옵션 항목이 없습니다.</div>`}
        </div>
        <div class="wz-row" style="margin-top:12px;justify-content:flex-end;">
          <button type="button" id="wzOptClose" class="bass-btn bass-btn--sm">닫기</button>
          ${canConfirm ? `<button type="button" id="wzOptOk" class="bass-btn bass-btn--sm bass-btn--primary">✅ 옵션 · 시설설비 확인 완료</button>` : ""}
        </div>
      </div>
    `);
    body.querySelector("#wzOptClose").addEventListener("click", () => R3.closeModal());
    const okBtn = body.querySelector("#wzOptOk");
    if (okBtn) {
      okBtn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          if (currentRole === "lessor") {
            const facUpdated = facItems.map((f, i) => {
              const cb = body.querySelector(`.wz-fac-cb[data-fi="${i}"]`);
              const sel = body.querySelector(`.wz-fac-cond[data-fi="${i}"]`);
              return { item: f.tag, quantity: 1, checked: cb ? cb.checked : true, condition: sel ? sel.value : f.condition };
            });
            const optUpdated = items.map((o, i) => {
              const cb = body.querySelector(`.wz-opt-cb[data-i="${i}"]`);
              const cond = body.querySelector(`.wz-opt-cond[data-i="${i}"]`);
              return { ...o, checked: cb ? cb.checked : true, condition: cond ? cond.value.trim() || "정상" : o.condition };
            });
            await apiPost(`/sessions/${s.id}/step2`, { role: "lessor", option_checks: [...facUpdated, ...optUpdated], facility_notes: s.facility_notes || "" });
          } else {
            await apiPost(`/sessions/${s.id}/step2`, { role: "tenant" });
          }
          R3.closeModal();
        });
      });
    }
  }

  function openDepositConfirmModal(s) {
    const dep = Number((s.terms && s.terms.contract_deposit) || 0);
    const bv = s.bank_verify || {};
    const lBankInfo = resolveBankLink(bv.lessor_bank || s.lessor_account);
    const body = R3.openModal("💰 계약금 입금 확인 · 계약 체결", `
      <div class="wz-modal">
        <div class="wz-hint" style="margin-bottom:8px;">계약금 <strong>${esc(fmtWon(dep))}</strong>이 본인 통장에 실제로 입금되었는지 은행 앱에서 확인해 주세요.</div>
        ${lBankInfo ? `<div style="margin-bottom:8px;"><a class="bass-btn bass-btn--sm" href="${esc(lBankInfo.url)}" target="_blank" rel="noopener">🏦 ${esc(lBankInfo.name)} 인터넷뱅킹 열기 ↗</a></div>` : ""}
        <label class="wz-chk"><input type="checkbox" id="wzOwnAcctOk"><span>내 은행 앱 <strong>입금 내역</strong>에서 계약금이 들어온 것을 직접 확인했습니다</span></label>
        <div class="wz-row" style="margin-top:12px;justify-content:flex-end;">
          <button type="button" id="wzDepCancel" class="bass-btn bass-btn--sm">취소</button>
          <button type="button" id="wzDepOk" class="bass-btn bass-btn--sm bass-btn--primary">🎉 입금 확인 · 계약 체결</button>
        </div>
      </div>
    `);
    body.querySelector("#wzDepCancel").addEventListener("click", () => R3.closeModal());
    body.querySelector("#wzDepOk").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/step5/complete`, {
          payment_method: "TRANSFER",
          own_account_checked: Boolean(body.querySelector("#wzOwnAcctOk").checked),
        });
        R3.closeModal();
      });
    });
  }

  async function openBalanceConfirmModal(s) {
    const t = s.terms || {};
    const bal = Math.max(Number(t.deposit || 0) - Number(t.contract_deposit || 0), 0);
    const bv = s.bank_verify || {};
    const lBankInfo = resolveBankLink(bv.lessor_bank || s.lessor_account);
    const ctId = (S.sealedContract && S.sealedContract.id) || s.created_contract_id || "";
    let defs = {
      doorlock_pwd: "",
      common_entrance_pwd: "",
      wifi_info: "",
      electric_guide: "한국전력공사 ☎ 123 또는 '한전:ON' 앱 → [이사정산·명의변경] → 입주일 계량기 지침 입력 후 사용자 등록",
      gas_guide: "관할 도시가스 고객센터 전화·앱 → [전입(가스 연결) 예약] → 입주 당일 계량기 지침 확인 후 사용자 등록",
      extra_note: "",
    };
    if (ctId) {
      try {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(ctId)}`);
        if (res && res.access_defaults) defs = { ...defs, ...res.access_defaults };
      } catch (_) {}
    }
    const body = R3.openModal("🔑 잔금 입금 확인 · 비밀번호·전기·가스 안내 교부", `
      <div class="wz-modal">
        <div class="wz-hint" style="margin-bottom:8px;">
          잔금 <strong>${esc(fmtWon(bal))}</strong> 입금을 은행 앱에서 확인한 뒤, 임차인에게 전달할 <strong>출입문 비밀번호와 전기·가스 사용자 등록 방법</strong>을 확인·입력해 주세요.
        </div>
        ${lBankInfo ? `<div style="margin-bottom:8px;"><a class="bass-btn bass-btn--sm" href="${esc(lBankInfo.url)}" target="_blank" rel="noopener">🏦 ${esc(lBankInfo.name)} 인터넷뱅킹 열기 ↗</a></div>` : ""}
        <label class="wz-chk" style="margin-bottom:10px;"><input type="checkbox" id="wzBalOwnOk"><span>내 은행 앱 <strong>입금 내역</strong>에서 잔금 ${esc(fmtWon(bal))}이 입금된 것을 직접 확인했습니다</span></label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div>
            <label class="bass-label" style="font-size:12px;">🚪 호실 도어락 비밀번호</label>
            <input id="wzBalDoor" class="bass-input" value="${esc(defs.doorlock_pwd || "")}" placeholder="예: 3010*">
          </div>
          <div>
            <label class="bass-label" style="font-size:12px;">🏢 공동현관 비밀번호</label>
            <input id="wzBalEnt" class="bass-input" value="${esc(defs.common_entrance_pwd || "")}" placeholder="예: #1234*">
          </div>
        </div>
        <div style="margin-bottom:8px;">
          <label class="bass-label" style="font-size:12px;">📶 Wi-Fi 정보 (선택)</label>
          <input id="wzBalWifi" class="bass-input" value="${esc(defs.wifi_info || "")}" placeholder="예: Building_5G / 비밀번호">
        </div>
        <div style="margin-bottom:8px;">
          <label class="bass-label" style="font-size:12px;">⚡ 전기 사용자 등록 방법 (한전)</label>
          <textarea id="wzBalElec" class="bass-input" rows="2">${esc(defs.electric_guide || "")}</textarea>
        </div>
        <div style="margin-bottom:8px;">
          <label class="bass-label" style="font-size:12px;">🔥 도시가스 사용자 등록 방법</label>
          <textarea id="wzBalGas" class="bass-input" rows="2">${esc(defs.gas_guide || "")}</textarea>
        </div>
        <div style="margin-bottom:8px;">
          <label class="bass-label" style="font-size:12px;">📌 기타 입주 안내 (분리수거·주차 등, 선택)</label>
          <input id="wzBalExtra" class="bass-input" value="${esc(defs.extra_note || "")}" placeholder="예: 분리수거는 1층 지정 구역에 배출해 주세요.">
        </div>
        <div class="wz-row" style="margin-top:12px;justify-content:flex-end;">
          <button type="button" id="wzBalCancel" class="bass-btn bass-btn--sm">취소</button>
          <button type="button" id="wzBalOk" class="bass-btn bass-btn--sm bass-btn--primary">🔑 입금 확인 · 비밀번호·공과금 안내 교부</button>
        </div>
      </div>
    `);
    body.querySelector("#wzBalCancel").addEventListener("click", () => R3.closeModal());
    body.querySelector("#wzBalOk").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await apiPost(`/sessions/${s.id}/balance-confirm`, {
          role: "lessor",
          own_account_checked: Boolean(body.querySelector("#wzBalOwnOk").checked),
          doorlock_pwd: body.querySelector("#wzBalDoor").value.trim(),
          common_entrance_pwd: body.querySelector("#wzBalEnt").value.trim(),
          wifi_info: body.querySelector("#wzBalWifi").value.trim(),
          electric_guide: body.querySelector("#wzBalElec").value.trim(),
          gas_guide: body.querySelector("#wzBalGas").value.trim(),
          extra_note: body.querySelector("#wzBalExtra").value.trim(),
        });
        R3.closeModal();
      }, "잔금 확인 · 출입 정보 교부 중... ⏳");
    });
  }

  // ── 연장 재계약 이전 계약 대비 변경 비교 카드 ──
  function buildRenewalDiffHtml(s) {
    if (!isRenewal(s)) return "";
    const rc = S.renewalContext || null;
    if (!rc || !window.R3RenewalDiff) return "";
    return window.R3RenewalDiff.renderCard(rc.diff, {
      prev: {
        deposit: rc.prev_deposit,
        monthly_rent: rc.prev_monthly_rent,
        maintenance_fee: rc.prev_maintenance_fee,
        cleaning_fee: rc.prev_cleaning_fee,
        move_in_date: rc.prev_move_in_date,
        expiry_date: rc.prev_expiry_date,
        pay_timing: rc.prev_pay_timing,
        special_terms: rc.prev_special_terms,
      },
      next: s.terms || {},
      title: "🔄 재계약 내용 · 이전 계약 대비 변경 비교",
      subtitle: `노란색으로 표시된 항목이 기존 계약(${rc.prev_move_in_date ? `${rc.prev_move_in_date} ~ ${rc.prev_expiry_date || "-"}` : `만기 ${rc.prev_expiry_date || "-"}`}) 대비 달라진 조건입니다.`,
      margin: "0 0 10px",
    });
  }

  // ── 단계별 3컬럼 테이블 생성 ──
  function renderStepBody(s, step) {
    const t = s.terms || {};
    const bv = s.bank_verify || {};
    const tr = s.tenant_registry || {};
    const canReopenStep2 = !adminProxy && s.status === "IN_PROGRESS" && s.current_step < 4 && facilityDone(s);
    const canReopenTerms = !adminProxy && s.status === "IN_PROGRESS" && s.current_step >= 4;

    if (s.status === "CANCELLED") {
      const moveGuide = (tr.renewal_auction_risk && currentRole === "tenant")
        ? `<div style="margin-top:10px;padding:10px 12px;border-radius:10px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:13px;line-height:1.6;">
             <strong>📦 만기 전출 계획 안내</strong><br>
             신규 근저당·압류 등으로 경매 순위가 불리해졌으므로 만기일에 보증금을 돌려받고 안전하게 전출(이사)하시는 것을 권장합니다.
             <div style="margin-top:8px;"><a href="/rent3_tenant/" class="bass-btn bass-btn--sm bass-btn--primary" style="text-decoration:none;">📦 내 집 앱에서 만기 전출 계획 세우기 →</a></div>
           </div>`
        : "";
      return `<div class="bass-card" style="border-left:4px solid var(--err);"><strong>⛔ 계약이 중단되었습니다</strong><div class="wz-hint" style="margin-top:4px;">${esc(s.cancel_reason || "")}</div>${moveGuide}</div>`;
    }
    if (s.status === "PAUSED") {
      return `<div class="bass-card" style="border-left:4px solid var(--warn);"><strong>⏸ 계약 보류 중</strong><div class="wz-hint" style="margin:4px 0 8px;">${esc(s.pause_reason || "사유 없음")}</div>${!adminProxy ? actBtn("▶️ 이어서 진행하기", "resume", true) : ""}</div>`;
    }

    switch (step.key) {
      case "enter": {
        const lIn = Boolean(s.lessor_login_verified) || s.initiated_by_role === "lessor" || s.call_status === "CONNECTED";
        const tIn = Boolean(s.tenant_login_verified) || s.initiated_by_role === "tenant" || s.call_status === "CONNECTED";
        return tableHtml(s, [
          [
            `<strong>계약방 입장</strong><div class="wz-sub">${esc(s.building_name)} ${esc(s.room_no)}호 · 입장 코드 <code>${esc(s.session_code || "-")}</code></div>`,
            cellFor("lessor", lIn, "입장 완료", s.initiated_by_role === "lessor" ? s.called_at : s.responded_at, actBtn("🤝 입장하기", "respond", true)),
            cellFor("tenant", tIn, "입장 완료", s.initiated_by_role === "tenant" ? s.called_at : s.responded_at, actBtn("🤝 입장하기", "respond", true)),
          ],
        ]);
      }

      case "renewal_reg": {
        const checkedAt = s.renewal_registry_checked_at || "";
        const diffBox = buildRenewalDiffHtml(s);
        const regTable = diffBox + tableHtml(s, [
          [
            `<strong>연장 전 최신 등기부등본 열람 · 이상 없음 확인 (필수)</strong><div class="wz-sub">법원 인터넷등기소에서 최신 등기부를 열람하여 소유자 일치·신규 근저당·압류·신탁 및 경매 배당 순위 이상 없음을 확인합니다.</div>`,
            dash(),
            cellFor("tenant", Boolean(checkedAt), "이상 없음 확인", checkedAt, actBtn("🏛️ 아래에서 열람·체크", "ren_open_iros", false), "임차인 등기부 확인 대기"),
          ],
        ]);
        if (checkedAt || currentRole !== "tenant" || adminProxy) {
          return regTable;
        }
        return regTable + `
          <div class="bass-card" style="margin-top:10px;border:1.5px solid #f59e0b;background:#fffbeb;padding:12px 14px;font-size:13px;line-height:1.6;">
            <div style="font-weight:800;color:#92400e;margin-bottom:4px;">⚠️ 연장 계약 전 등기부등본 열람 및 경매 순위 확인 (필수)</div>
            <div style="color:#78350f;margin-bottom:10px;">
              보증금 증액이나 계약 연장 시 그사이 설정된 <strong>신규 근저당·압류·신탁 등으로 경매 배당 순위가 바뀌는 상황</strong>이라면, <strong>연장 계획을 즉시 중단하고 만기 전출 계획을 세워야 합니다.</strong>
            </div>
            <button type="button" class="bass-btn bass-btn--sm" data-wz="ren_open_iros" style="width:100%;min-height:42px;margin-bottom:10px;">🏛️ 주소 복사하고 법원 인터넷등기소 열기 ↗</button>
            <label class="wz-chk" style="margin-bottom:10px;">
              <input type="checkbox" id="wzRenRegChk">
              <span>최신 등기부등본을 직접 열람하였으며, 소유자·근저당·압류·신탁 및 경매 배당 순위에 이상 없음을 확인합니다.</span>
            </label>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <button type="button" class="bass-btn bass-btn--primary" data-wz="ren_reg_ok" style="width:100%;min-height:44px;">✅ 등기부 이상 없음 확인 완료</button>
              <button type="button" class="bass-btn bass-btn--sm" data-wz="ren_reg_stop" style="width:100%;min-height:40px;border-color:#fca5a5;color:#b91c1c;">⛔ 경매 순위 변동·이상 발견 → 연장 중단 및 전출 계획 세우기</button>
            </div>
          </div>`;
      }

      case "id_check": {
        return tableHtml(s, [
          [
            `<strong>대면 실물 신분증 확인</strong><div class="wz-sub">서로 신분증 사진·이름 대조 · <a href="tel:1382">1382</a> · <a href="https://www.gov.kr" target="_blank" rel="noopener">정부24</a></div>`,
            cellFor("lessor", Boolean(s.lessor_checked_tenant_id), "확인 완료", s.lessor_id_checked_at, actBtn("✅ 신분증 확인", "id_ok", true)),
            cellFor("tenant", Boolean(s.tenant_checked_lessor_id), "확인 완료", s.tenant_id_checked_at, actBtn("✅ 신분증 확인", "id_ok", true)),
          ],
        ]);
      }

      case "bank_1won": {
        const skipped = s.bank_verify_mode === "SKIPPED_MUTUAL";
        const lSent = bankDone(s) || Boolean(bv.to_tenant_sent_at);
        const tSent = bankDone(s) || Boolean(bv.to_lessor_sent_at);
        const lVer = bankDone(s) || Boolean(bv.to_lessor_verified);
        const tVer = bankDone(s) || Boolean(bv.to_tenant_verified);
        return tableHtml(s, [
          [
            `<strong>계좌 등록 · 상대 계좌로 1원 송금</strong><div class="wz-sub">${skipped ? "양측 합의로 생략됨" : "내 계좌 저장 후 상대 계좌로 4자리 숫자를 적어 1원 송금"}</div>`,
            cellFor("lessor", lSent, skipped ? "합의 생략" : "송금 완료", bv.to_tenant_sent_at, actBtn("💸 1원 보내기", "open_bank", true)),
            cellFor("tenant", tSent, skipped ? "합의 생략" : "송금 완료", bv.to_lessor_sent_at, actBtn("💸 1원 보내기", "open_bank", true)),
          ],
          [
            `<strong>받은 1원 숫자 4자리 확인</strong><div class="wz-sub">내 통장에 입금된 1원의 받는 분 표시 4자리 입력</div>`,
            cellFor("lessor", lVer, skipped ? "합의 생략" : "확인 완료", bv.to_lessor_verified_at, actBtn("🔢 4자리 입력", "open_bank", true)),
            cellFor("tenant", tVer, skipped ? "합의 생략" : "확인 완료", bv.to_tenant_verified_at, actBtn("🔢 4자리 입력", "open_bank", true)),
          ],
        ], !bankDone(s) && !adminProxy ? actBtn("🏦 계좌·1원 창 열기", "open_bank", false) : "");
      }

      case "registry1": {
        const regSkipped = s.registry_check_mode === "SKIPPED_BY_TENANT";
        const tOk = Boolean(s.step1_tenant_locked) || regSkipped;
        const sum = tr.submitted
          ? `소유자 ${tr.owner_name || "-"} · 근저당 ${fmtWon(tr.mortgage_amount || 0)} · 압류 ${tr.seizure_or_trust || "없음"}`
          : (regSkipped ? "임차인 본인 선택으로 열람 생략" : "인터넷등기소 직접 열람 → 소유자·근저당·압류 확인");
        return tableHtml(s, [
          [
            `<strong>임차인 등기부 직접 확인</strong><div class="wz-sub">${esc(sum)}</div>`,
            dash(),
            cellFor("tenant", tOk, regSkipped ? "생략" : "확인 완료", tr.submitted_at, actBtn("🏛️ 등기부 확인 열기", "open_reg1", true)),
          ],
        ], tOk && !adminProxy ? actBtn("🔍 등기부 기록 보기", "open_reg1", false) : "");
      }

      case "options": {
        const opts = optionItems(s).filter((o) => !String(o.item || "").startsWith("[설비]"));
        const facItems = facilityEquipItems(s);
        const facLine = facItems.map((f) => `${f.label}(${f.condition})`).join(" · ");
        const preview = opts.slice(0, 6).map((o) => o.item).join(", ") + (opts.length > 6 ? ` 외 ${opts.length - 6}개` : "");
        return tableHtml(s, [
          [
            `<strong>옵션 · 시설설비 확인 (설비 4종 · 옵션 ${opts.length}개)</strong><div class="wz-sub">🏢 설비: ${esc(facLine)}</div><div class="wz-sub">🛋️ 옵션: ${esc(preview || "등록된 옵션 없음")}</div>`,
            cellFor("lessor", Boolean(s.step2_lessor_confirmed), "확인 완료", "", actBtn("🛋️ 옵션·설비 체크 열기", "open_options", true)),
            cellFor("tenant", Boolean(s.step2_tenant_locked), "확인 완료", "", s.step2_lessor_confirmed ? actBtn("🛋️ 옵션·설비 체크 열기", "open_options", true) : "", "임대인 확인 대기"),
          ],
        ], [
          actBtn("🛋️ 옵션·설비 목록 보기", "open_options", false),
          canReopenStep2 ? actBtn("✏️ 수정 다시 열기", "reopen_step2", false) : "",
        ].filter(Boolean).join(" "));
      }

      case "facility": {
        const photos = (s.facility_photos || []).length;
        return tableHtml(s, [
          [
            `<strong>시설 상태 점검 · 사진 기록</strong><div class="wz-sub">사진 ${photos}장 · 메모: ${esc(s.facility_notes || "없음")}</div>`,
            cellFor("lessor", Boolean(s.step2_lessor_confirmed), "점검 완료", "", actBtn("📷 상태 점검 열기", "open_facility", true)),
            cellFor("tenant", Boolean(s.step2_tenant_locked), "확인 완료", "", s.step2_lessor_confirmed ? actBtn("📷 상태 확인 열기", "open_facility", true) : "", "임대인 점검 대기"),
          ],
        ], [
          actBtn("📷 점검표·사진 보기", "open_facility", false),
          canReopenStep2 ? actBtn("✏️ 수정 다시 열기", "reopen_step2", false) : "",
        ].filter(Boolean).join(" "));
      }

      case "terms": {
        const summary = `보증금 ${fmtWon(t.deposit)} · 월세 ${fmtWon(t.monthly_rent)} · 관리비 ${fmtWon(t.maintenance_fee)} · ${t.move_in_date || "-"} (${t.lease_term_months || 12}개월)`;
        const diffBox = buildRenewalDiffHtml(s);
        const openCnt = Number((S.chatSummary && S.chatSummary.open_count) || 0);
        const openItems = Array.isArray(S.chatSummary && S.chatSummary.open_items) ? S.chatSummary.open_items : [];
        const openBanner = openCnt > 0
          ? `<div style="margin-bottom:10px;padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #f59e0b;font-size:12.5px;line-height:1.6;color:#78350f;">
               <div style="font-weight:800;margin-bottom:4px;">💬 답하지 않은 제안·수정 요청이 ${openCnt}건 있습니다</div>
               ${openItems.length ? `<ul style="margin:4px 0 8px 18px;padding:0;">${openItems.map((x) => `<li><strong>${esc(x)}</strong></li>`).join("")}</ul>` : ""}
               <div style="margin-bottom:8px;">아래 버튼을 눌러 상대방 제안의 <strong>수락·거절</strong>(또는 내 제안 <strong>철회</strong>)을 처리해 주세요.</div>
               ${actBtn("💬 제안 확인 · 수락/거절 열기", "open_chat", true)}
             </div>`
          : "";
        return diffBox + openBanner + tableHtml(s, [
          [
            `<strong>표준임대차계약서 · 특약 동의 (v${s.revision})</strong><div class="wz-sub">${esc(summary)}</div>`,
            cellFor("lessor", Boolean(s.step3_lessor_agreed), `동의 (v${s.revision})`, "", actBtn("📄 계약서 확인·동의", "open_terms", true)),
            cellFor("tenant", Boolean(s.step3_tenant_agreed), `동의 (v${s.revision})`, "", actBtn("📄 계약서 확인·동의", "open_terms", true)),
          ],
        ], [
          actBtn("📄 표준계약서 보기", "open_terms", false),
          openCnt > 0 ? actBtn(`💬 제안 수락·거절 (${openCnt})`, "open_chat", true) : actBtn("💬 계약방 채팅", "open_chat", false),
          canReopenTerms ? actBtn("↩️ 조건 다시 열기", "reopen_terms", false) : "",
        ].filter(Boolean).join(" "));
      }

      case "sign": {
        return tableHtml(s, [
          [
            `<strong>자필 전자서명 · SHA-256 봉인</strong><div class="wz-sub">양측 서명 완료 시 계약 내용이 위변조 방지 해시로 봉인됩니다.</div>`,
            cellFor("lessor", Boolean(s.lessor_signature), "서명 완료", s.lessor_signed_at, actBtn("✍️ 서명하기", "open_sign", true)),
            cellFor("tenant", Boolean(s.tenant_signature), "서명 완료", s.tenant_signed_at, actBtn("✍️ 서명하기", "open_sign", true)),
          ],
        ], canReopenTerms ? actBtn("↩️ 서명 취소 후 조건 수정", "reopen_terms", false) : "");
      }

      case "deposit": {
        const dep = Number(t.contract_deposit || 0);
        const sent = Boolean(s.deposit_sent_at) || completed(s);
        const lAcct = `${bv.lessor_bank || ""} ${bv.lessor_account_no || ""}`.trim() || s.lessor_account || "";
        const tBankBtn = bankOpenBtnHtml(bv.tenant_bank || s.tenant_refund_account, lAcct);
        const lBankBtn = bankOpenBtnHtml(bv.lessor_bank || s.lessor_account, "");
        return tableHtml(s, [
          [
            `<strong>계약금 송금 (${fmtWon(dep)})</strong><div class="wz-sub">수납 계좌: ${esc(lAcct || "-")} (${esc(lessorName(s))})</div>`,
            dash(),
            cellFor("tenant", sent, "송금 완료", s.deposit_sent_at, `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;">${tBankBtn}${actBtn("💸 송금했어요", "deposit_sent", true)}</div>`),
          ],
          [
            `<strong>내 통장 입금 확인 · 최종 체결</strong><div class="wz-sub">은행에서 실제 입금을 확인한 뒤 체결합니다.</div>`,
            cellFor("lessor", completed(s), "체결 완료", s.completed_at, `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;">${lBankBtn}${actBtn("💰 입금 확인 · 체결", "open_deposit_ok", true)}</div>`),
            dash(),
          ],
        ]);
      }

      case "completed": {
        const ct = S.sealedContract;
        const t = s.terms || {};
        const dep = Number(t.deposit || 0);
        const rent = Number(t.monthly_rent || 0);
        const rtmsReq = dep > 60000000 || rent > 300000;
        return tableHtml(s, [
          [
            `<strong>스마트 전자계약 체결 · 서버 PDF 보관</strong><div class="wz-sub">계약번호 ${esc((ct && ct.id) || s.created_contract_id || "-")} · 접수번호 ${esc(s.fixed_date_no || "-")}</div>`,
            badgeOk("체결 완료", s.completed_at),
            badgeOk("체결 완료", s.completed_at),
          ],
          [
            `<strong>주택임대차 계약 신고 · 확정일자 자동 부여 ${rtmsReq ? "(신고 의무 대상)" : "(선택 · 확정일자용)"}</strong><div class="wz-sub">${
              rtmsReq
                ? "보증금 6,000만 원 초과 또는 월세 30만 원 초과 계약은 체결일로부터 30일 이내 신고 대상입니다. <strong>공인중개사 개입 없이</strong> 임대인·임차인 당사자가 직접(어느 한쪽이 계약서 PDF 첨부해 단독 신고 가능) 온라인 신고하면 <strong>확정일자가 무료 자동 부여</strong>됩니다."
                : "보증금 6,000만 원 이하·월세 30만 원 이하 계약은 의무 대상은 아니지만, <strong>공인중개사 개입 없이</strong> 계약서 PDF를 첨부해 온라인 임대차신고(확정일자 무료 자동 부여) 또는 주민센터·인터넷등기소에서 확정일자를 직접 신청할 수 있습니다."
            }</div>`,
            `<span class="wz-info">${rtmsReq ? "📌 30일 이내" : "선택 신고"}</span>`,
            `<span class="wz-info">${rtmsReq ? "📌 확정일자 자동" : "확정일자 신청"}</span>`,
          ],
        ], `
          <button type="button" class="bass-btn bass-btn--sm bass-btn--primary" data-wz="view_pdf">📄 계약서 PDF 보기</button>
          <button type="button" class="bass-btn bass-btn--sm" data-wz="print_pdf">🖨️ A4 인쇄</button>
          <a class="bass-btn bass-btn--sm" href="https://rtms.molit.go.kr" target="_blank" rel="noopener">🏛️ 주택임대차신고 (RTMS) ↗</a>
        `);
      }

      case "registry2": {
        const bc = balRegObj();
        const ok = balRegDone(s);
        const changed = Boolean(bc && bc.checked_at && bc.changed);
        return tableHtml(s, [
          [
            `<strong>잔금 송금 직전 등기부 재열람 (3차 확인)</strong><div class="wz-sub">${changed ? "⚠️ 임차인이 등기부 변동을 신고했습니다. 확인 후 다시 점검해 주세요." : "계약 체결~잔금일 사이 신규 근저당·압류·소유자 변동이 없는지 인터넷등기소에서 재확인합니다."}</div>`,
            dash(),
            cellFor("tenant", ok, "변동 없음 확인", bc && bc.checked_at, actBtn("🏛️ 잔금 전 등기부 재확인", "open_reg2", true), "임차인 재확인 대기"),
          ],
        ], ok ? `<span class="bass-muted" style="font-size:12.5px;">✅ 등기부 재확인 완료 — 이제 <strong>⑫ 잔금 송금</strong> 단계로 진행하세요.</span>` : "");
      }

      case "balance": {
        const ct = S.sealedContract || {};
        const bal = Math.max(Number(t.deposit || 0) - Number(t.contract_deposit || 0), 0);
        const rel = keysReleased();
        const sent = Boolean(ct.balance_sent_at) || rel;
        const regOk = balRegDone(s);
        const lAcct = `${bv.lessor_bank || ""} ${bv.lessor_account_no || ""}`.trim() || s.lessor_account || "";
        const tBankBtn = bankOpenBtnHtml(bv.tenant_bank || s.tenant_refund_account, lAcct);
        const lBankBtn = bankOpenBtnHtml(bv.lessor_bank || s.lessor_account, "");
        return tableHtml(s, [
          [
            `<strong>잔금 송금 (${fmtWon(bal)})</strong><div class="wz-sub">입주일(${esc(t.move_in_date || "-")}) · 수납 계좌: ${esc(lAcct || "-")} (${esc(lessorName(s))})</div>`,
            dash(),
            cellFor(
              "tenant",
              sent,
              "송금 완료",
              ct.balance_sent_at,
              regOk
                ? `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;">${tBankBtn}${actBtn("💸 잔금 송금했어요", "balance_sent", true)}</div>`
                : `<span class="wz-wait">⑪ 등기부2 확인 후 송금</span>`,
              "잔금 송금 대기"
            ),
          ],
          [
            `<strong>잔금 입금 확인 · 비밀번호·공과금 안내 교부</strong><div class="wz-sub">임대인이 입금을 확인하고 출입문 비밀번호와 전기·가스 사용자 등록 방법을 전달합니다.</div>`,
            cellFor(
              "lessor",
              rel,
              "확인·교부 완료",
              ct.keys_released_at,
              regOk
                ? `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;">${lBankBtn}${actBtn("🔑 입금 확인 · 비밀번호·공과금 교부", "open_balance_ok", true)}</div>`
                : `<span class="wz-wait">임차인 등기부 확인 대기</span>`,
              "임대인 입금 확인 대기"
            ),
            dash(),
          ],
        ]);
      }

      case "movein": {
        const ct = S.sealedContract || {};
        const rel = keysReleased();
        const mg = (ct && ct.movein_guide) || {};
        const doorPwd = mg.doorlock_pwd || "";
        const entPwd = mg.common_entrance_pwd || "";
        const wifiInfo = mg.wifi_info || "";
        const elecGuide = mg.electric_guide || "한국전력공사 ☎ 123 또는 '한전:ON' 앱 → [이사정산·명의변경] → 입주일 계량기 지침 입력 후 사용자 등록";
        const gasGuide = mg.gas_guide || "관할 도시가스 고객센터 전화·앱 → [전입(가스 연결) 예약] → 입주 당일 계량기 지침 확인 후 사용자 등록";
        const extraNote = mg.extra_note || "";
        const guideCard = rel
          ? `<div style="margin-top:12px;padding:14px 16px;border-radius:14px;background:#f0fdf4;border:1.5px solid #86efac;color:#14532d;">
               <div style="font-size:15px;font-weight:900;margin-bottom:10px;">🔑 입주 출입 정보 & ⚡🔥 전기·가스 사용자 등록 안내</div>
               <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-bottom:10px;">
                 <div style="background:#fff;border:1px solid #bbf7d0;border-radius:10px;padding:9px 11px;">
                   <div style="font-size:12px;color:#475569;font-weight:700;">🚪 호실 도어락 비밀번호</div>
                   <div style="font-size:15px;font-weight:900;color:#0f172a;margin-top:2px;">${esc(doorPwd || "임대인 문의")}</div>
                 </div>
                 <div style="background:#fff;border:1px solid #bbf7d0;border-radius:10px;padding:9px 11px;">
                   <div style="font-size:12px;color:#475569;font-weight:700;">🏢 공동현관 비밀번호</div>
                   <div style="font-size:15px;font-weight:900;color:#0f172a;margin-top:2px;">${esc(entPwd || "없음 / 임대인 문의")}</div>
                 </div>
                 ${wifiInfo ? `<div style="background:#fff;border:1px solid #bbf7d0;border-radius:10px;padding:9px 11px;">
                   <div style="font-size:12px;color:#475569;font-weight:700;">📶 Wi-Fi 정보</div>
                   <div style="font-size:13.5px;font-weight:800;color:#0f172a;margin-top:2px;">${esc(wifiInfo)}</div>
                 </div>` : ""}
               </div>
               <div style="background:#fff;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.65;color:#1e293b;">
                 <div style="margin-bottom:6px;"><strong>⚡ 전기 사용자 등록 (한전):</strong> ${esc(elecGuide)}</div>
                 <div><strong>🔥 도시가스 사용자 등록:</strong> ${esc(gasGuide)}</div>
                 ${extraNote ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed #cbd5e1;"><strong>📌 임대인 입주 안내:</strong> ${esc(extraNote)}</div>` : ""}
               </div>
               <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
                 <button type="button" class="bass-btn bass-btn--sm bass-btn--primary" data-wz="view_pdf">📄 잔금 영수 포함 계약서 PDF 보기</button>
               </div>
             </div>`
          : "";
        return tableHtml(s, [
          [
            `<strong>출입문(도어락·공동현관) 비밀번호 교부</strong><div class="wz-sub">잔금 입금 확인 즉시 임차인에게 공개됩니다.</div>`,
            rel ? badgeOk("교부 완료", ct.keys_released_at) : badgeWait("잔금 후 공개"),
            rel ? badgeOk("수령 완료", ct.keys_released_at) : badgeWait("잔금 후 공개"),
          ],
          [
            `<strong>전기(한전) · 도시가스 사용자 등록 안내</strong><div class="wz-sub">입주일 계량기 검침 후 사용자 명의 변경·전입 연결을 진행하세요.</div>`,
            rel ? badgeOk("안내 전달") : badgeWait("잔금 후 공개"),
            rel ? badgeOk("안내 확인") : badgeWait("잔금 후 공개"),
          ],
          [
            `<strong>전입신고 · 주택임대차신고(확정일자)</strong><div class="wz-sub">입주 당일 정부24 전입신고 + 부동산거래관리시스템(RTMS) 온라인 신고 시 <strong>공인중개사 없이 확정일자 무료 자동 부여</strong> (보증금 6천만·월세 30만 초과 30일 이내 의무)</div>`,
            dash(),
            `<div style="display:flex;flex-direction:column;gap:4px;align-items:center;"><a class="bass-btn bass-btn--sm" href="https://www.gov.kr" target="_blank" rel="noopener">🏛️ 정부24 전입신고 ↗</a><a class="bass-btn bass-btn--sm" href="https://rtms.molit.go.kr" target="_blank" rel="noopener">🏛️ 임대차신고·확정일자 ↗</a></div>`,
          ],
        ], guideCard);
      }

      default:
        return "";
    }
  }

  function bindBody(body, s) {
    body.querySelectorAll("[data-wz]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const act = this.dataset.wz;
        switch (act) {
          case "respond": C.respondToIncomingCall(this, s.id); return;
          case "ren_open_iros": {
            const addr = `${s.building_address || ""} ${s.room_no || ""}호`.trim();
            if (addr && window.R3 && R3.copyText) {
              R3.copyText(addr).then((ok) => {
                if (ok) Bass.updateAppAlert("info", `📋 주소(${addr})를 복사했습니다. 법원 인터넷등기소에 붙여넣어 열람하세요.`);
              });
            }
            const w = window.open("https://www.iros.go.kr", "_blank");
            if (w) { try { w.opener = null; } catch (_) {} }
            return;
          }
          case "ren_reg_ok": {
            const chk = document.getElementById("wzRenRegChk");
            if (!chk || !chk.checked) {
              Bass.updateAppAlert("warning", "최신 등기부등본 열람 및 이상 없음 확인 체크박스를 먼저 선택해 주세요.");
              return;
            }
            Bass.withLock(this, () => apiPost(`/sessions/${s.id}/renewal-registry-check`, { role: "tenant", ok: true, auction_risk: false }));
            return;
          }
          case "ren_reg_stop": {
            if (!window.confirm("신규 근저당·압류 등으로 경매 배당 순위가 바뀌어 연장 계약을 중단하고 만기 전출 계획으로 전환할까요?")) return;
            Bass.withLock(this, () => apiPost(`/sessions/${s.id}/renewal-registry-check`, { role: "tenant", ok: false, auction_risk: true }));
            return;
          }
          case "id_ok": Bass.withLock(this, () => apiPost(`/sessions/${s.id}/verify-id`, { role: currentRole, checked: true })); return;
          case "open_bank": openBankModal(s); return;
          case "reg_lessor": Bass.withLock(this, () => apiPost(`/sessions/${s.id}/step1`, { role: "lessor" })); return;
          case "open_reg1": C.openStepModal(1, { forceDoc: true }); return;
          case "open_options": openOptionsModal(s); return;
          case "open_facility": C.openStepModal(2, { forceDoc: true }); return;
          case "open_terms": C.openStepModal(3, { forceDoc: true }); return;
          case "open_sign": C.openStepModal(4, { forceDoc: true }); return;
          case "deposit_sent":
            Bass.withLock(this, async () => {
              await scriptAnswer("deposit_pay", "sent", {});
              const cur = S.activeSession;
              if (!adminProxy && cur && isDemoBranch(cur.branch) && cur.status === "IN_PROGRESS" && currentRole === "tenant" && !cur.completed_at) {
                S.lastDemoPromptKey = `${cur.id}:deposit:${cur.current_step}:${cur.revision}:${cur.call_status}:1`;
                openDemoPeerModal(cur);
              }
            });
            return;
          case "open_banking": {
            const url = this.dataset.url || "";
            const cp = this.dataset.copy || "";
            if (cp && window.R3 && R3.copyText) {
              R3.copyText(cp).then((ok) => {
                if (ok) Bass.updateAppAlert("success", `📋 수납 계좌(${cp})를 복사했습니다. 열린 은행 화면에 붙여넣기 하세요.`);
              });
            }
            if (url) {
              const w = window.open(url, "_blank");
              if (w) { try { w.opener = null; } catch (_) {} }
            }
            return;
          }
          case "open_deposit_ok": openDepositConfirmModal(s); return;
          case "balance_sent":
            Bass.withLock(this, async () => {
              await apiPost(`/sessions/${s.id}/balance-sent`, { role: "tenant" });
              const cur = S.activeSession;
              if (!adminProxy && cur && isPostSealDemoActive(cur) && currentRole === "tenant") {
                S.lastDemoPromptKey = `${cur.id}:balance:sent`;
                openDemoPeerModal(cur);
              }
            });
            return;
          case "open_balance_ok": openBalanceConfirmModal(s); return;
          case "demo_peer": openDemoPeerModal(s); return;
          case "reopen_step2":
            if (!window.confirm("옵션·시설 점검 단계를 다시 열까요?\n양측 확인과 계약 조건 동의가 초기화됩니다.")) return;
            Bass.withLock(this, () => apiPost(`/sessions/${s.id}/reopen-facility`, { role: currentRole, confirm: true }));
            return;
          case "reopen_terms":
            if (!window.confirm("조건을 다시 열까요?\n양측 서명과 계약 조건 동의가 초기화되고 표준계약서 단계로 돌아갑니다.")) return;
            Bass.withLock(this, () => apiPost(`/sessions/${s.id}/reopen-terms`, { role: currentRole, confirm: true }));
            return;
          case "resume": document.getElementById("btnPauseContract").click(); return;
          case "view_pdf": {
            if (C.viewSealedPdf) {
              Bass.withLock(this, () => C.viewSealedPdf(s, S.sealedContract));
              return;
            }
            if (C.downloadSealedPdf) {
              Bass.withLock(this, () => C.downloadSealedPdf(s, S.sealedContract));
              return;
            }
            return;
          }
          case "dl_pdf": {
            if (C.downloadSealedPdf) {
              Bass.withLock(this, () => C.downloadSealedPdf(s, S.sealedContract));
              return;
            }
            const dlBtn = document.getElementById("btnDownloadContractPdf");
            if (dlBtn) { dlBtn.click(); return; }
            if (C.printContractPdf) C.printContractPdf(s, S.sealedContract);
            return;
          }
          case "print_pdf":
            if (C.printContractPdf) C.printContractPdf(s, S.sealedContract);
            else window.print();
            return;
          case "open_reg2": C.openBalRegModal(s); return;
          case "open_chat": if (C.openChatDrawer) C.openChatDrawer(); return;
          default:
        }
      });
    });
  }

  function renderWizard(force) {
    const s = S.activeSession;
    if (!s) return;
    ensureLayout();
    const tabsEl = document.getElementById("wzTabs");
    const bodyEl = document.getElementById("wzBody");
    if (!tabsEl || !bodyEl) return;

    const steps = buildSteps(s);
    const curStep = steps.find((x) => x.state === "current") || steps[steps.length - 1];

    // 진행 단계가 바뀌면 자동으로 새 현재 탭으로 이동
    if (!selectedKey || !steps.some((x) => x.key === selectedKey) || curStep.key !== lastAutoKey) {
      selectedKey = curStep.key;
      lastAutoKey = curStep.key;
    }
    const active = steps.find((x) => x.key === selectedKey) || curStep;

    const sig = JSON.stringify([
      s.id, s.status, s.call_status, s.current_step, s.revision, selectedKey,
      s.lessor_checked_tenant_id, s.tenant_checked_lessor_id, s.bank_verify_mode,
      s.bank_verify && s.bank_verify.lessor_account_no, s.bank_verify && s.bank_verify.tenant_account_no,
      s.bank_verify && s.bank_verify.to_lessor_sent_at, s.bank_verify && s.bank_verify.to_tenant_sent_at,
      s.bank_verify && s.bank_verify.to_lessor_verified, s.bank_verify && s.bank_verify.to_tenant_verified,
      s.bank_verify && s.bank_verify.skip_lessor_agreed, s.bank_verify && s.bank_verify.skip_tenant_agreed,
      s.step1_lessor_confirmed, s.step1_tenant_locked, s.step2_lessor_confirmed, s.step2_tenant_locked,
      s.renewal_registry_checked_at,
      s.step3_lessor_agreed, s.step3_tenant_agreed, Boolean(s.lessor_signature), Boolean(s.tenant_signature),
      s.deposit_sent_at, s.tenant_recheck_at, s.completed_at, (s.option_checks || []).length, (s.facility_photos || []).length,
      S.sealedContract && S.sealedContract.keys_released,
      S.sealedContract && S.sealedContract.balance_sent_at,
      balRegObj() && balRegObj().checked_at,
      balRegObj() && balRegObj().changed,
      S.chatSummary && S.chatSummary.open_count,
      Array.isArray(S.chatSummary && S.chatSummary.open_items) ? S.chatSummary.open_items.join("|") : "",
    ]);
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    tabsEl.innerHTML = steps.map((st) => {
      const icon = st.state === "done" ? "✅" : (st.state === "current" ? "🟠" : "🔒");
      const isSel = st.key === active.key;
      return `<button type="button" role="tab" aria-selected="${isSel}" class="wz-tab is-${st.state} ${isSel ? "is-selected" : ""}" data-key="${st.key}" ${st.state === "locked" ? "disabled" : ""}>${icon} ${esc(st.label)}</button>`;
    }).join("");

    tabsEl.querySelectorAll(".wz-tab").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.disabled) return;
        selectedKey = b.dataset.key;
        renderWizard(true);
      });
    });

    const selBtn = tabsEl.querySelector(".wz-tab.is-selected");
    if (selBtn && selBtn.scrollIntoView) {
      selBtn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }

    bodyEl.innerHTML = renderStepBody(s, active);
    bindBody(bodyEl, s);
    if (window.R3VoiceGuide && active && active.key) {
      window.R3VoiceGuide.say(`wizard.${active.key}`, null, { role: currentRole });
    }

    // 체험 모드(샘플빌): 내 차례가 끝나 상대방 응답이 필요한 상태라면 대기 버튼을 누르지 않아도 바로 응답 메시지 창을 연다.
    if (!adminProxy && isDemoBranch(s.branch) && (s.status === "IN_PROGRESS" || isPostSealDemoActive(s))) {
      const bv = s.bank_verify || {};
      const peer = currentRole === "lessor" ? "tenant" : "lessor";
      const ct = S.sealedContract || {};
      let needPeer = false;
      if (active.key === "enter" && s.call_status === "CALLING" && s.initiated_by_role === currentRole) needPeer = true;
      else if (active.key === "id_check" && ((currentRole === "lessor" && s.lessor_checked_tenant_id && !s.tenant_checked_lessor_id) || (currentRole === "tenant" && s.tenant_checked_lessor_id && !s.lessor_checked_tenant_id))) needPeer = true;
      else if (active.key === "bank_1won" && s.bank_verify_mode === "REQUIRED" && ((currentRole === "lessor" && (bv.skip_lessor_agreed || bv.to_tenant_sent_at) && !bv.skip_tenant_agreed) || (currentRole === "tenant" && (bv.skip_tenant_agreed || bv.to_lessor_sent_at) && !bv.skip_lessor_agreed))) needPeer = true;
      else if (active.key === "registry1" && peer === "tenant" && !s.step1_tenant_locked && s.registry_check_mode !== "SKIPPED_BY_TENANT") needPeer = true;
      else if ((active.key === "options" || active.key === "facility") && ((currentRole === "lessor" && s.step2_lessor_confirmed && !s.step2_tenant_locked) || (currentRole === "tenant" && !s.step2_lessor_confirmed))) needPeer = true;
      else if (active.key === "terms" && ((currentRole === "lessor" && s.step3_lessor_agreed && !s.step3_tenant_agreed) || (currentRole === "tenant" && s.step3_tenant_agreed && !s.step3_lessor_agreed))) needPeer = true;
      else if (active.key === "sign" && ((currentRole === "lessor" && s.lessor_signature && !s.tenant_signature) || (currentRole === "tenant" && s.tenant_signature && !s.lessor_signature))) needPeer = true;
      else if (active.key === "deposit" && ((currentRole === "lessor" && !s.deposit_sent_at) || (currentRole === "tenant" && s.deposit_sent_at && !s.completed_at))) needPeer = true;
      else if (active.key === "registry2" && currentRole === "lessor" && !balRegDone(s)) needPeer = true;
      else if (active.key === "balance" && ((currentRole === "lessor" && balRegDone(s) && !ct.balance_sent_at) || (currentRole === "tenant" && ct.balance_sent_at && !keysReleased()))) needPeer = true;
      const promptKey = `${s.id}:${active.key}:${s.current_step}:${s.revision}:${s.call_status}:${s.deposit_sent_at ? 1 : 0}:${ct.balance_sent_at ? 1 : 0}:${keysReleased() ? 1 : 0}`;
      if (needPeer && S.lastDemoPromptKey !== promptKey) {
        setTimeout(() => {
          if (!document.getElementById("r3Modal") && S.activeSession && S.activeSession.id === s.id && (S.activeSession.status === "IN_PROGRESS" || isPostSealDemoActive(S.activeSession)) && S.lastDemoPromptKey !== promptKey) {
            S.lastDemoPromptKey = promptKey;
            openDemoPeerModal(S.activeSession);
          }
        }, 220);
      }
    }
  }

  async function wizardRefresh() {
    const s = S.activeSession;
    if (!s || busy) return;
    busy = true;
    let shouldAutoRecheck = false;
    let shouldAutoLessorReg = false;
    try {
      renderWizard(false);
      // 매물 확인에서 임대인이 이미 등기부를 제시한 것으로 보므로, 임대인 제시 단계는 자동 완료 처리
      if (!adminProxy && currentRole === "lessor" && s.status === "IN_PROGRESS" && s.call_status === "CONNECTED" && !isRenewal(s) && !s.step1_lessor_confirmed) {
        const lrKey = `${s.id}:lr`;
        if (autoLessorRegKey !== lrKey) {
          autoLessorRegKey = lrKey;
          shouldAutoLessorReg = true;
        }
      }
      // 당일 등기부 직접 열람을 마친 경우 서명 직후 중복 재열람을 자동 통과
      const sc = S.script;
      const rc = sc && !sc.paused && sc.current;
      const rcKey = `${s.id}:${s.revision}`;
      if (rc && rc.key === "recheck" && rc.my_turn && !adminProxy && rc.widget && rc.widget.viewed_today && autoRecheckedKey !== rcKey) {
        autoRecheckedKey = rcKey;
        shouldAutoRecheck = true;
      }
      // 세부 작업 탭(등기부1, 옵션, 표준계약서)에 처음 진입했을 때 내 차례이면 모달 자동 오픈
      const steps = buildSteps(s);
      const cur = steps.find((x) => x.state === "current");
      const modalGateKey = cur ? `${s.id}:${s.revision}:${cur.key}:${currentRole}` : "";
      if (cur && !adminProxy && s.status === "IN_PROGRESS" && autoModalOpenedKey !== modalGateKey && !S.stepModalOpen) {
        if (cur.key === "registry1" && currentRole === "tenant" && s.step1_lessor_confirmed && !s.step1_tenant_locked) {
          autoModalOpenedKey = modalGateKey;
          setTimeout(() => C.openStepModal(1, { forceDoc: true }), 120);
        } else if (cur.key === "options" && ((currentRole === "lessor" && !s.step2_lessor_confirmed) || (currentRole === "tenant" && s.step2_lessor_confirmed && !s.step2_tenant_locked))) {
          autoModalOpenedKey = modalGateKey;
          setTimeout(() => openOptionsModal(s), 120);
        }
      }
    } catch (e) {
      Bass.showError(e);
    } finally {
      busy = false;
    }
    if (shouldAutoLessorReg) {
      await apiPost(`/sessions/${s.id}/step1`, { role: "lessor" });
    }
    if (shouldAutoRecheck) {
      await scriptAnswer("recheck", "recheck", { changed: false });
    }
  }

  C.convoRefresh = wizardRefresh;
  C.wizardRefresh = wizardRefresh;
  C.renderWsActionBar = function () {};
})();
