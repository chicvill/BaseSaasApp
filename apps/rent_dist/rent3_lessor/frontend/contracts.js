/* apps/rent_dist/rent3_lessor/frontend/contracts.js — 계약내용·신규/연장·만기통보·전출정산·입주안내·중개계약서. */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const {
    APP_ID, elTabContent, state: S,
    fmtWon, expiryStatusLabel, roomOf, dotDate, bldgName, $m,
    downloadWithAuth, copyText, copyAndSms, openModal, closeModal,
  } = L;

  function shareOrigin() {
    const h = window.location.hostname || "";
    const isPrivateLan = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
    if (isPrivateLan) return `http://${window.location.host}`;
    return window.location.origin;
  }

  // 📵 분실 폰: 그 임차인의 간편 비밀번호·바로가기를 모두 해제
  function revokeShortcuts(no) {
    if (!window.confirm(`${no}호 임차인의 간편 비밀번호와 바로가기를 모두 해제할까요? (비밀번호 로그인은 그대로 됩니다)`)) return;
    Bass.withLock(null, async () => {
      const r = await Bass.api(APP_ID, "/tenant-shortcuts/revoke-all", { method: "POST", body: { branch: S.currentBranch, room_no: no } });
      Bass.updateAppAlert("success", r.message);
    });
  }

  // 📲 입주 안내 카드: 1회용 링크(QR). 임차인이 비밀번호·간편 비밀번호를 정하고 홈 화면에 추가하도록 안내한다.
  function showInviteModal(no) {
    Bass.withLock(null, async () => {
      const d = await Bass.api(APP_ID, "/tenant-invite", { method: "POST", body: { branch: S.currentBranch, room_no: no } });
      const link = window.location.origin + d.url;
      let svg = "";
      try { const qr = qrcode(0, "M"); qr.addData(link); qr.make(); svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (_) { svg = ""; }
      const msg = `[${d.building_name} ${d.room_no}호] ${d.tenant_name}님, 입주를 환영합니다. 아래 링크에서 비밀번호를 정하면 바로 시작할 수 있습니다(7일 안, 1회).\n${link}`;
      const body = openModal(`📲 ${Bass.escapeHtml(no)}호 입주 안내 카드`, `
        <div style="text-align:center;"><div style="max-width:220px;margin:0 auto;background:#fff;padding:6px;border-radius:8px;">${svg || "QR 을 만들지 못했습니다. 아래 링크를 보내 주세요."}</div></div>
        <div class="bass-muted" style="font-size:12.5px;margin:8px 0;">${Bass.escapeHtml(d.tenant_name)}님에게 QR 을 보여 주거나 문자로 보내세요. <strong>7일 안에 한 번</strong> 쓸 수 있고, 다시 만들면 이전 링크는 못 씁니다.</div>
        <textarea id="invMsg" class="bass-input r3-msg" rows="5" readonly>${Bass.escapeHtml(msg)}</textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button id="invCopy" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">문구 복사</button>
          <button id="invPrint" class="bass-btn" type="button" style="min-height:44px;">🖨 인쇄</button></div>`);
      body.querySelector("#invCopy").addEventListener("click", () => copyText(msg));
      body.querySelector("#invPrint").addEventListener("click", () => {
        const w = window.open("", "_blank");
        if (!w) return;
        w.document.write(`<title>입주 안내 카드</title><body style="font-family:sans-serif;text-align:center;padding:30px;"><h2>${Bass.escapeHtml(d.building_name)} ${Bass.escapeHtml(d.room_no)}호 입주 안내</h2><p>${Bass.escapeHtml(d.tenant_name)}님, 입주를 환영합니다.</p><div style="width:260px;margin:0 auto;">${svg}</div><p>QR 을 카메라로 찍어 비밀번호를 정해 주세요.<br>(7일 안, 1회 사용)</p><p style="font-size:12px;word-break:break-all;">${Bass.escapeHtml(link)}</p></body>`);
        w.document.close(); w.focus(); w.print();
      });
    }).catch(Bass.showError);
  }

  function cleanRoomTok(v) {
    return String(v || "").replace(/["'`\[\]\s]|호$/g, "").trim();
  }

  function isVatRoomNo(no) {
    const rn = cleanRoomTok(no);
    const b = S.dash && S.dash.building;
    if (b && Array.isArray(b.vat_rooms)) {
      return b.vat_rooms.some((x) => cleanRoomTok(x) === rn);
    }
    const r = roomOf(no);
    return Boolean(r && r.vat_applicable);
  }

  function autoVatState(isVatRoom, reqInv) {
    const inv = Boolean(reqInv);
    const vr = Boolean(isVatRoom);
    if (inv) {
      return {
        tax_invoice_requested: true,
        vat_target: true,
        vat_separate: true,
        badgeText: "부가세 10% 별도 (세금계산서 발행 요청)",
        style: "background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;",
      };
    }
    if (vr) {
      return {
        tax_invoice_requested: false,
        vat_target: true,
        vat_separate: false,
        badgeText: "부가세 포함 (비주거·부가세 대상 호실 기본)",
        style: "background:#fffbeb;border:1px solid #fcd34d;color:#92400e;",
      };
    }
    return {
      tax_invoice_requested: false,
      vat_target: false,
      vat_separate: true,
      badgeText: "부가세 없음 · 면세 (주거용 호실 기본)",
      style: "background:#f0fdf4;border:1px solid #86efac;color:#166534;",
    };
  }

  function vatTaxBoxHtml(prefix, isVatRoom, taxReq, title = "부가세 자동 적용 · 세금계산서 요청") {
    const st = autoVatState(isVatRoom, taxReq);
    return `
      <div class="bass-card" style="margin-top:8px;padding:10px 12px;background:#f8fafc;">
        <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🧾 ${title}</div>
        <div id="${prefix}VatAutoBadge" style="padding:6px 10px;border-radius:8px;font-size:12.5px;font-weight:700;margin-bottom:7px;${st.style}">자동 적용: ${st.badgeText}</div>
        <label style="font-size:13px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:6px;">
          <input id="${prefix}TaxInvReq" type="checkbox" ${taxReq ? "checked" : ""}> 세입자가 세금계산서 발행을 요청함 (체크 시 부가세 10% 별도 자동 적용)
        </label>
      </div>`;
  }

  function bindVatTaxPair(prefix, isVatRoomOrGetter, bizWrapId) {
    const chk = document.getElementById(`${prefix}TaxInvReq`);
    const badge = document.getElementById(`${prefix}VatAutoBadge`);
    const getVr = typeof isVatRoomOrGetter === "function" ? isVatRoomOrGetter : () => Boolean(isVatRoomOrGetter);
    const read = () => {
      const st = autoVatState(getVr(), Boolean(chk && chk.checked));
      return {
        tax_invoice_requested: st.tax_invoice_requested,
        vat_target: st.vat_target,
        vat_separate: st.vat_separate,
      };
    };
    const sync = () => {
      const st = autoVatState(getVr(), Boolean(chk && chk.checked));
      if (badge) {
        badge.textContent = `자동 적용: ${st.badgeText}`;
        badge.setAttribute("style", `padding:6px 10px;border-radius:8px;font-size:12.5px;font-weight:700;margin-bottom:7px;${st.style}`);
      }
      if (bizWrapId) {
        const w = document.getElementById(bizWrapId);
        if (w) w.style.display = chk && chk.checked ? "grid" : "none";
      }
    };
    if (chk) chk.addEventListener("change", sync);
    sync();
    read.sync = sync;
    return read;
  }

  // ② 계약내용: 보기·고치기 + 계약서 사진 + 신규/연장 계약(다음 계약 조건 저장) + 도어락 교부
  function showContractModal(no) {
    const r = roomOf(no);
    const ct = r && r.contract;
    if (!ct) return;
    const hasPhoto = Boolean(ct.contract_photo_file);
    const bizNo = ct.tenant_business_number || (r.tenant && r.tenant.business_number) || "";
    const compName = ct.tenant_company_name || (r.tenant && r.tenant.company_name) || "";
    const ceoName = ct.tenant_ceo_name || (r.tenant && r.tenant.ceo_name) || "";
    const bizEmail = ct.tenant_email || (r.tenant && r.tenant.email) || "";
    const bizAddr = ct.tenant_business_address || (r.tenant && r.tenant.business_address) || "";
    const taxReq = Boolean(ct.tax_invoice_requested || bizNo || compName);
    const cmIsVr = isVatRoomNo(no);
    const cmVatSt = autoVatState(cmIsVr, taxReq);
    const f = (id, label, val, type, ph) => `<label class="r3-fld">${label}<input id="${id}" class="bass-input" type="${type || "text"}" value="${Bass.escapeHtml(String(val ?? ""))}" ${ph ? `placeholder="${Bass.escapeHtml(ph)}"` : ""}></label>`;
    openModal(`📄 ${Bass.escapeHtml(no)}호 ${Bass.escapeHtml(ct.tenant_name || "")} · 계약내용`, `
      <div class="r3-grid">
        ${f("cmName", "임차인명", ct.tenant_name || (r.tenant && r.tenant.name) || "", "text", "임차인 성명")}
        ${f("cmTel", "임차인 전화번호", ct.tenant_phone || (r.tenant && r.tenant.phone) || "", "tel")}
        ${f("cmIn", "전입일", ct.move_in_date, "date")}
        ${f("cmEx", "만기일", ct.expiry_date, "date")}
        ${f("cmDep", "보증금(원)", ct.deposit, "number")}
        ${f("cmRent", "월세(원)", ct.monthly_rent, "number")}
        ${f("cmFee", "관리비(원)", ct.maintenance_fee, "number")}
        ${f("cmClean", "퇴실 청소비 약정(원 · 0 = 약정 없음)", ct.cleaning_fee || 0, "number")}
      </div>
      <div style="margin-top:8px;">
        ${f("cmPayers", "송금자명 (임차인 이름과 다르게 입금될 때 · 쉼표로 구분, 최대 3개)", (ct.payer_names || []).join(", "), "text", "예: 홍길순, (주)시크디자인")}
      </div>
      <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">입금 문자의 이름이 임차인 이름 <strong>또는 송금자명</strong>과 같으면 이 호실로 수납됩니다. 보증금 반환은 계약자(임차인) 명의로 합니다.</div>
      <div class="bass-card" style="margin-top:10px;padding:10px;background:var(--surface-2, #f8fafc);">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="font-weight:700;font-size:13.5px;">🧾 부가세 자동 적용 · 세금계산서 요청</div>
          <button id="cmOpenRoomTaxBiz" type="button" class="bass-btn bass-btn--sm" style="min-height:36px;">🧾 세금계산서·현금영수증 설정</button>
        </div>
        <div id="cmVatAutoBadge" style="padding:6px 10px;border-radius:8px;font-size:12.5px;font-weight:700;margin-bottom:7px;${cmVatSt.style}">자동 적용: ${cmVatSt.badgeText}</div>
        <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:13.5px;cursor:pointer;">
          <input id="cmTaxInvReq" type="checkbox" ${taxReq ? "checked" : ""}>
          🧾 세입자가 세금계산서 발행을 요청함 (체크 시 부가세 10% 별도 자동 적용)
        </label>
        <div class="bass-muted" style="font-size:12px;margin-top:4px;">주거용·비주거용(부가세 대상 호실) 구분은 <strong>건물 정보 수정</strong>에서 자동 반영됩니다.</div>
        <div id="cmTaxBizWrap" class="r3-grid" style="display:${taxReq ? "grid" : "none"};margin-top:8px;">
          ${f("cmBizNo", "사업자등록번호", bizNo, "text", "예: 214-86-12345")}
          ${f("cmComp", "상호(법인명)", compName, "text", "예: (주)시크디자인")}
          ${f("cmCeo", "대표자명 (필수·임차인명 자동대체 안함)", ceoName, "text", "예: 홍길동")}
          ${f("cmEmail", "세금계산서 수신 이메일", bizEmail, "email", "예: tax@company.co.kr")}
          ${f("cmBizAddr", "사업자등록상 주소 (미입력 시 호실 주소)", bizAddr, "text", "법인 본점 등 주소가 다를 때 입력")}
        </div>
      </div>
      <label class="r3-fld" style="margin-top:8px;">메모<textarea id="cmMemo" class="bass-input" rows="3">${Bass.escapeHtml(ct.lessor_memo || "")}</textarea></label>
      <div class="bass-muted" style="font-size:12.5px;margin:8px 0;">
        계약일 ${Bass.escapeHtml(ct.contract_date || "-")} · ${Bass.escapeHtml(ct.lease_type || "")} · ${Bass.escapeHtml(ct.pay_timing || "")}
        ${ct.fixed_date_no ? ` · 접수번호 <code>${Bass.escapeHtml(ct.fixed_date_no)}</code>` : " · 전월세신고 확인 필요"}
      </div>
      ${r.next_terms && Object.keys(r.next_terms).length && !r.reservation ? `<div class="bass-card" style="padding:8px 10px;margin:8px 0;font-size:12.5px;border-color:var(--primary);background:rgba(37,99,235,.06);">
        <strong>📝 저장된 다음 계약 조건</strong>: 보증금 ${fmtWon(r.next_terms.deposit != null ? r.next_terms.deposit : ct.deposit)} · 월세 ${fmtWon(r.next_terms.monthly_rent != null ? r.next_terms.monthly_rent : ct.monthly_rent)} · 관리비 ${fmtWon(r.next_terms.maintenance_fee != null ? r.next_terms.maintenance_fee : ct.maintenance_fee)} · 청소비 ${fmtWon(r.next_terms.cleaning_fee != null ? r.next_terms.cleaning_fee : (ct.cleaning_fee || 0))} · ${Bass.escapeHtml(r.next_terms.pay_timing || ct.pay_timing || "후불")}
        <div class="bass-muted" style="font-size:12px;margin-top:2px;">신규 임차인 입주 또는 연장 적용 순간 현재 계약 조건을 대체합니다.</div>
      </div>` : ""}
      <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
        <button id="cmSave" class="bass-btn bass-btn--sm bass-btn--primary" type="button">💾 저장</button>
        <button id="cmDownloadPdf" class="bass-btn bass-btn--sm" type="button">📥 계약서 PDF 저장</button>
        ${hasPhoto ? `<button id="cmViewPhoto" class="bass-btn bass-btn--sm" type="button">📸 계약서 사진 보기</button>` : ""}
        <button id="cmPhoto" class="bass-btn bass-btn--sm" type="button">📸 계약서 사진 ${hasPhoto ? "교체" : "등록"}</button>
      </div>
      ${ct.keys_released === false ? `<div class="bass-card" style="margin-top:12px;padding:10px;">
        <div style="font-size:13px;margin-bottom:6px;">🔑 잔금 입금 확인 전입니다. 내 은행 앱에서 직접 확인한 뒤 도어락 정보를 열어 주세요.</div>
        <button id="cmKeys" class="bass-btn bass-btn--sm bass-btn--primary" type="button">🔑 잔금 확인 & 도어락 교부</button></div>` : ""}`);

    const readCmVatTax = bindVatTaxPair("cm", () => isVatRoomNo(no), "cmTaxBizWrap");
    if ($m("cmOpenRoomTaxBiz")) {
      $m("cmOpenRoomTaxBiz").addEventListener("click", () => {
        if (L.showRoomTaxBizModal) L.showRoomTaxBizModal(no);
      });
    }
    const dlPdf = $m("cmDownloadPdf");
    if (dlPdf) {
      dlPdf.addEventListener("click", () => {
        const cleanBldg = String(bldgName() || S.currentBranch || "").replace(/[\\/:*?"<>|\s]+/g, "");
        const ymd = String(ct.contract_date || "").slice(0, 10).replace(/\D/g, "");
        const rn = String(ct.room_no || "").endsWith("호") ? ct.room_no : `${ct.room_no}호`;
        downloadWithAuth(`/contracts/${encodeURIComponent(ct.id)}/contract.pdf`, `스마트계약서_${cleanBldg}_${rn}${ymd}.pdf`, false);
      });
    }
    const vp = $m("cmViewPhoto");
    if (vp) {
      vp.addEventListener("click", () => {
        showContractPhotoModal(ct).catch(Bass.showError);
      });
    }
    const saveContractEdits = async () => {
      const tenantName = ($m("cmName").value || "").trim();
      if (!tenantName) {
        Bass.updateAppAlert("warning", "임차인명을 입력해 주세요.");
        return null;
      }
      const vt = readCmVatTax();
      const reqInv = vt.tax_invoice_requested;
      return await Bass.api(APP_ID, "/contracts/edit", {
        method: "POST",
        body: {
          branch: S.currentBranch, contract_id: ct.id,
          deposit: Number($m("cmDep").value || 0), monthly_rent: Number($m("cmRent").value || 0), maintenance_fee: Number($m("cmFee").value || 0), cleaning_fee: Number($m("cmClean").value || 0),
          move_in_date: $m("cmIn").value, expiry_date: $m("cmEx").value, tenant_name: tenantName, tenant_phone: $m("cmTel").value, payer_names: $m("cmPayers").value.split(/[,，、]/).map((x) => x.trim()).filter(Boolean), memo: $m("cmMemo").value,
          tax_invoice_requested: reqInv,
          vat_target: vt.vat_target,
          vat_separate: vt.vat_separate,
          tenant_business_number: reqInv ? $m("cmBizNo").value.trim() : "",
          tenant_company_name: reqInv ? $m("cmComp").value.trim() : "",
          tenant_ceo_name: reqInv ? $m("cmCeo").value.trim() : "",
          tenant_email: reqInv ? $m("cmEmail").value.trim() : "",
          tenant_business_address: reqInv && $m("cmBizAddr") ? $m("cmBizAddr").value.trim() : "",
        },
      });
    };
    $m("cmSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await saveContractEdits();
        if (!res) return;
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        showContractModal(no);
      });
    });
    $m("cmPhoto").addEventListener("click", () => { showReplaceContractPhotoModal(ct); });

    const kb = $m("cmKeys");
    if (kb) {
      kb.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const bal = Math.max(Number(ct.deposit || 0) - Number(ct.contract_deposit || 0), 0);
          const ok = window.confirm(`${no}호 입주일(${ct.move_in_date || "-"})의 잔금 ${fmtWon(bal)}이 내 은행 앱의 실제 입금 내역에 들어온 것을 직접 확인했습니까?\n\n확인하면 도어락·공동현관 정보가 임차인 화면에 바로 열립니다. (임차인이 보여 주는 이체 완료 화면은 위조될 수 있습니다)`);
          if (!ok) return;
          const res = await Bass.api(APP_ID, `/rooms/${r.id}/release-keys`, { method: "POST", body: { balance_checked: true } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
          showContractModal(no);
        });
      });
    }
  }

  // ②-B 스마트 계약 허브 (호실별 서브 메뉴 '🤝 스마트 계약'에서 진입 — 신규 계약 · 연장 계약 통합)
  function showSmartContractModal(no, initialMode = "") {
    const r = roomOf(no);
    if (!r) return;
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("lessor.modal_smart_contract", null, { force: true });
    const ct = r.contract || null;
    const isOcc = Boolean(r.is_occupied && ct);
    const curDep = Number((ct && ct.deposit != null) ? ct.deposit : (r.deposit || 0));
    const curRent = Number((ct && ct.monthly_rent != null) ? ct.monthly_rent : (r.monthly_rent || 0));
    const curFee = Number((ct && ct.maintenance_fee != null) ? ct.maintenance_fee : (r.maintenance_fee || 0));
    const curClean = Number((ct && ct.cleaning_fee != null) ? ct.cleaning_fee : (r.cleaning_fee || 0));
    const curPay = (ct && ct.pay_timing) || r.pay_timing || "후불";
    const nt = r.next_terms || {};
    const ec0 = r.expiry_check || null;
    const ecPrev = Boolean(ec0 && /RENEWAL_/.test(ec0.status || ""));
    const stayPlan = Boolean(ec0 && (ec0.tenant_plan === "STAY" || ecPrev));
    const moveOutPlan = Boolean(ec0 && ec0.tenant_plan === "MOVE_OUT");
    const liveSess = (S.cosignSessions || []).find(
      (s) => String(s.room_no || "") === String(r.room_no || "") && (s.status === "IN_PROGRESS" || s.status === "PAUSED")
    );

    const resolveNextDefaults = () => ({
      hasNt: Object.keys(nt).length > 0 || ecPrev,
      dep0: nt.deposit != null ? Number(nt.deposit) : (ecPrev && ec0.proposed_deposit != null ? Number(ec0.proposed_deposit) : curDep),
      rent0: nt.monthly_rent != null ? Number(nt.monthly_rent) : (ecPrev && ec0.proposed_monthly_rent != null ? Number(ec0.proposed_monthly_rent) : curRent),
      fee0: nt.maintenance_fee != null ? Number(nt.maintenance_fee) : (ecPrev && ec0.proposed_maintenance_fee != null ? Number(ec0.proposed_maintenance_fee) : curFee),
      clean0: nt.cleaning_fee != null ? Number(nt.cleaning_fee) : curClean,
      pay0: nt.pay_timing || curPay,
      term0: Number((nt.lease_term_months != null ? nt.lease_term_months : (ecPrev && ec0.proposed_term_months)) || 12),
    });

    const currentTermsSummaryHtml = (hasNt) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:10px;font-size:12.5px;">
        <span><strong>현재</strong> 보 ${fmtWon(curDep)} · 월 ${fmtWon(curRent)} · 관 ${fmtWon(curFee)}</span>
        ${hasNt ? '<span class="bass-badge bass-badge--info" style="font-size:12px;">다음 조건 저장됨</span>' : ""}
      </div>`;

    const openNewContractForm = () => {
      const { hasNt, dep0, rent0, fee0, clean0, pay0 } = resolveNextDefaults();
      const hasRes = Boolean(r.reservation);
      openModal(`💾 ${Bass.escapeHtml(no)}호 다음 계약 조건`, `
        ${currentTermsSummaryHtml(hasNt)}
        <div class="r3-grid">
          <label class="r3-fld">보증금(원)<input id="ncDep" class="bass-input" type="number" min="0" value="${dep0}"></label>
          <label class="r3-fld">월세(원)<input id="ncRent" class="bass-input" type="number" min="0" value="${rent0}"></label>
          <label class="r3-fld">관리비(원)<input id="ncFee" class="bass-input" type="number" min="0" value="${fee0}"></label>
          <label class="r3-fld">퇴실 청소비(원)<input id="ncClean" class="bass-input" type="number" min="0" value="${clean0}"></label>
          <label class="r3-fld">월세 납부<select id="ncPay" class="bass-input"><option value="후불" ${pay0 === "후불" ? "selected" : ""}>후불</option><option value="선불" ${pay0 === "선불" ? "selected" : ""}>선불</option></select></label>
        </div>
        ${hasRes ? `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:#fffbeb;border:1px solid #fbbf24;font-size:12.5px;color:#92400e;">⚠️ 예약 계약이 이미 체결되어 있어 수정할 수 없습니다.</div>` : ""}
        <div class="bass-row" style="gap:8px;margin-top:12px;flex-wrap:wrap;">
          ${r.is_occupied && !hasRes ? `<button id="ncSaveNext" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">💾 다음 계약 조건 저장</button>` : ""}
          ${r.is_occupied && !hasRes && hasNt ? `<button id="ncClearNext" class="bass-btn bass-btn--sm" type="button">초기화</button>` : ""}
          <button id="ncBack" class="bass-btn bass-btn--sm" type="button">← 이전</button>
        </div>
        <details style="margin-top:10px;font-size:12.5px;color:#64748b;">
          <summary style="cursor:pointer;font-weight:700;">ⓘ 다음 계약 조건 안내 보기</summary>
          <div style="margin-top:6px;line-height:1.6;">• 전출 전까지 현재 계약 조건은 그대로 유지되며, 다음 임차인이 포털에서 계약 요청·입주하는 순간 저장한 조건이 자동 적용됩니다.<br>• 신규 계약 시 계약금은 보증금의 10%로 자동 설정됩니다.</div>
        </details>`);
      $m("ncBack").addEventListener("click", () => showSmartContractModal(no));
      const btnSaveNext = $m("ncSaveNext");
      if (btnSaveNext) {
        btnSaveNext.addEventListener("click", function () {
          Bass.withLock(this, async () => {
            const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/next-terms`, {
              method: "POST",
              body: {
                deposit: Number($m("ncDep").value || 0),
                monthly_rent: Number($m("ncRent").value || 0),
                maintenance_fee: Number($m("ncFee").value || 0),
                cleaning_fee: Number($m("ncClean").value || 0),
                pay_timing: $m("ncPay").value || "후불",
              },
            });
            Bass.updateAppAlert("success", (res && res.message) || `${no}호 다음 계약 조건을 저장했습니다.`);
            await L.refresh();
            showSmartContractModal(no);
          });
        });
      }
      const btnClearNext = $m("ncClearNext");
      if (btnClearNext) {
        btnClearNext.addEventListener("click", function () {
          if (!window.confirm("저장해 둔 다음 계약 조건을 초기화할까요?")) return;
          Bass.withLock(this, async () => {
            const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/next-terms`, { method: "POST", body: { clear: true } });
            Bass.updateAppAlert("success", res.message);
            await L.refresh();
            showSmartContractModal(no);
          });
        });
      }
    };

    if (initialMode === "new") { openNewContractForm(); return; }

    const expiryChip = stayPlan
      ? `<div style="padding:7px 10px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12.5px;margin-bottom:10px;">🏠 만기통보: <strong>연장 희망</strong></div>`
      : (moveOutPlan
        ? `<div style="padding:7px 10px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a;font-size:12.5px;margin-bottom:10px;">📦 만기통보: <strong>전출 예정 (${Bass.escapeHtml((ec0 && ec0.planned_move_out_date) || "")})</strong></div>`
        : "");

    const liveHref = liveSess
      ? `/rent3_contract/?session=${encodeURIComponent(liveSess.id)}&role=lessor&chat=1`
      : "";

    const openPrecontractList = async () => {
      const body = openModal(`📋 ${Bass.escapeHtml(no)}호 가계약 · 방문 예약 현황`, '<div class="bass-muted" style="padding:12px;">불러오는 중…</div>');
      try {
        const res = await Bass.request(`/api/rent3_contract/precontract/lessor-list?branch=${encodeURIComponent(S.currentBranch)}&room_no=${encodeURIComponent(no)}`);
        const items = res.items || [];
        const rowsHtml = items.length ? items.map((p) => {
          let st = { lbl: p.status, cls: "" };
          if (p.status === "PRE_BOOKED") {
            st = (p.lessor_visit_replied_at || p.lessor_visit_reply)
              ? { lbl: "방문 응답 완료", cls: "bass-badge--ok" }
              : { lbl: "방문 예약됨 (응답 대기)", cls: "bass-badge--info" };
          } else if (p.status === "ONSITE_READY") {
            st = p.lessor_onsite_approved_at
              ? { lbl: "조건 승인 완료 (계약금 송금 대기)", cls: "bass-badge--ok" }
              : { lbl: "현장 서명 완료 (임대인 조건 승인 대기)", cls: "bass-badge--warn" };
          } else if (p.status === "COMPLETED") {
            st = { lbl: "본계약 확정", cls: "bass-badge--ok" };
          } else if (p.status === "CLOSED_BY_OTHER") {
            st = { lbl: "선착순 타계약 마감", cls: "" };
          } else if (p.status === "CANCELLED") {
            st = { lbl: "취소됨", cls: "" };
          }
          const facMemo = (p.checks && p.checks.facility_memo) ? String(p.checks.facility_memo) : "";
          const resumeUrl = `${window.location.origin}/rent3_contract/easy.html?id=${encodeURIComponent(p.id)}`;
          const cp = p.contract_progress || null;
          const stepBarHtml = (p.status === "COMPLETED" && cp) ? `
            <div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.6;">
              <div>① 계약금(${fmtWon(p.contract_deposit)}) 입금 확인 · 영수증 PDF 발행 <strong>✅</strong></div>
              <div>② 임차인 잔금 전 등기부 직접 확인: <strong>${cp.balance_registry_changed ? "⚠️ 변동 신고됨" : (cp.balance_registry_checked ? "✅ 변동 없음 확인 완료" : "⏳ 임차인 내 집 앱 확인 대기")}</strong></div>
              <div>③ 잔금(${fmtWon(cp.balance_amount)}) 확인 · 도어락 교부 · 입주: <strong>${cp.keys_released ? `🎉 완료 (${Bass.escapeHtml(String(cp.keys_released_at || "").slice(0, 10))})` : (cp.balance_sent ? "💸 임차인 잔금 송금 완료 · 입금 확인 대기" : "⏳ 잔금 확인 대기")}</strong></div>
            </div>` : "";
          return `<div class="bass-card" style="padding:10px 12px;margin-bottom:8px;font-size:13px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
              <strong>${Bass.escapeHtml(p.applicant_name)} (${Bass.escapeHtml(p.applicant_phone)})</strong>
              <span>
                ${(p.status === "ONSITE_READY" && p.deposit_sent_at) ? `<span class="bass-badge bass-badge--warn" style="font-size:12px;margin-right:4px;">💸 계약금 송금 완료</span>` : ""}
                <span class="bass-badge ${st.cls}" style="font-size:12px;">${Bass.escapeHtml(st.lbl)}</span>
              </span>
            </div>
            <div class="bass-muted" style="font-size:12.5px;line-height:1.5;">
              예약번호 <code>${Bass.escapeHtml(p.code)}</code> · 방문 ${Bass.escapeHtml(p.visit_date)} ${Bass.escapeHtml(p.visit_time)} · 입주 ${Bass.escapeHtml(p.move_in_date)}<br>
              보증금 ${fmtWon(p.deposit)} (계약금 ${fmtWon(p.contract_deposit)}) · 월세 ${fmtWon(p.monthly_rent)}
            </div>
            ${p.lessor_visit_reply ? `<div style="margin-top:6px;padding:6px 9px;border-radius:8px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12px;">💬 임차인 응답 완료: <strong>${Bass.escapeHtml(p.lessor_visit_reply)}</strong></div>` : ""}
            ${facMemo ? `<div style="margin-top:6px;padding:6px 9px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:12px;">📝 임차인 제시 조건: <strong>${Bass.escapeHtml(facMemo)}</strong></div>` : ""}
            ${p.lessor_onsite_approved_at ? `<div style="margin-top:6px;padding:6px 9px;border-radius:8px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12px;">✅ 신분증 · 조건 승인 완료${p.lessor_onsite_memo ? ` · <strong>${Bass.escapeHtml(p.lessor_onsite_memo)}</strong>` : ""}</div>` : ""}
            ${stepBarHtml}
            <div class="bass-row" style="gap:6px;flex-wrap:wrap;margin-top:8px;">
              ${(p.status === "ONSITE_READY" && !p.lessor_onsite_approved_at) ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary js-pc-onsite-approve" data-pcid="${Bass.escapeHtml(p.id)}" style="min-height:42px;">🤝 신분증 · 제시 조건 승인</button>` : ""}
              ${(p.status === "ONSITE_READY" && p.lessor_onsite_approved_at) ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary js-pc-approve" data-pcid="${Bass.escapeHtml(p.id)}" data-cdep="${p.contract_deposit}" style="min-height:42px;">💰 계약금 입금 확인 · 본계약 승인</button>` : ""}
              ${p.status === "PRE_BOOKED" ? `<button type="button" class="bass-btn bass-btn--sm js-pc-copy" data-url="${Bass.escapeHtml(resumeUrl)}" style="min-height:40px;">🔗 현장 이어하기 링크 복사</button>` : ""}
              ${(p.status === "PRE_BOOKED" || p.status === "ONSITE_READY") ? `<button type="button" class="bass-btn bass-btn--sm js-pc-cancel" data-pcid="${Bass.escapeHtml(p.id)}" style="min-height:40px;">취소</button>` : ""}
              ${(p.status === "COMPLETED" && cp) ? `<button type="button" class="bass-btn bass-btn--sm js-pc-pdf" data-cid="${Bass.escapeHtml(cp.contract_id)}" style="min-height:40px;">📥 ${cp.keys_released ? "최종 계약서(잔금 포함) PDF" : "계약서 · 계약금 영수증 PDF"}</button>` : ""}
              ${(p.status === "COMPLETED" && cp && !cp.keys_released)
                ? (cp.balance_registry_checked && !cp.balance_registry_changed
                  ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary js-pc-release" data-rid="${Bass.escapeHtml(cp.room_id)}" data-bal="${cp.balance_amount}" data-mi="${Bass.escapeHtml(p.move_in_date)}" style="min-height:42px;">🔑 잔금 입금 확인 · 도어락 교부 (입주)</button>`
                  : `<button type="button" class="bass-btn bass-btn--sm" disabled style="min-height:42px;opacity:.6;cursor:not-allowed;">${cp.balance_registry_changed ? "⚠️ 임차인 등기부 이상 신고됨" : "⏳ 임차인 등기부 확인 대기 중"}</button>`)
                : ""}
            </div>
          </div>`;
        }).join("") : '<div class="bass-muted" style="padding:16px;text-align:center;">접수된 가계약(방문 예약)이 없습니다.</div>';
        body.innerHTML = `${rowsHtml}<div style="margin-top:10px;"><button type="button" id="pcListBack" class="bass-btn bass-btn--sm">${liveSess ? "← 이전" : "닫기"}</button></div>`;
        const pendingReplyItems = items.filter((p) => p.status === "PRE_BOOKED" && !p.lessor_visit_replied_at);
        const finishBack = () => (liveSess ? showSmartContractModal(no) : closeModal());
        const openReplyPopup = () => {
          const prevPop = document.getElementById("r3PcReplyPopup");
          if (prevPop) prevPop.remove();
          const summaryTxt = pendingReplyItems
            .map((p) => `${Bass.escapeHtml(p.applicant_name)}님 (${Bass.escapeHtml(p.visit_date)} ${Bass.escapeHtml(p.visit_time)})`)
            .join(", ");
          const chips = [
            "알겠습니다. 예약하신 일정에 현장에서 뵙겠습니다.",
            "알겠습니다. 도착하시면 연락 주세요.",
            "일정 조율이 필요합니다. 연락 부탁드립니다.",
          ];
          const pop = document.createElement("div");
          pop.id = "r3PcReplyPopup";
          pop.style.cssText = "position:fixed;inset:0;z-index:1100;background:rgba(15,23,42,.52);display:flex;align-items:center;justify-content:center;padding:16px;";
          pop.innerHTML = `
            <div style="width:100%;max-width:420px;background:#fff;border-radius:16px;padding:18px;box-shadow:0 20px 50px rgba(15,23,42,.25);font-size:13.5px;line-height:1.6;">
              <h4 style="margin:0 0 6px;font-size:16px;font-weight:900;color:#0f172a;">💬 임차인에게 방문 확인 응답</h4>
              <div class="bass-muted" style="font-size:12.5px;margin-bottom:10px;">대상: ${summaryTxt}</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
                ${chips.map((c) => `<button type="button" class="bass-btn bass-btn--sm js-pc-chip" data-msg="${Bass.escapeHtml(c)}" style="font-size:12px;text-align:left;white-space:normal;height:auto;padding:6px 10px;">${Bass.escapeHtml(c)}</button>`).join("")}
              </div>
              <input id="pcReplyMsg" class="bass-input" value="${Bass.escapeHtml(chips[0])}" placeholder="임차인에게 전달할 응답 메시지" style="margin-bottom:12px;">
              <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button type="button" id="pcReplySkip" class="bass-btn bass-btn--sm">응답 없이 닫기</button>
                <button type="button" id="pcReplyConfirm" class="bass-btn bass-btn--primary" style="min-width:96px;">확인</button>
              </div>
            </div>`;
          document.body.appendChild(pop);
          pop.querySelectorAll(".js-pc-chip").forEach((ch) => {
            ch.addEventListener("click", () => {
              const inp = pop.querySelector("#pcReplyMsg");
              if (inp) inp.value = ch.dataset.msg || "";
            });
          });
          pop.querySelector("#pcReplySkip").addEventListener("click", () => {
            pop.remove();
            finishBack();
          });
          pop.querySelector("#pcReplyConfirm").addEventListener("click", function () {
            const msg = (pop.querySelector("#pcReplyMsg").value || "").trim() || chips[0];
            Bass.withLock(this, async () => {
              for (const p of pendingReplyItems) {
                await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(p.id)}/lessor-reply`, {
                  method: "POST",
                  body: { message: msg },
                });
              }
              Bass.updateAppAlert("success", "임차인에게 응답을 전달했습니다.");
              await L.refresh();
              pop.remove();
              finishBack();
            }, "전달 중…");
          });
        };
        body.querySelector("#pcListBack").addEventListener("click", () => {
          if (pendingReplyItems.length > 0) openReplyPopup();
          else finishBack();
        });
        body.querySelectorAll(".js-pc-copy").forEach((b) => b.addEventListener("click", async () => {
          await copyText(b.dataset.url);
          Bass.updateAppAlert("success", "현장 이어하기 링크를 복사했습니다.");
        }));
        body.querySelectorAll(".js-pc-onsite-approve").forEach((b) => b.addEventListener("click", () => {
          const item = items.find((x) => x.id === b.dataset.pcid);
          if (item) openLessorOnsiteApproveModal(item, openPrecontractList);
        }));
        body.querySelectorAll(".js-pc-approve").forEach((b) => b.addEventListener("click", function () {
          const cdep = Number(b.dataset.cdep || 0);
          if (!window.confirm(`계약금 ${fmtWon(cdep)} 입금을 내 은행 앱에서 직접 확인하셨나요?\n\n승인하면 본계약 체결·임차인 자동 회원가입이 완료되고, 같은 호실의 다른 가계약은 선착순 마감됩니다.`)) return;
          Bass.withLock(this, async () => {
            const done = await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(b.dataset.pcid)}/lessor-complete`, {
              method: "POST",
              body: { deposit_confirmed: true },
            });
            Bass.updateAppAlert("success", done.message);
            await L.refresh();
            openPrecontractList();
          });
        }));
        body.querySelectorAll(".js-pc-cancel").forEach((b) => b.addEventListener("click", function () {
          if (!window.confirm("이 가계약 신청을 취소할까요?")) return;
          Bass.withLock(this, async () => {
            await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(b.dataset.pcid)}/cancel`, { method: "POST", body: { reason: "임대인 취소" } });
            Bass.updateAppAlert("success", "가계약이 취소되었습니다.");
            openPrecontractList();
          });
        }));
        body.querySelectorAll(".js-pc-pdf").forEach((b) => b.addEventListener("click", () => {
          const cid = b.dataset.cid;
          const cleanBldg = String(bldgName() || S.currentBranch || "").replace(/[\\/:*?"<>|\s]+/g, "");
          const rn = String(no || "").endsWith("호") ? no : `${no}호`;
          downloadWithAuth(`/contracts/${encodeURIComponent(cid)}/contract.pdf`, `스마트계약서_${cleanBldg}_${rn}.pdf`, false);
        }));
        body.querySelectorAll(".js-pc-release").forEach((b) => b.addEventListener("click", function () {
          const bal = Number(b.dataset.bal || 0);
          const mi = b.dataset.mi || "-";
          if (!window.confirm(`${no}호 입주일(${mi}) 잔금 ${fmtWon(bal)}이 내 은행 앱 입금 내역에 들어온 것을 직접 확인하셨습니까?\n\n확인하면 잔금 포함 최종 계약서 PDF가 자동 갱신되고, 임차인 화면에 도어락·공동현관 정보가 즉시 열립니다.`)) return;
          Bass.withLock(this, async () => {
            const done = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(b.dataset.rid)}/release-keys`, {
              method: "POST",
              body: { balance_checked: true },
            });
            Bass.updateAppAlert("success", done.message || "잔금 확인 및 도어락 교부를 완료했습니다.");
            await L.refresh();
            openPrecontractList();
          });
        }));
      } catch (err) {
        body.innerHTML = `<div style="color:var(--err);padding:12px;">${Bass.escapeHtml(err.message)}</div>`;
      }
    };

    if (!liveSess) {
      openPrecontractList();
      return;
    }

    openModal(`🤝 ${Bass.escapeHtml(no)}호 스마트 계약`, `
      ${currentTermsSummaryHtml(Object.keys(nt).length > 0 || ecPrev)}
      ${expiryChip}
      <a class="bass-btn bass-btn--primary" href="${liveHref}" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;text-decoration:none;box-sizing:border-box;margin-bottom:10px;font-size:15px;">
        ⚡ 진행 중인 ${liveSess.mode === "RENEWAL" ? "연장" : "신규"} 계약방 입장 →
      </a>
      <div style="display:grid;gap:8px;">
        <button id="scPreListBtn" class="bass-btn" type="button" style="width:100%;min-height:46px;font-size:14.5px;">📋 가계약 · 방문 예약 현황 &amp; 본계약 승인</button>
        <button id="scCancelRoomBtn" class="bass-btn bass-btn--sm" type="button" style="width:100%;min-height:40px;color:#b91c1c;border-color:#fca5a5;">🗑️ ${Bass.escapeHtml(no)}호 진행 중 계약 취소 · 초기화</button>
      </div>`);

    const scPre = $m("scPreListBtn");
    if (scPre) scPre.addEventListener("click", openPrecontractList);
    const scCancelRoom = $m("scCancelRoomBtn");
    if (scCancelRoom) {
      scCancelRoom.addEventListener("click", function () {
        if (!window.confirm(`${no}호의 진행 중·보류 중인 계약을 모두 취소하고 처음 상태로 되돌릴까요?\n(이미 체결 완료된 기존 입주 계약은 건드리지 않습니다)`)) return;
        Bass.withLock(this, async () => {
          const res = await Bass.request("/api/rent3_contract/precontract/cancel-all-in-progress", {
            method: "POST",
            body: { branch: S.currentBranch, room_no: no, reason: `${no}호 진행 중 계약 초기화` },
          });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
          showSmartContractModal(no);
        });
      });
    }
  }

  // ③ 만기통보: 전출계획 확인 문자 → 결과 기록 → (전출 의사 없으면) 5% 이내 갱신 안내 문자
  function showExpiryModal(no) {
    const r = roomOf(no);
    const ct = r && r.contract;
    if (!ct) return;
    const ew = r.expiry_window;
    const ec = r.expiry_check;
    const phone = ct.tenant_phone || (r.tenant && r.tenant.phone) || "";
    const deadline = ew && ew.notice_deadline_date ? `${dotDate(ew.notice_deadline_date)}까지 ` : "";
    const msg1 = `[${bldgName()}] ${no}호 ${ct.tenant_name}님 안녕하세요, 임대인입니다.\n계약 만기가 ${dotDate(ct.expiry_date)}입니다. 만기 후 이사(전출) 계획이 있으신지 ${deadline}알려 주시기 바랍니다.\n연장(전출의사 없음) 시에는 월세 5% 범위 내에서 인상된 조건으로 재계약이 진행됩니다. 자세한 조건은 따로 안내드리겠습니다.`;
    const stay = Boolean(ec && (ec.tenant_plan === "STAY" || /RENEWAL/.test(ec.status || "")));
    const moveOut = Boolean(ec && ec.tenant_plan === "MOVE_OUT");
    const nt0 = r.next_terms || {};
    const liveExRen = (S.cosignSessions || []).find(
      (s) => String(s.room_no || "") === String(r.room_no || "") && s.mode === "RENEWAL" && (s.status === "IN_PROGRESS" || s.status === "PAUSED")
    );
    const exLessorAcct0 = (liveExRen && liveExRen.lessor_account) || nt0.lessor_account || ct.lessor_account || (S.dash && S.dash.lessor && S.dash.lessor.account_number) || "";
    const exRefundAcct0 = (liveExRen && liveExRen.tenant_refund_account) || nt0.tenant_refund_account || ct.tenant_refund_account || (r.tenant && r.tenant.account_number) || "";
    const previewed = Boolean(ec && /RENEWAL_/.test(ec.status || ""));
    const dep0 = previewed ? ((ec && ec.proposed_deposit) || r.deposit) : (nt0.deposit != null ? nt0.deposit : ((ec && ec.proposed_deposit) || r.deposit));
    const rent0 = (previewed && ec.proposed_monthly_rent) ? ec.proposed_monthly_rent : (nt0.monthly_rent != null ? nt0.monthly_rent : Number(r.monthly_rent || 0));
    const fee0 = (previewed && ec.proposed_maintenance_fee != null) ? ec.proposed_maintenance_fee : (nt0.maintenance_fee != null ? nt0.maintenance_fee : r.maintenance_fee);
    const maxDep = Math.round(Number(r.deposit || 0) * 1.05);
    const maxRent = Math.round(Number(r.monthly_rent || 0) * 1.05);
    const planButtonsHtml = `
      <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
        <button id="exStay" class="bass-btn ${!stay && !moveOut ? "bass-btn--primary" : "bass-btn--sm"}" type="button" style="flex:1;min-height:44px;">🏠 연장 희망</button>
        <button id="exOut" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">📦 전출 예정</button>
        <input id="exOutDate" class="bass-input" type="date" style="width:144px;min-height:44px;" value="${Bass.escapeHtml(ct.expiry_date || "")}" aria-label="전출 예정일">
      </div>`;

    const stepBodyHtml = !ec
      ? `
        <button id="exCopy1" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;font-size:15px;">📋 1단계 · 전출 여부 확인 문자 보내기</button>
        <details style="margin-top:12px;font-size:13px;color:#475569;">
          <summary style="cursor:pointer;font-weight:700;">답변을 이미 받으셨나요? (직접 기록 ▾)</summary>
          <div style="margin-top:8px;">${planButtonsHtml}</div>
        </details>`
      : (!stay && !moveOut
        ? `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:10px;font-size:13px;">
            <span>✅ 1단계 · 확인 문자 발송됨</span>
            <button id="exCopy1" class="bass-btn bass-btn--sm" type="button">다시 보내기</button>
          </div>
          <div style="font-size:13px;font-weight:800;margin-bottom:6px;">2단계 · 임차인 답변 선택</div>
          ${planButtonsHtml}`
        : (moveOut
          ? `
            <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a;font-size:13px;margin-bottom:10px;">
              ✅ <strong>전출 예정 확정</strong> · ${Bass.escapeHtml(ec.planned_move_out_date || ct.expiry_date || "")}
            </div>
            <div style="display:grid;gap:8px;">
              <button id="exGoListingPdf" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;font-size:15px;">📄 매물 등록 · 포털 공개 →</button>
              <button id="exGoNewSmart" class="bass-btn" type="button" style="width:100%;min-height:44px;">💾 다음 계약 조건 미리 저장</button>
            </div>
            <details style="margin-top:12px;font-size:12.5px;color:#64748b;">
              <summary style="cursor:pointer;font-weight:700;">답변 변경 · 문자 다시 보내기 ▾</summary>
              <div style="margin-top:8px;display:grid;gap:8px;">
                ${planButtonsHtml}
                <button id="exCopy1" class="bass-btn bass-btn--sm" type="button">📋 확인 문자 다시 보내기</button>
              </div>
            </details>`
          : `
            <div style="padding:8px 10px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:13px;margin-bottom:10px;">
              ✅ <strong>연장 희망 확정</strong> · 아래 조건 확인 후 임차인을 호출하세요
            </div>
            <div class="r3-grid">
              <label class="r3-fld">보증금 <span class="bass-muted">최대 ${fmtWon(maxDep)}</span><input id="exDep" class="bass-input" type="number" value="${dep0}"></label>
              <label class="r3-fld">월세 <span class="bass-muted">최대 ${fmtWon(maxRent)}</span><input id="exRent" class="bass-input" type="number" value="${rent0}"></label>
              <label class="r3-fld">관리비<input id="exFee" class="bass-input" type="number" value="${fee0}"></label>
              <label class="r3-fld">연장 개월<input id="exTerm" class="bass-input" type="number" value="${(ec && ec.proposed_term_months) || 12}"></label>
            </div>
            ${vatTaxBoxHtml("ex", isVatRoomNo(no), Boolean(ct.tax_invoice_requested))}
            <div style="margin-top:8px;padding:9px 10px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;">
              <div style="font-size:12.5px;font-weight:800;color:#0f172a;margin-bottom:6px;">💳 계좌 확인 · 수정 (계약서 기재)</div>
              <div style="display:grid;gap:6px;">
                <label class="r3-fld">임차료 수납 계좌 (임대인)<input id="exLessorAcct" class="bass-input" value="${Bass.escapeHtml(exLessorAcct0)}" placeholder="예: 국민 123456-01-789012 홍길동"></label>
                <label class="r3-fld">보증금 환불 계좌 (임차인)<input id="exRefundAcct" class="bass-input" value="${Bass.escapeHtml(exRefundAcct0)}" placeholder="예: 신한 110-123-456789 (임차인도 서명 시 수정 가능)"></label>
              </div>
            </div>
            <div style="display:grid;gap:8px;margin-top:10px;">
              <button id="exCopy2" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;font-size:15px;">📞 재계약 조건 저장 · 임차인 호출 문자</button>
              ${ec && ec.cosign_session_id ? `<a class="bass-btn" href="/rent3_contract/?session=${Bass.escapeHtml(ec.cosign_session_id)}&role=lessor&chat=1" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;text-decoration:none;box-sizing:border-box;">🤝 재계약방 바로 입장 →</a>` : ""}
            </div>
            <details style="margin-top:12px;font-size:12.5px;color:#64748b;">
              <summary style="cursor:pointer;font-weight:700;">추가 메뉴 (예고만 저장 · 암호 안내 · 답변 변경 ▾)</summary>
              <div style="margin-top:8px;display:grid;gap:6px;">
                <button id="exSend" class="bass-btn bass-btn--sm" type="button">📝 갱신 예고만 기록·앱 전달</button>
                <button id="exPwRemind" class="bass-btn bass-btn--sm" type="button">🔒 새 암호 설정 링크 복사</button>
                <button id="exCopy1" class="bass-btn bass-btn--sm" type="button">📋 확인 문자 다시 보내기</button>
                ${planButtonsHtml}
              </div>
            </details>`));

    openModal(`📅 ${Bass.escapeHtml(no)}호 · 만기통보`, `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:10px;font-size:12.5px;">
        <span><strong>${Bass.escapeHtml(ct.tenant_name || "")}</strong> · 만기 ${Bass.escapeHtml(dotDate(ct.expiry_date))}</span>
        <span class="bass-badge ${ec ? "bass-badge--info" : "bass-badge--warn"}" style="font-size:12px;">${ec ? Bass.escapeHtml(expiryStatusLabel(ec)) : "미통보"}</span>
      </div>
      ${stepBodyHtml}`);

    $m("exCopy1").addEventListener("click", async () => {
      await copyAndSms(msg1, phone);
      if (!ec) {
        try {
          await Bass.api(APP_ID, "/expiry/request-check", { method: "POST", body: { branch: S.currentBranch, room_no: no } });
          await L.refresh();
          showExpiryModal(no);
        } catch (e) { Bass.showError(e); }
      }
    });
    const plan = (p) => function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/expiry/record-plan", {
          method: "POST",
          body: {
            branch: S.currentBranch, room_no: no, tenant_plan: p,
            planned_move_out_date: p === "MOVE_OUT" ? ($m("exOutDate").value || ct.expiry_date || "") : "",
            tenant_memo: p === "MOVE_OUT" ? "임차인 문자 답변 — 만기 퇴실 예정" : "임차인 문자 답변 — 전출의사 없음(거주 연장 희망)",
            prelist_vacancy: true,
          },
        });
        Bass.updateAppAlert(res.level || "success", res.message, res.hint);
        await L.refresh();
        showExpiryModal(no);
      });
    };
    $m("exStay").addEventListener("click", plan("STAY"));
    $m("exOut").addEventListener("click", plan("MOVE_OUT"));
    if ($m("exGoNewSmart")) {
      $m("exGoNewSmart").addEventListener("click", () => showSmartContractModal(no, "new"));
    }
    if ($m("exGoListingPdf")) {
      $m("exGoListingPdf").addEventListener("click", () => {
        closeModal();
        S.listingTargetRoomNo = no;
        L.switchTab("rooms");
      });
    }
    if (stay) {
      const readExVatTax = bindVatTaxPair("ex", () => isVatRoomNo(no));
      const readExpiryInputs = () => {
        const d = Number($m("exDep").value || 0);
        const rt = Number($m("exRent").value || 0);
        const fe = Number($m("exFee").value || 0);
        const tm = Math.max(1, Number($m("exTerm").value || 12));
        if (Number(r.deposit || 0) > 0 && d > maxDep) {
          Bass.updateAppAlert("warning", `보증금은 법정 5% 상한(${fmtWon(maxDep)}) 이내로 입력해 주세요.`);
          return null;
        }
        if (Number(r.monthly_rent || 0) > 0 && rt > maxRent) {
          Bass.updateAppAlert("warning", `월세는 법정 5% 상한(${fmtWon(maxRent)}) 이내로 입력해 주세요.`);
          return null;
        }
        const lessor_account = ($m("exLessorAcct") && $m("exLessorAcct").value || "").trim();
        const tenant_refund_account = ($m("exRefundAcct") && $m("exRefundAcct").value || "").trim();
        return { d, rt, fe, tm, lessor_account, tenant_refund_account, ...readExVatTax() };
      };
      const openOrSyncRenewal = async (v) => {
        return await Bass.api(APP_ID, "/expiry/preview-renewal", {
          method: "POST",
          body: {
            branch: S.currentBranch, room_no: no,
            proposed_deposit: v.d, proposed_monthly_rent: v.rt,
            proposed_maintenance_fee: v.fe, proposed_term_months: v.tm,
            vat_target: v.vat_target, vat_separate: v.vat_separate, tax_invoice_requested: v.tax_invoice_requested,
            lessor_account: v.lessor_account,
            tenant_refund_account: v.tenant_refund_account,
            renewal_note: "전출의사가 없으셔서 연장 재계약 조건을 사전 예고드립니다.", open_cosign_session: true,
          },
        });
      };
      $m("exCopy2").addEventListener("click", function () {
        const v = readExpiryInputs();
        if (!v) return;
        Bass.withLock(this, async () => {
          // 기존 세션 유무와 무관하게 입력한 재계약 조건(인상예정액)을 예고장·다음계약조건·재계약 창에 항상 동기화한다
          const res = await openOrSyncRenewal(v);
          const chk = (res && res.check) || {};
          const sid = chk.cosign_session_id || (ec && ec.cosign_session_id) || "";
          const d = chk.proposed_deposit != null ? Number(chk.proposed_deposit) : v.d;
          const rt = chk.proposed_monthly_rent != null ? Number(chk.proposed_monthly_rent) : v.rt;
          const fe = chk.proposed_maintenance_fee != null ? Number(chk.proposed_maintenance_fee) : v.fe;
          const tm = chk.proposed_term_months != null ? Number(chk.proposed_term_months) : v.tm;
          await L.refresh();
          const targetPath = (res && res.guest_renewal_url) || `/rent3_contract/?session=${encodeURIComponent(sid)}&role=tenant`;
          const url = `${shareOrigin()}${targetPath}`;
          const callMsg = `[${bldgName()}] ${no}호 ${ct.tenant_name}님, 계약 만기(${dotDate(ct.expiry_date)})를 앞두고 비대면 재계약 창을 열었습니다.\n보증금 ${fmtWon(d)} / 월세 ${fmtWon(rt)} / 관리비 ${fmtWon(fe)} (${tm}개월 연장)\n아래 링크에서 입주 회원가입(또는 로그인) 후 당일 등기부등본 확인과 자필 전자서명으로 재계약이 완료됩니다.\n${url}`;
          await copyAndSms(callMsg, phone);
          Bass.updateAppAlert("success", `${no}호 재계약 조건(보증금 ${fmtWon(d)} / 월세 ${fmtWon(rt)})을 재계약 창에 반영하고 호출 문자를 준비했습니다.`);
          showExpiryModal(no);
        });
      });
      $m("exPwRemind").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, "/expiry/remind-password", {
            method: "POST",
            body: { branch: S.currentBranch, room_no: no },
          });
          const fullText = (res.sms_text || "").replace(res.url, window.location.origin + res.url);
          await copyAndSms(fullText, phone);
          Bass.updateAppAlert("success", res.message);
        });
      });
      $m("exSend").addEventListener("click", function () {
        const v = readExpiryInputs();
        if (!v) return;
        Bass.withLock(this, async () => {
          const res = await openOrSyncRenewal(v);
          const sid = res && res.check && res.check.cosign_session_id;
          Bass.updateAppAlert(res.level || "success", res.message, res.hint);
          if (sid) {
            window.location.href = `/rent3_contract/?session=${encodeURIComponent(sid)}&role=lessor`;
            return;
          }
          await L.refresh();
          showExpiryModal(no);
        });
      });
    }
  }

  // ④ 전출 정산: 임차인 정보 · 공제 후 환불액 문자 요약 → 복사 → 정산서 게시/임시저장
  function showMoveOutModal(no) {
    const r = roomOf(no);
    const ct = r && r.contract;
    if (!ct || !r.ledger) return;
    const lb = r.checkout_liability || {};
    const early = Number(lb.early_amount || 0);
    const partialAuto = Number(lb.partial_amount || 0);
    const unpaidAuto = Number(lb.unpaid_now || 0) + Math.max(0, early - partialAuto);
    const earlyWho = lb.reason === "NEW_TENANT" ? "새 임차인 입주 전날" : "만기일";
    const dep = Number(ct.deposit || 0);
    const cleanAgreed = Number(ct.cleaning_fee || 0);
    const phone = ct.tenant_phone || (r.tenant && r.tenant.phone) || "";
    const num = (id) => Number(($m(id) && $m(id).value) || 0);
    const prev = ((S.dash && S.dash.checkouts) || []).find((x) => x.room_no === no && ["DRAFT", "CALCULATED", "DISPUTED"].includes(x.status) && (Number(x.rent_unpaid_auto || 0) + Number(x.rent_prorated_auto || 0) + Number(x.rent_unpaid || 0) > 0 || Number(x.refund_amount || 0) > 0 && "rent_unpaid_auto" in x));
    const pv = (k, auto) => (prev && k in prev ? Number(prev[k] || 0) : auto);
    const published = Boolean(prev && prev.status !== "DRAFT");
    openModal(`📦 ${Bass.escapeHtml(no)}호 ${Bass.escapeHtml(ct.tenant_name || "")} · 전출 정산`, `
      <div style="font-size:13px;line-height:1.7;margin-bottom:8px;">
        👤 <strong>${Bass.escapeHtml(ct.tenant_name || "")}</strong> ${phone ? `· ${Bass.escapeHtml(phone)}` : ""}<br>
        전입 ${Bass.escapeHtml(dotDate(ct.move_in_date))} · 만기 ${Bass.escapeHtml(dotDate(ct.expiry_date))}
      </div>
      <div class="bass-muted" style="font-size:12.5px;margin-bottom:6px;"><strong>전출 정산 = 임차보증금 − 미납 임차료 − 일할 계산 임차료 − 청소비 − 미납 공과금(전기·수도·가스 등)</strong>. 자동 계산된 값을 임대인이 고칠 수 있고, 보낸 정산서는 임차인이 확인합니다.</div>
      <div class="r3-grid">
        <label class="r3-fld">전출일<input id="moDate" class="bass-input" type="date" value="${Bass.escapeHtml(S.dash.today || "")}"></label>
        <label class="r3-fld">임차보증금<input class="bass-input" type="text" value="${fmtWon(dep)}" readonly></label>
        <label class="r3-fld">미납 임차료(원) <span class="bass-muted">(자동 ${fmtWon(unpaidAuto)})</span><input id="moUnpaid" class="bass-input mo-in" type="number" min="0" value="${pv("rent_unpaid", unpaidAuto)}"></label>
        <label class="r3-fld">일할 계산 임차료(원) <span class="bass-muted">(자동 ${fmtWon(partialAuto)}${Number(lb.partial_days || 0) > 0 ? ` · ${Number(lb.partial_days)}일분` : ""})</span><input id="moProrated" class="bass-input mo-in" type="number" min="0" value="${pv("rent_prorated", partialAuto)}"></label>
        <label class="r3-fld">청소비(원) <span class="bass-muted">${cleanAgreed > 0 ? `(계약 약정 ${fmtWon(cleanAgreed)} 이내)` : "(계약에 약정 없음)"}</span><input id="moClean" class="bass-input mo-in" type="number" min="0" max="${cleanAgreed}" value="${prev ? Math.min(pv("cleaning_fee", cleanAgreed), cleanAgreed) : cleanAgreed}" ${cleanAgreed > 0 ? "" : "readonly"}></label>
        <label class="r3-fld">미납 전기요금(원)<input id="moElec" class="bass-input mo-in" type="number" min="0" value="${pv("utility_electric", 0)}"></label>
        <label class="r3-fld">미납 수도요금(원)<input id="moWater" class="bass-input mo-in" type="number" min="0" value="${pv("utility_water", 0)}"></label>
        <label class="r3-fld">미납 가스요금(원)<input id="moGas" class="bass-input mo-in" type="number" min="0" value="${pv("utility_gas", 0)}"></label>
        <label class="r3-fld">기타 공과금(원)<input id="moUtilOther" class="bass-input mo-in" type="number" min="0" value="${pv("utility_other", 0)}"></label>
        <label class="r3-fld">파손 복구비(원)<input id="moDmg" class="bass-input mo-in" type="number" min="0" value="${pv("damage_restoration_fee", 0)}"></label>
      </div>
      ${early > 0 ? `<div class="bass-muted" style="font-size:12.5px;line-height:1.6;margin-top:6px;">만기 전 퇴실이라 <strong>${Bass.escapeHtml(dotDate(lb.end_date))}(${earlyWho})</strong>까지 월 임차료를 부담합니다. 1개월분은 매달 전입일부터 다음 달 전입일 전날까지이며, 한 달 기간 중간에 끝나면 <strong>(경과 일수 × 월 임차료 ${fmtWon(lb.monthly_total)}) ÷ 30</strong>만 징수합니다${Number(lb.partial_days || 0) > 0 ? ` — 이번에는 ${Number(lb.partial_days)}일분 ${fmtWon(lb.partial_amount)}이 일할 계산 임차료입니다` : ""}.</div>` : ""}
      <div id="moFormula" class="bass-card" style="margin-top:8px;padding:10px;font-size:13px;line-height:1.7;"></div>
      <label class="bass-card" style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding:10px;cursor:pointer;font-size:13.5px;font-weight:700;border-color:var(--warn);">
        <input id="moPublish" type="checkbox" style="margin-top:3px;width:20px;height:20px;" ${published ? "checked" : ""}>
        <span>정산을 마쳤습니다 — <strong>임차인에게 게시</strong><br><span class="bass-muted" style="font-weight:400;font-size:12.5px;">체크하고 보내야 임차인이 정산서를 볼 수 있습니다. 체크하지 않으면 <strong>임시 저장</strong>만 되어 임차인에게 보이지 않고 알림도 가지 않습니다(수정하는 중에 임차인이 보고 이의 제기를 하지 않도록).</span></span>
      </label>
      <div class="bass-row" style="gap:6px;flex-wrap:wrap;margin-top:8px;">
        <button id="moCopy" class="bass-btn bass-btn--sm" type="button">📋 복사 → 임차인 문자창</button>
        <button id="moDone" class="bass-btn bass-btn--sm bass-btn--primary" type="button">${published ? "📤 정산서 게시" : "💾 임시 저장 (임차인에게 안 보임)"}</button>
        ${!r.is_published ? `<button id="moGoListingPdf" class="bass-btn bass-btn--sm" type="button">📄 표준 임대조건 PDF · 매물 등록</button>` : ""}
      </div>
      <div id="moState" style="margin-top:10px;"></div>
      <div class="bass-muted" style="font-size:12px;margin-top:6px;">정산서를 보내면 임차인 앱·채팅에 도착하고, 임차인이 <strong>[정산 내역 확인]</strong>을 누르면 여기에 확인 표시가 뜹니다. 이어서 임차인이 <strong>본인 명의 계좌</strong>를 입력하고 동의하면 <strong>송금 완료 표시</strong>를 합니다. 임차인이 받았다고 확인하거나(또는 7일 안에 이의가 없으면) 퇴실이 확정되어 공실 매물로 공개됩니다. 이의가 오면 채팅·통화로 협의한 뒤 금액을 고쳐 다시 보내세요.</div>`);

    const clean = () => Math.min(Math.max(0, num("moClean")), cleanAgreed);
    const utilTotal = () => num("moElec") + num("moWater") + num("moGas") + num("moUtilOther");
    const deductTotal = () => num("moUnpaid") + num("moProrated") + clean() + utilTotal() + num("moDmg");
    const refund = () => Math.max(0, dep - deductTotal());
    const drawFormula = () => {
      const short = Math.max(0, deductTotal() - dep);
      $m("moFormula").innerHTML = `<strong>정산 내역</strong><br>임차보증금 ${fmtWon(dep)} − 미납 임차료 ${fmtWon(num("moUnpaid"))} − 일할 계산 임차료 ${fmtWon(num("moProrated"))} − 청소비 ${fmtWon(clean())} − 미납 공과금 ${fmtWon(utilTotal())}(전기 ${fmtWon(num("moElec"))} · 수도 ${fmtWon(num("moWater"))} · 가스 ${fmtWon(num("moGas"))} · 기타 ${fmtWon(num("moUtilOther"))})${num("moDmg") > 0 ? ` − 파손 복구비 ${fmtWon(num("moDmg"))}` : ""}<br><strong>= 반환 예정액 ${fmtWon(refund())}</strong>${short > 0 ? `<br><span style="color:var(--err);">공제액이 보증금보다 ${fmtWon(short)} 많습니다 — 부족분은 따로 정산해야 합니다.</span>` : ""}${(num("moUnpaid") !== unpaidAuto || num("moProrated") !== partialAuto) ? `<br><span class="bass-muted">※ 자동 계산값(미납 임차료 ${fmtWon(unpaidAuto)} · 일할 임차료 ${fmtWon(partialAuto)})에서 수정했습니다. 임차인에게도 수정 사실이 표시됩니다.</span>` : ""}`;
    };
    document.querySelectorAll(".mo-in").forEach((el) => el.addEventListener("input", drawFormula));
    $m("moPublish").addEventListener("change", () => { $m("moDone").textContent = $m("moPublish").checked ? "📤 정산서 게시" : "💾 임시 저장 (임차인에게 안 보임)"; });
    drawFormula();
    const compose = () => {
      const lines = [`[${bldgName()}] ${no}호 ${ct.tenant_name}님 전출 정산 안내 (전출일 ${dotDate($m("moDate").value)})`, `임차보증금 ${fmtWon(dep)}`];
      [["미납 임차료", num("moUnpaid")], [`일할 계산 임차료${early > 0 ? `(${dotDate(lb.end_date)} ${earlyWho}까지)` : ""}`, num("moProrated")], ["청소비(계약 약정)", clean()],
       ["미납 전기요금", num("moElec")], ["미납 수도요금", num("moWater")], ["미납 가스요금", num("moGas")], ["기타 공과금", num("moUtilOther")], ["파손 복구비", num("moDmg")]]
        .forEach(([k, v]) => { if (v > 0) lines.push(`- ${k} ${fmtWon(v)}`); });
      lines.push(`반환 예정액 ${fmtWon(refund())}`, "앱에서 [정산 내역 확인] 후 반환받을 계좌를 입력해 주세요.");
      return lines.join("\n");
    };
    $m("moCopy").addEventListener("click", () => copyAndSms(compose(), phone));
    if ($m("moGoListingPdf")) {
      $m("moGoListingPdf").addEventListener("click", () => {
        closeModal();
        S.listingTargetRoomNo = no;
        L.switchTab("rooms");
      });
    }
    const stateOf = () => ((S.dash && S.dash.checkouts) || []).find((x) => x.room_no === no && x.status !== "COMPLETED");
    const drawState = () => {
      const co = stateOf(), box = $m("moState");
      if (!co) { box.innerHTML = ""; return; }
      const label = { DRAFT: "💾 임시 저장됨 — 임차인에게 보이지 않습니다. 정산을 마치면 '임차인에게 게시'에 체크하고 보내세요.", REQUESTED: "🚪 임차인이 퇴실을 신청했습니다(희망일 " + (co.desired_date || "미정") + "). 금액을 입력해 정산서를 보내세요.", CALCULATED: (co.tenant_checked_at ? `✅ 임차인이 정산 내역을 확인했습니다(${String(co.tenant_checked_at).slice(5, 16).replace("T", " ")}) — 계좌 입력·동의 대기` : "📤 정산서를 보냈습니다 — 임차인 확인·동의 대기"), AGREED: "✍️ 임차인이 동의하고 계좌를 입력했습니다 — 송금 후 아래 단추를 누르세요", PAID: "💸 송금 표시 완료 — 임차인 수취 확인 대기(7일 안에 이의 없으면 자동 확정)", DISPUTED: "⚠️ 임차인 이의: " + (co.dispute_note || "") + " — 채팅·통화로 협의한 뒤 금액을 고쳐 다시 보내세요" }[co.status] || co.status;
      box.innerHTML = `<div class="bass-card" style="padding:10px;font-size:13px;line-height:1.7;"><strong>${Bass.escapeHtml(label)}</strong>
        ${co.status === "AGREED" ? `<br>예금주 <strong>${Bass.escapeHtml(co.account_holder || "")}</strong> · 계좌 <strong>${Bass.escapeHtml(co.refund_bank_account || "")}</strong> · 반환액 <strong>${fmtWon(co.refund_amount)}</strong><br><button id="moPaid" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:44px;margin-top:6px;">💸 송금 완료 표시</button>` : ""}</div>${["CALCULATED", "AGREED", "PAID"].includes(co.status) ? lessorConfirmHtml(co) : ""}`;
      bindLessorConfirm(co);
      const paid = $m("moPaid");
      if (paid) paid.addEventListener("click", function () {
        if (!window.confirm(`${co.account_holder || ""} 님 계좌로 ${fmtWon(co.refund_amount)}을 실제로 송금한 뒤 눌러 주세요. 표시하면 임차인에게 수취 확인 요청이 갑니다.`)) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${co.id}/mark-paid`, { method: "POST", body: { branch: S.currentBranch } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
          drawState();
        });
      });
    };
    function lessorConfirmHtml(co) {
      const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return `<details class="bass-card" style="margin-top:8px;padding:10px;font-size:13px;">
        <summary style="cursor:pointer;font-weight:800;min-height:32px;">📞 임차인이 앱을 쓰지 않나요? 통화 확인 후 퇴실 확정</summary>
        <div class="bass-muted" style="margin:6px 0;line-height:1.6;">보증금을 <strong>실제로 환불한 뒤</strong>에만 사용하세요. 임차인 동의가 아닌 <strong>임대인 직접 확정</strong>으로 기록되며, 계약이 종료되고 호실이 공실이 됩니다. 되돌릴 수 없습니다.</div>
        <label class="r3-fld">환불일<input id="moLcDate" class="bass-input" type="date" max="${today}" value="${today}"></label>
        <label class="r3-fld">실제 환불 금액(원)<input id="moLcAmount" class="bass-input" type="number" min="0" value="${Number(co.refund_amount || 0)}"></label>
        <label class="r3-fld">확인 방법<select id="moLcMethod" class="bass-input"><option value="">선택하세요</option><option>전화 통화</option><option>문자</option><option>대면</option><option>기타</option></select></label>
        <label class="r3-fld">메모(금액이 다르면 이유 필수 · 계좌번호는 적지 마세요)<input id="moLcNote" class="bass-input" maxlength="200"></label>
        <button id="moLcDone" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:44px;margin-top:6px;">📞 퇴실 확정</button>
      </details>`;
    }
    function bindLessorConfirm(co) {
      const btn = $m("moLcDone");
      if (!btn) return;
      btn.addEventListener("click", function () {
        const method = $m("moLcMethod").value, amount = num("moLcAmount");
        if (!method) { Bass.updateAppAlert("warning", "확인 방법을 선택해 주세요."); return; }
        if (!window.confirm(`${no}호 ${ct.tenant_name}님 — ${$m("moLcDate").value}에 ${fmtWon(amount)}을 환불했고 ${method}로 확인했습니까?\n확정하면 계약이 종료되고 공실이 됩니다. 되돌릴 수 없습니다.`)) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${co.id}/lessor-confirm`, {
            method: "POST",
            body: { branch: S.currentBranch, refunded_on: $m("moLcDate").value, refunded_amount: amount, method, note: $m("moLcNote").value.trim() },
          });
          closeModal();
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        });
      });
    }
    drawState();
    $m("moDone").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/checkout/calculate", {
          method: "POST",
          body: { branch: S.currentBranch, room_no: no, unpaid_rent: num("moUnpaid"), prorated_rent: num("moProrated"), cleaning_fee: clean(),
                  utility_electric: num("moElec"), utility_water: num("moWater"), utility_gas: num("moGas"), utility_other: num("moUtilOther"), damage_restoration_fee: num("moDmg"), publish: Boolean($m("moPublish").checked) },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        drawState();
      });
    });
  }

  // 운영 ▸ 만기 통보: 법정 통보 대상과 전체 입주 호실 만기 현황을 단일 리스트로 통합 (5줄 스크롤 · D-day/호실 정렬)
  function renderExpiryTab() {
    const noticeByRoom = new Map((S.dash.expiry_notice_rooms || []).map((nr) => [String(nr.room_no), nr]));
    const stLabel = (st) => ({
      UNREQUESTED: "미통보",
      AWAITING_TENANT: "회신대기",
      MOVEOUT_PLANNED: "전출대기",
      STAY_CONFIRMED: "연장희망",
      RENEWAL_PREVIEWED: "예고발송",
      RENEWAL_ACKNOWLEDGED: "동의완료",
    }[st] || st || "미통보");
    const stBadge = (st) => {
      if (st === "STAY_CONFIRMED" || st === "RENEWAL_PREVIEWED" || st === "RENEWAL_ACKNOWLEDGED") return "bass-badge--ok";
      if (st === "AWAITING_TENANT" || st === "MOVEOUT_PLANNED") return "bass-badge--info";
      return "bass-badge--warn";
    };
    const sortMode = S.expirySortMode === "room" ? "room" : "days";
    const cmpRoom = (a, b) => String(a.room_no || "").localeCompare(String(b.room_no || ""), "ko", { numeric: true });
    const allOccupied = (S.dash.rooms || [])
      .filter((r) => r.is_occupied && r.contract)
      .sort((a, b) => {
        if (sortMode === "room") return cmpRoom(a, b);
        const da = (a.ledger && a.ledger.days_to_expiry != null) ? a.ledger.days_to_expiry : 99999;
        const db = (b.ledger && b.ledger.days_to_expiry != null) ? b.ledger.days_to_expiry : 99999;
        return da !== db ? da - db : cmpRoom(a, b);
      });
    const noticeCount = allOccupied.filter((r) => Boolean((r.expiry_window && r.expiry_window.in_6_to_2_months_window) || noticeByRoom.has(String(r.room_no)))).length;

    elTabContent.innerHTML = `
      <div class="bass-card" style="${noticeCount ? "border-left:4px solid var(--warn);" : ""}">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <h3 style="margin:0;">📅 입주 호실 만기 현황 (${allOccupied.length}실)</h3>
            <p class="bass-muted" style="font-size:12.5px;margin:3px 0 0;">
              호실을 눌러 전출계획 확인·연장 예고를 처리하세요.
              ${noticeCount ? `<span class="bass-badge bass-badge--warn" style="margin-left:4px;">⚖️ 만기 6~2개월 법정통보 ${noticeCount}실</span>` : ""}
            </p>
          </div>
          <div class="bass-row" style="gap:4px;" role="group" aria-label="만기 현황 정렬">
            <button type="button" class="bass-btn bass-btn--sm exp-sort-btn ${sortMode === "days" ? "bass-btn--primary" : ""}" data-sort="days">⏳ 만기일수순</button>
            <button type="button" class="bass-btn bass-btn--sm exp-sort-btn ${sortMode === "room" ? "bass-btn--primary" : ""}" data-sort="room">🚪 호실순</button>
          </div>
        </div>
        <div style="max-height:290px;overflow-y:scroll;padding-right:4px;scrollbar-gutter:stable;">
          ${allOccupied.map((r) => {
            const ct = r.contract;
            const nr = noticeByRoom.get(String(r.room_no));
            const days = (r.ledger && r.ledger.days_to_expiry != null) ? r.ledger.days_to_expiry : (nr ? nr.days_to_expiry : null);
            const inWin = Boolean((r.expiry_window && r.expiry_window.in_6_to_2_months_window) || nr);
            const ec = r.expiry_check;
            const statusCode = (ec && ec.status) || (nr && nr.check_status) || (inWin ? "UNREQUESTED" : "");
            const dLabel = days != null ? (days >= 0 ? `D-${days}` : `D+${Math.abs(days)}`) : "-";
            return `
              <button type="button" class="bass-btn exp-room-btn" data-room="${Bass.escapeHtml(r.room_no)}"
                style="width:100%;min-height:48px;text-align:left;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;${inWin ? "border-color:var(--warn);" : ""}">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong>${Bass.escapeHtml(r.room_no)}호</strong> ${Bass.escapeHtml(ct.tenant_name || "")} · ${Bass.escapeHtml(dotDate(ct.expiry_date))}${inWin ? ` <span class="bass-muted" style="font-size:12px;">(6~2개월)</span>` : ""}
                </span>
                <span style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0;">
                  <span class="bass-badge ${inWin || (days != null && days <= 60) ? "bass-badge--warn" : ""}" style="white-space:nowrap;">${Bass.escapeHtml(dLabel)}</span>
                  ${statusCode ? `<span class="bass-badge ${stBadge(statusCode)}" style="white-space:nowrap;">${Bass.escapeHtml(stLabel(statusCode))}</span>` : ""}
                </span>
              </button>`;
          }).join("") || `<div class="bass-muted" style="font-size:13px;">입주 중인 호실이 없습니다.</div>`}
        </div>
      </div>
    `;
    elTabContent.querySelectorAll(".exp-sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        S.expirySortMode = btn.dataset.sort === "room" ? "room" : "days";
        renderExpiryTab();
      });
    });
    elTabContent.querySelectorAll(".exp-room-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        S.selRoomNo = btn.dataset.room;
        showExpiryModal(btn.dataset.room);
      });
    });
  }

  // 운영 ▸ 일괄 납입 통보: 만기 6~2개월 구간 호실 현황 + D-3 사전 통보 · D+1 미납 통보 일괄 실행
  function renderNoticeTab() {
    const noticeRooms = S.dash.expiry_notice_rooms || [];
    elTabContent.innerHTML = `
      <div style="margin-top:12px;">
      ${noticeRooms.length > 0 ? `
        <div class="bass-card" style="margin-bottom:14px;border-left:4px solid var(--warn);">
          <div class="bass-row" style="justify-content:space-between;">
            <div>
              <h3 style="margin:0;">⚖️ 만기 6~2개월 전 전출계획 확인 · 연장 재계약 예고 대상 (${noticeRooms.length}실)</h3>
              <p class="bass-muted" style="font-size:13px;margin:4px 0 0;">
                주택임대차보호법 제6조에 따라 만기 <strong>6개월 ~ 2개월 전</strong>에 전출계획을 확인하고, 전출의사가 없을 때 조건 변경(5% 상한) 또는 동일조건 연장 재계약을 예고해야 묵시적 갱신 분쟁을 예방합니다.
              </p>
            </div>
            <span class="bass-badge bass-badge--warn">법정 통지구간 도래</span>
          </div>
          <div class="bass-row" style="margin-top:8px;flex-wrap:wrap;gap:6px;">
            ${noticeRooms.map((nr) => `
              <span class="bass-badge ${nr.check_status === "STAY_CONFIRMED" || nr.check_status === "RENEWAL_PREVIEWED" || nr.check_status === "RENEWAL_ACKNOWLEDGED" ? "bass-badge--ok" : "bass-badge--warn"}">
                ${Bass.escapeHtml(nr.room_no)}호 ${Bass.escapeHtml(nr.tenant_name)} · 만기 ${Bass.escapeHtml(nr.expiry_date)} (D-${nr.days_to_expiry} · 통지마감 ${Bass.escapeHtml(nr.notice_deadline_date)})
              </span>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="bass-card" style="margin-bottom:14px;">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <h3 style="margin:0;">🔔 매월 임대료 납입일(=입주일) 3일 전 통보 · 납입일 1일 후 미납 통보</h3>
            <p class="bass-muted" style="font-size:13px;margin:4px 0 0;">
              입주일 일자를 매월 납입일로 자동 산정하여 <strong>납입일 3일 전(D-3)</strong> 사전 안내 및 <strong>납입일 1일 후(D+1)</strong> 미납 호실 독촉 통보를 발송합니다 (완납 호실 오발송 원천 차단).
            </p>
          </div>
          <div class="bass-row" style="flex-wrap:wrap;gap:8px;">
            <label style="font-size:12px;">기준일
              <input id="billingRefDate" type="date" class="bass-input" style="width:145px;" value="${Bass.escapeHtml(S.dash.as_of_date || S.dash.today || "")}">
            </label>
            <label style="font-size:12.5px;display:flex;align-items:center;gap:5px;cursor:pointer;">
              <input id="chkCatchupOverdue" type="checkbox" checked>
              납입일+1일 이후 미통보 미납 포함
            </label>
            <button id="btnAutoDispatchBilling" class="bass-btn bass-btn--primary" type="button">⚡ D-3 납입통보 · D+1 미납통보 일괄 실행</button>
          </div>
        </div>
        ${(S.dash.recent_billing_notices || []).length > 0 ? `
          <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);display:flex;flex-wrap:wrap;gap:6px;">
            ${(S.dash.recent_billing_notices || []).slice(0, 6).map((bn) => `
              <span class="bass-badge ${bn.status === "RESOLVED_PAID" ? "bass-badge--ok" : (bn.notice_type === "OVERDUE_1D" ? "bass-badge--err" : "bass-badge--info")}">
                ${bn.notice_type === "OVERDUE_1D" ? "🚨 미납통보" : "🔔 3일전통보"} · ${Bass.escapeHtml(bn.room_no)}호 ${Bass.escapeHtml(bn.tenant_name)} (${Bass.escapeHtml(bn.billing_ym)} · ${fmtWon(bn.amount_due)} · ${bn.status === "RESOLVED_PAID" ? "완납해소" : (bn.status === "ACKNOWLEDGED" ? "세입자확인" : "발송됨")})
              </span>
            `).join("")}
          </div>
        ` : ""}
      </div>
      </div>
    `;

    const elRefDate = document.getElementById("billingRefDate");
    if (elRefDate) {
      elRefDate.addEventListener("change", () => {
        S.selectedAsOfDate = elRefDate.value || "";
        L.refresh().catch(Bass.showError);
      });
    }

    const btnAutoDispatch = document.getElementById("btnAutoDispatchBilling");
    if (btnAutoDispatch) {
      btnAutoDispatch.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const refDate = document.getElementById("billingRefDate").value;
          S.selectedAsOfDate = refDate || "";
          const catchup = document.getElementById("chkCatchupOverdue").checked;
          const res = await Bass.api(APP_ID, "/billing-notices/auto-dispatch", {
            method: "POST",
            body: { branch: S.currentBranch, as_of_date: refDate || null, include_catchup_overdue: catchup },
          });
          Bass.updateAppAlert(res.level || "success", res.message);
          await L.refresh();
        });
      });
    }
  }

  function buildSampleBrokerPaperDataUrl(roomObj) {
    const c = document.createElement("canvas");
    c.width = 760;
    c.height = 500;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fcfbf7";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, c.width - 36, c.height - 36);

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText("주택임대차표준계약서 (공인중개사 입회 원본 촬영본)", 95, 62);

    ctx.lineWidth = 1;
    ctx.strokeStyle = "#94a3b8";
    ctx.beginPath();
    ctx.moveTo(40, 82);
    ctx.lineTo(720, 82);
    ctx.stroke();

    const bn = (S.dash && S.dash.building && S.dash.building.building_name) || "시크빌";
    const addr = (S.dash && S.dash.building && S.dash.building.address) || "서울특별시";
    const rNo = (roomObj && roomObj.room_no) || "203";
    const dep = fmtWon((roomObj && roomObj.deposit) || 10000000);
    const rent = fmtWon((roomObj && roomObj.monthly_rent) || 520000);
    const maint = fmtWon((roomObj && roomObj.maintenance_fee) || 50000);

    ctx.font = "16px sans-serif";
    ctx.fillStyle = "#1e293b";
    const lines = [
      `1. 부동산의 표시 : ${addr} (${bn} ${rNo}호)`,
      `2. 보증금 : 금 ${dep}정  /  계약금 : 금 500,000원정 (계약시 영수함)`,
      `3. 차임(월세) : 금 ${rent}정 (후불)  /  관리비 : 금 ${maint}정`,
      `4. 임대차기간 : 인도일(2026-10-29)로부터 12개월간`,
      `5. 특약사항 : 현 시설물 상태 임대차 계약이며, 퇴실 시 기본 입주청소비 약정함.`,
      `6. 임대인(갑) : ${(S.dash && S.dash.lessor && S.dash.lessor.name) || "임대인"} (인)`,
      `7. 임차인(을) : 최중개  (연락처: 010-7788-9900)  (인)`,
      `8. 개업공인중개사 : 한강공인중개사사무소 대표 박공인 (등록 11440-2024-00112)`,
    ];
    lines.forEach((ln, idx) => { ctx.fillText(ln, 46, 122 + idx * 42); });

    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(650, 405, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#dc2626";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText("공인중개사", 616, 401);
    ctx.fillText("직인날인", 622, 420);

    return c.toDataURL("image/png");
  }

  async function readContractFileAsDataUrl(file) {
    const raw = () => new Promise((res, rej) => {
      const rd = new FileReader();
      rd.onload = () => res(String(rd.result || ""));
      rd.onerror = rej;
      rd.readAsDataURL(file);
    });
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type) || !window.createImageBitmap) return raw();
    try {
      const bmp = await createImageBitmap(file);
      const maxDim = 2200;
      if (Math.max(bmp.width, bmp.height) <= maxDim && file.size <= 3 * 1024 * 1024) return raw();
      const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(bmp.width * k));
      cv.height = Math.max(1, Math.round(bmp.height * k));
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/jpeg", 0.88);
    } catch (_) {
      return raw();
    }
  }

  async function showContractPhotoModal(ct) {
    const headers = {};
    const tk = Bass.token();
    if (tk) headers["Authorization"] = "Bearer " + tk;
    const resp = await fetch(`${Bass.apiBase(APP_ID)}/contracts/${encodeURIComponent(ct.id)}/photo`, { headers });
    if (!resp.ok) {
      let msg = `계약서 사진을 불러오지 못했습니다 (${resp.status})`;
      try { const j = await resp.json(); if (j && j.message) msg = j.message; } catch (_) {}
      throw new Error(msg);
    }
    const blob = await resp.blob();
    const isPdf = (blob.type || "").includes("pdf");
    const blobUrl = URL.createObjectURL(blob);
    const fname = ct.contract_photo_name || `contract_${ct.room_no}.${isPdf ? "pdf" : "png"}`;
    openModal(`📸 ${ct.room_no}호 계약서 사진`, `
      <div style="font-size:13px;">
        ${isPdf
          ? `<iframe src="${blobUrl}" style="width:100%;height:62vh;border:1px solid var(--border);border-radius:10px;background:#fff;"></iframe>`
          : `<img src="${blobUrl}" alt="${Bass.escapeHtml(ct.room_no)}호 계약서 사진" style="max-width:100%;max-height:66vh;display:block;margin:0 auto;border-radius:10px;border:1px solid var(--border);background:#fff;">`}
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:12px;">
          <button id="cpReplaceBtn" class="bass-btn bass-btn--sm" type="button">🔄 다른 사진으로 교체</button>
          <a href="${blobUrl}" download="${Bass.escapeHtml(fname)}" class="bass-btn bass-btn--sm bass-btn--primary" style="text-decoration:none;">📥 파일 저장</a>
        </div>
      </div>`);
    $m("cpReplaceBtn").addEventListener("click", () => {
      URL.revokeObjectURL(blobUrl);
      showReplaceContractPhotoModal(ct);
    });
  }

  function showReplaceContractPhotoModal(ct) {
    let pickedDataUrl = "";
    let pickedName = "";
    openModal(`📸 ${ct.room_no}호 계약서 사진 교체`, `
      <div style="font-size:13px;line-height:1.6;">
        <div class="bass-muted" style="margin-bottom:10px;">
          기존 계약 조건·임차인·수납 내역은 그대로 유지하고 <strong>계약서 사진(또는 스캔 PDF)만</strong> 새 파일로 교체합니다.
        </div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <button id="rpCamBtn" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:44px;">📷 촬영하기</button>
          <button id="rpPickBtn" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">🖼 사진·PDF 선택</button>
        </div>
        <input id="rpCamInput" type="file" accept="image/*" capture="environment" hidden>
        <input id="rpFileInput" type="file" accept="image/*,application/pdf" hidden>
        <div id="rpStatus" class="bass-muted" style="font-size:12.5px;margin-bottom:6px;">새 계약서 사진이나 PDF를 선택해 주세요.</div>
        <img id="rpPreview" class="contract-photo-preview" style="display:none;max-height:280px;" alt="새 계약서 미리보기">
        <div class="bass-row" style="justify-content:flex-end;gap:8px;margin-top:12px;">
          <button id="rpSubmitBtn" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:46px;">📸 새 계약서 사진 저장</button>
        </div>
      </div>`);
    const handleFile = async (inp) => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      $m("rpStatus").textContent = "⏳ 사진 준비 중...";
      pickedDataUrl = await readContractFileAsDataUrl(f);
      pickedName = f.name || "contract_photo.jpg";
      $m("rpStatus").textContent = `✅ 선택됨: ${pickedName} (${Math.round(f.size / 1024)} KB)`;
      const prev = $m("rpPreview");
      if (pickedDataUrl.startsWith("data:image/")) {
        prev.src = pickedDataUrl;
        prev.style.display = "block";
      } else {
        prev.style.display = "none";
      }
    };
    $m("rpCamBtn").addEventListener("click", () => $m("rpCamInput").click());
    $m("rpPickBtn").addEventListener("click", () => $m("rpFileInput").click());
    $m("rpCamInput").addEventListener("change", (e) => handleFile(e.target).catch(Bass.showError));
    $m("rpFileInput").addEventListener("change", (e) => handleFile(e.target).catch(Bass.showError));
    $m("rpSubmitBtn").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        if (!pickedDataUrl) { Bass.updateAppAlert("warning", "교체할 계약서 사진이나 PDF를 먼저 선택해 주세요."); return; }
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(ct.id)}/photo`, {
          method: "POST",
          body: { branch: S.currentBranch, photo_data_url: pickedDataUrl, photo_filename: pickedName },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  function renderBrokerTab() {
    const rooms = S.dash.rooms || [];
    const vacantFirst = rooms.find((r) => !r.is_occupied) || rooms[0];
    const selectedNo = S.brokerTargetRoomNo || (vacantFirst ? vacantFirst.room_no : "");
    const selRoom = rooms.find((r) => r.room_no === selectedNo) || vacantFirst || {};
    const selTerms = { ...selRoom, ...(selRoom.next_terms || {}) };
    const todayIso = new Date().toISOString().slice(0, 10);
    const isDemoBranch = S.currentBranch === "demo" || /^demo_/.test(String(S.currentBranch || ""));

    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>📸 부동산중개사 개입 지면계약서 사진 첨부 & 계약 원장 일괄 적용</h3>
        <p class="bass-muted" style="font-size:13px;">
          공인중개사 사무소에서 종이 계약서로 계약이 체결된 경우, 촬영한 계약서 사진을 첨부하면
          <strong>AI가 사진에서 계약 조건을 바로 읽어</strong> 아래 칸을 자동으로 채워 주며, 적용 시 계약·호실·임차인 마이홈이 원클릭으로 동기화됩니다.
        </p>

        <div class="room-card" style="margin-top:12px;">
          <label class="bass-label">1단계 · 종이 임대차계약서 촬영 사진 / 스캔본 첨부 (필수, JPG/PNG/WEBP/PDF)</label>
          <div class="bass-row" style="flex-wrap:wrap;gap:8px;margin-top:6px;">
            <button id="btnBrkCam" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:42px;">📷 촬영하기</button>
            <button id="btnBrkPick" class="bass-btn bass-btn--sm" type="button" style="min-height:42px;">🖼 사진·PDF 선택</button>
            <button id="btnAnalyzeBrokerPhoto" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:42px;">✨ 첨부 사진 AI 자동 읽기</button>
            ${isDemoBranch ? `<button id="btnGenSamplePhoto" class="bass-btn bass-btn--sm" type="button" style="min-height:42px;">🧪 샘플 중개계약서 생성 (체험용)</button>` : ""}
          </div>
          <input id="brkPhotoCam" type="file" accept="image/*" capture="environment" hidden>
          <input id="brkPhotoFile" type="file" accept="image/*,application/pdf" hidden>
          <div id="brkPhotoStatus" class="bass-muted" style="font-size:12.5px;margin-top:8px;">
            ${S.brokerPhotoDataUrl ? `✅ 첨부 완료: ${Bass.escapeHtml(S.brokerPhotoFilename || "contract_photo.png")}` : "아직 첨부된 계약서 사진이 없습니다. [📷 촬영하기] 또는 [🖼 사진·PDF 선택] 후 [✨ 첨부 사진 AI 자동 읽기]를 눌러보세요."}
          </div>
          <img id="brkPhotoPreview" class="contract-photo-preview" style="display:${S.brokerPhotoDataUrl && !S.brokerPhotoDataUrl.startsWith("data:application/pdf") ? "block" : "none"};" src="${S.brokerPhotoDataUrl || ""}" alt="첨부 계약서 미리보기">
        </div>

        <details class="room-card" style="padding:10px 14px;">
          <summary style="cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">💡 보조 기능 · 텍스트 복사(OCR) 붙여넣기 자동 입력</summary>
          <div class="bass-row" style="margin-top:8px;">
            <input id="brkOcrText" class="bass-input" style="flex:1 1 180px;min-width:180px;" placeholder="예: ${Bass.escapeHtml(selRoom.room_no || "203")}호 보증금 1,000만원 월세 52만원 관리비 5만원 후불 입주일 ${todayIso} 임차인 최중개 010-7788-9900 한강공인중개사사무소 대표 박공인">
            <button id="btnParseOcr" class="bass-btn bass-btn--sm" type="button">✨ 문구에서 계약조건 자동 채우기</button>
          </div>
        </details>

        <div class="room-card">
          <h4 style="margin:0 0 10px;">2단계 · 호실 · 임차인 · 계약 금액 및 기간 확인</h4>
          <div class="field-grid">
            <div>
              <label class="bass-label">대상 호실</label>
              <select id="brkRoomNo" class="bass-select">
                ${rooms.map((r) => `<option value="${Bass.escapeHtml(r.room_no)}" ${r.room_no === selectedNo ? "selected" : ""}>${Bass.escapeHtml(r.room_no)}호 (${r.is_occupied ? "입주중-교체/재계약" : "공실"})</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="bass-label">임대 유형</label>
              <select id="brkLeaseType" class="bass-select">
                <option value="월세" ${selRoom.lease_type !== "전세" ? "selected" : ""}>월세</option>
                <option value="전세" ${selRoom.lease_type === "전세" ? "selected" : ""}>전세</option>
              </select>
            </div>
            <div>
              <label class="bass-label">납부 방식 (후불 입주월 비과세 자동적용)</label>
              <select id="brkPayTiming" class="bass-select">
                <option value="후불" ${selTerms.pay_timing !== "선불" ? "selected" : ""}>후불</option>
                <option value="선불" ${selTerms.pay_timing === "선불" ? "selected" : ""}>선불</option>
              </select>
            </div>
            <div><label class="bass-label">보증금(원)</label><input id="brkDeposit" type="number" class="bass-input" value="${Number(selTerms.deposit ?? 10000000)}"></div>
            <div><label class="bass-label">월세(원)</label><input id="brkRent" type="number" class="bass-input" value="${Number(selTerms.monthly_rent ?? 500000)}"></div>
            <div><label class="bass-label">관리비(원)</label><input id="brkMaint" type="number" class="bass-input" value="${Number(selTerms.maintenance_fee ?? 50000)}"></div>
            <div><label class="bass-label">영수 계약금(원)</label><input id="brkContractDep" type="number" class="bass-input" value="500000"></div>
            <div><label class="bass-label">계약 체결일</label><input id="brkContractDate" type="date" class="bass-input" value="${todayIso}"></div>
            <div><label class="bass-label">입주(잔금)일</label><input id="brkMoveInDate" type="date" class="bass-input" value="${todayIso}"></div>
            <div><label class="bass-label">계약 기간(개월)</label><input id="brkMonths" type="number" class="bass-input" value="12"></div>
            <div><label class="bass-label">임차인 성명 (필수)</label><input id="brkTenantName" class="bass-input" placeholder="예: 최중개"></div>
            <div><label class="bass-label">임차인 연락처 (필수)</label><input id="brkTenantPhone" class="bass-input" placeholder="010-7788-9900"></div>
            <div><label class="bass-label">임차인 차량번호 (선택)</label><input id="brkCarNo" class="bass-input" placeholder="예: 34나 7890"></div>
          </div>
          <div style="margin-top:8px;">
            <label style="font-size:13px;cursor:pointer;">
              <input id="brkDepReceived" type="checkbox" checked> 계약금 수령 완료 (체크하면 계약금 수납으로 바로 기록됩니다)
            </label>
          </div>
          <div class="bass-card" style="margin-top:10px;padding:10px;">
            <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🧾 부가세 자동 적용 · 세금계산서 요청</div>
            <div id="brkVatAutoBadge" style="padding:6px 10px;border-radius:8px;font-size:12.5px;font-weight:700;margin-bottom:7px;${autoVatState(isVatRoomNo(selectedNo), false).style}">자동 적용: ${autoVatState(isVatRoomNo(selectedNo), false).badgeText}</div>
            <label style="font-size:13.5px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:6px;">
              <input id="brkTaxInvReq" type="checkbox"> 🧾 세입자가 세금계산서 발행을 요청함 (체크 시 부가세 10% 별도 자동 적용)
            </label>
            <div id="brkTaxBizWrap" class="field-grid" style="display:none;margin-top:8px;">
              <div><label class="bass-label">사업자등록번호</label><input id="brkBizNo" class="bass-input" placeholder="예: 214-86-12345"></div>
              <div><label class="bass-label">상호(법인명)</label><input id="brkCompName" class="bass-input" placeholder="예: (주)시크디자인"></div>
              <div><label class="bass-label">대표자명</label><input id="brkCeoName" class="bass-input" placeholder="예: 홍길동"></div>
              <div><label class="bass-label">세금계산서 수신 이메일</label><input id="brkBizEmail" type="email" class="bass-input" placeholder="예: tax@company.co.kr"></div>
            </div>
          </div>
        </div>

        <div class="room-card">
          <h4 style="margin:0 0 10px;">3단계 · 개업공인중개사 정보 및 전월세 신고제(RTMS) 확인</h4>
          <div class="field-grid">
            <div><label class="bass-label">중개사무소 상호</label><input id="brkAgency" class="bass-input" placeholder="예: 한강공인중개사사무소"></div>
            <div><label class="bass-label">대표 공인중개사 성명</label><input id="brkAgent" class="bass-input" placeholder="예: 박공인"></div>
            <div><label class="bass-label">중개업소 연락처</label><input id="brkBrokerPhone" class="bass-input" placeholder="02-555-1234"></div>
            <div><label class="bass-label">확정일자 번호 (부여 시 입력)</label><input id="brkFixedNo" class="bass-input" placeholder="미입력 시 중개신고 기준 자동채번"></div>
          </div>
          <div style="margin-top:10px;">
            <label class="bass-label">지면 계약서 주요 특약사항 메모</label>
            <input id="brkSpecial" class="bass-input" placeholder="예: 애완동물 사육 금지, 퇴실 시 입주청소비 7만원 정산 약정">
          </div>
          <div style="margin-top:10px;">
            <label style="font-size:13px;cursor:pointer;">
              <input id="brkRtmsFiled" type="checkbox" checked> 공인중개사가 주택임대차(전월세) 신고서 대행 접수 완료 (해제 시 30일 마감 알림 <code>PENDING</code>으로 관리인·임대인 관제)
            </label>
          </div>
        </div>

        <div class="bass-row" style="justify-content:flex-end;margin-top:10px;">
          <button id="btnSubmitBrokerContract" class="bass-btn bass-btn--primary" type="button">📸 계약서 사진 보관 및 계약내용 즉시 적용</button>
        </div>
      </div>
    `;

    document.getElementById("brkRoomNo").addEventListener("change", (ev) => {
      S.brokerTargetRoomNo = ev.target.value;
      const picked = rooms.find((x) => x.room_no === S.brokerTargetRoomNo);
      if (picked) {
        const pt = { ...picked, ...(picked.next_terms || {}) };
        document.getElementById("brkDeposit").value = Number(pt.deposit || 0);
        document.getElementById("brkRent").value = Number(pt.monthly_rent || 0);
        document.getElementById("brkMaint").value = Number(pt.maintenance_fee || 0);
        document.getElementById("brkLeaseType").value = pt.lease_type || "월세";
        document.getElementById("brkPayTiming").value = pt.pay_timing || "후불";
        if (typeof readBrkVatTax !== "undefined" && readBrkVatTax.sync) readBrkVatTax.sync();
      }
    });

    function applyParsedBrokerFields(p) {
      if (!p || typeof p !== "object") return;
      if (p.room_no && rooms.some((r) => r.room_no === p.room_no)) {
        document.getElementById("brkRoomNo").value = p.room_no;
        S.brokerTargetRoomNo = p.room_no;
      }
      if (p.deposit !== undefined && p.deposit !== null) document.getElementById("brkDeposit").value = p.deposit;
      if (p.monthly_rent !== undefined && p.monthly_rent !== null) document.getElementById("brkRent").value = p.monthly_rent;
      if (p.maintenance_fee !== undefined && p.maintenance_fee !== null) document.getElementById("brkMaint").value = p.maintenance_fee;
      if (p.contract_deposit !== undefined && p.contract_deposit !== null) document.getElementById("brkContractDep").value = p.contract_deposit;
      if (p.lease_type) document.getElementById("brkLeaseType").value = p.lease_type;
      if (p.pay_timing) document.getElementById("brkPayTiming").value = p.pay_timing;
      if (p.contract_date) document.getElementById("brkContractDate").value = p.contract_date;
      if (p.move_in_date) document.getElementById("brkMoveInDate").value = p.move_in_date;
      if (p.lease_term_months && Number(p.lease_term_months) > 0) document.getElementById("brkMonths").value = p.lease_term_months;
      if (p.tenant_name) document.getElementById("brkTenantName").value = p.tenant_name;
      if (p.tenant_phone) document.getElementById("brkTenantPhone").value = p.tenant_phone;
      if (p.broker_agency_name) document.getElementById("brkAgency").value = p.broker_agency_name;
      if (p.broker_agent_name) document.getElementById("brkAgent").value = p.broker_agent_name;
      if (p.broker_phone) document.getElementById("brkBrokerPhone").value = p.broker_phone;
      if (p.special_terms) document.getElementById("brkSpecial").value = p.special_terms;
    }

    const handleBrokerPhotoPick = async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      document.getElementById("brkPhotoStatus").textContent = "⏳ 계약서 사진 준비 중...";
      S.brokerPhotoDataUrl = await readContractFileAsDataUrl(file);
      S.brokerPhotoFilename = file.name || "contract_photo.jpg";
      document.getElementById("brkPhotoStatus").textContent = `✅ 첨부 완료: ${S.brokerPhotoFilename} (${Math.round(file.size / 1024)} KB) — [✨ 첨부 사진 AI 자동 읽기]를 누르면 계약 내용이 자동 채워집니다.`;
      const prev = document.getElementById("brkPhotoPreview");
      if (S.brokerPhotoDataUrl.startsWith("data:image/")) {
        prev.src = S.brokerPhotoDataUrl;
        prev.style.display = "block";
      } else {
        prev.style.display = "none";
      }
    };
    document.getElementById("btnBrkCam").addEventListener("click", () => document.getElementById("brkPhotoCam").click());
    document.getElementById("btnBrkPick").addEventListener("click", () => document.getElementById("brkPhotoFile").click());
    document.getElementById("brkPhotoCam").addEventListener("change", (ev) => handleBrokerPhotoPick(ev).catch(Bass.showError));
    document.getElementById("brkPhotoFile").addEventListener("change", (ev) => handleBrokerPhotoPick(ev).catch(Bass.showError));

    document.getElementById("btnAnalyzeBrokerPhoto").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        if (!S.brokerPhotoDataUrl) {
          Bass.updateAppAlert("warning", "먼저 계약서 사진이나 PDF를 촬영·선택해 주세요.");
          return;
        }
        const stEl = document.getElementById("brkPhotoStatus");
        stEl.textContent = "🤖 AI가 계약서 사진을 읽고 있습니다... (5~10초 소요)";
        const res = await Bass.api(APP_ID, "/contracts/analyze-broker-photo", {
          method: "POST",
          body: { branch: S.currentBranch, photo_data_url: S.brokerPhotoDataUrl, photo_filename: S.brokerPhotoFilename },
        });
        if (res.parsed && Object.keys(res.parsed).length) {
          applyParsedBrokerFields(res.parsed);
        }
        stEl.textContent = res.success && res.status === "ok"
          ? `✅ AI 자동 읽기 완료 (${S.brokerPhotoFilename}) — 아래 항목을 원본과 대조해 주세요.`
          : `⚠️ ${res.message || "자동 읽기에 실패했습니다. 아래 항목을 직접 입력해 주세요."}`;
        Bass.updateAppAlert(res.success && res.status === "ok" ? "success" : "warning", res.message);
      });
    });

    const genSampleBtn = document.getElementById("btnGenSamplePhoto");
    if (genSampleBtn) {
      genSampleBtn.addEventListener("click", () => {
        const curRoomNo = document.getElementById("brkRoomNo").value;
        const picked = rooms.find((x) => x.room_no === curRoomNo) || selRoom;
        S.brokerPhotoDataUrl = buildSampleBrokerPaperDataUrl(picked);
        S.brokerPhotoFilename = `broker_contract_${curRoomNo || "sample"}.png`;
        document.getElementById("brkPhotoStatus").textContent = `✅ 샘플 촬영 이미지 생성 완료: ${S.brokerPhotoFilename}`;
        const prev = document.getElementById("brkPhotoPreview");
        prev.src = S.brokerPhotoDataUrl;
        prev.style.display = "block";
        if (!document.getElementById("brkTenantName").value.trim()) {
          document.getElementById("brkTenantName").value = "최중개";
          document.getElementById("brkTenantPhone").value = "010-7788-9900";
          document.getElementById("brkAgency").value = "한강공인중개사사무소";
          document.getElementById("brkAgent").value = "박공인";
        }
        Bass.updateAppAlert("info", "샘플 공인중개사 표준계약서 촬영 이미지가 첨부되었습니다. 내용을 확인한 뒤 하단 적용 버튼을 눌러주세요.");
      });
    }

    document.getElementById("btnParseOcr").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const raw = document.getElementById("brkOcrText").value.trim()
          || document.getElementById("brkOcrText").getAttribute("placeholder").replace(/^예:\s*/, "");
        const res = await Bass.api(APP_ID, "/contracts/parse-broker-text", {
          method: "POST",
          body: { text: raw },
        });
        applyParsedBrokerFields(res.parsed || {});
        Bass.updateAppAlert("info", res.message);
      });
    });

    const readBrkVatTax = bindVatTaxPair("brk", () => isVatRoomNo((document.getElementById("brkRoomNo") && document.getElementById("brkRoomNo").value) || selectedNo), "brkTaxBizWrap");

    document.getElementById("btnSubmitBrokerContract").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const roomNo = document.getElementById("brkRoomNo").value;
        const vt = readBrkVatTax();
        const reqInv = vt.tax_invoice_requested;
        const res = await Bass.api(APP_ID, "/contracts/broker-photo", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            room_no: roomNo,
            photo_data_url: S.brokerPhotoDataUrl,
            photo_filename: S.brokerPhotoFilename,
            tenant_name: document.getElementById("brkTenantName").value.trim(),
            tenant_phone: document.getElementById("brkTenantPhone").value.trim(),
            tenant_car_number: document.getElementById("brkCarNo").value.trim(),
            lease_type: document.getElementById("brkLeaseType").value,
            pay_timing: document.getElementById("brkPayTiming").value,
            deposit: Number(document.getElementById("brkDeposit").value || 0),
            monthly_rent: Number(document.getElementById("brkRent").value || 0),
            maintenance_fee: Number(document.getElementById("brkMaint").value || 0),
            contract_deposit: Number(document.getElementById("brkContractDep").value || 0),
            deposit_received: document.getElementById("brkDepReceived").checked,
            contract_date: document.getElementById("brkContractDate").value,
            move_in_date: document.getElementById("brkMoveInDate").value,
            lease_term_months: Number(document.getElementById("brkMonths").value || 12),
            special_terms: document.getElementById("brkSpecial").value.trim(),
            broker_agency_name: document.getElementById("brkAgency").value.trim(),
            broker_agent_name: document.getElementById("brkAgent").value.trim(),
            broker_phone: document.getElementById("brkBrokerPhone").value.trim(),
            rtms_filed_by_broker: document.getElementById("brkRtmsFiled").checked,
            fixed_date_no: document.getElementById("brkFixedNo").value.trim(),
            tax_invoice_requested: reqInv,
            vat_target: vt.vat_target,
            vat_separate: vt.vat_separate,
            tenant_business_number: reqInv ? document.getElementById("brkBizNo").value.trim() : "",
            tenant_company_name: reqInv ? document.getElementById("brkCompName").value.trim() : "",
            tenant_ceo_name: reqInv ? document.getElementById("brkCeoName").value.trim() : "",
            tenant_email: reqInv ? document.getElementById("brkBizEmail").value.trim() : "",
          },
        });
        S.brokerPhotoDataUrl = "";
        S.brokerPhotoFilename = "";
        S.currentTab = "ledger";
        Bass.updateAppAlert(res.level || "success", res.message, res.hint);
        await L.refresh();
      });
    });
  }

  function openLessorOnsiteApproveModal(p, onApproved) {
    const prev = document.getElementById("r3OnsiteApproveModal");
    if (prev) prev.remove();
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("lessor.modal_onsite_approve", null, { force: true });
    const E = Bass.escapeHtml;
    const facMemo = (p.checks && p.checks.facility_memo) ? String(p.checks.facility_memo) : "";
    const wrap = document.createElement("div");
    wrap.id = "r3OnsiteApproveModal";
    wrap.style.cssText = "position:fixed;inset:0;z-index:1100;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;";
    wrap.innerHTML = `
      <div style="width:100%;max-width:440px;background:#fff;border-radius:16px;padding:18px;box-shadow:0 24px 60px rgba(15,23,42,.28);font-size:13.5px;line-height:1.6;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#0f172a;">🤝 ${E(p.room_no)}호 현장 확인 · 임차인 조건 승인</h4>
          <button type="button" class="bass-btn bass-btn--sm js-oa-close" style="min-width:34px;">✕</button>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.6;margin-bottom:10px;">
          <div><strong>${E(p.applicant_name)} (${E(p.applicant_phone)})</strong>${window.R3SigPad.isImageSig(p.tenant_signature) ? ` · <span style="color:#047857;font-weight:800;">✍️ 자필 서명 완료</span>` : ""}</div>
          ${window.R3SigPad.isImageSig(p.tenant_signature) ? window.R3SigPad.previewHtml(p.tenant_signature, { alt: "임차인 자필 서명" }) : ""}
          <div>방문: <strong>${E(p.visit_date)} ${E(p.visit_time)}</strong> · 입주: <strong>${E(p.move_in_date || "-")}</strong></div>
          <div>보증금 ${fmtWon(p.deposit)} (계약금 <strong style="color:#1d4ed8;">${fmtWon(p.contract_deposit)}</strong>) · 월세 ${fmtWon(p.monthly_rent)}</div>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1.5px solid #93c5fd;color:#1e3a8a;font-size:13px;line-height:1.6;margin-bottom:12px;">
          <div style="font-weight:800;margin-bottom:2px;">📝 임차인 제시 조건 (도배 · 시설 메모)</div>
          <div>${facMemo ? E(facMemo) : '<span style="color:#475569;">별도 제시 조건 없음 (현 상태 합의)</span>'}</div>
        </div>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:9px 10px;border-radius:10px;border:1px solid #cbd5e1;margin-bottom:8px;cursor:pointer;font-size:13px;">
          <input type="checkbox" id="oaChkId" style="margin-top:3px;width:17px;height:17px;flex:none;">
          <span>임차인 본인 신분증을 현장에서 직접 확인했습니다.</span>
        </label>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:9px 10px;border-radius:10px;border:1px solid #cbd5e1;margin-bottom:10px;cursor:pointer;font-size:13px;">
          <input type="checkbox" id="oaChkTerms" style="margin-top:3px;width:17px;height:17px;flex:none;">
          <span>임차인이 제시한 시설·도배 조건을 확인하고 승인합니다.</span>
        </label>
        <input id="oaMemo" class="bass-input" placeholder="임대인 확인·합의 메모 (선택, 예: 입주 전 도배 부분 보수 합의)" style="margin-bottom:10px;">
        ${window.R3SigPad.fieldHtml({
          canvasId: "oaSigCanvas",
          clearBtnId: "oaClearSigBtn",
          hintId: "oaSigHint",
          label: "✍️ 임대인 자필 전자서명 (손가락·마우스로 서명) *",
          hintText: "임대인 자필 서명을 그려 주세요",
          wrapStyle: "margin-bottom:12px;",
          borderRadius: 10,
          width: 520,
          height: 120,
          cssHeight: 104,
        })}
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="bass-btn bass-btn--sm js-oa-close">나중에</button>
          <button type="button" id="oaSubmitBtn" class="bass-btn bass-btn--primary" style="flex:1;min-height:44px;">✅ 자필 서명 · 신분증·조건 승인</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const oaPad = window.R3SigPad.bind(wrap, {
      canvasId: "oaSigCanvas",
      clearBtnId: "oaClearSigBtn",
      hintId: "oaSigHint",
    });
    const closeOa = () => { oaPad.destroy(); wrap.remove(); };
    wrap.querySelectorAll(".js-oa-close").forEach((b) => b.addEventListener("click", closeOa));
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeOa(); });

    wrap.querySelector("#oaSubmitBtn").addEventListener("click", function () {
      const idOk = wrap.querySelector("#oaChkId").checked;
      const termsOk = wrap.querySelector("#oaChkTerms").checked;
      if (!idOk) {
        Bass.updateAppAlert("warning", "임차인 본인 신분증 확인에 먼저 체크해 주세요.");
        return;
      }
      if (!termsOk) {
        Bass.updateAppAlert("warning", "임차인이 제시한 시설·도배 조건 승인에 체크해 주세요.");
        return;
      }
      if (!oaPad.hasStroke()) {
        Bass.updateAppAlert("warning", "임대인 자필 서명 패드에 직접 서명해 주세요.");
        return;
      }
      const lessorMemo = (wrap.querySelector("#oaMemo").value || "").trim();
      const sigImage = oaPad.toDataURL();
      Bass.withLock(this, async () => {
        const done = await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(p.id)}/lessor-onsite-approve`, {
          method: "POST",
          body: { id_checked: true, terms_checked: true, lessor_memo: lessorMemo, signature_image: sigImage },
        });
        Bass.updateAppAlert("success", done.message || "신분증 및 제시 조건을 승인했습니다.");
        closeOa();
        await L.refresh();
        if (typeof onApproved === "function") await onApproved();
      }, "승인 중…");
    });
  }

    let _autoModalBusy = false;
  function openLessorRenewalApproveModal(rn, onApproved) {
    const prev = document.getElementById("r3RenewalApproveModal");
    if (prev) prev.remove();
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("lessor.modal_renewal_approve", null, { force: true });
    const E = Bass.escapeHtml;
    const ai = rn.renewal_registry_ai || null;
    const opts = Array.isArray(rn.options) ? rn.options : [];
    const wrap = document.createElement("div");
    wrap.id = "r3RenewalApproveModal";
    wrap.style.cssText = "position:fixed;inset:0;z-index:1110;background:rgba(15,23,42,.56);display:flex;align-items:center;justify-content:center;padding:16px;";
    wrap.innerHTML = `
      <div style="width:100%;max-width:450px;background:#fff;border-radius:16px;padding:18px;box-shadow:0 24px 60px rgba(15,23,42,.3);font-size:13.5px;line-height:1.6;max-height:90vh;overflow-y:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#0f172a;">🤝 ${E(rn.room_no)}호 연장 계약 최종 확인 · 승인</h4>
          <button type="button" class="bass-btn bass-btn--sm js-ra-close" style="min-width:34px;">✕</button>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.6;margin-bottom:10px;">
          <div><strong>${E(rn.tenant_name)} (${E(rn.tenant_phone)})</strong>${window.R3SigPad.isImageSig(rn.tenant_signature) ? ` · <span style="color:#047857;font-weight:800;">✍️ 자필 서명 제출 완료</span>` : ` · ${window.R3SigPad.previewHtml(rn.tenant_signature, { fallbackName: rn.tenant_name })}`}</div>
          ${window.R3SigPad.isImageSig(rn.tenant_signature) ? window.R3SigPad.previewHtml(rn.tenant_signature, { alt: "임차인 자필 서명" }) : ""}
          <div>보증금 <strong>${fmtWon(rn.deposit)}</strong> / 월세 <strong>${fmtWon(rn.monthly_rent)}</strong> / 관리비 ${fmtWon(rn.maintenance_fee)}</div>
          <div>적용일: <strong>${E(rn.move_in_date || "-")}</strong> · 기간: <strong>${Number(rn.lease_term_months || 12)}개월</strong></div>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12.5px;line-height:1.55;margin-bottom:10px;">
          <div style="font-weight:800;">🏛️ 임차인 당일 등기부등본 AI 검토 · 확인 완료</div>
          <div>확인 시각: ${E(String(rn.renewal_registry_checked_at || "").slice(0, 16).replace("T", " ") || "-")}</div>
          ${ai ? `<div>AI 추출: 열람일 ${E(ai.viewed_at || "-")} · 소유자 ${E(ai.owner_name || "-")} · 근저당 ${fmtWon(ai.mortgage_total)} · 압류/신탁 ${E(ai.seizure_or_trust || "없음")}</div>` : ""}
          ${ai && ai.has_file ? `<div style="margin-top:6px;"><button type="button" id="raViewTenantRegDoc" class="bass-btn bass-btn--sm" style="background:#fff;">📄 임차인이 올린 등기부등본 보기 ↗</button></div>` : ""}
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1.5px solid #93c5fd;color:#1e3a8a;font-size:13px;line-height:1.6;margin-bottom:10px;">
          <div style="font-weight:800;margin-bottom:2px;">🛋️ 임차인 옵션 · 시설 상태 의견</div>
          <div>${E(rn.tenant_option_opinion || "현 상태 이상 없음 (기존 옵션·시설 그대로 연장)")}</div>
          ${opts.length ? `<div style="margin-top:4px;font-size:12px;color:#475569;">호실 옵션: ${E(opts.join(", "))}</div>` : ""}
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1.5px solid #cbd5e1;font-size:12.5px;line-height:1.55;margin-bottom:12px;">
          <div style="font-weight:800;color:#0f172a;margin-bottom:6px;">💳 수납 · 환불 계좌 최종 확인 및 수정</div>
          <label class="r3-fld" style="margin-bottom:6px;">임차료 수납 계좌 (임대인)<input id="raLessorAcct" class="bass-input" value="${E(rn.lessor_account || (S.dash && S.dash.lessor && S.dash.lessor.account_number) || "")}" placeholder="예: 국민 123456-01-789012 홍길동"></label>
          <label class="r3-fld">보증금 환불 계좌 (임차인 확인·제출분)<input id="raRefundAcct" class="bass-input" value="${E(rn.tenant_refund_account || "")}" placeholder="예: 신한 110-123-456789 홍길동"></label>
          <div style="font-size:12px;color:#64748b;margin-top:4px;">위 계좌가 연장 계약서 PDF에 그대로 기재되며 임차인 정보에도 반영됩니다.</div>
        </div>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:9px 10px;border-radius:10px;border:1px solid #cbd5e1;margin-bottom:8px;cursor:pointer;font-size:13px;">
          <input type="checkbox" id="raChkReg" style="margin-top:3px;width:17px;height:17px;flex:none;">
          <span>임차인의 당일 등기부등본 AI 검토 및 확인 내역을 확인했습니다.</span>
        </label>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:9px 10px;border-radius:10px;border:1px solid #cbd5e1;margin-bottom:10px;cursor:pointer;font-size:13px;">
          <input type="checkbox" id="raChkOpt" style="margin-top:3px;width:17px;height:17px;flex:none;">
          <span>임차인이 제시한 옵션·시설 의견을 확인·합의하였으며 연장 계약을 최종 승인합니다.</span>
        </label>
        <input id="raMemo" class="bass-input" placeholder="임대인 합의 메모 (선택, 예: 에어컨 필터 청소 지원 합의)" style="margin-bottom:10px;">
        ${window.R3SigPad.fieldHtml({
          canvasId: "raSigCanvas",
          clearBtnId: "raClearSigBtn",
          hintId: "raSigHint",
          label: "✍️ 임대인 자필 전자서명 (손가락·마우스로 서명) *",
          hintText: "임대인 자필 서명을 그려 주세요",
          wrapStyle: "margin-bottom:12px;",
          borderRadius: 10,
          width: 520,
          height: 120,
          cssHeight: 104,
        })}
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="button" id="raApproveBtn" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;">✅ 자필 서명 · 연장 계약 최종 체결 (PDF 발급)</button>
          <div style="display:flex;gap:8px;">
            <button type="button" id="raReturnBtn" class="bass-btn bass-btn--sm" style="flex:1;color:#b45309;border-color:#fcd34d;">↩️ 의견 재협의 요청</button>
            <button type="button" class="bass-btn bass-btn--sm js-ra-close">나중에</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const raPad = window.R3SigPad.bind(wrap, {
      canvasId: "raSigCanvas",
      clearBtnId: "raClearSigBtn",
      hintId: "raSigHint",
    });
    const closeRa = () => { raPad.destroy(); wrap.remove(); };
    wrap.querySelectorAll(".js-ra-close").forEach((b) => b.addEventListener("click", closeRa));
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeRa(); });

    const docBtn = wrap.querySelector("#raViewTenantRegDoc");
    if (docBtn) {
      docBtn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const headers = {};
          const tk = Bass.token();
          if (tk) headers["Authorization"] = "Bearer " + tk;
          const resp = await fetch(`/api/rent3_contract/sessions/${encodeURIComponent(rn.id)}/renewal-registry-doc`, { headers });
          if (!resp.ok) throw new Error("등기부 파일을 열 수 없습니다.");
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          window.open(url, "_blank", "noopener");
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        }, "여는 중…");
      });
    }

    wrap.querySelector("#raApproveBtn").addEventListener("click", function () {
      const rOk = wrap.querySelector("#raChkReg").checked;
      const oOk = wrap.querySelector("#raChkOpt").checked;
      if (!rOk || !oOk) {
        Bass.updateAppAlert("warning", "등기부 확인 내역 및 임차인 옵션·시설 의견 합의 체크를 모두 선택해 주세요.");
        return;
      }
      if (!raPad.hasStroke()) {
        Bass.updateAppAlert("warning", "임대인 자필 서명 패드에 직접 서명해 주세요.");
        return;
      }
      const memo = (wrap.querySelector("#raMemo").value || "").trim();
      const lessorAcct = (wrap.querySelector("#raLessorAcct")?.value || "").trim();
      const refundAcct = (wrap.querySelector("#raRefundAcct")?.value || "").trim();
      const sigImage = raPad.toDataURL();
      Bass.withLock(this, async () => {
        const done = await Bass.request(`/api/rent3_contract/sessions/${encodeURIComponent(rn.id)}/lessor-renewal-approve`, {
          method: "POST",
          body: {
            registry_checked: true,
            opinion_checked: true,
            lessor_memo: memo,
            lessor_account: lessorAcct,
            tenant_refund_account: refundAcct,
            signature_name: rn.lessor_name || "",
            signature_image: sigImage,
          },
        });
        Bass.updateAppAlert("success", done.message || "연장 계약을 최종 승인하고 PDF를 발급했습니다.");
        closeRa();
        await L.refresh();
        if (typeof onApproved === "function") await onApproved();
      }, "최종 체결 중…");
    });

    wrap.querySelector("#raReturnBtn").addEventListener("click", function () {
      const reason = window.prompt("임차인에게 전달할 재협의 사유를 입력해 주세요.", "옵션·시설 요청 사항을 조정하여 다시 서명해 주세요.");
      if (!reason || !reason.trim()) return;
      Bass.withLock(this, async () => {
        const res = await Bass.request(`/api/rent3_contract/sessions/${encodeURIComponent(rn.id)}/lessor-renewal-return`, {
          method: "POST",
          body: { reason: reason.trim() },
        });
        Bass.updateAppAlert("info", res.message || "재협의를 요청했습니다.");
        closeRa();
        await L.refresh();
      }, "요청 중…");
    });
  }

  async function checkAutoActionModals() {
    if (_autoModalBusy || !S.currentBranch || L.VIA_PIN) return;
    if (document.getElementById("r3LessorAutoModal") || document.getElementById("r3OnsiteApproveModal") || document.getElementById("r3RenewalApproveModal") || document.getElementById("r3PcReplyPopup") || document.getElementById("r3Modal")) return;
    _autoModalBusy = true;
    try {
      const [renRes, res] = await Promise.all([
        Bass.request(`/api/rent3_contract/renewal-approvals/pending?branch=${encodeURIComponent(S.currentBranch)}`).catch(() => null),
        Bass.request(`/api/rent3_contract/precontract/lessor-list?branch=${encodeURIComponent(S.currentBranch)}`).catch(() => null),
      ]);
      if (document.getElementById("r3LessorAutoModal") || document.getElementById("r3OnsiteApproveModal") || document.getElementById("r3RenewalApproveModal") || document.getElementById("r3Modal")) return;

      const renItems = (renRes && renRes.items) || [];
      if (renItems.length) {
        const rnPick = renItems.find((x) => !sessionStorage.getItem(`r3_lsr_auto_ren_${x.id}_${x.tenant_signed_at || ""}`));
        if (rnPick) {
          sessionStorage.setItem(`r3_lsr_auto_ren_${rnPick.id}_${rnPick.tenant_signed_at || ""}`, "1");
          openLessorRenewalApproveModal(rnPick);
          return;
        }
      }

      const items = (res && res.items) || [];

      let picked = null;
      let mode = "";
      let key = "";

      const balItem = items.find((p) => {
        const cp = p.contract_progress;
        return p.status === "COMPLETED" && cp && !cp.keys_released && cp.balance_registry_checked && !cp.balance_registry_changed;
      });
      if (balItem) {
        const cp = balItem.contract_progress;
        key = `${cp.balance_sent ? "bal_sent" : "bal_ready"}_${balItem.id}`;
        if (!sessionStorage.getItem(`r3_lsr_auto_${key}`)) {
          picked = balItem;
          mode = "balance";
        }
      }

      if (!picked) {
        const depItem = items.find((p) => p.status === "ONSITE_READY" && p.lessor_onsite_approved_at && p.deposit_sent_at);
        if (depItem) {
          key = `dep_sent_${depItem.id}`;
          if (!sessionStorage.getItem(`r3_lsr_auto_${key}`)) {
            picked = depItem;
            mode = "deposit";
          }
        }
      }

      if (!picked) {
        const oaItem = items.find((p) => p.status === "ONSITE_READY" && !p.lessor_onsite_approved_at);
        if (oaItem) {
          key = `onsite_appr_${oaItem.id}`;
          if (!sessionStorage.getItem(`r3_lsr_auto_${key}`)) {
            picked = oaItem;
            mode = "onsite_approve";
          }
        }
      }

      if (!picked) {
        const bookItem = items.find((p) => p.status === "PRE_BOOKED" && !p.lessor_visit_replied_at);
        if (bookItem) {
          key = `book_${bookItem.id}_${bookItem.updated_at || ""}`;
          if (!sessionStorage.getItem(`r3_lsr_auto_${key}`)) {
            picked = bookItem;
            mode = "booking";
          }
        }
      }

      if (!picked) {
        const renIds = new Set(renItems.map((x) => String(x.id || "")));
        const sessList = ((S.dash && S.dash.cosign_sessions) || []).filter(
          (s) => (s.status === "PAUSED" || s.status === "IN_PROGRESS") && !renIds.has(String(s.id || ""))
        );
        const sessPick = sessList.find((s) => {
          const rk = `resume_${s.id}_${s.status}_${s.current_step || 0}`;
          return !sessionStorage.getItem(`r3_lsr_auto_${rk}`);
        });
        if (sessPick) {
          key = `resume_${sessPick.id}_${sessPick.status}_${sessPick.current_step || 0}`;
          picked = sessPick;
          mode = "resume";
        }
      }

      if (!picked) return;
      sessionStorage.setItem(`r3_lsr_auto_${key}`, "1");

      if (mode === "onsite_approve") {
        openLessorOnsiteApproveModal(picked);
        return;
      }

      const E = Bass.escapeHtml;
      const p = picked;
      const cp = p.contract_progress || {};
      const wrap = document.createElement("div");
      wrap.id = "r3LessorAutoModal";
      wrap.style.cssText = "position:fixed;inset:0;z-index:1050;background:rgba(15,23,42,.54);display:flex;align-items:center;justify-content:center;padding:16px;";

      let bodyHtml = "";
      if (mode === "balance") {
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#0f172a;">🔑 ${E(p.room_no)}호 잔금 입금 확인 · 도어락 교부</h4>
            <button type="button" class="bass-btn bass-btn--sm js-auto-close" style="min-width:34px;">✕</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;font-size:13px;line-height:1.6;margin-bottom:10px;">
            <div><strong>${E(p.applicant_name)} (${E(p.applicant_phone)})</strong></div>
            <div>입주일: <strong>${E(p.move_in_date)}</strong> · 잔금: <strong style="color:#dc2626;">${fmtWon(cp.balance_amount)}</strong></div>
            <div style="margin-top:4px;">${cp.balance_sent ? "💸 <strong>임차인이 잔금 송금 완료를 알렸습니다!</strong>" : "✅ 임차인이 잔금 전 등기부 확인을 완료했습니다."}</div>
          </div>
          <div style="font-size:12.5px;color:#475569;line-height:1.55;margin-bottom:12px;">
            은행 앱에서 <strong>${fmtWon(cp.balance_amount)}</strong> 입금을 확인하신 뒤 아래 버튼을 누르면, 최종 계약서가 발급되고 임차인 화면에 도어락 비밀번호가 바로 열립니다.
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="bass-btn bass-btn--sm js-auto-close">나중에</button>
            <button type="button" id="autoLsrAct" class="bass-btn bass-btn--primary" style="flex:1;min-height:44px;">🔑 입금 확인 · 도어락 교부 (입주)</button>
          </div>`;
      } else if (mode === "deposit") {
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#0f172a;">💰 ${E(p.room_no)}호 계약금 입금 확인 · 본계약 승인</h4>
            <button type="button" class="bass-btn bass-btn--sm js-auto-close" style="min-width:34px;">✕</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #f59e0b;font-size:13px;line-height:1.6;margin-bottom:10px;">
            <div><strong>${E(p.applicant_name)} (${E(p.applicant_phone)})</strong></div>
            <div>입주 예정일: <strong>${E(p.move_in_date)}</strong> · 계약금(10%): <strong style="color:#dc2626;">${fmtWon(p.contract_deposit)}</strong></div>
            <div style="margin-top:4px;">${p.deposit_sent_at ? "💸 <strong>임차인이 계약금 송금 완료를 알렸습니다!</strong>" : "✍️ 현장 확인 · 전자서명을 완료했습니다."}</div>
          </div>
          <div style="font-size:12.5px;color:#475569;line-height:1.55;margin-bottom:12px;">
            은행 앱에서 <strong>${fmtWon(p.contract_deposit)}</strong> 입금을 확인하신 뒤 승인하면 본계약 체결 및 임차인 자동 회원가입이 완료됩니다.
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="bass-btn bass-btn--sm js-auto-close">나중에</button>
            <button type="button" id="autoLsrAct" class="bass-btn bass-btn--primary" style="flex:1;min-height:44px;">💰 입금 확인 · 본계약 승인</button>
          </div>`;
      } else if (mode === "resume") {
        const tName = (p.terms && p.terms.tenant_name) || "임차인";
        const modeLabel = p.mode === "RENEWAL" ? "연장 재계약" : "신규 계약";
        const stLabel = p.status === "PAUSED" ? "⏸️ 보류·중단됨" : `⏳ Step ${Number(p.current_step || 1)} 진행 중`;
        const resumeHref = `/rent3_contract/?session=${encodeURIComponent(p.id)}&role=lessor`;
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#92400e;">⏸️ ${E(p.room_no)}호 중단·진행 중 계약 안내</h4>
            <button type="button" class="bass-btn bass-btn--sm js-auto-close" style="min-width:34px;">✕</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #f59e0b;font-size:13px;line-height:1.6;margin-bottom:10px;">
            <div><strong>${E(p.room_no)}호 · ${E(tName)}</strong> (${E(modeLabel)})</div>
            <div style="margin-top:4px;">현재 상태: <strong>${E(stLabel)}</strong></div>
          </div>
          <div style="font-size:12.5px;color:#475569;line-height:1.55;margin-bottom:12px;">
            중단되거나 진행 중인 스마트 계약이 있습니다. 아래 버튼을 누르면 멈춘 단계부터 바로 이어서 진행할 수 있습니다.
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="bass-btn bass-btn--sm js-auto-close">나중에</button>
            <a href="${resumeHref}" class="bass-btn bass-btn--primary" style="flex:1;min-height:44px;display:inline-flex;align-items:center;justify-content:center;">▶ 중단된 계약 이어하기 →</a>
          </div>`;
      } else {
        const chips = [
          "알겠습니다. 예약하신 일정에 현장에서 뵙겠습니다.",
          "알겠습니다. 도착하시면 연락 주세요.",
          "일정 조율이 필요합니다. 연락 부탁드립니다.",
        ];
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h4 style="margin:0;font-size:16.5px;font-weight:900;color:#0f172a;">📅 ${E(p.room_no)}호 방문 예약 도착</h4>
            <button type="button" class="bass-btn bass-btn--sm js-auto-close" style="min-width:34px;">✕</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13px;line-height:1.6;margin-bottom:10px;">
            <div><strong>${E(p.applicant_name)} (${E(p.applicant_phone)})</strong></div>
            <div>방문 일정: <strong>${E(p.visit_date)} ${E(p.visit_time)}</strong> · 입주 ${E(p.move_in_date)}</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
            ${chips.map((c) => `<button type="button" class="bass-btn bass-btn--sm js-auto-chip" data-msg="${E(c)}" style="font-size:12px;text-align:left;white-space:normal;height:auto;padding:5px 9px;">${E(c)}</button>`).join("")}
          </div>
          <input id="autoLsrMsg" class="bass-input" value="${E(chips[0])}" placeholder="임차인에게 전달할 응답 메시지" style="margin-bottom:12px;">
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="bass-btn bass-btn--sm js-auto-close">나중에</button>
            <button type="button" id="autoLsrAct" class="bass-btn bass-btn--primary" style="flex:1;min-height:44px;">✅ 확인 (임차인에게 응답)</button>
          </div>`;
      }

      wrap.innerHTML = `<div style="width:100%;max-width:430px;background:#fff;border-radius:16px;padding:18px;box-shadow:0 24px 60px rgba(15,23,42,.28);">${bodyHtml}</div>`;
      document.body.appendChild(wrap);
      const closeAuto = () => wrap.remove();
      wrap.querySelectorAll(".js-auto-close").forEach((b) => b.addEventListener("click", closeAuto));
      wrap.addEventListener("click", (e) => { if (e.target === wrap) closeAuto(); });
      wrap.querySelectorAll(".js-auto-chip").forEach((ch) => {
        ch.addEventListener("click", () => {
          const inp = wrap.querySelector("#autoLsrMsg");
          if (inp) inp.value = ch.dataset.msg || "";
        });
      });

      const actBtn = wrap.querySelector("#autoLsrAct");
      if (actBtn) {
        actBtn.addEventListener("click", function () {
          Bass.withLock(this, async () => {
            if (mode === "balance") {
              const done = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(cp.room_id)}/release-keys`, {
                method: "POST",
                body: { balance_checked: true },
              });
              Bass.updateAppAlert("success", done.message || "잔금 확인 및 도어락 교부를 완료했습니다.");
            } else if (mode === "deposit") {
              const done = await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(p.id)}/lessor-complete`, {
                method: "POST",
                body: { deposit_confirmed: true },
              });
              Bass.updateAppAlert("success", done.message || "본계약 승인 및 임차인 회원가입을 완료했습니다.");
            } else {
              const msg = (wrap.querySelector("#autoLsrMsg").value || "").trim() || "알겠습니다. 예약하신 일정에 현장에서 뵙겠습니다.";
              await Bass.request(`/api/rent3_contract/precontract/${encodeURIComponent(p.id)}/lessor-reply`, {
                method: "POST",
                body: { message: msg },
              });
              Bass.updateAppAlert("success", "임차인에게 방문 확인 응답을 전달했습니다.");
            }
            closeAuto();
            await L.refresh();
          }, "처리 중…");
        });
      }
    } catch (_) {
    } finally {
      _autoModalBusy = false;
    }
  }

  function showRenewalContractModal(no) {
    const r = roomOf(no);
    const ct = r && r.contract;
    if (!r || !r.is_occupied || !ct) {
      Bass.updateAppAlert("warning", "기존 입주 임차인이 있는 호실만 연장 계약을 시작할 수 있습니다.", "신규 계약은 임차인이 포털 매물에서 신청합니다.");
      return;
    }
    const ec = r.expiry_check || null;
    const nt = r.next_terms || {};
    const liveRen = (S.cosignSessions || []).find(
      (s) => String(s.room_no || "") === String(r.room_no || "") && s.mode === "RENEWAL" && (s.status === "IN_PROGRESS" || s.status === "PAUSED")
    );
    const curDep = Number(ct.deposit != null ? ct.deposit : (r.deposit || 0));
    const curRent = Number(ct.monthly_rent != null ? ct.monthly_rent : (r.monthly_rent || 0));
    const curFee = Number(ct.maintenance_fee != null ? ct.maintenance_fee : (r.maintenance_fee || 0));
    const maxDep = Math.round(curDep * 1.05);
    const maxRent = Math.round(curRent * 1.05);
    const ecPrev = Boolean(ec && /RENEWAL_/.test(ec.status || ""));
    const dep0 = ecPrev && ec.proposed_deposit != null ? Number(ec.proposed_deposit) : (nt.deposit != null ? Number(nt.deposit) : curDep);
    const rent0 = ecPrev && ec.proposed_monthly_rent != null ? Number(ec.proposed_monthly_rent) : (nt.monthly_rent != null ? Number(nt.monthly_rent) : curRent);
    const fee0 = ecPrev && ec.proposed_maintenance_fee != null ? Number(ec.proposed_maintenance_fee) : (nt.maintenance_fee != null ? Number(nt.maintenance_fee) : curFee);
    const term0 = Number((ecPrev && ec.proposed_term_months) || nt.lease_term_months || 12);
    const curClean = Number(ct.cleaning_fee || 0);
    const clean0 = nt.cleaning_fee != null ? Number(nt.cleaning_fee) : curClean;
    const lessorAcct0 = (liveRen && liveRen.lessor_account) || nt.lessor_account || ct.lessor_account || (S.dash && S.dash.lessor && S.dash.lessor.account_number) || "";
    const refundAcct0 = (liveRen && liveRen.tenant_refund_account) || nt.tenant_refund_account || ct.tenant_refund_account || (r.tenant && r.tenant.account_number) || "";
    const phone = ct.tenant_phone || (r.tenant && r.tenant.phone) || "";
    const isActivated = Boolean(r.tenant_activated);
    const optList = (Array.isArray(r.option_list) ? r.option_list : [])
      .map((o) => (typeof o === "string" ? o : (o && o.item ? `${o.item}${Number(o.quantity || 1) > 1 ? `×${o.quantity}` : ""}` : "")))
      .filter(Boolean);
    const awaitingApproval = Boolean(liveRen && liveRen.tenant_signature && !liveRen.lessor_opinion_approved_at);
    const bname = bldgName() || S.currentBranch || "";
    const E = Bass.escapeHtml;

    const liveBanner = awaitingApproval
      ? `<button id="rnOpenApprModalBtn" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;margin-bottom:10px;font-size:14.5px;background:#059669;">
           ✅ 임차인 서명·옵션 의견 도착! 확인 및 최종 승인하기 →
         </button>`
      : (liveRen ? `
      <a class="bass-btn bass-btn--primary" href="/rent3_contract/?session=${encodeURIComponent(liveRen.id)}&role=lessor&chat=1" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;text-decoration:none;box-sizing:border-box;margin-bottom:10px;font-size:14.5px;">
        ⚡ 진행 중인 연장 계약방 입장 →
      </a>` : "");

    let actionBody = "";
    if (r.reservation) {
      actionBody = `<div style="padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #fbbf24;font-size:13px;color:#92400e;">⚠️ 이미 다음 계약(연장 또는 예약)이 체결되어 있어 새로 시작할 수 없습니다.</div>`;
    } else if (ec && ec.tenant_plan === "MOVE_OUT") {
      actionBody = `
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:13px;color:#1e3a8a;margin-bottom:10px;">
          📦 현재 <strong>전출 예정</strong>(${E(ec.planned_move_out_date || ct.expiry_date || "")})으로 기록되어 있습니다. 임차인이 연장을 원하시면 만기통보에서 '연장 희망'으로 전환해 주세요.
        </div>
        <button id="rnGoExpiry" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:44px;">⚖️ 만기통보 열기</button>`;
    } else {
      const guideBox = isActivated
        ? `<div style="padding:9px 11px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12.5px;line-height:1.55;margin-bottom:10px;">
             앱 가입이 완료된 임차인입니다. 시작하면 임차인 <strong>내 집 앱</strong>에 푸시 알림과 연장 계약 자동 팝업이 즉시 전달됩니다.
           </div>`
        : `<div style="padding:9px 11px;border-radius:10px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:12.5px;line-height:1.55;margin-bottom:10px;">
             아직 <strong>${E(bname)}</strong> 앱에 가입하지 않은 임차인입니다. 아래 버튼을 누르면 <strong>입주 회원가입 → 당일 등기부 AI 확인·옵션 의견·자필 서명 → 임대인 최종 승인</strong>으로 이어지는 링크 문자가 준비됩니다.
           </div>`;
      const actionBtns = isActivated
        ? `<button id="rnStartEnter" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;font-size:15px;">🤝 ${liveRen ? "조건 갱신 · 연장 계약방 입장 →" : "연장 계약 시작 · 앱 자동 알림 &amp; 계약방 입장 →"}</button>
           <button id="rnStartSms" class="bass-btn" type="button" style="width:100%;min-height:42px;">📲 (보조) 연장 링크 문자 복사</button>`
        : `<button id="rnStartInviteSms" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:48px;font-size:14.5px;">📲 연장 계약 링크 문자 보내기</button>
           <button id="rnStartEnter" class="bass-btn" type="button" style="width:100%;min-height:42px;">🤝 조건 저장 · 연장 계약방 먼저 입장 →</button>`;
      actionBody = `
        ${guideBox}
        <div class="r3-grid">
          <label class="r3-fld">연장 보증금(원) <small class="bass-muted">상한 ${fmtWon(maxDep)}</small><input id="rnDep" class="bass-input" type="number" min="0" value="${dep0}"></label>
          <label class="r3-fld">연장 월세(원) <small class="bass-muted">상한 ${fmtWon(maxRent)}</small><input id="rnRent" class="bass-input" type="number" min="0" value="${rent0}"></label>
          <label class="r3-fld">관리비(원)<input id="rnFee" class="bass-input" type="number" min="0" value="${fee0}"></label>
          <label class="r3-fld">연장 기간(개월)<input id="rnTerm" class="bass-input" type="number" min="1" max="60" value="${term0}"></label>
          <label class="r3-fld">퇴실 청소비(원) <small class="bass-muted">0 = 약정 없음</small><input id="rnClean" class="bass-input" type="number" min="0" value="${clean0}"></label>
        </div>
        ${vatTaxBoxHtml("rn", isVatRoomNo(no), Boolean(nt.tax_invoice_requested != null ? nt.tax_invoice_requested : ct.tax_invoice_requested))}
        <div style="margin-top:8px;padding:10px 11px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;">
          <div style="font-size:12.5px;font-weight:800;color:#0f172a;margin-bottom:6px;">💳 계좌 확인 · 수정 (계약서 기재)</div>
          <div style="display:grid;gap:6px;">
            <label class="r3-fld">임차료 수납 계좌 (임대인)<input id="rnLessorAcct" class="bass-input" value="${E(lessorAcct0)}" placeholder="예: 국민 123456-01-789012 홍길동"></label>
            <label class="r3-fld">보증금 환불 계좌 (임차인)<input id="rnRefundAcct" class="bass-input" value="${E(refundAcct0)}" placeholder="예: 신한 110-123-456789 홍길동"></label>
          </div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;">임차인도 연장 서명 화면에서 본인 보증금 환불 계좌를 직접 확인·수정할 수 있습니다.</div>
        </div>
        <label class="r3-fld" style="margin-top:8px;">연장 안내 메모 (선택)<input id="rnNote" class="bass-input" value="${E((ec && ec.renewal_note) || "")}" placeholder="예: 기존 조건 유지 또는 5% 이내 조정 연장 안내"></label>
        <div style="display:grid;gap:8px;margin-top:12px;">
          ${actionBtns}
          ${liveRen ? `<button id="rnCancelLive" class="bass-btn bass-btn--sm" type="button" style="width:100%;min-height:38px;color:#b91c1c;border-color:#fca5a5;">🗑️ 진행 중 연장 계약 초기화</button>` : ""}
        </div>`;
    }

    openModal(`🤝 ${E(no)}호 연장 계약 (${E(ct.tenant_name || "임차인")}님 재계약)`, `
      <div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.65;margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
          <span>임차인: <strong>${E(ct.tenant_name || "-")}</strong> (${E(phone || "-")})</span>
          ${isActivated ? '<span class="bass-badge bass-badge--ok">✅ 앱 가입 완료</span>' : '<span class="bass-badge bass-badge--warn">⚠️ 앱 미가입 임차인</span>'}
        </div>
        <div>만기일: <strong>${E(dotDate(ct.expiry_date) || "-")}</strong> · 현재: 보 <strong>${fmtWon(curDep)}</strong> · 월 <strong>${fmtWon(curRent)}</strong> · 관 <strong>${fmtWon(curFee)}</strong> · 청소비 <strong>${fmtWon(curClean)}</strong></div>
        <div class="bass-muted">법정 5% 상한: 보증금 ${fmtWon(maxDep)} / 월세 ${fmtWon(maxRent)} (임차인이 당일 등기부를 직접 열람·AI 확인 후 서명합니다)</div>
        ${optList.length ? `<div style="margin-top:3px;color:#475569;">🛋️ 호실 옵션: ${E(optList.join(", "))}</div>` : ""}
      </div>
      ${liveBanner}
      ${actionBody}`);

    if ($m("rnOpenApprModalBtn") && liveRen) {
      $m("rnOpenApprModalBtn").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const pend = await Bass.request(`/api/rent3_contract/renewal-approvals/pending?branch=${encodeURIComponent(S.currentBranch)}`);
          const found = ((pend && pend.items) || []).find((x) => x.id === liveRen.id);
          if (!found) {
            Bass.updateAppAlert("warning", "승인 대기 중인 연장 계약을 찾지 못했습니다.");
            await L.refresh();
            return;
          }
          closeModal();
          openLessorRenewalApproveModal(found);
        });
      });
    }
    if ($m("rnGoExpiry")) {
      $m("rnGoExpiry").addEventListener("click", () => showExpiryModal(no));
    }
    const readRnVatTax = $m("rnTaxInvReq") ? bindVatTaxPair("rn", () => isVatRoomNo(no)) : () => ({});
    const readRenewalInputs = () => {
      const d = Number($m("rnDep").value || 0);
      const rt = Number($m("rnRent").value || 0);
      const fe = Number($m("rnFee").value || 0);
      const tm = Math.max(1, Number($m("rnTerm").value || 12));
      const note = ($m("rnNote").value || "").trim();
      const cl = Math.max(0, Number($m("rnClean").value || 0));
      const lessor_account = ($m("rnLessorAcct") && $m("rnLessorAcct").value || "").trim();
      const tenant_refund_account = ($m("rnRefundAcct") && $m("rnRefundAcct").value || "").trim();
      if (cl > d) {
        Bass.updateAppAlert("warning", "퇴실 청소비는 보증금 이내로 입력해 주세요.");
        return null;
      }
      if (curDep > 0 && d > maxDep) {
        Bass.updateAppAlert("warning", `보증금은 법정 5% 상한(${fmtWon(maxDep)}) 이내로 입력해 주세요.`);
        return null;
      }
      if (curRent > 0 && rt > maxRent) {
        Bass.updateAppAlert("warning", `월세는 법정 5% 상한(${fmtWon(maxRent)}) 이내로 입력해 주세요.`);
        return null;
      }
      return { d, rt, fe, tm, note, cl, lessor_account, tenant_refund_account, ...readRnVatTax() };
    };
    const startOrSyncRenewal = async (v) => {
      return await Bass.api(APP_ID, "/expiry/preview-renewal", {
        method: "POST",
        body: {
          branch: S.currentBranch,
          room_no: no,
          proposed_deposit: v.d,
          proposed_monthly_rent: v.rt,
          proposed_maintenance_fee: v.fe,
          proposed_term_months: v.tm,
          proposed_cleaning_fee: v.cl,
          vat_target: v.vat_target,
          vat_separate: v.vat_separate,
          tax_invoice_requested: v.tax_invoice_requested,
          lessor_account: v.lessor_account,
          tenant_refund_account: v.tenant_refund_account,
          renewal_note: v.note || "기존 임차인 연장 재계약 조건을 안내드립니다.",
          open_cosign_session: true,
        },
      });
    };
    if ($m("rnStartInviteSms")) {
      $m("rnStartInviteSms").addEventListener("click", function () {
        const v = readRenewalInputs();
        if (!v) return;
        Bass.withLock(this, async () => {
          const res = await startOrSyncRenewal(v);
          const chk = (res && res.check) || {};
          const sid = chk.cosign_session_id || (liveRen && liveRen.id) || "";
          const targetPath = (res && (res.guest_renewal_url || res.invite_url)) || `/rent3_contract/?session=${encodeURIComponent(sid)}&role=tenant`;
          const fullUrl = `${shareOrigin()}${targetPath}`;
          const msg = `[${bname}] ${no}호 ${ct.tenant_name}님, 계약 만기(${dotDate(ct.expiry_date)})를 앞두고 비대면 연장 재계약 창을 열었습니다.\n보증금 ${fmtWon(v.d)} / 월세 ${fmtWon(v.rt)} / 관리비 ${fmtWon(v.fe)}${v.cl > 0 ? ` / 퇴실 청소비 ${fmtWon(v.cl)}` : ""} (${v.tm}개월 연장)\n연말정산 자료 및 계약서 보관을 위해 아래 링크에서 입주 회원가입(또는 로그인) 후 최신 등기부등본 확인과 자필 전자서명으로 재계약이 완료됩니다.\n${fullUrl}`;
          await L.refresh();
          await copyAndSms(msg, phone);
          Bass.updateAppAlert("success", `${no}호 연장 재계약 안내 문자를 준비했습니다.`);
          showRenewalContractModal(no);
        }, "링크 생성 중…");
      });
    }
    if ($m("rnStartEnter")) {
      $m("rnStartEnter").addEventListener("click", function () {
        const v = readRenewalInputs();
        if (!v) return;
        Bass.withLock(this, async () => {
          const res = await startOrSyncRenewal(v);
          const sid = (res && res.check && res.check.cosign_session_id) || (liveRen && liveRen.id) || "";
          await L.refresh();
          if (sid) {
            window.location.href = `/rent3_contract/?session=${encodeURIComponent(sid)}&role=lessor&chat=1`;
          } else {
            Bass.updateAppAlert("success", (res && res.message) || "연장 계약을 시작했습니다.");
            showRenewalContractModal(no);
          }
        }, "연장 계약방 여는 중…");
      });
    }
    if ($m("rnStartSms")) {
      $m("rnStartSms").addEventListener("click", function () {
        const v = readRenewalInputs();
        if (!v) return;
        Bass.withLock(this, async () => {
          const res = await startOrSyncRenewal(v);
          const chk = (res && res.check) || {};
          const sid = chk.cosign_session_id || (liveRen && liveRen.id) || "";
          const targetPath = (res && res.guest_renewal_url) || `/rent3_contract/?session=${encodeURIComponent(sid)}&role=tenant`;
          const url = `${shareOrigin()}${targetPath}`;
          const msg = `[${bldgName()}] ${no}호 ${ct.tenant_name}님, 계약 만기(${dotDate(ct.expiry_date)})를 앞두고 비대면 연장 재계약 창을 열었습니다.\n보증금 ${fmtWon(v.d)} / 월세 ${fmtWon(v.rt)} / 관리비 ${fmtWon(v.fe)}${v.cl > 0 ? ` / 퇴실 청소비 ${fmtWon(v.cl)}` : ""} (${v.tm}개월 연장)\n아래 링크에서 입주 회원가입(또는 로그인) 후 당일 등기부 확인 및 자필 전자서명으로 비대면 재계약이 완료됩니다.\n${url}`;
          await L.refresh();
          await copyAndSms(msg, phone);
          Bass.updateAppAlert("success", `${no}호 연장 계약 조건을 저장하고 임차인 호출 문자를 준비했습니다.`);
          showRenewalContractModal(no);
        }, "저장 중…");
      });
    }
    if ($m("rnCancelLive")) {
      $m("rnCancelLive").addEventListener("click", function () {
        if (!window.confirm(`${no}호의 진행 중인 연장 계약을 초기화할까요?`)) return;
        Bass.withLock(this, async () => {
          const res = await Bass.request("/api/rent3_contract/precontract/cancel-all-in-progress", {
            method: "POST",
            body: { branch: S.currentBranch, room_no: no, reason: `${no}호 연장 계약 초기화` },
          });
          Bass.updateAppAlert("success", res.message || "초기화했습니다.");
          await L.refresh();
          showRenewalContractModal(no);
        });
      });
    }
  }

  Object.assign(L, {
    revokeShortcuts, showInviteModal, showContractModal, showSmartContractModal, showRenewalContractModal, showExpiryModal,
    showMoveOutModal, renderExpiryTab, renderNoticeTab,
    buildSampleBrokerPaperDataUrl, renderBrokerTab, openLessorRenewalApproveModal, checkAutoActionModals,
  });
})();
