/* apps/rent3_tenant/frontend/myhome.js — 임차인 마이홈 섹션 렌더링 · 이벤트 바인딩 · 빈 집 매물 탐색 */
(function () {
  "use strict";
  const T = window.R3T;
  if (!T) return;
  const { APP_ID, params, elMyhome, elListings, fmtWon, coItemsHtml } = T;
  const S = T.state;

  const blk = (html, empty) => (String(html).trim() ? html : `<div class="bass-card no-print"><div class="bass-muted" style="font-size:13.5px;">${empty}</div></div>`);

  async function downloadTenantContractPdf(tenantId, contractId, filename) {
    const headers = {};
    const tk = Bass.token();
    if (tk) headers["Authorization"] = "Bearer " + tk;
    const resp = await fetch(
      `${Bass.apiBase(APP_ID)}/myhome/${encodeURIComponent(tenantId)}/contracts/${encodeURIComponent(contractId)}/contract.pdf`,
      { headers },
    );
    if (!resp.ok) throw new Error("계약서 PDF를 내려받지 못했습니다.");
    const cd = resp.headers.get("Content-Disposition") || "";
    const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const resolvedName = (m ? decodeURIComponent(m[1]) : "") || filename || "스마트계약서.pdf";
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = resolvedName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // 퇴실 후 조회 전용(다음 해 2월 말까지): 연말정산 납부확인서·계약서 PDF·퇴실 정산서만 본다
  async function renderMovedArchive() {
    const ar = await Bass.api(APP_ID, `/myhome/${encodeURIComponent(S.selectedTenantId)}/archive`);
    const E = Bass.escapeHtml;
    const cert = ar.certificate || {};
    const rows = Object.entries(cert).filter(([, v]) => ["string", "number"].includes(typeof v)).map(([k, v]) => `<tr><th>${E(k)}</th><td>${E(String(v))}</td></tr>`).join("");
    const contracts = ar.contracts || [];
    elMyhome.innerHTML = `<div class="bass-card"><h3>🧾 퇴실 후 조회 전용 (연말정산 보관함)</h3>
      <p class="bass-muted" style="font-size:13px;">${E(ar.name)}님은 퇴실 처리되었습니다. <strong>${E(ar.readonly_until)}</strong>까지 로그인해서 계약서 PDF, 연말정산 납부확인서와 정산서를 조회·내려받을 수 있고, 그 밖의 기능은 쓸 수 없습니다.</p></div>
      <div class="bass-card no-print"><h3>📄 보관된 임대차 계약서 PDF (연말정산 제출용)</h3>
        ${contracts.length ? contracts.map((c) => `
          <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--border);">
            <div style="font-size:13px;"><strong>${E(c.room_no)}호</strong> · 체결일 ${E(c.contract_date || "-")} · 기간 ${E(c.move_in_date || "-")} ~ ${E(c.expiry_date || "-")}</div>
            <button type="button" class="bass-btn bass-btn--sm bass-btn--primary js-archive-pdf" data-cid="${E(c.id)}" data-fn="${E(c.pdf_filename || "스마트계약서.pdf")}">📥 계약서 PDF 다운로드</button>
          </div>`).join("") : `<p class="bass-muted">보관된 계약서가 없습니다.</p>`}
      </div>
      <div class="bass-card cert-paper"><h3>연말정산 납부확인서</h3>${rows ? `<table>${rows}</table>` : `<p class="bass-muted">표시할 납부확인서가 없습니다.</p>`}
        <button class="bass-btn no-print" type="button" onclick="window.print()">🖨️ 인쇄 / PDF 저장</button></div>
      <div class="bass-card"><h3>퇴실 정산서</h3>${(ar.settlements || []).map((x) => `<p style="font-size:13.5px;line-height:1.7;">${E(x.room_no)}호 · 보증금 ${fmtWon(x.deposit_original)} → 반환 ${fmtWon(x.refund_amount)} · 상태 ${E(x.status)} · 계좌 ${E(x.account_masked || "")} · 완료 ${E((x.completed_at || "").slice(0, 10))}</p>`).join("") || `<p class="bass-muted">정산서가 없습니다.</p>`}</div>`;
    elMyhome.querySelectorAll(".js-archive-pdf").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, () => downloadTenantContractPdf(S.selectedTenantId, btn.dataset.cid, btn.dataset.fn));
      });
    });
  }

  // 잔금 전에는 도어락·공동현관이 잠긴다 — 잔금일 등기부 확인 버튼이 있어 접힌 메뉴가 아니라 맨 위에 보여 준다
  function buildKeysLockHtml(data) {
    if (!(data.keys && data.keys.locked)) return "";
    return `<div class="bass-card no-print" style="margin-bottom:14px;border:2px solid var(--warn);"><div style="margin:6px 0;padding:8px 10px;border-left:4px solid var(--warn);font-size:12.5px;line-height:1.6;">🔒 <strong>도어락·공동현관은 입주 당일 잔금 완납 후 공개됩니다.</strong><br>잔금 ${fmtWon(data.keys.balance_due)} · 입주일 ${Bass.escapeHtml(data.keys.move_in_date || "-")}<br>임대인이 잔금 입금을 확인하면 이 화면에 바로 열립니다.
      <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);">
        <strong>잔금을 보내기 전에 등기부를 직접 열람하세요.</strong> 계약 이후 근저당·압류가 새로 생겼는지 확인하는 마지막 기회입니다.<br>
        ${data.keys.registry_check && data.keys.registry_check.checked_at
          ? (data.keys.registry_check.changed ? "⚠️ 변동을 신고했습니다. 해소되기 전에는 잔금을 보내지 마세요." : "✅ 잔금일 등기부 확인 완료 (" + Bass.escapeHtml(String(data.keys.registry_check.checked_at).slice(0, 16).replace("T", " ")) + ")")
          : "아직 확인하지 않았습니다."}
        ${data.keys.insurance_proof_required ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);"><strong>보증보험 가입 증빙</strong> (가입 예정으로 계약하셨습니다)<br>${data.keys.insurance_proof && data.keys.insurance_proof.policy_no ? "✅ 제출 완료: " + Bass.escapeHtml(data.keys.insurance_proof.issuer) + " " + Bass.escapeHtml(data.keys.insurance_proof.policy_no) : "아직 제출하지 않았습니다. 가입이 거절되면 계약은 무효이고 계약금은 전액 반환됩니다."}<div class="bass-row" style="margin-top:6px;gap:6px;"><button class="bass-btn bass-btn--sm bass-btn--primary btn-ins-proof" type="button">증빙 제출</button></div></div>` : ""}
        <div style="margin-top:6px;font-size:12.5px;line-height:1.7;">계약 뒤에 대출(근저당)이 새로 생긴 사례가 있어, <strong>잔금을 보내기 직전에</strong> 인터넷등기소에서 다시 열람해 확인해야 합니다. 확인은 <strong>계약 화면</strong>에서 합니다(등기부 올리기 → AI 비교 → '확인했음' 체크).</div>
        <div class="bass-row" style="margin-top:6px;gap:6px;flex-wrap:wrap;">
          <a class="bass-btn bass-btn--sm bass-btn--primary" href="/rent3_contract/?role=tenant" style="min-height:44px;display:inline-flex;align-items:center;">📑 계약 화면에서 등기부 재확인 ↗</a>
          <a class="bass-btn bass-btn--sm" href="https://www.iros.go.kr" target="_blank" rel="noopener" style="min-height:44px;display:inline-flex;align-items:center;">🏛 인터넷등기소 ↗</a>
        </div>
      </div></div></div>`;
  }

  // 납부 현황: 미납이 남은 달과 최근 12개월은 펼치고, 오래된 완납 달은 접어 둔다
  function buildMonthsHtml(lg) {
    const monthRow = (m) => `
      <div style="display:flex;justify-content:space-between;padding:7px 10px;border-bottom:1px solid var(--border);font-size:13px;">
        <span><strong>${m.ym}</strong> · 청구 ${fmtWon(m.due)}</span>
        <span style="color:${m.unpaid > 0 ? (m.phase === "DUE_SOON" ? "var(--warn)" : "var(--err)") : "var(--ok)"};font-weight:700;">${m.phase === "DUE_SOON" ? "🕒 " : ""}${Bass.escapeHtml(m.note)}</span>
      </div>`;
    const allMonths = lg.months || [];
    const recentMonths = allMonths.slice(-12);
    const olderMonths = allMonths.slice(0, Math.max(allMonths.length - 12, 0));
    const olderUnpaid = olderMonths.filter((m) => m.unpaid > 0);
    const olderOk = olderMonths.filter((m) => !(m.unpaid > 0));
    return olderUnpaid.map(monthRow).join("") + recentMonths.map(monthRow).join("") +
      (olderOk.length ? `<details style="margin-top:4px;"><summary class="bass-muted no-print" style="cursor:pointer;font-size:12.5px;min-height:32px;padding:6px 4px;">이전 완납 ${olderOk.length}개월 보기</summary>${olderOk.map(monthRow).join("")}</details>` : "");
  }

  // 할 일 배너: 미납 > 퇴실 정산 > 만기 확인 (해당할 때만, 최대 2줄)
  function buildTodoHtml(data, lg, co, ew, ec, activeBns) {
    const todos = [];
    const overdueAmt = lg.overdue_unpaid != null ? Number(lg.overdue_unpaid) : Number(lg.total_unpaid || 0);
    const dueSoonAmt = Math.max(Number(lg.total_unpaid || 0) - overdueAmt, 0);
    if (overdueAmt > 0) todos.push({ icon: "🚨", text: `미납 ${fmtWon(overdueAmt)}이 있습니다`, label: "납부하기", go: "pay", hot: true });
    else if (dueSoonAmt > 0) todos.push({ icon: "🕒", text: `납부 예정 ${fmtWon(dueSoonAmt)} — 납입일까지 입금해 주세요`, label: "납부하기", go: "pay", hot: false });
    if (co && ["CALCULATED", "PAID"].includes(co.status)) todos.push({ icon: "🚪", text: co.status === "PAID" ? "보증금이 송금되었습니다 — 받으셨나요?" : "퇴실 정산서가 도착했습니다", label: co.status === "PAID" ? "수취 확인" : "확인·동의", go: "checkout", hot: true });
    if (ec && ec.status === "AWAITING_TENANT") todos.push({ icon: "📅", text: "만기 후 전출 계획을 알려 주세요", label: "답변하기", go: "expiry", hot: true });
    else if (ec && ec.status === "RENEWAL_PREVIEWED") todos.push({ icon: "📝", text: "연장 재계약 예고가 도착했습니다", label: "확인하기", go: "expiry", hot: true });
    else if (ew && ew.in_6_to_2_months_window && !ec) todos.push({ icon: "📅", text: "만기가 다가옵니다. 전출 계획을 알릴 수 있습니다", label: "열기", go: "expiry", hot: false });
    if ((data.messages_unread || 0) > 0) todos.push({ icon: "✉️", text: `임대인 채팅 ${data.messages_unread}건이 있습니다`, label: "보기", go: "messages", hot: false });
    if (activeBns.some((x) => x.status !== "ACKNOWLEDGED")) todos.push({ icon: "🔔", text: "납입 안내가 도착했습니다", label: "보기", go: "notice", hot: false });
    return todos.length ? `<div class="bass-card no-print" style="margin-bottom:14px;padding:10px 12px;">${todos.slice(0, 2).map((x) => `
      <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;padding:4px 0;">
        <span style="font-size:14px;${x.hot ? "font-weight:700;" : ""}">${x.icon} ${Bass.escapeHtml(x.text)}</span>
        <button class="bass-btn bass-btn--sm ${x.hot ? "bass-btn--primary" : ""} btn-todo" data-go="${x.go}" type="button">${x.label}</button>
      </div>`).join("")}</div>` : "";
  }

  function buildNoticesHtml(activeBns) {
    return blk(activeBns.map((bn) => `
      <div class="bass-card no-print" style="margin-bottom:14px;border-left:4px solid ${bn.notice_type === "OVERDUE_1D" ? "var(--err)" : "var(--primary-2)"};">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <div>
            <h3 style="margin:0;">${bn.notice_type === "OVERDUE_1D" ? "🚨 임대료 미납 통보 도착 (납입기한 경과)" : "🔔 임대료 납입일 사전 안내 (납입일 도래)"}</h3>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">
              약정 납입일: <strong>매월 ${bn.payment_day}일</strong>(=입주일) · 대상 귀속월: <strong>${Bass.escapeHtml(bn.billing_ym)}</strong> (기한 ${Bass.escapeHtml(bn.due_date)})
              · 입금계좌: <code>${Bass.escapeHtml(bn.lessor_account)}</code>
            </div>
          </div>
          <span class="bass-badge ${bn.status === "ACKNOWLEDGED" ? "bass-badge--ok" : (bn.notice_type === "OVERDUE_1D" ? "bass-badge--err" : "bass-badge--info")}">
            ${bn.status === "ACKNOWLEDGED" ? "확인 완료" : (bn.notice_type === "OVERDUE_1D" ? `미납 ${fmtWon(bn.amount_due)}` : `예정액 ${fmtWon(bn.amount_due)}`)}
          </span>
        </div>
        <div style="font-size:13px;margin-top:8px;line-height:1.5;">${Bass.escapeHtml(bn.message)}</div>
        <div class="bass-muted" style="font-size:12px;margin-top:4px;">💡 매월 납부를 잊지 않도록 은행 앱에서 위 계좌로 <strong>자동이체</strong>를 등록해 두길 권합니다. (카드·페이 결제는 추후 지원 예정)</div>
        <div class="bass-row" style="margin-top:10px;gap:8px;flex-wrap:wrap;">
          <button class="bass-btn bass-btn--sm bass-btn--primary btn-jump-pay" data-amt="${bn.amount_due}" type="button">💳 ${fmtWon(bn.amount_due)} 즉시 납부하기</button>
          ${bn.status !== "ACKNOWLEDGED" ? `<button class="bass-btn bass-btn--sm btn-ack-bn" data-id="${bn.id}" type="button">✅ 통보 내용 확인 완료</button>` : ""}
        </div>
      </div>`).join(""), "도착한 납입 안내·미납 통보가 없습니다.");
  }

  function buildExpiryHtml(showExpiryCard, ct, ew, ec) {
    const inner = showExpiryCard ? `
      <div class="bass-card no-print" style="margin-bottom:14px;border-left:4px solid var(--warn);">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <div>
            <h3 style="margin:0;">📅 만기 6~2개월 전 전출계획 확인 & 연장 재계약 예고</h3>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">
              계약 만기일: <strong>${Bass.escapeHtml(ct.expiry_date || "-")}</strong> (D-${ew ? ew.days_to_expiry : "-"})
              ${ew ? ` · 법정 통지마감(만기 2개월 전): <strong>${Bass.escapeHtml(ew.notice_deadline_date)}</strong>` : ""}
            </div>
          </div>
          <span class="bass-badge ${ec && (ec.status === "RENEWAL_ACKNOWLEDGED" || ec.status === "STAY_CONFIRMED") ? "bass-badge--ok" : "bass-badge--warn"}">
            ${ec ? (
              ec.status === "AWAITING_TENANT" ? "📨 임대인 전출계획 확인 요청 도착" :
              ec.status === "MOVEOUT_PLANNED" ? `📦 만기전출 예정 회신됨 (${Bass.escapeHtml(ec.planned_move_out_date)})` :
              ec.status === "STAY_CONFIRMED" ? "🏠 전출의사 없음 회신 완료" :
              ec.status === "RENEWAL_PREVIEWED" ? "📝 임대인 연장 재계약 예고 도착" :
              ec.status === "RENEWAL_ACKNOWLEDGED" ? "✅ 연장 재계약 예고 조건 동의 완료" : Bass.escapeHtml(ec.status)
            ) : "⚖️ 만기 6~2개월 전 사전확인 구간"}
          </span>
        </div>

        <div class="field-grid" style="margin-top:10px;">
          <div>
            <label class="bass-label">전출(퇴실) 희망 시 예정일 (거주 연장 시 자동 무시)</label>
            <input id="expMoveOutDate" type="date" class="bass-input" value="${Bass.escapeHtml((ec && ec.planned_move_out_date) || ct.expiry_date || "")}">
          </div>
          <div>
            <label class="bass-label">임대인 전달 메모 (선택)</label>
            <input id="expTenantMemo" class="bass-input" value="${Bass.escapeHtml((ec && ec.tenant_memo) || "")}" placeholder="예: 전출 의사 없으며 동일 조건으로 1년 더 거주 희망합니다.">
          </div>
        </div>
        <div class="bass-row" style="margin-top:8px;flex-wrap:wrap;gap:8px;">
          <button id="btnPlanStay" class="bass-btn bass-btn--primary" type="button">🏠 전출의사 없음 (거주 연장 희망 회신)</button>
          <button id="btnPlanMoveOut" class="bass-btn" type="button">📦 만기 전출(퇴실) 예정 회신</button>
        </div>

        ${ec && (ec.status === "RENEWAL_PREVIEWED" || ec.status === "RENEWAL_ACKNOWLEDGED") ? `
          <div class="listing-card" style="margin:12px 0 0;border-color:var(--primary-2);">
            <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
              <strong style="font-size:15px;">📝 임대인 연장 재계약 예고장 (${ec.renewal_type === "SAME_TERMS" ? "종전 동일조건 연장" : "법정 5% 상한 이내 조정"})</strong>
              <span class="bass-badge ${ec.status === "RENEWAL_ACKNOWLEDGED" ? "bass-badge--ok" : "bass-badge--info"}">${ec.status === "RENEWAL_ACKNOWLEDGED" ? "확인·동의 완료" : "임차인 확인 대기"}</span>
            </div>
            <div style="font-size:13.5px;margin-top:8px;line-height:1.6;">
              • 보증금: ${fmtWon(ec.current_deposit)} ➔ <strong>${fmtWon(ec.proposed_deposit)}</strong> (${ec.deposit_increase_pct >= 0 ? "+" : ""}${ec.deposit_increase_pct}%)<br>
              • 월세 / 관리비: ${fmtWon(ec.current_monthly_rent)} ➔ <strong>${fmtWon(ec.proposed_monthly_rent)}</strong> (${ec.rent_increase_pct >= 0 ? "+" : ""}${ec.rent_increase_pct}%) / 관리비 <strong>${fmtWon(ec.proposed_maintenance_fee)}</strong><br>
              • 예정 연장기간: <strong>${ec.proposed_term_months}개월</strong>
              ${ec.renewal_note ? `<br>• 임대인 안내: <span class="bass-muted">${Bass.escapeHtml(ec.renewal_note)}</span>` : ""}
            </div>
            <div class="bass-row" style="margin-top:10px;flex-wrap:wrap;gap:8px;">
              ${ec.status !== "RENEWAL_ACKNOWLEDGED" ? `<button id="btnAckRenewal" class="bass-btn bass-btn--primary" type="button">✅ 연장 재계약 예고 조건 확인·동의</button>` : ""}
              ${ec.cosign_session_id ? `<a class="bass-btn bass-btn--sm ${ec.status === "RENEWAL_ACKNOWLEDGED" ? "bass-btn--primary" : ""}" href="/rent3_contract/?session=${encodeURIComponent(ec.cosign_session_id)}&role=tenant">🤝 스마트 연장계약방 즉시 입장 (참여코드 ${Bass.escapeHtml(ec.cosign_session_code)})</a>` : ""}
            </div>
          </div>
        ` : ""}
      </div>` : "";
    return blk(inner, "만기 6~2개월 전부터 이곳에서 전출 계획을 알리고 연장 재계약 예고를 확인할 수 있습니다.");
  }

  function buildCheckoutHtml(co, t) {
    const inner = co ? `
      <div class="bass-card no-print" style="margin-bottom:14px;border-color:var(--warn);">
        ${co.status === "REQUESTED" ? `<h3>🚪 퇴실 신청이 접수되었습니다</h3><p class="bass-muted" style="font-size:13px;">임대인이 점검 후 정산서를 보냅니다. 📄 <a href="?tenant=${t.id}&svc=cert">연말정산 납부확인서</a>는 퇴실 전에 미리 내려받아 두세요.</p>` : co.status === "REVISING" ? `<h3>✏️ 퇴실 정산서를 수정하고 있습니다</h3><p class="bass-muted" style="font-size:13px;line-height:1.7;">임대인이 정산서를 수정하고 있어 내용을 잠시 숨겼습니다. 수정이 끝나 <strong>게시되면 알려 드립니다</strong>(🔔·채팅). 그때 항목을 확인하고, 다르면 이의 제기로 협의하세요.</p>` : `
        <h3>🚪 퇴실 보증금 정산 명세서 (실반환 예정액: ${fmtWon(co.refund_amount)})</h3>
        ${coItemsHtml(co)}
        ${Number(co.early_rent_deduction || 0) > 0 ? `<p class="bass-muted" style="font-size:13px;line-height:1.6;">ℹ️ 계약 만기 전에 퇴실하셔서, <strong>${Bass.escapeHtml(co.liability_end_date || "")}</strong>(${co.liability_reason === "NEW_TENANT" ? "새 임차인이 입주하기 전날" : "계약 만기일"})까지는 월세를 부담하는 것으로 정산됩니다. 아직 내지 않은 월세는 위 표의 <strong>미납 임차료·일할 계산 임차료</strong>로 보증금에서 공제됩니다.${Number(co.early_partial_days || 0) > 0 ? ` 한 달 기간 중간에 끝나는 ${co.early_partial_days}일분은 (경과 일수 × 월 임차료) ÷ 30으로 계산합니다.` : ""}</p>` : ""}
        ${Number(co.shortfall_amount || 0) > 0 ? `<p style="font-size:13px;color:var(--err);">공제액이 보증금보다 ${fmtWon(co.shortfall_amount)} 많아, 이 금액은 따로 정산해야 합니다.</p>` : ""}
        <p style="font-size:13px;">📄 퇴실하면 로그인 수단이 정리됩니다. <a href="?tenant=${t.id}&svc=cert">연말정산 납부확인서</a>를 미리 내려받아 두세요(퇴실 후에도 다음 해 2월 말까지 조회는 가능).</p>`}
        ${co.status === "CALCULATED" ? `
        ${co.tenant_checked_at ? `
          <div class="bass-muted" style="font-size:13px;margin-top:6px;">✅ 정산 내역을 확인했습니다. 반환받을 계좌를 입력하고 동의 서명을 해 주세요.</div>
          <div class="field-grid" style="margin-top:8px;">
            <input id="coBank" class="bass-input" value="${Bass.escapeHtml(t.account_number || "")}" placeholder="반환받을 은행 계좌번호">
            <input id="coHolder" class="bass-input" value="" placeholder="예금주 (계약자 본인 ${Bass.escapeHtml(t.name)})">
            <input id="coSig" class="bass-input" value="${Bass.escapeHtml(t.name)} (동의서명)" placeholder="동의 전자서명">
            <button id="btnAgreeCo" data-id="${co.id}" class="bass-btn bass-btn--primary" type="button">✍️ 계좌 제출 및 동의 서명</button>
            <button id="btnDisputeCo" data-id="${co.id}" class="bass-btn" type="button">⚠️ 이의 제기 (채팅·통화로 협의)</button>
          </div>
        ` : `
          <div class="bass-row" style="gap:8px;margin-top:8px;flex-wrap:wrap;">
            <button id="btnCheckCo" data-id="${co.id}" class="bass-btn bass-btn--primary" type="button" style="min-height:48px;">✅ 정산 내역 확인</button>
            <button id="btnDisputeCo" data-id="${co.id}" class="bass-btn" type="button" style="min-height:48px;">⚠️ 이의 제기 (채팅·통화로 협의)</button>
          </div>
          <p class="bass-muted" style="font-size:12.5px;">위 정산 내역을 확인하면 임대인에게 알리고, 이어서 반환받을 계좌를 입력합니다. 내용이 다르면 이의 제기로 협의하세요.</p>
        `}
        ` : co.status === "AGREED" ? `<span class="bass-badge bass-badge--ok">동의 완료 — 임대인 송금 대기 중</span> <button id="btnDisputeCo" data-id="${co.id}" class="bass-btn bass-btn--sm" type="button">⚠️ 이의 제기</button>`
        : co.status === "PAID" ? `<div style="font-size:14px;line-height:1.7;">💸 임대인이 ${fmtWon(co.refund_amount)}을 송금했다고 표시했습니다. 입금을 확인해 주세요. (표시 후 7일 안에 이의가 없으면 자동 확정)</div>
          <div class="bass-row" style="gap:8px;margin-top:8px;"><button id="btnReceivedCo" data-id="${co.id}" class="bass-btn bass-btn--primary" type="button" style="min-height:48px;">✅ 받았습니다</button><button id="btnDisputeCo" data-id="${co.id}" class="bass-btn" type="button" style="min-height:48px;">❌ 못 받았습니다</button></div>`
        : co.status === "DISPUTED" ? `<span class="bass-badge bass-badge--warn">이의 접수 — 임대인과 채팅·통화로 협의 중</span><div class="bass-muted" style="font-size:13px;">${Bass.escapeHtml(co.dispute_note || "")}</div>` : ""}
      </div>` : `
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <h3>🚪 퇴실 신청</h3>
        <p class="bass-muted" style="font-size:13px;">퇴실을 신청하면 임대인이 점검 후 정산서를 보냅니다. 퇴실하면 로그인 수단이 정리되니 <strong>연말정산 납부확인서를 먼저 내려받아 두세요.</strong></p>
        <div class="field-grid"><input id="coWant" class="bass-input" type="date" aria-label="퇴실 희망일"><input id="coMemo" class="bass-input" placeholder="메모(선택)"><button id="btnRequestCo" class="bass-btn bass-btn--primary" type="button">🚪 퇴실 신청</button></div>
      </div>`;
    return blk(inner, "받은 퇴실 정산 명세서가 없습니다.");
  }

  function buildPaperHtml(ct) {
    const pdfCard = ct && ct.id ? `
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <h3 style="margin:0;">📄 서버 보관 스마트 계약서 PDF</h3>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">
              체결일 ${Bass.escapeHtml(ct.contract_date || "-")} · 전출 후 다음 해 2월 말 연말정산 기간까지 언제든 내려받을 수 있습니다.
            </div>
          </div>
          <button id="btnDownloadMyContractPdf" data-cid="${Bass.escapeHtml(ct.id)}" data-room="${Bass.escapeHtml(ct.room_no || "")}" data-date="${Bass.escapeHtml(ct.contract_date || "")}" class="bass-btn bass-btn--sm bass-btn--primary" type="button">📥 계약서 PDF 다운로드</button>
        </div>
      </div>` : "";
    const inner = ct && ct.contract_photo_file ? `
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <div class="bass-row" style="justify-content:space-between;">
          <div>
            <h3 style="margin:0;">📸 공인중개사 입회 지면계약서 원본 사본</h3>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">
              중개업소: <strong>${Bass.escapeHtml((ct.broker_info && ct.broker_info.agency_name) || "공인중개사사무소")}</strong>
              ${ct.broker_info && ct.broker_info.agent_name ? ` (대표 ${Bass.escapeHtml(ct.broker_info.agent_name)})` : ""}
              · 특약: ${Bass.escapeHtml(ct.special_terms || "-")}
            </div>
          </div>
          <button id="btnOpenContractPhoto" data-cid="${Bass.escapeHtml(ct.id)}" class="bass-btn bass-btn--sm bass-btn--primary" type="button">🔍 계약서 원본 열기/다운로드</button>
        </div>
        ${String(ct.contract_photo_file).toLowerCase().endsWith(".pdf")
          ? `<div class="bass-muted" style="margin-top:8px;font-size:13px;">PDF 스캔본 계약서가 보관되어 있습니다. 우측 상단 버튼으로 확인하세요.</div>`
          : `<img id="imgContractPhotoPreview" alt="내 호실 임대차계약서 사본" style="max-width:100%;max-height:320px;border-radius:12px;border:1px solid var(--border);margin-top:10px;background:#fff;display:none;">`}
      </div>` : "";
    return blk(pdfCard + inner, "보관된 계약서가 없습니다.");
  }

  function buildCertHtml(cert) {
    const inner = cert ? `
      <div class="bass-card no-print" style="margin-bottom:8px;">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <h3 style="margin:0;">🧾 연말정산 월세 세액공제 참고용 납부확인서 (관리비 제외 순수 월세 기준)</h3>
            <div class="bass-muted" style="font-size:12.5px;">
              공제대상 순수 월세: <strong>${fmtWon(cert.rent_only_paid ?? cert.total_paid)}</strong> (관리비 ${fmtWon(cert.maintenance_paid || 0)} 제외) ·
              예상 세액공제: 총급여 5,500만 이하(17%) <strong>${fmtWon(cert.estimated_tax_credit_17pct)}</strong> / 5,500만~8,000만 이하(15%) <strong>${fmtWon(cert.estimated_tax_credit_15pct || 0)}</strong>
            </div>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">
              💡 ${Bass.escapeHtml(cert.guidance_notice || "월세 세액공제는 임대차계약서 사본과 계좌이체 내역으로 신청하며, 임대인의 법정 증명서 발급 의무는 없습니다.")}
            </div>
          </div>
          <button onclick="window.print()" class="bass-btn bass-btn--primary" type="button">🖨️ 납부확인서 A4 인쇄 / PDF</button>
        </div>
      </div>
      <article class="cert-paper">
        <div style="display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px;">
          <div>
            <h2 style="margin:0;color:#000;">월세 납부 내역 확인서 (${cert.tax_year}년 귀속 · 연말정산 참고용)</h2>
            <div style="font-size:12px;">문서번호: ${Bass.escapeHtml(cert.certificate_no)} · 근거: ${Bass.escapeHtml(cert.statute)}</div>
          </div>
          <div style="border:2px solid #b91c1c;color:#b91c1c;padding:6px 10px;font-weight:800;font-size:12px;">확인필<br>${Bass.escapeHtml(cert.lessor.building_name)}</div>
        </div>
        <table>
          <tr><th>임대인</th><td>${Bass.escapeHtml(cert.lessor.name)} (${cert.lessor.business_number ? `사업자 ${Bass.escapeHtml(cert.lessor.business_number)}` : "개인임대/미등록"})</td><th>임차인</th><td>${Bass.escapeHtml(cert.tenant.name)} (${Bass.escapeHtml(cert.tenant.room_no)}호)</td></tr>
          <tr><th>임대 목적물 주소</th><td colspan="3">${Bass.escapeHtml(cert.lessor.address)}</td></tr>
          <tr><th>계약기간</th><td>${Bass.escapeHtml(cert.contract.move_in_date)} ~ ${Bass.escapeHtml(cert.contract.expiry_date)}</td><th>계약 접수번호</th><td>${Bass.escapeHtml(cert.contract.fixed_date_no || "-")} <span class="bass-muted" style="font-size:11px;">(접수번호, 확정일자 아님)</span></td></tr>
          <tr><th>연간 순수 월세 납입액<br><span style="font-size:11px;font-weight:400;">(관리비 ${fmtWon(cert.maintenance_paid || 0)} 제외)</span></th><td><strong>${fmtWon(cert.rent_only_paid ?? cert.total_paid)}</strong><br><span style="font-size:11px;">(총 납부액 ${fmtWon(cert.total_paid)})</span></td><th>예상 세액공제(참고치)</th><td><strong>17%: ${fmtWon(cert.estimated_tax_credit_17pct)}</strong> (총급여 5,500만 이하)<br><strong>15%: ${fmtWon(cert.estimated_tax_credit_15pct || 0)}</strong> (총급여 5,500만~8,000만)</td></tr>
        </table>
        <table>
          <thead><tr><th>귀속년월</th><th>납부일자</th><th>납부수단</th><th>현금영수증 승인번호(실제 발급분만)</th><th>순수 월세(공제대상)</th><th>관리비(제외)</th><th>납부합계</th></tr></thead>
          <tbody>
            ${(cert.payments || []).map((p) => `<tr><td>${Bass.escapeHtml(p.billing_month)}</td><td>${Bass.escapeHtml(p.paid_date)}</td><td>${Bass.escapeHtml(p.method)}</td><td>${Bass.escapeHtml(p.cash_receipt_no || "계좌이체 증빙(미발급)")}</td><td><strong>${fmtWon(p.rent_amount ?? p.amount)}</strong></td><td>${fmtWon(p.maintenance_amount || 0)}</td><td>${fmtWon(p.amount)}</td></tr>`).join("")}
          </tbody>
        </table>
        <div style="font-size:11.5px;margin-top:8px;color:#334155;">
          ※ ${Bass.escapeHtml(cert.guidance_notice || "")}
        </div>
      </article>` : "";
    return blk(inner, "납부확인서를 만들 월세 납부 내역이 아직 없습니다.");
  }

  function bindMyhomeEvents(t, ct) {
    document.getElementById("btnTnMsgSend").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const inp = document.getElementById("tnMsgInput");
        const text = inp.value.trim();
        if (!text) { Bass.updateAppAlert("warning", "내용을 입력해 주세요."); return; }
        await Bass.api(APP_ID, `/myhome/${encodeURIComponent(t.id)}/messages`, { method: "POST", body: { body: text } });
        inp.value = "";
        await T.loadTenantMessages();
      });
    });
    document.getElementById("btnSvcBack").addEventListener("click", () => T.go("home"));
    elMyhome.querySelectorAll(".btn-todo").forEach((bt) => bt.addEventListener("click", () => {
      if (bt.dataset.go === "pay") {
        const inp = document.getElementById("payAmtInput");
        if (inp) { inp.scrollIntoView({ behavior: "smooth", block: "center" }); inp.focus(); }
      } else {
        T.go(bt.dataset.go);
      }
    }));

    const btnOpenPhoto = document.getElementById("btnOpenContractPhoto");
    const imgPhotoPrev = document.getElementById("imgContractPhotoPreview");
    if (btnOpenPhoto && ct && ct.id) {
      const fetchPhotoBlobUrl = async () => {
        const headers = {};
        const tk = Bass.token();
        if (tk) headers["Authorization"] = "Bearer " + tk;
        const resp = await fetch(`${Bass.apiBase(APP_ID)}/contracts/${encodeURIComponent(ct.id)}/photo`, { headers });
        if (!resp.ok) throw new Error("계약서 사본을 불러올 수 없습니다.");
        const blob = await resp.blob();
        return URL.createObjectURL(blob);
      };
      if (imgPhotoPrev) {
        fetchPhotoBlobUrl().then((url) => {
          imgPhotoPrev.src = url;
          imgPhotoPrev.style.display = "block";
        }).catch(() => {});
      }
      btnOpenPhoto.addEventListener("click", () => {
        fetchPhotoBlobUrl().then((url) => {
          window.open(url, "_blank", "noopener");
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        }).catch(Bass.showError);
      });
    }

    document.querySelectorAll(".btn-ins-proof").forEach((btn) => btn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const issuer = window.prompt("보증기관 (예: HUG, SGI서울보증)");
        if (!issuer) return;
        const no = window.prompt("증권번호 또는 가입 접수번호");
        if (!no) return;
        const res = await Bass.api(APP_ID, `/myhome/${t.id}/insurance-proof`, { method: "POST", body: { issuer, policy_no: no } });
        Bass.updateAppAlert("success", res.message);
        await loadMyhome();
      });
    }));

    document.getElementById("btnToggleDl").addEventListener("click", () => {
      S.showDoorlock = !S.showDoorlock;
      loadMyhome().catch(Bass.showError);
    });

    document.getElementById("btnSaveCar").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/myhome/${t.id}/vehicle`, {
          method: "POST",
          body: { car_number: document.getElementById("carNoInput").value },
        });
        Bass.updateAppAlert("success", res.message);
        await loadMyhome();
      });
    });

    if (window.R3Shell && R3Shell.isViaPin && R3Shell.isViaPin()) {
      // 간편 비밀번호로 들어온 상태: 서버가 막는 작업은 미리 비활성화하고 이유를 알려 준다
      ["btnAgreeCo", "btnCheckCo", "btnPlanStay", "btnPlanMoveOut", "btnAckRenewal"].forEach((id) => {
        const b = document.getElementById(id);
        if (b) {
          b.disabled = true;
          b.title = "아이디·비밀번호로 로그인해야 할 수 있습니다";
          b.insertAdjacentHTML("afterend", '<div class="bass-muted" style="font-size:12px;">🔐 이 작업은 아이디·비밀번호로 로그인해야 합니다.</div>');
        }
      });
    }

    document.getElementById("btnPayNow").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, `/myhome/${t.id}/transfer-notice`, {
          method: "POST",
          body: { amount: Number(document.getElementById("payAmtInput").value || 0) },
        });
        Bass.updateAppAlert(res.level || "success", res.message);
        await loadMyhome();
      });
    });

    document.getElementById("btnSubmitAs").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const title = document.getElementById("asTitle").value.trim();
        if (!title) {
          Bass.updateAppAlert("warning", "수리 요청 제목을 입력해 주세요.");
          return;
        }
        const res = await Bass.api(APP_ID, `/myhome/${t.id}/tickets`, {
          method: "POST",
          body: { category: document.getElementById("asCat").value, title, description: title },
        });
        Bass.updateAppAlert("success", res.message);
        await loadMyhome();
      });
    });

    const btnMyPdf = document.getElementById("btnDownloadMyContractPdf");
    if (btnMyPdf) {
      btnMyPdf.addEventListener("click", function () {
        Bass.withLock(this, () => downloadTenantContractPdf(t.id, btnMyPdf.dataset.cid || ct.id, ""));
      });
    }

    const btnCheckCo = document.getElementById("btnCheckCo");
    if (btnCheckCo) {
      btnCheckCo.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${btnCheckCo.dataset.id}/confirm-checked`, { method: "POST", body: {} });
          Bass.updateAppAlert("success", res.message);
          await loadMyhome();
        });
      });
    }
    const btnAgreeCo = document.getElementById("btnAgreeCo");
    if (btnAgreeCo) {
      btnAgreeCo.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${btnAgreeCo.dataset.id}/agree`, {
            method: "POST",
            body: {
              bank_account: document.getElementById("coBank").value,
              account_holder: document.getElementById("coHolder").value,
              signature: document.getElementById("coSig").value,
            },
          });
          Bass.updateAppAlert("success", res.message);
          await loadMyhome();
        });
      });
    }

    const btnRequestCo = document.getElementById("btnRequestCo");
    if (btnRequestCo) {
      btnRequestCo.addEventListener("click", function () {
        if (!window.confirm("퇴실을 신청할까요?\n퇴실이 확정되면 바로가기·간편 비밀번호가 정리됩니다. 연말정산 납부확인서는 먼저 내려받아 두세요.")) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/myhome/${encodeURIComponent(S.selectedTenantId)}/checkout/request`, {
            method: "POST",
            body: { desired_date: document.getElementById("coWant").value, memo: document.getElementById("coMemo").value },
          });
          Bass.updateAppAlert("success", res.message);
          await loadMyhome();
        });
      });
    }
    const btnReceivedCo = document.getElementById("btnReceivedCo");
    if (btnReceivedCo) {
      btnReceivedCo.addEventListener("click", function () {
        if (!window.confirm("보증금이 입금된 것을 확인하셨나요? 확인하면 퇴실이 확정됩니다.")) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${btnReceivedCo.dataset.id}/confirm-received`, { method: "POST", body: {} });
          Bass.updateAppAlert("success", res.message);
          await loadMyhome();
        });
      });
    }
    const btnDisputeCo = document.getElementById("btnDisputeCo");
    if (btnDisputeCo) {
      btnDisputeCo.addEventListener("click", function () {
        const note = window.prompt("이의 내용을 적어 주세요(예: 청소비가 과하다 / 입금을 받지 못했다).");
        if (!note || !note.trim()) return;
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/checkout/${btnDisputeCo.dataset.id}/dispute`, { method: "POST", body: { note: note.trim() } });
          Bass.updateAppAlert("success", res.message);
          await loadMyhome();
        });
      });
    }

    const btnPlanStay = document.getElementById("btnPlanStay");
    if (btnPlanStay) {
      btnPlanStay.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const memo = (document.getElementById("expTenantMemo") && document.getElementById("expTenantMemo").value) || "";
          const res = await Bass.api(APP_ID, `/myhome/${t.id}/expiry-plan`, {
            method: "POST",
            body: {
              tenant_plan: "STAY",
              tenant_memo: memo || "전출의사 없음 — 계속 거주 및 연장 희망",
              prelist_vacancy: false,
            },
          });
          Bass.updateAppAlert(res.level || "success", res.message);
          await loadMyhome();
        });
      });
    }

    const btnPlanMoveOut = document.getElementById("btnPlanMoveOut");
    if (btnPlanMoveOut) {
      btnPlanMoveOut.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const moveDate = (document.getElementById("expMoveOutDate") && document.getElementById("expMoveOutDate").value) || ct.expiry_date || "";
          const memo = (document.getElementById("expTenantMemo") && document.getElementById("expTenantMemo").value) || "";
          const res = await Bass.api(APP_ID, `/myhome/${t.id}/expiry-plan`, {
            method: "POST",
            body: {
              tenant_plan: "MOVE_OUT",
              planned_move_out_date: moveDate,
              tenant_memo: memo || `만기일(${moveDate}) 퇴실 예정`,
              prelist_vacancy: true,
            },
          });
          Bass.updateAppAlert(res.level || "success", res.message);
          await loadMyhome();
        });
      });
    }

    const btnAckRenewal = document.getElementById("btnAckRenewal");
    if (btnAckRenewal) {
      btnAckRenewal.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const memo = (document.getElementById("expTenantMemo") && document.getElementById("expTenantMemo").value) || "";
          const res = await Bass.api(APP_ID, `/myhome/${t.id}/acknowledge-renewal`, {
            method: "POST",
            body: { tenant_memo: memo },
          });
          Bass.updateAppAlert(res.level || "success", res.message);
          await loadMyhome();
        });
      });
    }

    elMyhome.querySelectorAll(".btn-ack-bn").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const res = await Bass.api(APP_ID, `/myhome/${t.id}/billing-notices/${btn.dataset.id}/acknowledge`, { method: "POST" });
          Bass.updateAppAlert(res.level || "success", res.message);
          await loadMyhome();
        });
      });
    });

    elMyhome.querySelectorAll(".btn-jump-pay").forEach((btn) => {
      btn.addEventListener("click", () => {
        T.go("home");
        const payInp = document.getElementById("payAmtInput");
        if (payInp) {
          payInp.value = btn.dataset.amt || payInp.value;
          payInp.scrollIntoView({ behavior: "smooth", block: "center" });
          payInp.focus();
        }
      });
    });
  }

  async function loadMyhome() {
    if (!S.selectedTenantId) {
      elMyhome.innerHTML = R3Shell.isAdminSession()
        ? `<div class="bass-card">관리인 계정입니다. 관리인 페이지의 <strong>원격 지원</strong>에서 호실을 골라 들어오세요. <a class="bass-btn bass-btn--sm" href="/rent3_admin/">← 관리인 페이지로</a></div>`
        : `<div class="bass-card">현재 활성 입주 세입자가 없습니다. '빈 집 찾기'에서 계약을 진행해 보세요.</div>`;
      return;
    }
    if (params.get("view") === "moved") {
      await renderMovedArchive();
      return;
    }
    const data = await Bass.api(APP_ID, `/myhome/${encodeURIComponent(S.selectedTenantId)}`);
    document.getElementById("poolBadge").textContent = `JSON Pool v${data.pool_revision}`;

    const t = data.tenant;
    const b = data.building || {};
    const r = data.room || {};
    const ct = data.contract || {};
    const lg = data.ledger || { months: [], total_unpaid: 0 };
    const cert = data.certificate;
    const co = data.pending_checkout;
    const ew = data.expiry_window;
    const ec = data.expiry_check;
    const bs = data.billing_schedule;
    const activeBns = (data.billing_notices || []).filter((x) => x.status !== "RESOLVED_PAID");
    const showExpiryCard = Boolean((ew && ew.in_6_to_2_months_window) || ec);

    const keysLockHtml = buildKeysLockHtml(data);
    const monthsHtml = buildMonthsHtml(lg);
    const todoHtml = buildTodoHtml(data, lg, co, ew, ec, activeBns);
    const contractLine = `<div class="bass-card no-print" style="margin-bottom:14px;font-size:13.5px;line-height:1.7;">
      <strong>내 계약</strong><br>보증금 ${fmtWon(ct.deposit)} · 월세 ${fmtWon(ct.monthly_rent)} · 관리비 ${fmtWon(ct.maintenance_fee)}<br>
      입주 ${Bass.escapeHtml(ct.move_in_date || "-")} · 만기 ${Bass.escapeHtml(ct.expiry_date || "-")}${lg.days_to_expiry != null ? ` (D-${lg.days_to_expiry})` : ""}</div>`;
    const transferNoticeHtml = (() => {
      const n = data.transfer_notice;
      if (!n) return "";
      if (n.status === "PENDING") return `<div class="bass-badge bass-badge--warn" style="margin-bottom:8px;">⏳ ${fmtWon(n.amount)} 이체 확인 대기 중</div>`;
      if (n.status === "REJECTED") return `<div class="bass-badge bass-badge--err" style="margin-bottom:8px;">입금 확인이 안 되어 반려되었습니다${n.reject_reason ? ` — ${Bass.escapeHtml(n.reject_reason)}` : ""}. 임대인에게 문의해 주세요.</div>`;
      return "";
    })();

    R3Shell.proxyBanner(`${b.building_name || ""} ${r.room_no || ""}호 ${t.name} (임차인 입장)`);   // 관리인 대리 접속 때만 보인다
    elMyhome.innerHTML = `
      <div class="svc-home-only">${keysLockHtml}</div>
      <div id="svcBack" class="bass-row no-print" style="gap:8px;margin:0 0 12px;display:none;"><button id="btnSvcBack" class="bass-btn bass-btn--sm" type="button">← 내 집</button><strong id="svcTitle" style="font-size:15px;"></strong></div>
      <section class="svc" data-svc="home">
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <div><strong>${Bass.escapeHtml(t.name)}</strong> 님의 마이홈 · ${Bass.escapeHtml(b.building_name || "")} ${Bass.escapeHtml(r.room_no || "")}호</div>
          <div class="bass-row" style="flex-wrap:wrap;gap:6px;">
            <span class="bass-badge ${(lg.overdue_unpaid ?? lg.total_unpaid) > 0 ? "bass-badge--err" : (lg.total_unpaid > 0 ? "bass-badge--warn" : "bass-badge--ok")}">${(lg.overdue_unpaid ?? lg.total_unpaid) > 0 ? `미납 ${fmtWon(lg.overdue_unpaid ?? lg.total_unpaid)}` : (lg.total_unpaid > 0 ? `🕒 납부 예정 ${fmtWon(lg.total_unpaid)}` : "미납 0원 (완납)")}</span>
            ${bs ? `<span class="bass-badge ${bs.is_pre_due_3d ? "bass-badge--warn" : "bass-badge--info"}">매월 ${bs.payment_day}일 납입 · 차기 ${Bass.escapeHtml(bs.upcoming_due_date)} (D-${bs.days_until_due})</span>` : ""}
            <span class="bass-badge ${ew && ew.in_6_to_2_months_window ? "bass-badge--warn" : "bass-badge--info"}">만기 D-${lg.days_to_expiry ?? "-"}${ew && ew.in_6_to_2_months_window ? " (6~2개월 통지구간)" : ""}</span>
            ${(data.messages_unread || 0) > 0 ? `<span class="bass-badge bass-badge--info">✉️ 새 채팅 ${data.messages_unread}</span>` : ""}
          </div>
        </div>
      </div>

      ${todoHtml}
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <h3 style="margin:0 0 8px;">💳 월세 납부 · 이체 알리기</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.6;margin-bottom:8px;">임대인 계좌로 이체한 뒤 아래 [이체했어요]를 누르세요. <strong>임대인이 입금을 확인하면 납부로 기록됩니다.</strong></div>
        ${transferNoticeHtml}
        <div class="bass-row">
          <input id="payAmtInput" type="number" class="bass-input" style="width:170px;" value="${lg.total_unpaid > 0 ? lg.total_unpaid : (Number(ct.monthly_rent || 0) + Number(ct.maintenance_fee || 0))}">
          <button id="btnPayNow" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">💸 이체했어요</button>
        </div>
        <div class="bass-muted" style="font-size:12.5px;margin:12px 0 2px;">월별 납부 현황</div>
        <div style="margin:10px 0;">${monthsHtml}</div>
      </div>

      ${contractLine}
      </section>
      <section class="svc" data-svc="notice">${buildNoticesHtml(activeBns)}</section>
      <section class="svc" data-svc="expiry">${buildExpiryHtml(showExpiryCard, ct, ew, ec)}</section>
      <section class="svc" data-svc="checkout">${buildCheckoutHtml(co, t)}</section>
      <section class="svc" data-svc="paper">${buildPaperHtml(ct)}</section>
      <section class="svc" data-svc="as">
      <div class="bass-card no-print" style="margin-bottom:14px;">
        <h3>🔧 1:1 시설 수리(A/S) 요청 접수</h3>
        <div class="field-grid" style="margin:10px 0;">
          <select id="asCat" class="bass-select">
            <option value="설비/배관">설비/배관</option>
            <option value="에어컨/냉난방">에어컨/냉난방</option>
            <option value="전기/조명">전기/조명</option>
            <option value="도어락">디지털 도어락</option>
          </select>
          <input id="asTitle" class="bass-input" placeholder="수리 요청 제목 (예: 욕실 샤워기 호스 누수)">
        </div>
        <button id="btnSubmitAs" class="bass-btn" type="button">📩 임대인에게 수리 요청 보내기</button>
        <div style="margin-top:10px;">
          ${(data.tickets || []).map((tk) => `<div style="font-size:12.5px;padding:6px 0;border-bottom:1px solid var(--border);">[${tk.status}] ${Bass.escapeHtml(tk.title)} ${tk.vendor_name ? `— 배정: ${Bass.escapeHtml(tk.vendor_name)} (${Bass.escapeHtml(tk.visit_date)})` : ""}</div>`).join("")}
        </div>
      </div>
      </section>
      <section class="svc" data-svc="cert">${buildCertHtml(cert)}</section>
      <section class="svc" data-svc="messages">
        <div class="bass-card no-print">
          <h3 style="margin:0 0 6px;">💬 임대인과 채팅</h3>
          <div class="bass-muted" style="font-size:12.5px;margin-bottom:8px;">내 호실의 임대인과 주고받는 앱 안 대화입니다. 관리인에게 도움을 청할 때는 메뉴의 ‘관리인과 채팅’를 쓰세요.</div>
          <div id="tnMsgCall" style="margin-bottom:8px;"></div>
          <div id="tnMsgCo" style="margin-bottom:8px;"></div>
          <div id="tnMsgList" class="cm-list" style="max-height:50vh;"></div>
          <div id="tnMsgComposer" class="r3-chat-compose"${R3Shell.isAdminSession() ? " hidden" : ""}>
            <textarea id="tnMsgInput" class="bass-input" rows="2" placeholder="임대인에게 보낼 채팅"></textarea>
            <button id="btnTnMsgSend" class="bass-btn bass-btn--primary bass-btn--sm" type="button">보내기</button>
          </div>
          <div id="tnMsgNeg"></div>
        </div>
      </section>
      <section class="svc" data-svc="door">
        <div class="bass-card no-print" style="margin-bottom:14px;">
        <div class="field-grid" style="margin-top:14px;">
          <div class="listing-card" style="margin:0;">
            <div class="bass-muted" style="font-size:12px;">🔑 출입 · 와이파이 (계약 체결자 전용)</div>
            ${(data.keys && data.keys.locked) ? `<div class="bass-muted" style="font-size:12.5px;margin:6px 0;">🔒 도어락은 잠겨 있습니다. 화면 맨 위의 안내를 확인하세요.</div>` : ""}
            <div style="margin-top:6px;">세대 도어락: <strong>${S.showDoorlock ? Bass.escapeHtml(r.doorlock_pwd || t.doorlock_pwd) : "••••*"}</strong>
              <button id="btnToggleDl" class="bass-btn bass-btn--sm" style="margin-left:6px;" type="button">${S.showDoorlock ? "숨기기" : "보기"}</button>
            </div>
            <div style="font-size:12.5px;margin-top:4px;">공동현관: <code>${Bass.escapeHtml(b.common_entrance_pwd || "#1004*")}</code> · Wi-Fi: <code>${Bass.escapeHtml(b.wifi_info || "-")}</code></div>
          </div>

          <div class="listing-card" style="margin:0;">
            <div class="bass-muted" style="font-size:12px;">🚗 내 차량 건물 주차 등록</div>
            <div class="bass-row" style="margin-top:6px;">
              <input id="carNoInput" class="bass-input" style="flex:1;" value="${Bass.escapeHtml(t.car_number || "")}" placeholder="예: 12가 3456">
              <button id="btnSaveCar" class="bass-btn bass-btn--sm bass-btn--primary" type="button">등록</button>
            </div>
          </div>
        </div>
        </div>
      </section>
    `;

    const msgMenuBtn = document.getElementById("btnSvcMsg");
    if (msgMenuBtn) msgMenuBtn.textContent = "💬 임대인과 채팅" + ((data.messages_unread || 0) > 0 ? ` (${data.messages_unread})` : "");   // 안 읽은 수는 메뉴에도 보인다
    T.applyView();
    bindMyhomeEvents(t, ct);
  }

  async function loadListings() {
    const data = await Bass.api(APP_ID, "/listings");
    document.getElementById("poolBadge").textContent = `JSON Pool v${data.pool_revision}`;
    const allList = data.listings || [];

    const extractRegion = (addr) => {
      const parts = String(addr || "").trim().split(/\s+/).filter(Boolean);
      return parts.slice(0, 2).join(" ") || "기타";
    };
    const regions = Array.from(new Set(allList.map((r) => extractRegion(r.address)))).filter(Boolean);
    const buildings = Array.from(new Set(allList.map((r) => String(r.building_name || "").trim()))).filter(Boolean);
    const flt = S.listingFilter || (S.listingFilter = { region: "", depMax: 0, rentMax: 0, bldg: "", incomeMan: "", budgetWon: 0 });

    const renderListingCard = (r) => {
      const pdfUrl = r.terms_pdf_url || `/api/rent3/pool/listings/${encodeURIComponent(r.id)}/terms.pdf`;
      const imgUrl = r.image || "https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=800&q=80";
      const availRaw = String(r.available_from || "").trim();
      const availM = availRaw.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
      const moveInLabel = availM
        ? `입주예정일 : ${availM[1]}. ${String(Number(availM[2])).padStart(2, "0")}. ${String(Number(availM[3])).padStart(2, "0")}`
        : (r.is_pre_moveout_listing ? `입주예정일 : ${availRaw || "협의"}` : `⚡ ${availRaw || "즉시입주"}`);
      const spec = r.listing_spec || {};
      const hlTags = Array.isArray(spec.highlights) && spec.highlights.length
        ? spec.highlights.slice(0, 4)
        : [
            ...(((r.options || []).length > 0 || !("options" in spec)) ? ["풀 옵션"] : []),
            ...(spec.elevator !== "없음" ? ["엘리베이터 설치"] : []),
            "초역세권",
          ];
      return `
      <div class="listing-card">
        <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;margin-bottom:8px;">
          <div class="js-tn-detail" data-room-id="${Bass.escapeHtml(r.id)}" role="button" tabindex="0" style="position:relative;flex:0 0 180px;width:180px;aspect-ratio:4/3;border-radius:12px;overflow:hidden;cursor:pointer;background:#f1f5f9;">
            <img src="${Bass.escapeHtml(imgUrl)}" alt="${Bass.escapeHtml(r.building_name)} ${Bass.escapeHtml(r.room_no)}호" style="width:100%;height:100%;object-fit:cover;display:block;">
            <a href="${Bass.escapeHtml(pdfUrl)}" class="js-tn-detail" data-room-id="${Bass.escapeHtml(r.id)}" style="position:absolute;left:6px;right:6px;bottom:6px;background:rgba(15,23,42,.88);color:#fff;font-size:12px;font-weight:700;padding:5px 8px;border-radius:9999px;text-align:center;text-decoration:none;">📄 임대조건 PDF · 상세</a>
          </div>
          <div style="flex:1;min-width:200px;">
            <div class="bass-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
              <strong style="font-size:17px;">[${Bass.escapeHtml(r.building_name)}] ${Bass.escapeHtml(r.name || `${r.room_no}호`)}</strong>
              <div class="bass-row" style="gap:6px;flex-wrap:wrap;">
                <span class="bass-badge ${r.is_pre_moveout_listing || availM ? "bass-badge--warn" : "bass-badge--info"}">${Bass.escapeHtml(moveInLabel)}</span>
                ${r.clean_title
                  ? `<button type="button" class="bass-badge bass-badge--ok js-tn-registry" data-room-id="${Bass.escapeHtml(r.id)}" style="cursor:pointer;border:1px solid #86efac;" title="터치하면 등기부등본을 확인합니다">🛡️ 등기클린</button>`
                  : (r.lessor_registry_preview && r.lessor_registry_preview.has_file
                    ? `<button type="button" class="bass-badge bass-badge--info js-tn-registry" data-room-id="${Bass.escapeHtml(r.id)}" style="cursor:pointer;">📜 등기부 확인</button>`
                    : "")}
              </div>
            </div>
            <div class="bass-muted" style="font-size:13px;margin-top:3px;">${Bass.escapeHtml(r.address)} · ${r.floor}${r.total_floors ? `/${r.total_floors}` : ""}층 · 전용 ${r.area_sqm}㎡${r.direction ? ` · ${Bass.escapeHtml(r.direction)}` : ""}</div>
            <div style="font-size:16px;font-weight:800;margin:8px 0;color:var(--primary-2);">
              보증금 ${fmtWon(r.deposit)} / 월세 ${fmtWon(r.monthly_rent)} (관리비 ${fmtWon(r.maintenance_fee)}, ${Bass.escapeHtml(r.pay_timing)})
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 6px;">
              ${hlTags.map((tg) => `<span class="bass-badge" style="font-size:12px;">${Bass.escapeHtml(tg)}</span>`).join("")}
            </div>
            <div class="bass-muted" style="font-size:13px;">${Bass.escapeHtml(r.status_description)}</div>
          </div>
        </div>
        <div class="bass-row" style="flex-wrap:wrap;gap:6px;">
          ${r.active_cosign_session
            ? `<a class="bass-btn bass-btn--sm bass-btn--primary" href="/rent3_contract/?session=${encodeURIComponent(r.active_cosign_session.id)}&role=tenant">💬 진행 중인 스마트 계약 입장(코드 ${Bass.escapeHtml(r.active_cosign_session.session_code)})</a>`
            : (r.contract_in_progress
              ? `<button class="bass-btn bass-btn--sm" type="button" disabled style="opacity:.55;cursor:not-allowed;">🔒 다른 분과 계약 진행 중</button>`
              : `<a class="bass-btn bass-btn--sm bass-btn--primary" href="/rent3_contract/?role=tenant&call_branch=${encodeURIComponent(r.branch)}&call_room=${encodeURIComponent(r.room_no)}">🤝 스마트 계약 시작</a>`)
          }
        </div>
      </div>`;
    };

    const drawFiltered = () => {
      const filtered = allList.filter((r) => {
        if (flt.region && extractRegion(r.address) !== flt.region) return false;
        if (flt.bldg && String(r.building_name || "").trim() !== flt.bldg) return false;
        if (flt.depMax > 0 && Number(r.deposit || 0) > flt.depMax) return false;
        if (flt.rentMax > 0 && Number(r.monthly_rent || 0) > flt.rentMax) return false;
        if (flt.budgetWon > 0 && (Number(r.monthly_rent || 0) + Number(r.maintenance_fee || 0)) > flt.budgetWon) return false;
        return true;
      });
      const countEl = document.getElementById("tnListCount");
      if (countEl) countEl.textContent = filtered.length === allList.length ? `${allList.length}실` : `${filtered.length} / ${allList.length}실`;
      const host = document.getElementById("tnListHost");
      if (!host) return;
      host.innerHTML = filtered.length
        ? filtered.map(renderListingCard).join("")
        : `<div class="bass-card" style="text-align:center;padding:24px;"><div class="bass-muted" style="font-size:13.5px;">선택하신 조건에 맞는 빈 집이 없습니다. 필터를 초기화해 보세요.</div></div>`;
      bindListingCards(host, allList);
    };

    elListings.innerHTML = `
      <div class="bass-row no-print" style="gap:8px;margin:0 0 12px;"><button id="btnBackHome" class="bass-btn bass-btn--sm" type="button">← 내 집</button><strong style="font-size:15px;">빈 집 찾기</strong></div>
      <div class="bass-card" style="margin-bottom:12px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <h3 style="margin:0;">📢 지금 계약 가능한 빈 집 (<span id="tnListCount">${allList.length}실</span>)</h3>
          <button id="tnFltReset" type="button" class="bass-btn bass-btn--sm">↺ 필터 초기화</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-bottom:8px;">
          <select id="tnFltRegion" class="bass-select" aria-label="지역 선택">
            <option value="">📍 지역 전체</option>
            ${regions.map((rg) => `<option value="${Bass.escapeHtml(rg)}" ${flt.region === rg ? "selected" : ""}>${Bass.escapeHtml(rg)}</option>`).join("")}
          </select>
          <select id="tnFltBldg" class="bass-select" aria-label="등록 건물 선택">
            <option value="">🏢 등록 건물 전체</option>
            ${buildings.map((bn) => `<option value="${Bass.escapeHtml(bn)}" ${flt.bldg === bn ? "selected" : ""}>${Bass.escapeHtml(bn)}</option>`).join("")}
          </select>
          <select id="tnFltDep" class="bass-select" aria-label="보증금 범위">
            <option value="0" ${!flt.depMax ? "selected" : ""}>💰 보증금 전체</option>
            <option value="3000000" ${flt.depMax === 3000000 ? "selected" : ""}>보증금 300만 이하</option>
            <option value="5000000" ${flt.depMax === 5000000 ? "selected" : ""}>보증금 500만 이하</option>
            <option value="10000000" ${flt.depMax === 10000000 ? "selected" : ""}>보증금 1,000만 이하</option>
            <option value="20000000" ${flt.depMax === 20000000 ? "selected" : ""}>보증금 2,000만 이하</option>
          </select>
          <select id="tnFltRent" class="bass-select" aria-label="월세 범위">
            <option value="0" ${!flt.rentMax ? "selected" : ""}>🏠 월세 전체</option>
            <option value="300000" ${flt.rentMax === 300000 ? "selected" : ""}>월세 30만 이하</option>
            <option value="400000" ${flt.rentMax === 400000 ? "selected" : ""}>월세 40만 이하</option>
            <option value="500000" ${flt.rentMax === 500000 ? "selected" : ""}>월세 50만 이하</option>
            <option value="700000" ${flt.rentMax === 700000 ? "selected" : ""}>월세 70만 이하</option>
          </select>
        </div>
        <details style="padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px solid var(--border);" ${flt.budgetWon > 0 ? "open" : ""}>
          <summary style="cursor:pointer;font-weight:800;font-size:13px;color:#1e3a8a;">🧮 내 수입 대비 알맞은 월세 찾기 ${flt.budgetWon > 0 ? `(적용 중: 월 ${fmtWon(flt.budgetWon)} 이하)` : ""}</summary>
          <div style="margin-top:8px;font-size:12.5px;color:#475569;">월 세후 소득(만원)을 입력하면 권장 주거비(소득의 30% 이내, 월세+관리비 기준)로 알맞은 빈 집을 찾아드립니다.</div>
          <div class="bass-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
            <input id="tnIncomeMan" type="number" min="50" max="5000" step="10" class="bass-input" style="flex:1;min-width:120px;" placeholder="월 소득 (만원, 예: 250)" value="${Bass.escapeHtml(flt.incomeMan || "")}">
            <button id="tnBudgetApply" type="button" class="bass-btn bass-btn--sm bass-btn--primary">🎯 예산 이내 보기</button>
            ${flt.budgetWon > 0 ? `<button id="tnBudgetClear" type="button" class="bass-btn bass-btn--sm">예산 해제</button>` : ""}
          </div>
          <div id="tnBudgetMsg" class="bass-muted" style="font-size:12.5px;margin-top:6px;font-weight:700;color:#1d4ed8;">${flt.budgetWon > 0 ? `✅ 월 소득 ${Bass.escapeHtml(flt.incomeMan)}만원 기준 권장 주거비: 월 ${fmtWon(flt.budgetWon)} 이하` : ""}</div>
        </details>
      </div>
      <div id="tnListHost"></div>
    `;

    document.getElementById("btnBackHome").addEventListener("click", () => T.go("home"));
    document.getElementById("tnFltRegion").addEventListener("change", (e) => { flt.region = e.target.value; drawFiltered(); });
    document.getElementById("tnFltBldg").addEventListener("change", (e) => { flt.bldg = e.target.value; drawFiltered(); });
    document.getElementById("tnFltDep").addEventListener("change", (e) => { flt.depMax = Number(e.target.value || 0); drawFiltered(); });
    document.getElementById("tnFltRent").addEventListener("change", (e) => { flt.rentMax = Number(e.target.value || 0); drawFiltered(); });
    document.getElementById("tnFltReset").addEventListener("click", () => {
      flt.region = ""; flt.bldg = ""; flt.depMax = 0; flt.rentMax = 0; flt.incomeMan = ""; flt.budgetWon = 0;
      loadListings();
    });
    document.getElementById("tnBudgetApply").addEventListener("click", () => {
      const v = Number(document.getElementById("tnIncomeMan").value || 0);
      if (!v || v < 50) { Bass.updateAppAlert("warning", "월 소득(만원)을 50 이상 입력해 주세요."); return; }
      flt.incomeMan = String(v);
      flt.budgetWon = Math.round((v * 10000) * 0.30);
      document.getElementById("tnBudgetMsg").textContent = `✅ 월 소득 ${v}만원 기준 권장 주거비(30%): 월 ${fmtWon(flt.budgetWon)} 이하`;
      drawFiltered();
    });
    const clrBtn = document.getElementById("tnBudgetClear");
    if (clrBtn) clrBtn.addEventListener("click", () => { flt.incomeMan = ""; flt.budgetWon = 0; loadListings(); });

    drawFiltered();
  }

  function bindListingCards(root, list) {
    root.querySelectorAll(".js-tn-detail").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
        e.preventDefault();
        e.stopPropagation();
        const item = list.find((x) => x.id === el.dataset.roomId);
        if (item && window.R3ListingModal) {
          window.R3ListingModal.open(item, {
            rentNowLabel: item.active_cosign_session ? "🤝 열린 스마트 계약방 입장" : "🤝 스마트 계약 시작",
            onRentNow: (r) => {
              if (r.contract_in_progress && !r.active_cosign_session) {
                Bass.updateAppAlert("warning", "현재 다른 임차인과 계약이 진행 중인 호실입니다.");
                return;
              }
              window.location.href = r.active_cosign_session
                ? `/rent3_contract/?session=${encodeURIComponent(r.active_cosign_session.id)}&role=tenant`
                : `/rent3_contract/?role=tenant&call_branch=${encodeURIComponent(r.branch)}&call_room=${encodeURIComponent(r.room_no)}`;
            },
          });
        }
      });
    });
    root.querySelectorAll(".js-tn-registry").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list.find((x) => x.id === btn.dataset.roomId);
        if (item && window.R3ListingModal && window.R3ListingModal.openRegistryPreview) {
          window.R3ListingModal.openRegistryPreview(item, {
            rentNowLabel: item.active_cosign_session ? "🤝 열린 스마트 계약방 입장" : "🤝 검토 완료 · 스마트 계약 시작",
            onRentNow: (r) => {
              if (r.contract_in_progress && !r.active_cosign_session) {
                Bass.updateAppAlert("warning", "현재 다른 임차인과 계약이 진행 중인 호실입니다.");
                return;
              }
              window.location.href = r.active_cosign_session
                ? `/rent3_contract/?session=${encodeURIComponent(r.active_cosign_session.id)}&role=tenant`
                : `/rent3_contract/?role=tenant&call_branch=${encodeURIComponent(r.branch)}&call_room=${encodeURIComponent(r.room_no)}`;
            },
          });
        }
      });
    });
    root.querySelectorAll(".btn-send-inq").forEach((btn) => {
      btn.addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const roomNo = btn.dataset.room;
          const name = root.querySelector(`.inq-name[data-room="${roomNo}"]`).value.trim() || "예비임차인";
          const msg = root.querySelector(`.inq-msg[data-room="${roomNo}"]`).value.trim();
          const res = await Bass.api(APP_ID, "/inquiries", {
            method: "POST",
            body: { branch: btn.dataset.branch, room_no: roomNo, sender_name: name, message: msg },
          });
          Bass.updateAppAlert("success", res.message);
        });
      });
    });
  }

  Object.assign(T, { loadMyhome, loadListings });
})();
