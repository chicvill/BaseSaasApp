/* shared_ui/r3_renewal_diff.js — Rent3 공용 연장(재계약) 이전 계약 대비 변경 비교표 렌더러.
 *
 * 백엔드 build_renewal_diff() 응답(diff) 또는 이전/신규 조건 객체를 받아
 * 모바일·PC 공용 비교 카드(이전 계약 → 재계약 변경 후 + 증감 배지)를 생성한다.
 */
(function () {
  "use strict";

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtWon(v) {
    return `${Number(v || 0).toLocaleString("ko-KR")}원`;
  }

  function buildFallbackDiff(prev, next) {
    const p = prev || {};
    const n = next || {};
    const items = [];
    const addMoney = (field, label, pv, nv, keepZero) => {
      const a = Number(pv || 0);
      const b = Number(nv || 0);
      if (!keepZero && a === 0 && b === 0) return;
      const d = b - a;
      const pct = d !== 0 && a > 0 ? ` (${(Math.abs(d) * 100 / a).toFixed(1)}%)` : "";
      items.push({
        field,
        label,
        prev: fmtWon(a),
        next: fmtWon(b),
        diff: d,
        diff_text: d === 0 ? "동일" : `${d > 0 ? "+" : "-"}${fmtWon(Math.abs(d))}${pct}`,
        changed: d !== 0,
        kind: "money",
      });
    };
    addMoney("deposit", "보증금", p.deposit, n.deposit, true);
    addMoney("monthly_rent", "월 임차료", p.monthly_rent, n.monthly_rent, true);
    addMoney("maintenance_fee", "관리비", p.maintenance_fee, n.maintenance_fee, true);
    addMoney("cleaning_fee", "퇴실 청소비", p.cleaning_fee, n.cleaning_fee, false);

    if (p.pay_timing || n.pay_timing) {
      const pt = String(p.pay_timing || "후불");
      const nt = String(n.pay_timing || pt);
      items.push({
        field: "pay_timing",
        label: "납부 방식",
        prev: pt,
        next: nt,
        diff_text: pt === nt ? "동일" : "변경",
        changed: pt !== nt,
        kind: "text",
      });
    }

    const months = Number(n.lease_term_months || 12);
    const prevRange = p.move_in_date
      ? `${p.move_in_date} ~ ${p.expiry_date || "-"}`
      : (p.expiry_date ? `만기 ${p.expiry_date}` : "-");
    const nextRange = n.move_in_date
      ? (n.expiry_est || n.expiry_date
        ? `${n.move_in_date} ~ ${n.expiry_est || n.expiry_date} (${months}개월)`
        : `${n.move_in_date} (${months}개월)`)
      : `+${months}개월 연장`;
    items.push({
      field: "period",
      label: "계약 기간",
      prev: prevRange,
      next: nextRange,
      diff_text: `+${months}개월 연장`,
      changed: true,
      kind: "period",
    });

    const pSpec = String(p.special_terms || "").trim();
    const nSpec = String(n.special_terms || "").trim();
    if (pSpec || nSpec) {
      items.push({
        field: "special_terms",
        label: "특약 사항",
        prev: pSpec || "없음",
        next: nSpec || "없음",
        diff_text: pSpec === nSpec ? "동일" : "변경됨",
        changed: pSpec !== nSpec,
        kind: "longtext",
      });
    }

    const condChanged = items.filter((it) => it.changed && it.field !== "period").length;
    return { items, condition_changed_count: condChanged };
  }

  function renderCard(diffInput, opts) {
    const o = opts || {};
    const diff = (diffInput && Array.isArray(diffInput.items) && diffInput.items.length)
      ? diffInput
      : buildFallbackDiff(o.prev, o.next);
    const items = diff.items || [];
    if (!items.length) return "";

    const condChanged = typeof diff.condition_changed_count === "number"
      ? diff.condition_changed_count
      : items.filter((it) => it.changed && it.field !== "period").length;

    const title = o.title || "📋 재계약 내용 · 이전 계약 대비 변경 비교";
    const subText = o.subtitle || "";
    const footerHtml = o.footerHtml || "";
    const margin = o.margin || "0 0 12px";

    const headBadge = condChanged > 0
      ? `<span style="padding:2px 8px;border-radius:999px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:11.5px;font-weight:800;white-space:nowrap;">⚠️ 조건 변경 ${condChanged}건</span>`
      : `<span style="padding:2px 8px;border-radius:999px;background:#dcfce7;border:1px solid #86efac;color:#166534;font-size:11.5px;font-weight:800;white-space:nowrap;">✅ 금액·조건 변동 없음 (기간만 연장)</span>`;

    const rowsHtml = items.map((it) => {
      const isPeriod = it.field === "period";
      const hi = Boolean(it.changed);
      const isCondChange = hi && !isPeriod;
      const rowBg = isCondChange ? "#fffbeb" : (isPeriod ? "#f0f9ff" : "#ffffff");
      const badgeText = it.diff_text || (hi ? "변경" : "동일");
      const numDiff = Number(it.diff || 0);
      const badgeStyle = isCondChange
        ? (numDiff > 0
          ? "background:#fee2e2;color:#b91c1c;border:1px solid #fca5a5;"
          : "background:#fef3c7;color:#92400e;border:1px solid #f59e0b;")
        : (isPeriod
          ? "background:#dbeafe;color:#1d4ed8;border:1px solid #93c5fd;"
          : "background:#f1f5f9;color:#64748b;border:1px solid #e2e8f0;");

      if (it.kind === "longtext") {
        return `
          <tr style="background:${rowBg};">
            <td style="padding:7px 8px;border-top:1px solid #e2e8f0;font-weight:800;color:#334155;white-space:nowrap;vertical-align:top;">${esc(it.label)}</td>
            <td colspan="2" style="padding:7px 8px;border-top:1px solid #e2e8f0;line-height:1.5;">
              <span style="display:inline-block;margin-bottom:3px;padding:1px 6px;border-radius:999px;font-size:11px;font-weight:800;${badgeStyle}">${esc(badgeText)}</span>
              ${hi ? `<div style="color:#64748b;text-decoration:line-through;white-space:pre-wrap;">이전: ${esc(it.prev || "없음")}</div>` : ""}
              <div style="color:#0f172a;font-weight:${hi ? "700" : "500"};white-space:pre-wrap;">${hi ? "변경 후: " : ""}${esc(it.next || "없음")}</div>
            </td>
          </tr>`;
      }

      return `
        <tr style="background:${rowBg};">
          <td style="padding:7px 8px;border-top:1px solid #e2e8f0;font-weight:800;color:#334155;white-space:nowrap;">${esc(it.label)}</td>
          <td style="padding:7px 8px;border-top:1px solid #e2e8f0;color:#64748b;word-break:break-word;">${esc(it.prev || "-")}</td>
          <td style="padding:7px 8px;border-top:1px solid #e2e8f0;font-weight:${hi ? "800" : "600"};color:${isCondChange ? "#1d4ed8" : "#0f172a"};word-break:break-word;">
            ${esc(it.next || "-")}
            <span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap;${badgeStyle}">${esc(badgeText)}</span>
          </td>
        </tr>`;
    }).join("");

    return `
      <div data-renewal-diff="1" style="margin:${margin};border-radius:12px;border:1.5px solid #93c5fd;background:#fff;overflow:hidden;">
        <div style="padding:9px 12px;background:#eff6ff;border-bottom:1px solid #bfdbfe;display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;">
          <strong style="color:#1e3a8a;">${esc(title)}</strong>
          ${headBadge}
        </div>
        ${subText ? `<div style="padding:6px 12px 0;font-size:12px;color:#475569;">${esc(subText)}</div>` : ""}
        <div style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.45;">
            <thead>
              <tr style="background:#f8fafc;color:#475569;font-size:11.5px;text-align:left;">
                <th style="padding:6px 8px;font-weight:800;white-space:nowrap;">항목</th>
                <th style="padding:6px 8px;font-weight:800;">이전 계약</th>
                <th style="padding:6px 8px;font-weight:800;color:#1d4ed8;">재계약 (변경 후)</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${footerHtml}
      </div>`;
  }

  window.R3RenewalDiff = { renderCard, buildFallbackDiff };
})();
