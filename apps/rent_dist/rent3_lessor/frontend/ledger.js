/* apps/rent_dist/rent3_lessor/frontend/ledger.js — 수납 현황, 은행 문자 자동수납, 호실 수납창, 원장 상태, 납부 CSV. */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const {
    APP_ID, VIA_PIN, elTabContent, state: S,
    fmtWon, expiryStatusLabel, pinLimit,
    roomOf, shortYm, dotDate, $m, dueSoonOf, unpaidCount,
    receiptText, unpaidText, sendReceiptSms, downloadWithAuth,
    copyAndSms, openModal, closeModal,
  } = L;

  // 🛡️ 등록 임대주택 카드(계약 관리 · 의무기간 트래커): 수납 현황 첫 화면이 아니라 퀵 메뉴의 모달에서 처리한다
  function registeredBlocks() {
    const obT = (S.dash && S.dash.obligation_tracker) || null;
    const obBadge = !obT ? "" : (obT.status === "EXPIRED" ? "bass-badge--err" : (obT.status === "EXPIRING" ? "bass-badge--warn" : "bass-badge--info"));
    const obligationHtml = obT ? `
      <div class="bass-card" id="obligationTrackerCard" style="padding:10px 12px;margin-bottom:12px;border:1.5px solid ${obT.status === "EXPIRED" ? "#dc2626" : (obT.status === "EXPIRING" ? "#f59e0b" : "#93c5fd")};background:#f8fafc;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
          <div style="font-weight:800;font-size:14px;">🏛️ 임대의무기간 트래커 · ${Bass.escapeHtml(obT.reg_label || "")}</div>
          <span class="bass-badge ${obBadge}" style="font-size:12px;">${Bass.escapeHtml(obT.label || "")}</span>
        </div>
        <div class="bass-muted" style="font-size:12px;">적용 ${Bass.escapeHtml(obT.scope || "")}${obT.reg_number ? ` · 등록번호 ${Bass.escapeHtml(obT.reg_number)}` : ""}</div>
        ${obT.has_dates ? `
          <div style="height:8px;border-radius:6px;background:#e2e8f0;overflow:hidden;margin:8px 0 4px;"><div style="height:100%;width:${Number(obT.progress_pct) || 0}%;background:${obT.status === "ACTIVE" ? "#2563eb" : "#f59e0b"};"></div></div>
          <div style="font-size:12.5px;line-height:1.6;">${Bass.escapeHtml(obT.start || "-")} ~ ${Bass.escapeHtml(obT.end || "-")}${obT.end_estimated ? " (유형 기준 계산값)" : ""} · 진행 ${Number(obT.progress_pct) || 0}% · 자동말소 예정일 <strong>${Bass.escapeHtml(obT.auto_cancel_date || "-")}</strong></div>`
          : `<div style="font-size:13px;margin:6px 0;">더보기 ▸ 건물 정보 수정에서 임대의무기간 시작일·만료일을 입력해 주세요.</div>`}
        <div class="bass-muted" style="font-size:12px;line-height:1.5;">${Bass.escapeHtml(obT.note || "")}</div>
      </div>` : "";
    const regContracts = (S.dash && S.dash.registered_contracts) || [];
    const regNeed = regContracts.filter((r) => r.needs_action).length;
    const regContractsHtml = regContracts.length ? `
      <div class="bass-card" id="registeredContractsCard" style="padding:10px 12px;margin-bottom:12px;border:2px solid ${regNeed ? "#dc2626" : "#16a34a"};background:${regNeed ? "#fef2f2" : "#f0fdf4"};">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="font-weight:800;font-size:14px;color:${regNeed ? "#991b1b" : "#166534"};">🛡️ 등록 임대주택 계약 관리 · 임대보증금 보증 · 계약서 권리관계</div>
          <span class="bass-muted" style="font-size:12px;">${regNeed ? `조치 필요 ${regNeed}건 · 미가입 시 과태료 주의` : "모두 처리됨"}</span>
        </div>
        ${regContracts.map((r) => {
          const g = r.guarantee || {};
          const dsc = r.disclosure || {};
          const act = g.action;
          const badgeCls = (act === "ENROLL" || act === "EXPIRED") ? "bass-badge--err" : ((act === "SIGN_CONSENT" || act === "RENEW") ? "bass-badge--warn" : "bass-badge--info");
          const dd = g.days_left === null || g.days_left === undefined ? "" : (g.days_left >= 0 ? ` · 만료 D-${g.days_left}` : ` · 만료 D+${Math.abs(g.days_left)}`);
          return `
            <div data-rc-cid="${Bass.escapeHtml(r.contract_id)}" style="padding:8px 0;border-top:1px solid rgba(100,116,139,.25);font-size:13px;line-height:1.55;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
                <span><strong>${Bass.escapeHtml(r.room_no)}호 ${Bass.escapeHtml(r.tenant_name || "")}님</strong> · 보증금 ${fmtWon(r.deposit)}</span>
                <span class="bass-badge ${badgeCls}" style="font-size:12px;">${Bass.escapeHtml(g.status_label || "")}${Bass.escapeHtml(dd)}</span>
              </div>
              ${g.guide ? `<div style="font-size:12.5px;color:#7f1d1d;margin-bottom:4px;">${Bass.escapeHtml(g.guide)}</div>` : ""}
              ${g.status === "ENROLLED" ? `<div class="bass-muted" style="font-size:12px;">${Bass.escapeHtml(g.insurer || "")} · 보증서 ${Bass.escapeHtml(g.policy_no || "")} · ${Bass.escapeHtml(g.coverage_start || "-")} ~ ${Bass.escapeHtml(g.coverage_end || "-")}</div>` : ""}
              ${dsc.confirmed ? "" : `<div style="font-size:12.5px;color:#92400e;margin-bottom:4px;">📋 계약서 확인란(선순위 담보권·체납)이 비어 있습니다.</div>`}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${act === "SIGN_CONSENT" ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary btn-gr-consent" data-cid="${Bass.escapeHtml(r.contract_id)}" style="min-height:38px;">✍️ 미가입 동의 서명</button>` : ""}
                ${(act === "ENROLL" || act === "RENEW" || act === "EXPIRED") ? `<button type="button" class="bass-btn bass-btn--sm bass-btn--primary btn-gr-enroll" data-cid="${Bass.escapeHtml(r.contract_id)}" style="min-height:38px;">🛡️ 보증 가입 등록</button>` : ""}
                ${act === "SIGN_CONSENT" ? `<button type="button" class="bass-btn bass-btn--sm btn-gr-other" data-cid="${Bass.escapeHtml(r.contract_id)}" style="min-height:38px;">기타 면제 사유</button>` : ""}
                <button type="button" class="bass-btn bass-btn--sm btn-gr-disc" data-cid="${Bass.escapeHtml(r.contract_id)}" style="min-height:38px;">📋 권리관계 확인${dsc.confirmed ? " ✓" : ""}</button>
                <button type="button" class="bass-btn bass-btn--sm btn-gr-pdf" data-cid="${Bass.escapeHtml(r.contract_id)}" data-room="${Bass.escapeHtml(r.room_no)}" style="min-height:38px;">📄 계약서 PDF (보증·별첨 포함)</button>
              </div>
            </div>`;
        }).join("")}
      </div>` : "";
    return { obligationHtml, regContractsHtml, regContracts, regNeed };
  }

  function wireRegisteredHandlers(root, regContracts) {
    const regRowOf = (cid) => regContracts.find((x) => x.contract_id === cid);
    root.querySelectorAll(".btn-gr-consent").forEach((b) => b.addEventListener("click", () => { const r = regRowOf(b.dataset.cid); if (r) closeModal(); showGuaranteeConsentModal(r); }));
    root.querySelectorAll(".btn-gr-enroll").forEach((b) => b.addEventListener("click", () => { const r = regRowOf(b.dataset.cid); if (r) closeModal(); showGuaranteeEnrollModal(r); }));
    root.querySelectorAll(".btn-gr-disc").forEach((b) => b.addEventListener("click", () => { const r = regRowOf(b.dataset.cid); if (r) closeModal(); showDisclosureModal(r); }));
    root.querySelectorAll(".btn-gr-pdf").forEach((b) => b.addEventListener("click", () => {
      const rn = String(b.dataset.room || "").endsWith("호") ? b.dataset.room : `${b.dataset.room}호`;
      downloadWithAuth(`/contracts/${encodeURIComponent(b.dataset.cid)}/contract.pdf`, `스마트계약서_${rn}.pdf`, false);
    }));
    root.querySelectorAll(".btn-gr-other").forEach((b) => b.addEventListener("click", function () {
      const r = regRowOf(b.dataset.cid);
      if (!r) return;
      const why = window.prompt(`${r.room_no}호 임대보증금 보증 가입 면제 사유를 입력해 주세요.\n(예: 선순위 담보권과 보증금 합계가 주택가격의 60% 미만 — 해당 동의서·근거 서식은 별도 보관)`, "");
      if (why === null) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(r.contract_id)}/deposit-guarantee/waive-other`, {
          method: "POST",
          body: { branch: S.currentBranch, reason: String(why || "").trim() },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal(); await L.refresh();
      });
    }));
  }

  function showRegisteredContractsModal() {
    const info = registeredBlocks();
    const body = openModal("🛡️ 등록 임대주택 계약 관리", info.regContractsHtml
      || `<div class="bass-muted" style="font-size:13.5px;line-height:1.6;">등록 임대주택 계약이 없습니다.<br>퀵 메뉴 ▸ 건물 정보 수정에서 등록 임대주택 정보(등록번호·지역)를 입력하면 이곳에 계약별 보증·권리관계 관리가 나타납니다.</div>`);
    wireRegisteredHandlers(body, info.regContracts);
  }

  function showObligationModal() {
    const info = registeredBlocks();
    openModal("🏛️ 임대의무기간 트래커", info.obligationHtml
      || `<div class="bass-muted" style="font-size:13.5px;line-height:1.6;">등록 임대주택으로 설정된 건물이 아닙니다.<br>퀵 메뉴 ▸ 건물 정보 수정에서 임대사업자 등록 정보와 의무기간 시작일·만료일을 입력해 주세요.</div>`);
  }

  // 🛡️ 등록 민간임대주택 — 임대보증금 보증 미가입 동의서(임차인 자필 서명)
  function showGuaranteeConsentModal(row) {
    const E = Bass.escapeHtml;
    const g = row.guarantee || {};
    const rg = g.region || {};
    const body = openModal(`✍️ ${E(row.room_no)}호 임대보증금 보증 미가입 동의서`, `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:13px;line-height:1.6;">
        <div><strong>${E(row.tenant_name || "")}</strong>님 · 임대보증금 <strong>${fmtWon(row.deposit)}</strong></div>
        <div class="bass-muted" style="font-size:12px;">${E(rg.label || "")} 최우선변제금 <strong>${fmtWon(g.limit)}</strong> 이하 · ${E(rg.basis || "")}${rg.confirmed ? "" : " · ⚠️ 지역은 주소로 추정한 값입니다(건물 정보에서 확정)"}</div>
      </div>
      <div id="grConsentText" style="padding:10px 12px;border-radius:10px;border:1.5px solid #cbd5e1;font-size:13px;line-height:1.65;margin-bottom:10px;">${E(g.consent_text || "")}</div>
      <div style="display:flex;gap:14px;margin-bottom:8px;font-size:13px;flex-wrap:wrap;">
        <label><input type="radio" name="grMethod" value="E_SIGN" checked> 화면 자필 서명</label>
        <label><input type="radio" name="grMethod" value="PAPER"> 종이 동의서 별도 보관</label>
      </div>
      <label class="r3-fld">동의한 임차인 이름<input id="grName" class="bass-input" value="${E(row.tenant_name || "")}"></label>
      <div id="grSigBox" style="margin-top:8px;">${window.R3SigPad.fieldHtml({
        canvasId: "grSigCanvas", clearBtnId: "grSigClear", hintId: "grSigHint",
        label: "✍️ 임차인 자필 전자서명 (임차인 본인이 직접) *", hintText: "임차인이 직접 서명해 주세요",
        wrapStyle: "margin-bottom:10px;", borderRadius: 10, width: 520, height: 120, cssHeight: 104,
      })}</div>
      <label id="grPaperBox" class="r3-fld" style="display:none;margin-top:8px;">종이 동의서 보관 위치·확인 메모 *
        <input id="grMemo" class="bass-input" placeholder="예: 계약서 원본철, 임차인 자필 서명본">
      </label>
      <p class="bass-muted" style="font-size:12px;line-height:1.55;">동의서는 계약서 PDF에 별첨으로 함께 보관됩니다. 보증금이 올라 최우선변제금을 넘으면 이 동의는 효력이 없어지고 보증 가입이 필요합니다.</p>
      <button id="grSubmit" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;">✅ 동의 기록 · 계약서 별첨 반영</button>`);
    const pad = window.R3SigPad.bind(body, { canvasId: "grSigCanvas", clearBtnId: "grSigClear", hintId: "grSigHint" });
    const methodOf = () => (body.querySelector('input[name="grMethod"]:checked') || {}).value || "E_SIGN";
    body.querySelectorAll('input[name="grMethod"]').forEach((r) => r.addEventListener("change", () => {
      const paper = methodOf() === "PAPER";
      body.querySelector("#grSigBox").style.display = paper ? "none" : "block";
      body.querySelector("#grPaperBox").style.display = paper ? "grid" : "none";
    }));
    body.querySelector("#grSubmit").addEventListener("click", function () {
      const method = methodOf();
      const name = (body.querySelector("#grName").value || "").trim();
      const memo = (body.querySelector("#grMemo").value || "").trim();
      if (!name) { Bass.updateAppAlert("warning", "동의한 임차인 이름을 입력해 주세요."); return; }
      if (method === "E_SIGN" && !pad.hasStroke()) { Bass.updateAppAlert("warning", "임차인이 서명 패드에 직접 서명해 주세요."); return; }
      if (method === "PAPER" && !memo) { Bass.updateAppAlert("warning", "종이 동의서 보관 위치나 확인 메모를 입력해 주세요."); return; }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(row.contract_id)}/deposit-guarantee/consent`, {
          method: "POST",
          body: { branch: S.currentBranch, consenter_name: name, signature_image: method === "E_SIGN" ? pad.toDataURL() : "", method, memo },
        });
        Bass.updateAppAlert("success", res.message);
        pad.destroy();
        closeModal();
        await L.refresh();
      });
    });
  }

  // 🛡️ 임대보증금 보증 가입(증권) 등록
  function showGuaranteeEnrollModal(row) {
    const E = Bass.escapeHtml;
    const g = row.guarantee || {};
    const today = new Date().toISOString().slice(0, 10);
    const body = openModal(`🛡️ ${E(row.room_no)}호 임대보증금 보증 가입 등록`, `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#fef2f2;border:1px solid #fca5a5;font-size:13px;line-height:1.6;">
        <div><strong>${E(row.tenant_name || "")}</strong>님 · 임대보증금 <strong>${fmtWon(row.deposit)}</strong></div>
        <div style="font-size:12.5px;">${E(g.guide || "")}</div>
      </div>
      <div class="r3-grid">
        <label class="r3-fld">보증기관 *<input id="geInsurer" class="bass-input" list="geInsurerList" value="${E(g.insurer || "")}" placeholder="예: 주택도시보증공사">
          <datalist id="geInsurerList"><option value="주택도시보증공사(HUG)"><option value="한국주택금융공사(HF)"><option value="서울보증보험(SGI)"></datalist></label>
        <label class="r3-fld">보증서(증권) 번호 *<input id="gePolicy" class="bass-input" value="${E(g.policy_no || "")}"></label>
        <label class="r3-fld">보증대상 금액(원)<input id="geAmount" class="bass-input" inputmode="numeric" value="${E(String(g.coverage_amount || row.deposit || ""))}"></label>
        <label class="r3-fld">보증기간 시작일<input id="geStart" class="bass-input" type="date" value="${E(g.coverage_start || today)}"></label>
        <label class="r3-fld">보증기간 만료일 *<input id="geEnd" class="bass-input" type="date" value="${E(g.coverage_end || "")}"></label>
      </div>
      <p class="bass-muted" style="font-size:12px;line-height:1.55;">보증수수료는 임대사업자 ${E(String((g.fee_share || {}).lessor || 75))}% · 임차인 ${E(String((g.fee_share || {}).tenant || 25))}% 부담입니다. 만료 60일 전부터 재가입 알림이 표시됩니다.</p>
      <button id="geSubmit" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;">💾 가입 정보 저장 · 계약서 반영</button>`);
    body.querySelector("#geSubmit").addEventListener("click", function () {
      const v = (id) => (body.querySelector(id).value || "").trim();
      if (!v("#geInsurer") || !v("#gePolicy") || !v("#geEnd")) { Bass.updateAppAlert("warning", "보증기관·보증서 번호·만료일을 입력해 주세요."); return; }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(row.contract_id)}/deposit-guarantee/enroll`, {
          method: "POST",
          body: { branch: S.currentBranch, insurer: v("#geInsurer"), policy_no: v("#gePolicy"), coverage_amount: Number(v("#geAmount").replace(/[^0-9]/g, "")) || 0, start: v("#geStart"), end: v("#geEnd") },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  // 📋 표준임대차계약서 확인란: 선순위 담보권 · 국세/지방세 체납
  function showDisclosureModal(row) {
    const E = Bass.escapeHtml;
    const d = row.disclosure || {};
    const body = openModal(`📋 ${E(row.room_no)}호 계약서 권리관계 확인`, `
      <div class="bass-muted" style="font-size:12.5px;line-height:1.55;margin-bottom:8px;">표준임대차계약서(별지 제24호) 확인란입니다. ${d.source ? `<strong>${E(d.source)}</strong>으로 미리 채웠으니 ` : ""}최신 등기사항증명서와 납세증명서로 확인한 뒤 저장해 주세요.</div>
      <div class="r3-lbl">선순위 담보권 등 권리관계 (제한물권·압류·가압류·가처분)</div>
      <div style="display:flex;gap:14px;margin:4px 0 8px;font-size:13px;">
        <label><input type="radio" name="dcLien" value="NONE" ${d.senior_lien === "NONE" ? "checked" : ""}> 없음</label>
        <label><input type="radio" name="dcLien" value="EXISTS" ${d.senior_lien === "EXISTS" ? "checked" : ""}> 있음</label>
      </div>
      <div id="dcLienBox" class="r3-grid" style="display:${d.senior_lien === "EXISTS" ? "grid" : "none"};">
        <label class="r3-fld">종류<input id="dcType" class="bass-input" value="${E(d.lien_type || "")}" placeholder="예: 근저당권"></label>
        <label class="r3-fld">설정금액(원)<input id="dcAmt" class="bass-input" inputmode="numeric" value="${E(String(d.lien_amount || ""))}"></label>
        <label class="r3-fld">설정일자<input id="dcDate" class="bass-input" type="date" value="${E(d.lien_date || "")}"></label>
      </div>
      <div class="r3-lbl" style="margin-top:10px;">임대사업자의 국세·지방세 체납사실</div>
      <div style="display:flex;gap:14px;margin:4px 0 10px;font-size:13px;">
        <label><input type="radio" name="dcTax" value="NONE" ${d.tax_arrears === "NONE" ? "checked" : ""}> 없음</label>
        <label><input type="radio" name="dcTax" value="EXISTS" ${d.tax_arrears === "EXISTS" ? "checked" : ""}> 있음</label>
      </div>
      <button id="dcSubmit" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;">💾 저장 · 계약서 PDF 반영</button>`);
    const pick = (name) => (body.querySelector(`input[name="${name}"]:checked`) || {}).value || "";
    body.querySelectorAll('input[name="dcLien"]').forEach((r) => r.addEventListener("change", () => {
      body.querySelector("#dcLienBox").style.display = pick("dcLien") === "EXISTS" ? "grid" : "none";
    }));
    body.querySelector("#dcSubmit").addEventListener("click", function () {
      if (!pick("dcLien") || !pick("dcTax")) { Bass.updateAppAlert("warning", "선순위 담보권과 체납사실을 각각 선택해 주세요."); return; }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(row.contract_id)}/rental-disclosure`, {
          method: "POST",
          body: {
            branch: S.currentBranch, senior_lien: pick("dcLien"), tax_arrears: pick("dcTax"),
            lien_type: (body.querySelector("#dcType").value || "").trim(),
            lien_amount: Number((body.querySelector("#dcAmt").value || "").replace(/[^0-9]/g, "")) || 0,
            lien_date: (body.querySelector("#dcDate").value || "").trim(),
          },
        });
        Bass.updateAppAlert("success", res.message);
        closeModal();
        await L.refresh();
      });
    });
  }

  // 🔍 원장 상태: 저장된 납부 건(출처·적힌 청구월)과 상계 결과·선수금·이상 징후를 보여 주고, 잘못 들어간 건은 여기서 삭제한다
  async function showLedgerStateModal(no) {
    const E = Bass.escapeHtml;
    const r = await Bass.api(APP_ID, `/payments/ledger-state?branch=${encodeURIComponent(S.currentBranch)}&room_no=${encodeURIComponent(no)}`);
    const body = openModal(`🔍 ${E(no)}호 ${E(r.tenant_name || "")} · 수납 원장 상태`, `
      <div style="font-size:13px;line-height:1.7;margin-bottom:8px;">청구 합계 <strong>${fmtWon(r.total_due)}</strong> · 받은 돈 <strong>${fmtWon(r.total_paid)}</strong> · 미납 <strong style="color:${r.total_unpaid ? "var(--err)" : "var(--ok)"};">${fmtWon(r.total_unpaid)}</strong> · 선수금 <strong>${fmtWon(r.advance_credit)}</strong></div>
      ${(r.anomalies || []).map((a) => `<div style="border-left:4px solid var(--warn);padding:6px 10px;margin-bottom:6px;font-size:13px;line-height:1.6;">⚠️ ${E(a.msg)}</div>`).join("") || '<div class="bass-muted" style="font-size:13px;margin-bottom:8px;">✅ 이상 징후 없음</div>'}
      <div class="r3-lbl">저장된 납부 건 (적힌 청구월 · 출처)</div>
      ${(r.payments || []).slice().reverse().slice(0, 60).map((p) => `<div data-pay="${E(p.id)}" style="display:flex;gap:6px;align-items:center;padding:5px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
        <span style="flex:1;min-width:0;"><strong>${E(p.billing_month || "-")}</strong> · ${fmtWon(p.total)} · 입금 ${E(p.paid_date)}<br><span class="bass-muted">${E(p.source)} · 기록 ${E(String(p.created_at || "").slice(0, 16).replace("T", " "))}${(p.allocated_months || []).length > 1 ? ` · 상계 ${E(p.allocated_months.join(", "))}` : ""}</span></span>
        <button type="button" class="bass-btn bass-btn--sm ls-del" style="min-height:40px;">삭제</button></div>`).join("")}
      ${(r.voided || []).length ? `<div class="r3-lbl" style="margin-top:10px;">무효 처리된 납부 (계산에서 제외 · 기록만 보관)</div>${(r.voided || []).map((v) => `<div class="bass-muted" style="font-size:12px;padding:3px 0;">${E(v.billing_month)} · ${fmtWon(v.total)} · 입금 ${E(v.paid_date)} — 사유: ${E(v.reason)} (${E(String(v.voided_at || "").slice(0, 16).replace("T", " "))})</div>`).join("")}` : ""}
      <div class="r3-lbl" style="margin-top:10px;">달별 상계 결과 (밀린 달부터 표시)</div>
      ${(r.months || []).filter((m) => m.due > 0).slice().reverse().slice(0, 36).map((m) => `<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:12.5px;${m.unpaid ? (m.phase === "DUE_SOON" ? "color:var(--warn);" : "color:var(--err);") : ""}"><span>${E(m.ym)}</span><span>청구 ${fmtWon(m.due)} · 상계 ${fmtWon(m.paid)}${m.unpaid ? ` · <strong>${m.phase === "DUE_SOON" ? "납부 예정" : "미납"} ${fmtWon(m.unpaid)}</strong>` : ""}${m.labelled_total && m.labelled_total !== m.due ? ` · 이 달로 적힌 납부 ${fmtWon(m.labelled_total)}` : ""}</span></div>`).join("")}`);
    body.querySelectorAll(".ls-del").forEach((b) => b.addEventListener("click", function () {
      const id = this.closest("[data-pay]").dataset.pay;
      const reason = window.prompt("이 납부 건을 무효 처리합니다(기록은 남고 그 달은 미납으로 돌아갑니다). 사유를 적어 주세요:", "오입력");
      if (reason === null) return;
      if (!reason.trim()) { Bass.updateAppAlert("warning", "무효 처리 사유를 적어야 합니다."); return; }
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/payments/delete", { method: "POST", body: { branch: S.currentBranch, pay_id: id, reason: reason.trim() } });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
        await showLedgerStateModal(no);
      });
    }));
  }

  // ① 수납내역(호실 카드 아래에 항상 펼쳐 둔다): 직접 수납(현금 등) · 월별 납부 내역(날짜·금액 고치기) · 수납확인 문자
  function renderPayInline(no) {
    const r = roomOf(no);
    if (!r || !r.ledger) return;
    const lg = r.ledger;
    const ct = r.contract || {};
    const curY = Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
    const moveYm = (ct.move_in_date || "").slice(0, 7);
    const floorYm = `${curY - 1}-01`;
    const startYm = moveYm > floorYm ? moveYm : floorYm;
    const byYm = {};
    (r.pays || []).forEach((p) => { (byYm[p.billing_month] = byYm[p.billing_month] || []).push(p); });
    const rows = [];
    [...(lg.months || [])].reverse().forEach((m) => {
      if (m.ym < startYm) return;
      if (m.unpaid > 0) {
        rows.push(`<div class="pr pr--un"${m.phase === "DUE_SOON" ? ' style="opacity:.85;"' : ""}><span class="pr__ym">${shortYm(m.ym)}</span><span class="pr__un">${m.phase === "DUE_SOON" ? "🕒 납부 예정" : "미납"} ${fmtWon(m.unpaid)}${m.status === "PARTIAL" ? " (일부 납부)" : ""}${m.phase === "DUE_SOON" && m.note ? ` <span class="bass-muted" style="font-size:12.5px;">${Bass.escapeHtml(String(m.note).replace(/^납부 예정 /, ""))}</span>` : ""}</span></div>`);
      }
      const ps = byYm[m.ym] || [];
      ps.forEach((p) => rows.push(`<div class="pr" data-pay="${p.id}" data-total="${p.total}" data-rent="${p.rent}" data-fee="${p.fee}"><span class="pr__ym">${shortYm(m.ym)}</span>
        <input type="date" class="bass-input pr-date" value="${Bass.escapeHtml(p.paid_date)}" aria-label="납부일">
        <input type="number" class="bass-input pr-total" value="${p.total}" aria-label="월임차료(입금액)">
        <span style="display:flex;flex-direction:column;gap:2px;"><button type="button" class="bass-btn bass-btn--sm pr-del" data-grpn="${p.grp_n || 1}" aria-label="수납 내역 무효 처리">삭제</button></span></div>`));
      if (!ps.length && !(m.unpaid > 0)) {
        rows.push(`<div class="pr pr--ok"><span class="pr__ym">${shortYm(m.ym)}</span><span class="bass-muted">${m.status === "EXEMPT_POSTPAID" ? "입주월(후불) — 익월부터 청구" : "완납"}</span></div>`);
      }
    });
    const unpaidMonths = (lg.months || []).filter((m) => m.unpaid > 0 && m.ym >= startYm);
    const notices = (S.dash.transfer_notices || []).filter((n) => n.room_no === no);
    const noticeHtml = notices.map((n) => `<div class="bass-card" style="padding:10px;margin-bottom:10px;border-color:var(--warn);" data-notice="${Bass.escapeHtml(n.id)}">
        <div style="font-size:13.5px;font-weight:700;">📨 임차인이 ${fmtWon(n.amount)} 이체했다고 알렸습니다</div>
        <div class="bass-muted" style="font-size:12px;margin:2px 0 6px;">통장에서 입금을 확인한 뒤 수납하세요.${n.memo ? ` 메모: ${Bass.escapeHtml(n.memo)}` : ""}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;"><input type="number" class="bass-input nt-amt" value="${n.amount}" style="width:120px;" aria-label="실제 입금액">
        <button class="bass-btn bass-btn--sm bass-btn--primary nt-ok" type="button" style="min-height:44px;">✅ 입금 확인·수납</button>
        <button class="bass-btn bass-btn--sm nt-no" type="button" style="min-height:44px;">반려</button></div></div>`).join("");
    const host = document.getElementById("payInline");
    if (!host) return;
    const flashHtml = S.payFlash && S.payFlash.no === no ? `<div id="payFlashBox" role="status" style="padding:10px 12px;margin-bottom:10px;border-radius:12px;background:rgba(34,197,94,.16);border:1px solid var(--ok);font-size:14px;line-height:1.5;cursor:pointer;">✅ ${Bass.escapeHtml(S.payFlash.text)}<br><span class="bass-muted" style="font-size:13px;">아래 월별 내역을 확인해 주세요.</span></div>` : "";
    if (flashHtml) {
      const flashRef = S.payFlash;
      const dismiss = () => { if (S.payFlash !== flashRef) return; S.payFlash = null; const el = document.getElementById("payFlashBox"); if (el) el.remove(); };
      setTimeout(() => document.addEventListener("pointerdown", dismiss, { once: true }), 0);
      setTimeout(dismiss, 2000);
    }
    host.innerHTML = `
      <div style="font-weight:800;font-size:16px;margin-bottom:8px;">💰 ${Bass.escapeHtml(no)}호 ${Bass.escapeHtml(ct.tenant_name || "")} · 수납내역</div>
      ${flashHtml}
      ${noticeHtml}
      <div class="r3-subbox r3-subbox--direct">
        <label class="r3-lbl" style="margin:0 0 6px;">직접 수납 (현금·여러 달분 입금 등) <span class="bass-muted">— 처리할 미납 달을 체크하세요(여러 달 가능). 금액은 체크한 달의 미납 합계 이하만 받습니다.</span></label>
        ${unpaidMonths.length ? `<div id="pmYm" role="group" aria-label="수납할 달" style="display:grid;gap:4px;margin-bottom:8px;">${unpaidMonths.map((m, i) => `<label class="check-row" style="display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#e2e8f0);background:#fff;cursor:pointer;"><input type="checkbox" class="pm-chk" value="${m.ym}" data-unpaid="${m.unpaid}" ${i === 0 ? "checked" : ""}><span>${shortYm(m.ym)} ${m.phase === "DUE_SOON" ? "납부 예정" : "미납"} ${fmtWon(m.unpaid)}</span></label>`).join("")}</div>
        <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
          <input id="pmAmt" class="bass-input" type="number" style="width:140px;" value="${unpaidMonths[0].unpaid}" aria-label="직접 수납액">
          <button id="pmDirect" class="bass-btn bass-btn--sm bass-btn--primary" type="button" style="min-height:44px;">💰 직접 수납</button>
        </div>` : `<div class="bass-muted" style="font-size:13px;">✅ 비어 있는 달이 없습니다(밀린 청구 없음). 선수금은 받지 않습니다.</div>`}
      </div>
      ${Number(lg.advance_credit || 0) > 0 ? `<div style="padding:8px 10px;margin-bottom:8px;border-radius:10px;background:rgba(239,68,68,.14);border:1px solid var(--err);font-size:13px;">⚠️ 오류: 청구액보다 ${fmtWon(lg.advance_credit)}을 더 받은 것으로 기록되어 있습니다(선수금은 받지 않습니다). 중복 수납일 수 있으니 <button id="pmState2" type="button" class="bass-btn bass-btn--sm" style="min-height:40px;">🔍 원장 상태</button>에서 확인하고 잘못 들어간 건을 삭제하세요.</div>` : ""}
      <div class="r3-lbl" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">월별 납부 내역 <span class="bass-muted">(날짜·금액을 고치면 바로 저장)</span> <button id="pmState" type="button" class="bass-btn bass-btn--sm" style="min-height:40px;">🔍 원장 상태</button></div>
      <div class="pr pr--head"><span class="pr__ym">월</span><span>납부일</span><span>월임차료</span><span></span></div>
      <div class="pr-list">${rows.join("") || '<div class="bass-muted" style="padding:10px;">내역이 없습니다.</div>'}</div>`;
    const body = host;
    pinLimit(host);

    const after = async (res) => {
      Bass.updateAppAlert(res.level || "success", res.message);
      const pay0 = res.payment || {};
      const pay = (res.payments || []).length > 1 ? { ...pay0, total_amount: res.payments.reduce((a, x) => a + Number(x.total_amount || 0), 0) } : pay0;
      const rn = pay.room_no || no;
      const remain = (res.ledger && res.ledger.total_unpaid) || 0;
      S.receiptMsg[rn] = receiptText(pay, remain);
      S.payFlash = { no: rn, text: `${rn}호 ${fmtWon(pay.total_amount || 0)} 수납 처리 완료 (${dotDate(pay.paid_date || "")})${(res.allocations || []).length ? ` — ${(res.allocations || []).map((x) => shortYm(x.ym)).join(", ")}` : ""}` };
      S.selRoomNo = rn;
      await L.refresh();
      await sendReceiptSms(rn, pay, remain);
    };
    body.querySelectorAll("[data-notice]").forEach((card) => {
      const id = card.dataset.notice;
      card.querySelector(".nt-ok").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/transfer-notices/${encodeURIComponent(id)}/confirm`, { method: "POST", body: { branch: S.currentBranch, amount: Number(card.querySelector(".nt-amt").value || 0) } });
          await after(res);
        });
      });
      card.querySelector(".nt-no").addEventListener("click", function () {
        const why = window.prompt("반려 사유(임차인에게 보입니다)", "입금 내역이 확인되지 않습니다");
        if (why === null) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/transfer-notices/${encodeURIComponent(id)}/reject`, { method: "POST", body: { branch: S.currentBranch, reason: why } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        });
      });
    });
    if ($m("pmYm")) {
      const pmPicked = () => Array.from(body.querySelectorAll(".pm-chk:checked"));
      body.querySelectorAll(".pm-chk").forEach((el) => el.addEventListener("change", () => { $m("pmAmt").value = pmPicked().reduce((a, x) => a + Number(x.dataset.unpaid || 0), 0); }));
      $m("pmDirect").addEventListener("click", function () {
        const months = pmPicked().map((x) => x.value);
        if (!months.length) { Bass.updateAppAlert("warning", "처리할 미납 달을 하나 이상 체크해 주세요."); return; }
        Bass.withLock(this, async () => {
          const amount = Number($m("pmAmt").value || 0);
          const hint = S.smsManualHint && S.smsManualHint.room_no === no && Number(S.smsManualHint.amount) === amount ? S.smsManualHint : null;
          const res = await Bass.api(APP_ID, "/payments/collect", { method: "POST", body: { branch: S.currentBranch, room_no: no, amount,
            ...(months.length === 1 ? { target_ym: months[0] } : { target_months: months }), ...(hint ? { paid_date: hint.paid_date, payer_name: hint.payer_name } : {}) } });
          if (hint) S.smsManualHint = null;
          await after(res);
        });
      });
    }
    const openState = () => showLedgerStateModal(no).catch(Bass.showError);
    if ($m("pmState")) $m("pmState").addEventListener("click", openState);
    if ($m("pmState2")) $m("pmState2").addEventListener("click", openState);
    body.querySelectorAll(".pr[data-pay]").forEach((row) => {
      const delBtn = row.querySelector(".pr-del");
      if (delBtn) {
        delBtn.addEventListener("click", () => {
          const dt = row.querySelector(".pr-date").value;
          const tot = Number(row.dataset.total || row.querySelector(".pr-total").value || 0);
          const grpN = Number(delBtn.dataset.grpn || 1);
          const reason = window.prompt(`${no}호 ${dt} (${fmtWon(tot)}) 수납 내역을 무효 처리합니다.\n기록은 사유와 함께 남고, 그 달은 미납으로 돌아갑니다.${grpN > 1 ? `\n(같은 입금에서 나뉜 다른 달 ${grpN - 1}건은 그대로 남습니다)` : ""}\n\n사유를 적어 주세요:`, "오입력");
          if (reason === null) return;
          if (!reason.trim()) { Bass.updateAppAlert("warning", "무효 처리 사유를 적어야 합니다."); return; }
          Bass.withLock(delBtn, async () => {
            const res = await Bass.api(APP_ID, "/payments/delete", {
              method: "POST",
              body: { branch: S.currentBranch, pay_id: row.dataset.pay, reason: reason.trim() },
            });
            Bass.updateAppAlert("success", res.message);
            delete S.receiptMsg[no];
            await L.refresh();
          });
        });
      }
      // 월임차료 = 월세 + 관리비(은행에 입금되는 금액). 고친 금액은 계약서에 적힌 월세:관리비 비율대로 나눠 저장한다(부가세는 그대로).
      const splitTotal = () => {
        const t0 = Number(row.dataset.total || 0);
        const cR = Number(ct.monthly_rent || 0), cF = Number(ct.maintenance_fee || 0);
        const hasC = cR + cF > 0;
        const r0 = hasC ? cR : Number(row.dataset.rent || 0), f0 = hasC ? cF : Number(row.dataset.fee || 0);
        const vat0 = Math.max(0, t0 - Number(row.dataset.rent || 0) - Number(row.dataset.fee || 0));
        const base = Math.max(0, Number(row.querySelector(".pr-total").value || 0) - vat0);
        const rent = r0 + f0 > 0 ? Math.round((base * r0) / (r0 + f0)) : base;
        return { rent, fee: base - rent };
      };
      row.querySelectorAll("input").forEach((inp) => inp.addEventListener("change", () => {
        Bass.withLock(inp, async () => {
          const sp = splitTotal();
          const res = await Bass.api(APP_ID, "/payments/edit", {
            method: "POST",
            body: {
              branch: S.currentBranch, pay_id: row.dataset.pay,
              paid_date: row.querySelector(".pr-date").value,
              rent_amount: sp.rent,
              maintenance_amount: sp.fee,
            },
          });
          Bass.updateAppAlert("success", res.message);
          delete S.receiptMsg[no];
          await L.refresh();
        }).catch(() => { L.refresh().catch(() => {}); });
      }));
    });
  }

  // 입주 중인 호실에 미리 체결한 '예약 계약'(퇴실 확정 때 새 입주자로 바뀐다): 요약과 취소 단추
  function reservationCardHtml(r) {
    const rv = r.reservation;
    if (!rv) return "";
    if (rv.kind === "RENEWAL") {
      const ct = r.contract || {};
      return `<div class="room-card r3-zone" style="margin-top:10px;border-color:var(--warn);">
      <div style="font-weight:800;">🔁 연장 재계약 예약 · ${Bass.escapeHtml(rv.tenant_name || "")}님</div>
      <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin:4px 0 8px;">새 조건 적용 시작일 <strong>${Bass.escapeHtml(rv.move_in_date || "-")}</strong><br>
        <strong>그날까지는 현재 계약 조건</strong>(보증금 ${fmtWon(ct.deposit)} · 월세 ${fmtWon(ct.monthly_rent)} · 관리비 ${fmtWon(ct.maintenance_fee)})이 그대로 적용되고, 그날부터 <strong>새 조건</strong>(보증금 ${fmtWon(rv.deposit)} · 월세 ${fmtWon(rv.monthly_rent)} · 관리비 ${fmtWon(rv.maintenance_fee)})으로 청구됩니다.</div>
      <button id="btnCancelReserve" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">연장 예약 취소</button>
    </div>`;
    }
    return `<div class="room-card r3-zone" style="margin-top:10px;border-color:var(--warn);">
      <div style="font-weight:800;">📅 다음 입주 예약 · ${Bass.escapeHtml(rv.tenant_name || "")}님</div>
      <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin:4px 0 8px;">입주 예정일 <strong>${Bass.escapeHtml(rv.move_in_date || "-")}</strong> · 보증금 ${fmtWon(rv.deposit)} · 월세 ${fmtWon(rv.monthly_rent)} · 관리비 ${fmtWon(rv.maintenance_fee)}<br>
        현재 입주자가 퇴실 확정(정산 완료)되면 이 계약으로 입주가 시작됩니다. 그때까지 현재 계약·청구는 그대로입니다.</div>
      <button id="btnCancelReserve" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">예약 계약 취소</button>
    </div>`;
  }

  function showSmsResultModal(rn, pay, remain, note) {
    const E = Bass.escapeHtml;
    const r = roomOf(rn);
    const ct = (r && r.contract) || {};
    const lg = (r && r.ledger) || {};
    const who = ct.tenant_name || pay.payer_name || "";
    const nUnpaid = r ? unpaidCount(r) : 0;
    const dueSoon = r ? dueSoonOf(r) : 0;
    const totalUnpaid = Number(lg.total_unpaid != null ? lg.total_unpaid : (remain || 0));

    let stBg = "#ecfdf5", stBorder = "#86efac", stColor = "#065f46", stText = "🟢 현재 상태: 완납 (미납 없음)";
    if (nUnpaid > 0) {
      stBg = "#fef2f2"; stBorder = "#fca5a5"; stColor = "#991b1b";
      stText = `🔴 현재 상태: 미납 ${nUnpaid}건 (잔여 ${fmtWon(totalUnpaid)})`;
    } else if (dueSoon > 0) {
      stBg = "#fffbeb"; stBorder = "#fcd34d"; stColor = "#92400e";
      stText = `🕒 현재 상태: 납부 예정 ${fmtWon(dueSoon)}`;
    }

    const recentMonths = [...(lg.months || [])]
      .filter((m) => m.due > 0 || m.paid > 0 || m.unpaid > 0)
      .reverse()
      .slice(0, 3);
    const recentHtml = recentMonths.length
      ? `<div style="margin-top:10px;border:1px solid var(--border);border-radius:10px;overflow:hidden;">
          <div style="padding:6px 10px;background:#f8fafc;font-size:12px;font-weight:700;color:#475569;border-bottom:1px solid var(--border);">최근 월별 수납 상태</div>
          ${recentMonths.map((m) => {
            const badge = m.unpaid > 0
              ? (m.phase === "DUE_SOON"
                ? `<span style="color:#b45309;font-weight:700;">🕒 납부 예정 ${fmtWon(m.unpaid)}</span>`
                : `<span style="color:#b91c1c;font-weight:700;">미납 ${fmtWon(m.unpaid)}</span>`)
              : `<span style="color:#047857;font-weight:700;">✅ 완납 (${fmtWon(m.paid || m.due)})</span>`;
            return `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;font-size:13px;border-bottom:1px solid var(--border);"><span><strong>${E(shortYm(m.ym))}</strong></span><span>${badge}</span></div>`;
          }).join("")}
        </div>`
      : "";

    const body = openModal(`✅ ${E(rn)}호 ${E(who)} · 수납 완료`, `
      <div style="font-size:13.5px;line-height:1.6;color:#1e293b;">
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;margin-bottom:8px;">
          <div style="font-size:15px;font-weight:800;">💰 ${fmtWon(pay.total_amount || 0)} 수납 반영</div>
          <div style="font-size:12.5px;margin-top:2px;">입금일 ${E(dotDate(pay.paid_date || ""))}${pay.billing_month ? ` · 귀속월 ${E(shortYm(pay.billing_month))}` : ""}${note ? `<br>${E(note.replace(/^\s*—\s*/, ""))}` : ""}</div>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:${stBg};border:1px solid ${stBorder};color:${stColor};font-weight:800;font-size:14px;">
          ${stText}
        </div>
        ${recentHtml}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;">
          <button type="button" id="btnSmsResFull" class="bass-btn" style="min-height:42px;font-size:13px;">📋 전체 수납내역</button>
          <button type="button" id="btnSmsResReceipt" class="bass-btn" style="min-height:42px;font-size:13px;">📨 영수 문자</button>
        </div>
        <button type="button" id="btnSmsResClose" class="bass-btn bass-btn--primary" style="width:100%;min-height:46px;margin-top:8px;font-weight:800;">닫기</button>
      </div>`);
    const box = body.closest(".r3-modal__box");
    if (box) box.style.maxWidth = "440px";
    body.querySelector("#btnSmsResClose").addEventListener("click", closeModal);
    body.querySelector("#btnSmsResFull").addEventListener("click", () => openRoomModal(rn));
    body.querySelector("#btnSmsResReceipt").addEventListener("click", () => sendReceiptSms(rn, pay, remain));
  }

  // 호실 수납 창: 호실 단추·이체 확인 알림·문자 수납 결과를 누르면 그 호실의 계약 요약 + 수납내역이 창으로 열린다
  function openRoomModal(no) {
    S.selRoomNo = String(no);
    const r = roomOf(S.selRoomNo);
    const who = r && r.is_occupied && r.contract ? ` ${r.contract.tenant_name || ""}` : " 공실";
    const body = openModal(`🏠 ${Bass.escapeHtml(S.selRoomNo)}호${Bass.escapeHtml(who)}`, '<div id="roomPanel"></div><button type="button" id="roomModalClose" class="bass-btn" style="width:100%;min-height:48px;margin-top:12px;font-weight:800;">닫기</button>');
    const box = body.closest(".r3-modal__box");
    if (box) {
      box.classList.add("r3-modal__box--wide");
      const xb = box.querySelector(".r3-modal__x");
      if (xb) {
        xb.textContent = "✕ 닫기";
        const menuBtn = document.createElement("button");
        menuBtn.type = "button";
        menuBtn.id = "roomModalMenuBtn";
        menuBtn.className = "bass-btn bass-btn--sm";
        menuBtn.style.cssText = "margin-left:auto;margin-right:6px;min-height:38px;padding:4px 12px;font-weight:800;";
        menuBtn.textContent = "⋮ 메뉴";
        menuBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openRoomContextMenu(S.selRoomNo, menuBtn);
        });
        xb.parentNode.insertBefore(menuBtn, xb);
      }
    }
    body.querySelector("#roomModalClose").addEventListener("click", closeModal);
    renderRoomPanel();
    return body;
  }

  function renderRoomPanel() {
    const box = document.getElementById("roomPanel");
    const r = roomOf(S.selRoomNo);
    if (!box) return;
    if (!r) { box.innerHTML = ""; return; }
    const ct = r.contract;
    const lg = r.ledger;
    if (!(r.is_occupied && lg && ct)) {
      box.innerHTML = `<div class="room-card">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div><strong style="font-size:17px;">${Bass.escapeHtml(r.room_no)}호</strong> <span class="bass-badge ${r.is_published ? "bass-badge--info" : "bass-badge--warn"}">${r.is_published ? "공실 · 매물 공개중" : "공실 · 비공개"}</span></div>
        </div>
        <div class="bass-muted" style="font-size:13px;margin-top:6px;">보증금 ${fmtWon(r.deposit)} · 월세 ${fmtWon(r.monthly_rent)} · 관리비 ${fmtWon(r.maintenance_fee)}</div>
        <div class="bass-muted" style="font-size:12px;margin-top:6px;">매물 공개·홍보글·등기부·계약 등록은 상단 <strong>⋮ 메뉴</strong>에서 이용할 수 있습니다.</div>
      </div>`;
      return;
    }
    const ew = r.expiry_window;
    const ec = r.expiry_check;
    const inWindow = Boolean(ew && ew.in_6_to_2_months_window);
    const need = inWindow && !ec;
    const n = unpaidCount(r);
    const bs = r.billing_schedule;
    box.innerHTML = `<div class="room-card r3-zone r3-zone--room" style="${need ? "border-color:var(--warn);" : ""}">
      <div class="rc-info">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
          <span class="rc-unpaid ${n > 0 ? "is-late" : ""}">${n > 0 ? `미납:${n}` : (dueSoonOf(r) > 0 ? `<span class="bass-badge bass-badge--warn" style="font-size:12px;">🕒 납부 예정 ${fmtWon(dueSoonOf(r))}</span>` : "완납")}</span>
          ${n > 0 ? '<button class="bass-btn bass-btn--sm" data-act="unpaidmsg" type="button" style="min-height:36px;border-color:hsla(356,75%,62%,.4);">📨 미납 안내 문자</button>' : ""}
        </div>
        보증금 ${fmtWon(ct.deposit)} · 월세 ${fmtWon(ct.monthly_rent)} · 관리비 ${fmtWon(ct.maintenance_fee)}<br>
        만기일 ${Bass.escapeHtml(dotDate(ct.expiry_date))}${lg.days_to_expiry != null ? ` (D-${lg.days_to_expiry})` : ""}${bs ? ` · 납부일 매월 ${bs.payment_day}일` : ""}${ec ? ` · ${Bass.escapeHtml(expiryStatusLabel(ec))}` : ""}
      </div></div>
      ${reservationCardHtml(r)}
      <div id="payInline" class="room-card r3-zone r3-zone--pay" style="margin-top:10px;"></div>
      <details id="roomHistBox" class="room-card" style="margin-top:10px;">
        <summary style="cursor:pointer;font-weight:800;font-size:13px;">📜 이 호실 기간별 계약 · 수납 이력 (연속 타임라인)</summary>
        <div id="roomHistBody" class="bass-muted" style="font-size:12.5px;margin-top:8px;">불러오는 중...</div>
      </details>`;
    const histBox = box.querySelector("#roomHistBox");
    if (histBox) {
      histBox.addEventListener("toggle", () => {
        if (!histBox.open || histBox.dataset.loaded) return;
        histBox.dataset.loaded = "1";
        Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/history`).then((res) => {
          const list = res.history || [];
          const stLabel = { ACTIVE: "입주중", SCHEDULED: "입주예약", ENDED: "전출종료" };
          const bodyEl = box.querySelector("#roomHistBody");
          if (!bodyEl) return;
          bodyEl.innerHTML = list.length
            ? list.map((h, i) => `
              <div style="padding:7px 0;border-bottom:1px solid var(--border);line-height:1.55;color:var(--text);">
                <strong>${i + 1}기 · ${Bass.escapeHtml(h.tenant_name)}</strong>
                <span class="bass-badge ${h.status === "ACTIVE" ? "bass-badge--ok" : (h.status === "SCHEDULED" ? "bass-badge--info" : "")}" style="margin-left:4px;font-size:12px;">${stLabel[h.status] || Bass.escapeHtml(h.status)}</span><br>
                기간 ${Bass.escapeHtml(h.move_in_date)} ~ ${Bass.escapeHtml(h.ended_at || h.expiry_date)} · 보증금 ${fmtWon(h.deposit)} · 월세 ${fmtWon(h.monthly_rent)}<br>
                수납 <strong>${h.pay_count}건 · 총 ${fmtWon(h.total_paid)}</strong>${h.first_ym ? ` (${Bass.escapeHtml(h.first_ym)} ~ ${Bass.escapeHtml(h.last_ym)})` : ""}
              </div>`).join("")
            : "기록된 계약·수납 이력이 없습니다.";
        }).catch(() => {
          const bodyEl = box.querySelector("#roomHistBody");
          if (bodyEl) bodyEl.textContent = "이력을 불러오지 못했습니다.";
        });
      });
    }
    const cancelBtn = box.querySelector("#btnCancelReserve");
    if (cancelBtn) cancelBtn.addEventListener("click", function () {
      const isRen = Boolean(r.reservation && r.reservation.kind === "RENEWAL");
      const why = window.prompt(isRen
        ? `${r.room_no}호 연장 재계약 예약(${(r.reservation && r.reservation.tenant_name) || ""}님)을 취소합니다. 취소 사유를 적어 주세요(선택).\n취소해도 만기까지는 현재 계약 조건이 그대로 적용됩니다.`
        : `${r.room_no}호 예약 계약(${(r.reservation && r.reservation.tenant_name) || ""}님)을 취소합니다. 취소 사유를 적어 주세요(선택).\n취소하면 이 호실은 전출 예정 사전 매물로 다시 공개됩니다.`, "");
      if (why === null) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/reservation/cancel`, { method: "POST", body: { reason: why } });
        Bass.updateAppAlert("success", res.message, res.hint || "");
        await L.refresh();
      });
    });
    const unpaidBtn = box.querySelector('[data-act="unpaidmsg"]');
    if (unpaidBtn) {
      unpaidBtn.addEventListener("click", () => {
        const rm = roomOf(r.room_no);
        if (!rm || !rm.ledger) return;
        copyAndSms(unpaidText(rm), (rm.contract && rm.contract.tenant_phone) || (rm.tenant && rm.tenant.phone) || "");
      });
    }
    renderPayInline(r.room_no);
  }

  let _ctxCleanup = null;

  function closeRoomContextMenu() {
    if (_ctxCleanup) {
      const fn = _ctxCleanup;
      _ctxCleanup = null;
      fn();
    }
    document.querySelectorAll(".rl-ctx-menu, .rl-ctx-backdrop").forEach((el) => el.remove());
    document.querySelectorAll(".rl-more[aria-expanded='true']").forEach((el) => el.setAttribute("aria-expanded", "false"));
  }

  function smartContractHrefForRoom(r) {
    const live = ((S.dash && S.dash.cosign_sessions) || []).find((s) =>
      s.room_no === r.room_no && (s.status === "IN_PROGRESS" || s.status === "PAUSED")
    );
    if (live && live.id) {
      return `/rent3_contract/?session=${encodeURIComponent(live.id)}&role=lessor`;
    }
    return `/rent3_contract/?role=lessor&call_branch=${encodeURIComponent(S.currentBranch)}&call_room=${encodeURIComponent(r.room_no)}`;
  }

  function openRoomContextMenu(no, anchorEl, clientPoint) {
    const wasSame = anchorEl && anchorEl.getAttribute("aria-expanded") === "true";
    closeRoomContextMenu();
    if (wasSame) return;

    const r = roomOf(String(no));
    if (!r) return;
    const E = Bass.escapeHtml;
    const isOcc = Boolean(r.is_occupied && r.contract);
    const ct = r.contract || {};
    const who = isOcc ? (ct.tenant_name || "") : "공실";
    const nUnpaid = isOcc ? unpaidCount(r) : 0;
    const needExpiry = Boolean(isOcc && r.expiry_window && r.expiry_window.in_6_to_2_months_window && !r.expiry_check);
    const liveSess = ((S.dash && S.dash.cosign_sessions) || []).find((s) =>
      s.room_no === r.room_no && (s.status === "IN_PROGRESS" || s.status === "PAUSED")
    );
    const ri = r.registry_info || {};
    const regRegistered = Boolean(r.registry_checked);
    const regFromBalance = ri.source === "tenant_balance";
    const regBadge = !regRegistered
      ? (ri.status === "pending" ? "확정 대기" : "미등록")
      : (regFromBalance ? "잔금 최신" : (ri.verified_at ? ri.verified_at.slice(5) : "등재됨"));
    const bi = r.building_ledger_info || {};
    const bldRegistered = Boolean(r.building_ledger_checked);
    const bldBadge = bi.is_violating_building
      ? "위반 주의"
      : (!bldRegistered
        ? (bi.status === "pending" ? "확정 대기" : "미등록")
        : (bi.verified_at ? bi.verified_at.slice(5) : "등재됨"));
    const bldWarn = !bldRegistered || Boolean(bi.is_violating_building);
    const carNo = (r.tenant && r.tenant.car_number) ? String(r.tenant.car_number).trim() : "";

    const liveRen = liveSess && liveSess.mode === "RENEWAL" ? liveSess : null;
    const liveNew = liveSess && liveSess.mode !== "RENEWAL" ? liveSess : null;
    const items = [];
    if (isOcc) {
      items.push({ key: "ledger", label: "💰 수납내역" });
      if (!VIA_PIN) {
        items.push({ key: "contract", label: "📄 계약내용" });
        items.push({ key: "expiry", label: "⚖️ 만기통보", badge: needExpiry ? "통보 필요" : "" });
        items.push({ key: "moveout", label: "📦 전출정산" });
        items.push({ key: "listing", label: "🏷️ 매물등록 · PDF", badge: r.is_published ? "공개중" : "", badgeCls: "bass-badge--ok" });
        items.push({ key: "renewal", label: liveRen ? "⚡ 연장 계약방 입장" : "🤝 연장 계약", badge: liveRen ? "진행 중" : "", badgeCls: "bass-badge--info" });
        if (r.pre_moveout_notice || liveNew) {
          items.push({ key: "smartcontract", label: liveNew ? "⚡ 신규 계약방 입장" : "📋 가계약 · 방문 승인", badge: liveNew ? "진행 중" : "가계약 확인", badgeCls: "bass-badge--info" });
        }
      }
      items.push({ key: "chat", label: "💬 임차인과 채팅" });
      if (!VIA_PIN) {
        items.push({ sep: true });
        items.push({ key: "registry", label: "📜 등기부등본 등재", pink: !regRegistered, badge: regBadge, badgeCls: !regRegistered ? "rl-ctx-badge--pink" : "bass-badge--ok" });
        items.push({ key: "building_ledger", label: "🏢 건축물대장 등재", pink: bldWarn, badge: bldBadge, badgeCls: bldWarn ? "rl-ctx-badge--pink" : "bass-badge--ok" });
        items.push({ key: "doorlock", label: "🔑 도어락 · 주차", badge: carNo, badgeCls: "bass-badge--info" });
        items.push({ key: "invite", label: "📲 입주안내 카드" });
        if (nUnpaid > 0) items.push({ key: "unpaidmsg", label: "📨 미납 안내 문자", badge: `미납 ${nUnpaid}` });
        if (r.pre_moveout_notice) items.push({ key: "promo", label: "📢 홍보글 복사" });
        items.push({ key: "broker", label: "📸 중개계약서 사진 등록" });
      }
    } else {
      items.push({ key: "ledger", label: "🏠 호실 상세 · 매물 상태" });
      if (!VIA_PIN) {
        items.push({ key: "listing", label: "🏷️ 매물등록 · PDF", badge: r.is_published ? "공개중" : "", badgeCls: "bass-badge--ok" });
        items.push({ key: "smartcontract", label: liveNew ? "⚡ 신규 계약방 입장" : "📋 가계약 · 방문 승인", badge: liveNew ? "진행 중" : "가계약 확인", badgeCls: "bass-badge--info" });
        items.push({ key: "registry", label: "📜 등기부등본 등재", pink: !regRegistered, badge: regBadge, badgeCls: !regRegistered ? "rl-ctx-badge--pink" : "bass-badge--ok" });
        items.push({ key: "building_ledger", label: "🏢 건축물대장 등재", pink: bldWarn, badge: bldBadge, badgeCls: bldWarn ? "rl-ctx-badge--pink" : "bass-badge--ok" });
        items.push({ key: "doorlock", label: "🔑 도어락 · 주차" });
        items.push({ key: "pubtoggle", label: r.is_published ? "🙈 매물 비공개 전환" : "👁️ 직거래 매물 공개" });
        items.push({ key: "promo", label: "📢 홍보글 복사" });
        items.push({ key: "broker", label: "📸 중개계약 사진등록" });
      }
    }

    const backdrop = document.createElement("div");
    backdrop.className = "rl-ctx-backdrop";
    backdrop.style.zIndex = "1050";
    const menu = document.createElement("div");
    menu.className = "rl-ctx-menu";
    menu.style.zIndex = "1060";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", `${r.room_no}호 빠른 메뉴`);
    menu.innerHTML = `
      <div class="rl-ctx-head">
        <span>🏠 ${E(r.room_no)}호 ${E(who)}</span>
        <span style="display:inline-flex;align-items:center;gap:6px;">
          <span class="bass-badge ${isOcc ? (nUnpaid > 0 ? "bass-badge--err" : "bass-badge--ok") : "bass-badge--warn"}" style="font-size:12px;">${isOcc ? (nUnpaid > 0 ? `미납 ${nUnpaid}` : (dueSoonOf(r) > 0 ? "대기" : "완납")) : "공실"}</span>
          <button type="button" class="rl-ctx-close" aria-label="닫기" style="border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:2px 8px;font-size:12px;font-weight:800;cursor:pointer;">✕ 닫기</button>
        </span>
      </div>
      ${items.map((it) => it.sep
        ? '<div class="rl-ctx-sep" role="separator"></div>'
        : `<button type="button" class="rl-ctx-item ${it.danger ? "rl-ctx-item--danger" : ""} ${it.pink ? "rl-ctx-item--pink" : ""}" role="menuitem" data-rmact="${E(it.key)}">
            <span>${E(it.label)}</span>
            ${it.badge ? `<span class="bass-badge ${it.badgeCls || "bass-badge--warn"}" style="font-size:12px;">${E(it.badge)}</span>` : ""}
          </button>`).join("")}
      <div class="rl-ctx-sep" role="separator"></div>
      <button type="button" class="rl-ctx-item rl-ctx-close" style="justify-content:center;font-weight:800;color:#475569;">✕ 닫기</button>
      ${VIA_PIN ? '<div class="bass-muted" style="font-size:12px;padding:6px 10px 4px;">※ 계약·만기·설정은 아이디 로그인 후 이용할 수 있습니다.</div>' : ""}`;

    document.body.appendChild(backdrop);
    document.body.appendChild(menu);
    if (anchorEl) anchorEl.setAttribute("aria-expanded", "true");

    // 위치 계산: 모바일·데스크톱 모두 화면 밖으로 잘리지 않게 자동 상하/좌우 보정
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 236;
    const mh = menu.offsetHeight || 280;
    const bottomReserve = 68;
    let left, top;
    if (clientPoint) {
      left = clientPoint.x;
      top = clientPoint.y;
    } else if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      left = rect.right - mw;
      top = rect.bottom + 4;
      if (top + mh > vh - bottomReserve && rect.top - mh - 4 >= 8) {
        top = rect.top - mh - 4;
      }
    } else {
      left = (vw - mw) / 2;
      top = 120;
    }
    left = Math.max(10, Math.min(left, vw - mw - 10));
    top = Math.max(10, Math.min(top, vh - mh - bottomReserve));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    const onKey = (ev) => { if (ev.key === "Escape") closeRoomContextMenu(); };
    const onResize = () => closeRoomContextMenu();
    backdrop.addEventListener("click", closeRoomContextMenu);
    menu.querySelectorAll(".rl-ctx-close").forEach((b) => b.addEventListener("click", (ev) => { ev.stopPropagation(); closeRoomContextMenu(); }));
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    _ctxCleanup = () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };

    const runAction = (key) => {
      closeRoomContextMenu();
      S.selRoomNo = String(r.room_no);
      if (key === "ledger") { S.payFlash = null; openRoomModal(r.room_no); }
      else if (key === "contract") L.showContractModal(r.room_no);
      else if (key === "expiry") L.showExpiryModal(r.room_no);
      else if (key === "moveout") L.showMoveOutModal(r.room_no);
      else if (key === "renewal") L.showRenewalContractModal(r.room_no);
      else if (key === "smartcontract") L.showSmartContractModal(r.room_no);
      else if (key === "chat") {
        if (window.R3ChatHub) R3ChatHub.open({ tid: `room:${S.currentBranch}:${r.room_no}` });
        else { S.msgRoom = r.room_no; L.switchTab("messages"); }
      }
      else if (key === "registry") L.openRoomRegistryModal(r.room_no);
      else if (key === "building_ledger") L.openRoomBuildingLedgerModal(r.room_no);
      else if (key === "doorlock") L.openRoomDoorlockParkingModal(r.room_no);
      else if (key === "invite") L.showInviteModal(r.room_no);
      else if (key === "lostphone") L.revokeShortcuts(r.room_no);
      else if (key === "unpaidmsg") {
        const rm = roomOf(r.room_no);
        if (!rm || !rm.ledger) return;
        copyAndSms(unpaidText(rm), (rm.contract && rm.contract.tenant_phone) || (rm.tenant && rm.tenant.phone) || "");
      }
      else if (key === "promo") L.showPromoModal(r.id, r.room_no);
      else if (key === "listing") { S.listingTargetRoomNo = r.room_no; L.switchTab("rooms"); }
      else if (key === "broker") { S.brokerTargetRoomNo = r.room_no; L.switchTab("broker"); }
      else if (key === "pubtoggle") {
        if (!r.is_published) {
          const hasReg = Boolean(r.registry_checked && r.registry_info);
          if (!hasReg) {
            Bass.updateAppAlert("warning", "등기부등본이 미등재 상태입니다. 먼저 호실 등기부등본을 등재하고 매물등록에서 현황 일치·책임 확인을 완료해 주세요.");
            L.openRoomRegistryModal(r.room_no);
            return;
          }
          Bass.updateAppAlert("info", "매물 공개 전 등기부등본 현황 일치·책임 확인 체크를 완료한 뒤 등록해 주세요.");
          S.listingTargetRoomNo = r.room_no;
          L.switchTab("rooms");
          return;
        }
        Bass.withLock(null, async () => {
          const res = await Bass.api(APP_ID, `/rooms/${encodeURIComponent(r.id)}/publish`, { method: "POST", body: { is_published: false } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        }).catch(Bass.showError);
      }
    };

    menu.querySelectorAll("[data-rmact]").forEach((btn) => {
      btn.addEventListener("click", () => runAction(btn.dataset.rmact));
    });
  }

  function renderLedgerTab() {
    closeRoomContextMenu();
    const rooms = S.dash.rooms || [];
    const roomState = (x) => {
      if (!(x.is_occupied && x.contract)) return { cls: "vacant", label: "공실" };
      const n = unpaidCount(x);
      if (n > 0) return { cls: "late", label: `미납 ${n}` };
      if (dueSoonOf(x) > 0) return { cls: "wait", label: "대기" };
      return { cls: "ok", label: "완납" };
    };
    const roomRow = (x) => {
      const st = roomState(x);
      const day = x.billing_schedule && x.billing_schedule.payment_day;
      const who = x.is_occupied && x.contract ? ` ${x.contract.tenant_name || ""}` : "";
      const rn = Bass.escapeHtml(x.room_no);
      return `<div class="rl-wrap rl-wrap--${st.cls}" data-room="${rn}">
        <button type="button" class="bass-btn rl-row rl-row--${st.cls}" data-room="${rn}" aria-label="${rn}호${Bass.escapeHtml(who)} ${Bass.escapeHtml(st.label)}${day ? ` 매월 ${day}일` : ""}">
          <span class="rl-no">${rn}<small>호</small></span>
          <span class="rl-who">${Bass.escapeHtml((who || " 공실").trim())}</span>
          <span class="rl-st">${Bass.escapeHtml(st.label)}</span>
          <span class="rl-day">${day ? `${day}일` : "-"}</span>
        </button>
        <button type="button" class="rl-more" data-room="${rn}" aria-label="${rn}호 빠른 메뉴" aria-haspopup="menu" aria-expanded="false">⋯</button>
      </div>`;
    };
    const conn = S.dash.connect_requests || [];
    const incomingCalls = ((S.dash && S.dash.cosign_sessions) || []).filter((s) =>
      s.status === "IN_PROGRESS" && s.call_status === "CALLING" && s.initiated_by_role === "tenant"
    );
    const incomingCallsHtml = incomingCalls.length ? `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:12px;border:2px solid var(--primary,#2563eb);background:rgba(37,99,235,.07);">
        <div style="font-weight:800;font-size:14px;color:#1e3a8a;margin-bottom:6px;">💬 예비 임차인 1:1 방문 협의 · 스마트 계약 요청 ${incomingCalls.length}건</div>
        ${incomingCalls.map((s) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--border);font-size:13px;line-height:1.5;">
            <div>
              <strong>${Bass.escapeHtml(s.room_no)}호 ${Bass.escapeHtml((s.terms && s.terms.tenant_name) || "예비 임차인")}님</strong>
              <div class="bass-muted" style="font-size:12.5px;">채팅으로 방문 일정을 협의한 뒤, 현장에서 대면하면 스마트 계약을 개시할 수 있습니다.</div>
            </div>
            <a class="bass-btn bass-btn--sm bass-btn--primary" href="/rent3_contract/?session=${encodeURIComponent(s.id)}&role=lessor&chat=1" style="min-height:42px;display:inline-flex;align-items:center;white-space:nowrap;">💬 채팅 개시 · 확인 →</a>
          </div>
        `).join("")}
      </div>` : "";
    const resumableSessions = ((S.dash && S.dash.cosign_sessions) || []).filter((s) =>
      s.status === "PAUSED" || (s.status === "IN_PROGRESS" && !(s.call_status === "CALLING" && s.initiated_by_role === "tenant"))
    );
    const resumableSessionsHtml = resumableSessions.length ? `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:12px;border:2px solid #d97706;background:#fffbeb;">
        <div style="font-weight:800;font-size:14px;color:#92400e;margin-bottom:6px;">⏸️ 중단·진행 중인 스마트 계약 ${resumableSessions.length}건</div>
        ${resumableSessions.map((s) => {
          const tName = (s.terms && s.terms.tenant_name) || "임차인";
          const modeLabel = s.mode === "RENEWAL" ? "연장 재계약" : "신규 계약";
          const stBadge = s.status === "PAUSED" ? "⏸️ 보류·중단됨" : `⏳ Step ${Number(s.current_step || 1)} 진행 중`;
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-top:1px solid rgba(217,119,6,.25);font-size:13px;line-height:1.5;">
              <div>
                <strong>${Bass.escapeHtml(s.room_no)}호 · ${Bass.escapeHtml(tName)}님</strong>
                <span class="bass-badge ${s.status === "PAUSED" ? "bass-badge--warn" : "bass-badge--info"}" style="margin-left:4px;">${Bass.escapeHtml(stBadge)}</span>
                <div class="bass-muted" style="font-size:12.5px;">${Bass.escapeHtml(modeLabel)} · 중단된 단계부터 바로 이어서 진행할 수 있습니다.</div>
              </div>
              <a class="bass-btn bass-btn--sm bass-btn--primary" href="/rent3_contract/?session=${encodeURIComponent(s.id)}&role=lessor" style="min-height:42px;display:inline-flex;align-items:center;white-space:nowrap;">▶ 계약 이어하기 →</a>
            </div>`;
        }).join("")}
      </div>` : "";
    const renthomeReports = (S.dash && S.dash.renthome_reports) || [];
    const renthomeHtml = renthomeReports.length ? `
      <div class="bass-card" id="renthomeAlertCard" style="padding:10px 12px;margin-bottom:12px;border:2px solid #dc2626;background:#fef2f2;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="font-weight:800;font-size:14px;color:#991b1b;">🏛️ 렌트홈(지자체) 3개월 내 계약 신고 필요 ${renthomeReports.length}건</div>
          <span class="bass-muted" style="font-size:12px;">지연 신고 시 과태료 주의</span>
        </div>
        ${renthomeReports.map((r) => {
          const badgeCls = (r.urgency === "OVERDUE" || r.urgency === "D1") ? "bass-badge--err" : (r.urgency === "D7" ? "bass-badge--warn" : "bass-badge--info");
          return `
            <div data-rh-cid="${Bass.escapeHtml(r.contract_id)}" style="padding:8px 0;border-top:1px solid rgba(220,38,38,.2);font-size:13px;line-height:1.55;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                <span><strong>${Bass.escapeHtml(r.room_no)}호 ${Bass.escapeHtml(r.tenant_name || "")}님</strong> · ${Bass.escapeHtml(r.contract_kind || "계약")}</span>
                <span class="bass-badge ${badgeCls}" style="font-size:12px;">${Bass.escapeHtml(r.dday_label || "")}</span>
              </div>
              <div class="bass-muted" style="font-size:12px;margin-bottom:6px;">
                체결일 ${Bass.escapeHtml(r.contract_date || "-")} · 마감 <strong style="color:#991b1b;">${Bass.escapeHtml(r.due_date || "-")}</strong> · 보 ${fmtWon(r.deposit)} / 월 ${fmtWon(r.monthly_rent)}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="bass-btn bass-btn--sm btn-rh-copy" data-cid="${Bass.escapeHtml(r.contract_id)}" style="min-height:38px;">📋 신고 내용 복사</button>
                <a class="bass-btn bass-btn--sm" href="${Bass.escapeHtml(r.renthome_url || "https://www.renthome.go.kr")}" target="_blank" rel="noopener" style="min-height:38px;display:inline-flex;align-items:center;text-decoration:none;">🏛️ 렌트홈 열기 ↗</a>
                <button type="button" class="bass-btn bass-btn--sm bass-btn--primary btn-rh-done" data-cid="${Bass.escapeHtml(r.contract_id)}" data-room="${Bass.escapeHtml(r.room_no)}" style="min-height:38px;">✅ 신고 완료</button>
              </div>
            </div>`;
        }).join("")}
      </div>` : "";
    const regInfo = registeredBlocks();
    const regBannerHtml = regInfo.regNeed ? `
      <button type="button" id="btnRegBanner" class="bass-btn" style="width:100%;margin-bottom:12px;min-height:44px;border:2px solid #dc2626;background:#fef2f2;color:#991b1b;font-weight:800;">🛡️ 등록 임대주택 조치 필요 ${regInfo.regNeed}건 · 눌러서 처리 (퀵 메뉴 ▸ 등록 임대주택 계약 관리)</button>` : "";
    const listingAlerts = S.dash.listing_alerts || [];
    const listingAlertsHtml = listingAlerts.length ? `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:12px;border-left:4px solid var(--primary,#2563eb);background:rgba(37,99,235,.06);">
        <div style="font-weight:800;font-size:14px;margin-bottom:6px;">📄 매물 등록(표준 임대조건 PDF 작성) 알림 ${listingAlerts.length}건</div>
        ${listingAlerts.map((a) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--border);font-size:13px;line-height:1.5;">
            <div><strong>${Bass.escapeHtml(a.title || `${a.room_no}호 매물 등록 필요`)}</strong><div class="bass-muted" style="font-size:12.5px;">${Bass.escapeHtml(a.detail || "")}</div></div>
            <button type="button" class="bass-btn bass-btn--sm bass-btn--primary btn-go-listing-pdf" data-room="${Bass.escapeHtml(a.room_no)}" style="min-height:40px;white-space:nowrap;">📄 PDF 작성 · 매물 등록 →</button>
          </div>
        `).join("")}
      </div>` : "";
    const coAlerts = (S.dash.checkouts || []).filter((x) => ["DISPUTED", "REQUESTED", "AGREED"].includes(x.status));
    const coHtml = coAlerts.length ? `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:12px;border-color:var(--warn);">
        <div style="font-weight:800;font-size:14px;margin-bottom:4px;">🚪 퇴실 정산 확인 필요 ${coAlerts.length}건</div>
        ${coAlerts.map((x) => `<div style="font-size:13px;line-height:1.6;">${Bass.escapeHtml(x.room_no)}호 ${Bass.escapeHtml(x.tenant_name || "")} — ${x.status === "DISPUTED" ? `<strong>⚠️ 정산 이의/미수취 확인 필요</strong>: ${Bass.escapeHtml(x.dispute_note || "")}` : x.status === "AGREED" ? "✍️ 동의 완료 — 송금 후 표시하세요" : "🚪 퇴실 신청 — 정산서를 보내세요"} <button type="button" class="bass-btn bass-btn--sm co-open" data-room="${Bass.escapeHtml(x.room_no)}" style="min-height:40px;">열기</button> <button type="button" class="bass-btn bass-btn--sm btn-go-listing-pdf" data-room="${Bass.escapeHtml(x.room_no)}" style="min-height:40px;">📄 PDF · 매물 등록</button></div>`).join("")}
      </div>` : "";
    const connHtml = conn.length ? `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:12px;border-color:var(--warn);">
        <div style="font-weight:800;font-size:14px;margin-bottom:4px;">🔗 내 페이지 연결 요청 ${conn.length}건</div>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.5;margin-bottom:8px;">임차인의 <strong>장부 휴대폰으로 전화</strong>해, 임차인 화면에 보이는 <strong>4자리 확인번호</strong>를 들은 뒤 입력하세요. 임차인이 요청한 적이 없다고 하면 거절하세요.</div>
        ${conn.map((n) => `<div data-conn="${Bass.escapeHtml(n.id)}" style="padding:8px 0;border-top:1px solid var(--border);">
          <div style="font-size:14px;margin-bottom:6px;"><strong>${Bass.escapeHtml(n.room_no)}호 ${Bass.escapeHtml(n.tenant_name)}</strong> · <a href="tel:${Bass.escapeHtml(n.tenant_phone)}">📞 ${Bass.escapeHtml(n.tenant_phone)}</a></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;"><input class="bass-input cn-code" inputmode="numeric" maxlength="4" placeholder="확인번호 4자리" aria-label="확인번호" style="width:140px;min-height:44px;">
          <button class="bass-btn bass-btn--sm bass-btn--primary cn-ok" type="button" style="min-height:44px;">✅ 승인</button>
          <button class="bass-btn bass-btn--sm cn-no" type="button" style="min-height:44px;">거절</button></div></div>`).join("")}
      </div>` : "";
    const pend = S.dash.transfer_notices || [];
    const pendHtml = pend.length ? `
      <div class="bass-card r3-zone r3-zone--notice" style="padding:10px 12px;margin-bottom:12px;">
        <div style="font-weight:800;font-size:14px;margin-bottom:6px;">📨 이체 확인 요청 ${pend.length}건</div>
        ${pend.map((n) => `<button type="button" class="bass-btn todo-row" data-room="${Bass.escapeHtml(n.room_no)}" style="width:100%;min-height:48px;text-align:left;margin-bottom:6px;border-color:var(--warn);">${Bass.escapeHtml(n.room_no)}호 ${Bass.escapeHtml(n.tenant_name)} · ${fmtWon(n.amount)} 이체했다고 알림 → 확인하기</button>`).join("")}
      </div>` : "";
    const E = Bass.escapeHtml;
    const bName = (S.dash && S.dash.building && S.dash.building.building_name) || S.currentBranch || "내 건물";
    let lateCnt = 0, waitCnt = 0, vacCnt = 0;
    rooms.forEach((x) => {
      const c = roomState(x).cls;
      if (c === "late") lateCnt += 1;
      else if (c === "wait") waitCnt += 1;
      else if (c === "vacant") vacCnt += 1;
    });
    const statParts = [`총 ${rooms.length}실`];
    if (lateCnt) statParts.push(`미납 ${lateCnt}`);
    if (waitCnt) statParts.push(`대기 ${waitCnt}`);
    if (vacCnt) statParts.push(`공실 ${vacCnt}`);
    const isDemo = S.currentBranch === "demo" || String(S.currentBranch || "").startsWith("demo_");
    const isRoomsOpen = Boolean(S.roomsExpanded);
    const unpaidOnly = Boolean(S.ledgerUnpaidOnly) && lateCnt > 0;
    const shownRooms = unpaidOnly ? rooms.filter((x) => roomState(x).cls === "late") : rooms;

    const nowMo = Number((S.dash.today || "").slice(5, 7)) || (new Date().getMonth() + 1);
    const taxSeason = (nowMo === 1 || nowMo === 7)
      ? { label: "부가세 신고월", accent: true }
      : (nowMo === 2 ? { label: "면세·정산월", accent: true }
        : ((nowMo === 3 || nowMo === 5) ? { label: "결산·신고월", accent: true } : { label: "세무사 전달", accent: false }));
    const cachedOutlays = (S.taxCache && S.taxCache.d && Array.isArray(S.taxCache.d.outlays)) ? S.taxCache.d.outlays : null;
    const missingEvCnt = cachedOutlays ? cachedOutlays.filter((o) => !(o.receipt_files && o.receipt_files.length)).length : null;
    const expOn = !L.modOn || L.modOn("expenses_ai");
    const routineCols = expOn ? 3 : 2;
    const routineBarHtml = !VIA_PIN ? `
      <section id="monthlyRoutineBar" class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:linear-gradient(180deg,#f8fafc,#ffffff);border:1.5px solid #cbd5e1;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;">
          <strong style="font-size:13.5px;">✅ 이번 달 경리 할 일 (${nowMo}월)</strong>
          <span class="bass-muted" style="font-size:12px;">순서대로 확인하면 끝</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(${routineCols},minmax(0,1fr));gap:6px;">
          <button type="button" id="btnRoutineUnpaid" class="bass-btn" style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 10px;min-height:54px;text-align:left;${lateCnt > 0 ? "border:1.5px solid var(--err,#dc2626);background:#fef2f2;" : "border:1.5px solid #bbf7d0;background:#f0fdf4;"}">
            <span style="font-size:12px;font-weight:700;color:#475569;">① 수납 확인</span>
            <strong style="font-size:13.5px;color:${lateCnt > 0 ? "var(--err,#dc2626)" : "var(--ok,#15803d)"};">${lateCnt > 0 ? `미납 ${lateCnt}건` : "미납 0건 ✓"}</strong>
          </button>
          ${expOn ? `<button type="button" id="btnRoutineExpense" class="bass-btn" style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 10px;min-height:54px;text-align:left;border:1.5px solid ${missingEvCnt ? "#f59e0b" : "#bfdbfe"};background:${missingEvCnt ? "#fffbeb" : "#eff6ff"};">
            <span style="font-size:12px;font-weight:700;color:#475569;">② 지출·증빙</span>
            <strong style="font-size:13.5px;color:${missingEvCnt ? "#b45309" : "#1d4ed8"};">${missingEvCnt ? `증빙 누락 ${missingEvCnt}건` : "영수증·카드 입력"}</strong>
          </button>` : ""}
          <button type="button" id="btnRoutineTax" class="bass-btn" style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 10px;min-height:54px;text-align:left;border:1.5px solid ${taxSeason.accent ? "#2563eb" : "#e2e8f0"};background:${taxSeason.accent ? "#eff6ff" : "#fff"};">
            <span style="font-size:12px;font-weight:700;color:#475569;">③ 세무 자료</span>
            <strong style="font-size:13.5px;color:${taxSeason.accent ? "#1d4ed8" : "#334155"};">${E(taxSeason.label)} →</strong>
          </button>
        </div>
      </section>` : "";

    const showSmsZone = !L.modOn || L.modOn("sms_auto_match");
    elTabContent.innerHTML = `
      ${routineBarHtml}
      ${showSmsZone ? `<div class="bass-card r3-zone r3-zone--sms" style="padding:8px 10px;margin-bottom:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <label class="r3-lbl" for="bankSms" style="margin:0;font-weight:800;">🏦 은행 입금 문자 붙여넣기 <span class="bass-muted" style="font-weight:500;">— 호실·입금자 자동 매칭</span></label>
          ${isDemo ? `<button id="bankSmsDemoFill" class="bass-btn bass-btn--sm" type="button" style="background:#eff6ff;border:1.5px solid #93c5fd;color:#1d4ed8;font-weight:800;">📋 테스트 문자 넣기</button>` : ""}
        </div>
        <textarea id="bankSms" class="bass-input" rows="3" placeholder="[은행] 11/13 201호 홍길동 440,000원 입금"></textarea>
        <button id="bankSmsGo" class="bass-btn bass-btn--primary" type="button" style="width:100%;min-height:44px;margin-top:6px;">⚡ 문자 읽고 수납 처리</button>
        <div id="smsWarn"></div>
      </div>` : ""}

      ${regBannerHtml}
      ${renthomeHtml}
      ${incomingCallsHtml}
      ${resumableSessionsHtml}
      ${listingAlertsHtml}
      ${coHtml}
      ${connHtml}
      ${pendHtml}

      <section id="roomListFold" class="bass-card" style="padding:10px 12px;margin-top:4px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px;font-weight:800;font-size:14.5px;">
          <span>🏠 호실별 수납내역 <span class="bass-muted" style="font-weight:600;font-size:12.5px;">(${E(statParts.join(" · "))})</span></span>
          ${lateCnt > 0 ? `<button type="button" id="btnFilterUnpaidRooms" class="bass-btn bass-btn--sm${unpaidOnly ? " bass-btn--primary" : ""}" style="min-height:36px;font-size:12.5px;">${unpaidOnly ? `미납만 보는 중 (${lateCnt}) · 전체 보기` : `🔴 미납만 보기 (${lateCnt})`}</button>` : ""}
        </div>
        <div class="bass-muted" style="font-size:12px;margin:2px 0 8px;">호실 터치: 수납내역 · ⋯ 터치: 호실 메뉴</div>
        <div class="rl-list" id="roomList" style="max-height:344px;overflow-y:scroll;padding-right:4px;scrollbar-gutter:stable;">${shownRooms.map(roomRow).join("") || '<div class="bass-muted">표시할 호실이 없습니다.</div>'}</div>
      </section>
    `;
    const goRoom = (no) => { closeRoomContextMenu(); S.payFlash = null; openRoomModal(no); };
    const foldEl = document.getElementById("roomListFold");
    const btnRoutineUnpaid = document.getElementById("btnRoutineUnpaid");
    if (btnRoutineUnpaid) {
      btnRoutineUnpaid.addEventListener("click", () => {
        if (lateCnt > 0) {
          S.ledgerUnpaidOnly = !S.ledgerUnpaidOnly;
          renderLedgerTab();
          const rf = document.getElementById("roomListFold");
          if (rf) rf.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
          Bass.updateAppAlert("success", "이번 달 미납 호실이 없습니다.");
          if (foldEl) foldEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }
    const btnFilterUnpaid = document.getElementById("btnFilterUnpaidRooms");
    if (btnFilterUnpaid) {
      btnFilterUnpaid.addEventListener("click", () => {
        S.ledgerUnpaidOnly = !S.ledgerUnpaidOnly;
        renderLedgerTab();
      });
    }
    const btnRoutineExpense = document.getElementById("btnRoutineExpense");
    if (btnRoutineExpense) {
      btnRoutineExpense.addEventListener("click", () => {
        if (missingEvCnt && L.goTaxView) {
          S.outlayMissingOnly = true;
          L.goTaxView("expense");
        } else if (L.showExpenseModal) {
          L.showExpenseModal().catch(Bass.showError);
        }
      });
    }
    const btnRoutineTax = document.getElementById("btnRoutineTax");
    if (btnRoutineTax) {
      btnRoutineTax.addEventListener("click", () => L.switchTab("tax"));
    }
    elTabContent.querySelectorAll(".rl-row").forEach((b) => b.addEventListener("click", () => goRoom(b.dataset.room)));
    elTabContent.querySelectorAll(".rl-more").forEach((b) => b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openRoomContextMenu(b.dataset.room, b);
    }));
    elTabContent.querySelectorAll(".rl-wrap").forEach((w) => w.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      openRoomContextMenu(w.dataset.room, w.querySelector(".rl-more"), { x: ev.clientX, y: ev.clientY });
    }));
    elTabContent.querySelectorAll(".todo-row").forEach((b) => b.addEventListener("click", () => goRoom(b.dataset.room)));
    elTabContent.querySelectorAll(".co-open").forEach((b) => b.addEventListener("click", () => L.showMoveOutModal(b.dataset.room)));
    elTabContent.querySelectorAll(".btn-go-listing-pdf").forEach((b) => b.addEventListener("click", () => {
      S.listingTargetRoomNo = b.dataset.room;
      L.switchTab("rooms");
    }));
    elTabContent.querySelectorAll(".btn-rh-copy").forEach((b) => b.addEventListener("click", async () => {
      const rec = renthomeReports.find((x) => x.contract_id === b.dataset.cid);
      if (!rec) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(rec.copy_text);
        else copyText(rec.copy_text);
        Bass.updateAppAlert("success", `${rec.room_no}호 렌트홈 신고 내용을 복사했습니다.`);
      } catch (_) {
        window.prompt("아래 내용을 복사하세요:", rec.copy_text);
      }
    }));
    elTabContent.querySelectorAll(".btn-rh-done").forEach((b) => b.addEventListener("click", function () {
      const cid = b.dataset.cid;
      const rno = b.dataset.room || "";
      const memo = window.prompt(`${rno}호 렌트홈 신고 완료 처리합니다.\n접수번호 또는 메모가 있으면 입력해 주세요 (생략 가능):`, "");
      if (memo === null) return;
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/contracts/${encodeURIComponent(cid)}/renthome-report`, {
          method: "POST",
          body: { branch: S.currentBranch, memo: String(memo || "").trim() },
        });
        Bass.updateAppAlert("success", res.message);
        await L.refresh();
      });
    }));
    const regBannerBtn = document.getElementById("btnRegBanner");
    if (regBannerBtn) regBannerBtn.addEventListener("click", () => showRegisteredContractsModal());
    elTabContent.querySelectorAll("[data-conn]").forEach((card) => {
      const id = card.dataset.conn;
      card.querySelector(".cn-ok").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/connect-requests/${encodeURIComponent(id)}/approve`, { method: "POST", body: { branch: S.currentBranch, code: card.querySelector(".cn-code").value.trim() } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        });
      });
      card.querySelector(".cn-no").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/connect-requests/${encodeURIComponent(id)}/reject`, { method: "POST", body: { branch: S.currentBranch } });
          Bass.updateAppAlert("success", res.message);
          await L.refresh();
        });
      });
    });

    const smsWarn = document.getElementById("smsWarn");
    const demoFillBtn = document.getElementById("bankSmsDemoFill");
    if (demoFillBtn) {
      demoFillBtn.addEventListener("click", () => {
        const now = new Date();
        const sample = `농협 123****** 이임차 510000원 ${now.getFullYear()}.${now.getMonth() + 1}.1`;
        const box = document.getElementById("bankSms");
        if (box) {
          box.value = sample;
          box.focus();
        }
      });
    }
    async function runSms(force, targetMonths) {
      const t = document.getElementById("bankSms").value.trim();
      if (!t) { Bass.updateAppAlert("warning", "붙여넣은 입금 문자가 없습니다."); return; }
      smsWarn.innerHTML = "";
      const res = await Bass.api(APP_ID, "/payments/sms-paste", {
        method: "POST",
        body: {
          branch: S.currentBranch,
          sms_text: t,
          force: !!force,
          pick_if_multi: true,
          target_months: targetMonths || null,
        },
      });
      if (res.needs_manual) {
        const p = res.parsed || {};
        smsWarn.innerHTML = `
          <div role="alert" style="margin-top:10px;padding:12px;border-radius:12px;border:1px solid var(--warn,#f59e0b);background:rgba(245,158,11,.12);font-size:14px;line-height:1.6;">
            <div style="font-weight:800;margin-bottom:4px;">✋ ${Bass.escapeHtml(res.room_no)}호 ${Bass.escapeHtml(res.tenant_name || "")} — 수작업이 필요합니다</div>
            <div>입금액 <strong>${fmtWon(p.amount || 0)}</strong> (${Bass.escapeHtml(dotDate(p.paid_date || ""))})이 월 납부액 <strong>${fmtWon(res.monthly)}</strong>과 다릅니다. 여러 달분이거나 일부 입금일 수 있어 <strong>자동으로 처리하지 않았습니다.</strong></div>
            <div class="bass-muted" style="font-size:13px;margin:4px 0 8px;">아래 <strong>[직접 수납]</strong>에서 처리할 미납 달을 체크하고 금액을 확인한 뒤 수납하세요. (밀린 금액 ${fmtWon(res.total_unpaid)}보다 많은 입금은 받을 수 없습니다.)</div>
            <button id="smsGoDirect" class="bass-btn bass-btn--primary" type="button" style="min-height:46px;width:100%;">💰 직접 수납에서 월 선택하기</button>
          </div>`;
        Bass.updateAppAlert("warning", res.message);
        document.getElementById("smsGoDirect").addEventListener("click", async () => {
          S.smsManualHint = { amount: Number(p.amount || 0), paid_date: p.paid_date || "", payer_name: p.payer_name || "", room_no: String(res.room_no) };
          S.payFlash = null;
          openRoomModal(res.room_no);
          let left = S.smsManualHint.amount;
          Array.from(document.querySelectorAll(".pm-chk")).forEach((el) => { el.checked = left > 0; if (left > 0) left -= Math.min(left, Number(el.dataset.unpaid || 0)); });
          const amt = document.getElementById("pmAmt"); if (amt) amt.value = S.smsManualHint.amount;
          const box = document.querySelector(".r3-subbox--direct"); if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        return;
      }
      if (res.needs_month_pick) {
        const p = res.parsed || {};
        const ms = res.unpaid_months || [];
        const nowD = new Date(), curYm = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, "0")}`;
        smsWarn.innerHTML = `
          <div role="alert" style="margin-top:10px;padding:12px;border-radius:12px;border:1px solid var(--primary,#2563eb);background:rgba(37,99,235,.07);font-size:14px;line-height:1.55;">
            <div style="font-weight:800;margin-bottom:4px;">📅 ${Bass.escapeHtml(res.room_no)}호 ${Bass.escapeHtml(res.tenant_name || "")} — 어느 달 입금으로 처리할까요?</div>
            <div class="bass-muted" style="font-size:13px;margin-bottom:8px;">
              입금액 <strong>${fmtWon(p.amount || 0)}</strong> (${Bass.escapeHtml(dotDate(p.paid_date || ""))}) · 밀린 달이 여러 개이므로 반영할 달을 체크해 주세요.
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:10px;">
              ${ms.map((m) => `
                <label class="check-row" style="display:flex;align-items:center;gap:8px;min-height:42px;padding:6px 8px;border-radius:8px;background:#fff;border:1px solid var(--border,#e2e8f0);cursor:pointer;">
                  <input type="checkbox" class="sms-ym-chk" value="${Bass.escapeHtml(m.ym)}">
                  <span><strong>${Bass.escapeHtml(m.ym)}분</strong>${m.ym === curYm ? ' <span class="bass-badge bass-badge--info" style="font-size:12px;">이달 분</span>' : ""} · ${m.phase === "DUE_SOON" ? "납부 예정" : "미납"} ${fmtWon(m.unpaid)}</span>
                </label>
              `).join("")}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="smsMonthFix" class="bass-btn" type="button" style="flex:1;min-width:120px;min-height:46px;">✏️ 문자 수정</button>
              <button id="smsMonthGo" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-width:160px;min-height:46px;">✅ 선택한 달로 입금 처리</button>
            </div>
          </div>`;
        Bass.updateAppAlert("warning", res.message);
        document.getElementById("smsMonthFix").addEventListener("click", () => { smsWarn.innerHTML = ""; document.getElementById("bankSms").focus(); });
        document.getElementById("smsMonthGo").addEventListener("click", function () {
          const picked = Array.from(smsWarn.querySelectorAll(".sms-ym-chk:checked")).map((el) => el.value);
          if (!picked.length) { Bass.updateAppAlert("warning", "반영할 달을 하나 이상 체크해 주세요."); return; }
          Bass.withLock(this, () => runSms(!!force, picked));
        });
        return;
      }
      if (res.needs_confirm) {
        const p = res.parsed || {}, bn = res.by_name || {};
        smsWarn.innerHTML = `
          <div role="alert" style="margin-top:10px;padding:10px 12px;border-radius:12px;border:1px solid var(--warn);background:rgba(234,179,8,.14);font-size:14px;line-height:1.55;">
            <div style="font-weight:800;margin-bottom:4px;">⚠️ 문자 내용이 장부와 다릅니다</div>
            ${res.issues.map((i) => `<div>· ${Bass.escapeHtml(i.msg)}</div>`).join("")}
            <div class="bass-muted" style="font-size:13px;margin:6px 0;">읽은 값: ${p.room_no ? Bass.escapeHtml(p.room_no) + "호 " : "호실 없음 "}${Bass.escapeHtml(p.payer_name || "")} ${fmtWon(p.amount || 0)}<br>문자에서 호실·금액·이름이 잘못 읽혔다면 원본 문자를 수정하거나 송금자와 통화해 확인한 뒤 다시 처리하세요. 그대로 진행하면 <strong>입금자명 기준</strong>으로 ${Bass.escapeHtml(bn.room_no || "")}호 ${Bass.escapeHtml(bn.tenant_name || "")}님 계약에 반영합니다.</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="smsFix" class="bass-btn" type="button" style="flex:1;min-width:120px;min-height:46px;">✏️ 원본 문자 고치기</button>
              <button id="smsForce" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-width:160px;min-height:46px;">그대로 진행 (${Bass.escapeHtml(bn.room_no || "")}호 ${Bass.escapeHtml(bn.tenant_name || "")})</button>
            </div>
          </div>`;
        Bass.updateAppAlert("warning", res.message);
        document.getElementById("smsFix").addEventListener("click", () => { smsWarn.innerHTML = ""; const ta = document.getElementById("bankSms"); ta.focus(); });
        document.getElementById("smsForce").addEventListener("click", function () { Bass.withLock(this, () => runSms(true)); });
        return;
      }
      await doneSms(res);
    }
    const smsGoBtn = document.getElementById("bankSmsGo");
    if (smsGoBtn) {
      smsGoBtn.addEventListener("click", function () {
        Bass.withLock(this, () => runSms(false));
      });
    }
    async function doneSms(res) {
      Bass.updateAppAlert(res.level || "success", res.message);
      const pay = res.payment || {};
      const rn = pay.room_no || S.selRoomNo;
      const remain = (res.ledger && res.ledger.total_unpaid) || 0;
      S.receiptMsg[rn] = receiptText(pay, remain);
      const note = res.forced_by_name ? " — 입금자명 기준으로 반영" : "";
      S.payFlash = { no: rn, text: `${rn}호 ${fmtWon(pay.total_amount || 0)} 수납 처리 완료 (${dotDate(pay.paid_date || "")})${note}` };
      S.selRoomNo = rn;
      const smsEl = document.getElementById("bankSms");
      if (smsEl) smsEl.value = "";
      await L.refresh();
      showSmsResultModal(rn, pay, remain, note);
      await sendReceiptSms(rn, pay, remain);
    }
    renderRoomPanel();
    if (S.autoRoom) { const a0 = S.autoRoom; S.autoRoom = ""; if (roomOf(a0)) openRoomModal(a0); }
  }

  // 📥 납부현황 엑셀(CSV): 내려받기(백업·엑셀 편집) / 올리기(미리보기 → 확인 → 반영). 반영 전에 서버가 자동 백업한다.
  function showLedgerCsvModal() {
    const yr = Number((S.dash.today || "").slice(0, 4)) || new Date().getFullYear();
    const body = openModal("📥 납부현황 엑셀(CSV)", `
      <div class="bass-muted" style="font-size:13px;line-height:1.6;margin-bottom:8px;">호실×월 납부일·금액 표를 엑셀로 받거나, 엑셀 장부를 올려 한꺼번에 기록합니다. 파일에는 <strong>입주자 이름</strong>이 들어 있으니 안전하게 보관하세요.</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;">
        <select id="lcYear" class="bass-select" style="width:110px;min-height:44px;">${[yr + 1, yr, yr - 1, yr - 2].map((y) => `<option value="${y}" ${y === yr ? "selected" : ""}>${y}년</option>`).join("")}</select>
        <button id="lcDown" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">⬇️ 내려받기</button>
      </div>
      <div class="r3-lbl">엑셀(CSV) 올리기</div>
      <input id="lcFile" type="file" accept=".csv,text/csv" class="bass-input" style="min-height:44px;">
      <div id="lcOut" style="margin-top:10px;"></div>`);
    const $ = (id) => body.querySelector("#" + id);
    let csvText = "";
    $("lcDown").addEventListener("click", () => downloadWithAuth(`/ledger/export-csv?branch=${encodeURIComponent(S.currentBranch)}&year=${$("lcYear").value}`, `납부현황_${S.currentBranch}_${$("lcYear").value}.csv`));
    const statusKo = { new: "새로 기록", same: "이미 같음", diff: "다름", skip: "건너뜀" };
    const statusColor = { new: "var(--ok)", same: "var(--muted)", diff: "var(--warn)", skip: "var(--err)" };
    async function readText(file) {
      const buf = await file.arrayBuffer();
      let t = new TextDecoder("utf-8").decode(buf);
      if (t.includes("\uFFFD")) { try { t = new TextDecoder("euc-kr").decode(buf); } catch (_) {} }
      return t;
    }
    async function preview() {
      const year = Number($("lcYear").value);
      const d = await Bass.api(APP_ID, "/ledger/import/preview", { method: "POST", body: { branch: S.currentBranch, year, csv_text: csvText } });
      const c = d.counts;
      const attention = d.items.filter((i) => i.status === "diff" || i.status === "skip" || i.notes.length);
      const rows = attention.map((i) => `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:13.5px;"><strong>${Bass.escapeHtml(i.room_no)}호 ${Number(i.ym.slice(5))}월</strong> ${Bass.escapeHtml(i.date.slice(5).replace("-", "."))} ${fmtWon(i.amount)} <span style="color:${statusColor[i.status]};font-weight:700;">${statusKo[i.status]}</span>${i.reason ? ` · ${Bass.escapeHtml(i.reason)}` : ""}${i.existing ? `<br><span class="bass-muted">지금 앱: ${Bass.escapeHtml(i.existing.date.slice(5).replace("-", "."))} ${fmtWon(i.existing.amount)}</span>` : ""}${i.notes.map((n) => `<br><span class="bass-muted">· ${Bass.escapeHtml(n)}</span>`).join("")}</div>`).join("");
      const unread = d.issues.map((i) => `<div style="padding:5px 0;font-size:13px;color:var(--muted);">· ${Bass.escapeHtml(i.msg)}</div>`).join("");
      $("lcOut").innerHTML = `
        <div class="bass-card" style="padding:10px 12px;">
          <div style="font-weight:800;font-size:15px;margin-bottom:6px;">미리보기 — ${year}년 ${d.rows}호실</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:14px;"><span style="color:var(--ok);font-weight:800;">새로 기록 ${c.new}건</span><span>이미 같음 ${c.same}건</span><span style="color:var(--warn);font-weight:800;">다름 ${c.diff}건</span><span style="color:var(--err);">건너뜀 ${c.skip}건</span>${c.former ? `<span>이전 입주자 시기 ${c.former}건 포함</span>` : ""}<span>읽지 못한 칸 ${d.issues.length}곳</span></div>
        </div>
        ${rows || unread ? `<details style="margin-top:8px;" ${attention.length + d.issues.length <= 12 ? "open" : ""}><summary style="cursor:pointer;min-height:40px;font-weight:700;">확인이 필요한 칸 ${attention.length + d.issues.length}건 보기</summary><div style="max-height:34vh;overflow-y:auto;">${rows}${unread}</div></details>` : ""}
        ${c.diff ? `<label style="margin-top:8px;"><input id="lcReplace" type="checkbox"> '다름' ${c.diff}건은 <strong>파일 내용으로 바꾸기</strong> (끄면 지금 앱의 값을 그대로 둡니다)</label>` : ""}
        <div style="margin-top:10px;"><button id="lcApply" class="bass-btn bass-btn--primary" type="button" style="min-height:48px;width:100%;" ${c.new + c.diff === 0 ? "disabled" : ""}>✅ 확인했습니다 — 반영하기</button>
        <div class="bass-muted" style="font-size:12.5px;margin-top:6px;">반영하기 전에 전체 자료를 자동으로 백업합니다. 같은 파일을 다시 올려도 중복되지 않습니다.</div></div>`;
      const ap = $("lcApply");
      if (ap) ap.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const rep = $("lcReplace") ? $("lcReplace").checked : false;
          const r = await Bass.api(APP_ID, "/ledger/import/apply", { method: "POST", body: { branch: S.currentBranch, year, csv_text: csvText, replace_diffs: rep } });
          Bass.updateAppAlert("success", r.message);
          await L.refresh();
          closeModal();
        });
      });
    }
    $("lcFile").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 1000000) { Bass.updateAppAlert("warning", "파일이 너무 큽니다(1MB 이하)."); return; }
      csvText = await readText(f);
      $("lcOut").innerHTML = '<div class="bass-muted">읽는 중...</div>';
      try { await preview(); } catch (err) { $("lcOut").innerHTML = ""; Bass.showError(err); }
    });
    $("lcYear").addEventListener("change", () => { if (csvText) preview().catch(Bass.showError); });
  }

  // 🤖 AI 자연어 조회 창 (퀵 메뉴 ▸ 기본 업무)
  function showLessorAiModal() {
    const E = Bass.escapeHtml;
    openModal("🤖 AI 자연어 조회", `
      <div id="lessorAiCard">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <label class="r3-lbl bass-muted" for="lsrAiQ" style="margin:0;">수납 현황 조회 · 메뉴 이동</label>
          <span class="bass-badge bass-badge--ok">🔒 읽기 전용</span>
        </div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:nowrap;">
          <input id="lsrAiQ" class="bass-input" style="flex:1;min-width:0;min-height:44px;" placeholder="예: 11월 목표액, 스마트 계약, 안동기 수납">
          <span class="r3-quick-pick" title="빠른 조회 · 메뉴 바로 이동">
            <span class="bass-btn r3-quick-pick__btn" aria-hidden="true">▾</span>
            <select id="lsrAiQuickSelect" class="r3-quick-pick__sel" aria-label="빠른 조회 및 메뉴 이동">
              <option value="">⚡ 빠른 조회 · 메뉴 바로 이동 선택...</option>
              <optgroup label="🔎 AI 빠른 조회">
                <option value="q:이번 달 수납 목표액은?">🎯 이번 달 수납 목표액</option>
                <option value="q:이번 달 미납 호실 알려줘">❗ 이번 달 미납 호실</option>
                <option value="q:현재 공실 현황 알려줘">🚪 공실 현황</option>
                <option value="q:만기 임박 계약 알려줘">⏰ 만기 임박 계약</option>
                <option value="q:최근 수납 10건 보여줘">🧾 최근 수납 10건</option>
              </optgroup>
              <optgroup label="🚀 메뉴 바로 이동">
                <option value="nav:contract">🤝 스마트 계약 (계약 선택 창)</option>
                <option value="nav:rooms">🏷️ 임대매물 등록</option>
                <option value="nav:messages">💬 임차인과 채팅 (호실별)</option>
                <option value="nav:support">🛡️ 관리자와 채팅 (원격 지원)</option>
                <option value="nav:registry">📜 등기부 확인 (등기클린)</option>
                <option value="nav:broker">📸 중개 계약서 사진 등록</option>
                <option value="nav:tax">🧾 세무 · 경비 · 결산</option>
                <option value="nav:expiry">⚖️ 만기 통보</option>
                <option value="nav:notice">🔔 일괄 납입 통보</option>
                <option value="nav:ops">🔧 A/S 접수</option>
                <option value="nav:csv">📥 납부현황 엑셀(CSV)</option>
                <option value="nav:rooms_fold">🏠 호실별 수납내역 보기</option>
              </optgroup>
            </select>
          </span>
          <button id="btnLsrAiMic" class="bass-btn r3-mic-btn" type="button" aria-label="음성 입력" title="음성으로 말하기">🎤</button>
          <button id="btnLsrAiGo" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;padding:0 12px;flex:none;white-space:nowrap;">🔎</button>
        </div>
        <div id="lsrAiRes" style="margin-top:8px;"></div>
      </div>
    `);
    const lsrAiInput = document.getElementById("lsrAiQ");
    const lsrAiMic = document.getElementById("btnLsrAiMic");
    const lsrAiBtn = document.getElementById("btnLsrAiGo");
    const lsrAiSel = document.getElementById("lsrAiQuickSelect");
    const lsrAiOut = document.getElementById("lsrAiRes");

    function navigateLessorMenu(key) {
      const pinAllowed = ["messages", "ops", "rooms_fold"];
      if (VIA_PIN && !pinAllowed.includes(key)) {
        Bass.updateAppAlert("warning", "간편 비밀번호 화면에서는 이 메뉴를 열 수 없습니다.", "아이디·비밀번호로 로그인하면 모든 메뉴를 사용할 수 있습니다.");
        return true;
      }
      const actions = {
        rooms: { label: "임대매물 등록", run: () => L.switchTab("rooms") },
        messages: { label: "임차인과 채팅", run: () => L.switchTab("messages") },
        support: { label: "관리자와 채팅 (원격 지원)", run: () => { if (window.R3Shell && R3Shell.openSupportChat) R3Shell.openSupportChat(); } },
        registry: { label: "등기부 확인", run: () => L.switchTab("registry") },
        broker: { label: "중개 계약서 사진 등록", run: () => L.switchTab("broker") },
        tax: { label: "세무 · 경비 · 결산", run: () => L.switchTab("tax") },
        expiry: { label: "만기 통보", run: () => L.switchTab("expiry") },
        notice: { label: "일괄 납입 통보", run: () => L.switchTab("notice") },
        ops: { label: "A/S 접수", run: () => L.switchTab("ops") },
        contract: { label: "스마트 계약", run: () => { window.location.href = "/rent3_contract/?role=lessor"; } },
        csv: { label: "납부현황 엑셀(CSV)", run: () => showLedgerCsvModal() },
        tax_invoice: { label: "세금계산서 · 현금영수증 발행", run: () => { if (L.goTaxView) L.goTaxView("invoice"); else L.switchTab("tax"); } },
        mgmt_fee: { label: "관리비 산출근거", run: () => { if (L.showMgmtFeeModal) L.showMgmtFeeModal().catch(Bass.showError); } },
        building: { label: "건물 정보 수정", run: () => { if (L.showBuildingModal) L.showBuildingModal(); } },
        bldgtax: { label: "부가세·소득세 대상 호실 설정", run: () => L.switchTab("bldgtax") },
        account: { label: "내 정보 · 비밀번호 변경", run: () => { if (window.R3Shell && R3Shell.openAccountSettings) R3Shell.openAccountSettings(); } },
        rooms_fold: {
          label: "호실별 수납내역",
          run: () => {
            if (S.currentTab !== "ledger") L.switchTab("ledger");
            const foldEl = document.getElementById("roomListFold");
            if (foldEl) foldEl.scrollIntoView({ behavior: "smooth", block: "start" });
          },
        },
      };
      const item = actions[key];
      if (!item) return false;
      // 다른 페이지로 갈 때는 뒤로가기 기록을 되돌리지 않는다(이동이 취소될 수 있다)
      if (key === "contract" && window.R3Hist) R3Hist.close("modal", true);
      closeModal();
      Bass.updateAppAlert("info", `🚀 '${item.label}' 메뉴로 이동했습니다.`);
      item.run();
      return true;
    }

    function tryLessorMenuCommand(rawQ) {
      const s = String(rawQ || "").trim();
      const compact = s.replace(/\s+/g, "").toLowerCase();
      if (!compact) return false;
      const hasDateOrRoom = /\d{4}[.\-/]\d{1,2}|\d{1,2}\s*월|\d{2,4}\s*호/.test(s);
      const looksSpecificDataQuery = /(얼마|몇건|몇실|합계|총액|목표액|수납내역|입금내역|납부내역|최근수납|미납호실|미납목록|공실현황)/.test(compact);

      // 1순위: 관련 메뉴가 있으면 Knowledge Pool을 검색하지 않고 즉시 해당 메뉴로 이동
      if (/(관리자|관리인|운영자|본사|고객센터|원격지원).*(채팅|문의|연결|지원|대화)|원격지원|관리자채팅|관리인채팅/.test(compact)) return navigateLessorMenu("support");
      if (/(임차인|입주자|세입자).*(채팅|대화|메시지|톡)|^채팅(방|창|열어|이동|메뉴|해줘|가기)?$/.test(compact)) return navigateLessorMenu("messages");
      if (/(임대)?매물(등록|관리|공개|메뉴|올리|확인)?$/.test(compact) || /(임대)?매물(등록|관리|공개|메뉴|올리)/.test(compact)) return navigateLessorMenu("rooms");
      if (/등기부|등기클린/.test(compact)) return navigateLessorMenu("registry");
      if (/중개계약|계약서사진/.test(compact)) return navigateLessorMenu("broker");
      if (!hasDateOrRoom && !looksSpecificDataQuery && /만기|전출계획/.test(compact)) return navigateLessorMenu("expiry");
      if (/(일괄)?납입통보|일괄통보|미납통보|납부독촉/.test(compact)) return navigateLessorMenu("notice");
      if (/a\/?s|에이에스|수리접수|고장신고|시설접수|하자접수/.test(compact)) return navigateLessorMenu("ops");
      if (/스마트계약|전자계약|공동계약|서식계약|계약선택|계약창|계약하기|새계약|신규계약|계약시작|계약서작성|^임대계약(하|시|열|이|창|선택)?$/.test(compact)) return navigateLessorMenu("contract");
      if (/엑셀|csv|장부다운|납부현황다운/.test(compact)) return navigateLessorMenu("csv");
      if (/세금계산서|현금영수증/.test(compact)) return navigateLessorMenu("tax_invoice");
      if (/관리비산출|관리비근거/.test(compact)) return navigateLessorMenu("mgmt_fee");
      if (/건물정보(수정|설정)?|건물설정/.test(compact)) return navigateLessorMenu("building");
      if (/(부가세|소득세|과세).*(대상|호실설정)/.test(compact)) return navigateLessorMenu("bldgtax");
      if (/내정보|비밀번호변경|암호변경/.test(compact)) return navigateLessorMenu("account");
      if (!hasDateOrRoom && /호실별수납|호실목록|호실펼|전체호실/.test(compact)) return navigateLessorMenu("rooms_fold");
      if (!hasDateOrRoom && !looksSpecificDataQuery) {
        if (/세무|경비|결산|부가세|종소세|소득세/.test(compact)) return navigateLessorMenu("tax");
      }
      return false;
    }

    async function runLessorAi(customQ, opts) {
      const q = (customQ != null ? String(customQ) : lsrAiInput.value).trim();
      if (!q) { lsrAiOut.innerHTML = '<div style="color:var(--warn);font-size:13px;">궁금한 내용이나 이동할 메뉴를 입력하거나 🎤 말씀해 주세요.</div>'; return; }
      lsrAiInput.value = q;
      const skipMenu = Boolean(opts && opts.skipMenu);
      if (!skipMenu && tryLessorMenuCommand(q)) return;
      lsrAiOut.innerHTML = '<div class="bass-muted" style="font-size:13px;">🔎 조회 중...</div>';
      const r = await Bass.api(
        APP_ID,
        `/ai-query?branch=${encodeURIComponent(S.currentBranch)}&q=${encodeURIComponent(q)}&allow_menu=${skipMenu ? "false" : "true"}`,
      );
      if (!skipMenu && r.mode === "menu" && r.menu_id && navigateLessorMenu(r.menu_id)) return;
      const cols = r.columns || [];
      const rows = r.rows || [];
      const renderCell = (c, v) => {
        const s = v == null ? "" : String(v);
        if (c === "호실") {
          const rn = s.replace(/호$/, "").trim();
          if (rn && roomOf(rn)) {
            return `<button type="button" class="bass-btn bass-btn--sm js-ai-room" data-ai-room="${E(rn)}" style="min-height:30px;padding:2px 8px;font-weight:700;">${E(s)}</button>`;
          }
        }
        return E(s);
      };
      const tbl = rows.length && cols.length
        ? `<div style="overflow-x:auto;margin-top:8px;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">
            <thead><tr>${cols.map((c) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);white-space:nowrap;">${E(c)}</th>`).join("")}</tr></thead>
            <tbody>${rows.map((row) => `<tr>${cols.map((c) => `<td style="padding:6px 8px;border-bottom:1px solid var(--border);white-space:nowrap;">${renderCell(c, row[c])}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>`
        : "";
      lsrAiOut.innerHTML = `<div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:13px;line-height:1.6;">
        <strong>🤖 ${E(r.answer || "")}</strong>
        <span style="font-size:12px;opacity:.8;margin-left:6px;">(총 ${Number(r.total || 0)}건 · 읽기 전용${r.ai_enhanced ? " · AI 요약" : ""})</span>
      </div>${tbl}`;
      lsrAiOut.querySelectorAll(".js-ai-room").forEach((b) => b.addEventListener("click", () => { S.payFlash = null; openRoomModal(b.dataset.aiRoom); }));
    }
    if (lsrAiBtn && lsrAiInput) {
      lsrAiBtn.addEventListener("click", function () { Bass.withLock(this, () => runLessorAi(), "조회 중... ⏳"); });
      lsrAiInput.addEventListener("keydown", (e) => { if (e.key === "Enter") lsrAiBtn.click(); });
      if (lsrAiMic && window.R3 && R3.bindVoiceInput) {
        R3.bindVoiceInput(lsrAiMic, lsrAiInput, (txt) => {
          Bass.withLock(lsrAiBtn, () => runLessorAi(txt), "조회 중... ⏳");
        });
      }
      if (lsrAiSel) {
        lsrAiSel.addEventListener("change", () => {
          const v = lsrAiSel.value;
          lsrAiSel.value = "";
          if (!v) return;
          if (v.startsWith("nav:")) {
            navigateLessorMenu(v.slice(4));
          } else if (v.startsWith("q:")) {
            Bass.withLock(lsrAiBtn, () => runLessorAi(v.slice(2), { skipMenu: true }), "조회 중... ⏳");
          }
        });
      }
    }
  }

  Object.assign(L, {
    showLedgerStateModal, renderPayInline, reservationCardHtml,
    openRoomModal, renderRoomPanel, openRoomContextMenu, closeRoomContextMenu,
    renderLedgerTab, showLedgerCsvModal,
    showRegisteredContractsModal, showObligationModal, showLessorAiModal,
  });
})();
