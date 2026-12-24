/* apps/rent_dist/rent3_contract/frontend/easy.js — 은행 비대면 개설식 로그인 없는 가계약·현장 본계약 위저드 */
(function () {
  "use strict";

  const API = "/api/rent3_contract/precontract";
  const params = new URLSearchParams(window.location.search);
  const host = document.getElementById("ezHost");
  const alertEl = document.getElementById("ezAlert");
  const roomChip = document.getElementById("ezRoomChip");
  const modeTabs = document.getElementById("ezModeTabs");

  const _renPair = String(params.get("t") || "").split(".");
  const _tSid = _renPair.length === 2 ? _renPair[0].trim() : "";
  const _tTok = _renPair.length === 2 ? _renPair[1].trim() : "";
  const S = {
    mode: params.get("id") || params.get("resume") ? "resume" : "new",
    branch: params.get("branch") || "main",
    roomNo: params.get("room") || "",
    pcId: params.get("id") || "",
    isRenewalPage: /\/renewal\.html$/i.test(window.location.pathname) || params.has("renewal") || params.has("t"),
    renewalId: params.get("renewal") || _tSid,
    rtok: params.get("rtok") || _tTok,
    renewal: null,
    renewalLoadError: "",
    renewalPhone: "",
    renewalSignupDeclined: false,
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
  let ezAlertTimer = null;
  function showAlert(kind, msg) {
    if (ezAlertTimer) { clearTimeout(ezAlertTimer); ezAlertTimer = null; }
    alertEl.className = "ez-alert" + (kind ? ` is-${kind}` : "");
    if (!msg) {
      alertEl.innerHTML = "";
      return;
    }
    alertEl.innerHTML = `<span style="flex:1;word-break:keep-all;">${kind === "err" ? "⚠️ " : "✅ "}${esc(msg)}</span><button type="button" class="ez-alert__close">확인</button>`;
    const closeBtn = alertEl.querySelector(".ez-alert__close");
    if (closeBtn) closeBtn.addEventListener("click", () => showAlert("", ""));
    if (kind === "ok") {
      ezAlertTimer = setTimeout(() => showAlert("", ""), 5500);
    }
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
    if (S.isRenewalPage || (S.renewalId && S.rtok)) { renderGuestRenewal(); return; }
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
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.new_form");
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

  function maybeShowVisitReplyModal(p, opts) {
    if (!p || !p.lessor_visit_reply) return;
    if (document.getElementById("ezVisitReplyModal")) return;
    const seenKey = `r3_seen_visit_reply_${p.id}`;
    const replyStamp = String(p.lessor_visit_replied_at || p.lessor_visit_reply);
    try {
      if (sessionStorage.getItem(seenKey) === replyStamp) return;
    } catch (_) {}

    const canGoOnsite = Boolean(opts && opts.canGoOnsite);
    const wrap = document.createElement("div");
    wrap.id = "ezVisitReplyModal";
    wrap.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.55);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;";
    wrap.innerHTML = `
      <div style="max-width:420px;width:100%;border-radius:18px;padding:20px;background:#fff;box-shadow:0 20px 45px rgba(15,23,42,.25);color:#0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h3 style="margin:0;font-size:17px;font-weight:800;">💬 임대인 방문 확인 응답</h3>
          <button type="button" id="ezVisitReplyCloseX" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;min-width:34px;height:32px;cursor:pointer;font-size:15px;">✕</button>
        </div>
        <div style="font-size:12.5px;color:#475569;margin-bottom:10px;">
          ${esc(p.building_name)} ${esc(p.room_no)}호 · 방문 ${esc(p.visit_date)} ${esc(p.visit_time)}
        </div>
        <div style="padding:12px 14px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13.5px;line-height:1.65;margin-bottom:14px;">
          <div style="font-weight:700;">${esc(p.lessor_visit_reply)}</div>
          ${p.lessor_visit_replied_at ? `<div style="font-size:11.5px;color:#047857;margin-top:4px;">${esc(String(p.lessor_visit_replied_at).slice(0, 16).replace("T", " "))}</div>` : ""}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${canGoOnsite
            ? `<button type="button" id="ezVisitReplyGoOnsite" class="ez-btn ez-btn--pri" style="width:100%;">🤝 방문 대면 계약 진행 →</button>
               <button type="button" id="ezVisitReplyOk" class="ez-btn ez-btn--sm" style="width:100%;">확인</button>`
            : `<button type="button" id="ezVisitReplyOk" class="ez-btn ez-btn--pri" style="width:100%;">확인</button>`}
        </div>
      </div>`;

    const markSeenAndClose = () => {
      try { sessionStorage.setItem(seenKey, replyStamp); } catch (_) {}
      wrap.remove();
    };
    document.body.appendChild(wrap);
    wrap.querySelector("#ezVisitReplyCloseX").addEventListener("click", markSeenAndClose);
    wrap.querySelector("#ezVisitReplyOk").addEventListener("click", markSeenAndClose);
    const goBtn = wrap.querySelector("#ezVisitReplyGoOnsite");
    if (goBtn) {
      goBtn.addEventListener("click", () => {
        markSeenAndClose();
        if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
        S.mode = "resume";
        showAlert("", "");
        render();
      });
    }
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) markSeenAndClose();
    });
  }

  function maybeShowOnsiteApprovedModal(p) {
    if (!p || !p.lessor_onsite_approved_at) return;
    if (document.getElementById("ezOnsiteApprModal")) return;
    const seenKey = `r3_seen_onsite_appr_${p.id}`;
    const stamp = String(p.lessor_onsite_approved_at);
    try {
      if (sessionStorage.getItem(seenKey) === stamp) return;
    } catch (_) {}

    const wrap = document.createElement("div");
    wrap.id = "ezOnsiteApprModal";
    wrap.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.55);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;";
    wrap.innerHTML = `
      <div style="max-width:420px;width:100%;border-radius:18px;padding:20px;background:#fff;box-shadow:0 20px 45px rgba(15,23,42,.25);color:#0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h3 style="margin:0;font-size:17px;font-weight:800;">✅ 신분증 · 제시 조건 승인 완료</h3>
          <button type="button" id="ezOnsiteApprCloseX" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;min-width:34px;height:32px;cursor:pointer;font-size:15px;">✕</button>
        </div>
        <div style="font-size:12.5px;color:#475569;margin-bottom:10px;">
          ${esc(p.building_name)} ${esc(p.room_no)}호 · 계약금(10%) <strong style="color:#dc2626;">${fmtWon(p.contract_deposit)}</strong>
        </div>
        <div style="padding:12px 14px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13.5px;line-height:1.65;margin-bottom:14px;">
          <div>임대인이 신분증과 제시하신 조건을 승인했습니다. 이제 계약금 <strong>${fmtWon(p.contract_deposit)}</strong>을 송금해 주세요.</div>
          ${p.lessor_onsite_memo ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed #86efac;font-size:12.5px;">📝 임대인 확인 메모: <strong>${esc(p.lessor_onsite_memo)}</strong></div>` : ""}
        </div>
        <button type="button" id="ezOnsiteApprGoPay" class="ez-btn ez-btn--pri" style="width:100%;">💸 계약금 송금하러 가기</button>
      </div>`;

    const markSeenAndClose = () => {
      try { sessionStorage.setItem(seenKey, stamp); } catch (_) {}
      wrap.remove();
    };
    document.body.appendChild(wrap);
    wrap.querySelector("#ezOnsiteApprCloseX").addEventListener("click", markSeenAndClose);
    wrap.querySelector("#ezOnsiteApprGoPay").addEventListener("click", markSeenAndClose);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) markSeenAndClose();
    });
  }

  function renderOnlineStatus() {
    if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.pre_booked");
    const p = S.pc;
    const visitReplied = Boolean(p.lessor_visit_replied_at || p.lessor_visit_reply);
    roomChip.textContent = `${p.building_name} ${p.room_no}호`;
    const stMap = {
      PRE_BOOKED: { tag: visitReplied ? "✅ 임대인 방문 확인 완료 · 대면 계약 가능" : "⏳ 임대인 입장(방문) 확인 대기", bg: visitReplied ? "#ecfdf5" : "#fffbeb", fg: visitReplied ? "#065f46" : "#92400e" },
      ONSITE_READY: { tag: p.lessor_onsite_approved_at ? "💸 조건 승인 완료 · 계약금 송금 대기" : "⏳ 현장 서명 완료 · 임대인 조건 승인 대기", bg: "#eff6ff", fg: "#1d4ed8" },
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
      ${(p.status === "PRE_BOOKED" && !visitReplied)
        ? `<div style="margin:10px 0;padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:12.5px;line-height:1.55;">
             임대인이 방문 예약 확인(입장) 응답을 전송하면 <strong>방문 대면 계약</strong> 버튼이 자동으로 열립니다.
           </div>`
        : ""}
      <div class="ez-actions">
        ${S.room ? `<button type="button" id="btnNewForm" class="ez-btn ez-btn--sm">새로 신청</button>` : ""}
        ${(p.status === "PRE_BOOKED" && !visitReplied)
          ? `<button type="button" id="btnGoOnsite" class="ez-btn" disabled style="opacity:.6;cursor:not-allowed;">⏳ 임대인 입장(방문) 확인 대기 중</button>`
          : `<button type="button" id="btnGoOnsite" class="ez-btn ez-btn--pri">🤝 방문 대면 계약 진행 →</button>`}
      </div>`;
    if (p.lessor_visit_reply) {
      maybeShowVisitReplyModal(p, { canGoOnsite: true });
    }
    if (p.status === "PRE_BOOKED" && !visitReplied && S.form.pin) {
      S._waitTimer = setInterval(async () => {
        try {
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin: S.form.pin, pc_id: p.id }) });
          if (res && res.precontract && (res.precontract.lessor_visit_replied_at || res.precontract.lessor_visit_reply || res.precontract.status !== "PRE_BOOKED")) {
            if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
            S.pc = res.precontract;
            S.pcToken = res.pc_token;
            render();
          }
        } catch (_) {}
      }, 5000);
    }
    const goBtn = document.getElementById("btnGoOnsite");
    if (goBtn && !goBtn.disabled) {
      goBtn.addEventListener("click", () => {
        if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
        S.mode = "resume";
        showAlert("", "");
        render();
      });
    }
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
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.lookup");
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
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.completed");
      const rtmsReq = Number(p.deposit || 0) > 60000000 || Number(p.monthly_rent || 0) > 300000;
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#ecfdf5;color:#065f46;">🎉 본계약 · 회원가입 완료</span>
        <h2 class="ez-title">${esc(p.building_name)} ${esc(p.room_no)}호 계약 완료!</h2>
        <p class="ez-sub">임대인 최종 승인 및 계약금 확인이 완료되어 정식 계약서 봉인과 임차인 회원가입이 자동 완료되었습니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>보증금 / 월세</span><strong>${fmtWon(p.deposit)} / ${fmtWon(p.monthly_rent)}</strong></div>
          <div class="ez-info-row"><span>입주 예정일</span><strong>${esc(p.move_in_date)} (${p.lease_term_months}개월)</strong></div>
          <div class="ez-info-row"><span>로그인 아이디(번호)</span><strong>${esc(p.applicant_phone)}</strong></div>
        </div>
        <div style="margin:12px 0;padding:12px 14px;border-radius:12px;background:#eff6ff;border:1.5px solid #bfdbfe;color:#1e3a8a;font-size:13px;line-height:1.6;">
          <div style="font-weight:900;margin-bottom:4px;">🏛️ 주택임대차신고 · 확정일자 ${rtmsReq ? "(체결일로부터 30일 이내 의무)" : "(확정일자 안내)"}</div>
          <div>${rtmsReq
            ? "보증금 6,000만 원 초과 또는 월세 30만 원 초과 계약은 30일 이내 신고 대상입니다."
            : "소액 계약도 확정일자 부여를 위해 온라인 신고하실 수 있습니다."}
            <strong>공인중개사 개입 없이</strong> 임대인·임차인 당사자가 직접(어느 한쪽이 아래 계약서 PDF를 첨부해 <strong>단독 신고</strong> 가능) 신고하면 <strong>확정일자가 무료 자동 부여</strong>됩니다.
          </div>
          <div style="margin-top:8px;">
            <a href="https://rtms.molit.go.kr" target="_blank" rel="noopener" class="ez-btn" style="display:flex;align-items:center;justify-content:center;text-decoration:none;min-height:40px;background:#fff;border:1px solid #93c5fd;color:#1d4ed8;font-weight:800;">🏛️ 부동산거래관리시스템(RTMS) 바로 신고 ↗</a>
          </div>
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
    if (p.status === "PRE_BOOKED" && !(p.lessor_visit_replied_at || p.lessor_visit_reply)) {
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#fffbeb;color:#92400e;">⏳ 임대인 입장(방문) 확인 대기</span>
        <h2 class="ez-title">임대인 확인 응답을 기다리고 있습니다</h2>
        <p class="ez-sub">임대인이 방문 예약 확인(입장) 응답을 전송하면 현장 시설·조건 확인 및 전자서명 화면이 자동으로 열립니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>예약번호</span><strong>${esc(p.code)}</strong></div>
          <div class="ez-info-row"><span>호실</span><strong>${esc(p.building_name)} ${esc(p.room_no)}호</strong></div>
          <div class="ez-info-row"><span>방문 일정</span><strong>${esc(p.visit_date)} ${esc(p.visit_time)}</strong></div>
          <div class="ez-info-row"><span>신청인</span><strong>${esc(p.applicant_name)} (${esc(p.applicant_phone)})</strong></div>
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;margin-top:12px;">
          <button type="button" id="btnRefreshGate1" class="ez-btn ez-btn--pri">🔄 응답 상태 새로고침</button>
          <button type="button" id="btnCancelPc" class="ez-btn ez-btn--sm">취소</button>
        </div>`;
      const doRefreshGate1 = async (silent) => {
        try {
          const pin = S.form.pin || (silent ? "" : (window.prompt("4자리 비밀번호를 입력해 주세요.") || ""));
          if (!pin) return;
          S.form.pin = pin;
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin, pc_id: p.id }) });
          if (res && res.precontract && (!silent || res.precontract.lessor_visit_replied_at || res.precontract.lessor_visit_reply || res.precontract.status !== "PRE_BOOKED")) {
            if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
            S.pc = res.precontract; S.pcToken = res.pc_token; render();
          }
        } catch (err) { if (!silent) showAlert("err", err.message); }
      };
      document.getElementById("btnRefreshGate1").addEventListener("click", () => doRefreshGate1(false));
      document.getElementById("btnCancelPc").addEventListener("click", async () => {
        if (!window.confirm("가계약 신청을 취소할까요?")) return;
        try {
          const res = await api(`/${encodeURIComponent(p.id)}/cancel`, { method: "POST", body: JSON.stringify({ pc_token: S.pcToken }) });
          S.pc = res.precontract; render();
        } catch (err) { showAlert("err", err.message); }
      });
      if (S.form.pin) {
        S._waitTimer = setInterval(() => doRefreshGate1(true), 5000);
      }
      return;
    }
    if (p.status === "ONSITE_READY" && !p.lessor_onsite_approved_at) {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.onsite_wait");
      const facMemo = (p.checks && p.checks.facility_memo) ? String(p.checks.facility_memo) : "별도 제시 조건 없음 (현 상태 합의)";
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#fffbeb;color:#92400e;">⏳ 임대인 현장 확인 · 조건 승인 대기</span>
        <h2 class="ez-title">임대인의 신분증 · 조건 승인을 기다리고 있습니다</h2>
        <p class="ez-sub">임대인이 현장에서 신분증과 제출하신 시설·도배 조건을 확인하고 승인하면, 계약금 송금 화면이 자동으로 열립니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>예약번호</span><strong>${esc(p.code)}</strong></div>
          <div class="ez-info-row"><span>호실</span><strong>${esc(p.building_name)} ${esc(p.room_no)}호</strong></div>
          <div class="ez-info-row"><span>제출한 조건 메모</span><strong>${esc(facMemo)}</strong></div>
          <div class="ez-info-row"><span>예정 계약금 (10%)</span><strong style="color:#1d4ed8;">${fmtWon(p.contract_deposit)}</strong></div>
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;margin-top:12px;">
          <button type="button" id="btnRefreshGate2" class="ez-btn ez-btn--pri">🔄 승인 상태 새로고침</button>
        </div>`;
      const doRefreshGate2 = async (silent) => {
        try {
          const pin = S.form.pin || (silent ? "" : (window.prompt("4자리 비밀번호를 입력해 주세요.") || ""));
          if (!pin) return;
          S.form.pin = pin;
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin, pc_id: p.id }) });
          if (res && res.precontract && (!silent || res.precontract.lessor_onsite_approved_at || res.precontract.status !== "ONSITE_READY")) {
            if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
            S.pc = res.precontract; S.pcToken = res.pc_token; render();
          }
        } catch (err) { if (!silent) showAlert("err", err.message); }
      };
      document.getElementById("btnRefreshGate2").addEventListener("click", () => doRefreshGate2(false));
      if (S.form.pin) {
        S._waitTimer = setInterval(() => doRefreshGate2(true), 5000);
      }
      return;
    }
    if (p.status === "ONSITE_READY") {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.deposit_wait");
      const depSent = Boolean(p.deposit_sent_at);
      const acctTxt = p.lessor_account || "임대인 안내 계좌";
      const copyTarget = `${p.lessor_account_raw || acctTxt} ${p.contract_deposit}원`.trim();
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">${depSent ? "⏳ 임대인 계약금 입금 확인 대기" : "💸 계약금 송금 단계"}</span>
        <h2 class="ez-title">신분증 · 조건 승인 완료 · 계약금 송금</h2>
        <p class="ez-sub">아래 계좌로 계약금 <strong>${fmtWon(p.contract_deposit)}</strong>을 송금하신 뒤 <strong>[계약금 송금 완료 알리기]</strong>를 눌러 주세요. 임대인이 입금을 확인하면 본계약과 회원가입이 자동으로 완료됩니다.</p>
        <div style="margin:0 0 12px;padding:10px 12px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13px;line-height:1.55;">
          <strong>✅ 임대인 신분증 · 제시 조건 승인 완료</strong>
          ${p.lessor_onsite_memo ? `<div style="margin-top:3px;font-size:12.5px;">📝 임대인 확인 메모: ${esc(p.lessor_onsite_memo)}</div>` : ""}
        </div>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>예약번호</span><strong>${esc(p.code)}</strong></div>
          <div class="ez-info-row"><span>입금 계좌</span><strong>${esc(acctTxt)}</strong></div>
          <div class="ez-info-row"><span>계약금 (10%)</span><strong style="color:#dc2626;">${fmtWon(p.contract_deposit)}</strong></div>
          <div class="ez-info-row"><span>로그인 아이디(예정)</span><strong>${esc(p.applicant_phone)}</strong></div>
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;margin-top:12px;">
          <button type="button" id="btnCopyDepAcct" class="ez-btn">📋 계좌번호 · 금액 복사</button>
          ${depSent
            ? `<div style="padding:11px 13px;border-radius:12px;background:#dcfce7;border:1px solid #86efac;color:#166534;font-size:13px;line-height:1.6;">
                 <strong>✅ 계약금 송금 완료 알림을 보냈습니다.</strong><br>
                 임대인이 입금을 확인·승인하면 이 화면이 자동으로 본계약 완료 단계로 넘어갑니다.
               </div>`
            : `<button type="button" id="btnMarkDepSent" class="ez-btn ez-btn--pri">💸 계약금 송금 완료 알리기</button>`}
          <button type="button" id="btnRefreshSt" class="ez-btn ez-btn--sm">🔄 승인 상태 새로고침</button>
        </div>`;
      maybeShowOnsiteApprovedModal(p);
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

    const bldgPrefix = p.building_name ? `${esc(p.building_name)} ` : "";
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.onsite_sign");
    host.innerHTML = `
      <span class="ez-step-tag" style="background:#ecfdf5;color:#065f46;">✅ 가계약 접수 완료 (예약번호 ${esc(p.code)})</span>
      <h2 class="ez-title">방문 후 시설 확인 · 본계약</h2>
      <p class="ez-sub">방문일 <strong>${esc(p.visit_date)} ${esc(p.visit_time)}</strong>에 현장에서 시설을 확인하신 뒤 아래 체크와 서명을 진행해 주세요.</p>
      <div class="ez-info-list">
        <div class="ez-info-row"><span>호실 / 조건</span><strong>${esc(p.room_no)}호 · 보 ${fmtWon(p.deposit)} / 월 ${fmtWon(p.monthly_rent)}</strong></div>
        <div class="ez-info-row"><span>계약금 (10%)</span><strong style="color:#1d4ed8;">${fmtWon(p.contract_deposit)} (선착순 확정)</strong></div>
      </div>
      <div id="ezVisitReplySlot">${visitReplyBannerHtml(p)}</div>
      <label class="ez-check-box" id="lblOnId"><input type="checkbox" id="chkOnId"><span>임대인과 현장에서 신분증을 상호 확인했습니다.</span></label>
      <label class="ez-check-box" id="lblOnFac"><input type="checkbox" id="chkOnFac"><span>호실 시설·옵션·벽지 상태를 직접 확인했습니다.</span></label>
      <div class="ez-field"><label>시설·도배 상태 및 제시 조건 (선택)</label><input id="fFacMemo" class="ez-input" placeholder="예: 입주 전 안방 도배 보수 요청, 에어컨·도어락 정상 확인"></div>
      ${window.R3SigPad.fieldHtml({
        canvasId: "onSigCanvas",
        clearBtnId: "btnOnClearSig",
        hintId: "onSigHint",
        wrapClass: "ez-field",
        clearBtnClass: "ez-btn ez-btn--sm",
        width: 600,
        height: 150,
        cssHeight: 130,
      })}
      <div class="ez-field"><label>정자 서명 성명 확인</label><input id="fSig" class="ez-input" value="${esc(p.applicant_name)}" placeholder="본인 성명"></div>
      <div class="ez-info-list" style="background:#eff6ff;border-color:#bfdbfe;font-size:12.5px;line-height:1.6;">
        <div style="font-weight:800;color:#1e3a8a;margin-bottom:4px;">✨ ${bldgPrefix}입주 회원 특혜</div>
        • 🔑 <strong>도어락 · 공동현관 번호 비대면 안전 수령</strong> (잔금 확인 즉시 개방)<br>
        • 📄 <strong>계약서 · 영수증 PDF 영구 보관</strong> 및 연말정산 납부확인서 원클릭 발급<br>
        • 💰 <strong>월세 · 관리비 수납 실시간 확인</strong> 및 임대인 1:1 채팅<br>
        • 🔁 <strong>만기 연장 · 재계약(5% 상한 보호)</strong> 비대면 간편 처리
      </div>
      <label class="ez-check-box" id="lblMemberAgree"><input type="checkbox" id="chkMemberAgree"><span>위 ${bldgPrefix}입주 회원 특혜를 확인했으며, 계약금 확인 시 임차인 회원 자동 등록에 동의합니다.</span></label>
      <div class="ez-field"><label>회원가입 비밀번호 설정 <span style="font-weight:400;color:#64748b;">(영문+숫자 8자 이상 · 로그인 아이디: ${esc(p.applicant_phone)})</span></label><input id="fNewPw" type="password" class="ez-input" placeholder="예: hong1234"></div>
      <div class="ez-field"><label>비밀번호 확인</label><input id="fNewPw2" type="password" class="ez-input" placeholder="비밀번호를 한 번 더 입력해 주세요"></div>
      <div class="ez-actions">
        <button type="button" id="btnCancelPc" class="ez-btn ez-btn--sm">취소</button>
        <button type="button" id="btnOnsiteSign" class="ez-btn ez-btn--pri">✍️ 현장 확인 완료 · 서명 제출</button>
      </div>`;
    if (p.lessor_visit_reply) {
      maybeShowVisitReplyModal(p, { canGoOnsite: false });
    } else if (p.status === "PRE_BOOKED" && S.form.pin) {
      S._waitTimer = setInterval(async () => {
        try {
          const res = await api("/lookup", { method: "POST", body: JSON.stringify({ phone: p.applicant_phone, pin: S.form.pin, pc_id: p.id }) });
          if (res && res.precontract) {
            if (res.precontract.status !== "PRE_BOOKED") {
              if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
              S.pc = res.precontract;
              S.pcToken = res.pc_token;
              render();
              return;
            }
            if (res.precontract.lessor_visit_reply) {
              if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
              S.pc = res.precontract;
              S.pcToken = res.pc_token;
              const slot = document.getElementById("ezVisitReplySlot");
              if (slot) slot.innerHTML = visitReplyBannerHtml(S.pc);
              maybeShowVisitReplyModal(S.pc, { canGoOnsite: false });
            }
          }
        } catch (_) {}
      }, 5000);
    }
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
    const onSigPad = window.R3SigPad.bind(host, {
      canvasId: "onSigCanvas",
      clearBtnId: "btnOnClearSig",
      hintId: "onSigHint",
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
      if (!memOk) { showAlert("err", `${p.building_name ? `${p.building_name} ` : ""}입주 회원 특혜 확인 및 자동 회원가입 동의에 체크해 주세요.`); return; }
      if (!onSigPad.hasStroke()) { showAlert("err", "자필 서명 패드에 손가락 또는 마우스로 직접 서명해 주세요."); return; }
      if (sig.length < 2) { showAlert("err", "정자 서명 성명 확인란에 본인 성명을 입력해 주세요."); return; }
      if (pw !== pw2) { showAlert("err", "비밀번호와 비밀번호 확인이 일치하지 않습니다."); return; }
      const sigImage = onSigPad.toDataURL();
      this.disabled = true;
      try {
        const res = await api(`/${encodeURIComponent(p.id)}/onsite-sign`, {
          method: "POST",
          body: JSON.stringify({
            pc_token: S.pcToken,
            onsite_id_checked: true,
            onsite_facility_checked: true,
            signature_name: sig,
            signature_image: sigImage,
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

  async function renApi(path, body) {
    const headers = { "Content-Type": "application/json" };
    try {
      const tk = localStorage.getItem("bass_token");
      if (tk) headers["Authorization"] = "Bearer " + tk;
    } catch (_) {}
    const resp = await fetch(`/api/rent3_contract/guest-renewal/${encodeURIComponent(S.renewalId)}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || data.detail || "요청을 처리하지 못했습니다.");
    return data;
  }

  function renderRnAiResultHtml(rd) {
    if (!rd) return "";
    if (rd.status === "unavailable") {
      return `<div style="margin-top:8px;padding:9px 11px;border-radius:10px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:12.5px;line-height:1.55;">
        ⚠️ AI 서비스를 일시적으로 사용할 수 없으나 첨부 파일이 보관되었습니다. 인터넷등기소 원본과 직접 대조한 뒤 이상 없음 체크로 진행하세요.
      </div>`;
    }
    const diffs = Array.isArray(rd.differences) ? rd.differences : [];
    const hasSeizure = rd.seizure_or_trust === "있음";
    const badDate = rd.status === "ok" && !rd.recent;
    if (diffs.length || hasSeizure || badDate) {
      const errs = [];
      diffs.forEach((d) => errs.push(esc(d)));
      if (hasSeizure && !diffs.some((d) => d.includes("압류"))) errs.push("압류·가압류·신탁 등 위험 등기가 있습니다.");
      if (badDate) errs.push(`열람 일시(${esc(rd.viewed_at || "미확인")})가 당일 기준이 아닙니다. 오늘 날짜 등기부등본을 올려 주세요.`);
      return `<div style="margin-top:8px;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1.5px solid #ef4444;color:#991b1b;font-size:12.5px;line-height:1.6;">
        <div style="font-weight:900;margin-bottom:4px;">🚨 오류 · 확인 불가 사유</div>
        ${errs.map((e) => `<div>• ${e}</div>`).join("")}
      </div>`;
    }
    return `<div style="margin-top:8px;padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1.5px solid #22c55e;color:#065f46;font-size:12.5px;line-height:1.6;">
      <div style="font-weight:800;">✅ AI 당일 등기부등본 검토 통과</div>
      <div>열람일시: <strong>${esc(String(rd.viewed_at || "-").replace("T", " "))}</strong> · 소유자: <strong>${esc(rd.owner_name || "-")}</strong> · 근저당: <strong>${fmtWon(rd.mortgage_total)}</strong> · 압류/신탁: <strong>${esc(rd.seizure_or_trust || "없음")}</strong></div>
    </div>`;
  }

  function renderRenewalComparisonCard(r) {
    return window.R3RenewalDiff.renderCard(r.renewal_diff, {
      prev: r.prev_contract,
      next: r.terms,
      subtitle: `임차인 ${r.tenant_name || "-"} · 임대인 ${r.lessor_name || "-"}`,
      margin: "10px 0 12px",
    });
  }

  function renderGuestRenewal() {
    if (S._waitTimer) { clearInterval(S._waitTimer); S._waitTimer = null; }
    if (modeTabs) modeTabs.style.display = "none";
    if (!S.renewalId || !S.rtok || S.renewalLoadError) {
      host.innerHTML = `<div style="text-align:center;padding:24px 8px;">
        <div style="font-size:15px;font-weight:800;margin-bottom:8px;color:#991b1b;">연장 계약 링크가 올바르지 않거나 만료되었습니다</div>
        <div style="font-size:13px;color:#64748b;margin-bottom:14px;">${esc(S.renewalLoadError || "임대인이 보낸 최신 연장 계약 문자 링크를 다시 확인해 주세요.")}</div>
        <a href="/rent3/" class="ez-btn ez-btn--pri" style="display:inline-flex;align-items:center;justify-content:center;padding:0 18px;text-decoration:none;">홈으로 이동 →</a>
      </div>`;
      return;
    }
    const r = S.renewal;
    if (!r) {
      host.innerHTML = `<div style="padding:24px;text-align:center;" class="ez-sub">연장 계약 정보를 불러오는 중…</div>`;
      return;
    }
    roomChip.textContent = `${r.building_name} ${r.room_no}호`;
    const bldgPrefix = r.building_name ? `${esc(r.building_name)} ` : "";

    // State B: CANCELLED (including auction priority risk)
    if (r.status === "CANCELLED") {
      if (r.superseded_url) {
        host.innerHTML = `
          <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">🔄 새 연장 계약 연결 중</span>
          <h2 class="ez-title">새로 열린 연장 계약으로 이동합니다</h2>
          <p class="ez-sub">이전 연장 요청은 취소되었고, 임대인이 다시 보낸 최신 연장 계약이 열려 있습니다. 잠시 후 자동으로 이동합니다.</p>
          <div class="ez-actions">
            <a href="${esc(r.superseded_url)}" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">🔄 새 연장 계약 바로 열기 →</a>
          </div>`;
        setTimeout(() => { window.location.replace(r.superseded_url); }, 150);
        return;
      }
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#fef2f2;color:#991b1b;">⛔ 연장 계약 중단됨</span>
        <h2 class="ez-title">연장 계약이 중단되었습니다</h2>
        <p class="ez-sub">${esc(r.cancel_reason || "임차인 확인 결과 연장 계약이 중단되었습니다.")}</p>
        ${r.renewal_auction_risk ? `
          <div style="padding:12px 14px;border-radius:12px;background:#fff7ed;border:1.5px solid #fdba74;color:#9a3412;font-size:13px;line-height:1.65;margin-bottom:12px;">
            <strong>📦 만기 전출 계획 안내</strong><br>
            등기부등본에 근저당·압류·신탁 등으로 경매 배당 순위가 불리해졌으므로 만기일(<strong>${esc(r.prev_contract && r.prev_contract.expiry_date || "-")}</strong>)에 보증금을 반환받고 안전하게 전출(이사) 계획을 세우시는 것을 권장합니다.
          </div>` : ""}
        <div class="ez-actions">
          <a href="/rent3/" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">🏠 다른 집 매물 보기</a>
        </div>`;
      return;
    }

    // State D: COMPLETED — contract sealed + PDF available, optional signup (declining keeps contract!)
    if (r.status === "COMPLETED") {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.renewal_done");
      const t = r.terms || {};
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#ecfdf5;color:#065f46;">🎉 연장 재계약 최종 체결 완료</span>
        <h2 class="ez-title">${esc(r.building_name)} ${esc(r.room_no)}호 연장 계약 체결!</h2>
        <p class="ez-sub">임차인의 등기부 확인 및 옵션 의견에 대해 임대인이 최종 승인하여 정식 연장 계약서 PDF가 봉인되었습니다.</p>
        <div class="ez-info-list">
          <div class="ez-info-row"><span>임차인 / 임대인</span><strong>${esc(r.tenant_name)} / ${esc(r.lessor_name)}</strong></div>
          <div class="ez-info-row"><span>연장 보증금 / 월세</span><strong>${fmtWon(t.deposit)} / ${fmtWon(t.monthly_rent)} (${esc(t.pay_timing || "후불")})</strong></div>
          <div class="ez-info-row"><span>관리비 / 연장 기간</span><strong>${fmtWon(t.maintenance_fee)} / ${Number(t.lease_term_months || 12)}개월</strong></div>
          <div class="ez-info-row"><span>적용 시작일 ~ 만기</span><strong>${esc(t.move_in_date || "-")} ~ ${esc(t.expiry_est || "-")}</strong></div>
          <div class="ez-info-row"><span>임차료 수납 계좌</span><strong>${esc(r.lessor_account || "미등록")}</strong></div>
          <div class="ez-info-row"><span>보증금 환불 계좌</span><strong>${esc(r.tenant_refund_account || "미등록")}</strong></div>
          <div class="ez-info-row"><span>임차인 당일 등기부 AI 확인</span><strong>✅ 완료</strong></div>
          <div class="ez-info-row"><span>옵션·시설 합의 내역</span><strong>${esc(r.tenant_option_opinion || "현 상태 이상 없음")}</strong></div>
          ${r.lessor_opinion_memo ? `<div class="ez-info-row"><span>임대인 합의 메모</span><strong>${esc(r.lessor_opinion_memo)}</strong></div>` : ""}
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;margin-bottom:14px;">
          ${r.pdf_url ? `<a href="${esc(r.pdf_url)}" target="_blank" rel="noopener" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">📥 연장 계약서 PDF 저장</a>` : ""}
        </div>
        <div style="padding:12px 14px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13px;line-height:1.6;">
          <strong>✅ ${bldgPrefix}입주 회원 계약 보관 완료</strong><br>
          연말정산 월세 납부확인서와 연장 계약서 PDF를 내 집 앱에서 언제든 확인하실 수 있습니다.
          <div style="margin-top:8px;"><a href="/rent3_tenant/" class="ez-btn ez-btn--pri" style="display:flex;align-items:center;justify-content:center;text-decoration:none;">🏠 내 집 앱으로 이동 (연말정산 · 납부 확인) →</a></div>
        </div>`;
      return;
    }

    // State A1: 미가입 기존 입주자 -> 회원가입(영문+숫자 8자 비밀번호) 먼저 완료 후 즉시 연장 계약 진행
    if (!r.tenant_activated) {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.renewal_verify");
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">✨ 입주 회원가입 · 연장 재계약</span>
        <h2 class="ez-title">${esc(r.building_name)} ${esc(r.room_no)}호 입주 회원가입</h2>
        <p class="ez-sub"><strong>${esc(r.tenant_name)}</strong>님(${esc(r.tenant_phone)}) 앞으로 연장 재계약이 도착했습니다.<br>연말정산 납부확인서·연장 계약서 보관 및 중단 시 이어하기를 위해 <strong>먼저 입주 회원가입(비밀번호 설정)</strong>을 완료해 주세요.</p>
        <div class="ez-info-list" style="background:#eff6ff;border-color:#bfdbfe;font-size:12.5px;line-height:1.6;">
          • 📄 <strong>연말정산 월세 납부확인서</strong> 및 연장 계약서 PDF 영구 보관<br>
          • 🤝 계약 도중 창을 닫아도 <strong>설정한 비밀번호 로그인으로 즉시 이어하기</strong><br>
          • 💬 임대인 1:1 채팅 · 월세 수납 확인 · A/S 요청
        </div>
        <div class="ez-field"><label>본인 휴대폰 번호 확인 (또는 뒷자리 4자리) *</label><input id="rnPrePhone" type="tel" inputmode="tel" class="ez-input" placeholder="010-0000-0000 또는 뒷자리 4자리"></div>
        <div class="ez-field"><label>비밀번호 설정 (영문+숫자 8자 이상) *</label><input id="rnPrePw" type="password" class="ez-input" placeholder="예: hong1234"></div>
        <div class="ez-field"><label>비밀번호 확인 *</label><input id="rnPrePw2" type="password" class="ez-input" placeholder="비밀번호를 한 번 더 입력해 주세요"></div>
        <label class="ez-check-box is-checked" id="lblRnPrePrivacy"><input type="checkbox" id="chkRnPrePrivacy" checked><span>개인정보 수집·이용에 동의하고 ${bldgPrefix}입주 회원으로 가입합니다.</span></label>
        <div class="ez-actions" style="flex-direction:column;gap:8px;">
          <button type="button" id="btnRnPreSignup" class="ez-btn ez-btn--pri">✨ 회원가입 완료하고 연장 계약 시작 →</button>
          <button type="button" id="btnRnGoLogin" class="ez-btn ez-btn--sm">이미 가입한 회원입니다 · 로그인으로 이동 →</button>
        </div>`;
      const chkPre = document.getElementById("chkRnPrePrivacy");
      chkPre.addEventListener("change", () => chkPre.closest("label").classList.toggle("is-checked", chkPre.checked));
      document.getElementById("btnRnGoLogin").addEventListener("click", () => {
        S.renewalPhone = (document.getElementById("rnPrePhone").value || "").trim() || S.renewalPhone;
        S.renewal = { ...S.renewal, tenant_activated: true };
        showAlert("", "");
        renderGuestRenewal();
      });
      document.getElementById("btnRnPreSignup").addEventListener("click", async function () {
        const phone = document.getElementById("rnPrePhone").value.trim();
        const pw = document.getElementById("rnPrePw").value.trim();
        const pw2 = document.getElementById("rnPrePw2").value.trim();
        showAlert("", "");
        if (!phone) { showAlert("err", "등록된 휴대폰 번호 또는 뒷자리 4자리를 입력해 주세요."); return; }
        if (!pw) { showAlert("err", "비밀번호(영문+숫자 8자 이상)를 입력해 주세요."); return; }
        if (pw !== pw2) { showAlert("err", "비밀번호와 비밀번호 확인이 일치하지 않습니다."); return; }
        if (!chkPre.checked) { showAlert("err", "개인정보 수집·이용에 동의해 주세요."); return; }
        this.disabled = true;
        try {
          const res = await renApi("/signup", { rtok: S.rtok, phone, password: pw, agree_privacy: true });
          if (res.token) {
            try { localStorage.setItem("bass_token", res.token); } catch (_) {}
          }
          S.renewalPhone = phone;
          S.renewal = res.renewal;
          showAlert("ok", res.message);
          renderGuestRenewal();
        } catch (err) {
          const emsg = String((err && err.message) || "");
          if (emsg.includes("이미 회원가입")) {
            S.renewalPhone = phone;
            S.renewal = { ...S.renewal, tenant_activated: true };
            showAlert("err", `${emsg} 기존 비밀번호로 로그인해 주세요.`);
            renderGuestRenewal();
            return;
          }
          showAlert("err", emsg || "회원가입 처리 중 오류가 발생했습니다.");
          this.disabled = false;
        }
      });
      return;
    }

    // State A2: 이미 가입된 입주자(미로그인 상태) -> 회원 로그인으로 본인 확인 후 연장 이어하기
    if (!r.verified) {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.renewal_verify");
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">🔐 회원 로그인 · 연장 재계약</span>
        <h2 class="ez-title">${esc(r.building_name)} ${esc(r.room_no)}호 연장 계약 이어하기</h2>
        <p class="ez-sub"><strong>${esc(r.tenant_name)}</strong>님(${esc(r.tenant_phone)}) 계정으로 로그인하시면 진행 중인 연장 재계약 화면이 바로 열립니다.</p>
        <div class="ez-field"><label>휴대폰 번호</label><input id="rnLoginPhone" type="tel" inputmode="tel" class="ez-input" value="${esc(S.renewalPhone || "")}" placeholder="010-0000-0000"></div>
        <div class="ez-field"><label>비밀번호 (회원가입 시 설정한 비밀번호)</label><input id="rnLoginPw" type="password" class="ez-input" placeholder="영문+숫자 8자 이상 비밀번호"></div>
        <div class="ez-actions"><button type="button" id="btnRnMemberLogin" class="ez-btn ez-btn--pri">🔓 로그인하고 연장 계약 이어하기 →</button></div>`;
      document.getElementById("btnRnMemberLogin").addEventListener("click", async function () {
        const phone = document.getElementById("rnLoginPhone").value.trim();
        const pw = document.getElementById("rnLoginPw").value.trim();
        showAlert("", "");
        if (!phone || !pw) { showAlert("err", "휴대폰 번호와 비밀번호를 모두 입력해 주세요."); return; }
        this.disabled = true;
        try {
          const lResp = await fetch("/api/rent3/pool/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ login_mode: "account", identifier: phone, password: pw }),
          });
          const lData = await lResp.json().catch(() => ({}));
          if (!lResp.ok || !lData.token) {
            throw new Error(lData.message || lData.detail || "로그인에 실패했습니다. 비밀번호를 확인해 주세요.");
          }
          try { localStorage.setItem("bass_token", lData.token); } catch (_) {}
          S.renewalPhone = phone;
          const res = await renApi(`?rtok=${encodeURIComponent(S.rtok)}`);
          S.renewal = res.renewal;
          showAlert("ok", "로그인 완료! 연장 재계약을 이어서 진행합니다.");
          renderGuestRenewal();
        } catch (err) {
          showAlert("err", err.message);
          this.disabled = false;
        }
      });
      return;
    }

    // State C2: Waiting for lessor final review & approval modal (Option 2-A)
    if (r.awaiting_lessor_approval) {
      if (window.R3VoiceGuide) window.R3VoiceGuide.say("easy.renewal_wait");
      const t = r.terms || {};
      host.innerHTML = `
        <span class="ez-step-tag" style="background:#fffbeb;color:#92400e;">⏳ 임대인 최종 확인 · 승인 대기</span>
        <h2 class="ez-title">임대인의 최종 승인을 기다리고 있습니다</h2>
        <p class="ez-sub">당일 등기부 확인과 옵션·시설 의견 및 전자서명이 임대인에게 전달되었습니다. 임대인이 확인·승인하면 연장 계약서 PDF가 바로 생성됩니다.</p>
        ${renderRenewalComparisonCard(r)}
        <div class="ez-info-list">
          <div class="ez-info-row"><span>등기부 확인</span><strong>✅ AI 검토 및 이상 없음 완료</strong></div>
          <div class="ez-info-row"><span>임차료 수납 계좌</span><strong>${esc(r.lessor_account || "미등록")}</strong></div>
          <div class="ez-info-row"><span>보증금 환불 계좌</span><strong>${esc(r.tenant_refund_account || "미등록")}</strong></div>
          <div class="ez-info-row"><span>제출한 옵션·시설 의견</span><strong>${esc(r.tenant_option_opinion || "현 상태 이상 없음")}</strong></div>
          <div class="ez-info-row"><span>전자서명 제출</span><strong>${esc(String(r.tenant_signed_at || "").slice(0, 16).replace("T", " "))}</strong></div>
        </div>
        <div class="ez-actions" style="flex-direction:column;gap:8px;">
          <button type="button" id="btnRnPollRefresh" class="ez-btn ez-btn--pri">🔄 임대인 승인 상태 새로고침</button>
        </div>`;

      const pollRenewal = async (silent) => {
        try {
          const res = S.renewalPhone
            ? await renApi("/verify-phone", { rtok: S.rtok, phone: S.renewalPhone })
            : await renApi(`?rtok=${encodeURIComponent(S.rtok)}`);
          if (res && res.renewal && (!silent || res.renewal.status !== "IN_PROGRESS" || !res.renewal.awaiting_lessor_approval)) {
            S.renewal = res.renewal;
            renderGuestRenewal();
          }
        } catch (err) {
          if (!silent) showAlert("err", err.message);
        }
      };
      document.getElementById("btnRnPollRefresh").addEventListener("click", () => pollRenewal(false));
      S._waitTimer = setInterval(() => pollRenewal(true), 5000);
      return;
    }

    // State C1: Verified & IN_PROGRESS -> same-day AI registry check (1-B) + option opinion & sign (2-A)
    const t = r.terms || {};
    const prev = r.prev_contract || {};
    const rd = r.renewal_registry_read || null;
    const regChecked = Boolean(r.renewal_registry_checked_at);
    if (window.R3VoiceGuide) window.R3VoiceGuide.say(regChecked ? "easy.renewal_sign" : "easy.renewal_reg");
    const opts = Array.isArray(r.options) ? r.options : [];
    const aiBlocked = Boolean(rd && ((rd.differences && rd.differences.length) || rd.seizure_or_trust === "있음" || (rd.status === "ok" && !rd.recent)));
    const aiReady = Boolean(rd && rd.has_file && !aiBlocked);

    host.innerHTML = `
      <span class="ez-step-tag" style="background:#eff6ff;color:#1d4ed8;">🤝 비대면 연장 재계약</span>
      <h2 class="ez-title">${esc(r.building_name)} ${esc(r.room_no)}호 연장 계약 확인</h2>
      <p class="ez-sub">이전 계약 대비 변경 조건을 확인하고, 당일 등기부등본 AI 검토와 옵션·시설 의견 입력 후 자필 전자서명하세요.</p>

      ${r.lessor_return_reason ? `
        <div style="margin:0 0 12px;padding:11px 13px;border-radius:12px;background:#fff7ed;border:1.5px solid #f97316;color:#9a3412;font-size:13px;line-height:1.6;">
          <strong>↩️ 임대인 재협의 요청</strong><br>
          ${esc(r.lessor_return_reason)}
        </div>` : ""}

      ${renderRenewalComparisonCard(r)}

      ${regChecked
        ? `<div style="margin:10px 0;padding:11px 13px;border-radius:12px;background:#ecfdf5;border:1.5px solid #86efac;color:#065f46;font-size:13px;line-height:1.6;">
             <strong>✅ ① 당일 등기부등본 AI 검토 · 이상 없음 확인 완료</strong> (${esc(String(r.renewal_registry_checked_at).slice(0, 16).replace("T", " "))})
           </div>
           <div style="margin:10px 0;padding:12px 14px;border-radius:12px;background:#f8fafc;border:1.5px solid #93c5fd;font-size:13px;line-height:1.6;">
             <div style="font-weight:800;color:#1e3a8a;margin-bottom:6px;">🛋️ ② 호실 옵션 · 시설 확인 및 임차인 의견</div>
             <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;">
               ${opts.length
                 ? opts.map((op) => `<span style="padding:3px 9px;border-radius:999px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:12px;font-weight:700;">${esc(op)}</span>`).join("")
                 : `<span style="font-size:12px;color:#64748b;">등록된 기본 옵션 외 현 시설 상태 기준</span>`}
             </div>
             <label class="ez-check-box" id="lblRnOptOk" style="background:#fff;"><input type="checkbox" id="chkRnOptOk"><span>현재 호실의 옵션·시설 상태 및 위 연장 계약 조건을 확인했습니다.</span></label>
             <div class="ez-field" style="margin-bottom:4px;">
               <label>임차인 옵션·시설 의견 (임대인 확인 필수 항목)</label>
               <input id="fRnOpinion" class="ez-input" value="${esc(r.tenant_option_opinion || "")}" placeholder="비워 두면 '현 상태 이상 없음'으로 전달됩니다 (예: 에어컨 점검·실리콘 보수 요청)">
             </div>
           </div>
           <div style="margin:10px 0;padding:12px 14px;border-radius:12px;background:#f8fafc;border:1.5px solid #cbd5e1;font-size:13px;line-height:1.6;">
             <div style="font-weight:800;color:#0f172a;margin-bottom:6px;">💳 ③ 임차료 수납 · 보증금 환불 계좌 확인 및 수정</div>
             <div class="ez-info-list" style="margin-bottom:8px;padding:8px 10px;background:#fff;">
               <div class="ez-info-row"><span>임차료 수납 계좌 (임대인)</span><strong>${esc(r.lessor_account || "미등록 (임대인 문의)")}</strong></div>
             </div>
             <div class="ez-field" style="margin-bottom:2px;">
               <label>보증금 환불 계좌 (임차인 본인 명의 · 확인/수정 가능)</label>
               <input id="fRnRefundAcct" class="ez-input" value="${esc(r.tenant_refund_account || "")}" placeholder="예: 국민 123456-01-789012 (은행명 + 계좌번호)">
             </div>
             <div style="font-size:11.5px;color:#64748b;">수정하시면 연장 계약서 PDF와 입주자 정보에 자동 반영됩니다.</div>
           </div>
           <label class="ez-check-box" id="lblRnAgree"><input type="checkbox" id="chkRnAgree"><span>위 연장 계약 조건·특약·계좌·등기부 확인 및 옵션·시설 의견 제출에 모두 동의합니다.</span></label>
           ${window.R3SigPad.fieldHtml({
             canvasId: "rnSigCanvas",
             clearBtnId: "btnRnClearSig",
             hintId: "rnSigHint",
             wrapClass: "ez-field",
             clearBtnClass: "ez-btn ez-btn--sm",
             width: 600,
             height: 150,
             cssHeight: 130,
           })}
           <div class="ez-field"><label>정자 서명 성명 확인</label><input id="fRnSig" class="ez-input" value="${esc(r.tenant_name)}" placeholder="본인 성명"></div>
           <div class="ez-actions"><button type="button" id="btnRnSign" class="ez-btn ez-btn--pri">✍️ 자필 전자서명 제출 (임대인 최종 승인 요청)</button></div>`
        : `<div style="margin:10px 0;padding:12px 14px;border-radius:12px;background:#fffbeb;border:1.5px solid #f59e0b;color:#78350f;font-size:13px;line-height:1.65;">
             <div style="font-weight:800;color:#92400e;margin-bottom:4px;">🏛️ ① 당일 등기부등본 열람 · AI 검토 (필수)</div>
             <div>법원 인터넷등기소에서 <strong style="color:#dc2626;">당일</strong> 등기부등본을 열람(1,200원)하여 AI의 검토를 받지 않으면 다음으로 진행할 수 없습니다. 신규 근저당·압류·신탁 등으로 <strong>경매 배당 순위가 바뀌는 상황</strong>이면 연장을 중단해야 합니다.</div>
             <button type="button" id="btnRnOpenIros" class="ez-btn" style="margin-top:10px;margin-bottom:10px;">🏛️ 주소 복사하고 법원 인터넷등기소 열기 ↗</button>
             <div style="padding:10px;border-radius:10px;background:#fff;border:1px solid #cbd5e1;margin-bottom:10px;">
               <label style="display:block;font-size:12.5px;font-weight:800;color:#0f172a;margin-bottom:4px;">당일 등기부등본 PDF · 캡처 사진 선택</label>
               <div style="font-size:11.5px;color:#1d4ed8;line-height:1.5;margin-bottom:6px;">💡 PDF 저장이 익숙하지 않다면 <strong>열람한 화면을 캡처(스크린샷)한 사진</strong>을 올려도 AI가 판독합니다.</div>
               <input id="rnRegFile" type="file" accept="application/pdf,image/*" class="ez-input" style="padding:8px;min-height:42px;margin-bottom:8px;">
               <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#475569;margin-bottom:8px;cursor:pointer;">
                 <input type="checkbox" id="chkRnAiConsent" checked> AI(Gemini) 등기부 판독 및 증빙 보관에 동의합니다.
               </label>
               <button type="button" id="btnRnRegAi" class="ez-btn ez-btn--pri" style="width:100%;min-height:44px;">🤖 파일 올려서 AI 검토 받기</button>
               <div id="rnAiResultBox">${renderRnAiResultHtml(rd)}</div>
             </div>
             <label class="ez-check-box" id="lblRnRegOk" style="background:#fff;"><input type="checkbox" id="chkRnRegOk"><span>당일 등기부등본을 직접 열람하고 AI 검토 결과 소유자·근저당·압류·신탁 및 경매 배당 순위에 이상 없음을 확인합니다.</span></label>
             <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
               <button type="button" id="btnRnRegSave" class="ez-btn ez-btn--pri"${aiReady ? "" : ' style="opacity:.65;"'}>✅ 등기부 이상 없음 확인 완료</button>
               <button type="button" id="btnRnRegStop" class="ez-btn ez-btn--sm" style="border-color:#fca5a5;color:#b91c1c;">⛔ 경매 순위 변동·이상 발견 → 연장 중단 및 전출 계획</button>
             </div>
           </div>`}`;

    if (!regChecked) {
      const regChk = document.getElementById("chkRnRegOk");
      regChk.addEventListener("change", () => regChk.closest("label").classList.toggle("is-checked", regChk.checked));
      document.getElementById("btnRnOpenIros").addEventListener("click", () => {
        const addr = `${r.building_address || ""} ${r.room_no || ""}호`.trim();
        copyTextToClipboard(addr).then((ok) => {
          showAlert("ok", ok ? `주소(${addr})를 복사했습니다. 등기소에 붙여넣어 당일 등기부를 열람하세요.` : "법원 인터넷등기소를 열었습니다.");
        });
        window.open("https://www.iros.go.kr", "_blank", "noopener");
      });
      document.getElementById("btnRnRegAi").addEventListener("click", async function () {
        const fEl = document.getElementById("rnRegFile");
        const file = fEl && fEl.files && fEl.files[0];
        const consent = Boolean(document.getElementById("chkRnAiConsent") && document.getElementById("chkRnAiConsent").checked);
        showAlert("", "");
        if (!file) { showAlert("err", "당일 등기부등본 파일(PDF·사진)을 먼저 선택해 주세요."); return; }
        if (file.size > 10 * 1024 * 1024) { showAlert("err", "파일은 10MB 이하만 올릴 수 있습니다."); return; }
        this.disabled = true;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const res = await renApi("/registry-ai", { rtok: S.rtok, phone: S.renewalPhone, attachment_data_url: dataUrl, consent });
          S.renewal = res.renewal;
          showAlert(res.level === "success" ? "ok" : "err", res.message);
          renderGuestRenewal();
        } catch (err) {
          showAlert("err", err.message);
          this.disabled = false;
        }
      });
      document.getElementById("btnRnRegSave").addEventListener("click", async function () {
        if (!rd || !rd.has_file) {
          showAlert("err", "법원 인터넷등기소에서 당일 등기부등본을 올려 AI 검토를 먼저 받아 주세요.");
          return;
        }
        if (aiBlocked) {
          showAlert("err", "AI 검토에서 권리 변동 또는 날짜 오류가 발견되었습니다. 아래 [⛔ 연장 중단 및 전출 계획] 또는 당일 등기부 재업로드를 진행하세요.");
          return;
        }
        if (!regChk.checked) { showAlert("err", "당일 등기부등본 열람 및 AI 검토 이상 없음 확인 체크박스를 먼저 선택해 주세요."); return; }
        showAlert("", "");
        this.disabled = true;
        try {
          const res = await renApi("/registry-check", { rtok: S.rtok, phone: S.renewalPhone, ok: true, auction_risk: false });
          S.renewal = res.renewal;
          showAlert("ok", res.message);
          renderGuestRenewal();
        } catch (err) {
          showAlert("err", err.message);
          this.disabled = false;
        }
      });
      document.getElementById("btnRnRegStop").addEventListener("click", async function () {
        if (!window.confirm("신규 근저당·압류 등으로 경매 배당 순위가 바뀌어 연장 계약을 중단하고 만기 전출 계획으로 전환할까요?")) return;
        showAlert("", "");
        this.disabled = true;
        try {
          const res = await renApi("/registry-check", { rtok: S.rtok, phone: S.renewalPhone, ok: false, auction_risk: true });
          S.renewal = res.renewal;
          showAlert("err", res.message);
          renderGuestRenewal();
        } catch (err) {
          showAlert("err", err.message);
          this.disabled = false;
        }
      });
    } else {
      const optChk = document.getElementById("chkRnOptOk");
      const agChk = document.getElementById("chkRnAgree");
      optChk.addEventListener("change", () => optChk.closest("label").classList.toggle("is-checked", optChk.checked));
      agChk.addEventListener("change", () => agChk.closest("label").classList.toggle("is-checked", agChk.checked));

      const rnSigPad = window.R3SigPad.bind(host, {
        canvasId: "rnSigCanvas",
        clearBtnId: "btnRnClearSig",
        hintId: "rnSigHint",
      });

      document.getElementById("btnRnSign").addEventListener("click", async function () {
        const sig = document.getElementById("fRnSig").value.trim();
        const opinion = document.getElementById("fRnOpinion").value.trim();
        const refundAcct = (document.getElementById("fRnRefundAcct")?.value || "").trim();
        showAlert("", "");
        if (!optChk.checked) { showAlert("err", "호실 옵션·시설 상태 및 연장 계약 조건 확인 체크박스를 선택해 주세요."); return; }
        if (!agChk.checked) { showAlert("err", "연장 계약 조건 및 특약·계좌·등기부 확인·옵션 의견 내용에 동의해 주세요."); return; }
        if (!rnSigPad.hasStroke()) { showAlert("err", "자필 서명 패드에 손가락 또는 마우스로 직접 서명해 주세요."); return; }
        if (sig.length < 2) { showAlert("err", "정자 서명 성명 확인란에 본인 성명을 입력해 주세요."); return; }
        const sigImage = rnSigPad.toDataURL();
        this.disabled = true;
        try {
          const res = await renApi("/sign", {
            rtok: S.rtok,
            phone: S.renewalPhone,
            signature_name: sig,
            signature_image: sigImage,
            option_checked: true,
            option_opinion: opinion,
            tenant_refund_account: refundAcct,
          });
          S.renewal = res.renewal;
          showAlert("ok", res.message);
          renderGuestRenewal();
        } catch (err) {
          showAlert("err", err.message);
          this.disabled = false;
        }
      });
    }
  }

  (async function init() {
    if (S.isRenewalPage || (S.renewalId && S.rtok)) {
      if (modeTabs) modeTabs.style.display = "none";
      if (S.renewalId && S.rtok) {
        try {
          const res = await renApi(`?rtok=${encodeURIComponent(S.rtok)}`);
          S.renewal = res.renewal;
          if (res.auto_verified && res.renewal && res.renewal.tenant_phone) {
            S.renewalPhone = res.renewal.tenant_phone;
          }
          roomChip.textContent = `${S.renewal.building_name} ${S.renewal.room_no}호`;
        } catch (err) {
          S.renewalLoadError = err.message || "연장 계약 정보를 불러올 수 없습니다.";
          showAlert("err", S.renewalLoadError);
        }
      }
      render();
      return;
    }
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
