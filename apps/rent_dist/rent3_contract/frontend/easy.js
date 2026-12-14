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
    _waitTimer: null,
  };

  function copyTextToClipboard(text) {
    const t = String(text || "").trim();
    if (!t) return Promise.resolve(false);
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(t).then(() => true, () => false);
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return Promise.resolve(ok);
    } catch (_) {
      return Promise.resolve(false);
    }
  }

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
    if (S.pc) {
      if (S.mode === "new") { renderOnlineStatus(); return; }
      renderActivePrecontract();
      return;
    }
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
    const pv = r.lessor_registry_preview || null;
    const docUrl = (pv && pv.has_file && pv.doc_url) ? pv.doc_url : "";
    const allAgreed = Boolean(
      S.form.consent_privacy && S.form.consent_precontract && S.form.consent_direct
      && S.form.registry_checked && S.form.terms_checked && S.form.precontract_checked
    );

    host.innerHTML = `
      <span class="ez-step-tag">⚡ 1분 간편 가계약 · ${esc(r.building_name)} ${esc(r.room_no)}호</span>
      <h2 class="ez-title">로그인 없이 바로 가계약</h2>
      <p class="ez-sub">매물 상세의 조건을 확인하셨다면 아래 정보 입력과 동의 1번으로 방문 예약(가계약)이 완료됩니다.</p>

      <div class="ez-info-list" style="padding:10px 12px;">
        <div class="ez-info-row"><span>보증금 / 월세</span><strong>${fmtWon(r.deposit)} / ${fmtWon(r.monthly_rent)} (${esc(r.pay_timing)})</strong></div>
        <div class="ez-info-row"><span>관리비 / 계약금(10%)</span><strong>${fmtWon(r.maintenance_fee)} / <span style="color:#1d4ed8;">${fmtWon(r.contract_deposit)}</span></strong></div>
        <div class="ez-info-row"><span>등기부 사전 확인</span><strong>${(pv && pv.clean_title) || r.registry_verified ? "🛡️ 임대인 이상 없음 확인됨" : "✅ 임대인 제시 등기부"}</strong></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
          <button type="button" id="btnOpenRegistryModal" class="ez-btn ez-btn--sm" style="flex:1;min-height:40px;font-size:13px;">🛡️ 등기부등본 보기</button>
          ${docUrl ? `<a href="${esc(docUrl)}" target="_blank" rel="noopener" class="ez-btn ez-btn--sm" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:40px;font-size:13px;">📄 원본 ↗</a>` : ""}
        </div>
      </div>

      <div class="ez-field"><label>본인 이름</label><input id="fName" class="ez-input" value="${esc(S.form.name)}" placeholder="예: 홍길동"></div>
      <div class="ez-field"><label>휴대폰 번호</label><input id="fPhone" type="tel" inputmode="tel" class="ez-input" value="${esc(S.form.phone)}" placeholder="010-0000-0000"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="ez-field"><label>방문 날짜</label><input id="fVDate" type="date" class="ez-input" value="${esc(S.form.visit_date)}"></div>
        <div class="ez-field"><label>방문 시간</label><input id="fVTime" class="ez-input" value="${esc(S.form.visit_time)}" placeholder="예: 오후 2시"></div>
      </div>
      <div class="ez-field"><label>재방문 확인용 숫자 4자리 <span style="font-weight:400;color:#64748b;">(며칠 뒤 현장 이어하기용)</span></label><input id="fPin" type="password" inputmode="numeric" maxlength="4" class="ez-input" value="${esc(S.form.pin)}" placeholder="숫자 4자리"></div>

      <details style="font-size:12.5px;color:#475569;margin-bottom:10px;">
        <summary style="cursor:pointer;font-weight:700;">입주 희망일 · 전달 메모 입력 (선택) ›</summary>
        <div style="margin-top:8px;padding:10px;background:#f8fafc;border-radius:10px;">
          <div class="ez-field"><label>입주 희망일</label><input id="fMDate" type="date" class="ez-input" value="${esc(S.form.move_in_date)}"></div>
          <div class="ez-field" style="margin-bottom:0;"><label>임대인 전달 메모</label><input id="fMemo" class="ez-input" value="${esc(S.form.memo)}" placeholder="예: 주차 가능 여부 확인 희망"></div>
        </div>
      </details>

      <label class="ez-check-box ${allAgreed ? "is-checked" : ""}" id="lblAgreeOne">
        <input type="checkbox" id="chkAgreeOne" ${allAgreed ? "checked" : ""}>
        <span>매물 상세의 모든 조건(임대조건·시설옵션·표준특약·임대인 제시 등기부등본)을 충분히 검토하고 동의하며, 개인정보 수집·이용 및 계약금(10%) 선착순 확정 원칙에 동의합니다.</span>
      </label>

      <details style="font-size:12.5px;color:#475569;margin-bottom:10px;">
        <summary style="cursor:pointer;font-weight:700;">ⓘ 필수 약관 · 잔금 전 등기부 직접 열람 안내 보기 ›</summary>
        <div style="margin-top:6px;line-height:1.65;padding:8px 10px;background:#f8fafc;border-radius:10px;">
          1. <strong>개인정보 수집·이용</strong>: 방문 안내·계약 체결·보관 목적 (<a href="/rent3/privacy.html" target="_blank" rel="noopener">전문</a>)<br>
          2. <strong>선착순 확정 원칙</strong>: 동일 호실 중복 가계약 시, 현장 방문 후 <strong>계약금(${fmtWon(r.contract_deposit)})을 먼저 입금 확인</strong>받은 신청인으로 본계약이 확정되며 나머지 신청은 자동 마감됩니다.<br>
          3. <strong>등기부등본 확인</strong>: 가계약은 임대인이 사전 확인한 등기부를 기준으로 진행하며, <strong>잔금 입금 전</strong>에는 반드시 임차인 본인이 대법원 인터넷등기소(<a href="http://www.iros.go.kr" target="_blank" rel="noopener">iros.go.kr</a>)에서 직접 열람하여 최종 확인합니다.<br>
          4. <strong>직거래 전자계약 고지</strong>: 현장 방문 후 시설·옵션 확인 + 신분증 대조 + 전자서명 + 임대인 승인 시 본계약 및 회원가입이 완료됩니다.
        </div>
      </details>

      <div class="ez-actions">
        <button type="button" id="btnSubmitPre" class="ez-btn ez-btn--pri">✅ 가계약 완료하기 (방문 예약)</button>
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

    const chkOne = document.getElementById("chkAgreeOne");
    chkOne.addEventListener("change", () => {
      const v = chkOne.checked;
      S.form.consent_privacy = v;
      S.form.consent_precontract = v;
      S.form.consent_direct = v;
      S.form.registry_checked = v;
      S.form.terms_checked = v;
      S.form.precontract_checked = v;
      document.getElementById("lblAgreeOne").classList.toggle("is-checked", v);
    });

    document.getElementById("btnSubmitPre").addEventListener("click", async function () {
      S.form.name = document.getElementById("fName").value.trim();
      S.form.phone = document.getElementById("fPhone").value.trim();
      S.form.pin = document.getElementById("fPin").value.trim();
      S.form.visit_date = document.getElementById("fVDate").value;
      S.form.visit_time = document.getElementById("fVTime").value.trim() || "협의";
      const elMDate = document.getElementById("fMDate");
      const elMemo = document.getElementById("fMemo");
      if (elMDate) S.form.move_in_date = elMDate.value;
      if (elMemo) S.form.memo = elMemo.value.trim();

      showAlert("", "");
      if (S.form.name.length < 2) { showAlert("err", "본인 이름을 2자 이상 입력해 주세요."); return; }
      if (S.form.phone.replace(/\D/g, "").length < 9) { showAlert("err", "휴대폰 번호를 정확히 입력해 주세요."); return; }
      if (!S.form.visit_date) { showAlert("err", "방문 날짜를 선택해 주세요."); return; }
      if (!/^\d{4}$/.test(S.form.pin)) { showAlert("err", "재방문 확인용 숫자 4자리를 입력해 주세요."); return; }
      if (!chkOne.checked) { showAlert("err", "모든 조건 확인 및 동의 체크박스를 선택해 주세요."); return; }

      this.disabled = true;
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
        try { localStorage.setItem("r3_easy_last_phone", S.form.phone); } catch (_) {}
        S.mode = "new";
        showAlert("ok", res.message);
        render();
      } catch (err) {
        showAlert("err", err.message);
        this.disabled = false;
      }
    });
  }

  function visitReplyBannerHtml(p) {
    if (!p || !p.lessor_visit_reply) return "";
    return `
      <div style="margin:10px 0;padding:11px 13px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13px;line-height:1.6;">
        <div style="font-weight:800;margin-bottom:2px;">💬 임대인 방문 확인 응답</div>
        <div>${esc(p.lessor_visit_reply)}</div>
        ${p.lessor_visit_replied_at ? `<div style="font-size:11.5px;color:#047857;margin-top:2px;">${esc(String(p.lessor_visit_replied_at).slice(0, 16).replace("T", " "))}</div>` : ""}
      </div>`;
  }

  function renderOnlineStatus() {
    if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
    const p = S.pc;
    roomChip.textContent = `${p.building_name} ${p.room_no}호`;
    const stMap = {
      PRE_BOOKED: { tag: "✅ 온라인 계약 완료 · 방문 대기", bg: "#ecfdf5", fg: "#065f46" },
      ONSITE_READY: { tag: "⏳ 현장 서명 완료 · 임대인 승인 대기", bg: "#eff6ff", fg: "#1d4ed8" },
      COMPLETED: { tag: "🎉 본계약 · 회원가입 확정", bg: "#ecfdf5", fg: "#065f46" },
      CLOSED_BY_OTHER: { tag: "선착순 타계약 마감", bg: "#fef2f2", fg: "#991b1b" },
      CANCELLED: { tag: "취소됨", bg: "#fef2f2", fg: "#991b1b" },
    };
    const st = stMap[p.status] || { tag: p.status, bg: "#f1f5f9", fg: "#334155" };
    host.innerHTML = `
      <span class="ez-step-tag" style="background:${st.bg};color:${st.fg};">${esc(st.tag)}</span>
      <h2 class="ez-title">온라인 계약 상태 확인</h2>
      <p class="ez-sub">예약번호 <strong>${esc(p.code)}</strong>로 온라인 계약이 접수되어 있습니다.</p>
      <div class="ez-info-list">
        <div class="ez-info-row"><span>호실</span><strong>${esc(p.building_name)} ${esc(p.room_no)}호</strong></div>
        <div class="ez-info-row"><span>신청인</span><strong>${esc(p.applicant_name)} (${esc(p.applicant_phone)})</strong></div>
        <div class="ez-info-row"><span>보증금 / 월세</span><strong>${fmtWon(p.deposit)} / ${fmtWon(p.monthly_rent)} (${esc(p.pay_timing || "후불")})</strong></div>
        <div class="ez-info-row"><span>관리비 / 계약금(10%)</span><strong>${fmtWon(p.maintenance_fee)} / <span style="color:#1d4ed8;">${fmtWon(p.contract_deposit)}</span></strong></div>
        <div class="ez-info-row"><span>방문 일정</span><strong>${esc(p.visit_date)} ${esc(p.visit_time)}</strong></div>
        ${p.move_in_date ? `<div class="ez-info-row"><span>입주 희망일</span><strong>${esc(p.move_in_date)} (${p.lease_term_months || 12}개월)</strong></div>` : ""}
        <div class="ez-info-row"><span>조건 · 등기부 · 약관</span><strong>✅ 확인 및 동의 완료</strong></div>
      </div>
      ${visitReplyBannerHtml(p)}
      <div class="ez-actions">
        ${S.room ? `<button type="button" id="btnNewForm" class="ez-btn ez-btn--sm">새로 신청</button>` : ""}
        <button type="button" id="btnGoOnsite" class="ez-btn ez-btn--pri">🤝 방문 대면 계약 진행 →</button>
      </div>`;
    if (p.status === "PRE_BOOKED" && !p.lessor_visit_reply && S.form.pin) {
      S._waitTimer = setInterval(async () => {
        try {
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin: S.form.pin, pc_id: p.id }) });
          if (res && res.precontract && (res.precontract.lessor_visit_reply || res.precontract.status !== "PRE_BOOKED")) {
            if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
            S.pc = res.precontract;
            S.pcToken = res.pc_token;
            render();
          }
        } catch (_) {}
      }, 6000);
    }
    document.getElementById("btnGoOnsite").addEventListener("click", () => {
      if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
      S.mode = "resume";
      showAlert("", "");
      render();
    });
    const btnNew = document.getElementById("btnNewForm");
    if (btnNew) {
      btnNew.addEventListener("click", () => {
        if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
        S.pc = null;
        S.pcToken = "";
        showAlert("", "");
        render();
      });
    }
  }

  function renderLookup() {
    let savedPhone = "";
    try { savedPhone = localStorage.getItem("r3_easy_last_phone") || ""; } catch (_) {}
    host.innerHTML = `
      <span class="ez-step-tag">🤝 방문 대면 계약</span>
      <h2 class="ez-title">온라인 계약 불러오기</h2>
      <p class="ez-sub">온라인 계약 시 입력한 <strong>휴대폰 번호 + 숫자 4자리</strong>로 로그인 없이 바로 방문 대면 계약을 진행합니다.</p>
      <div class="ez-field"><label>휴대폰 번호</label><input id="luPhone" type="tel" inputmode="tel" class="ez-input" value="${esc(savedPhone)}" placeholder="010-0000-0000"></div>
      <div class="ez-field"><label>4자리 비밀번호</label><input id="luPin" type="password" inputmode="numeric" maxlength="4" class="ez-input" placeholder="숫자 4자리"></div>
      <div class="ez-actions"><button type="button" id="btnLookup" class="ez-btn ez-btn--pri">🤝 방문 대면 계약 열기 →</button></div>`;
    if (savedPhone) {
      const pinEl = document.getElementById("luPin");
      if (pinEl) setTimeout(() => pinEl.focus(), 50);
    }
    document.getElementById("btnLookup").addEventListener("click", async function () {
      const phone = document.getElementById("luPhone").value.trim();
      const pin = document.getElementById("luPin").value.trim();
      showAlert("", "");
      this.disabled = true;
      try {
        const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone, pin, pc_id: S.pcId }) });
        S.pc = res.precontract;
        S.pcToken = res.pc_token;
        S.form.pin = pin;
        try { localStorage.setItem("r3_easy_last_phone", phone); } catch (_) {}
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
        <div class="ez-actions" style="flex-direction:column;">
          ${p.created_contract_id ? `<a href="${API}/${encodeURIComponent(p.id)}/contract.pdf?pc_token=${encodeURIComponent(S.pcToken || "")}" target="_blank" rel="noopener" class="ez-btn" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">📥 계약서 · 계약금 영수증 PDF 저장</a>` : ""}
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
    if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
    if (p.status === "ONSITE_READY") {
      const depSent = Boolean(p.deposit_sent_at);
      const acctTxt = p.lessor_account || "임대인 안내 계좌";
      const copyTarget = `${p.lessor_account_raw || acctTxt} ${p.contract_deposit}원`.trim();
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">${depSent ? "⏳ 임대인 계약금 입금 확인 대기" : "💸 계약금 송금 단계"}</span>
        <h2 class="ez-title">현장 확인 · 전자서명 완료</h2>
        <p class="ez-sub">아래 계좌로 계약금 <strong>${fmtWon(p.contract_deposit)}</strong>을 송금하신 뒤 <strong>[계약금 송금 완료 알리기]</strong>를 눌러 주세요. 임대인이 입금을 확인하면 본계약과 회원가입이 자동으로 완료됩니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>예약번호</span><strong>${esc(p.code)}</strong></div>
          <div class="ez-info-row"><span>입금 계좌</span><strong>${esc(acctTxt)}</strong></div>
          <div class="ez-info-row"><span>계약금 (10%)</span><strong style="color:#dc2626;">${fmtWon(p.contract_deposit)}</strong></div>
          <div class="ez-info-row"><span>로그인 아이디(예정)</span><strong>${esc(p.applicant_phone)}</strong></div>
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;margin-top:12px;">
          <button type="button" id="btnCopyDepAcct" class="ez-btn">📋 계좌 · 금액 복사</button>
          ${depSent
            ? `<div style="padding:11px 13px;border-radius:12px;background:#dcfce7;border:1px solid #86efac;color:#166534;font-size:13px;line-height:1.6;">
                 <strong>✅ 계약금 송금 완료 알림을 보냈습니다.</strong><br>
                 임대인이 입금을 확인·승인하면 이 화면이 자동으로 본계약 완료 단계로 넘어갑니다.
               </div>`
            : `<button type="button" id="btnMarkDepSent" class="ez-btn ez-btn--pri">💸 계약금 송금 완료 알리기</button>`}
          <button type="button" id="btnRefreshSt" class="ez-btn ez-btn--sm">🔄 승인 상태 새로고침</button>
        </div>`;
      document.getElementById("btnCopyDepAcct").addEventListener("click", () => {
        copyTextToClipboard(copyTarget).then((ok) => {
          showAlert("ok", ok ? `입금 계좌와 금액(${copyTarget})을 복사했습니다. 은행 앱에 붙여넣기 하세요.` : `입금 정보: ${copyTarget}`);
        });
      });
      const markBtn = document.getElementById("btnMarkDepSent");
      if (markBtn) {
        markBtn.addEventListener("click", async function () {
          this.disabled = true;
          try {
            const res = await api(`/${encodeURIComponent(p.id)}/deposit-sent`, {
              method: "POST",
              body: JSON.stringify({ pc_token: S.pcToken, phone: p.applicant_phone, pin: S.form.pin || "" }),
            });
            S.pc = res.precontract;
            showAlert("ok", res.message || "계약금 송금 완료를 임대인에게 알렸습니다.");
            render();
          } catch (err) {
            showAlert("err", err.message);
            this.disabled = false;
          }
        });
      }
      const doRefresh = async (silent) => {
        try {
          const pin = S.form.pin || (silent ? "" : (window.prompt("4자리 비밀번호를 입력해 주세요.") || ""));
          if (!pin) return;
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin, pc_id: p.id }) });
          if (res && res.precontract && (!silent || res.precontract.status !== "ONSITE_READY")) {
            if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
            S.pc = res.precontract; S.pcToken = res.pc_token; render();
          }
        } catch (err) { if (!silent) showAlert("err", err.message); }
      };
      document.getElementById("btnRefreshSt").addEventListener("click", () => doRefresh(false));
      if (S.form.pin) {
        S._waitTimer = setInterval(() => doRefresh(true), 5000);
      }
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
      ${visitReplyBannerHtml(p)}
      <label class="ez-check-box" id="lblOnId"><input type="checkbox" id="chkOnId"><span>임대인과 현장에서 신분증을 상호 확인했습니다.</span></label>
      <label class="ez-check-box" id="lblOnFac"><input type="checkbox" id="chkOnFac"><span>호실 시설·옵션·벽지 상태를 직접 확인했습니다.</span></label>
      <div class="ez-field"><label>시설·옵션 메모 (선택)</label><input id="fFacMemo" class="ez-input" placeholder="예: 에어컨·냉장고·도어락 정상 작동 확인"></div>
      <div class="ez-field"><label>전자서명 (본인 실명 입력)</label><input id="fSig" class="ez-input" value="${esc(p.applicant_name)}" placeholder="본인 성명"></div>
      <div class="ez-info-list" style="background:#eff6ff;border-color:#bfdbfe;font-size:12.5px;line-height:1.6;">
        <div style="font-weight:800;color:#1e3a8a;margin-bottom:4px;">✨ 입주 회원 특혜 안내</div>
        • 🔑 <strong>도어락 · 공동현관 번호 비대면 안전 수령</strong> (잔금 확인 즉시 개방)<br>
        • 📄 <strong>계약서 · 영수증 PDF 영구 보관</strong> 및 연말정산 납부확인서 원클릭 발급<br>
        • 💰 <strong>월세 · 관리비 수납 실시간 확인</strong> 및 임대인 1:1 채팅<br>
        • 🔁 <strong>만기 연장 · 재계약(5% 상한 보호)</strong> 비대면 간편 처리
      </div>
      <label class="ez-check-box" id="lblMemberAgree"><input type="checkbox" id="chkMemberAgree"><span>위 입주 회원 혜택을 확인했으며, 계약금 확인 시 임차인 회원 자동 등록에 동의합니다.</span></label>
      <div class="ez-field"><label>회원가입 비밀번호 설정 <span style="font-weight:400;color:#64748b;">(영문+숫자 8자 이상 · 로그인 아이디: ${esc(p.applicant_phone)})</span></label><input id="fNewPw" type="password" class="ez-input" placeholder="예: hong1234"></div>
      <div class="ez-field"><label>비밀번호 확인</label><input id="fNewPw2" type="password" class="ez-input" placeholder="비밀번호를 한 번 더 입력해 주세요"></div>
      <div class="ez-actions">
        <button type="button" id="btnCancelPc" class="ez-btn ez-btn--sm">취소</button>
        <button type="button" id="btnOnsiteSign" class="ez-btn ez-btn--pri">✍️ 현장 확인 완료 · 서명 제출</button>
      </div>`;
    ["chkOnId", "chkOnFac", "chkMemberAgree"].forEach((id) => {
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
      const memOk = document.getElementById("chkMemberAgree").checked;
      const sig = document.getElementById("fSig").value.trim();
      const memo = document.getElementById("fFacMemo").value.trim();
      const pw = document.getElementById("fNewPw").value.trim();
      const pw2 = document.getElementById("fNewPw2").value.trim();
      showAlert("", "");
      if (!idOk || !facOk) { showAlert("err", "현장 신분증 확인 및 시설·옵션 확인을 모두 체크해 주세요."); return; }
      if (!memOk) { showAlert("err", "입주 회원 혜택 확인 및 자동 회원가입 동의에 체크해 주세요."); return; }
      if (sig.length < 2) { showAlert("err", "전자서명(본인 성명)을 입력해 주세요."); return; }
      if (pw !== pw2) { showAlert("err", "비밀번호와 비밀번호 확인이 일치하지 않습니다."); return; }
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
