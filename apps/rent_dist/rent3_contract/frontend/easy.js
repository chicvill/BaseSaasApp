/* apps/rent_dist/rent3_contract/frontend/easy.js — 은행 비대면 개설식 로그인 없는 가계약·현장 본계약 위저드 */
(function () {
  "use strict";

  const API = "/api/rent3_contract/precontract";
  const params = new URLSearchParams(window.location.search);
  const host = document.getElementById("ezHost");
  const alertEl = document.getElementById("ezAlert");
  const roomChip = document.getElementById("ezRoomChip");
  const modeTabs = document.getElementById("ezModeTabs");

  const S = {
    mode: params.get("id") || params.get("resume") ? "resume" : "new",
    branch: params.get("branch") || "main",
    roomNo: params.get("room") || "",
    pcId: params.get("id") || "",
    room: null,
    step: 1,
    form: {
      name: "",
      phone: "",
      pin: "",
      consent_privacy: false,
      consent_precontract: false,
      consent_direct: false,
      registry_checked: false,
      terms_checked: false,
      precontract_checked: false,
      visit_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      visit_time: "오후 2시",
      move_in_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      lease_term_months: 12,
      memo: "",
    },
    pc: null,
    pcToken: "",
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtWon(n) {
    const v = Number(n || 0);
    return `${v.toLocaleString("ko-KR")}원`;
  }
  function showAlert(kind, msg) {
    alertEl.className = "ez-alert" + (kind ? ` is-${kind}` : "");
    alertEl.textContent = msg || "";
  }
  async function api(path, opts) {
    const resp = await fetch(API + path, Object.assign({ headers: { "Content-Type": "application/json" } }, opts || {}));
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || data.detail || "요청을 처리하지 못했습니다.");
    return data;
  }

  function syncTabs() {
    modeTabs.querySelectorAll(".ez-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.mode === S.mode));
  }
  modeTabs.addEventListener("click", (e) => {
    const b = e.target.closest(".ez-tab");
    if (!b) return;
    S.mode = b.dataset.mode;
    showAlert("", "");
    syncTabs();
    render();
  });

  function render() {
    syncTabs();
    if (S.pc) { renderActivePrecontract(); return; }
    if (S.mode === "resume") { renderLookup(); return; }
    if (!S.room) {
      host.innerHTML = `<div style="text-align:center;padding:24px 8px;">
        <div style="font-size:15px;font-weight:800;margin-bottom:8px;">매물 정보를 불러올 수 없습니다</div>
        <div style="font-size:13px;color:#64748b;margin-bottom:14px;">포털 매물 목록에서 원하시는 호실을 선택한 뒤 신청해 주세요.</div>
        <a href="/rent3/" class="ez-btn ez-btn--pri" style="display:inline-flex;align-items:center;justify-content:center;padding:0 18px;text-decoration:none;">매물 목록으로 이동 →</a>
      </div>`;
      return;
    }
    const r = S.room;
    const pct = Math.round((S.step / 5) * 100);
    const header = `<div class="ez-prog"><div class="ez-prog__bar" style="width:${pct}%;"></div></div>
      <span class="ez-step-tag">${S.step} / 5 단계 · ${esc(r.building_name)} ${esc(r.room_no)}호</span>`;

    if (S.step === 1) {
      const allAgree = S.form.consent_privacy && S.form.consent_precontract && S.form.consent_direct;
      host.innerHTML = `${header}
        <h2 class="ez-title">본인 정보 입력 &amp; 필수 동의</h2>
        <p class="ez-sub">로그인 없이 바로 가계약(방문 예약)을 진행합니다.</p>
        <div class="ez-field"><label>본인 이름</label><input id="fName" class="ez-input" value="${esc(S.form.name)}" placeholder="예: 홍길동"></div>
        <div class="ez-field"><label>휴대폰 번호</label><input id="fPhone" type="tel" inputmode="tel" class="ez-input" value="${esc(S.form.phone)}" placeholder="010-0000-0000"></div>
        <div class="ez-field"><label>재방문 확인용 숫자 4자리 <span style="font-weight:400;color:#64748b;">(방문 후 이어하기용)</span></label><input id="fPin" type="password" inputmode="numeric" maxlength="4" class="ez-input" value="${esc(S.form.pin)}" placeholder="숫자 4자리"></div>
        <label class="ez-check-box ${allAgree ? "is-checked" : ""}" id="lblAllAgree">
          <input type="checkbox" id="chkAllAgree" ${allAgree ? "checked" : ""}>
          <span>필수 약관 전체 동의 (3건)</span>
        </label>
        <details style="font-size:12.5px;color:#475569;margin-bottom:8px;">
          <summary style="cursor:pointer;font-weight:700;">약관 상세 보기 ›</summary>
          <div style="margin-top:6px;line-height:1.65;padding:8px 10px;background:#f8fafc;border-radius:10px;">
            1. <strong>개인정보 수집·이용 동의</strong>: 방문 안내·계약 체결·보관·연말정산 발급 목적 (<a href="/rent3/privacy.html" target="_blank" rel="noopener">전문</a>)<br>
            2. <strong>가계약(선착순) 동의</strong>: 방문 예약 성격이며 중복 신청 시 계약금(10%) 선착순 입금 확인자에게 우선권이 있습니다.<br>
            3. <strong>직거래 전자계약 고지</strong>: 공인중개사가 아닌 직거래 지원 도구이며, 현장 확인 및 당사자 서명으로 계약이 성립합니다.
          </div>
        </details>
        <div class="ez-actions"><button type="button" id="btnNext1" class="ez-btn ez-btn--pri">다음 →</button></div>`;
      const chkAll = document.getElementById("chkAllAgree");
      chkAll.addEventListener("change", () => {
        const v = chkAll.checked;
        S.form.consent_privacy = v; S.form.consent_precontract = v; S.form.consent_direct = v;
        document.getElementById("lblAllAgree").classList.toggle("is-checked", v);
      });
      document.getElementById("btnNext1").addEventListener("click", () => {
        S.form.name = document.getElementById("fName").value.trim();
        S.form.phone = document.getElementById("fPhone").value.trim();
        S.form.pin = document.getElementById("fPin").value.trim();
        showAlert("", "");
        if (S.form.name.length < 2) { showAlert("err", "본인 이름을 2자 이상 입력해 주세요."); return; }
        if (S.form.phone.replace(/\D/g, "").length < 9) { showAlert("err", "휴대폰 번호를 정확히 입력해 주세요."); return; }
        if (!/^\d{4}$/.test(S.form.pin)) { showAlert("err", "재방문 확인용 숫자 4자리를 입력해 주세요."); return; }
        if (!(S.form.consent_privacy && S.form.consent_precontract && S.form.consent_direct)) { showAlert("err", "필수 약관 전체 동의에 체크해 주세요."); return; }
        S.step = 2; render();
      });
      return;
    }

    if (S.step === 2) {
      const pv = r.lessor_registry_preview || null;
      const docUrl = (pv && pv.has_file && pv.doc_url) ? pv.doc_url : "";
      host.innerHTML = `${header}
        <h2 class="ez-title">등기부등본 확인 체크</h2>
        <p class="ez-sub">가계약 단계에서는 임대인이 미리 이상 없음을 확인해 제시한 등기부 정보를 확인합니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>건물명 / 호실</span><strong>${esc(r.building_name)} ${esc(r.room_no)}호</strong></div>
          <div class="ez-info-row"><span>소재지</span><strong>${esc(r.address || "현장 확인")}</strong></div>
          <div class="ez-info-row"><span>임대인 사전 확인</span><strong>${(pv && pv.clean_title) || r.registry_verified ? "✅ 임대인 이상 없음 확인됨" : "✅ 임대인 제시 등기부 (현장 대조)"}</strong></div>
          ${pv ? `
            ${pv.verified_at ? `<div class="ez-info-row"><span>확인일</span><strong>${esc(pv.verified_at)}</strong></div>` : ""}
            ${pv.owner_name ? `<div class="ez-info-row"><span>갑구 소유자</span><strong>${esc(pv.owner_name)}</strong></div>` : ""}
            <div class="ez-info-row"><span>을구 근저당</span><strong>${Number(pv.mortgage_count || 0)}건 · ${fmtWon(pv.mortgage_amount || 0)}</strong></div>
            <div class="ez-info-row"><span>압류 · 가압류 · 신탁</span><strong>${esc(pv.seizure_or_trust || "없음")}</strong></div>
          ` : ""}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button type="button" id="btnOpenRegistryModal" class="ez-btn ez-btn--pri" style="min-height:44px;font-size:14px;">🛡️ 등기클린 · 임대인 등기부등본 열기</button>
            ${docUrl ? `<a href="${esc(docUrl)}" target="_blank" rel="noopener" class="ez-btn ez-btn--sm" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:44px;font-size:13.5px;">📄 원본 새 창 ↗</a>` : ""}
          </div>
          <div style="margin-top:10px;font-size:12.5px;color:#475569;line-height:1.55;">
            • 가계약에서는 <strong>임대인이 미리 이상 없음을 체크하여 제시한 등기부등본</strong>을 확인하고 진행합니다.<br>
            • <strong>잔금 처리 전</strong>에는 반드시 임차인 본인이 대법원 인터넷등기소(<a href="http://www.iros.go.kr" target="_blank" rel="noopener">iros.go.kr</a>)에서 직접 열람하여 소유자 일치 및 근저당·압류 변동 여부를 최종 확인 체크해 주세요.
          </div>
        </div>
        <label class="ez-check-box ${S.form.registry_checked ? "is-checked" : ""}" id="lblReg">
          <input type="checkbox" id="chkReg" ${S.form.registry_checked ? "checked" : ""}>
          <span>임대인이 제시한 등기부등본(이상 없음)을 확인했으며, 잔금 처리 전 본인이 직접 열람하여 최종 확인하겠습니다.</span>
        </label>
        <div class="ez-actions">
          <button type="button" id="btnPrev" class="ez-btn ez-btn--sm">← 이전</button>
          <button type="button" id="btnNext2" class="ez-btn ez-btn--pri">다음 →</button>
        </div>`;
      const btnReg = document.getElementById("btnOpenRegistryModal");
      if (btnReg) {
        btnReg.addEventListener("click", () => {
          if (window.R3ListingModal && window.R3ListingModal.openRegistryPreview) {
            window.R3ListingModal.openRegistryPreview(r, {});
          } else if (docUrl) {
            window.open(docUrl, "_blank", "noopener");
          } else {
            showAlert("err", "등록된 등기부등본 파일이 없습니다. 현장 방문 시 확인해 주세요.");
          }
        });
      }
      const chk = document.getElementById("chkReg");
      chk.addEventListener("change", () => { S.form.registry_checked = chk.checked; document.getElementById("lblReg").classList.toggle("is-checked", chk.checked); });
      document.getElementById("btnPrev").addEventListener("click", () => { S.step = 1; showAlert("", ""); render(); });
      document.getElementById("btnNext2").addEventListener("click", () => {
        if (!S.form.registry_checked) { showAlert("err", "등기부등본 확인 체크를 해 주세요."); return; }
        showAlert("", ""); S.step = 3; render();
      });
      return;
    }

    if (S.step === 3) {
      host.innerHTML = `${header}
        <h2 class="ez-title">임대조건 확인 체크</h2>
        <p class="ez-sub">임대인이 제시한 호실 조건을 확인해 주세요.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>임차 보증금</span><strong>${fmtWon(r.deposit)}</strong></div>
          <div class="ez-info-row"><span>계약금 (10%)</span><strong style="color:#1d4ed8;">${fmtWon(r.contract_deposit)}</strong></div>
          <div class="ez-info-row"><span>월세 / 납부</span><strong>${fmtWon(r.monthly_rent)} (${esc(r.pay_timing)})</strong></div>
          <div class="ez-info-row"><span>관리비</span><strong>${fmtWon(r.maintenance_fee)}</strong></div>
          ${r.cleaning_fee > 0 ? `<div class="ez-info-row"><span>퇴실 청소비</span><strong>${fmtWon(r.cleaning_fee)}</strong></div>` : ""}
          <div class="ez-info-row"><span>기본 계약기간</span><strong>${S.form.lease_term_months}개월</strong></div>
        </div>
        <label class="ez-check-box ${S.form.terms_checked ? "is-checked" : ""}" id="lblTerms">
          <input type="checkbox" id="chkTerms" ${S.form.terms_checked ? "checked" : ""}>
          <span>위 임대조건(보증금·월세·관리비)을 확인했습니다.</span>
        </label>
        <div class="ez-actions">
          <button type="button" id="btnPrev" class="ez-btn ez-btn--sm">← 이전</button>
          <button type="button" id="btnNext3" class="ez-btn ez-btn--pri">다음 →</button>
        </div>`;
      const chk = document.getElementById("chkTerms");
      chk.addEventListener("change", () => { S.form.terms_checked = chk.checked; document.getElementById("lblTerms").classList.toggle("is-checked", chk.checked); });
      document.getElementById("btnPrev").addEventListener("click", () => { S.step = 2; showAlert("", ""); render(); });
      document.getElementById("btnNext3").addEventListener("click", () => {
        if (!S.form.terms_checked) { showAlert("err", "임대조건 확인 체크를 해 주세요."); return; }
        showAlert("", ""); S.step = 4; render();
      });
      return;
    }

    if (S.step === 4) {
      host.innerHTML = `${header}
        <h2 class="ez-title">가계약서 확인 체크</h2>
        <p class="ez-sub">방문 전 가계약(방문 예약) 핵심 조항을 확인해 주세요.</p>
        <div class="ez-info-list" style="font-size:13px;">
          • <strong>목적물:</strong> ${esc(r.building_name)} ${esc(r.room_no)}호<br>
          • <strong>신청인:</strong> ${esc(S.form.name)} (${esc(S.form.phone)})<br>
          • <strong>선착순 확정 원칙:</strong> 동일 호실에 2명 이상 가계약 신청 시, 현장 방문 후 <strong>계약금(${fmtWon(r.contract_deposit)})을 먼저 입금 확인</strong>받은 신청인으로 본계약이 확정되며 나머지 신청은 자동 마감됩니다.<br>
          • <strong>본계약 체결:</strong> 현장 방문 후 시설·옵션 확인 체크 + 전자서명 + 임대인 최종 승인 시 본계약 및 회원가입이 완료됩니다.
        </div>
        <label class="ez-check-box ${S.form.precontract_checked ? "is-checked" : ""}" id="lblPre">
          <input type="checkbox" id="chkPre" ${S.form.precontract_checked ? "checked" : ""}>
          <span>위 가계약서 내용 및 선착순 원칙에 동의합니다.</span>
        </label>
        <div class="ez-actions">
          <button type="button" id="btnPrev" class="ez-btn ez-btn--sm">← 이전</button>
          <button type="button" id="btnNext4" class="ez-btn ez-btn--pri">다음 →</button>
        </div>`;
      const chk = document.getElementById("chkPre");
      chk.addEventListener("change", () => { S.form.precontract_checked = chk.checked; document.getElementById("lblPre").classList.toggle("is-checked", chk.checked); });
      document.getElementById("btnPrev").addEventListener("click", () => { S.step = 3; showAlert("", ""); render(); });
      document.getElementById("btnNext4").addEventListener("click", () => {
        if (!S.form.precontract_checked) { showAlert("err", "가계약서 확인 체크를 해 주세요."); return; }
        showAlert("", ""); S.step = 5; render();
      });
      return;
    }

    host.innerHTML = `${header}
      <h2 class="ez-title">방문 일정 등록</h2>
      <p class="ez-sub">방을 직접 보러 오실 날짜와 시간을 선택하면 가계약이 완료됩니다.</p>
      <div class="ez-field"><label>방문 희망 날짜</label><input id="fVDate" type="date" class="ez-input" value="${esc(S.form.visit_date)}"></div>
      <div class="ez-field"><label>방문 희망 시간</label><input id="fVTime" class="ez-input" value="${esc(S.form.visit_time)}" placeholder="예: 오후 2시"></div>
      <div class="ez-field"><label>입주 희망일</label><input id="fMDate" type="date" class="ez-input" value="${esc(S.form.move_in_date)}"></div>
      <div class="ez-field"><label>임대인 전달 메모 (선택)</label><input id="fMemo" class="ez-input" value="${esc(S.form.memo)}" placeholder="예: 주차 가능 여부 확인 희망"></div>
      <div class="ez-actions">
        <button type="button" id="btnPrev" class="ez-btn ez-btn--sm">← 이전</button>
        <button type="button" id="btnSubmitPre" class="ez-btn ez-btn--pri">✅ 가계약 완료하기</button>
      </div>`;
    document.getElementById("btnPrev").addEventListener("click", () => { S.step = 4; showAlert("", ""); render(); });
    document.getElementById("btnSubmitPre").addEventListener("click", async function () {
      S.form.visit_date = document.getElementById("fVDate").value;
      S.form.visit_time = document.getElementById("fVTime").value.trim();
      S.form.move_in_date = document.getElementById("fMDate").value;
      S.form.memo = document.getElementById("fMemo").value.trim();
      if (!S.form.visit_date) { showAlert("err", "방문 희망 날짜를 선택해 주세요."); return; }
      this.disabled = true;
      showAlert("", "");
      try {
        const res = await api("/submit", {
          method: "POST",
          body: JSON.stringify({
            branch: S.branch,
            room_no: r.room_no,
            applicant_name: S.form.name,
            applicant_phone: S.form.phone,
            pin: S.form.pin,
            visit_date: S.form.visit_date,
            visit_time: S.form.visit_time,
            move_in_date: S.form.move_in_date,
            lease_term_months: S.form.lease_term_months,
            applicant_memo: S.form.memo,
            checks: {
              consent_privacy: true,
              consent_precontract: true,
              consent_direct: true,
              registry_checked: true,
              terms_checked: true,
              precontract_checked: true,
            },
          }),
        });
        S.pc = res.precontract;
        S.pcToken = res.pc_token;
        S.mode = "resume";
        showAlert("ok", res.message);
        render();
      } catch (err) {
        showAlert("err", err.message);
        this.disabled = false;
      }
    });
  }

  function renderLookup() {
    host.innerHTML = `
      <span class="ez-step-tag">방문 후 이어하기</span>
      <h2 class="ez-title">내 가계약 불러오기</h2>
      <p class="ez-sub">가계약 시 입력한 <strong>휴대폰 번호 + 숫자 4자리</strong>로 로그인 없이 바로 이어서 진행합니다.</p>
      <div class="ez-field"><label>휴대폰 번호</label><input id="luPhone" type="tel" inputmode="tel" class="ez-input" placeholder="010-0000-0000"></div>
      <div class="ez-field"><label>4자리 비밀번호</label><input id="luPin" type="password" inputmode="numeric" maxlength="4" class="ez-input" placeholder="숫자 4자리"></div>
      <div class="ez-actions"><button type="button" id="btnLookup" class="ez-btn ez-btn--pri">🔑 내 가계약 열기 →</button></div>`;
    document.getElementById("btnLookup").addEventListener("click", async function () {
      const phone = document.getElementById("luPhone").value.trim();
      const pin = document.getElementById("luPin").value.trim();
      showAlert("", "");
      this.disabled = true;
      try {
        const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone, pin, pc_id: S.pcId }) });
        S.pc = res.precontract;
        S.pcToken = res.pc_token;
        render();
      } catch (err) {
        showAlert("err", err.message);
        this.disabled = false;
      }
    });
  }

  function renderActivePrecontract() {
    const p = S.pc;
    roomChip.textContent = `${p.building_name} ${p.room_no}호`;
    if (p.status === "COMPLETED") {
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#ecfdf5;color:#065f46;">🎉 본계약 · 회원가입 완료</span>
        <h2 class="ez-title">${esc(p.building_name)} ${esc(p.room_no)}호 계약 완료!</h2>
        <p class="ez-sub">임대인 최종 승인 및 계약금 확인이 완료되어 정식 계약서 봉인과 임차인 회원가입이 자동 완료되었습니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>보증금 / 월세</span><strong>${fmtWon(p.deposit)} / ${fmtWon(p.monthly_rent)}</strong></div>
          <div class="ez-info-row"><span>입주 예정일</span><strong>${esc(p.move_in_date)} (${p.lease_term_months}개월)</strong></div>
          <div class="ez-info-row"><span>로그인 아이디(번호)</span><strong>${esc(p.applicant_phone)}</strong></div>
        </div>
        <div class="ez-actions">
          <a href="/rent3/?login=1" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">🔑 내 집 앱 로그인하기 →</a>
        </div>`;
      return;
    }
    if (p.status === "CLOSED_BY_OTHER" || p.status === "CANCELLED") {
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#fef2f2;color:#991b1b;">마감 안내</span>
        <h2 class="ez-title">${p.status === "CLOSED_BY_OTHER" ? "선착순 계약 마감" : "가계약 취소됨"}</h2>
        <p class="ez-sub">${esc(p.close_reason || "해당 가계약은 종료되었습니다.")}</p>
        <div class="ez-actions"><a href="/rent3/" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">다른 빈집 보기 →</a></div>`;
      return;
    }
    if (p.status === "ONSITE_READY") {
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">⏳ 임대인 최종 승인 대기</span>
        <h2 class="ez-title">현장 확인 · 전자서명 완료</h2>
        <p class="ez-sub">계약금 <strong>${fmtWon(p.contract_deposit)}</strong> 입금 후 임대인이 확인·승인하면 본계약과 회원가입이 즉시 완료됩니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>예약번호</span><strong>${esc(p.code)}</strong></div>
          <div class="ez-info-row"><span>전자서명</span><strong>${esc(p.tenant_signature)} ✅</strong></div>
        </div>
        <div class="ez-actions"><button type="button" id="btnRefreshSt" class="ez-btn ez-btn--pri">🔄 승인 상태 새로고침</button></div>`;
      document.getElementById("btnRefreshSt").addEventListener("click", async () => {
        try {
          const pin = S.form.pin || window.prompt("4자리 비밀번호를 입력해 주세요.") || "";
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin, pc_id: p.id }) });
          S.pc = res.precontract; S.pcToken = res.pc_token; render();
        } catch (err) { showAlert("err", err.message); }
      });
      return;
    }

    host.innerHTML = `
      <span class="ez-step-tag" style="background:#ecfdf5;color:#065f46;">✅ 가계약 접수 완료 (예약번호 ${esc(p.code)})</span>
      <h2 class="ez-title">방문 후 시설 확인 · 본계약</h2>
      <p class="ez-sub">방문일 <strong>${esc(p.visit_date)} ${esc(p.visit_time)}</strong>에 현장에서 시설을 확인하신 뒤 아래 체크와 서명을 진행해 주세요.</p>
      <div class="ez-info-list">
        <div class="ez-info-row"><span>호실 / 조건</span><strong>${esc(p.room_no)}호 · 보 ${fmtWon(p.deposit)} / 월 ${fmtWon(p.monthly_rent)}</strong></div>
        <div class="ez-info-row"><span>계약금 (10%)</span><strong style="color:#1d4ed8;">${fmtWon(p.contract_deposit)} (선착순 확정)</strong></div>
      </div>
      <label class="ez-check-box" id="lblOnId"><input type="checkbox" id="chkOnId"><span>임대인과 현장에서 신분증을 상호 확인했습니다.</span></label>
      <label class="ez-check-box" id="lblOnFac"><input type="checkbox" id="chkOnFac"><span>호실 시설·옵션·벽지 상태를 직접 확인했습니다.</span></label>
      <div class="ez-field"><label>시설·옵션 메모 (선택)</label><input id="fFacMemo" class="ez-input" placeholder="예: 에어컨·냉장고·도어락 정상 작동 확인"></div>
      <div class="ez-field"><label>전자서명 (본인 실명 입력)</label><input id="fSig" class="ez-input" value="${esc(p.applicant_name)}" placeholder="본인 성명"></div>
      <div class="ez-field"><label>회원가입 비밀번호 설정 <span style="font-weight:400;color:#64748b;">(영문+숫자 8자 이상 · 계약 완료 시 자동 가입)</span></label><input id="fNewPw" type="password" class="ez-input" placeholder="예: MyHome2026"></div>
      <div class="ez-actions">
        <button type="button" id="btnCancelPc" class="ez-btn ez-btn--sm">취소</button>
        <button type="button" id="btnOnsiteSign" class="ez-btn ez-btn--pri">✍️ 현장 확인 완료 · 서명 제출</button>
      </div>`;
    ["chkOnId", "chkOnFac"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener("change", () => el.closest("label").classList.toggle("is-checked", el.checked));
    });
    document.getElementById("btnCancelPc").addEventListener("click", async () => {
      if (!window.confirm("가계약 신청을 취소할까요?")) return;
      try {
        const res = await api(`/${encodeURIComponent(p.id)}/cancel`, { method: "POST", body: JSON.stringify({ pc_token: S.pcToken }) });
        S.pc = res.precontract; render();
      } catch (err) { showAlert("err", err.message); }
    });
    document.getElementById("btnOnsiteSign").addEventListener("click", async function () {
      const idOk = document.getElementById("chkOnId").checked;
      const facOk = document.getElementById("chkOnFac").checked;
      const sig = document.getElementById("fSig").value.trim();
      const memo = document.getElementById("fFacMemo").value.trim();
      const pw = document.getElementById("fNewPw").value.trim();
      showAlert("", "");
      if (!idOk || !facOk) { showAlert("err", "현장 신분증 확인 및 시설·옵션 확인을 모두 체크해 주세요."); return; }
      if (sig.length < 2) { showAlert("err", "전자서명(본인 성명)을 입력해 주세요."); return; }
      this.disabled = true;
      try {
        const res = await api(`/${encodeURIComponent(p.id)}/onsite-sign`, {
          method: "POST",
          body: JSON.stringify({
            pc_token: S.pcToken,
            onsite_id_checked: true,
            onsite_facility_checked: true,
            signature_name: sig,
            facility_memo: memo,
            new_password: pw,
          }),
        });
        S.pc = res.precontract;
        showAlert("ok", res.message);
        render();
      } catch (err) {
        showAlert("err", err.message);
        this.disabled = false;
      }
    });
  }

  (async function init() {
    if (S.mode === "new" && S.roomNo) {
      try {
        const res = await api(`/room-info?branch=${encodeURIComponent(S.branch)}&room_no=${encodeURIComponent(S.roomNo)}`);
        S.room = res.room;
        roomChip.textContent = `${S.room.building_name} ${S.room.room_no}호`;
      } catch (err) {
        showAlert("err", err.message);
      }
    }
    render();
  })();
})();
