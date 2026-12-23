/* apps/rent_dist/rent3_contract/frontend/steps.js — 호출 응답·사전작성·2~5단계 패널·전자계약서 인쇄본 렌더링. */
(function () {
  "use strict";
  const C = window.R3C;
  if (!C) return;

  const {
    APP_ID, adminProxy, currentRole, state: S, dom: D,
    esc, acctLabel, refundAcctLabel, autoPayGuideHtml, fmtWon,
    pairDots, needsGuarantee, mortgageExposure, riskBlock,
  } = C;

  const DEFAULT_DOC_TITLE = document.title;

  function contractPdfTitle(s, c) {
    const clean = (v) => String(v || "").replace(/[\\/:*?"<>|\s]+/g, "").trim();
    const bldg = clean((s && s.building_name) || (c && c.branch) || "");
    const rawRoom = clean((c && c.room_no) || (s && s.room_no) || "");
    const room = rawRoom ? (rawRoom.endsWith("호") ? rawRoom : `${rawRoom}호`) : "";
    const rawDate = String((c && c.contract_date) || (s && s.completed_at) || "").trim();
    let ymd = rawDate.slice(0, 10).replace(/\D/g, "");
    if (ymd.length !== 8) {
      const d = new Date();
      ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    }
    return ["스마트계약서", bldg, `${room}${ymd}`].filter(Boolean).join("_");
  }

  function printContractPdf(s, c) {
    const prev = document.title;
    const wasHidden = D.elSealedView ? D.elSealedView.hidden : false;
    if (D.elSealedView && (!D.elSealedView.innerHTML.trim() || wasHidden)) {
      renderSealedPaper();
      D.elSealedView.hidden = false;
    }
    document.title = contractPdfTitle(s, c);
    window.addEventListener("afterprint", () => {
      if (D.elSealedView && wasHidden) D.elSealedView.hidden = true;
      if (!S.activeSession || S.activeSession.status !== "COMPLETED") {
        document.title = prev || DEFAULT_DOC_TITLE;
      }
    }, { once: true });
    window.print();
  }

  async function fetchSealedPdfBlob(s, inline) {
    const headers = {};
    const tk = Bass.token();
    if (tk) headers["Authorization"] = "Bearer " + tk;
    const q = inline ? "?inline=1" : "";
    const resp = await fetch(`${Bass.apiBase(APP_ID)}/sessions/${encodeURIComponent(s.id)}/contract.pdf${q}`, { headers });
    if (!resp.ok) throw new Error("계약서 PDF를 불러오지 못했습니다.");
    return await resp.blob();
  }

  async function downloadSealedPdf(s, c) {
    if (!s || !s.id) return;
    const blob = await fetchSealedPdfBlob(s, false);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${contractPdfTitle(s, c)}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function viewSealedPdf(s, c) {
    if (!s || !s.id) return;
    const blob = await fetchSealedPdfBlob(s, true);
    const url = URL.createObjectURL(blob);
    const fname = `${contractPdfTitle(s, c)}.pdf`;
    const body = R3.openModal("📄 표준 임대차 전자계약서 PDF", `
      <div style="font-size:12.5px;color:#334155;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:8px 10px;margin-bottom:8px;line-height:1.55;">
        💾 <strong>서버 원본 자동 보관 완료</strong> — 잔금 영수 등 최신 내역이 반영되어 보관되며, 입주 중은 물론 <strong>전출 후 다음 해 2월 말(연말정산 기간)</strong>까지 언제든 다시 조회·저장할 수 있습니다.
      </div>
      <div class="bass-row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px;">
        <button type="button" id="pdfModalDownload" class="bass-btn bass-btn--sm bass-btn--primary">📥 PDF 파일로 저장</button>
        <a id="pdfModalNewTab" class="bass-btn bass-btn--sm" href="${url}" target="_blank" rel="noopener">↗ 새 탭에서 크게 보기</a>
      </div>
      <iframe src="${url}#view=FitH" title="표준 임대차 전자계약서 PDF" style="width:100%;height:68vh;border:1px solid var(--border);border-radius:10px;background:#f8fafc;"></iframe>
    `);
    const dl = body.querySelector("#pdfModalDownload");
    if (dl) {
      dl.addEventListener("click", () => {
        const a = document.createElement("a");
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
    }
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  }

  // 서명 이후 조건 변경은 '조건 다시 열기' 하나로만 한다
  function decoratePanel(s) {
    if (adminProxy || s.status !== "IN_PROGRESS" || s.call_status === "CALLING" || s.current_step < 4) return;
    const box = document.createElement("div");
    box.className = "reopen-box";
    box.innerHTML = `<button id="btnReopen" class="bass-btn bass-btn--sm" type="button">↩️ 조건 다시 열기</button>
      <div class="bass-muted" style="font-size:12px;margin-top:4px;">조건을 바꿔야 할 때만 누르세요. 양측 서명과 3단계 동의가 초기화되고 3단계로 돌아갑니다.</div>`;
    D.elStepPanel.appendChild(box);
    box.querySelector("#btnReopen").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        if (!window.confirm("조건을 다시 열까요?\n양측 서명과 3단계 동의가 초기화되고 3단계로 돌아갑니다.")) return;
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/reopen-terms`, { method: "POST", body: { role: currentRole, confirm: true } });
        S.activeSession = res.session;
        S.viewStep = S.activeSession.current_step;
        S.lastRevision = S.activeSession.revision;
        Bass.updateAppAlert(res.level || "diff", res.message);
        C.renderWorkspace();
        await C.fetchActiveSession(true);
      });
    });
  }

  function renderCallHandshake(s) {
    const callerIsLessor = s.initiated_by_role === "lessor";
    const callerKo = callerIsLessor ? `임대인(${s.lessor_name})` : `임차인(${(s.terms && s.terms.tenant_name) || "예비임차인"})`;
    const calleeKo = callerIsLessor ? `임차인(${(s.terms && s.terms.tenant_name) || "예비임차인"})` : `임대인(${s.lessor_name})`;
    const isCalleeView = currentRole !== s.initiated_by_role;

    D.elStepPanel.innerHTML = `
      <h3>📞 상대방 연결</h3>
      <p class="bass-muted" style="font-size:13px;">먼저 입장한 쪽이 호출하고, 상대가 로그인해 응답하면 시작됩니다.</p>

      <div class="id-verify-grid">
        <div class="id-card-box ${s.lessor_login_verified ? "is-verified" : ""}">
          <div style="font-weight:800; margin-bottom:4px;">🏢 임대인(갑): ${esc(s.lessor_name)}</div>
          <div class="bass-muted" style="font-size:12px;">연락처: ${esc(s.lessor_phone || "-")}</div>
          <div style="margin-top:8px;">
            <span class="bass-badge ${s.lessor_login_verified ? "bass-badge--ok" : "bass-badge--warn"}">
              ${s.lessor_login_verified ? "🛡️ 로그인 본인인증 완료 (호출자)" : "⏳ 로그인 호출 응답 대기"}
            </span>
          </div>
        </div>

        <div class="id-card-box ${s.tenant_login_verified ? "is-verified" : ""}">
          <div style="font-weight:800; margin-bottom:4px;">🔑 임차인(을): ${esc((s.terms && s.terms.tenant_name) || "응답 시 자동입력")}</div>
          <div class="bass-muted" style="font-size:12px;">연락처: ${esc((s.terms && s.terms.tenant_phone) || "-")}</div>
          <div style="margin-top:8px;">
            <span class="bass-badge ${s.tenant_login_verified ? "bass-badge--ok" : "bass-badge--warn"}">
              ${s.tenant_login_verified ? "🛡️ 로그인 본인인증 완료 (호출자)" : "⏳ 로그인 호출 응답 대기"}
            </span>
          </div>
        </div>
      </div>

      ${isCalleeView ? `
        <div class="call-banner" style="margin-top:12px; margin-bottom:0;">
          <div style="font-weight:800; margin-bottom:6px;">
            🔔 ${esc(callerKo)}님이 [${esc(s.building_name)} ${esc(s.room_no)}호] 1:1 방문 협의 · 스마트 계약을 요청했습니다!
          </div>
          <div class="bass-muted" style="font-size:12.5px; margin-bottom:10px;">
            채팅창에서 방문 일정을 협의한 뒤, 현장에서 대면이 완료되면 아래 버튼으로 ① 신분증·계좌·등기부 확인부터 스마트 계약을 개시합니다.
          </div>
          <button id="btnRespondMain" type="button" class="bass-btn bass-btn--primary" style="width:100%;">
            🤝 대면 완료 · 스마트 계약 개시하기 (${currentRole === "lessor" ? "임대인" : "임차인"} 본인인증 연결)
          </button>
        </div>
      ` : `
        <div class="bass-card" style="padding:14px; margin-top:12px; border:1px dashed var(--border-strong);">
          <div style="font-weight:800; margin-bottom:4px;">💬 ${esc(calleeKo)}님과 1:1 방문 협의 채팅 중입니다</div>
          <div class="bass-muted" style="font-size:12.5px;">
            채팅창에서 방문 일정을 협의한 뒤 현장에서 대면하면, 상대방이 [🤝 대면 완료 · 스마트 계약 개시]를 눌러 계약 단계가 자동으로 열립니다.
          </div>
        </div>
      `}
    `;

    renderPrefill(s);
    if (!isCalleeView) renderJoinQr(s, calleeKo);

    const btnResp = document.getElementById("btnRespondMain");
    if (btnResp) {
      btnResp.addEventListener("click", function () {
        C.respondToIncomingCall(this, s.id);
      });
    }
  }

  // ───────────── 대면 전 사전 작성 (상대가 연결하기 전) ─────────────
  function renderPrefill(s) {
    const t = s.terms || {};
    const box = document.createElement("div");
    box.className = "bass-card";
    box.style.cssText = "padding:14px;margin-top:12px;";
    const head = `<div style="font-weight:800;margin-bottom:4px;">📝 대면 전 미리 작성</div>
      <div class="bass-muted" style="font-size:12.5px;line-height:1.55;margin-bottom:8px;">미리 적어 두면 만나서는 <strong>입주일 정도만 확인</strong>하면 됩니다. 여기 적은 내용은 초안이며, 만난 뒤 ③단계에서 양쪽이 조건을 다시 보고 동의해야 계약이 진행됩니다. (상대가 연결하기 전까지만 고칠 수 있고, 작성 후 72시간 안에 만나지 않으면 자동으로 해제됩니다)</div>`;
    const taxReq = Boolean(t.tax_invoice_requested || t.tenant_business_number);
    const pfVatMode = !t.vat_target ? "none" : (t.vat_separate !== false ? "separate" : "included");
    if (currentRole === "lessor") {
      box.innerHTML = head + `
        <div class="field-grid">
          <div><label class="bass-label">입주 예정일(잔금일)</label><input id="pfMoveIn" type="date" class="bass-input"${s.reserve_after ? ` min="${esc(s.reserve_after)}"` : ""} value="${esc(t.move_in_date || "")}"></div>
          <div><label class="bass-label">계약 기간(개월)</label><input id="pfTerm" type="number" class="bass-input" value="${Number(t.lease_term_months || 12)}"></div>
          <div><label class="bass-label">보증금(원)</label><input id="pfDeposit" type="number" class="bass-input" value="${Number(t.deposit || 0)}"></div>
          <div><label class="bass-label">계약금(원, 보증금 안)</label><input id="pfConDep" type="number" class="bass-input" value="${Number(t.contract_deposit || 0)}"></div>
          <div><label class="bass-label">월세(원)</label><input id="pfRent" type="number" class="bass-input" value="${Number(t.monthly_rent || 0)}"></div>
          <div><label class="bass-label">관리비(원)</label><input id="pfFee" type="number" class="bass-input" value="${Number(t.maintenance_fee || 0)}"></div>
          <div><label class="bass-label">퇴실 청소비(원, 0 = 약정 없음)</label><input id="pfClean" type="number" min="0" class="bass-input" value="${Number(t.cleaning_fee || 0)}"></div>
          <div><label class="bass-label">월세 납부</label><select id="pfPay" class="bass-select"><option value="후불" ${t.pay_timing === "후불" ? "selected" : ""}>후불</option><option value="선불" ${t.pay_timing === "선불" ? "selected" : ""}>선불</option></select></div>
        </div>
        <div class="bass-card" style="padding:10px;margin-top:8px;">
          <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🧾 부가세 부과 · 세금계산서 요청 여부</div>
          <div class="bass-row" style="gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:13px;">
            <label style="cursor:pointer;"><input type="radio" name="pfVatMode" value="none" ${pfVatMode === "none" ? "checked" : ""}> 부가세 없음 (면세)</label>
            <label style="cursor:pointer;"><input type="radio" name="pfVatMode" value="separate" ${pfVatMode === "separate" ? "checked" : ""}> 부가세 10% 별도</label>
            <label style="cursor:pointer;"><input type="radio" name="pfVatMode" value="included" ${pfVatMode === "included" ? "checked" : ""}> 부가세 포함</label>
          </div>
          <label class="check-row" style="margin-bottom:0;cursor:pointer;">
            <span style="font-size:13px;font-weight:700;">🧾 세입자가 세금계산서 발행을 요청함 (사무실·법인 기숙사 등 모든 호실 가능)</span>
            <input type="checkbox" id="pfTaxInvReq" ${taxReq ? "checked" : ""}>
          </label>
          <div id="pfTaxBizWrap" class="field-grid" style="display:${taxReq ? "grid" : "none"};margin-top:8px;">
            <div><label class="bass-label">사업자등록번호</label><input id="pfBizNo" class="bass-input" value="${esc(t.tenant_business_number || "")}" placeholder="예: 214-86-12345"></div>
            <div><label class="bass-label">상호(법인명)</label><input id="pfCompName" class="bass-input" value="${esc(t.tenant_company_name || "")}" placeholder="예: (주)시크디자인"></div>
            <div><label class="bass-label">대표자명</label><input id="pfCeoName" class="bass-input" value="${esc(t.tenant_ceo_name || "")}" placeholder="예: 홍길동"></div>
            <div><label class="bass-label">세금계산서 수신 이메일</label><input id="pfBizEmail" type="email" class="bass-input" value="${esc(t.tenant_email || "")}" placeholder="예: tax@company.co.kr"></div>
          </div>
        </div>
        <label class="bass-label" style="margin-top:8px;">특약사항</label>
        <textarea id="pfSpecial" class="bass-input" rows="3">${esc(t.special_terms || "")}</textarea>
        <button id="btnPrefillSave" class="bass-btn bass-btn--primary" style="width:100%;margin-top:8px;" type="button">💾 사전 작성 저장</button>`;
    } else {
      box.innerHTML = head + `
        <div class="field-grid">
          <div><label class="bass-label">이메일</label><input id="pfEmail" type="email" class="bass-input" value="${esc(t.tenant_email || "")}"></div>
          <div><label class="bass-label">차량번호(선택)</label><input id="pfCar" class="bass-input" value="${esc(t.tenant_car_number || "")}"></div>
        </div>
        <div class="bass-card" style="padding:10px;margin-top:8px;">
          <label class="check-row" style="margin-bottom:0;cursor:pointer;">
            <span style="font-size:13px;font-weight:700;">🧾 세금계산서 발행을 요청합니다 (사무실·법인 기숙사 등)</span>
            <input type="checkbox" id="pfTaxInvReq" ${taxReq ? "checked" : ""}>
          </label>
          <div id="pfTaxBizWrap" class="field-grid" style="display:${taxReq ? "grid" : "none"};margin-top:8px;">
            <div><label class="bass-label">사업자등록번호</label><input id="pfBizNo" class="bass-input" value="${esc(t.tenant_business_number || "")}" placeholder="예: 214-86-12345"></div>
            <div><label class="bass-label">상호(법인명)</label><input id="pfCompName" class="bass-input" value="${esc(t.tenant_company_name || "")}" placeholder="예: (주)시크디자인"></div>
            <div><label class="bass-label">대표자명</label><input id="pfCeoName" class="bass-input" value="${esc(t.tenant_ceo_name || "")}" placeholder="예: 홍길동"></div>
          </div>
        </div>
        <div class="bass-muted" style="font-size:12px;margin-top:6px;">이름·연락처는 본인인증된 값으로 고정됩니다. 금액과 입주일은 임대인이 정하고, 만나서 함께 확인합니다.</div>
        <button id="btnPrefillSave" class="bass-btn bass-btn--primary" style="width:100%;margin-top:8px;" type="button">💾 사전 작성 저장</button>`;
    }
    D.elStepPanel.appendChild(box);
    const pfChk = document.getElementById("pfTaxInvReq");
    const pfVatVal = () => { const el = document.querySelector('input[name="pfVatMode"]:checked'); return el ? el.value : pfVatMode; };
    const syncPfVat = () => {
      const noneEl = document.querySelector('input[name="pfVatMode"][value="none"]');
      const sepEl = document.querySelector('input[name="pfVatMode"][value="separate"]');
      if (pfChk && pfChk.checked) {
        if (pfVatVal() === "none" && sepEl) sepEl.checked = true;
        if (noneEl) noneEl.disabled = true;
      } else if (noneEl) {
        noneEl.disabled = false;
      }
      const w = document.getElementById("pfTaxBizWrap");
      if (w && pfChk) w.style.display = pfChk.checked ? "grid" : "none";
    };
    if (pfChk) pfChk.addEventListener("change", syncPfVat);
    syncPfVat();
    document.getElementById("btnPrefillSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const v = (id) => (document.getElementById(id) && document.getElementById(id).value) || "";
        const reqInv = Boolean(document.getElementById("pfTaxInvReq") && document.getElementById("pfTaxInvReq").checked);
        const mv = pfVatVal();
        const updates = currentRole === "lessor"
          ? { move_in_date: v("pfMoveIn"), lease_term_months: Number(v("pfTerm")), deposit: Number(v("pfDeposit")), contract_deposit: Number(v("pfConDep")),
              monthly_rent: Number(v("pfRent")), maintenance_fee: Number(v("pfFee")), cleaning_fee: Number(v("pfClean") || 0), pay_timing: v("pfPay"), special_terms: v("pfSpecial"),
              tax_invoice_requested: reqInv, vat_target: mv !== "none" || reqInv, vat_separate: mv === "none" ? true : mv === "separate",
              tenant_business_number: reqInv ? v("pfBizNo").trim() : "",
              tenant_company_name: reqInv ? v("pfCompName").trim() : "",
              tenant_ceo_name: reqInv ? v("pfCeoName").trim() : "",
              tenant_email: reqInv ? v("pfBizEmail").trim() : "" }
          : { tenant_email: v("pfEmail").trim(), tenant_car_number: v("pfCar").trim(),
              tax_invoice_requested: reqInv, vat_target: Boolean(t.vat_target) || reqInv,
              tenant_business_number: reqInv ? v("pfBizNo").trim() : "",
              tenant_company_name: reqInv ? v("pfCompName").trim() : "",
              tenant_ceo_name: reqInv ? v("pfCeoName").trim() : "" };
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/prefill`, { method: "POST", body: { role: currentRole, updates } });
        S.activeSession = res.session;
        Bass.updateAppAlert("success", res.message);
      });
    });
  }

  // ───────────── 대면 참여 QR (호출한 쪽 대기 화면) ─────────────
  function renderJoinQr(s, calleeKo) {
    const joinUrl = `${window.location.origin}/rent3_contract/?session=${encodeURIComponent(s.id)}`;
    let svg = "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(joinUrl);
      qr.make();
      svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (_) { svg = ""; }
    const invite = `[${s.building_name} ${s.room_no}호] 스마트 계약에 초대합니다. 아래 링크로 들어와 본인 계정으로 로그인한 뒤 '응답'을 눌러 주세요.\n${joinUrl}\n참여코드 ${s.session_code || ""}`;
    const box = document.createElement("div");
    box.className = "bass-card";
    box.style.cssText = "padding:14px;margin-top:12px;text-align:center;";
    box.innerHTML = `
      <div style="font-weight:800;margin-bottom:6px;">${esc(calleeKo)}님 초대</div>
      <button id="btnCopyInvite" type="button" class="bass-btn bass-btn--primary" style="width:100%;">📋 초대 문자 복사</button>
      <div class="bass-muted" style="font-size:12px;margin:6px 0 10px;">복사해서 상대에게 문자로 보내세요. 옆에 있다면 아래 QR을 찍게 해도 됩니다.</div>
      ${svg ? `<div style="width:170px;max-width:60%;margin:0 auto;background:#fff;padding:6px;border-radius:10px;">${svg}</div>` : ""}
      <div style="margin-top:8px;font-size:13px;">참여코드 <strong style="letter-spacing:2px;">${esc(s.session_code || "")}</strong></div>
      <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">링크·QR·코드만으로는 입장할 수 없습니다. 계약 당사자 계정으로 로그인해야 합니다.</div>`;
    D.elStepPanel.appendChild(box);
    box.querySelector("#btnCopyInvite").addEventListener("click", () => R3.copyText(invite).then((ok) => Bass.updateAppAlert(ok ? "success" : "warning", ok ? "초대 문자를 복사했습니다. 상대에게 붙여넣어 보내세요." : "복사에 실패했습니다.")));
  }

  // ───────────── 2단계: 옵션·시설 점검 + 현장 사진 ─────────────
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        resolve(cv.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("사진을 읽지 못했습니다.")); };
      img.src = url;
    });
  }

  function facilityPhotosHtml(s) {
    const photos = s.facility_photos || [];
    const base = `${Bass.apiBase(APP_ID)}/sessions/${encodeURIComponent(s.id)}/facility-photos`;
    return `<div class="bass-card" style="padding:12px;margin:12px 0;">
      <div style="font-weight:800;">📷 현장 사진 <span class="bass-muted" style="font-weight:400;font-size:12px;">(${photos.length}/12 · 합의 후에는 바꿀 수 없고 퇴실 정산 때 비교 자료가 됩니다)</span></div>
      <input id="facPhotoCaption" class="bass-input" placeholder="사진 설명 (예: 욕실 천장 곰팡이, 싱크대 상판 흠집)" style="margin:8px 0 6px;">
      <input id="facPhotoInput" type="file" accept="image/*" capture="environment" multiple class="bass-input">
      <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">휴대폰에서는 카메라가 바로 열립니다. 사진을 올리거나 지우면 상대방 화면에도 바로 보이고, 양쪽 점검 확인을 다시 받습니다.</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin-top:10px;">
        ${photos.map((p) => `<div style="font-size:12.5px;">
          <a href="#" class="js-open-fac-photo" data-photo-url="${base}/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">
            <img class="js-auth-fac-img" data-photo-url="${base}/${encodeURIComponent(p.id)}" alt="${esc(p.caption || "점검 사진")}" loading="lazy"
                 style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;border:1px solid var(--border);"></a>
          <div>${p.by_role === "lessor" ? "🏢" : "🔑"} ${esc(p.caption || "-")}</div>
          ${p.by_role === currentRole ? `<button class="bass-btn bass-btn--sm js-del-photo" data-pid="${esc(p.id)}" type="button">삭제</button>` : ""}
        </div>`).join("") || `<div class="bass-muted" style="font-size:12.5px;grid-column:1/-1;">아직 올린 사진이 없습니다.</div>`}
      </div>
    </div>`;
  }

  function bindFacilityPhotos(s) {
    const input = document.getElementById("facPhotoInput");
    if (!input) return;
    const tok = Bass.token();
    const hdrs = tok ? { Authorization: "Bearer " + tok } : {};
    document.querySelectorAll(".js-auth-fac-img").forEach(async (img) => {
      const u = img.dataset.photoUrl;
      if (!u) return;
      try {
        const resp = await fetch(u, { headers: hdrs });
        if (!resp.ok) return;
        const blobUrl = URL.createObjectURL(await resp.blob());
        img.src = blobUrl;
        const a = img.closest(".js-open-fac-photo");
        if (a) a.href = blobUrl;
      } catch (_) {}
    });
    const notes = document.getElementById("facNotes");
    if (notes) notes.addEventListener("input", () => { S.pendingFacNotes = notes.value; });
    input.addEventListener("change", async () => {
      const files = Array.from(input.files || []);
      if (!files.length) return;
      const caption = document.getElementById("facPhotoCaption").value.trim();
      input.disabled = true;
      try {
        let last = null;
        for (const f of files) {
          const dataUrl = await shrinkPhoto(f);
          last = await Bass.api(APP_ID, `/sessions/${s.id}/facility-photos`, {
            method: "POST", body: { role: currentRole, photo_data_url: dataUrl, caption } });
        }
        if (last) { S.activeSession = last.session; Bass.updateAppAlert("success", `사진 ${files.length}장을 기록했습니다.`); C.renderWorkspace(); }
      } catch (e) { Bass.showError(e); }
      finally { input.disabled = false; }
    });
    document.querySelectorAll(".js-del-photo").forEach((b) => b.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/facility-photos/${encodeURIComponent(b.dataset.pid)}/delete`, {
          method: "POST", body: { role: currentRole } });
        S.activeSession = res.session;
        C.renderWorkspace();
      });
    }));
  }

  // ───────────── 좌우·상하 스크롤 표준계약서 전문 미리보기 ─────────────
  function estimateExpiryDate(moveIn, months) {
    if (!moveIn || !/^\d{4}-\d{2}-\d{2}$/.test(moveIn)) return "-";
    const parts = moveIn.split("-").map(Number);
    const dt = new Date(parts[0], parts[1] - 1 + Number(months || 12), parts[2] - 1);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function buildStandardContractSheetHtml(s) {
    const t = s.terms || {};
    const ri = S.roomInfo || {};
    const spec = ri.listing_spec || {};
    const isRen = s.mode === "RENEWAL";
    const dep = Number(t.deposit || 0);
    const cdep = Number(t.contract_deposit || 0);
    const bal = Math.max(dep - cdep, 0);
    const months = Number(t.lease_term_months || 12);
    const expiryEst = estimateExpiryDate(t.move_in_date || "", months);
    const areaSqm = Number(ri.area_sqm || 0);
    const areaText = areaSqm > 0 ? `${areaSqm}㎡ (약 ${(areaSqm / 3.3058).toFixed(1)}평)` : "-";
    const floorText = ri.floor ? `${ri.floor}층${ri.total_floors ? ` / 총 ${ri.total_floors}층` : ""}` : "-";
    const opts = s.option_checks || [];
    const optListText = opts.length
      ? opts.map((o) => `${o.checked ? "☑" : "☐"} ${o.item}(${o.quantity}개 · ${o.condition})`).join(", ")
      : ((spec.options && spec.options.length) ? spec.options.join(", ") : "기본 옵션");
    const maintInc = (spec.maintenance_includes && spec.maintenance_includes.length)
      ? spec.maintenance_includes.join(" · ")
      : "별도 약정";
    const facNotes = S.pendingFacNotes !== null ? S.pendingFacNotes : (s.facility_notes || "");
    const photosCount = (s.facility_photos || []).length;
    const todayDot = (() => {
      const now = new Date();
      return `${now.getFullYear()}. ${String(now.getMonth() + 1).padStart(2, "0")}. ${String(now.getDate()).padStart(2, "0")}.`;
    })();
    return `
      <div class="cm-doc-scroll-box" role="region" aria-label="주택임대차 표준계약서 미리보기 (좌우상하 스크롤)">
        <div class="cm-std-sheet">
          <div class="cm-std-sheet__head">
            <div>
              <div class="cm-std-sheet__title">📄 주택임대차 표준계약서 (${isRen ? "연장 재계약" : esc(t.lease_type || "월세")} · Revision v${s.revision})</div>
              <div class="cm-std-sheet__sub">${esc(s.building_address || "")} (${esc(s.building_name)} ${esc(s.room_no)}호)</div>
            </div>
            ${ri.terms_pdf_url ? `<a class="bass-btn bass-btn--sm" href="${esc(ri.terms_pdf_url)}" target="_blank" rel="noopener">📑 매물조건 PDF ↗</a>` : ""}
          </div>
          <table class="cm-std-table">
            <tr>
              <th>목적물 소재지</th>
              <td colspan="3"><strong>${esc(s.building_address || "-")}</strong> (${esc(s.building_name)} ${esc(s.room_no)}호)</td>
            </tr>
            <tr>
              <th>유형 · 층수</th>
              <td>${esc(ri.room_category || "주거용")} · ${esc(floorText)}</td>
              <th>전용면적 · 방향</th>
              <td>${esc(areaText)}${ri.direction ? ` · ${esc(ri.direction)}` : ""}</td>
            </tr>
            <tr>
              <th>보증금</th>
              <td><strong>${fmtWon(dep)}</strong></td>
              <th>계약금(10%) / 잔금</th>
              <td><strong>${fmtWon(cdep)}</strong> / ${fmtWon(bal)}</td>
            </tr>
            <tr>
              <th>월 임차료</th>
              <td><strong>${fmtWon(t.monthly_rent)}</strong> (${esc(t.pay_timing || "후불")})</td>
              <th>관리비 / 퇴실 청소비</th>
              <td><strong>${fmtWon(t.maintenance_fee)}</strong> / ${Number(t.cleaning_fee || 0) > 0 ? fmtWon(t.cleaning_fee) : "약정 없음"}</td>
            </tr>
            <tr>
              <th>임대차 기간</th>
              <td colspan="3"><strong>${esc(t.move_in_date || "-")} ~ ${esc(expiryEst)}</strong> (${months}개월)</td>
            </tr>
            <tr>
              <th>시설 · 설비</th>
              <td colspan="3">케이블 TV: ${esc(spec.cable_tv || "확인")} · 인터넷: ${esc(spec.internet || "확인")} · 엘리베이터: ${esc(spec.elevator || "확인")} · 주차: ${esc(spec.parking || "확인")} · 관리비 포함: ${esc(maintInc)}</td>
            </tr>
            <tr>
              <th>옵션 내역</th>
              <td colspan="3">${esc(optListText)}</td>
            </tr>
            <tr>
              <th>도배상태 등<br>세부내역 메모</th>
              <td colspan="3" id="stdSheetFacNotes">${esc(facNotes || "기록 없음")} <span class="bass-muted">(현장 사진 ${photosCount}장)</span></td>
            </tr>
            <tr>
              <th>임차료 수납 계좌</th>
              <td colspan="3">${acctLabel(s)}</td>
            </tr>
            <tr>
              <th>보증금 환불 계좌</th>
              <td colspan="3">${refundAcctLabel(s)}</td>
            </tr>
            <tr>
              <th>특약사항</th>
              <td colspan="3" style="white-space:pre-line;">${esc(t.special_terms || "-")}</td>
            </tr>
            ${isRen ? `<tr>
              <th>등기부등본 확인<br>(연장 필수)</th>
              <td colspan="3">${s.renewal_registry_checked_at
                ? `<strong style="color:#065f46;">✅ 임차인 최신 등기부등본 열람 · 이상 없음 확인 완료 (${esc(String(s.renewal_registry_checked_at).slice(0, 16).replace("T", " "))})</strong>`
                : `<strong style="color:#b45309;">⏳ 임차인 최신 등기부등본 열람 · 이상 없음 확인 필요</strong>`}</td>
            </tr>` : ""}
            <tr>
              <th>임대인(갑)</th>
              <td><strong>${esc(s.lessor_name || "-")}</strong> (${esc(s.lessor_phone || "-")})</td>
              <th>임차인(을)</th>
              <td><strong>${esc(t.tenant_name || "-")}</strong> (${esc(t.tenant_phone || "-")})</td>
            </tr>
          </table>
          <div class="cm-std-sheet__foot">
            <div><strong>상기 내용에 동의합니다.</strong> &nbsp; (${todayDot})</div>
            <div>
              임대인 <strong>${esc(s.lessor_name || "-")}</strong> (${s.step3_lessor_agreed ? "동의 완료 ✓" : "동의 대기"}${s.lessor_signature ? " · 서명 완료 ✓" : ""})
              &nbsp;|&nbsp;
              임차인 <strong>${esc(t.tenant_name || "-")}</strong> (${s.step3_tenant_agreed ? "동의 완료 ✓" : "동의 대기"}${s.tenant_signature ? " · 서명 완료 ✓" : ""})
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderStep2(s) {
    const opts = s.option_checks || [];
    const myDone = currentRole === "lessor" ? s.step2_lessor_confirmed : s.step2_tenant_locked;
    D.elStepPanel.innerHTML = `
      <h3 style="margin:0 0 6px;">② 표준계약서 내용 확인 · 옵션 및 도배상태 세부내역 메모</h3>
      ${myDone ? `<div class="bass-card" style="padding:10px 12px;margin-bottom:8px;border-color:var(--ok);background:#f0fdf4;font-size:13px;">✅ 내 옵션·도배상태 메모 확인이 완료되었습니다.</div>` : ""}
      ${buildStandardContractSheetHtml(s)}
      <p class="bass-muted" style="font-size:13px;">입실 시 함께 확인한 옵션과 도배·벽지 상태 메모가 표준계약서 세부내역 및 퇴실 정산 비교 원본으로 박제됩니다.</p>
      <div style="margin:12px 0;">
        ${opts.map((o, idx) => `
          <label class="check-row">
            <span><strong>${esc(o.item)}</strong> (${o.quantity}개) — <span class="bass-muted">${esc(o.condition)}</span></span>
            <input type="checkbox" class="opt-chk" data-idx="${idx}" ${o.checked ? "checked" : ""}>
          </label>
        `).join("")}
      </div>
      <div>
        <label class="bass-label">벽지 상태 등 시설 기록사항 메모 (옵션, 도배상태 등 세부내역 메모)</label>
        <input id="facNotes" class="bass-input" placeholder="예: 벽지 오염·찢어짐, 바닥 흠집 등 상태 기록" value="${esc(S.pendingFacNotes !== null ? S.pendingFacNotes : (s.facility_notes || ""))}">
      </div>
      ${facilityPhotosHtml(s)}
      <div class="bass-row" style="margin:12px 0;">
        ${pairDots("시설·옵션 점검 확인", s.step2_lessor_confirmed, s.step2_tenant_locked)}
      </div>
      <button id="btnStep2Confirm" class="bass-btn bass-btn--primary" style="width:100%;" type="button">
        ${currentRole === "lessor" ? "🏢 옵션·도배상태 메모 확인 완료" : "🔑 옵션·도배상태 메모 확인 완료 (표준계약서 동의로 이동)"}
      </button>
    `;
    bindFacilityPhotos(s);
    const facInp = document.getElementById("facNotes");
    if (facInp) {
      facInp.addEventListener("input", () => {
        const cell = document.getElementById("stdSheetFacNotes");
        if (cell) cell.innerHTML = `${esc(facInp.value.trim() || "기록 없음")} <span class="bass-muted">(현장 사진 ${(s.facility_photos || []).length}장)</span>`;
      });
    }
    document.getElementById("btnStep2Confirm").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const updatedOpts = opts.map((o, i) => ({
          ...o,
          checked: document.querySelector(`.opt-chk[data-idx="${i}"]`).checked,
        }));
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/step2`, {
          method: "POST",
          body: {
            role: currentRole,
            option_checks: updatedOpts,
            facility_notes: document.getElementById("facNotes").value.trim(),
          },
        });
        S.pendingFacNotes = null;
        S.activeSession = res.session;
        S.viewStep = S.activeSession.current_step;
        if (S.activeSession.current_step >= 3) {
          S.modalKey = "";
          S.modalForceDoc = true;
        } else if (C.closeStepModal) {
          C.closeStepModal();
        }
        Bass.updateAppAlert("success", res.message);
        C.renderWorkspace();
      });
    });
  }

  // ───────────── 3단계: 계약 조건 및 특약 (표준계약서 검토·동의) ─────────────
  function renderStep3(s) {
    S.reviewedStdContractRev = s.revision;
    const t = s.terms || {};
    const rc = s.mode === "RENEWAL" ? S.renewalContext : null;
    const agreedMine = currentRole === "lessor" ? s.step3_lessor_agreed : s.step3_tenant_agreed;
    const isLessorEdit = currentRole === "lessor" && !adminProxy && s.current_step <= 3;
    const roAttr = isLessorEdit ? "" : "readonly disabled";
    const opts = Array.isArray(s.option_checks) && s.option_checks.length
      ? s.option_checks
      : ((S.roomInfo && Array.isArray(S.roomInfo.option_list)) ? S.roomInfo.option_list.map((o) => ({ item: o.item || o, quantity: o.quantity || 1, condition: o.condition || "정상", checked: true })) : []);
    D.elStepPanel.innerHTML = `
      <h3 style="margin:0 0 6px;">${s.mode === "RENEWAL" ? `③ 비대면 재계약 표준계약서 내용 확인 및 동의 (Revision v${s.revision})` : `③ 표준계약서 내용 확인 및 조건·특약 동의 (Revision v${s.revision})`}</h3>
      ${agreedMine ? `<div class="bass-card" style="padding:10px 12px;margin-bottom:8px;border-color:var(--ok);background:#f0fdf4;font-size:13px;">✅ 나는 표준계약서 내용에 동의했습니다. 상대방이 동의하면 전자서명이 열립니다.</div>` : ""}
      ${buildStandardContractSheetHtml(s)}
      ${s.mode === "RENEWAL" ? (() => {
        const diffTable = (rc && rc.diff && window.R3RenewalDiff)
          ? window.R3RenewalDiff.renderCard(rc.diff, { margin: "8px 0 0" })
          : "";
        return `<div class="call-banner" style="margin:0 0 10px;border-color:var(--primary-2);background:#f0f9ff;color:#0c4a6e;">
          <strong>🔄 비대면 재계약</strong> — 기존 계약 당사자이므로 신분증·1원 계좌인증은 생략되지만, <strong>최신 등기부등본 열람 및 이상 없음 체크 후 재계약 승인 → 전자서명</strong>으로 체결됩니다.
          ${rc ? `<div style="font-size:12px;margin-top:4px;">법정 5% 상한: 보증금 최대 ${fmtWon(rc.max_deposit)} · 월세 최대 ${fmtWon(rc.max_monthly_rent)}</div>` : ""}
          ${diffTable}
        </div>`;
      })() : ""}
      <p class="bass-muted" style="font-size:12.5px;margin:0 0 8px;">${isLessorEdit
        ? "임시 표준계약서(PDF)와 동일한 항목을 여기서 바로 조율·저장할 수 있습니다. 저장하면 임차인 화면에 즉시 반영됩니다."
        : "임대조건은 매물 표준임대조건서(PDF)를 기준으로 임대인이 조율·반영합니다(읽기 전용). 내용을 확인한 뒤 아래 [동의]를 눌러 주세요."}</p>
      ${window.R3TermsForm
        ? window.R3TermsForm.renderCoreTermsGridHtml({ values: t, readOnly: !isLessorEdit, isRenewal: s.mode === "RENEWAL" })
        : `<div class="field-grid" style="margin:8px 0 10px;">
             <div><label class="bass-label">보증금 (원)</label><input id="tDeposit" type="number" class="bass-input term-input" value="${Number(t.deposit || 0)}" ${roAttr}></div>
             <div><label class="bass-label">${s.mode === "RENEWAL" ? "계약금 (재계약 0원)" : "계약금 (보증금 10%)"}</label><input id="tContractDeposit" type="number" class="bass-input term-input" value="${Number(t.contract_deposit || 0)}" ${roAttr}></div>
             <div><label class="bass-label">월세 (원)</label><input id="tMonthlyRent" type="number" class="bass-input term-input" value="${Number(t.monthly_rent || 0)}" ${roAttr}></div>
             <div><label class="bass-label">관리비 (원)</label><input id="tMaintenance" type="number" class="bass-input term-input" value="${Number(t.maintenance_fee || 0)}" ${roAttr}></div>
             <div><label class="bass-label">퇴실 청소비 (원)</label><input id="tCleaning" type="number" class="bass-input term-input" value="${Number(t.cleaning_fee || 0)}" ${roAttr}></div>
             <div><label class="bass-label">입주일</label><input id="tMoveIn" type="date" class="bass-input term-input" value="${esc(t.move_in_date || "")}" ${roAttr}></div>
             <div><label class="bass-label">계약기간 (개월)</label><input id="tTermMonths" type="number" min="1" max="60" class="bass-input term-input" value="${Number(t.lease_term_months || 12)}" ${roAttr}></div>
             <div><label class="bass-label">임대 구분 / 납부 시점</label><select id="tPayTiming" class="bass-select term-input" ${isLessorEdit ? "" : "disabled"}><option value="후불" ${t.pay_timing === "후불" ? "selected" : ""}>월세 후불 (입주월 비과세 · 익월 청구)</option><option value="선불" ${t.pay_timing === "선불" ? "selected" : ""}>월세 선불 (입주월부터 당월 청구)</option></select></div>
           </div>`}
      ${opts.length ? `<details class="bass-card" style="padding:10px 12px;margin:10px 0;">
        <summary style="cursor:pointer;font-weight:800;font-size:13px;">🛋️ 옵션 · 시설설비 상태 (${opts.length}개)${isLessorEdit ? " — 직접 편집" : " — 읽기 전용"}</summary>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
          ${opts.map((o, i) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;font-size:12.5px;">
              <label style="display:flex;align-items:center;gap:6px;margin:0;">
                <input type="checkbox" class="t-opt-cb term-input" data-oi="${i}" ${o.checked !== false ? "checked" : ""} ${isLessorEdit ? "" : "disabled"}>
                <strong>${esc(o.item || "")}</strong>
              </label>
              <input type="text" class="bass-input t-opt-cond term-input" data-oi="${i}" value="${esc(o.condition || "정상")}" style="width:104px;min-height:32px;font-size:12px;" ${roAttr}>
            </div>`).join("")}
        </div>
      </details>` : ""}
      <div class="field-grid" style="margin:12px 0;">
        <div><label class="bass-label">임차인 성명 *</label><input id="tName" class="bass-input term-input" value="${esc(t.tenant_name || "")}"></div>
        <div><label class="bass-label">임차인 연락처 *</label><input id="tPhone" class="bass-input term-input" value="${esc(t.tenant_phone || "")}"></div>
        <div><label class="bass-label">차량 번호 (주차 등록용)</label><input id="tCar" class="bass-input term-input" value="${esc(t.tenant_car_number || "")}" placeholder="예: 12가 3456"></div>
      </div>
      <div class="bass-card" style="padding:10px 12px;margin:10px 0;">
        ${(() => {
          const vm = !t.vat_target ? "none" : (t.vat_separate !== false ? "separate" : "included");
          const dis = isLessorEdit ? "" : "disabled";
          return `<div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🧾 부가세 부과 여부${isLessorEdit ? "" : " (임대인 설정)"}</div>
            <div class="bass-row" style="gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:13px;">
              <label style="cursor:pointer;"><input type="radio" name="tVatMode" value="none" class="term-input" ${vm === "none" ? "checked" : ""} ${dis}> 부가세 없음 (면세)</label>
              <label style="cursor:pointer;"><input type="radio" name="tVatMode" value="separate" class="term-input" ${vm === "separate" ? "checked" : ""} ${dis}> 부가세 10% 별도</label>
              <label style="cursor:pointer;"><input type="radio" name="tVatMode" value="included" class="term-input" ${vm === "included" ? "checked" : ""} ${dis}> 부가세 포함</label>
            </div>`;
        })()}
        <label class="check-row" style="margin-bottom:0;cursor:pointer;">
          <span style="font-size:13px;font-weight:700;">🧾 세입자가 세금계산서 발행을 요청함 (사무실·법인 기숙사 등 모든 호실 가능)</span>
          <input type="checkbox" id="tTaxInvReq" class="term-input" ${(t.tax_invoice_requested || t.tenant_business_number) ? "checked" : ""}>
        </label>
        <div id="tTaxBizWrap" class="field-grid" style="display:${(t.tax_invoice_requested || t.tenant_business_number) ? "grid" : "none"};margin-top:8px;">
          <div><label class="bass-label">사업자등록번호</label><input id="tBizNo" class="bass-input term-input" value="${esc(t.tenant_business_number || "")}" placeholder="예: 214-86-12345"></div>
          <div><label class="bass-label">상호(법인명)</label><input id="tCompName" class="bass-input term-input" value="${esc(t.tenant_company_name || "")}" placeholder="예: (주)시크디자인"></div>
          <div><label class="bass-label">대표자명</label><input id="tCeoName" class="bass-input term-input" value="${esc(t.tenant_ceo_name || "")}" placeholder="예: 홍길동"></div>
          <div><label class="bass-label">세금계산서 수신 이메일</label><input id="tBizEmail" type="email" class="bass-input term-input" value="${esc(t.tenant_email || "")}" placeholder="예: tax@company.co.kr"></div>
        </div>
      </div>
      ${(() => {
        const need = needsGuarantee(s) && (s.tenant_registry || {}).submitted && mortgageExposure(s) > 0;
        if (!need) return "";
        const gs = (s.tenant_registry || {}).guarantee_status;
        const insured = gs === "가입 완료" || gs === "가입 예정";
        const blocked = riskBlock(s);
        return `<div class="call-banner" style="border:2px solid ${blocked ? "var(--err)" : "var(--ok)"};margin:10px 0;">
          <div style="font-weight:800;margin-bottom:4px;">${blocked ? "🛑 선순위 근저당이 있어 이대로는 진행할 수 없습니다" : "✅ 선순위 근저당 위험 조치가 있습니다"}</div>
          <div style="font-size:12.5px;line-height:1.6;margin-bottom:6px;">근저당 채권최고액 ${fmtWon(mortgageExposure(s))} · 보증금 ${fmtWon(t.deposit)} · 보증보험 ${insured ? esc(gs) + (gs === "가입 예정" ? " (거절 시 계약 무효 특약 자동 삽입)" : "") : "미가입(" + esc(gs || "-") + ")"}</div>
          <label class="check-row" style="margin-bottom:0;">
            <span style="font-size:12.5px;"><strong>잔금 시 선순위 근저당 전액 말소 특약</strong>을 넣는다 (임대인이 체크 · 잔금일에 말소가 확인돼야 도어락이 교부됩니다)</span>
            <input type="checkbox" id="tCleanup" class="term-input" ${t.mortgage_cleanup_clause ? "checked" : ""} ${currentRole === "lessor" ? "" : "disabled"}>
          </label>
          ${blocked ? `<div style="font-size:12px;margin-top:6px;">${esc(blocked)} 임차인은 보증보험 가입을 완료하거나, 임대인이 위 특약을 넣어야 합의할 수 있습니다.</div>` : ""}
        </div>`;
      })()}
      <div>
        <label class="bass-label">상호 합의 특약사항${isLessorEdit ? "" : " (읽기 전용)"}</label>
        <textarea id="tSpecial" rows="4" class="bass-input term-input" ${roAttr}>${esc(t.special_terms || "")}</textarea>
      </div>
      <div style="display:none;"><button type="button" class="btn-propose" data-field="deposit"></button><button id="btnReqSpecial" type="button"></button></div>
      <div class="bass-row" style="margin:12px 0;justify-content:space-between;align-items:center;">
        <div class="dotline" style="margin:0;"><span class="dotline__item"><span class="dot ${s.step3_lessor_agreed ? "dot--ok" : "dot--wait"}"></span>임대인${currentRole === "lessor" ? " (나)" : ""}</span><span class="dotline__item"><span class="dot ${s.step3_tenant_agreed ? "dot--ok" : "dot--wait"}"></span>임차인${currentRole === "tenant" ? " (나)" : ""}</span></div>
        <button id="btnSaveTerms" class="bass-btn bass-btn--sm" type="button">${isLessorEdit ? "💾 임대조건 · 옵션 저장" : "💾 인적사항 · 차량 저장"}</button>
      </div>
      ${S.chatSummary.open_count > 0 ? `<div class="call-banner" style="margin:8px 0;"><div style="font-weight:800;margin-bottom:4px;">답하지 않은 제안·수정 요청이 ${S.chatSummary.open_count}건 있습니다</div>${Array.isArray(S.chatSummary.open_items) && S.chatSummary.open_items.length ? `<ul style="margin:4px 0 8px 18px;padding:0;font-size:12.5px;line-height:1.6;">${S.chatSummary.open_items.map((x) => `<li><strong>${esc(x)}</strong></li>`).join("")}</ul>` : ""}<div style="font-size:12.5px;margin-bottom:8px;">채팅에서 위 항목을 처리(수락·거절·철회)해야 최종 동의할 수 있습니다.</div><button id="btnOpenChat3" type="button" class="bass-btn bass-btn--sm bass-btn--primary">💬 채팅 열기</button></div>` : ""}
      ${(s.mode === "RENEWAL" && currentRole === "tenant")
        ? (s.renewal_registry_checked_at
          ? `<div class="bass-card" style="margin:8px 0;padding:10px 12px;border-color:var(--ok);background:#f0fdf4;color:#065f46;font-size:12.5px;">
               ✅ <strong>최신 등기부등본 이상 없음 확인 완료</strong> (${esc(String(s.renewal_registry_checked_at).slice(0, 16).replace("T", " "))}) — 계약서에 자동 기록됩니다.
             </div>`
          : `<div class="bass-card" style="margin:8px 0;padding:12px;border:1.5px solid #f59e0b;background:#fffbeb;font-size:12.5px;line-height:1.6;">
               <div style="font-weight:800;color:#92400e;margin-bottom:4px;">🏛️ 연장 계약 전 최신 등기부등본 열람 · 이상 없음 확인 (필수)</div>
               <div style="color:#78350f;margin-bottom:8px;">
                 근저당·압류·신탁 등으로 <strong>경매 배당 순위가 바뀌는 상황</strong>이면 연장을 중단하고 만기 전출 계획을 세워야 합니다.
               </div>
               <button type="button" id="btnS3RenIros" class="bass-btn bass-btn--sm" style="width:100%;min-height:40px;margin-bottom:8px;">🏛️ 주소 복사 · 법원등기소 열기 ↗</button>
               <label class="check-row" style="margin-bottom:8px;cursor:pointer;">
                 <span style="font-size:12.5px;font-weight:700;">최신 등기부등본을 직접 열람하고 소유자·근저당·압류·경매 순위에 이상 없음을 확인했습니다.</span>
                 <input type="checkbox" id="s3RenRegChk">
               </label>
               <div style="display:flex;flex-direction:column;gap:6px;">
                 <button type="button" id="btnS3RenRegOk" class="bass-btn bass-btn--sm bass-btn--primary" style="width:100%;min-height:40px;">✅ 등기부 이상 없음 확인 저장</button>
                 <button type="button" id="btnS3RenRegStop" class="bass-btn bass-btn--sm" style="width:100%;border-color:#fca5a5;color:#b91c1c;">⛔ 경매 순위 변동·이상 발견 → 연장 중단 및 전출 계획</button>
               </div>
             </div>`)
        : ""}
      <button id="btnAgreeStep3" class="bass-btn bass-btn--primary" style="width:100%;" type="button"${(S.chatSummary.open_count > 0 || (s.mode === "RENEWAL" && currentRole === "tenant" && !s.renewal_registry_checked_at)) ? " disabled" : ""}>
        ${currentRole === "lessor" ? "✅ 임대인은 표준계약서 내용에 동의" : "✅ 임차인은 표준계약서 내용에 동의"} · ${s.mode === "RENEWAL" ? "재계약 승인" : "계약 조건 전체 동의"} (v${s.revision})
      </button>
    `;

    const depInp = document.getElementById("tDeposit");
    const cdepInp = document.getElementById("tContractDeposit");
    if (window.R3TermsForm) {
      window.R3TermsForm.bindDepositAuto10Pct(depInp, cdepInp, isLessorEdit && s.mode !== "RENEWAL");
    } else if (isLessorEdit && depInp && cdepInp && s.mode !== "RENEWAL") {
      depInp.addEventListener("input", () => {
        cdepInp.value = String(Math.floor(Math.max(0, Number(depInp.value || 0)) / 10));
      });
    }

    D.elStepPanel.querySelectorAll(".term-input").forEach((inp) => {
      inp.addEventListener("focus", () => { S.isEditingForm = true; });
      inp.addEventListener("blur", () => { setTimeout(() => { S.isEditingForm = false; }, 400); });
    });

    const chkTaxInv = document.getElementById("tTaxInvReq");
    const tVatVal = () => {
      const el = document.querySelector('input[name="tVatMode"]:checked');
      return el ? el.value : (!t.vat_target ? "none" : (t.vat_separate !== false ? "separate" : "included"));
    };
    const syncTVat = () => {
      const noneEl = document.querySelector('input[name="tVatMode"][value="none"]');
      const sepEl = document.querySelector('input[name="tVatMode"][value="separate"]');
      if (chkTaxInv && chkTaxInv.checked) {
        if (tVatVal() === "none" && sepEl) sepEl.checked = true;
        if (noneEl) noneEl.disabled = true;
      } else if (noneEl && isLessorEdit) {
        noneEl.disabled = false;
      }
      const w = document.getElementById("tTaxBizWrap");
      if (w && chkTaxInv) w.style.display = chkTaxInv.checked ? "grid" : "none";
    };
    if (chkTaxInv) chkTaxInv.addEventListener("change", syncTVat);
    syncTVat();

    const collectUpdates = () => {
      const reqInv = Boolean(document.getElementById("tTaxInvReq") && document.getElementById("tTaxInvReq").checked);
      const mv = tVatVal();
      const base = {
        tenant_name: document.getElementById("tName").value.trim(),
        tenant_phone: document.getElementById("tPhone").value.trim(),
        tenant_car_number: document.getElementById("tCar").value.trim(),
        tax_invoice_requested: reqInv,
        vat_target: isLessorEdit ? (mv !== "none" || reqInv) : (Boolean(t.vat_target) || reqInv),
        tenant_business_number: reqInv ? ((document.getElementById("tBizNo") && document.getElementById("tBizNo").value.trim()) || "") : "",
        tenant_company_name: reqInv ? ((document.getElementById("tCompName") && document.getElementById("tCompName").value.trim()) || "") : "",
        tenant_ceo_name: reqInv ? ((document.getElementById("tCeoName") && document.getElementById("tCeoName").value.trim()) || "") : "",
        tenant_email: reqInv ? ((document.getElementById("tBizEmail") && document.getElementById("tBizEmail").value.trim()) || "") : "",
      };
      if (isLessorEdit) {
        Object.assign(base, {
          vat_separate: mv === "none" ? true : mv === "separate",
          deposit: Number(document.getElementById("tDeposit").value || 0),
          contract_deposit: Number(document.getElementById("tContractDeposit").value || 0),
          monthly_rent: Number(document.getElementById("tMonthlyRent").value || 0),
          maintenance_fee: Number(document.getElementById("tMaintenance").value || 0),
          cleaning_fee: Number(document.getElementById("tCleaning").value || 0),
          move_in_date: document.getElementById("tMoveIn").value.trim(),
          lease_term_months: Number(document.getElementById("tTermMonths").value || 12),
          pay_timing: document.getElementById("tPayTiming").value,
          special_terms: document.getElementById("tSpecial").value,
          ...(document.getElementById("tCleanup") && !document.getElementById("tCleanup").disabled ? { mortgage_cleanup_clause: document.getElementById("tCleanup").checked } : {}),
        });
      }
      return base;
    };

    const collectOptionChecks = () => {
      if (!isLessorEdit || !opts.length) return null;
      return opts.map((o, i) => {
        const cb = D.elStepPanel.querySelector(`.t-opt-cb[data-oi="${i}"]`);
        const cond = D.elStepPanel.querySelector(`.t-opt-cond[data-oi="${i}"]`);
        return { ...o, checked: cb ? cb.checked : true, condition: cond ? (cond.value.trim() || "정상") : (o.condition || "정상") };
      });
    };

    D.elStepPanel.querySelectorAll(".btn-propose").forEach((b) => b.addEventListener("click", () => C.openProposeDialog(s, b.dataset.field)));
    const btnReqSp = document.getElementById("btnReqSpecial");
    if (btnReqSp) btnReqSp.addEventListener("click", () => C.openRequestDialog(s));
    const btnChat3 = document.getElementById("btnOpenChat3");
    if (btnChat3) btnChat3.addEventListener("click", () => C.openChatDrawer());

    // 내가 실제로 고친 항목만 보낸다(고치지 않은 항목까지 보내 상대가 방금 바꾼 값을 되돌리는 일을 막는다).
    const norm = (v) => String(v === undefined || v === null ? "" : v).trim();
    const changedUpdates = () => {
      const ups = collectUpdates();
      const out = {};
      Object.keys(ups).forEach((k) => { if (norm(ups[k]) !== norm((s.terms || {})[k])) out[k] = ups[k]; });
      return out;
    };
    const postTerms = async () => {
      const updates = changedUpdates();
      const optChecks = collectOptionChecks();
      const optChanged = Boolean(optChecks && JSON.stringify(optChecks) !== JSON.stringify(opts));
      if (!Object.keys(updates).length && !optChanged) return { session: S.activeSession, unchanged: true };
      try {
        if (isLessorEdit) {
          return await Bass.api(APP_ID, `/sessions/${s.id}/lessor-terms`, {
            method: "POST",
            body: { role: "lessor", updates, ...(optChanged ? { option_checks: optChecks } : {}), expected_revision: s.revision },
          });
        }
        return await Bass.api(APP_ID, `/sessions/${s.id}/terms`, { method: "POST", body: { role: currentRole, updates, expected_revision: s.revision } });
      } catch (err) {
        if (err && err.status === 409 && /상대방이 계약 조건을 바꿨|최신 계약 조건/.test(err.message || "")) { S.isEditingForm = false; await C.fetchActiveSession(true); }
        throw err;
      }
    };

    document.getElementById("btnSaveTerms").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await postTerms();
        S.activeSession = res.session;
        S.lastRevision = S.activeSession.revision;
        S.isEditingForm = false;
        Bass.updateAppAlert(res.level || "success", res.message);
        C.renderWorkspace();
      });
    });

    document.getElementById("btnAgreeStep3").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const editRes = await postTerms();
        S.activeSession = editRes.session;
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/step3/agree`, {
          method: "POST",
          body: { role: currentRole, expected_revision: S.activeSession.revision },
        });
        S.activeSession = res.session;
        S.lastRevision = S.activeSession.revision;
        S.viewStep = S.activeSession.current_step;
        S.isEditingForm = false;
        if (C.closeStepModal) C.closeStepModal();
        Bass.updateAppAlert("success", res.message);
        C.renderWorkspace();
      });
    });

    const btnS3Iros = document.getElementById("btnS3RenIros");
    if (btnS3Iros) {
      btnS3Iros.addEventListener("click", () => {
        const addr = `${s.building_address || ""} ${s.room_no || ""}호`.trim();
        if (addr && navigator.clipboard) navigator.clipboard.writeText(addr).catch(() => {});
        window.open("https://www.iros.go.kr", "_blank", "noopener");
        Bass.updateAppAlert("info", addr ? `주소(${addr})를 복사했습니다. 등기소에서 열람해 확인하세요.` : "법원 인터넷등기소를 열었습니다.");
      });
    }
    const btnS3Ok = document.getElementById("btnS3RenRegOk");
    if (btnS3Ok) {
      btnS3Ok.addEventListener("click", function () {
        const chk = document.getElementById("s3RenRegChk");
        if (!chk || !chk.checked) {
          Bass.updateAppAlert("warning", "최신 등기부등본 열람 및 이상 없음 확인 체크박스를 선택해 주세요.");
          return;
        }
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/sessions/${s.id}/renewal-registry-check`, {
            method: "POST",
            body: { role: "tenant", ok: true, auction_risk: false },
          });
          S.activeSession = res.session;
          Bass.updateAppAlert("success", res.message);
          C.renderWorkspace();
          renderStep3(S.activeSession);
        });
      });
    }
    const btnS3Stop = document.getElementById("btnS3RenRegStop");
    if (btnS3Stop) {
      btnS3Stop.addEventListener("click", function () {
        if (!window.confirm("신규 근저당·압류 등으로 경매 배당 순위가 바뀌어 연장 계약을 중단하고 만기 전출 계획으로 전환할까요?")) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/sessions/${s.id}/renewal-registry-check`, {
            method: "POST",
            body: { role: "tenant", ok: false, auction_risk: true },
          });
          S.activeSession = res.session;
          if (C.closeStepModal) C.closeStepModal();
          Bass.updateAppAlert("warning", res.message);
          C.renderWorkspace();
        });
      });
    }
  }

  // ───────────── 4단계: 전자서명 ─────────────
  let activeSigPad = null;

  function renderStep4(s) {
    if (activeSigPad) { activeSigPad.destroy(); activeSigPad = null; }
    const mySig = currentRole === "lessor" ? s.lessor_signature : s.tenant_signature;
    const defaultName = currentRole === "lessor" ? s.lessor_name : ((s.terms && s.terms.tenant_name) || "임차인");

    const bv = s.bank_verify || {};
    const okLogin = Boolean(s.lessor_login_verified && s.tenant_login_verified);
    const okMutualId = Boolean(s.lessor_checked_tenant_id && s.tenant_checked_lessor_id);
    const okBank = s.mode === "RENEWAL"
      || s.bank_verify_mode === "NOT_REQUIRED"
      || s.bank_verify_mode === "SKIPPED_MUTUAL"
      || Boolean(bv.to_lessor_verified && bv.to_tenant_verified);
    const okRegistry = Boolean(s.step1_lessor_confirmed && s.step1_tenant_locked);
    const okStep3 = Boolean(s.step3_lessor_agreed && s.step3_tenant_agreed);
    const canSignNow = okLogin && okMutualId && okBank && okRegistry && okStep3;

    D.elStepPanel.innerHTML = `
      <h3 style="margin:0 0 6px;">${s.mode === "RENEWAL" ? "④ 재계약 전자서명 (양측 서명 완료 시 즉시 체결)" : "④ 표준계약서 최종 확인 및 자필 전자서명"}</h3>
      ${buildStandardContractSheetHtml(s)}
      <p class="bass-muted" style="font-size:13px;">
        실물 신분증 확인, 상호 1원 송수금(난수 4자리) 계좌 확인, 등기부등본 확인, 표준계약서 합의가 모두 완료되어야 서명이 날인되며 SHA-256 해시로 봉인됩니다.
      </p>

      <div class="gate-list">
        <div class="gate-item">
          <span>1. 임대인·임차인 각자 로그인 본인인증 완료</span>
          <span class="bass-badge ${okLogin ? "bass-badge--ok" : "bass-badge--warn"}">${okLogin ? "확인 완료 ✓" : "완료 전"}</span>
        </div>
        <div class="gate-item">
          <span>2. 대면 실물 신분증 확인 체크 (임대인 ${s.lessor_checked_tenant_id ? "✓" : "✗"} · 임차인 ${s.tenant_checked_lessor_id ? "✓" : "✗"})</span>
          <span class="bass-badge ${okMutualId ? "bass-badge--ok" : "bass-badge--warn"}">${okMutualId ? "양측 완료 ✓" : "① 신분증 확인 필요"}</span>
        </div>
        <div class="gate-item">
          <span>3. 수납·환불 계좌 등록 및 상호 1원 송수금(난수 4자리) 확인</span>
          <span class="bass-badge ${okBank ? "bass-badge--ok" : "bass-badge--warn"}">${s.mode === "RENEWAL" ? "재계약 생략 ✓" : (s.bank_verify_mode === "SKIPPED_MUTUAL" ? "양측 합의 생략 ✓" : (okBank ? "상호 1원 완료 ✓" : "②~③ 계좌·1원 확인 필요"))}</span>
        </div>
        <div class="gate-item">
          <span>4. 대법원 등기부등본 권리관계 확인 (임대인 신분 재확인)</span>
          <span class="bass-badge ${okRegistry ? "bass-badge--ok" : "bass-badge--warn"}">${okRegistry ? "확인 완료 ✓" : "④ 등기부 확인 필요"}</span>
        </div>
        <div class="gate-item">
          <span>5. 표준계약서 내용(Revision v${s.revision}) 양측 최종 동의</span>
          <span class="bass-badge ${okStep3 ? "bass-badge--ok" : "bass-badge--warn"}">${okStep3 ? "합의 완료 ✓" : "⑤ 계약서 동의 필요"}</span>
        </div>
      </div>

      ${!canSignNow ? `
        <div class="call-banner" style="margin-bottom:12px;">
          <div style="font-weight:800; font-size:13px; margin-bottom:6px;">⚠️ 전자서명 전 필수 확인 항목이 남아 있습니다.</div>
          <div class="bass-row">
            ${!okBank ? `<button type="button" id="btnJumpBank" class="bass-btn bass-btn--sm bass-btn--primary">🏦 ②~③ 계좌 등록·1원 확인하러 가기 →</button>` : ""}
            ${(!okMutualId || !okRegistry) ? `<button type="button" id="btnJumpStep1" class="bass-btn bass-btn--sm">① 신분증 · ④ 등기부등본 확인하러 가기 →</button>` : ""}
            ${!okStep3 ? `<button type="button" id="btnJumpStep3" class="bass-btn bass-btn--sm">⑤ 표준계약서 동의하러 가기 →</button>` : ""}
          </div>
        </div>
      ` : ""}

      <div class="bass-row" style="margin:10px 0;">
        <span class="bass-badge ${s.lessor_signature ? "bass-badge--ok" : "bass-badge--warn"}">임대인 서명: ${s.lessor_signature ? "날인 완료 ✓" : "대기"}</span>
        <span class="bass-badge ${s.tenant_signature ? "bass-badge--ok" : "bass-badge--warn"}">임차인 서명: ${s.tenant_signature ? "날인 완료 ✓" : "대기"}</span>
      </div>
      ${s.integrity_hash ? `<div class="bass-card" style="padding:12px;margin-bottom:12px;font-size:12px;">🔐 <strong>SHA-256 무결성 봉인 해시:</strong> <code>${esc(s.integrity_hash)}</code></div>` : ""}
      ${S.sealedContract && S.sealedContract.chat_digest ? `<div class="bass-card" style="padding:12px;margin-bottom:12px;font-size:12px;">💬 <strong>협상 채팅 기록 ${Number(S.sealedContract.chat_digest_count || 0)}건 해시:</strong> <code>${esc(S.sealedContract.chat_digest)}</code></div>` : ""}

      ${window.R3SigPad.fieldHtml({
        canvasId: "sigCanvas",
        clearBtnId: "btnClearCanvas",
        hintId: "sigCanvasHint",
        canvasClass: "sig-pad",
        label: `${currentRole === "lessor" ? "🏢 임대인(갑)" : "🔑 임차인(을)"} 자필 서명 패드 (손가락·마우스로 직접 서명) *`,
        width: 600,
        height: 130,
        cssHeight: 124,
      })}
      <div class="field-grid" style="margin-top:10px;">
        <div>
          <label class="bass-label">정자 서명 성명 확인</label>
          <input id="sigText" class="bass-input" value="${esc(mySig && !mySig.startsWith("data:") ? mySig : `${defaultName} (자필전자서명)`)}">
        </div>
        <div class="bass-row" style="align-items:flex-end;">
          <button id="btnSubmitSign" class="bass-btn bass-btn--primary" style="flex:1;" type="button" ${!canSignNow ? "disabled" : ""}>
            ✍️ 전자서명 날인 완료
          </button>
        </div>
      </div>
    `;

    const jumpBank = document.getElementById("btnJumpBank");
    if (jumpBank) jumpBank.addEventListener("click", () => {
      if (C.closeStepModal) C.closeStepModal();
      const target = document.getElementById("cgCardOneWon") || document.getElementById("cgCardAccount");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const jump1 = document.getElementById("btnJumpStep1");
    if (jump1) jump1.addEventListener("click", () => { S.viewStep = 1; C.renderWorkspace(); });
    const jump3 = document.getElementById("btnJumpStep3");
    if (jump3) jump3.addEventListener("click", () => { S.viewStep = 3; C.renderWorkspace(); });

    activeSigPad = window.R3SigPad.bind(D.elStepPanel, {
      canvasId: "sigCanvas",
      clearBtnId: "btnClearCanvas",
      hintId: "sigCanvasHint",
      onStroke: () => { S.isEditingForm = true; },
    });

    document.getElementById("btnSubmitSign").addEventListener("click", function () {
      if (!activeSigPad || !activeSigPad.hasStroke()) {
        Bass.updateAppAlert("warning", "자필 서명 패드에 손가락 또는 마우스로 직접 서명해 주세요.");
        return;
      }
      Bass.withLock(this, async () => {
        const sigPayload = activeSigPad.toDataURL();
        const res = await Bass.api(APP_ID, `/sessions/${s.id}/step4/sign`, {
          method: "POST",
          body: { role: currentRole, signature: sigPayload, expected_revision: s.revision },
        });
        S.activeSession = res.session;
        if (res.contract) S.sealedContract = res.contract;
        S.isEditingForm = false;
        S.viewStep = S.activeSession.current_step;
        if (C.closeStepModal) C.closeStepModal();
        Bass.updateAppAlert("success", res.message);
        if (S.activeSession.status === "COMPLETED" && !S.sealedContract) await C.fetchActiveSession(true);
        C.renderWorkspace();
      });
    });
  }

  // ───────────── 5단계: 계약금 확인·체결 및 A4 전자계약서 ─────────────
  function reservedBannerHtml() {
    const ct = S.sealedContract || {};
    if (ct.status !== "SCHEDULED") return "";
    if (ct.renews_contract_id) {
      return `<div class="bass-card" style="padding:12px 14px;margin:12px 0;border-left:4px solid var(--warn);font-size:13px;line-height:1.7;">
      <strong>🔁 연장 재계약이 체결되었습니다</strong><br>
      <strong>${esc(ct.move_in_date || "-")}</strong>(현재 계약 만기일)부터 새 조건으로 청구됩니다. 그날까지는 <strong>현재 계약 조건이 그대로 적용</strong>되며, 그때까지 새 계약은 예약 상태입니다.
    </div>`;
    }
    return `<div class="bass-card" style="padding:12px 14px;margin:12px 0;border-left:4px solid var(--warn);font-size:13px;line-height:1.7;">
      <strong>📅 입주 예약 계약입니다</strong><br>
      현재 입주자가 퇴실 확정되면 입주 계약이 시작됩니다(입주 예정일 <strong>${esc(ct.move_in_date || "-")}</strong>). 월세 청구와 납부 내역은 입주가 시작된 뒤부터 계산됩니다.
      도어락 정보는 입주가 시작되고 임대인이 잔금 입금을 확인한 뒤에 안내됩니다. 예약을 취소하려면 임대인에게 요청해 주세요.
    </div>`;
  }

  function renderStep5(s) {
    const t = s.terms || {};
    const done = s.status === "COMPLETED";
    D.elStepPanel.innerHTML = `
      <h3>⑤ 계약금 입금 확인 & 공동 Data Pool 원장 일괄 생성</h3>
      <p class="bass-muted" style="font-size:13px;">체결이 끝나면 계약·호실·입주자·수납 정보가 한꺼번에 반영됩니다.</p>
      <div class="bass-card" style="padding:14px;margin:12px 0;">
        <div><strong>입금 계좌:</strong> ${acctLabel(s)}</div>
        <div><strong>당일 계약금:</strong> ${fmtWon(t.contract_deposit)} / <strong>보증금 총액:</strong> ${fmtWon(t.deposit)} / <strong>월세+관리비:</strong> ${fmtWon(Number(t.monthly_rent || 0) + Number(t.maintenance_fee || 0))} (${esc(t.pay_timing)})</div>
        ${s.fixed_date_no ? `<div style="margin-top:6px;color:var(--ok);font-weight:700;">📄 계약 접수번호: ${esc(s.fixed_date_no)}<div class="bass-muted" style="font-weight:400;font-size:12px;">이 번호는 이 서비스의 접수번호이며 <strong>법적 확정일자가 아닙니다.</strong> 입주일에 전입신고와 함께 주민센터(또는 등기소)에서 확정일자를 받아야 보증금이 보호됩니다.</div></div>` : ""}
      </div>
      ${done ? `<div class="bass-card" style="padding:12px 14px;margin:12px 0;border-left:4px solid var(--warn);font-size:13px;line-height:1.7;">
        <strong>💰 잔금 안내</strong><br>
        잔금 <strong>${fmtWon(Math.max(Number(t.deposit || 0) - Number(t.contract_deposit || 0), 0))}</strong> (보증금 ${fmtWon(t.deposit)} − 계약금 ${fmtWon(t.contract_deposit)}) ·
        납부일(입주일) <strong>${esc(t.move_in_date || "-")}</strong><br>
        입금 계좌: ${acctLabel(s)}<br>
        <span id="autoPayGuide">${autoPayGuideHtml()}</span><br>
        🔒 <strong>도어락·공동현관 번호는 입주 당일 잔금 입금을 임대인이 확인한 뒤 임차인 마이홈에 공개됩니다.</strong>
      </div>` : ""}
      ${done ? (() => {
        const dep = Number(t.deposit || 0);
        const rent = Number(t.monthly_rent || 0);
        const rtmsReq = dep > 60000000 || rent > 300000;
        return `<div class="bass-card" style="padding:12px 14px;margin:12px 0;border-left:4px solid #2563eb;background:#eff6ff;font-size:13px;line-height:1.68;">
          <strong>🏛️ 주택임대차 계약 신고 · 확정일자 자동 부여 ${rtmsReq ? "(30일 이내 의무 대상)" : "(확정일자 신청 안내)"}</strong><br>
          ${rtmsReq
            ? "보증금 <strong>6,000만 원 초과</strong> 또는 월세 <strong>30만 원 초과</strong> 계약은 체결일로부터 <strong>30일 이내</strong> 신고 대상입니다."
            : "보증금 6,000만 원 이하·월세 30만 원 이하 계약은 의무 대상은 아니지만 확정일자 부여를 위해 온라인으로 신고하실 수 있습니다."}
          <br>✅ <strong>공인중개사 개입 없이</strong> 임대인·임차인 직거래 당사자가 직접(어느 한쪽이 아래 계약서 PDF를 첨부해 <strong>단독 신고</strong> 가능) 부동산거래관리시스템에서 신고하면 <strong>확정일자가 무료로 자동 부여</strong>됩니다.
          <div class="bass-row" style="gap:6px;flex-wrap:wrap;margin-top:8px;">
            <a class="bass-btn bass-btn--sm bass-btn--primary" href="https://rtms.molit.go.kr" target="_blank" rel="noopener">🏛️ 주택임대차신고 (RTMS) 바로가기 ↗</a>
            <a class="bass-btn bass-btn--sm" href="https://www.gov.kr" target="_blank" rel="noopener">🏛️ 정부24 전입신고 ↗</a>
          </div>
        </div>`;
      })() : ""}
      ${done ? reservedBannerHtml() : ""}
      ${done ? C.balRegCardHtml() : ""}
      ${done ? `
        <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
          <button id="btnDownloadStep5Pdf" class="bass-btn bass-btn--primary" type="button">📥 계약서 PDF 다운로드</button>
          <button id="btnPrintStep5Contract" class="bass-btn" type="button">🖨️ A4 인쇄</button>
          <a class="bass-btn" href="/rent3_lessor/">🏢 임대인 수납장부로 이동</a>
          <a class="bass-btn" href="/rent3_tenant/">🔑 임차인 마이홈으로 이동</a>
        </div>
      ` : `
        <div class="field-grid" style="margin-bottom:12px;">
          <div>
            <label class="bass-label">계약금 납부 수단</label>
            <select id="payMethodSel" class="bass-select">
              <option value="TRANSFER">계좌이체 실시간 입금</option>
              <option value="KAKAOPAY">카카오페이 간편송금</option>
              <option value="CARD">신용/체크카드 결제</option>
            </select>
          </div>
        </div>
        ${currentRole === "lessor" ? `<label class="check-row" style="margin-bottom:10px;border-color:var(--warn);">
          <span style="font-size:12.5px;line-height:1.55;">⚠️ <strong>내 은행 앱의 실제 입금 내역</strong>에서 계약금이 들어온 것을 직접 확인했습니다. (임차인이 보여 주는 이체 완료 화면·캡처는 위조될 수 있습니다)</span>
          <input type="checkbox" id="chkOwnAccount"></label>` : ""}
        ${s.tenant_recheck_at ? "" : `<div class="bass-card" style="padding:10px 12px;margin-bottom:10px;font-size:12.5px;border-color:var(--warn);">
          ⏳ 임차인이 체결 직전 등기부 재열람을 확인하면 체결 버튼이 열립니다.</div>`}
        <button id="btnCompleteSeal" class="bass-btn bass-btn--primary" style="width:100%;" type="button" ${s.tenant_recheck_at ? "" : "disabled"}>
          🎉 계약금 입금 확인 & 임대차 계약 최종 체결 봉인
        </button>
      `}
    `;
    const balBtn = document.getElementById("btnBalReg");
    if (balBtn) balBtn.addEventListener("click", () => C.openBalRegModal(s));
    const dlStep5Btn = document.getElementById("btnDownloadStep5Pdf");
    if (dlStep5Btn) dlStep5Btn.addEventListener("click", function () {
      Bass.withLock(this, () => downloadSealedPdf(s, S.sealedContract));
    });
    const printStep5Btn = document.getElementById("btnPrintStep5Contract");
    if (printStep5Btn) printStep5Btn.addEventListener("click", () => printContractPdf(s, S.sealedContract));
    const btn = document.getElementById("btnCompleteSeal");
    if (btn) {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const method = document.getElementById("payMethodSel").value;
          const own = document.getElementById("chkOwnAccount");
          if (!own || !own.checked) { Bass.updateAppAlert("warning", "내 계좌의 실제 입금 내역을 확인했다는 항목에 체크해 주세요."); return; }
          const res = await Bass.api(APP_ID, `/sessions/${s.id}/step5/complete`, {
            method: "POST",
            body: { payment_method: method, own_account_checked: true },
          });
          S.activeSession = res.session;
          S.sealedContract = res.contract;
          Bass.updateAppAlert("success", res.message, "아래 생성된 표준 전자계약서를 인쇄하거나 임대인/임차인 앱에서 즉시 동기화된 장부를 확인하세요.");
          await C.loadSessionList();
          C.renderWorkspace();
        });
      });
    }
  }

  function renderSigCell(sig) {
    if (!sig) return `(미서명)`;
    if (sig.startsWith("data:image")) {
      return `<img src="${sig}" alt="전자서명" style="max-height:48px;vertical-align:middle;">`;
    }
    return `<strong>${esc(sig)}</strong>`;
  }

  function renderSealedPaper() {
    if (!S.activeSession || S.activeSession.status !== "COMPLETED" || !S.sealedContract) {
      D.elSealedView.style.display = "none";
      D.elSealedView.innerHTML = "";
      document.title = DEFAULT_DOC_TITLE;
      return;
    }
    const c = S.sealedContract;
    document.title = contractPdfTitle(S.activeSession, c);
    const regSnap = c.registry_snapshot || {};
    const tdr = regSnap.tenant_direct_registry || {};
    const bSnap = regSnap.bank_verification || {};
    const bankProofText = bSnap.to_lessor_verified && bSnap.to_tenant_verified
      ? `상호 1원 계좌 실명·점유 확인 완료 (수납 ${bSnap.lessor_bank || ""} ${bSnap.lessor_account_last4 || ""} · 환불 ${bSnap.tenant_bank || ""} ${bSnap.tenant_account_last4 || ""})`
      : (bSnap.mode === "SKIPPED_MUTUAL"
        ? `1원 확인 양측 합의 생략 (${bSnap.skip_reason || "대면 실물 신분증 확인 대체"})`
        : "");
    const refundDisplay = (c.tenant_refund_account || S.activeSession.tenant_refund_account || "").trim();
    const verifyUrl = `${window.location.origin}/rent3_contract/verify.html?no=${encodeURIComponent(c.id)}&hash=${c.integrity_hash}`;
    let qrSvg = "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(verifyUrl);
      qr.make();
      qrSvg = qr.createSvgTag({ cellSize: 3, margin: 0, scalable: true });
    } catch (_) { qrSvg = ""; }
    const balAmt = Math.max(Number(c.deposit || 0) - Number(c.contract_deposit || 0), 0);
    const balRelDt = String(c.keys_released_at || "").slice(0, 10).replace(/-/g, ".");
    const balWho = c.keys_released_by ? ` · 확인: ${c.keys_released_by}` : "";
    const balText = c.keys_released === true
      ? `${fmtWon(balAmt)} (${balRelDt ? `${balRelDt} ` : ""}영수함${balWho})`
      : (c.keys_released === false
        ? `${fmtWon(balAmt)} (입주일 ${c.move_in_date || "-"} 지급 예정)`
        : (balAmt > 0 ? `${fmtWon(balAmt)} (영수함)` : "0원"));
    D.elSealedView.style.display = "block";
    D.elSealedView.innerHTML = `
      <div class="no-print" style="margin-top:14px;">
        ${reservedBannerHtml()}
        <div class="bass-card" style="padding:14px;">
          <div style="font-weight:800;margin-bottom:4px;">🎉 계약이 체결되었습니다</div>
          <div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;">
            행정복지센터(주민센터) 확정일자·전입신고 제출용으로 인쇄하거나 PDF로 저장하세요.
            인쇄 창에서 "PDF로 저장"을 고르면 파일로 보관됩니다. 계약서 하단 QR로 언제든 진위를 확인할 수 있습니다.<br>            <strong>잔금을 보내기 전과 입주 당일에도 인터넷등기소에서 한 번 더 열람</strong>하고, 전입신고·확정일자는 입주 당일 바로 받으세요.
          </div>
          <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
            <button id="btnDownloadContractPdf" class="bass-btn bass-btn--primary" style="flex:2;min-width:180px;" type="button">📥 계약서 PDF 다운로드 (${esc(contractPdfTitle(S.activeSession, c))}.pdf)</button>
            <button id="btnPrintContract" class="bass-btn" style="flex:1;min-width:130px;" type="button">🖨️ A4 인쇄</button>
            <button id="btnSealedHome" class="bass-btn" style="flex:1;" type="button">← 홈으로</button>
          </div>
        </div>
      </div>
      <article class="contract-paper">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:10px;margin-bottom:14px;">
          <div>
            <h2 style="margin:0;">표준 부동산 임대차 전자계약서 (${esc(c.lease_type)})</h2>
            <div style="font-size:12px;">계약번호: ${esc(c.id)} · 체결일: ${esc(c.contract_date)}</div>
          </div>
          <div style="border:2px solid #b91c1c;color:#b91c1c;padding:6px 10px;font-weight:800;font-size:12px;text-align:center;">
            계약 접수번호<br>${esc(c.fixed_date_no)}<br><span style="font-size:10px;font-weight:600;">(확정일자 아님)</span>
          </div>
        </div>

        <table style="table-layout:fixed;width:100%;">
          <colgroup><col style="width:18%;"><col style="width:32%;"><col style="width:18%;"><col style="width:32%;"></colgroup>
          <tr><th>목적물 소재지</th><td colspan="3">${esc(S.activeSession.building_address)} (${esc(S.activeSession.building_name)} ${esc(c.room_no)}호)</td></tr>
          <tr><th>보증금</th><td>${fmtWon(c.deposit)}</td><th>계약금(보증금 내)</th><td>${fmtWon(c.contract_deposit)} (영수함)</td></tr>
          <tr><th>잔금(보증금 내)</th><td colspan="3">${esc(balText)}</td></tr>
          <tr><th>월 임차료</th><td>${fmtWon(c.monthly_rent)} (${esc(c.pay_timing)})</td><th>월 관리비 / 부가세</th><td>${fmtWon(c.maintenance_fee)} / ${fmtWon(c.vat)}</td></tr>
          <tr><th>퇴실 청소비</th><td colspan="3">${Number(c.cleaning_fee || 0) > 0 ? `${fmtWon(c.cleaning_fee)} — 퇴실할 때 임차인이 부담하며 전출 정산에서 보증금에서 공제함` : "약정 없음(임차인이 청소비를 부담하지 않음)"}</td></tr>
          <tr><th>임차료 수납 계좌</th><td colspan="3">${acctLabel(S.activeSession)}<br><span style="font-size:11.5px;">임차료·관리비는 매월 납입일(입주일)에 위 계좌로 납부합니다. ${autoPayGuideHtml()}</span></td></tr>
          ${refundDisplay ? `<tr><th>보증금 환불 계좌</th><td colspan="3">${esc(refundDisplay)} (예금주: ${esc(c.tenant_name)})<br><span style="font-size:11.5px;">퇴실 정산 완료 시 보증금 반환은 위 임차인 본인 명의 계좌로 지급합니다.</span></td></tr>` : ""}
          <tr><th>임대차 기간</th><td colspan="3">${esc(c.move_in_date)} ~ ${esc(c.expiry_date)} (${c.lease_term_months}개월)</td></tr>
          <tr><th>본인인증 및 신분증·계좌·등기 확인</th><td colspan="3">양측 로그인 본인인증 완료 · 임대인↔임차인 대면 신분증 대조 확인 완료${bankProofText ? ` · ${esc(bankProofText)}` : ""} · 등기부등본(${esc(regSnap.issue_number || "-")}, 소유자 ${esc(regSnap.owner_name || c.lessor_name)}) 확인 필</td></tr>
          ${tdr.submitted ? `<tr><th>임차인 직접 열람 확인</th><td colspan="3">인터넷등기소 직접 열람 (${esc(tdr.viewed_at || "-")}) · 소유자 ${esc(tdr.owner_name || "-")} · 근저당 채권최고액 ${fmtWon(tdr.mortgage_amount)} · 압류/신탁 ${esc(tdr.seizure_or_trust || "-")}${tdr.guarantee_status ? ` · 보증금 반환보증 ${esc(tdr.guarantee_status)}` : ""}${regSnap.tenant_recheck_at ? ` · 체결 직전 재열람 확인 ${esc(String(regSnap.tenant_recheck_at).slice(0, 16).replace("T", " "))}` : ""}${regSnap.registry_attachment_sha256 ? `<br><span style="font-family:monospace;font-size:10.5px;">첨부 SHA-256 ${esc(regSnap.registry_attachment_sha256)}</span>` : ""}</td></tr>` : ""}
          <tr><th>특약사항</th><td colspan="3" style="white-space:pre-line;">${esc(c.special_terms)}</td></tr>
          <tr><th>임대인(갑) 서명</th><td>${esc(c.lessor_name)} &nbsp; ${renderSigCell(c.lessor_signature)}</td><th>임차인(을) 서명</th><td>${esc(c.tenant_name)} (${esc(c.tenant_phone)}) &nbsp; ${renderSigCell(c.tenant_signature)}</td></tr>
          <tr><th>진위 확인</th><td colspan="3"><div style="display:flex;gap:12px;align-items:center;">${qrSvg ? `<div style="width:92px;height:92px;flex:none;">${qrSvg}</div>` : ""}<div style="font-size:11.5px;line-height:1.5;">QR을 찍거나 아래 주소로 접속하면 이 계약서가 서버 기록과 같은지 확인할 수 있습니다.<br><span style="font-family:monospace;font-size:10px;word-break:break-all;">${esc(verifyUrl)}</span></div></div></td></tr>
          <tr><th>무결성 해시(SHA-256)</th><td colspan="3" style="font-family:monospace;font-size:11px;word-break:break-all;">${esc(c.integrity_hash)}</td></tr>
        </table>
      </article>
    `;
    const dlBtn = document.getElementById("btnDownloadContractPdf");
    if (dlBtn) dlBtn.addEventListener("click", function () {
      Bass.withLock(this, () => downloadSealedPdf(S.activeSession, S.sealedContract));
    });
    document.getElementById("btnPrintContract").addEventListener("click", () => printContractPdf(S.activeSession, S.sealedContract));
    document.getElementById("btnSealedHome").addEventListener("click", () => { document.title = DEFAULT_DOC_TITLE; C.goHome(); });
  }

  Object.assign(C, {
    decoratePanel, renderCallHandshake, renderPrefill, renderJoinQr,
    shrinkPhoto, facilityPhotosHtml, bindFacilityPhotos,
    buildStandardContractSheetHtml, renderStep2, renderStep3, renderStep4,
    reservedBannerHtml, renderStep5, renderSigCell, renderSealedPaper,
    contractPdfTitle, printContractPdf, downloadSealedPdf, viewSealedPdf,
  });
})();
