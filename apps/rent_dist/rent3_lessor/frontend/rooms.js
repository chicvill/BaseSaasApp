/* apps/rent_dist/rent3_lessor/frontend/rooms.js — 매물 등록·홍보 생성기·등기부 확인·건물 정보·가맹 신청·사업자등록증. */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const {
    APP_ID, REG_FRESH_DAYS, CHECK_STYLE, elTabContent, state: S,
    $m, copyText, openModal, closeModal,
  } = L;

  // 대법원 인터넷등기소 열기 및 주소 복사: 공용 모듈 R3RegistryGuide 위임
  function irosUrl() {
    if (window.R3RegistryGuide) return window.R3RegistryGuide.irosUrl();
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      ? "https://m.iros.go.kr"
      : "https://www.iros.go.kr";
  }

  function roomAddressForIros(bldgAddr, roomNo) {
    const base = String(bldgAddr || "").trim();
    const rn = String(roomNo || "").trim();
    if (!base) return "";
    if (!rn) return base;
    const unit = /호$/.test(rn) ? rn : `${rn}호`;
    return `${base} ${unit}`.trim();
  }

  function copyAddressSync(text) {
    if (window.R3RegistryGuide) return window.R3RegistryGuide.copySync(text);
    const t = String(text || "").trim();
    if (!t || !navigator.clipboard || !window.isSecureContext) return Promise.resolve(false);
    return navigator.clipboard.writeText(t).then(() => true, () => false);
  }

  function openIrosWithAddress(addr, label) {
    const cleanAddr = String(addr || "").trim();
    const copied = cleanAddr ? copyAddressSync(cleanAddr) : Promise.resolve(false);
    const w = window.open(irosUrl(), "_blank");
    if (w) { try { w.opener = null; } catch (_) {} }
    copied.then((ok) => {
      const target = label ? `${label} 주소` : "주소";
      if (!cleanAddr) {
        Bass.updateAppAlert(
          "warning",
          "건물 주소가 아직 등록되지 않아 법원등기소만 열었습니다.",
          "더보기 ▸ 건물 정보 수정에서 건물 주소를 입력해 두면 버튼 클릭 시 주소가 자동 복사됩니다."
        );
      } else if (!w) {
        Bass.updateAppAlert(
          "warning",
          ok
            ? `✅ ${target}를 복사했습니다. 새 창이 차단되어 주소창에 iros.go.kr 을 직접 입력해 붙여넣으세요.`
            : "새 창이 차단되었습니다. 주소창에 iros.go.kr 을 직접 입력해 접속하세요.",
          `주소: ${cleanAddr}`
        );
      } else {
        Bass.updateAppAlert(
          "success",
          ok
            ? `✅ ${target} 복사 완료 — 열린 법원등기소 검색창에 붙여넣기 하세요.`
            : "🏛️ 법원등기소를 열었습니다. 아래 주소를 복사해 검색창에 입력하세요.",
          `주소: ${cleanAddr}`
        );
      }
    });
  }

  async function openLessorRegistryDoc(roomId) {
    if (!roomId) return;
    const headers = {};
    const tk = Bass.token();
    if (tk) headers["Authorization"] = "Bearer " + tk;
    const resp = await fetch(`${Bass.apiBase(APP_ID)}/rooms/${encodeURIComponent(roomId)}/registry/doc`, { headers });
    if (!resp.ok) throw new Error("등록된 등기부등본 파일을 불러올 수 없습니다.");
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function openRegistryGuideModal({ bldgAddr = "", roomId = "", roomNo = "", rooms = [], allowUpload = true } = {}) {
    const E = Bass.escapeHtml;
    const cleanBldg = String(bldgAddr || "").trim();
    const roomAddr = roomAddressForIros(cleanBldg, roomNo);
    const defaultMode = roomAddr ? "room" : "building";
    const sorted = (rooms || []).slice().sort((a, b) => String(a.room_no).localeCompare(String(b.room_no), "ko", { numeric: true }));
    const body = openModal("📄 등기부등본 발급 받기 · AI 분석 안내", `
      <div style="font-size:13px;line-height:1.65;">
        <div style="padding:9px 11px;border-radius:10px;background:#fffbeb;border:1px solid #f59e0b;color:#78350f;font-size:12.5px;margin-bottom:10px;">
          <strong>📌 등기부 확인 흐름 안내</strong><br>
          임대인이 올린 등기부등본은 매물 하단 <strong>[📜 등기부 확인]</strong>에서 예비 임차인의 사전 검토용으로 제시됩니다.<br>
          실제 <strong>계약서 작성 전</strong>과 <strong>잔금 처리 시</strong>에는 위·변조 예방을 위해 임차인이 직접 법원등기소에서 재열람·AI 분석합니다.
        </div>

        <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,#f8fafc);margin-bottom:10px;">
          <div style="font-weight:800;margin-bottom:6px;">① 조회 주소 복사 & 대법원 인터넷등기소 열기</div>
          ${cleanBldg && roomNo ? `
            <div class="bass-row" style="gap:6px;flex-wrap:wrap;margin-bottom:6px;">
              <button type="button" id="rgModeRoom" class="bass-btn bass-btn--sm ${defaultMode === "room" ? "bass-btn--primary" : ""}">🚪 ${E(roomNo)}호 주소 (구분등기)</button>
              <button type="button" id="rgModeBldg" class="bass-btn bass-btn--sm ${defaultMode === "building" ? "bass-btn--primary" : ""}">🏢 건물 전체 주소 (다가구·원룸 1회 열람)</button>
            </div>` : ""}
          ${cleanBldg ? `
            <div style="margin-bottom:6px;">
              <input id="rgAddrInp" class="bass-input" style="width:100%;" readonly value="${E(defaultMode === "room" ? roomAddr : cleanBldg)}">
            </div>
            <button type="button" id="rgIrosBtn" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;">🏛️ 주소 복사하고 법원등기소 열기 ↗</button>
          ` : `
            <div class="bass-muted" style="font-size:12.5px;margin-bottom:6px;">건물 주소가 아직 등록되지 않았습니다. 주소를 입력해 두면 버튼 클릭 시 자동 복사됩니다.</div>
            <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
              <button type="button" id="rgEditBldg" class="bass-btn bass-btn--sm" style="min-height:40px;">🏢 건물 주소 입력</button>
              <button type="button" id="rgIrosBtn" class="bass-btn bass-btn--primary" style="min-height:40px;">🏛️ 법원등기소 열기 ↗</button>
            </div>
          `}
          <div id="rgCopyMsg" class="bass-muted" style="font-size:12px;margin-top:6px;">대법원 보안상 외부에서 주소 자동 입력은 불가하므로, 열린 등기소 검색창에 붙여넣기 하세요.</div>
        </div>

        <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border);margin-bottom:10px;">
          <div style="font-weight:800;margin-bottom:6px;">② 등기부등본 발급 · 저장 (700원 열람)</div>
          ${window.R3RegistryGuide
            ? window.R3RegistryGuide.pcPdfStepsHtml({ lessorMode: true }) + window.R3RegistryGuide.summary3GuideHtml()
            : `<ol style="margin:0 0 6px 18px;padding:0;font-size:12.5px;line-height:1.65;">
                 <li>등기소 로그인(비회원 가능) → <strong>부동산 열람 (700원)</strong> 선택 → 복사한 주소 <strong>붙여넣기</strong></li>
                 <li>등기유형은 <strong>현재 유효사항</strong> + <strong>주요 등기사항 요약 포함</strong> 체크 후 결제 (최초 열람 후 1시간 무료 재열람)</li>
                 <li><strong>💻 PC 전용:</strong> 열람 화면 상단 <strong>[인쇄]</strong> → 프린터를 <strong>PDF로 저장</strong>으로 선택해 저장하세요.</li>
               </ol>`}
        </div>

        ${allowUpload && (roomId || sorted.length) ? `
          <div style="padding:10px 12px;border-radius:10px;border:1px solid #93c5fd;background:#eff6ff;">
            <div style="font-weight:800;color:#1e3a8a;margin-bottom:4px;">③ 다운받은 PDF·캡처 사진 올려서 AI 분석하기</div>
            <div style="font-size:11.5px;color:#1d4ed8;line-height:1.5;margin-bottom:6px;">💡 PDF 저장이 익숙하지 않다면 <strong>열람한 화면을 캡처(스크린샷)한 사진</strong>을 올려도 AI가 판독합니다.</div>
            ${!roomId && sorted.length ? `
              <label class="bass-label">적용할 기준 호실</label>
              <select id="rgRoomPick" class="bass-select" style="margin-bottom:8px;">
                ${sorted.map((r) => `<option value="${E(r.id)}">${E(r.room_no)}호</option>`).join("")}
              </select>` : `<div class="bass-muted" style="font-size:12.5px;margin-bottom:6px;">대상 호실: <strong>${E(roomNo)}호</strong></div>`}
            <input type="file" id="rgFile" accept="application/pdf,image/*" class="bass-input" style="margin-bottom:6px;">
            <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin-bottom:8px;cursor:pointer;">
              <input type="checkbox" id="rgConsent" checked> AI 읽기에 동의(파일이 AI 서비스로 전송되어 소유자·근저당·압류를 분석합니다)
            </label>
            <button type="button" id="rgUploadBtn" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;">🤖 올려서 AI 분석하기</button>
          </div>` : ""}
      </div>
    `);

    const addrInp = body.querySelector("#rgAddrInp");
    const msgEl = body.querySelector("#rgCopyMsg");
    let curLabel = defaultMode === "room" ? `${roomNo}호` : "건물";
    const setMode = (mode) => {
      if (!addrInp) return;
      const isRoom = mode === "room" && roomAddr;
      addrInp.value = isRoom ? roomAddr : cleanBldg;
      curLabel = isRoom ? `${roomNo}호` : "건물";
      const bR = body.querySelector("#rgModeRoom"), bB = body.querySelector("#rgModeBldg");
      if (bR) bR.classList.toggle("bass-btn--primary", !!isRoom);
      if (bB) bB.classList.toggle("bass-btn--primary", !isRoom);
    };
    const bR = body.querySelector("#rgModeRoom"), bB = body.querySelector("#rgModeBldg");
    if (bR) bR.addEventListener("click", () => setMode("room"));
    if (bB) bB.addEventListener("click", () => setMode("building"));

    const copyBtn = body.querySelector("#rgCopyBtn");
    if (copyBtn && addrInp) {
      copyBtn.addEventListener("click", () => {
        copyAddressSync(addrInp.value).then((ok) => {
          if (msgEl) msgEl.textContent = ok ? `✅ ${curLabel} 주소(${addrInp.value}) 복사 완료 — 등기소 검색창에 붙여넣기 하세요.` : "자동 복사에 실패했습니다. 위 입력칸 주소를 직접 복사해 주세요.";
        });
      });
    }
    const irosBtn = body.querySelector("#rgIrosBtn");
    if (irosBtn) {
      irosBtn.addEventListener("click", () => {
        const val = addrInp ? addrInp.value : cleanBldg;
        openIrosWithAddress(val, curLabel);
        if (msgEl && val) msgEl.textContent = `✅ ${curLabel} 주소(${val})를 복사하고 법원등기소를 열었습니다.`;
      });
    }
    const editBtn = body.querySelector("#rgEditBldg");
    if (editBtn) {
      editBtn.addEventListener("click", () => { closeModal(); showBuildingModal(); });
    }
    const upBtn = body.querySelector("#rgUploadBtn");
    if (upBtn) {
      upBtn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const targetId = roomId || (body.querySelector("#rgRoomPick") && body.querySelector("#rgRoomPick").value) || "";
          if (!targetId) { Bass.updateAppAlert("warning", "대상 호실을 선택해 주세요."); return; }
          const file = body.querySelector("#rgFile").files[0];
          if (!file) { Bass.updateAppAlert("warning", "등기사항증명서 파일(PDF·사진)을 먼저 골라 주세요."); return; }
          if (file.size > 10 * 1024 * 1024) { Bass.updateAppAlert("warning", "파일은 10MB 이하만 가능합니다."); return; }
          const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
          const res = await Bass.api(APP_ID, `/rooms/${targetId}/registry/read`, {
            method: "POST",
            body: { attachment_data_url: dataUrl, consent: body.querySelector("#rgConsent").checked },
          });
          closeModal();
          Bass.updateAppAlert("success", res.message);
          S.regOpen = true;
          await L.refresh();
          const rc = document.getElementById("regCard");
          if (rc) {
            rc.scrollIntoView({ behavior: "smooth", block: "start" });
          } else if (roomNo) {
            openRoomRegistryModal(roomNo);
          }
        });
      });
    }
  }

  // 사업자등록증 올리기: [📷 촬영하기] · [🖼 사진·PDF 선택]. 사진은 긴 변 2000px JPEG 로 줄여 올린다.
  function bizPickerHtml(p) {
    return `<div class="bass-row" style="gap:8px;flex-wrap:wrap;margin:6px 0;">
        <button type="button" id="${p}Cam" class="bass-btn bass-btn--primary" style="min-height:48px;">📷 촬영하기</button>
        <button type="button" id="${p}Pic" class="bass-btn" style="min-height:48px;">🖼 사진·PDF 선택</button>
      </div>
      <input id="${p}FileCam" type="file" accept="image/*" capture="environment" hidden>
      <input id="${p}File" type="file" accept="image/*,application/pdf" hidden>
      <div id="${p}Prev" class="bass-muted" style="font-size:12.5px;">선택한 파일 없음 — 등록증 전체가 반듯하게 보이도록 밝은 곳에서 찍어 주세요.</div>`;
  }

  function bindBizPicker(p) {
    delete S.bizPicked[p];
    const g = (id) => document.getElementById(p + id);
    const take = (inp) => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024 && !/^image\//.test(file.type)) { Bass.updateAppAlert("warning", "PDF 는 10MB 이하만 가능합니다."); return; }
      S.bizPicked[p] = file;
      const prev = g("Prev");
      if (/^image\//.test(file.type)) {
        prev.innerHTML = `<img alt="선택한 사업자등록증" src="${URL.createObjectURL(file)}" style="max-width:100%;max-height:180px;border-radius:8px;border:1px solid var(--border);display:block;margin-bottom:4px;">${Bass.escapeHtml(file.name || "촬영한 사진")}`;
      } else {
        prev.textContent = "📄 " + file.name;
      }
    };
    g("Cam").addEventListener("click", () => g("FileCam").click());
    g("Pic").addEventListener("click", () => g("File").click());
    g("FileCam").addEventListener("change", (e) => take(e.target));
    g("File").addEventListener("change", (e) => take(e.target));
  }

  async function bizDataUrl(p) {
    const file = S.bizPicked[p];
    if (!file) return "";
    const raw = () => new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || !window.createImageBitmap) return raw();
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/jpeg", 0.85);
    } catch (_) { return raw(); }
  }

  // ── 가맹 신청 패널: 본인인증 → 건물 정보 → 등기부 대조 → 사업자등록증 → 제출 ──
  async function renderApplication(box, f) {
    const data = await Bass.api(APP_ID, `/franchise/application?branch=${encodeURIComponent(S.currentBranch)}`);
    const a = data.application, st = a.steps, idn = a.identity, chk = a.registry.check;
    const biz = a.bizreg || {}, bchk = biz.check, bver = biz.verification;
    const done = (ok) => (ok ? "✅" : "⬜");
    const esc = Bass.escapeHtml;
    box.innerHTML = `
      <div class="bass-card" style="margin-top:10px;border-left:4px solid var(--warn);padding:12px;font-size:13px;line-height:1.6;">
        <strong>${esc(f.label || "")}</strong> — 매물 공개와 직거래 계약은 가맹 승인 후에 가능합니다. 아래 단계를 마치고 제출해 주세요.
        ${f.note ? `<div>사유: ${esc(f.note)}</div>` : ""}
        <div style="margin-top:8px;">
          <div><strong>${done(st.identity)} 1. 휴대폰 본인인증</strong>${idn.verified ? ` — ${esc(idn.name)} · ${esc(idn.phone)} ${idn.fake ? "<span class='bass-badge bass-badge--warn'>시연용 가짜 인증</span>" : ""}` : ""}</div>
          ${idn.verified ? "" : `
          <div class="field-grid" style="margin:6px 0;">
            <input id="fiName" class="bass-input" placeholder="실명">
            <input id="fiPhone" class="bass-input" placeholder="휴대폰 010-0000-0000">
            <input id="fiBirth" class="bass-input" placeholder="생년월일 6자리(650312) 또는 8자리">
          </div>
          <button id="btnIdStart" class="bass-btn bass-btn--sm" type="button">인증번호 받기</button>
          <input id="fiCode" class="bass-input" style="width:140px;display:inline-block;" placeholder="인증번호">
          <button id="btnIdConfirm" class="bass-btn bass-btn--sm bass-btn--primary" type="button">인증 확인</button>`}
        </div>
        <div style="margin-top:8px;">
          <div><strong>${done(st.building)} 2. 건물 정보</strong> — 등기부 소재지와 대조하는 기준입니다 (번지 포함).</div>
          <div class="field-grid" style="margin:6px 0;">
            <input id="fbName" class="bass-input" placeholder="건물명" value="${esc(a.building.building_name)}">
            <input id="fbAddr" class="bass-input" placeholder="실제 주소 (예: 인천 서해구 석남동 507-34)" value="${esc(a.building.address)}">
            <input id="fbValue" type="number" class="bass-input" placeholder="건물 가치(원, 선택)" value="${a.building.property_value || ""}">
          </div>
          <label class="check-row" style="margin:4px 0 6px;">
            <span style="font-size:12.5px;"><strong>🏠 다가구주택 (건물 전체 단일 등기부)</strong> — 체크 시 임차인의 등기부 확인으로 최신화될 때 같은 건물 전 호실에 자동 반영됩니다.</span>
            <input type="checkbox" id="fbMultifamily" ${a.building.is_multifamily ? "checked" : ""}>
          </label>
          <button id="btnBldgSave" class="bass-btn bass-btn--sm" type="button">건물 정보 저장</button>
        </div>
        <div style="margin-top:8px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span><strong>${done(st.registry)} 3. 등기부 대조</strong> — 인터넷등기소에서 받은 PDF·사진을 올리세요.</span>
            <button id="btnFrIros" class="bass-btn bass-btn--sm" type="button">📄 등기부등본 발급 받기</button>
          </div>
          <input id="frFile" type="file" accept="image/*,application/pdf" class="bass-input" ${st.identity ? "" : "disabled"}>
          <label class="check-row" style="margin:4px 0;"><span style="font-size:12px;">등기부 내용이 Google Gemini로 전송되어 자동 대조되는 것에 동의합니다 (미동의 시 관리자가 직접 확인).</span><input type="checkbox" id="frConsent"></label>
          <button id="btnRegUpload" class="bass-btn bass-btn--sm bass-btn--primary" type="button" ${st.identity ? "" : "disabled"}>올리고 대조하기</button>
          ${chk ? `<div style="margin-top:6px;border-left:4px solid ${CHECK_STYLE[chk.level] || "var(--warn)"};padding:6px 10px;background:#f8fafc;color:#1e293b;border-radius:8px;">${esc(chk.message)}${chk.auto_pass ? "" : "<br><span class='bass-muted'>관리자가 원본을 직접 확인한 뒤 결정합니다.</span>"}</div>` : ""}
        </div>
        <div style="margin-top:8px;">
          <div><strong>${done(st.bizreg)} 3-2. 📷 사업자등록증 촬영·제출 (홈택스 확인 후 승인)</strong></div>
          <div class="field-grid" style="margin:6px 0;">
            <input id="fbizNo" class="bass-input" placeholder="사업자등록번호 10자리 (예: 123-45-67890)" value="${esc(biz.business_number || "")}">
            <input id="fbizRep" class="bass-input" placeholder="대표자 성명 (선택)" value="${esc(biz.representative_name || idn.name || "")}">
            <input id="fbizComp" class="bass-input" placeholder="상호 (선택)" value="${esc(biz.company_name || "")}">
            <input id="fbizEmail" class="bass-input" type="email" placeholder="세금계산서 받을 이메일" value="${esc(biz.email || "")}">
            <input id="fbizType" class="bass-input" placeholder="업태 (예: 부동산업)" value="${esc(biz.business_type || "")}">
            <input id="fbizItem" class="bass-input" placeholder="종목 (예: 비주거용 건물 임대업)" value="${esc(biz.business_item || "")}">
          </div>
          ${bizPickerHtml("fbiz")}
          <label class="check-row" style="margin:4px 0;"><span style="font-size:12px;">사업자등록증을 AI로 읽어 사업자번호·대표자를 대조하는 것에 동의합니다.</span><input type="checkbox" id="fbizConsent"></label>
          <button id="btnBizUpload" class="bass-btn bass-btn--sm bass-btn--primary" type="button">📷 사업자등록증 올리고 홈택스 확인 요청</button>
          ${bchk ? `<div style="margin-top:6px;border-left:4px solid ${CHECK_STYLE[bchk.level] || "var(--warn)"};padding:6px 10px;background:#f8fafc;color:#1e293b;border-radius:8px;">${esc(bchk.message)}</div>` : ""}
          ${bver ? `<div style="margin-top:4px;font-size:12.5px;">${bver.verified ? `✅ 홈택스 확인·승인 완료 (${esc(bver.business_number)} · ${esc(bver.hometax_status)})` : `⚠️ 반려됨: ${esc(bver.note || "")}`}</div>` : ""}
        </div>
        <div style="margin-top:10px;">
          <div><strong>${done(st.submitted)} 4. 가맹 신청 제출</strong>${a.applied_at ? ` — ${esc(String(a.applied_at).slice(0, 16).replace("T", " "))} 접수, 심사 대기 중` : ""}</div>
          <button id="btnApply" class="bass-btn bass-btn--primary" type="button" ${a.ready_to_submit ? "" : "disabled"} style="margin-top:4px;">${a.applied_at ? "다시 제출" : "가맹 신청 제출"}</button>
        </div>
        <div class="bass-muted" style="font-size:12px;margin-top:6px;">호실 ${f.room_count}/${f.room_limit}실 등록 · 호실 정보는 승인 전에도 미리 준비할 수 있습니다.</div>
      </div>`;
    const $q = (id) => document.getElementById(id);
    const who = () => ({ branch: S.currentBranch, name: $q("fiName").value.trim(), phone: $q("fiPhone").value.trim(), birth: $q("fiBirth").value.trim() });
    const act = (id, fn, rerender = true) => {
      const el = $q(id);
      if (el) el.addEventListener("click", function () { Bass.withLock(this, async () => { await fn(); if (rerender) await renderFranchiseBanner(); }); });
    };
    act("btnIdStart", async () => {
      const r = await Bass.api(APP_ID, "/franchise/identity/start", { method: "POST", body: who() });
      Bass.updateAppAlert("success", r.message, r.hint || "");
    }, false);
    act("btnIdConfirm", async () => {
      const r = await Bass.api(APP_ID, "/franchise/identity/confirm", { method: "POST", body: { ...who(), code: $q("fiCode").value.trim() } });
      Bass.updateAppAlert("success", r.message);
    });
    act("btnBldgSave", async () => {
      const r = await Bass.api(APP_ID, "/franchise/building", { method: "POST", body: {
        branch: S.currentBranch, building_name: $q("fbName").value.trim(), address: $q("fbAddr").value.trim(), property_value: Number($q("fbValue").value || 0),
        is_multifamily: Boolean($q("fbMultifamily") && $q("fbMultifamily").checked) } });
      Bass.updateAppAlert("success", r.message);
    });
    const frIros = $q("btnFrIros");
    if (frIros) frIros.addEventListener("click", () => {
      const addr = ($q("fbAddr") && $q("fbAddr").value.trim()) || (a.building && a.building.address) || "";
      openRegistryGuideModal({ bldgAddr: addr, allowUpload: false });
    });
    act("btnRegUpload", async () => {
      const file = $q("frFile").files[0];
      if (!file) { Bass.updateAppAlert("warning", "등기부 파일(PDF·캡처)을 먼저 골라 주세요."); return; }
      if (file.size > 10 * 1024 * 1024) { Bass.updateAppAlert("warning", "파일은 10MB 이하만 가능합니다."); return; }
      const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
      const r = await Bass.api(APP_ID, "/franchise/registry", { method: "POST", body: { branch: S.currentBranch, attachment_data_url: dataUrl, consent: $q("frConsent").checked } });
      Bass.updateAppAlert(r.level === "success" ? "success" : "warning", r.message);
    });
    bindBizPicker("fbiz");
    act("btnBizUpload", async () => {
      const dataUrl = await bizDataUrl("fbiz");
      if (!dataUrl) { Bass.updateAppAlert("warning", "사업자등록증 사진(또는 PDF)을 먼저 촬영하거나 골라 주세요."); return; }
      const r = await Bass.api(APP_ID, "/franchise/bizreg", {
        method: "POST",
        body: {
          branch: S.currentBranch,
          attachment_data_url: dataUrl,
          business_number: $q("fbizNo").value.trim(),
          representative_name: $q("fbizRep").value.trim(),
          company_name: $q("fbizComp").value.trim(),
          email: $q("fbizEmail").value.trim(), business_type: $q("fbizType").value.trim(), business_item: $q("fbizItem").value.trim(),
          consent: $q("fbizConsent").checked,
        },
      });
      Bass.updateAppAlert(r.level === "success" ? "success" : "warning", r.message);
    });
    act("btnApply", async () => {
      const r = await Bass.api(APP_ID, "/franchise/submit", { method: "POST", body: { branch: S.currentBranch } });
      Bass.updateAppAlert("success", r.message);
    });
  }

  async function renderFranchiseBanner() {
    const box = document.getElementById("franchiseBanner");
    if (!box) return;
    try {
      const st = await Bass.api(APP_ID, `/status?branch=${encodeURIComponent(S.currentBranch)}`);
      const f = st.franchise || {};
      if (f.open) { box.innerHTML = ""; return; }
      if (f.status === "PENDING_APPROVAL" || f.status === "REJECTED") { await renderApplication(box, f); return; }
      const msg = {
        PENDING_APPROVAL: "가맹 심사 중입니다. 승인되기 전에는 호실 정보를 미리 준비할 수 있고, 매물 공개와 직거래 계약은 승인 후에 가능합니다.",
        SUSPENDED: "이용이 정지되었습니다. 매물이 모두 비공개로 바뀌었고 새 계약을 시작할 수 없습니다.",
        REJECTED: "가맹 심사가 반려되었습니다.",
      }[f.status] || "가맹 승인 후에 매물을 공개할 수 있습니다.";
      box.innerHTML = `<div class="bass-card" style="margin-top:10px;border-left:4px solid var(--warn);padding:10px 12px;font-size:13px;line-height:1.6;">
        <strong>${Bass.escapeHtml(f.label || "")}</strong> — ${msg}${f.note ? `<br>사유: ${Bass.escapeHtml(f.note)}` : ""}
        <br><span class="bass-muted">호실 ${f.room_count}/${f.room_limit}실 등록</span></div>`;
    } catch (_) { box.innerHTML = ""; }
  }

  // 📢 멀티채널 원클릭 홍보 생성기
  async function showPromoModal(roomId, roomNo) {
    const E = Bass.escapeHtml;
    try {
      const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(roomId)}/promo`);
      const promo = res.promo;
      const channels = promo.channels || {};
      const channelKeys = Object.keys(channels);
      let curKey = "daangn";

      const body = openModal(`📢 ${E(roomNo)}호 멀티채널 원클릭 홍보 생성기`, `
        <div style="font-size:13.5px;color:var(--muted);margin-bottom:12px;line-height:1.6;">
          원클릭으로 <strong>당근마켓, 네이버 피터팬, 에브리타임, 네이버 블로그, 카톡</strong> 맞춤형 홍보글과 안심 직거래 링크를 복사하여 공실을 빠르게 채우세요!
        </div>
        <div class="promo-tabs" style="display:flex;gap:6px;overflow-x:auto;padding-bottom:8px;border-bottom:1px solid var(--border);margin-bottom:12px;">
          ${channelKeys.map((k) => `
            <button type="button" class="bass-btn bass-btn--sm promo-tab-btn ${k === curKey ? "bass-btn--primary" : ""}" data-ch="${k}" style="min-height:36px;white-space:nowrap;padding:4px 10px;font-size:13px;">
              ${E(channels[k].icon)} ${E(channels[k].name)}
            </button>
          `).join("")}
        </div>
        <div id="promoContentWrap">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-weight:600;font-size:13.5px;" id="promoChannelTitle"></span>
            <span class="bass-badge bass-badge--info" style="font-size:12px;">내용 직접 수정 가능</span>
          </div>
          <textarea id="promoTextarea" class="bass-input" rows="12" style="width:100%;font-size:13px;line-height:1.6;font-family:inherit;padding:10px;border-radius:8px;resize:vertical;"></textarea>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;justify-content:flex-end;">
            <button type="button" id="btnOpenTermsPdfPromo" class="bass-btn bass-btn--sm" style="min-height:40px;">📄 표준 임대조건서 PDF 보기</button>
            <button type="button" id="btnCopyLinkOnly" class="bass-btn bass-btn--sm" style="min-height:40px;">🔗 안심 링크만 복사</button>
            <button type="button" id="btnOpenDaangnApp" class="bass-btn bass-btn--sm" style="min-height:40px;background:hsla(28,95%,55%,.15);border-color:hsla(28,95%,50%,.4);display:none;">🥕 당근 앱 열기</button>
            <button type="button" id="btnCopyAllPromo" class="bass-btn bass-btn--sm bass-btn--primary" style="min-height:40px;font-weight:600;">📋 홍보글 전체 복사</button>
          </div>
        </div>
      `);

      function updateChannelView(k) {
        curKey = k;
        body.querySelectorAll(".promo-tab-btn").forEach((b) => {
          b.classList.toggle("bass-btn--primary", b.dataset.ch === k);
        });
        const ch = channels[k] || {};
        const titleEl = body.querySelector("#promoChannelTitle");
        const areaEl = body.querySelector("#promoTextarea");
        const daangnBtn = body.querySelector("#btnOpenDaangnApp");
        if (titleEl) titleEl.textContent = `${ch.icon || ""} ${ch.name || ""} 맞춤형 서식`;
        if (areaEl) areaEl.value = ch.content || "";
        if (daangnBtn) daangnBtn.style.display = k === "daangn" ? "inline-flex" : "none";
      }

      body.querySelectorAll(".promo-tab-btn").forEach((b) => {
        b.addEventListener("click", () => updateChannelView(b.dataset.ch));
      });

      body.querySelector("#btnCopyAllPromo").addEventListener("click", async () => {
        const text = body.querySelector("#promoTextarea").value;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = body.querySelector("#promoTextarea");
            ta.select();
            document.execCommand("copy");
          }
          const chName = (channels[curKey] && channels[curKey].name) || "홍보글";
          Bass.updateAppAlert("success", `${chName} 홍보글이 클립보드에 복사되었습니다! 원하는 앱이나 웹사이트에 붙여넣으세요.`);
        } catch (_) {
          copyText(text);
          Bass.updateAppAlert("success", "클립보드에 복사되었습니다.");
        }
      });

      body.querySelector("#btnOpenTermsPdfPromo").addEventListener("click", () => {
        openLessorTermsPdf(roomId).catch(Bass.showError);
      });

      body.querySelector("#btnCopyLinkOnly").addEventListener("click", async () => {
        const link = (channels[curKey] && channels[curKey].link) || `https://${window.location.host}/rent3/?room=${encodeURIComponent(roomId)}`;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(link);
          } else {
            copyText(link);
          }
          Bass.updateAppAlert("success", "안심 직거래 링크가 복사되었습니다!");
        } catch (_) {
          window.prompt("아래 링크를 복사하세요:", link);
        }
      });

      body.querySelector("#btnOpenDaangnApp").addEventListener("click", () => {
        const scheme = "karrot://";
        const t0 = Date.now();
        window.location.href = scheme;
        setTimeout(() => {
          if (Date.now() - t0 < 1500) window.open("https://www.daangn.com", "_blank");
        }, 1000);
      });

      updateChannelView("daangn");
    } catch (err) {
      Bass.showError(err);
    }
  }

  // 더보기 ▸ 건물 정보 수정 (① 기본·부동산종류 / ② 건물주·세무서 사업자 / ③ 지자체 등록임대 / ④ 과세호실·공용정보)
  function showBuildingModal() {
    const E = Bass.escapeHtml;
    const b = (S.dash && S.dash.building) || {};
    const lsr = (S.dash && S.dash.lessor) || {};
    const rooms = (S.dash && S.dash.rooms) || [];
    const sortedRoomNos = rooms
      .map((r) => String(r.room_no || "").trim())
      .filter(Boolean)
      .sort((a, c) => a.localeCompare(c, "ko", { numeric: true }));

    const cleanTok = (v) => String(v || "").replace(/["'`\[\]\s]|호$/g, "").trim();
    const vatArr = (b.vat_rooms || []).map(cleanTok).filter(Boolean);
    const vatStr = vatArr.join(", ");
    const incStr = (b.income_tax_rooms || []).join(", ");
    const regRoomsStr = (b.registered_rental_rooms || []).join(", ");
    const isReg = Boolean(b.is_registered_rental);
    const regType = String(b.rental_reg_type || "SHORT_6Y");
    const grRegions = (S.dash && S.dash.guarantee_regions) || [];
    const regRegion = String(b.rental_region || "");
    const regBoki = String(b.rental_boki_registered || "");

    const inferredBldgType = (() => {
      if (b.building_type) return String(b.building_type).toUpperCase();
      if (b.is_multifamily) return "MULTIFAMILY";
      if (vatArr.length && sortedRoomNos.length > vatArr.length) return "MIXED";
      if (vatArr.length && vatArr.length === sortedRoomNos.length) return "COMMERCIAL";
      return "ROW_VILLA";
    })();
    const inferredTaxpayer = (() => {
      if (b.taxpayer_type) return String(b.taxpayer_type).toUpperCase();
      const comp = String(b.biz_company_name || "");
      if (/(\(주\)|주식회사|㈜|유한회사)/.test(comp)) return "CORPORATION";
      if (vatArr.length > 0) return "INDIVIDUAL_TAXABLE";
      if (lsr.business_number) return "INDIVIDUAL_EXEMPT";
      return "UNREGISTERED";
    })();

    const BLDG_TYPE_OPTS = [
      ["MIXED", "상가주택 · 복합건물 (근생 + 주택)"],
      ["MULTIFAMILY", "다가구주택 (건물 전체 단일등기)"],
      ["DETACHED", "단독주택 (단일등기)"],
      ["ROW_VILLA", "다세대 · 연립주택 (빌라 · 구분등기)"],
      ["APARTMENT", "아파트 (구분등기)"],
      ["OFFICETEL", "오피스텔 (구분등기)"],
      ["COMMERCIAL", "상가 · 사무실 (근린생활시설)"],
    ];
    const TAXPAYER_OPTS = [
      ["UNREGISTERED", "개인 (사업자 미등록)", "비사업자"],
      ["INDIVIDUAL_EXEMPT", "개인 면세사업자", "세무서 주택임대사업자 등록 (2월 현황신고)"],
      ["INDIVIDUAL_TAXABLE", "개인 과세·겸영사업자", "일반·간이 (상가·사무실 포함, 부가세·종소세)"],
      ["CORPORATION", "법인 임대사업자", "법인세·부가세 · 법인 임대 관리 연동"],
      ["NONPROFIT_CLAN", "종중 · 종교단체 · 비영리법인", "고유번호증 수익사업 · 고유목적사업 회계 분리"],
    ];

    const secStyle = "margin-top:10px;padding:12px;border-radius:12px;border:1px solid #cbd5e1;background:#ffffff;";
    const secHeadStyle = "font-size:13.5px;font-weight:800;color:#0f172a;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;";
    const adminLocked = !L.ME_ADMIN;
    const dis = adminLocked ? "disabled" : "";
    const lockedBadge = adminLocked ? `<span class="bass-badge" style="font-size:11.5px;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;">관리인 협의 항목</span>` : "";

    openModal("🏢 건물 정보 통합 관리", `
      ${adminLocked ? `
      <div id="bdAdminConsultNotice" style="margin-bottom:10px;padding:11px 13px;border-radius:12px;border:1.5px solid #93c5fd;background:#eff6ff;color:#1e3a8a;font-size:12.5px;line-height:1.65;">
        <strong>ℹ️ 안내 — 비활성화(회색) 항목은 관리인과 협의 후 변경합니다</strong><br>
        건물 기본정보 · 소유자 성명 · <strong>임대료 수납 계좌</strong> · 사업자 유형/번호 · 지자체 등록임대 · <strong>과세 대상 호실(부가세·소득세)</strong> · 확장 임대 유형은 등기부·홈택스·세무 기준과 연동되어 비활성화되어 있습니다.<br>
        변경이 필요하시면 관리인과 협의해 주세요. (연락처 · 이메일 · 업무 모듈 · 공동현관/도어락/Wi-Fi는 직접 수정할 수 있습니다.)
        <div style="margin-top:8px;">
          <button id="bdConsultAdminBtn" type="button" class="bass-btn bass-btn--sm bass-btn--primary" style="min-height:40px;">💬 관리인과 협의하기 (채팅 열기)</button>
        </div>
      </div>` : ""}
      <div style="${secStyle}margin-top:0;">
        <div style="${secHeadStyle}"><span>① 건물 기본 · 부동산 종류</span>${lockedBadge}</div>
        <div class="r3-grid">
          <label class="r3-fld">건물 이름 *<input id="bdName" class="bass-input" value="${E(b.building_name || "")}" placeholder="예: 시크빌" ${dis}></label>
          <label class="r3-fld">부동산 종류
            <select id="bdBuildingType" class="bass-select" ${dis}>
              ${BLDG_TYPE_OPTS.map(([code, lbl]) => `<option value="${code}" ${inferredBldgType === code ? "selected" : ""}>${E(lbl)}</option>`).join("")}
            </select>
          </label>
        </div>
        <label class="r3-fld" style="margin-top:8px;">소재지 주소<input id="bdAddr" class="bass-input" value="${E(b.address || "")}" placeholder="예: 인천광역시 서구 ..." ${dis}></label>
        <label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding:8px 10px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;cursor:${adminLocked ? "not-allowed" : "pointer"};opacity:${adminLocked ? "0.72" : "1"};font-size:12.5px;line-height:1.5;">
          <input id="bdMultifamily" type="checkbox" ${b.is_multifamily ? "checked" : ""} ${dis} style="margin-top:2px;width:17px;height:17px;flex:none;">
          <span>
            <strong>🏠 단일 등기부 건물 (다가구·단독 등)</strong>
            <span id="bdMfModeHint" class="bass-muted" style="margin-left:4px;"></span><br>
            <small class="bass-muted">체크 시 한 호실의 등기부가 최신화되면 건물 전체 호실에 자동 반영되며 매물 상세에도 다가구(단일등기)로 표시됩니다.</small>
          </span>
        </label>
      </div>

      <div style="${secStyle}">
        <div style="${secHeadStyle}">
          <span>② 건물주(임대인) · 세무서 사업자 구분</span>
          <button id="bdOpenBizReg" type="button" class="bass-btn bass-btn--sm" style="font-size:12px;">📷 사업자등록증 촬영·확인</button>
        </div>
        <div class="r3-grid">
          <label class="r3-fld">건물주(임대인) 성명<input id="bdOwnerName" class="bass-input" value="${E(lsr.name || "")}" placeholder="예: 홍길동" ${dis}></label>
          <label class="r3-fld">연락처<input id="bdOwnerPhone" class="bass-input" type="tel" value="${E(lsr.phone || "")}" placeholder="010-0000-0000"></label>
          <label class="r3-fld">임대료 수납 계좌 ${adminLocked ? "<small class='bass-muted'>(관리인 협의)</small>" : ""}<input id="bdOwnerAccount" class="bass-input" value="${E(lsr.account_number || "")}" placeholder="예: 국민 123-45-678901" ${dis}></label>
          <label class="r3-fld">이메일 (세금계산서·안내)<input id="bdOwnerEmail" class="bass-input" type="email" value="${E(lsr.email || "")}" placeholder="example@domain.com"></label>
        </div>
        <div style="margin-top:10px;padding-top:8px;border-top:1px dashed #e2e8f0;${adminLocked ? "opacity:.72;" : ""}">
          <div style="font-size:12.5px;font-weight:800;color:#334155;margin-bottom:6px;">세무서 사업자 유형 (택 1) ${lockedBadge}</div>
          <div style="display:grid;gap:5px;">
            ${TAXPAYER_OPTS.map(([code, lbl, sub]) => `
              <label style="display:flex;align-items:flex-start;gap:7px;padding:6px 9px;border-radius:8px;border:1px solid #e2e8f0;background:#f8fafc;cursor:${adminLocked ? "not-allowed" : "pointer"};font-size:12.5px;line-height:1.4;">
                <input type="radio" name="bdTaxpayerType" value="${code}" ${inferredTaxpayer === code ? "checked" : ""} ${dis} style="margin-top:2px;flex:none;">
                <span><strong>${E(lbl)}</strong> <span class="bass-muted">· ${E(sub)}</span></span>
              </label>`).join("")}
          </div>
        </div>
        <div id="bdCorpRoles" style="display:none;margin-top:8px;padding:10px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;font-size:13px;${adminLocked ? "opacity:.72;" : ""}">
          <strong>법인 구성원 (있는 사람을 체크)</strong>
          <div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px;">
            <label style="min-height:40px;display:flex;align-items:center;gap:6px;"><input type="checkbox" checked disabled>임대인(건물주)</label>
            ${["대표", "임원", "경리", "현장 관리인", "세무사"].map((role) => `<label style="min-height:40px;display:flex;align-items:center;gap:6px;"><input type="checkbox" class="bd-corp-role" value="${role}" ${role === "대표" ? "checked disabled" : ((b.corp_roles || []).includes(role) ? "checked" : "")} ${adminLocked && role !== "대표" ? "disabled" : ""}>${role}</label>`).join("")}
          </div>
          <small class="bass-muted">체크한 역할로 결재 단계를 정하고, 법인 화면에서는 체크한 역할의 계정만 만들 수 있습니다. 임대인 계정은 이 중 한 역할에 연결합니다.</small>
        </div>
        <div id="bdCorpNotice" style="display:${inferredTaxpayer === "CORPORATION" ? "block" : "none"};margin-top:8px;padding:8px 10px;border-radius:8px;background:#eef2ff;border:1px solid #a5b4fc;color:#3730a3;font-size:12.5px;">
          🏢 <strong>법인 임대사업자</strong>로 설정되어 있습니다. 퀵 메뉴의 <strong>[🏢 법인 임대 관리 (/rent3_corp/)]</strong>에서 법인 세무·결산·임원 보수 기능을 함께 이용할 수 있습니다.
        </div>
        <div id="bdBizDetailWrap" class="r3-grid" style="display:${inferredTaxpayer === "UNREGISTERED" ? "none" : "grid"};margin-top:8px;">
          <label class="r3-fld">사업자등록번호<input id="bdBizNo" class="bass-input" value="${E(lsr.business_number || "")}" placeholder="예: 123-45-67890" ${dis}></label>
          <label class="r3-fld">상호 / 법인명<input id="bdBizComp" class="bass-input" value="${E(b.biz_company_name || "")}" placeholder="미입력 시 건물명 사용" ${dis}></label>
          <label class="r3-fld">업태<input id="bdBizType" class="bass-input" value="${E(b.biz_type || "부동산업")}" placeholder="예: 부동산업" ${dis}></label>
          <label class="r3-fld">종목<input id="bdBizItem" class="bass-input" value="${E(b.biz_item || "비주거용 건물 임대업")}" placeholder="예: 비주거용 건물 임대업" ${dis}></label>
        </div>
      </div>

      <div style="margin-top:10px;padding:12px;border-radius:12px;border:1.5px solid #93c5fd;background:#eff6ff;${adminLocked ? "opacity:.78;" : ""}">
        <div style="${secHeadStyle}color:#1e3a8a;"><span>③ 지자체 등록 주택임대사업자 (렌트홈 · 민간임대주택)</span>${lockedBadge}</div>
        <label style="display:flex;align-items:flex-start;gap:8px;cursor:${adminLocked ? "not-allowed" : "pointer"};font-size:13px;line-height:1.5;color:#1e3a8a;">
          <input id="bdRegRental" type="checkbox" ${isReg ? "checked" : ""} ${dis} style="margin-top:3px;width:18px;height:18px;flex:none;">
          <span>
            <strong>🏛️ 지자체(렌트홈) 등록 민간임대주택 사업자 해당</strong><br>
            <small style="color:#334155;">※ 세무서 주택임대등록과 별개입니다. 체크 시 <strong>5% 인상 상한 자동 검증 · 3개월 렌트홈 신고 D-Day · 보증보험/미가입동의 · 별지 제24호 표준계약서</strong>가 활성화됩니다.</small>
          </span>
        </label>
        <div id="bdRegRentalBox" style="display:${isReg ? "grid" : "none"};gap:8px;margin-top:10px;padding-top:10px;border-top:1px dashed #93c5fd;">
          <div class="r3-grid">
            <label class="r3-fld">임대 등록 유형
              <select id="bdRegType" class="bass-select" ${dis}>
                <option value="SHORT_6Y" ${regType === "SHORT_6Y" ? "selected" : ""}>6년 단기 민간임대 (비아파트)</option>
                <option value="LONG_10Y" ${regType === "LONG_10Y" ? "selected" : ""}>10년 장기 일반민간임대</option>
              </select>
            </label>
            <label class="r3-fld">지자체 임대사업자 등록번호
              <input id="bdRegNumber" class="bass-input" value="${E(b.rental_reg_number || "")}" placeholder="예: 제2026-인천서구-0123호" ${dis}>
            </label>
            <label class="r3-fld">임대의무기간 시작일
              <input id="bdRegStart" class="bass-input" type="date" value="${E(b.rental_obligation_start || "")}" ${dis}>
            </label>
            <label class="r3-fld">임대의무기간 만료일
              <input id="bdRegEnd" class="bass-input" type="date" value="${E(b.rental_obligation_end || "")}" ${dis}>
            </label>
          </div>
          <label class="r3-fld">등록 대상 호실 (쉼표 구분 · 비우면 건물 전체 호실 적용)
            <input id="bdRegRooms" class="bass-input" value="${E(regRoomsStr)}" placeholder="예: 401, 402, 501 (비워두면 전 호실 적용)" ${dis}>
          </label>
          <div class="r3-grid">
            <label class="r3-fld">보증 면제 판정 지역 (최우선변제금 기준)
              <select id="bdRegRegion" class="bass-select" ${dis}>
                <option value="" ${regRegion === "" ? "selected" : ""}>주소로 자동 추정 (확정 권장)</option>
                ${grRegions.map((g) => `<option value="${E(g.code)}" ${regRegion === g.code ? "selected" : ""}>${E(g.label)} · ${Math.round(g.limit / 10000).toLocaleString()}만 원 이하</option>`).join("")}
              </select>
            </label>
            <label class="r3-fld">임대사업자 부기등기
              <select id="bdRegBoki" class="bass-select" ${dis}>
                <option value="" ${regBoki === "" ? "selected" : ""}>미확인</option>
                <option value="Y" ${regBoki === "Y" ? "selected" : ""}>부기등기 완료</option>
                <option value="N" ${regBoki === "N" ? "selected" : ""}>부기등기 미완료</option>
              </select>
            </label>
          </div>
          <small class="bass-muted" style="line-height:1.5;">임대보증금이 <strong>최우선변제금 이하</strong>이면 임차인의 <strong>보증 미가입 동의서</strong>로 가입이 면제되고, 초과하면 <strong>보증 가입·증권 등록</strong>이 필요합니다.</small>
        </div>
      </div>

      <div style="${secStyle}">
        <div style="${secHeadStyle}"><span>④ 과세 대상 호실 (부가세 · 소득세) &amp; 공용 운영정보</span>${lockedBadge}</div>
        <label class="r3-fld">부가가치세 납부 대상 호실 (사무실·상가 비주거용, 쉼표 구분)
          <input id="bdVatRooms" class="bass-input" value="${E(vatStr)}" placeholder="예: 201, 202, 203, 301, 302, 303" ${dis}>
          <small class="bass-muted">${adminLocked ? "과세 호실 변경은 세무 신고 기준과 직결되므로 관리인과 협의해 주세요." : "선택된 비주거 호실은 기본 <strong>부가세 포함</strong>, 미선택 주거용 호실은 <strong>부가세 없음(면세)</strong>으로 모든 계약에 자동 적용됩니다. (세금계산서 요청 시 10% 별도 자동 전환)"}</small>
        </label>
        ${sortedRoomNos.length ? `
          <div style="margin-top:6px;${adminLocked ? "opacity:.72;" : ""}">
            <div class="bass-muted" style="font-size:11.5px;margin-bottom:4px;">${adminLocked ? "🔒 과세 대상 호실 현황 (변경 시 관리인 협의):" : "💡 호실을 클릭해 부가세 대상 여부를 바로 켜고 끌 수 있습니다:"}</div>
            <div id="bdVatChips" style="display:flex;flex-wrap:wrap;gap:5px;">
              ${sortedRoomNos.map((rn) => `<button type="button" class="js-bd-vat-chip" data-rn="${E(rn)}" ${dis} style="padding:4px 9px;border-radius:999px;font-size:12px;font-weight:700;cursor:${adminLocked ? "not-allowed" : "pointer"};border:1px solid #cbd5e1;background:#f8fafc;color:#475569;">${E(rn)}호</button>`).join("")}
            </div>
          </div>` : ""}
        <label class="r3-fld" style="margin-top:10px;">
          <span id="bdIncLabel">${inferredTaxpayer === "CORPORATION" ? "법인세 임대수입 신고 대상 호실 (쉼표 구분 · 비우면 전체)" : "종합소득세 신고 대상 호실 (쉼표 구분 · 비우면 전체)"}</span>
          <input id="bdIncRooms" class="bass-input" value="${E(incStr)}" placeholder="예: 201, 202, 203, 301, 302, 303, 401, 402..." ${dis}>
        </label>
        <details style="margin-top:10px;padding:8px 10px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;${adminLocked ? "opacity:.75;" : ""}">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:800;color:#334155;">🌐 확장 임대 유형 ON/OFF (공동명의 · 상가특화 · 위탁 · 단기 · 특수자산 · 공공3자 ▾) ${adminLocked ? "· 관리인 협의" : ""}</summary>
          <div style="display:grid;gap:4px;margin-top:8px;font-size:13px;">
            ${(() => {
              const op = b.operating_profile || {};
              const own = Array.isArray(op.ownership_options) ? op.ownership_options : [];
              const prp = Array.isArray(op.property_types) ? op.property_types : [];
              const ctr = Array.isArray(op.contract_modes) ? op.contract_modes : [];
              return [
                ["own", "co_ownership", "👫 공동명의 (부부·가족 지분별 종소세 분배)", own.includes("co_ownership")],
                ["own", "entrusted_mgmt", "🤝 위탁관리 · 대리 운영 (소유자 월 정산서)", own.includes("entrusted_mgmt")],
                ["prop", "commercial_law_pro", "🏪 상가임대차 특화 (3기 연체·10년 갱신·권리금·계량기 검침)", prp.includes("commercial_law_pro")],
                ["prop", "short_term_goshiwon", "🏨 단기임대 · 고시원 · 원룸텔 (입퇴실 현황·선불 계산)", prp.includes("short_term_goshiwon")],
                ["prop", "special_nonres", "🅿️ 비주거 특수자산 (월정기 주차장·창고·지산·토지 대장)", prp.includes("special_nonres")],
                ["ctr", "sublease", "🔁 전대차 · 서브리스 (원임대인 전대 동의서)", ctr.includes("sublease")],
                ["ctr", "public_three_party", "🏛️ 공공지원 3자 계약 (LH·SH 보증금 분리 원장)", ctr.includes("public_three_party")],
              ].map(([grp, val, lbl, on]) =>
                `<label style="display:flex;align-items:center;gap:8px;min-height:36px;cursor:${adminLocked ? "not-allowed" : "pointer"};"><input type="checkbox" class="bd-op-ext" data-grp="${grp}" value="${val}" ${on ? "checked" : ""} ${dis}><span>${lbl}</span></label>`
              ).join("");
            })()}
          </div>
        </details>
        <details style="margin-top:10px;padding:8px 10px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:800;color:#334155;">🧩 사용할 업무 모듈 ON/OFF (끄면 화면에서만 숨김 · 데이터 보존 ▾)</summary>
          <div style="display:grid;gap:4px;margin-top:8px;font-size:13px;">
            ${[
              ["ledger_billing", "호실 · 수납 장부 · 연체 관리 (필수)", true],
              ["tenant_chat", "임차인 채팅 · A/S 접수", false],
              ["direct_contract", "직거래 전자계약 · 공실 포털 홍보", false],
              ["sms_auto_match", "SMS 입금 문자 자동 매칭", false],
              ["expenses_ai", "지출경비 · AI 영수증 / 카드·통장 엑셀", false],
              ["mgmt_fee_basis", "관리비 산출근거", false],
            ].map(([mk, ml, reqMod]) => {
              const curMods = b.operating_profile && Array.isArray(b.operating_profile.modules) && b.operating_profile.modules.length ? b.operating_profile.modules : null;
              const isChecked = reqMod || !curMods || curMods.includes(mk);
              return `<label style="display:flex;align-items:center;gap:8px;min-height:36px;cursor:${reqMod ? "default" : "pointer"};"><input type="checkbox" class="bd-op-mod" value="${mk}" ${isChecked ? "checked" : ""} ${reqMod ? "disabled" : ""}><span>${ml}</span></label>`;
            }).join("")}
          </div>
        </details>
        <details style="margin-top:10px;padding:8px 10px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:800;color:#334155;">🔑 건물 공용 운영정보 (공동현관 비번 · Wi-Fi · 관리자 연락처 ▾)</summary>
          <div class="r3-grid" style="margin-top:8px;">
            <label class="r3-fld">공동현관 비밀번호<input id="bdCommonPwd" class="bass-input" value="${E(b.common_entrance_pwd || "")}" placeholder="예: #1004*"></label>
            <label class="r3-fld">기본 도어락 초기 비번<input id="bdDoorlockPwd" class="bass-input" value="${E(b.default_doorlock_pwd || "")}" placeholder="예: *1234*"></label>
            <label class="r3-fld">공용 Wi-Fi 안내<input id="bdWifi" class="bass-input" value="${E(b.wifi_info || "")}" placeholder="ID / 비밀번호"></label>
            <label class="r3-fld">관리자 연락처<input id="bdManagerPhone" class="bass-input" type="tel" value="${E(b.manager_phone || "")}" placeholder="010-0000-0000"></label>
          </div>
        </details>
      </div>

      <button id="bdSave" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:46px;margin-top:12px;">💾 건물 정보 전체 저장</button>`);

    const syncBldgType = () => {
      const bt = ($m("bdBuildingType") && $m("bdBuildingType").value) || "";
      const mf = $m("bdMultifamily");
      const hint = $m("bdMfModeHint");
      if (!mf) return;
      if (bt === "MULTIFAMILY" || bt === "DETACHED") {
        mf.checked = true;
        mf.disabled = true;
        if (hint) hint.textContent = "(자동 적용)";
      } else if (bt === "ROW_VILLA" || bt === "APARTMENT" || bt === "OFFICETEL") {
        mf.checked = false;
        mf.disabled = true;
        if (hint) hint.textContent = "(구분등기 자동 해제)";
      } else {
        mf.disabled = adminLocked;
        if (hint) hint.textContent = adminLocked ? "(관리인 협의 항목)" : "(직접 선택 가능)";
      }
    };
    const taxpayerVal = () => {
      const el = document.querySelector('input[name="bdTaxpayerType"]:checked');
      return el ? el.value : inferredTaxpayer;
    };
    const syncTaxpayer = () => {
      const tp = taxpayerVal();
      const bizWrap = $m("bdBizDetailWrap");
      const corpNote = $m("bdCorpNotice");
      const incLbl = $m("bdIncLabel");
      if (bizWrap) bizWrap.style.display = tp === "UNREGISTERED" ? "none" : "grid";
      if (corpNote) corpNote.style.display = tp === "CORPORATION" ? "block" : "none";
      if ($m("bdCorpRoles")) $m("bdCorpRoles").style.display = tp === "CORPORATION" ? "block" : "none";
      if (incLbl) {
        incLbl.textContent = tp === "CORPORATION"
          ? "법인세 임대수입 신고 대상 호실 (쉼표 구분 · 비우면 전체)"
          : "종합소득세 신고 대상 호실 (쉼표 구분 · 비우면 전체)";
      }
    };
    const parseVatSet = () => new Set(
      String(($m("bdVatRooms") && $m("bdVatRooms").value) || "")
        .split(/[,，、\s]+/)
        .map(cleanTok)
        .filter(Boolean)
    );
    const paintVatChips = () => {
      const set = parseVatSet();
      document.querySelectorAll(".js-bd-vat-chip").forEach((btn) => {
        const on = set.has(cleanTok(btn.dataset.rn));
        btn.style.background = on ? "#fef3c7" : "#f8fafc";
        btn.style.borderColor = on ? "#f59e0b" : "#cbd5e1";
        btn.style.color = on ? "#92400e" : "#475569";
      });
    };

    $m("bdBuildingType").addEventListener("change", syncBldgType);
    document.querySelectorAll('input[name="bdTaxpayerType"]').forEach((r) => r.addEventListener("change", syncTaxpayer));
    $m("bdRegRental").addEventListener("change", () => {
      $m("bdRegRentalBox").style.display = $m("bdRegRental").checked ? "grid" : "none";
    });
    $m("bdVatRooms").addEventListener("input", paintVatChips);
    document.querySelectorAll(".js-bd-vat-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (adminLocked) return;
        const rn = cleanTok(btn.dataset.rn);
        const set = parseVatSet();
        if (set.has(rn)) set.delete(rn);
        else set.add(rn);
        const ordered = Array.from(set).sort((a, c) => a.localeCompare(c, "ko", { numeric: true }));
        $m("bdVatRooms").value = ordered.join(", ");
        paintVatChips();
      });
    });
    if ($m("bdConsultAdminBtn")) {
      $m("bdConsultAdminBtn").addEventListener("click", () => {
        closeModal();
        if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
        else if (window.R3Shell && R3Shell.openSupportChat) R3Shell.openSupportChat();
      });
    }
    if ($m("bdOpenBizReg")) {
      $m("bdOpenBizReg").addEventListener("click", () => {
        closeModal();
        showBizRegModal().catch(Bass.showError);
      });
    }
    syncBldgType();
    syncTaxpayer();
    paintVatChips();

    $m("bdSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const bodyPayload = adminLocked
          ? {
              branch: S.currentBranch,
              building_name: b.building_name || $m("bdName").value,
              address: b.address || "",
              owner_phone: $m("bdOwnerPhone") ? $m("bdOwnerPhone").value : undefined,
              owner_email: $m("bdOwnerEmail") ? $m("bdOwnerEmail").value : undefined,
              common_entrance_pwd: $m("bdCommonPwd") ? $m("bdCommonPwd").value : undefined,
              default_doorlock_pwd: $m("bdDoorlockPwd") ? $m("bdDoorlockPwd").value : undefined,
              wifi_info: $m("bdWifi") ? $m("bdWifi").value : undefined,
              manager_phone: $m("bdManagerPhone") ? $m("bdManagerPhone").value : undefined,
              operating_modules: [...document.querySelectorAll(".bd-op-mod:checked")].map((x) => x.value),
            }
          : {
              branch: S.currentBranch,
              building_name: $m("bdName").value,
              address: $m("bdAddr").value,
              building_type: $m("bdBuildingType").value,
              is_multifamily: Boolean($m("bdMultifamily") && $m("bdMultifamily").checked),
              taxpayer_type: taxpayerVal(),
              corp_roles: taxpayerVal() === "CORPORATION" ? [...document.querySelectorAll(".bd-corp-role:checked")].map((x) => x.value) : undefined,
              owner_name: $m("bdOwnerName") ? $m("bdOwnerName").value : undefined,
              owner_phone: $m("bdOwnerPhone") ? $m("bdOwnerPhone").value : undefined,
              owner_account: $m("bdOwnerAccount") ? $m("bdOwnerAccount").value : undefined,
              owner_email: $m("bdOwnerEmail") ? $m("bdOwnerEmail").value : undefined,
              owner_business_number: $m("bdBizNo") ? $m("bdBizNo").value : undefined,
              biz_company_name: $m("bdBizComp") ? $m("bdBizComp").value : undefined,
              biz_type: $m("bdBizType") ? $m("bdBizType").value : undefined,
              biz_item: $m("bdBizItem") ? $m("bdBizItem").value : undefined,
              is_registered_rental: Boolean($m("bdRegRental") && $m("bdRegRental").checked),
              rental_reg_type: $m("bdRegType") ? $m("bdRegType").value : "",
              rental_reg_number: $m("bdRegNumber") ? $m("bdRegNumber").value : "",
              rental_obligation_start: $m("bdRegStart") ? $m("bdRegStart").value : "",
              rental_obligation_end: $m("bdRegEnd") ? $m("bdRegEnd").value : "",
              registered_rental_rooms: $m("bdRegRooms") ? $m("bdRegRooms").value : "",
              rental_region: $m("bdRegRegion") ? $m("bdRegRegion").value : "",
              rental_boki_registered: $m("bdRegBoki") ? $m("bdRegBoki").value : "",
              vat_rooms: $m("bdVatRooms").value,
              income_tax_rooms: $m("bdIncRooms").value,
              common_entrance_pwd: $m("bdCommonPwd") ? $m("bdCommonPwd").value : undefined,
              default_doorlock_pwd: $m("bdDoorlockPwd") ? $m("bdDoorlockPwd").value : undefined,
              wifi_info: $m("bdWifi") ? $m("bdWifi").value : undefined,
              manager_phone: $m("bdManagerPhone") ? $m("bdManagerPhone").value : undefined,
              operating_modules: [...document.querySelectorAll(".bd-op-mod:checked")].map((x) => x.value),
              operating_profile: (() => {
                const cur = b.operating_profile || {};
                const ext = [...document.querySelectorAll(".bd-op-ext:checked")];
                const own = ext.filter((x) => x.dataset.grp === "own").map((x) => x.value);
                const prp = Array.from(new Set(["residential_housing", ...(b.is_multifamily ? ["multifamily_single_reg"] : []), ...ext.filter((x) => x.dataset.grp === "prop").map((x) => x.value)]));
                const ctr = Array.from(new Set(["direct_two_party", ...ext.filter((x) => x.dataset.grp === "ctr").map((x) => x.value)]));
                return { ...cur, ownership_options: own, property_types: prp, contract_modes: ctr };
              })(),
            };
        const res = await Bass.api(APP_ID, "/building/edit", {
          method: "POST",
          body: bodyPayload,
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  async function showBizRegModal(mode) {
    if (mode === "tenant") return showTenantBizRegModal();
    const data = await Bass.api(APP_ID, `/franchise/application?branch=${encodeURIComponent(S.currentBranch)}`);
    const a = data.application || {}, biz = a.bizreg || {}, bchk = biz.check, bver = biz.verification;
    const esc = Bass.escapeHtml;
    openModal("📷 사업자등록증 촬영 · 국세청 홈택스 확인 승인", `
      <div class="bass-row" style="gap:6px;margin-bottom:8px;"><button type="button" class="bass-btn bass-btn--sm bass-btn--primary" disabled>임대인용 (내 사업자)</button><button type="button" id="mbizToTenant" class="bass-btn bass-btn--sm">임차인용 (세금계산서 발급)</button></div>
      <div style="font-size:13px;line-height:1.6;">
        <div class="bass-muted">사업자등록증(또는 임대사업자등록증)을 촬영해 올리시면 10자리 유효성·대표자 대조 후 관리인이 <strong>국세청 홈택스</strong>에서 사업자 상태를 확인해 승인합니다.</div>
        <div style="margin-top:8px;">현재 승인된 사업자번호: <code>${esc(biz.approved_business_number || "미등록")}</code></div>
        ${bver ? `<div style="margin-top:6px;padding:6px 10px;border-radius:8px;background:#f8fafc;color:#1e293b;border:1px solid #cbd5e1;">
          ${bver.verified ? `✅ <strong>홈택스 확인·승인 완료</strong> — <code>${esc(bver.business_number)}</code> (${esc(bver.hometax_status)}) · ${esc(String(bver.verified_at || "").slice(0, 16).replace("T", " "))}`
            : `⚠️ <strong>반려됨</strong> — 사유: ${esc(bver.note || "")}`}
        </div>` : biz.uploaded ? `<div style="margin-top:6px;"><span class="bass-badge bass-badge--warn">⏳ 관리자 홈택스 확인·승인 대기 중</span></div>` : ""}
        ${bchk ? `<div style="margin-top:6px;border-left:4px solid ${CHECK_STYLE[bchk.level] || "var(--warn)"};padding:6px 10px;">${esc(bchk.message)}</div>` : ""}
        <label class="r3-fld" style="margin-top:10px;">사업자등록번호 10자리 (선택 입력 · 사진에서도 자동 추출)
          <input id="mbizNo" class="bass-input" placeholder="예: 123-45-67890" value="${esc(biz.business_number || "")}">
        </label>
        <div class="r3-grid" style="margin-top:6px;">
          <label class="r3-fld">대표자 성명<input id="mbizRep" class="bass-input" value="${esc(biz.representative_name || "")}"></label>
          <label class="r3-fld">상호 (선택)<input id="mbizComp" class="bass-input" value="${esc(biz.company_name || "")}"></label>
          <label class="r3-fld">세금계산서 받을 이메일<input id="mbizEmail" class="bass-input" type="email" value="${esc(biz.email || "")}"></label>
          <label class="r3-fld">업태<input id="mbizType" class="bass-input" placeholder="예: 부동산업" value="${esc(biz.business_type || "")}"></label>
          <label class="r3-fld">종목<input id="mbizItem" class="bass-input" placeholder="예: 비주거용 건물 임대업" value="${esc(biz.business_item || "")}"></label>
        </div>
        <label class="r3-fld" style="margin-top:8px;">📷 사업자등록증 사진 촬영 또는 파일(JPG·PNG·PDF) 선택
          ${bizPickerHtml("mbiz")}
        </label>
        <label class="check-row" style="margin:6px 0;"><span style="font-size:12px;">사업자등록증을 AI로 읽어 사업자번호·대표자를 대조하는 것에 동의합니다.</span><input type="checkbox" id="mbizConsent"></label>
        <button id="mbizSubmit" class="bass-btn bass-btn--primary" type="button" style="margin-top:8px;">📷 사업자등록증 제출 (홈택스 확인 요청)</button>
      </div>`);
    bindBizPicker("mbiz");
    $m("mbizToTenant").addEventListener("click", () => showTenantBizRegModal().catch(Bass.showError));
    $m("mbizSubmit").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const dataUrl = await bizDataUrl("mbiz");
        if (!dataUrl) { Bass.updateAppAlert("warning", "사업자등록증 사진(또는 PDF)을 먼저 촬영하거나 골라 주세요."); return; }
        const r = await Bass.api(APP_ID, "/franchise/bizreg", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            attachment_data_url: dataUrl,
            business_number: $m("mbizNo").value.trim(),
            representative_name: $m("mbizRep").value.trim(),
            company_name: $m("mbizComp").value.trim(),
            email: $m("mbizEmail").value.trim(), business_type: $m("mbizType").value.trim(), business_item: $m("mbizItem").value.trim(),
            consent: $m("mbizConsent").checked,
          },
        });
        Bass.updateAppAlert(r.level === "success" ? "success" : "warning", r.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  // 📷 임차인용 사업자등록증: 법인·사업자 임차인의 사업자등록증을 촬영해 그 호실 계약의 세금계산서 발급 정보에 반영한다.
  async function showTenantBizRegModal() {
    const E = Bass.escapeHtml;
    const occ = (S.dash.rooms || []).filter((r) => r.is_occupied && r.contract);
    const opt = (r) => `<option value="${E(r.room_no)}">${E(r.room_no)}호 ${E(r.contract.tenant_name || "")}${r.contract.tenant_business_number ? " · 등록됨" : ""}</option>`;
    openModal("📷 임차인 사업자등록증 (세금계산서 발급용)", `
      <div class="bass-row" style="gap:6px;margin-bottom:8px;"><button type="button" id="tbizToLessor" class="bass-btn bass-btn--sm">임대인용 (내 사업자)</button><button type="button" class="bass-btn bass-btn--sm bass-btn--primary" disabled>임차인용 (세금계산서 발급)</button></div>
      <div style="font-size:13px;line-height:1.6;">
        <div class="bass-muted">회사(법인·사업자)가 임차한 호실의 사업자등록증을 올리면 사업자등록번호·상호·대표자·주소를 읽어 <strong>그 호실 계약의 세금계산서 발급 정보</strong>에 저장합니다. 사업자가 아닌 임차인은 아무것도 저장되지 않으며, 번호가 없으면 현금영수증을 발행합니다.</div>
        <label class="r3-fld" style="margin-top:8px;">호실<select id="tbizRoom" class="bass-select">${occ.map(opt).join("") || '<option value="">입주 중인 호실이 없습니다</option>'}</select></label>
        <label class="r3-fld" style="margin-top:8px;">📷 사업자등록증 사진 촬영 또는 파일(JPG·PNG·PDF) 선택${bizPickerHtml("tbiz")}</label>
        <label class="check-row" style="margin:6px 0;"><span style="font-size:12px;">사업자등록증을 AI로 읽어 아래 칸을 채우는 것에 동의합니다. (사진 없이 직접 입력해도 됩니다)</span><input id="tbizConsent" type="checkbox" checked></label>
        <div class="r3-grid">
          <label class="r3-fld">사업자등록번호<input id="tbizNo" class="bass-input" placeholder="예: 123-45-67890"></label>
          <label class="r3-fld">상호<input id="tbizComp" class="bass-input"></label>
          <label class="r3-fld">대표자<input id="tbizCeo" class="bass-input"></label>
          <label class="r3-fld">세금계산서 받을 이메일<input id="tbizEmail" class="bass-input" type="email"></label>
        </div>
        <label class="r3-fld" style="margin-top:6px;">사업장 주소 (비우면 호실 주소)<input id="tbizAddr" class="bass-input"></label>
        <button id="tbizSubmit" class="bass-btn bass-btn--primary" type="button" style="width:100%;margin-top:10px;min-height:46px;">저장 (세금계산서 발급 정보에 반영)</button>
        <div id="tbizDone"></div>
      </div>`);
    bindBizPicker("tbiz");
    $m("tbizToLessor").addEventListener("click", () => showBizRegModal().catch(Bass.showError));
    $m("tbizSubmit").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const room_no = $m("tbizRoom").value;
        if (!room_no) { Bass.updateAppAlert("warning", "호실을 골라 주세요."); return; }
        const dataUrl = await bizDataUrl("tbiz");
        const r = await Bass.api(APP_ID, "/contracts/tenant-bizreg", { method: "POST", body: {
          branch: S.currentBranch, room_no, attachment_data_url: dataUrl || "", consent: $m("tbizConsent").checked && !!dataUrl,
          business_number: $m("tbizNo").value.trim(), company_name: $m("tbizComp").value.trim(), ceo_name: $m("tbizCeo").value.trim(),
          business_address: $m("tbizAddr").value.trim(), email: $m("tbizEmail").value.trim() } });
        const b = r.business || {};
        const summary = [b.company_name, b.business_number].filter(Boolean).join(" ");
        Bass.updateAppAlert("success", summary ? `${r.room_no}호 사업자 정보 저장 완료 (${summary})` : r.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  async function openLessorTermsPdf(roomId) {
    if (!roomId) return;
    const headers = {};
    const tk = Bass.token();
    if (tk) headers["Authorization"] = "Bearer " + tk;
    const resp = await fetch(`${Bass.apiBase(APP_ID)}/rooms/${encodeURIComponent(roomId)}/terms.pdf`, { headers });
    if (!resp.ok) throw new Error("표준 임대조건서 PDF를 불러올 수 없습니다.");
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function renderRoomsTab() {
    const rooms = S.dash.rooms || [];
    const bldg = (S.dash && S.dash.building) || {};
    const sortedRooms = rooms.slice().sort((a, b) => String(a.room_no).localeCompare(String(b.room_no), "ko", { numeric: true }));
    const DIRECTIONS = ["", "남향", "남동향", "남서향", "동향", "서향", "북향", "북동향", "북서향"];
    const OPTION_PRESETS = ["시스템 에어컨", "드럼 세탁기", "빌트인 냉장고", "인덕션", "디지털 도어락", "옷장", "침대", "책상", "전자레인지", "신발장"];
    const MAINT_PRESETS = ["수도료", "인터넷", "케이블TV", "공용전기", "건물청소", "승강기유지비"];
    const E = Bass.escapeHtml;
    const bldgAddr = String(bldg.address || "").trim();
    const listingAlerts = S.dash.listing_alerts || [];
    const alertBannerHtml = listingAlerts.length ? `
      <div class="bass-card" style="margin-bottom:12px;padding:10px 12px;border-left:4px solid var(--primary,#2563eb);background:rgba(37,99,235,.06);">
        <div style="font-weight:800;font-size:13.5px;margin-bottom:6px;">🔔 PDF 작성 · 매물 등록 대기 호실 (${listingAlerts.length}실)</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${listingAlerts.map((a) => `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary nr-alert-pick" data-room="${E(a.room_no)}">📄 ${E(a.room_no)}호 선택 (${a.reason === "EARLY_MOVEOUT" ? "중도 퇴실" : "만기 30일 전"} · ${E(a.move_out_date || "예정")})</button>`).join("")}
        </div>
      </div>` : "";
    elTabContent.innerHTML = `
      ${alertBannerHtml}
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🏷️ 임대매물 등록 · 표준 임대조건서(PDF) 생성</h3>
        <p class="bass-muted" style="font-size:13px;margin:4px 0 10px;">표준임대차계약서를 참조해 주소·전용면적·보증금·옵션·설비·관리비 포함내역·특약을 입력하고 등록하면 <strong>표준 임대조건 안내서 PDF</strong>가 자동 생성되어 예비 임차인이 매물 사진에서 바로 열람할 수 있습니다.</p>
        <div style="font-size:13px;background:var(--surface-2,#f8fafc);border:1px solid var(--border);border-radius:10px;padding:8px 12px;margin-bottom:10px;">
          📍 건물 소재지: <strong>${E(bldg.address || "주소 미등록 (더보기 ▸ 건물 정보 수정에서 입력)")}</strong> · ${E(bldg.building_name || S.currentBranch)}
        </div>
        <div class="field-grid" style="margin:10px 0;">
          <div>
            <label class="bass-label">호실</label>
            <select id="nrRoom" class="bass-select">
              <option value="">호실을 선택하세요</option>
              ${sortedRooms.map((r) => {
                const st = r.is_occupied
                  ? (r.pre_moveout_notice ? "입주중 · 전출예정 공개중" : "입주중 (전출예정 사전등록)")
                  : (r.is_published ? "공실 · 매물 공개중" : "공실");
                return `<option value="${E(r.id)}">${E(r.room_no)}호 — ${st}</option>`;
              }).join("")}
              <option value="__new__">➕ 목록에 없는 새 호실 추가…</option>
            </select>
          </div>
          <div id="nrNewWrap" style="display:none;"><label class="bass-label">새 호실 번호</label><input id="nrNo" class="bass-input" placeholder="예: 704"></div>
          <div>
            <label class="bass-label">부동산 유형</label>
            <select id="nrCat" class="bass-select">
              <option value="주거용 원룸">주거용 원룸 (면세)</option>
              <option value="오피스텔">오피스텔</option>
              <option value="상가/사무실">상가/사무실 (VAT 10%)</option>
            </select>
          </div>
          <div><label class="bass-label">입주가능일</label>
            <input id="nrAvail" type="date" class="bass-input">
            <label style="font-size:12.5px;display:flex;align-items:center;gap:6px;margin-top:6px;cursor:pointer;"><input id="nrAvailNow" type="checkbox" checked> 즉시입주</label>
          </div>
          <div><label class="bass-label">보증금(원)</label><input id="nrDep" type="number" class="bass-input" value="5000000"></div>
          <div><label class="bass-label">월세(원)</label><input id="nrRent" type="number" class="bass-input" value="500000"></div>
          <div><label class="bass-label">관리비(원)</label><input id="nrMaint" type="number" class="bass-input" value="50000"></div>
          <div><label class="bass-label">퇴실 청소비(원, 약정 시)</label><input id="nrClean" type="number" class="bass-input" value="0" min="0" step="10000"></div>
          <div>
            <label class="bass-label">월세 납부 시기</label>
            <select id="nrPayTiming" class="bass-select">
              <option value="후불">후불 (입주월 비과세 · 익월 납부)</option>
              <option value="선불">선불 (매월 선납)</option>
            </select>
          </div>
          <div><label class="bass-label">임대기간(개월)</label><input id="nrTermMonths" type="number" class="bass-input" value="12" min="1" max="60"></div>
          <div><label class="bass-label">전용면적(㎡)</label><input id="nrArea" type="number" step="0.1" class="bass-input" value="23"></div>
          <div><label class="bass-label">향</label>
            <select id="nrDir" class="bass-select">${DIRECTIONS.map((d) => `<option value="${d}">${d || "선택 안 함"}</option>`).join("")}</select>
          </div>
          <div><label class="bass-label">층</label><input id="nrFloor" type="number" class="bass-input" value="2"></div>
          <div><label class="bass-label">전체 층수</label><input id="nrTotalFloors" type="number" class="bass-input" value="0" placeholder="예: 7"></div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;padding:9px 11px;border-radius:10px;border:1px solid #bfdbfe;background:#eff6ff;">
          <button id="btnLookupLedger" class="bass-btn bass-btn--sm" type="button" style="min-height:36px;">🏛️ 국토부 건축물대장 자동 조회</button>
          <span id="nrLedgerStatus" style="font-size:12.5px;color:#1e3a8a;flex:1;min-width:180px;">주소 기준으로 전용면적·전체 층수·주용도·위반건축물 여부를 자동 확인합니다.</span>
        </div>
        <div style="margin-bottom:10px;">
          <label class="bass-label">매물 소개 (선택)</label>
          <input id="nrDesc" class="bass-input" placeholder="예: 남향 풀옵션, 도배·장판 새로 시공">
        </div>

        <details open style="border:1px solid var(--border);border-radius:12px;padding:12px;margin:0 0 12px;background:var(--surface-2,#f8fafc);">
          <summary style="cursor:pointer;font-weight:800;font-size:14px;">📄 표준 임대조건서(PDF) 상세 항목 (옵션 · 설비 · 관리비 포함 · 표준 특약)</summary>
          <div style="margin-top:10px;">
            <div class="bass-label" style="margin-bottom:6px;">🛋️ 옵션 리스트 (해당 항목 체크)</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px 12px;margin-bottom:8px;">
              ${OPTION_PRESETS.map((opt) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;min-height:30px;"><input type="checkbox" class="nr-opt-chk" value="${E(opt)}"> ${E(opt)}</label>`).join("")}
            </div>
            <input id="nrOptExtra" class="bass-input" placeholder="추가 옵션 직접 입력 (쉼표 구분, 예: TV, 식탁, 블라인드)" style="margin-bottom:10px;">

            <div class="bass-label" style="margin-bottom:6px;">🏢 건물 · 호실 설비 설치 여부 (기본값: 설치됨 / 가능)</div>
            ${window.R3TermsForm
              ? window.R3TermsForm.renderFacilitySelectsHtml({ ids: { cable_tv: "nrCableTv", internet: "nrInternet", elevator: "nrElevator", parking: "nrParking" } })
              : ""}

            <div class="bass-label" style="margin-bottom:6px;">🧾 관리비 포함 내역</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px 12px;margin-bottom:8px;">
              ${MAINT_PRESETS.map((it) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;min-height:30px;"><input type="checkbox" class="nr-maint-chk" value="${E(it)}"> ${E(it)}</label>`).join("")}
            </div>
            <input id="nrMaintExtra" class="bass-input" placeholder="관리비 비고 (예: 전기·가스 개별계량 별도 부담)" style="margin-bottom:10px;">

            <div class="bass-label" style="margin-bottom:6px;">⚖️ 표준 임대조건 · 특약 및 계약 해지 사유</div>
            <div style="display:grid;gap:4px;margin-bottom:8px;">
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;min-height:30px;"><input id="nrNoPets" type="checkbox" checked> 🐾 반려동물(동물) 사육 금지</label>
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;min-height:30px;"><input id="nrNoSmoking" type="checkbox" checked> 🚭 실내 흡연 금지 (호실 내부 및 공용부)</label>
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;min-height:30px;"><input id="nrTerm2m" type="checkbox" checked> ⚖️ 2개월(2기) 이상 차임 체납 시 계약 해지 (주택임대차보호법 제10조의8 · 민법 제640조)</label>
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;min-height:30px;"><input id="nrNoSublease" type="checkbox" checked> 🚫 무단 전대 · 양도 및 용도변경 금지</label>
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;min-height:30px;"><input id="nrRestore" type="checkbox" checked> 🧹 퇴실 시 원상복구(자연 마모 제외) 및 약정 퇴실 청소비 공제</label>
            </div>
            <textarea id="nrCustomClauses" class="bass-input" rows="2" placeholder="추가 특약 사항 (선택, 줄바꿈으로 구분 · 예: 퇴실 1개월 전 통보, 벽면 못질 금지)"></textarea>
          </div>
        </details>

        <div id="nrMoveoutNoticeWrap" class="bass-card" style="display:none;margin:0 0 10px;padding:10px;background:var(--surface-2,#f8fafc);border-color:var(--warn,#d97706);">
          <div style="font-size:13px;font-weight:700;margin-bottom:4px;">📦 입주 중인 호실 — 중도 퇴실 · 만기 전출 사전 매물 등록</div>
          <div id="nrCurTermsHint" style="font-size:12.5px;margin-bottom:6px;line-height:1.55;"></div>
          <div class="bass-muted" style="font-size:12.5px;margin-bottom:8px;">현재 세입자가 입주 중입니다. <strong>중도 퇴실 확인 즉시</strong> 또는 <strong>만기 전출 예정(만기 30일 전 알림 수신 시)</strong> 아래 표준 임대조건을 작성해 PDF와 함께 사전 매물로 등록해 주세요. 위 금액은 다음 새 임차인용 조건으로 별도 저장되며 현재 계약에는 영향을 주지 않습니다.</div>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;cursor:pointer;min-height:36px;">
            <input id="nrPreMoveout" type="checkbox"> 현재 세입자의 중도 퇴실 또는 만기 전출이 확인되어 표준 임대조건서(PDF)와 함께 사전 매물로 공개합니다
          </label>
        </div>
        <div id="nrRegistryConfirmWrap" class="bass-card" style="display:none;margin:0 0 10px;padding:10px 12px;background:#f8fafc;border:1.5px solid #2563eb;"></div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
          <button id="btnCreateRoom" class="bass-btn bass-btn--primary" type="button">📢 임대매물 등록 (PDF 자동 생성)</button>
          <button id="btnPreviewListingPdf" class="bass-btn" type="button" style="display:none;">📄 표준 임대조건서 PDF 보기</button>
          <button id="btnUnpublishRoom" class="bass-btn" type="button" style="display:none;">매물 내리기</button>
        </div>
        <div class="bass-muted" style="font-size:12px;margin-top:8px;">💡 호실별 <strong>등기부등본 등재·확인</strong>과 <strong>도어락·등록차량 관리</strong>는 수납 화면 각 호실의 <strong>⋮ 메뉴</strong>에서 바로 이용할 수 있습니다.</div>
      </div>
    `;

    const $nr = (id) => document.getElementById(id);
    const roomById = (id) => rooms.find((x) => x.id === id);

    function syncAvailInputs() {
      $nr("nrAvail").disabled = $nr("nrAvailNow").checked;
    }
    $nr("nrAvailNow").addEventListener("change", syncAvailInputs);
    syncAvailInputs();

    function applyListingSpecToForm(lm) {
      const spec = (lm && lm.listing_spec) || {};
      const optNames = Array.isArray(spec.options) && spec.options.length
        ? spec.options
        : ((lm && Array.isArray(lm.option_list)) ? lm.option_list.map((o) => (typeof o === "string" ? o : (o && (o.item || o.name)) || "")).filter(Boolean) : []);
      const presetSet = new Set(OPTION_PRESETS);
      elTabContent.querySelectorAll(".nr-opt-chk").forEach((el) => { el.checked = optNames.includes(el.value); });
      $nr("nrOptExtra").value = optNames.filter((x) => !presetSet.has(x)).join(", ");
      $nr("nrCableTv").value = spec.cable_tv || "설치됨";
      $nr("nrInternet").value = spec.internet || "설치됨";
      $nr("nrElevator").value = spec.elevator || "설치됨";
      $nr("nrParking").value = spec.parking || "가능";
      const maintInc = Array.isArray(spec.maintenance_includes) ? spec.maintenance_includes : [];
      elTabContent.querySelectorAll(".nr-maint-chk").forEach((el) => { el.checked = maintInc.includes(el.value); });
      $nr("nrMaintExtra").value = spec.maintenance_extra || "";
      $nr("nrTermMonths").value = Number(spec.lease_term_months || 12);
      $nr("nrNoPets").checked = spec.no_pets !== false;
      $nr("nrNoSmoking").checked = spec.no_smoking !== false;
      $nr("nrTerm2m").checked = spec.terminate_on_2m_arrears !== false;
      $nr("nrNoSublease").checked = spec.no_sublease !== false;
      $nr("nrRestore").checked = spec.restore_clause !== false;
      $nr("nrCustomClauses").value = spec.custom_clauses || "";
    }

    function collectListingSpecFromForm() {
      const checkedOpts = [...elTabContent.querySelectorAll(".nr-opt-chk:checked")].map((el) => el.value);
      const extraOpts = ($nr("nrOptExtra").value || "").split(/[,/\n]+/).map((s) => s.trim()).filter(Boolean);
      const options = [...new Set([...checkedOpts, ...extraOpts])];
      const maintenance_includes = [...elTabContent.querySelectorAll(".nr-maint-chk:checked")].map((el) => el.value);
      return {
        options,
        cable_tv: $nr("nrCableTv").value,
        internet: $nr("nrInternet").value,
        elevator: $nr("nrElevator").value,
        parking: $nr("nrParking").value,
        maintenance_includes,
        maintenance_extra: ($nr("nrMaintExtra").value || "").trim(),
        lease_term_months: Math.max(1, Number($nr("nrTermMonths").value || 12)),
        no_pets: $nr("nrNoPets").checked,
        no_smoking: $nr("nrNoSmoking").checked,
        terminate_on_2m_arrears: $nr("nrTerm2m").checked,
        no_sublease: $nr("nrNoSublease").checked,
        restore_clause: $nr("nrRestore").checked,
        custom_clauses: ($nr("nrCustomClauses").value || "").trim(),
      };
    }

    $nr("nrRoom").addEventListener("change", () => {
      const v = $nr("nrRoom").value;
      $nr("nrNewWrap").style.display = v === "__new__" ? "block" : "none";
      const r = roomById(v);
      const isOcc = Boolean(r && r.is_occupied);
      const isLive = Boolean(r && (r.is_published || r.pre_moveout_notice));
      $nr("nrMoveoutNoticeWrap").style.display = isOcc ? "block" : "none";
      $nr("nrPreMoveout").checked = Boolean(r && r.pre_moveout_notice);
      $nr("btnUnpublishRoom").style.display = isLive ? "inline-flex" : "none";
      $nr("btnPreviewListingPdf").style.display = r ? "inline-flex" : "none";
      const hasReg = Boolean(r && r.registry_checked && r.registry_info);
      const createBtn = $nr("btnCreateRoom");
      createBtn.disabled = Boolean(r && !hasReg);
      createBtn.style.opacity = (r && !hasReg) ? ".55" : "";
      createBtn.style.cursor = (r && !hasReg) ? "not-allowed" : "";
      createBtn.textContent = !r
        ? "🏠 새 호실 먼저 생성 (비공개 → 등기부 등재)"
        : (isLive ? "📢 변경 내용으로 다시 등록 (PDF 갱신)" : (isOcc ? "📢 전출예정 사전 매물 등록 (PDF 생성)" : "📢 임대매물 등록 (PDF 자동 생성)"));
      const regWrap = $nr("nrRegistryConfirmWrap");
      if (regWrap) {
        if (!r) {
          regWrap.style.display = "block";
          regWrap.style.borderColor = "#fcd34d";
          regWrap.style.background = "#fffbeb";
          regWrap.innerHTML = `
            <div style="font-size:12.5px;color:#92400e;line-height:1.55;">
              ℹ️ <strong>새 호실은 등기부등본 등재 후 매물로 공개됩니다.</strong><br>
              아래 버튼으로 호실을 먼저 생성(비공개)하면 바로 등기부등본 등재 창이 열리며, 등재 및 현황 일치·책임 확인을 마친 뒤 포털에 공개할 수 있습니다.
            </div>`;
        } else if (hasReg) {
          const ri = r.registry_info || {};
          const verAt = E(ri.verified_at || "-");
          const owner = E(ri.owner_name || "-");
          const mortCnt = Number(ri.mortgage_count || 0);
          const mortAmt = Number(ri.mortgage_amount || 0).toLocaleString();
          const prevConfAt = ri.lessor_accuracy_confirmed_at ? String(ri.lessor_accuracy_confirmed_at).slice(0, 16).replace("T", " ") : "";
          regWrap.style.display = "block";
          regWrap.style.borderColor = "#2563eb";
          regWrap.style.background = "#eff6ff";
          regWrap.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
              <div style="font-size:13px;font-weight:800;color:#1e3a8a;">📜 등재된 등기부등본 현황 일치 확인 (임대인 필수 서약)</div>
              <button type="button" id="nrEditRegistryBtn" class="bass-btn bass-btn--sm" style="min-height:28px;font-size:11.5px;padding:2px 8px;">🔄 등기부 갱신</button>
            </div>
            <div style="font-size:12.5px;color:#334155;line-height:1.55;margin-bottom:6px;">
              등재일: <strong>${verAt}</strong> · 소유자: <strong>${owner}</strong> · 근저당: <strong>${mortCnt}건 (${mortAmt}원)</strong> · 압류·신탁: <strong>${E(ri.seizure_or_trust || "없음")}</strong>
              ${prevConfAt ? `<br><span style="color:#15803d;">✅ 직전 확인 시각: ${E(prevConfAt)}</span>` : ""}
            </div>
            <label style="display:flex;align-items:flex-start;gap:8px;font-size:13px;font-weight:700;color:#0f172a;cursor:pointer;line-height:1.5;">
              <input id="nrRegAccuracyChk" type="checkbox" style="margin-top:3px;width:18px;height:18px;flex:none;">
              <span>[필수] 업로드한 등기부등본(${verAt} 등재)이 현재 등기부 상태(소유자·근저당·압류·신탁 등)와 다름없음을 확인하며, 사실과 다를 경우 임대인이 법적 책임을 부담합니다.</span>
            </label>
          `;
          const editRegBtn = regWrap.querySelector("#nrEditRegistryBtn");
          if (editRegBtn) editRegBtn.addEventListener("click", () => openRoomRegistryModal(r.room_no));
        } else {
          regWrap.style.display = "block";
          regWrap.style.borderColor = "#fca5a5";
          regWrap.style.background = "#fef2f2";
          regWrap.innerHTML = `
            <div style="font-size:13px;font-weight:800;color:#991b1b;margin-bottom:4px;">⚠️ 확정된 등기부등본이 없습니다 (매물 공개 불가)</div>
            <div style="font-size:12.5px;color:#991b1b;line-height:1.55;margin-bottom:8px;">
              <strong>${E(r.room_no)}호</strong>의 등기부등본을 먼저 등재하고 현재 상태 일치·책임 확인을 완료해야 포털에 매물을 등록(공개)할 수 있습니다.
            </div>
            <button type="button" id="nrGoRegistryBtn" class="bass-btn bass-btn--primary bass-btn--sm" style="white-space:nowrap;">📜 등기부등본 먼저 등재하기</button>
          `;
          const goRegBtn = regWrap.querySelector("#nrGoRegistryBtn");
          if (goRegBtn) goRegBtn.addEventListener("click", () => openRoomRegistryModal(r.room_no));
        }
      }
      if (!r) {
        $nr("nrAvailNow").disabled = false;
        $nr("nrAvailNow").checked = true;
        $nr("nrAvail").value = "";
        $nr("nrClean").value = 0;
        $nr("nrPayTiming").value = "후불";
        applyListingSpecToForm(null);
        syncAvailInputs();
        return;
      }
      const rrcap = r.registered_rental_cap || null;
      const capHtml = rrcap && rrcap.registered
        ? `<div style="margin-top:6px;padding:8px 10px;border-radius:9px;background:#eef2ff;border:1.5px solid #818cf8;color:#312e81;font-size:12.5px;line-height:1.55;">
             <strong>🏛️ ${E(rrcap.rental_reg_label || "등록 민간임대주택")} — 5% 상한 의무 적용 호실</strong><br>
             ${rrcap.has_prev_contract
               ? `직전 계약(${E(rrcap.prev_tenant_name || "-")}) 기준: 보증금 <strong>${Number(rrcap.prev_deposit || 0).toLocaleString()}원</strong> · 월세 <strong>${Number(rrcap.prev_monthly_rent || 0).toLocaleString()}원</strong><br>
                  신규 세입자 교체 시에도 <strong>보증금 ${Number(rrcap.max_deposit || 0).toLocaleString()}원 / 월세 ${Number(rrcap.max_monthly_rent || 0).toLocaleString()}원</strong> 이내로만 등록할 수 있습니다.`
               : `최초 등록 계약 이후부터 신규·연장 계약 모두 직전 임대료 대비 5% 상한이 적용됩니다.`}
           </div>`
        : "";
      if (isOcc && r.contract) {
        const c = r.contract;
        const maxDep5 = Math.round(Number(c.deposit || 0) * 1.05);
        const maxRent5 = Math.round(Number(c.monthly_rent || 0) * 1.05);
        $nr("nrCurTermsHint").innerHTML =
          `현재 계약: 보증금 <strong>${Number(c.deposit || 0).toLocaleString()}원</strong> / 월세 <strong>${Number(c.monthly_rent || 0).toLocaleString()}원</strong> / 관리비 ${Number(c.maintenance_fee || 0).toLocaleString()}원 / 청소비 ${Number(c.cleaning_fee || 0).toLocaleString()}원<br>` +
          (rrcap && rrcap.registered ? capHtml : `<span class="bass-muted">참고(+5% 기준): 보증금 ${maxDep5.toLocaleString()}원 · 월세 ${maxRent5.toLocaleString()}원 (신규 임차인용 매물 조건은 자유롭게 입력 가능)</span>`);
      } else {
        $nr("nrCurTermsHint").innerHTML = capHtml;
      }
      const lm = isOcc ? { ...r, ...(r.next_terms || {}), ...(r.next_listing || {}) } : r;
      $nr("nrCat").value = lm.room_category || "주거용 원룸";
      $nr("nrDep").value = lm.deposit;
      $nr("nrRent").value = lm.monthly_rent;
      $nr("nrMaint").value = lm.maintenance_fee;
      $nr("nrClean").value = Number(lm.cleaning_fee || 0);
      $nr("nrPayTiming").value = lm.pay_timing === "선불" ? "선불" : "후불";
      $nr("nrArea").value = lm.area_sqm;
      $nr("nrDir").value = lm.direction || "";
      $nr("nrFloor").value = lm.floor;
      $nr("nrTotalFloors").value = lm.total_floors || 0;
      $nr("nrDesc").value = lm.status_description || "";
      applyListingSpecToForm(lm);
      const af = lm.available_from || "";
      const mDate = af.match(/\d{4}-\d{2}-\d{2}/);
      const alertHit = listingAlerts.find((a) => a.room_no === r.room_no);
      const plannedDate = (alertHit && /^\d{4}-\d{2}-\d{2}$/.test(alertHit.move_out_date || ""))
        ? alertHit.move_out_date
        : (r.expiry_check && /^\d{4}-\d{2}-\d{2}$/.test(r.expiry_check.planned_move_out_date || "") ? r.expiry_check.planned_move_out_date : "");
      const expDate = r.contract && /^\d{4}-\d{2}-\d{2}$/.test(r.contract.expiry_date || "") ? r.contract.expiry_date : "";
      if (isOcc) {
        $nr("nrAvailNow").checked = false;
        $nr("nrAvailNow").disabled = true;
        $nr("nrAvail").value = mDate ? mDate[0] : (plannedDate || expDate);
        if (alertHit || (r.expiry_check && r.expiry_check.tenant_plan === "MOVE_OUT")) {
          $nr("nrPreMoveout").checked = true;
        }
      } else {
        $nr("nrAvailNow").disabled = false;
        const isDate = Boolean(mDate);
        $nr("nrAvailNow").checked = !isDate;
        $nr("nrAvail").value = isDate ? mDate[0] : "";
      }
      syncAvailInputs();
    });

    const pickRoomByNo = (roomNo) => {
      const target = rooms.find((x) => x.room_no === roomNo);
      if (!target) return;
      $nr("nrRoom").value = target.id;
      $nr("nrRoom").dispatchEvent(new Event("change"));
      $nr("nrRoom").scrollIntoView({ behavior: "smooth", block: "center" });
    };
    elTabContent.querySelectorAll(".nr-alert-pick").forEach((btn) => {
      btn.addEventListener("click", () => pickRoomByNo(btn.dataset.room));
    });
    if (S.listingTargetRoomNo) {
      const targetNo = S.listingTargetRoomNo;
      S.listingTargetRoomNo = "";
      pickRoomByNo(targetNo);
    }

    $nr("btnPreviewListingPdf").addEventListener("click", function () {
      const r = roomById($nr("nrRoom").value);
      if (!r) return;
      Bass.withLock(this, () => openLessorTermsPdf(r.id), "PDF 생성 중...");
    });

    const btnLedger = $nr("btnLookupLedger");
    if (btnLedger) {
      btnLedger.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const sel = $nr("nrRoom").value;
          const picked = roomById(sel);
          const roomNo = sel === "__new__" ? $nr("nrNo").value.trim() : (picked ? picked.room_no : "");
          const qs = new URLSearchParams({
            room_id: picked ? picked.id : "",
            room_no: roomNo,
            branch: S.currentBranch || S.branch || "",
          });
          const res = await Bass.api(APP_ID, `/public-data/building-ledger?${qs.toString()}`);
          const bl = (res && res.ledger) || {};
          const stEl = $nr("nrLedgerStatus");
          if (bl.available) {
            if (Number(bl.exclusive_area_m2 || 0) > 0) $nr("nrArea").value = bl.exclusive_area_m2;
            if (Number(bl.total_floors || 0) > 0) $nr("nrTotalFloors").value = bl.total_floors;
            const warn = bl.is_violation || bl.is_illegal_residential;
            if (stEl) {
              stEl.style.color = warn ? "#b91c1c" : "#15803d";
              stEl.textContent = `${bl.main_purpose || "-"} · 지상 ${bl.total_floors || 0}층${bl.exclusive_area_m2 ? ` · 전용 ${bl.exclusive_area_m2}㎡` : ""} · ${bl.violation_label || ""}`;
            }
            Bass.updateAppAlert(warn ? "warning" : "success", warn ? (bl.violation_label || "건축물대장 확인 필요") : "국토부 건축물대장 정보를 자동 반영했습니다.");
          } else {
            if (stEl) {
              stEl.style.color = "#475569";
              stEl.textContent = bl.notice || "건축물대장 정보를 조회하지 못했습니다.";
            }
            Bass.updateAppAlert("info", bl.notice || "공공데이터 API 키 설정 후 실시간 조회됩니다.");
          }
        }, "조회 중...");
      });
    }

    $nr("btnUnpublishRoom").addEventListener("click", function () {
      const r = roomById($nr("nrRoom").value);
      if (!r) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/publish`, {
          method: "POST",
          body: { is_published: false },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
      });
    });

    $nr("btnCreateRoom").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const sel = $nr("nrRoom").value;
        const picked = roomById(sel);
        const roomNo = sel === "__new__" ? $nr("nrNo").value.trim() : (picked ? picked.room_no : "");
        if (!roomNo) {
          Bass.updateAppAlert("warning", sel === "__new__" ? "새 호실 번호를 입력해 주세요." : "등록할 호실을 선택해 주세요.");
          return;
        }
        const isOcc = Boolean(picked && picked.is_occupied);
        if (isOcc && !$nr("nrPreMoveout").checked) {
          Bass.updateAppAlert("warning", "입주 중인 호실은 세입자의 전출 계획 확정 확인을 체크해 주세요.");
          return;
        }
        const isNewRoom = sel === "__new__" || !picked;
        const regChkEl = $nr("nrRegAccuracyChk");
        const hasCheckedReg = Boolean(picked && picked.registry_checked && picked.registry_info);
        if (!isNewRoom) {
          if (!hasCheckedReg) {
            Bass.updateAppAlert("warning", "확정된 등기부등본이 없습니다. 먼저 [📜 등기부등본 등재]를 완료한 뒤 매물을 등록해 주세요.");
            return;
          }
          if (!regChkEl || !regChkEl.checked) {
            Bass.updateAppAlert("warning", "업로드한 등기부등본이 현재 상태와 다름없음을 확인·책임 동의에 체크해 주세요.");
            if (regChkEl) regChkEl.focus();
            return;
          }
          const rrcap = picked && picked.registered_rental_cap;
          if (rrcap && rrcap.registered && rrcap.has_prev_contract) {
            const depVal = Number($nr("nrDep").value || 0);
            const rentVal = Number($nr("nrRent").value || 0);
            if (rrcap.max_deposit != null && depVal > Number(rrcap.max_deposit)) {
              Bass.updateAppAlert("warning", `등록 민간임대주택 5% 상한 초과: 보증금은 ${Number(rrcap.max_deposit).toLocaleString()}원 이하로 입력해 주세요.`);
              return;
            }
            if (rrcap.max_monthly_rent != null && rentVal > Number(rrcap.max_monthly_rent)) {
              Bass.updateAppAlert("warning", `등록 민간임대주택 5% 상한 초과: 월세는 ${Number(rrcap.max_monthly_rent).toLocaleString()}원 이하로 입력해 주세요.`);
              return;
            }
          }
        }
        const avail = $nr("nrAvailNow").checked ? "즉시입주" : $nr("nrAvail").value;
        if (!avail || (isOcc && avail === "즉시입주")) {
          Bass.updateAppAlert("warning", isOcc ? "입주 중인 호실은 전출 후 입주가능일을 지정해 주세요." : "입주가능일을 고르거나 '즉시입주'를 체크해 주세요.");
          return;
        }
        const cat = $nr("nrCat").value;
        const listing_spec = collectListingSpecFromForm();
        const res = await Bass.api(APP_ID, "/rooms", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            room_no: roomNo,
            room_category: cat,
            vat_applicable: cat === "상가/사무실",
            deposit: Number($nr("nrDep").value || 0),
            monthly_rent: Number($nr("nrRent").value || 0),
            maintenance_fee: Number($nr("nrMaint").value || 0),
            cleaning_fee: Number($nr("nrClean").value || 0),
            pay_timing: $nr("nrPayTiming").value || "후불",
            area_sqm: Number($nr("nrArea").value || 0),
            direction: $nr("nrDir").value,
            floor: Number($nr("nrFloor").value || 0),
            total_floors: Number($nr("nrTotalFloors").value || 0),
            available_from: avail,
            status_description: $nr("nrDesc").value.trim() || "신규 등록 호실",
            listing_spec,
            is_published: !isNewRoom,
            pre_moveout_notice: isOcc ? Boolean($nr("nrPreMoveout").checked) : null,
            registry_accuracy_confirmed: Boolean(regChkEl && regChkEl.checked),
            require_registry: !isNewRoom,
          },
        });
        Bass.updateAppAlert("success", isNewRoom
          ? `${roomNo}호를 비공개 상태로 생성했습니다. 이어서 등기부등본을 등재한 뒤 매물로 공개해 주세요.`
          : res.message);
        await L.refresh();
        if (isNewRoom) {
          S.listingTargetRoomNo = roomNo;
          openRoomRegistryModal(roomNo);
        } else if (res.room && res.room.id) {
          showPromoModal(res.room.id, res.room.room_no);
        }
      });
    });

    elTabContent.querySelectorAll(".btn-dl-save").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const inp = elTabContent.querySelector(`.dl-inp[data-id="${btn.dataset.id}"]`);
          const res = await Bass.api(APP_ID, `/rooms/${btn.dataset.id}/doorlock`, {
            method: "POST",
            body: { new_pwd: inp.value.trim() },
          });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        });
      });
    });

    const regVal = (cls, id) => elTabContent.querySelector(`.${cls}[data-id="${id}"]`);
    elTabContent.querySelectorAll(".btn-reg-guide").forEach((btn) => {
      btn.addEventListener("click", () => {
        openRegistryGuideModal({
          bldgAddr,
          roomId: btn.dataset.roomId || "",
          roomNo: btn.dataset.roomNo || "",
          rooms,
        });
      });
    });
    elTabContent.querySelectorAll(".btn-reg-view").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, () => openLessorRegistryDoc(btn.dataset.id), "불러오는 중...");
      });
    });
    elTabContent.querySelectorAll(".btn-reg-read").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const file = regVal("reg-file", btn.dataset.id).files[0];
          if (!file) { Bass.updateAppAlert("warning", "등기사항증명서 파일(PDF·사진)을 먼저 골라 주세요."); return; }
          if (file.size > 10 * 1024 * 1024) { Bass.updateAppAlert("warning", "파일은 10MB 이하만 가능합니다."); return; }
          const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
          const res = await Bass.api(APP_ID, `/rooms/${btn.dataset.id}/registry/read`, { method: "POST", body: { attachment_data_url: dataUrl, consent: regVal("reg-consent", btn.dataset.id).checked } });
          Bass.updateAppAlert("success", res.message);
          S.regOpen = true; await L.refresh();
        });
      });
    });
    elTabContent.querySelectorAll(".btn-reg-confirm").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/rooms/${btn.dataset.id}/registry/confirm`, { method: "POST", body: { checked_original: regVal("reg-orig", btn.dataset.id).checked, all_rooms: regVal("reg-all", btn.dataset.id).checked } });
          Bass.updateAppAlert("success", res.message);
          S.regOpen = true; await L.refresh();
        });
      });
    });
  }

  function openRoomRegistryModal(roomNo) {
    const rooms = (S.dash && S.dash.rooms) || [];
    const r = rooms.find((x) => String(x.room_no) === String(roomNo));
    if (!r) return;
    const bldg = (S.dash && S.dash.building) || {};
    const bldgAddr = String(bldg.address || "").trim();
    const roomAddr = roomAddressForIros(bldgAddr, r.room_no);
    const ri = r.registry_info || {};
    const st = ri.status || "";
    const E = Bass.escapeHtml;

    const risks = (ri.risks || []).map((x) => `<li style="color:${x.level === "high" ? "var(--err)" : x.level === "caution" ? "var(--warn, #b45309)" : "inherit"};">${E(x.text)}</li>`).join("");
    const pendingBox = st === "pending"
      ? `<div style="padding:12px 14px;border-radius:12px;background:#fffbeb;border:1.5px solid var(--primary);margin-bottom:12px;line-height:1.65;">
           <div style="font-weight:800;color:#92400e;margin-bottom:4px;">🤖 AI 분석 결과 — 확인 후 완료해 주세요</div>
           <div>소유자: <strong>${E(ri.owner_name || "읽지 못함")}</strong> ${ri.owner_matches ? "✅ 임대인과 같음" : "<span style='color:var(--err);font-weight:700;'>⚠️ 임대인과 다름 — 등록할 수 없습니다</span>"}</div>
           <div>유효 근저당: <strong>${ri.mortgage_count || 0}건 / ${Number(ri.mortgage_amount || 0).toLocaleString()}원</strong> · 압류·신탁: <strong>${E(ri.seizure_or_trust || "없음")}</strong></div>
           ${risks ? `<ul style="margin:6px 0 6px 18px;padding:0;">${risks}</ul>` : ""}
           <label style="display:flex;gap:8px;align-items:flex-start;min-height:36px;margin-top:8px;font-weight:700;cursor:pointer;">
             <input type="checkbox" id="rmRegOrig" style="margin-top:3px;width:18px;height:18px;flex:none;">
             <span>이상 없음을 확인합니다.</span>
           </label>
           <label style="display:flex;gap:8px;align-items:center;min-height:34px;cursor:pointer;">
             <input type="checkbox" id="rmRegAll" style="width:17px;height:17px;" ${(S.dash && S.dash.building && S.dash.building.is_multifamily) ? "checked" : ""}>
             <span>같은 건물의 모든 호실에 적용 (다가구·원룸 1회 등록)</span>
           </label>
           <button id="rmRegConfirm" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:44px;margin-top:8px;" ${ri.owner_matches ? "" : "disabled"}>✅ 완료</button>
         </div>`
      : "";

    const body = openModal(`📤 ${E(r.room_no)}호 등기부등본 등록`, `
      <div style="font-size:13px;line-height:1.65;">
        ${roomAddr ? `<div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;">📍 ${E(roomAddr)}</div>` : ""}
        ${pendingBox}
        <div style="padding:12px 14px;border-radius:12px;border:1px solid var(--border,#e2e8f0);background:var(--surface-2,#f8fafc);display:flex;flex-direction:column;gap:8px;">
          <button type="button" id="rmRegIrosOpen" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;">🏛️ 주소 복사하고 법원등기소 열기 ↗</button>
          <div class="bass-muted" style="font-size:12px;line-height:1.5;">
            열람 후 <strong>PDF 저장(PC)</strong> 또는 <strong>열람 화면 캡처(스크린샷)·촬영 사진</strong>을 올려도 AI가 판독합니다.
          </div>
          <input type="file" id="rmRegFile" accept="application/pdf,image/*" class="bass-input">
          <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;cursor:pointer;">
            <input type="checkbox" id="rmRegConsent" checked> AI 읽기에 동의(파일이 AI 서비스로 전송됩니다)
          </label>
          <button type="button" id="rmRegUpload" class="bass-btn" style="width:100%;min-height:42px;">📤 업로드 · AI 분석</button>
        </div>
      </div>
    `);

    const irosBtn = body.querySelector("#rmRegIrosOpen");
    if (irosBtn) irosBtn.addEventListener("click", () => {
      openIrosWithAddress(roomAddr || bldgAddr, `${r.room_no}호`);
    });
    const confBtn = body.querySelector("#rmRegConfirm");
    if (confBtn) confBtn.addEventListener("click", function () {
      const origChk = body.querySelector("#rmRegOrig");
      if (!origChk || !origChk.checked) {
        Bass.updateAppAlert("warning", "'이상 없음을 확인합니다.'에 체크해 주세요.");
        if (origChk) origChk.focus();
        return;
      }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/rooms/${r.id}/registry/confirm`, {
          method: "POST",
          body: { checked_original: true, all_rooms: body.querySelector("#rmRegAll").checked },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        closeModal();
      });
    });
    const upBtn = body.querySelector("#rmRegUpload");
    if (upBtn) upBtn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const file = body.querySelector("#rmRegFile").files[0];
        if (!file) { Bass.updateAppAlert("warning", "등기사항증명서 파일(PDF·사진)을 먼저 골라 주세요."); return; }
        if (file.size > 10 * 1024 * 1024) { Bass.updateAppAlert("warning", "파일은 10MB 이하만 가능합니다."); return; }
        const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
        const res = await Bass.api(APP_ID, `/rooms/${r.id}/registry/read`, {
          method: "POST",
          body: { attachment_data_url: dataUrl, consent: body.querySelector("#rmRegConsent").checked },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        openRoomRegistryModal(r.room_no);
      });
    });
  }

  function openRoomBuildingLedgerModal(roomNo) {
    const rooms = (S.dash && S.dash.rooms) || [];
    const r = rooms.find((x) => String(x.room_no) === String(roomNo));
    if (!r) return;
    const bldg = (S.dash && S.dash.building) || {};
    const bldgAddr = String(bldg.address || "").trim();
    const roomAddr = roomAddressForIros(bldgAddr, r.room_no);
    const bi = r.building_ledger_info || {};
    const st = bi.status || "";
    const E = Bass.escapeHtml;

    const risks = (bi.risks || []).map((x) =>
      `<li style="color:${x.level === "high" ? "var(--err)" : x.level === "caution" ? "var(--warn, #b45309)" : "inherit"};">${E(x.text)}</li>`
    ).join("");
    const areaText = bi.exclusive_area_sqm
      ? `${bi.exclusive_area_sqm}㎡${bi.exclusive_area_pyeong ? ` (약 ${bi.exclusive_area_pyeong}평)` : ""}`
      : "-";

    const confirmedBox = (r.building_ledger_checked && st === "confirmed")
      ? `<div style="padding:11px 13px;border-radius:12px;background:${bi.is_violating_building ? "#fef2f2" : "#ecfdf5"};border:1px solid ${bi.is_violating_building ? "#fecaca" : "#86efac"};margin-bottom:12px;line-height:1.65;">
           <div style="font-weight:800;color:${bi.is_violating_building ? "#991b1b" : "#166534"};margin-bottom:4px;">
             ${bi.is_violating_building ? "🚨 위반건축물 표기 감지" : "✅ 건축물대장 확인 완료"} (${E(bi.verified_at || "-")})
           </div>
           <div>용도: <strong>${E(bi.unit_use || bi.main_use || "-")}</strong> · 전용면적: <strong>${E(areaText)}</strong> · 사용승인: <strong>${E(bi.approval_date || "-")}</strong></div>
           ${bi.file ? `<button type="button" id="rmBldViewDoc" class="bass-btn bass-btn--sm" style="margin-top:8px;">📄 등재된 원본 보기</button>` : ""}
         </div>`
      : "";

    const pendingBox = st === "pending"
      ? `<div style="padding:12px 14px;border-radius:12px;background:#fffbeb;border:1.5px solid var(--primary);margin-bottom:12px;line-height:1.65;">
           <div style="font-weight:800;color:#92400e;margin-bottom:4px;">🤖 AI 분석 결과 — 확인 후 완료해 주세요</div>
           <div>위반건축물: <strong>${bi.is_violating_building ? "🚨 있음" + (bi.violation_detail ? ` (${E(bi.violation_detail)})` : "") : "✅ 없음"}</strong></div>
           <div>주용도 · 호실용도: <strong>${E(bi.unit_use || bi.main_use || "읽지 못함")}</strong> · 전용면적: <strong>${E(areaText)}</strong></div>
           <div>사용승인일: <strong>${E(bi.approval_date || "-")}</strong> · 소유자: <strong>${E(bi.owner_name || "-")}</strong></div>
           ${risks ? `<ul style="margin:6px 0 6px 18px;padding:0;">${risks}</ul>` : ""}
           ${bi.file ? `<button type="button" id="rmBldViewDoc" class="bass-btn bass-btn--sm" style="margin:4px 0 6px;">📄 업로드 파일 확인</button>` : ""}
           <label style="display:flex;gap:8px;align-items:flex-start;min-height:36px;margin-top:6px;font-weight:700;cursor:pointer;">
             <input type="checkbox" id="rmBldOrig" style="margin-top:3px;width:18px;height:18px;flex:none;">
             <span>이상 없음을 확인합니다.</span>
           </label>
           <label style="display:flex;gap:8px;align-items:center;min-height:34px;cursor:pointer;">
             <input type="checkbox" id="rmBldAll" style="width:17px;height:17px;" ${(S.dash && S.dash.building && S.dash.building.is_multifamily) ? "checked" : ""}>
             <span>같은 건물의 모든 호실에 적용 (다가구·원룸 1회 등록)</span>
           </label>
           <button id="rmBldConfirm" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:44px;margin-top:8px;">✅ 완료</button>
         </div>`
      : "";

    const body = openModal(`🏢 ${E(r.room_no)}호 건축물대장 등록`, `
      <div style="font-size:13px;line-height:1.65;">
        ${roomAddr ? `<div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;">📍 ${E(roomAddr)}</div>` : ""}
        ${confirmedBox}
        ${pendingBox}
        <div style="padding:12px 14px;border-radius:12px;border:1px solid var(--border,#e2e8f0);background:var(--surface-2,#f8fafc);display:flex;flex-direction:column;gap:8px;">
          <button type="button" id="rmBldGovOpen" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;">🏛️ 주소 복사하고 정부24 건축물대장 열기 ↗</button>
          <div class="bass-muted" style="font-size:12px;line-height:1.5;">
            정부24에서 무료 발급 후 <strong>PDF</strong> 또는 <strong>캡처 사진</strong>을 올려 주세요. (보안 PDF 오류 시 [PDF 인쇄]·캡처)
          </div>
          <input type="file" id="rmBldFile" accept="application/pdf,image/*" class="bass-input">
          <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;cursor:pointer;">
            <input type="checkbox" id="rmBldConsent" checked> AI 읽기에 동의(파일이 AI 서비스로 전송됩니다)
          </label>
          <button type="button" id="rmBldUpload" class="bass-btn" style="width:100%;min-height:42px;">📤 업로드 · AI 분석</button>
        </div>
      </div>
    `);

    const govBtn = body.querySelector("#rmBldGovOpen");
    if (govBtn) govBtn.addEventListener("click", () => {
      const addr = roomAddr || bldgAddr;
      if (addr) copyAddressSync(addr);
      const govUrl = (window.R3RegistryGuide && window.R3RegistryGuide.GOV_BUILDING_URL) || "https://www.gov.kr/mw/AA020InfoCappView.do?CappBizCD=15000000098";
      const w = window.open(govUrl, "_blank");
      if (w) { try { w.opener = null; } catch (_) {} }
      Bass.updateAppAlert("success", addr ? `${r.room_no}호 주소(${addr})를 복사하고 정부24를 열었습니다.` : "정부24를 열었습니다.");
    });

    const viewBtn = body.querySelector("#rmBldViewDoc");
    if (viewBtn) viewBtn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const headers = {};
        const tk = Bass.token();
        if (tk) headers["Authorization"] = "Bearer " + tk;
        const resp = await fetch(`/api/rent3_lessor/rooms/${encodeURIComponent(r.id)}/building-ledger/doc`, { headers });
        if (!resp.ok) throw new Error("건축물대장 원본 파일을 열 수 없습니다.");
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }, "여는 중…");
    });

    const confBtn = body.querySelector("#rmBldConfirm");
    if (confBtn) confBtn.addEventListener("click", function () {
      const origChk = body.querySelector("#rmBldOrig");
      if (!origChk || !origChk.checked) {
        Bass.updateAppAlert("warning", "'이상 없음을 확인합니다.'에 체크해 주세요.");
        if (origChk) origChk.focus();
        return;
      }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/rooms/${r.id}/building-ledger/confirm`, {
          method: "POST",
          body: { checked_original: true, all_rooms: body.querySelector("#rmBldAll").checked },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        closeModal();
      });
    });

    const upBtn = body.querySelector("#rmBldUpload");
    if (upBtn) upBtn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const file = body.querySelector("#rmBldFile").files[0];
        if (!file) { Bass.updateAppAlert("warning", "건축물대장 파일(PDF·사진)을 먼저 골라 주세요."); return; }
        if (file.size > 10 * 1024 * 1024) { Bass.updateAppAlert("warning", "파일은 10MB 이하만 가능합니다."); return; }
        const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(file); });
        const res = await Bass.api(APP_ID, `/rooms/${r.id}/building-ledger/read`, {
          method: "POST",
          body: { attachment_data_url: dataUrl, consent: body.querySelector("#rmBldConsent").checked },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        openRoomBuildingLedgerModal(r.room_no);
      });
    });
  }

  function openRoomDoorlockParkingModal(roomNo) {
    const rooms = (S.dash && S.dash.rooms) || [];
    const r = rooms.find((x) => String(x.room_no) === String(roomNo));
    if (!r) return;
    const bldg = (S.dash && S.dash.building) || {};
    const E = Bass.escapeHtml;
    const isOcc = Boolean(r.is_occupied && r.tenant);
    const carNo = (r.tenant && r.tenant.car_number) ? String(r.tenant.car_number) : "";
    const body = openModal(`🔑 ${E(r.room_no)}호 도어락 · 주차`, `
      <div style="font-size:13.5px;line-height:1.65;">
        <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,#f8fafc);margin-bottom:10px;">
          <div style="font-weight:800;margin-bottom:6px;">🚪 세대 도어락 비밀번호</div>
          <div style="font-size:13px;margin-bottom:8px;">현재 비밀번호: <code style="font-size:15px;font-weight:800;">${E(r.doorlock_pwd || "미설정")}</code></div>
          <div class="bass-row" style="gap:6px;">
            <input id="dpDoorPwd" class="bass-input" style="flex:1;min-width:0;" value="${E(r.doorlock_pwd || "")}" placeholder="예: 2580*">
            <button id="dpDoorSave" class="bass-btn bass-btn--primary" type="button" style="min-height:42px;">비번 변경</button>
          </div>
          <div class="bass-muted" style="font-size:12px;margin-top:6px;">변경하면 임차인 앱의 출입 정보에도 즉시 반영됩니다.</div>
        </div>

        <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border);margin-bottom:10px;">
          <div style="font-weight:800;margin-bottom:6px;">🚗 등록 차량 · 주차</div>
          ${isOcc ? `
            <div style="font-size:13px;margin-bottom:8px;">입주자: <strong>${E((r.contract && r.contract.tenant_name) || (r.tenant && r.tenant.name) || "-")}</strong> · 현재 등록차량: <strong>${E(carNo || "미등록")}</strong></div>
            <div class="bass-row" style="gap:6px;">
              <input id="dpCarNo" class="bass-input" style="flex:1;min-width:0;" value="${E(carNo)}" placeholder="차량번호 (예: 12가 3456 · 비우면 해제)">
              <button id="dpCarSave" class="bass-btn bass-btn--primary" type="button" style="min-height:42px;">차량 저장</button>
            </div>
          ` : `
            <div class="bass-muted" style="font-size:12.5px;">공실 상태입니다. 입주 후 임차인 또는 임대인이 등록 차량을 기록할 수 있습니다.</div>
          `}
        </div>

        <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:#f8fafc;font-size:12.5px;">
          <div>🏢 <strong>건물 공동현관:</strong> <code>${E(bldg.common_entrance_pwd || "-")}</code> · <strong>Wi-Fi:</strong> <code>${E(bldg.wifi_info || "-")}</code></div>
        </div>
      </div>
    `);

    body.querySelector("#dpDoorSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const pwd = body.querySelector("#dpDoorPwd").value.trim();
        if (!pwd) { Bass.updateAppAlert("warning", "새 도어락 비밀번호를 입력해 주세요."); return; }
        const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/doorlock`, {
          method: "POST",
          body: { new_pwd: pwd },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        openRoomDoorlockParkingModal(r.room_no);
      });
    });

    const carBtn = body.querySelector("#dpCarSave");
    if (carBtn) {
      carBtn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const val = body.querySelector("#dpCarNo").value.trim();
          const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/vehicle`, {
            method: "POST",
            body: { car_number: val },
          });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
          openRoomDoorlockParkingModal(r.room_no);
        });
      });
    }
  }

  Object.assign(L, {
    bizPickerHtml, bindBizPicker, bizDataUrl,
    renderApplication, renderFranchiseBanner,
    showPromoModal, showBuildingModal, showBizRegModal, showTenantBizRegModal,
    openRoomRegistryModal, openRoomBuildingLedgerModal, openRoomDoorlockParkingModal,
    renderRoomsTab,
  });
})();
