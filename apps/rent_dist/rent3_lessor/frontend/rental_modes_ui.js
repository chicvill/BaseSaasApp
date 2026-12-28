/* apps/rent_dist/rent3_lessor/frontend/rental_modes_ui.js — 7가지 확장 임대·관리 유형 전용 모달 UI.
 *
 * 1) 공동명의(부부·가족) 지분별 종소세 분배 및 지분 설정
 * 2) 상가임대차 보호법 관제(3기 연체·10년 갱신·환산보증금 5%·권리금 보호) + 계량기 검침 정산
 * 3) 위탁관리 소유자 월 정산서(수납 - 수수료 - 수선비) + 전대차 동의서 메모
 * 4) 단기임대 · 고시원 입퇴실 현황판 + 일/주/월 선불 요금 계산기
 * 5) 비주거 특수자산(주차장·창고·지산·토지) 대장 관리 + 무료 토지대장 AI 링크
 * 6) 공공지원 3자 계약(LH·SH 전세임대/사회주택) 보증금 분리 원장
 * 7) 종중 · 종교단체 · 비영리법인 수익사업 회계 분리 · 준비금 추정
 */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const { APP_ID, state: S, fmtWon, openModal, closeModal } = L;
  const E = (s) => Bass.escapeHtml(s == null ? "" : String(s));

  async function fetchModesOverview(mode, ym) {
    const q = new URLSearchParams({ branch: S.currentBranch });
    if (mode) q.set("mode", mode);
    if (ym) q.set("ym", ym);
    return Bass.api(APP_ID, `/modes/overview?${q.toString()}`);
  }

  function addDaysIso(baseIso, days) {
    const d = new Date(`${String(baseIso || "").slice(0, 10) || new Date().toISOString().slice(0, 10)}T00:00:00`);
    if (Number.isNaN(d.getTime())) return baseIso;
    d.setDate(d.getDate() + Number(days || 0));
    return d.toISOString().slice(0, 10);
  }

  // ── 1) 공동명의 지분별 종합소득세 분배 & 지분 설정 (N명 동적 편집 지원) ──────────
  async function showCoOwnerModal() {
    const d = await fetchModesOverview("co_ownership");
    const co = d.co_ownership || {};
    const owners = (co.owners && co.owners.length)
      ? co.owners
      : [{ name: "대표 소유자", share_pct: 50, is_representative: true }, { name: "공동 소유자", share_pct: 50, is_representative: false }];
    const rowHtml = (o, idx) => `<div class="co-edit-row" style="display:grid;grid-template-columns:1fr 90px 44px;gap:6px;margin-bottom:6px;align-items:center;">
      <input class="bass-input co-name" placeholder="${idx === 0 ? "대표 소유자명" : "공동 소유자명"}" value="${E(o.name || "")}">
      <input type="number" step="0.1" min="0.1" max="100" class="bass-input co-pct" placeholder="%" value="${o.share_pct ?? ""}">
      <button type="button" class="bass-btn bass-btn--sm co-rm" ${idx === 0 ? "disabled" : ""} style="min-height:40px;">✕</button>
    </div>`;
    const body = openModal("👫 공동명의(부부·가족) 지분별 종합소득세 분배", `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:13px;line-height:1.65;">
        <div>단독 신고 추정세액: <strong>${fmtWon(co.sole_tax_estimate || 0)}</strong> → 공동명의 합산: <strong style="color:#1d4ed8;">${fmtWon(co.split_tax_total || 0)}</strong></div>
        <div>예상 누진세율 절세 효과: <strong style="color:#15803d;">${fmtWon(co.estimated_tax_saving || 0)}</strong> ${co.share_valid ? '<span class="bass-badge bass-badge--ok">지분합 100%</span>' : `<span class="bass-badge bass-badge--warn">지분합 ${co.share_total_pct}% 확인 필요</span>`}</div>
      </div>
      <div style="overflow-x:auto;margin-bottom:10px;">
        <table class="bass-table" style="width:100%;font-size:12.5px;">
          <thead><tr><th>소유자</th><th>지분율</th><th>안분 수입</th><th>안분 경비</th><th>순소득</th><th>예상 종소세</th></tr></thead>
          <tbody>
            ${owners.map((o) => `<tr>
              <td><strong>${E(o.name)}</strong>${o.is_representative ? ' <span class="bass-badge bass-badge--info" style="font-size:12px;">대표</span>' : ""}</td>
              <td>${o.share_pct}%</td><td>${fmtWon(o.gross_revenue)}</td><td>${fmtWon(o.operating_expense)}</td>
              <td><strong>${fmtWon(o.noi)}</strong></td><td><strong>${fmtWon(o.estimated_tax)}</strong><br><span class="bass-muted" style="font-size:12px;">${E(o.bracket_label)}</span></td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="font-size:13px;">✏️ 공동소유자 지분 수정 (합계 100% · 2인 이상)</strong>
          <button id="btnCoAdd" type="button" class="bass-btn bass-btn--sm" style="min-height:36px;">+ 소유자 추가</button>
        </div>
        <div id="coRows">${owners.map((o, i) => rowHtml(o, i)).join("")}</div>
        <div id="coSumHint" class="bass-muted" style="font-size:12px;margin-bottom:6px;"></div>
        <button id="btnCoSave" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;">💾 공동명의 지분 저장</button>
      </div>
      <div class="bass-muted" style="font-size:12px;margin-top:8px;">${E(co.note || "")}</div>`);
    const rowsWrap = body.querySelector("#coRows");
    const sumHint = body.querySelector("#coSumHint");
    const updateSum = () => {
      const total = [...rowsWrap.querySelectorAll(".co-pct")].reduce((s, el) => s + Number(el.value || 0), 0);
      const ok = Math.abs(total - 100) <= 0.05;
      sumHint.innerHTML = `현재 지분 합계: <strong style="color:${ok ? "#15803d" : "#b45309"};">${Math.round(total * 100) / 100}%</strong> ${ok ? "✅" : "(100%에 맞춰 주세요)"}`;
    };
    const bindRow = (el) => {
      el.querySelector(".co-pct").addEventListener("input", updateSum);
      const rmBtn = el.querySelector(".co-rm");
      if (rmBtn) rmBtn.addEventListener("click", () => { if (!rmBtn.disabled) { el.remove(); updateSum(); } });
    };
    rowsWrap.querySelectorAll(".co-edit-row").forEach(bindRow);
    updateSum();
    body.querySelector("#btnCoAdd").addEventListener("click", () => {
      const tmp = document.createElement("div");
      tmp.innerHTML = rowHtml({ name: "", share_pct: 0 }, rowsWrap.children.length);
      const node = tmp.firstElementChild;
      rowsWrap.appendChild(node);
      bindRow(node);
      updateSum();
    });
    body.querySelector("#btnCoSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const list = [...rowsWrap.querySelectorAll(".co-edit-row")].map((row, idx) => ({
          name: row.querySelector(".co-name").value.trim(),
          share_pct: Number(row.querySelector(".co-pct").value || 0),
          is_representative: idx === 0,
        })).filter((x) => x.name && x.share_pct > 0);
        if (!list.length) { Bass.updateAppAlert("warning", "최소 1명 이상의 소유자와 지분율을 입력해 주세요."); return; }
        const cur = d.operating_profile || {};
        const own = Array.from(new Set([...(cur.ownership_options || []), "co_ownership"]));
        await Bass.api(APP_ID, "/modes/profile-config", {
          method: "POST",
          body: { branch: S.currentBranch, operating_profile: { ...cur, ownership_options: own, co_owners: list } },
        });
        Bass.updateAppAlert("success", "공동명의 지분 설정을 저장했습니다.");
        closeModal();
        await L.refresh();
        await showCoOwnerModal();
      });
    });
  }

  // ── 2) 상가임대차 보호법 관제 + 계량기 검침 정산 ───────────────────────────────
  async function showCommercialModal() {
    const d = await fetchModesOverview("commercial");
    const cm = d.commercial || {};
    const rows = cm.rooms || [];
    const body = openModal("🏪 상가임대차 보호법 관제 · 계량기 검침 정산", `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#fffbeb;border:1px solid #fde68a;font-size:12.5px;line-height:1.6;">
        <strong>📌 상가임대차 핵심 기준:</strong> 연체 해지 <strong>3기 차임 이상</strong>(주택은 2기) · 계약갱신요구권 <strong>최초 포함 10년</strong> · 권리금 회수 보호 <strong>만료 6개월 전~종료 시</strong> · 환산보증금(보증금+월세×100) 이내 시 5% 상한 적용<br>
        현재 3기 연체 주의 <strong>${cm.arrears_3term_count || 0}건</strong> · 권리금 보호 기간 중 <strong>${cm.premium_active_count || 0}건</strong>
      </div>
      <div style="overflow-x:auto;margin-bottom:12px;">
        <table class="bass-table" style="width:100%;font-size:12.5px;">
          <thead><tr><th>호실</th><th>임차인</th><th>환산보증금 / 5% 상한</th><th>연체(3기 기준)</th><th>10년 갱신 / 권리금</th></tr></thead>
          <tbody>
            ${rows.map((r) => `<tr>
              <td><strong>${E(r.room_no)}호</strong>${r.is_commercial ? '<br><span class="bass-badge bass-badge--warn" style="font-size:12px;">상가</span>' : ""}</td>
              <td>${E(r.tenant_name)}<br><span class="bass-muted" style="font-size:12px;">${fmtWon(r.deposit)} / ${fmtWon(r.monthly_rent)}</span></td>
              <td><strong>${fmtWon(r.conversion_deposit)}</strong><br><span class="bass-badge ${r.within_conversion_limit ? "bass-badge--ok" : "bass-badge--info"}" style="font-size:12px;">${r.within_conversion_limit ? "5% 상한 적용" : "환산초과(협의)"}</span></td>
              <td>${r.can_terminate_3terms ? `<span class="bass-badge bass-badge--err" style="font-size:12px;">⚠️ ${r.unpaid_terms}기 연체(해지사유)</span>` : `<span class="bass-muted">${r.unpaid_terms}기 (${fmtWon(r.unpaid_amount)})</span>`}</td>
              <td>10년한도: ${E(r.renewal_10y_limit || "-")}<br>${r.premium_window_active ? '<span class="bass-badge bass-badge--warn" style="font-size:12px;">권리금 보호기간</span>' : `<span class="bass-muted" style="font-size:12px;">만료 ${E(r.expiry_date || "-")}</span>`}</td>
            </tr>`).join("") || '<tr><td colspan="5" class="bass-muted">활성 계약이 없습니다.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13.5px;">⚡ 상가 · 호실 계량기 검침 정산 계산기</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">구분<select id="mtKind" class="bass-select"><option value="전기">전기(kWh)</option><option value="수도">수도(㎥)</option><option value="가스">가스(㎥)</option></select></label>
          <label class="r3-fld">전월 지침<input id="mtPrev" type="number" step="0.1" class="bass-input" value="1000"></label>
          <label class="r3-fld">당월 지침<input id="mtCurr" type="number" step="0.1" class="bass-input" value="1250"></label>
          <label class="r3-fld">단가(원)<input id="mtUnit" type="number" step="1" class="bass-input" value="160"></label>
          <label class="r3-fld">기본요금(원)<input id="mtBase" type="number" class="bass-input" value="6000"></label>
        </div>
        <button id="btnMtCalc" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">🧮 사용량 · 정산액 계산</button>
        <div id="mtResult" style="margin-top:8px;font-size:13px;"></div>
      </div>`);
    body.querySelector("#btnMtCalc").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/modes/meter-calc", {
          method: "POST",
          body: {
            items: [{
              kind: body.querySelector("#mtKind").value,
              prev_reading: Number(body.querySelector("#mtPrev").value || 0),
              curr_reading: Number(body.querySelector("#mtCurr").value || 0),
              unit_price: Number(body.querySelector("#mtUnit").value || 0),
              base_fee: Number(body.querySelector("#mtBase").value || 0),
            }],
          },
        });
        const it = (res.items || [])[0] || {};
        body.querySelector("#mtResult").innerHTML = `<div style="padding:8px 10px;border-radius:8px;background:#ecfdf5;border:1px solid #86efac;color:#14532d;">
          <strong>${E(it.kind)}</strong> 사용량 <strong>${it.usage}</strong> × 단가 ${fmtWon(it.unit_price)} + 기본료 ${fmtWon(it.base_fee)} = <strong style="font-size:15px;">${fmtWon(res.total_amount)}</strong>
        </div>`;
      });
    });
  }

  // ── 3) 위탁관리 소유자 월 정산서 + 전대차 동의서 ───────────────────────────────
  async function showEntrustedModal(ymArg) {
    const d = await fetchModesOverview("entrusted", ymArg);
    const en = d.entrusted || {};
    const body = openModal("🤝 위탁관리 소유자 월 정산서 · 전대차 관리", `
      <div class="bass-row" style="gap:8px;align-items:center;margin-bottom:8px;">
        <label class="r3-lbl" style="margin:0;">정산 월</label>
        <input id="enYm" type="month" class="bass-input" style="width:auto;" value="${E(en.ym || d.ym)}">
        <button id="btnEnLoad" type="button" class="bass-btn bass-btn--sm">조회</button>
      </div>
      <div class="bass-card" style="padding:12px;margin-bottom:10px;background:#f0fdf4;border:1px solid #86efac;font-size:13.5px;line-height:1.8;">
        <div>① 당월 총수납액: <strong>${fmtWon(en.collected_total)}</strong></div>
        <div>② 위탁 관리수수료 (${en.fee_rate_pct}%): <strong>− ${fmtWon(en.fee_total)}</strong> <span class="bass-muted" style="font-size:12px;">(공급가 ${fmtWon(en.fee_supply)} + 부가세 ${fmtWon(en.fee_vat)})</span></div>
        <div>③ 당월 건물 수선·공용경비: <strong>− ${fmtWon(en.expense_total)}</strong></div>
        <div style="margin-top:4px;padding-top:6px;border-top:1px solid #86efac;font-size:15px;">💰 소유자 정산 송금액: <strong style="color:#15803d;">${fmtWon(en.owner_payout)}</strong></div>
        ${en.owner_name || en.owner_account ? `<div class="bass-muted" style="font-size:12.5px;">송금 대상: ${E(en.owner_name || "-")} · ${E(en.owner_account || "계좌 미등록")}</div>` : ""}
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13px;">⚙️ 위탁 수수료 · 소유자 계좌 · 전대 동의 설정</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">원소유자(건물주) 성명<input id="enOwner" class="bass-input" value="${E(en.owner_name || "")}"></label>
          <label class="r3-fld">위탁 수수료율(%)<input id="enRate" type="number" step="0.5" class="bass-input" value="${en.fee_rate_pct ?? 5}"></label>
          <label class="r3-fld">소유자 송금 계좌<input id="enAcct" class="bass-input" value="${E(en.owner_account || "")}" placeholder="예: 국민 123-45-678901"></label>
          <label class="r3-fld">전대 동의서 확인 메모(전대차 시)<input id="enSubNote" class="bass-input" value="${E(en.sublease_consent_note || "")}" placeholder="예: 2026-01-01 원소유자 서면 동의서 보관"></label>
        </div>
        <button id="btnEnSave" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">💾 위탁·전대 설정 저장</button>
      </div>`);
    body.querySelector("#btnEnLoad").addEventListener("click", () => showEntrustedModal(body.querySelector("#enYm").value).catch(Bass.showError));
    body.querySelector("#btnEnSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const cur = d.operating_profile || {};
        const own = Array.from(new Set([...(cur.ownership_options || []), "entrusted_mgmt"]));
        await Bass.api(APP_ID, "/modes/profile-config", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            operating_profile: {
              ...cur,
              ownership_options: own,
              entrust_config: {
                owner_name: body.querySelector("#enOwner").value.trim(),
                fee_rate_pct: Number(body.querySelector("#enRate").value || 5),
                owner_account: body.querySelector("#enAcct").value.trim(),
                sublease_consent_note: body.querySelector("#enSubNote").value.trim(),
              },
            },
          },
        });
        Bass.updateAppAlert("success", "위탁관리·전대 설정을 저장했습니다.");
        closeModal();
        await showEntrustedModal(body.querySelector("#enYm").value);
      });
    });
  }

  // ── 4) 단기임대 · 고시원 입퇴실 현황판 + 선불 계산기 ────────────────────────────
  async function showShortTermModal() {
    const d = await fetchModesOverview("short_term");
    const st = d.short_term || {};
    const cfg = st.config || {};
    const rooms = st.rooms || [];
    const todayStr = (S.dash && S.dash.today) || new Date().toISOString().slice(0, 10);
    const defaultDays = cfg.billing_unit === "DAILY" ? 1 : (cfg.billing_unit === "WEEKLY" ? 7 : 30);
    const outStr = addDaysIso(todayStr, defaultDays);
    const body = openModal("🏨 단기임대 · 고시원 입퇴실 현황 & 선불 계산기", `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:13px;">
        즉시 입실 가능(공실) <strong>${st.vacant_count || 0}실</strong> · 7일 내 퇴실 임박 <strong style="color:#b45309;">${st.ending_soon_count || 0}실</strong> · 전체 ${rooms.length}실
      </div>
      <div style="max-height:220px;overflow:auto;margin-bottom:12px;">
        <table class="bass-table" style="width:100%;font-size:12.5px;">
          <thead><tr><th>호실</th><th>상태</th><th>입실자</th><th>입실일</th><th>퇴실 예정</th><th>요금</th></tr></thead>
          <tbody>
            ${rooms.map((r) => `<tr>
              <td><strong>${E(r.room_no)}호</strong></td>
              <td>${r.status === "VACANT" ? '<span class="bass-badge bass-badge--ok">즉시 입실</span>' : r.status === "ENDING_SOON" ? `<span class="bass-badge bass-badge--warn">퇴실 D-${r.days_left}</span>` : '<span class="bass-badge bass-badge--info">입실 중</span>'}</td>
              <td>${E(r.tenant_name || "-")}</td><td>${E(r.check_in || "-")}</td><td>${E(r.check_out || "-")}</td><td>${fmtWon(r.monthly_rent)}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13.5px;">🧮 단기 · 고시원 선불 요금 계산기</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">입실일<input id="stIn" type="date" class="bass-input" value="${E(todayStr)}"></label>
          <label class="r3-fld">퇴실일<input id="stOut" type="date" class="bass-input" value="${E(outStr)}"></label>
          <label class="r3-fld">과금 단위<select id="stUnit" class="bass-select">
            <option value="MONTHLY" ${cfg.billing_unit === "MONTHLY" ? "selected" : ""}>월 단위(30일 일할)</option>
            <option value="WEEKLY" ${cfg.billing_unit === "WEEKLY" ? "selected" : ""}>주 단위(7일)</option>
            <option value="DAILY" ${cfg.billing_unit === "DAILY" ? "selected" : ""}>일 단위</option>
          </select></label>
          <label class="r3-fld">기준 요금(원)<input id="stRate" type="number" class="bass-input" value="450000"></label>
          <label class="r3-fld">예치금(원)<input id="stDep" type="number" class="bass-input" value="${cfg.default_deposit || 0}"></label>
          <label class="r3-fld">퇴실 청소비(원)<input id="stClean" type="number" class="bass-input" value="${cfg.default_cleaning_fee || 50000}"></label>
        </div>
        <button id="btnStCalc" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">🧮 총 입실 선불액 계산</button>
        <div id="stRes" style="margin-top:8px;font-size:13px;"></div>
      </div>`);
    body.querySelector("#btnStCalc").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const res = await Bass.api(APP_ID, "/modes/short-term-quote", {
          method: "POST",
          body: {
            check_in: body.querySelector("#stIn").value,
            check_out: body.querySelector("#stOut").value,
            billing_unit: body.querySelector("#stUnit").value,
            rate_amount: Number(body.querySelector("#stRate").value || 0),
            security_deposit: Number(body.querySelector("#stDep").value || 0),
            cleaning_fee: Number(body.querySelector("#stClean").value || 0),
          },
        });
        body.querySelector("#stRes").innerHTML = `<div style="padding:8px 10px;border-radius:8px;background:#ecfdf5;border:1px solid #86efac;color:#14532d;">
          이용기간 <strong>${res.stay_days}일</strong> (${E(res.unit_label)}) · 이용료 ${fmtWon(res.rent_total)} + 예치금 ${fmtWon(res.security_deposit)} + 청소비 ${fmtWon(res.cleaning_fee)} = <strong style="font-size:15px;">총 ${fmtWon(res.total_upfront)}</strong>
        </div>`;
      });
    });
  }

  // ── 5) 비주거 특수자산(주차장·창고·지산·토지) 대장 ──────────────────────────────
  async function showSpecialAssetsModal() {
    const d = await fetchModesOverview("special_assets");
    const sa = d.special_assets || {};
    const items = sa.items || [];
    const kinds = sa.kinds || { PARKING: "월정기 주차장", STORAGE: "공유창고", KNOWLEDGE_CENTER: "지식산업센터", LAND: "토지" };
    const body = openModal("🅿️ 비주거 특수자산 대장 (주차장 · 창고 · 지산 · 토지)", `
      <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <span style="font-size:13px;">활성 자산 <strong>${items.length}건</strong> · 월 정액 합계 <strong>${fmtWon(sa.monthly_total || 0)}</strong></span>
        <a href="/rent3_promo/" target="_blank" rel="noopener" class="bass-btn bass-btn--sm" style="text-decoration:none;">🗺️ 무료 토지대장 AI 진단 ↗</a>
      </div>
      <div style="max-height:220px;overflow:auto;margin-bottom:10px;">
        <table class="bass-table" style="width:100%;font-size:12.5px;">
          <thead><tr><th>구획/코드</th><th>유형</th><th>이용자</th><th>차량번호·상세</th><th>월 요금</th><th></th></tr></thead>
          <tbody>
            ${items.map((x) => `<tr>
              <td><strong>${E(x.slot_code)}</strong></td>
              <td>${E(kinds[x.asset_kind] || x.asset_kind)}</td>
              <td>${E(x.tenant_name || "-")}<br><span class="bass-muted" style="font-size:12px;">${E(x.phone || "")}</span></td>
              <td>${E(x.vehicle_or_detail || "-")}</td>
              <td><strong>${fmtWon(x.monthly_fee)}</strong></td>
              <td><button type="button" class="bass-btn bass-btn--sm sa-del" data-id="${E(x.id)}">삭제</button></td>
            </tr>`).join("") || '<tr><td colspan="6" class="bass-muted">등록된 특수자산 계약이 없습니다.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13px;">➕ 특수자산 구획 · 계약 추가</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">유형<select id="saKind" class="bass-select">${Object.entries(kinds).map(([k, v]) => `<option value="${k}" ${sa.kind === k ? "selected" : ""}>${E(v)}</option>`).join("")}</select></label>
          <label class="r3-fld">구획·자산 코드 *<input id="saCode" class="bass-input" placeholder="예: P-01, 창고A-3, 507-34"></label>
          <label class="r3-fld">이용자 성명/상호<input id="saName" class="bass-input" placeholder="예: 홍길동"></label>
          <label class="r3-fld">연락처<input id="saPhone" class="bass-input" placeholder="010-0000-0000"></label>
          <label class="r3-fld">차량번호 · 업종 · 용도<input id="saDetail" class="bass-input" placeholder="예: 12가3456 / IT개발 / 주차장"></label>
          <label class="r3-fld">월 이용료(원)<input id="saFee" type="number" class="bass-input" placeholder="100000"></label>
        </div>
        <button id="btnSaAdd" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">💾 특수자산 등록</button>
      </div>`);
    body.querySelector("#btnSaAdd").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await Bass.api(APP_ID, "/modes/special-assets", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            asset_kind: body.querySelector("#saKind").value,
            slot_code: body.querySelector("#saCode").value.trim(),
            tenant_name: body.querySelector("#saName").value.trim(),
            phone: body.querySelector("#saPhone").value.trim(),
            vehicle_or_detail: body.querySelector("#saDetail").value.trim(),
            monthly_fee: Number(body.querySelector("#saFee").value || 0),
          },
        });
        Bass.updateAppAlert("success", "특수자산 항목을 등록했습니다.");
        closeModal();
        await showSpecialAssetsModal();
      });
    });
    body.querySelectorAll(".sa-del").forEach((btn) => btn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await Bass.api(APP_ID, `/modes/special-assets/${encodeURIComponent(btn.dataset.id)}?branch=${encodeURIComponent(S.currentBranch)}`, { method: "DELETE" });
        Bass.updateAppAlert("success", "삭제했습니다.");
        closeModal();
        await showSpecialAssetsModal();
      });
    }));
  }

  // ── 6) 공공지원 3자 계약 (LH·SH 전세임대 / 사회주택) 원장 ───────────────────────
  async function showPublicThreePartyModal() {
    const d = await fetchModesOverview("public_three_party");
    const p3 = d.public_three_party || {};
    const items = p3.items || [];
    const body = openModal("🏛️ LH · SH 공공지원 3자 계약 원장 (보증금 분리)", `
      <div class="bass-card" style="padding:10px 12px;margin-bottom:10px;background:#eff6ff;border:1px solid #93c5fd;font-size:13px;line-height:1.6;">
        공사 지원 보증금 합계: <strong>${fmtWon(p3.agency_deposit_total || 0)}</strong> · 입주자 부담 보증금: <strong>${fmtWon(p3.tenant_deposit_total || 0)}</strong><br>
        총 보증금: <strong>${fmtWon(p3.total_deposit || 0)}</strong> · 입주자 월세 합계: <strong>${fmtWon(p3.monthly_rent_total || 0)}</strong>
      </div>
      <div style="max-height:220px;overflow:auto;margin-bottom:10px;">
        <table class="bass-table" style="width:100%;font-size:12.5px;">
          <thead><tr><th>호실</th><th>기관</th><th>입주자</th><th>공사 보증금</th><th>입주자 보증/월세</th><th>만료</th><th></th></tr></thead>
          <tbody>
            ${items.map((x) => `<tr>
              <td><strong>${E(x.room_no)}호</strong></td>
              <td><span class="bass-badge bass-badge--info">${E(x.agency)}</span></td>
              <td>${E(x.tenant_name || "-")}</td>
              <td><strong>${fmtWon(x.agency_deposit)}</strong></td>
              <td>${fmtWon(x.tenant_deposit)} / ${fmtWon(x.tenant_monthly_rent)}</td>
              <td>${E(x.support_end_date || "-")}${x.days_left != null ? `<br><span class="bass-muted" style="font-size:12px;">D-${x.days_left}</span>` : ""}</td>
              <td><button type="button" class="bass-btn bass-btn--sm p3-del" data-id="${E(x.id)}">삭제</button></td>
            </tr>`).join("") || '<tr><td colspan="7" class="bass-muted">등록된 공공 3자 계약이 없습니다.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13px;">➕ 공공 3자 계약 추가</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">호실 *<input id="p3Room" class="bass-input" placeholder="예: 301"></label>
          <label class="r3-fld">지원 기관<select id="p3Agency" class="bass-select"><option value="LH">LH (한국토지주택공사)</option><option value="SH">SH (서울주택도시공사)</option><option value="GH">GH (경기주택도시공사)</option><option value="기타">기타 지자체/공사</option></select></label>
          <label class="r3-fld">입주자 성명<input id="p3Tenant" class="bass-input" placeholder="예: 이청년"></label>
          <label class="r3-fld">공사 지원 보증금(원)<input id="p3AgDep" type="number" class="bass-input" placeholder="80000000"></label>
          <label class="r3-fld">입주자 부담 보증금(원)<input id="p3TnDep" type="number" class="bass-input" placeholder="2000000"></label>
          <label class="r3-fld">입주자 월세(원)<input id="p3Rent" type="number" class="bass-input" placeholder="150000"></label>
          <label class="r3-fld">지원 만료일<input id="p3End" type="date" class="bass-input"></label>
        </div>
        <button id="btnP3Add" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">💾 공공 3자 계약 등록</button>
      </div>`);
    body.querySelector("#btnP3Add").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await Bass.api(APP_ID, "/modes/public-leases", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            room_no: body.querySelector("#p3Room").value.trim(),
            agency: body.querySelector("#p3Agency").value,
            tenant_name: body.querySelector("#p3Tenant").value.trim(),
            agency_deposit: Number(body.querySelector("#p3AgDep").value || 0),
            tenant_deposit: Number(body.querySelector("#p3TnDep").value || 0),
            tenant_monthly_rent: Number(body.querySelector("#p3Rent").value || 0),
            support_end_date: body.querySelector("#p3End").value,
          },
        });
        Bass.updateAppAlert("success", "공공 3자 계약을 등록했습니다.");
        closeModal();
        await showPublicThreePartyModal();
      });
    });
    body.querySelectorAll(".p3-del").forEach((btn) => btn.addEventListener("click", function () {
      Bass.withLock(this, async () => {
        await Bass.api(APP_ID, `/modes/public-leases/${encodeURIComponent(btn.dataset.id)}?branch=${encodeURIComponent(S.currentBranch)}`, { method: "DELETE" });
        Bass.updateAppAlert("success", "삭제했습니다.");
        closeModal();
        await showPublicThreePartyModal();
      });
    }));
  }

  // ── 7) 종중 · 종교단체 · 비영리법인 수익사업 회계 분리 ─────────────────────────
  async function showNonprofitModal() {
    const d = await fetchModesOverview("nonprofit");
    const np = d.nonprofit || {};
    const body = openModal("⛪ 종중 · 종교단체 · 비영리법인 수익사업 회계 분리", `
      <div class="bass-card" style="padding:12px;margin-bottom:10px;background:#f8fafc;border:1px solid #cbd5e1;font-size:13.5px;line-height:1.8;">
        <div>고유번호증: <strong>${E(np.unique_no || "미입력")}</strong> · 수익사업 개시: <strong>${np.profit_biz_started ? "개시됨" : "미개시"}</strong></div>
        <div>임대 수익사업 총수입: <strong>${fmtWon(np.profit_revenue)}</strong> − 수익사업 경비: <strong>${fmtWon(np.profit_expense)}</strong> = 수익사업 소득: <strong>${fmtWon(np.profit_income)}</strong></div>
        <div>고유목적사업준비금 (${np.reserve_rate_pct}% 참고): <strong>− ${fmtWon(np.reserve_estimate)}</strong> → 추정 과세표준: <strong>${fmtWon(np.taxable_base_estimate)}</strong></div>
        <div>예상 법인세(지방소득세 포함 참고): <strong style="color:#1d4ed8;">${fmtWon(np.corp_tax_estimate)}</strong></div>
      </div>
      <div class="bass-card" style="padding:10px 12px;">
        <strong style="font-size:13px;">⚙️ 비영리 · 종중 고유번호증 · 준비금 설정</strong>
        <div class="r3-grid" style="margin-top:8px;">
          <label class="r3-fld">고유번호증 번호<input id="npNo" class="bass-input" value="${E(np.unique_no || "")}" placeholder="예: 123-82-00000"></label>
          <label class="r3-fld">고유목적사업준비금 참고율(%)<input id="npRate" type="number" min="0" max="100" class="bass-input" value="${np.reserve_rate_pct ?? 50}"></label>
        </div>
        <button id="btnNpSave" type="button" class="bass-btn bass-btn--primary" style="width:100%;min-height:44px;margin-top:8px;">💾 비영리 회계 설정 저장</button>
      </div>
      <div class="bass-muted" style="font-size:12px;margin-top:8px;line-height:1.55;">${E(np.guide || "")}</div>`);
    body.querySelector("#btnNpSave").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const cur = d.operating_profile || {};
        await Bass.api(APP_ID, "/modes/profile-config", {
          method: "POST",
          body: {
            branch: S.currentBranch,
            operating_profile: {
              ...cur,
              taxpayer_type: "NONPROFIT_CLAN",
              nonprofit_config: {
                unique_no: body.querySelector("#npNo").value.trim(),
                profit_biz_started: true,
                reserve_rate_pct: Number(body.querySelector("#npRate").value || 50),
              },
            },
          },
        });
        Bass.updateAppAlert("success", "비영리·종중 회계 설정을 저장했습니다.");
        closeModal();
        await L.refresh();
        await showNonprofitModal();
      });
    });
  }

  Object.assign(L, {
    showCoOwnerModal,
    showCommercialModal,
    showEntrustedModal,
    showShortTermModal,
    showSpecialAssetsModal,
    showPublicThreePartyModal,
    showNonprofitModal,
  });
})();
