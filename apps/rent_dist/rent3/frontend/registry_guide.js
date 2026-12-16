/* apps/rent_dist/rent3/frontend/registry_guide.js
 * 임대인·임차인·스마트 계약 공용 등기부등본 발급 및 확인 안내 모듈 (window.R3RegistryGuide)
 */
(function () {
  "use strict";

  function esc(v) {
    if (window.Bass && Bass.escapeHtml) return Bass.escapeHtml(v == null ? "" : String(v));
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  const GOV_BUILDING_URL = "https://www.gov.kr/mw/AA020InfoCappView.do?CappBizCD=15000000098";
  const GOV_LAND_URL = "https://www.gov.kr/mw/AA020InfoCappView.do?CappBizCD=13100000026";

  function irosUrl() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      ? "https://m.iros.go.kr"
      : "https://www.iros.go.kr";
  }

  function copySync(text) {
    const t = String(text || "").trim();
    if (!t) return Promise.resolve(false);
    try {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none;";
      document.body.appendChild(ta);
      try { ta.focus({ preventScroll: true }); } catch (_) { ta.focus(); }
      ta.select();
      ta.setSelectionRange(0, t.length);
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) return Promise.resolve(true);
    } catch (_) {}
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(t).then(() => true, () => false);
    }
    return Promise.resolve(false);
  }

  function openIrosWithCopy(addr, onResult) {
    const full = String(addr || "").trim();
    const copied = copySync(full);
    const w = window.open(irosUrl(), "_blank");
    if (w) { try { w.opener = null; } catch (_) {} }
    copied.then((ok) => {
      if (typeof onResult === "function") onResult(ok, full);
    });
    return copied;
  }

  function pcPdfStepsHtml(opts) {
    const o = opts || {};
    const extraTip = o.lessorMode
      ? `<div class="bass-muted" style="font-size:12px;margin-top:4px;">💡 다가구·원룸은 1회 등록 후 <strong>[같은 건물의 모든 호실에 적용]</strong>으로 일괄 반영됩니다.</div>`
      : "";
    return `
      <div style="font-size:12.5px;line-height:1.55;color:#334155;">
        발급 절차는 인터넷등기소 안내를 따르시고, 저장한 <strong>PDF(PC 인쇄 → PDF 저장)</strong> 또는 <strong>열람 화면 캡처</strong>를 올려 주세요.
      </div>
      ${extraTip}
      <details style="margin-top:6px;">
        <summary style="cursor:pointer;font-weight:700;font-size:12px;color:#1e40af;">▸ 발급·PDF 저장 상세 안내 보기</summary>
        <ol style="margin:6px 0 0 18px;padding:0;font-size:12px;line-height:1.65;color:#475569;">
          <li>등기소 로그인(비회원 가능) → <strong>부동산 열람 (700원)</strong> → 복사한 주소 <strong>붙여넣기</strong></li>
          <li><strong>현재 유효사항 + 주요 등기사항 요약 포함</strong> 선택 후 결제 (1시간 무료 재열람)</li>
          <li><strong>💻 PC:</strong> 열람창 <strong>[인쇄] → PDF로 저장</strong> <em>(스마트폰은 화면 캡처 이용)</em></li>
        </ol>
      </details>`;
  }

  function summary3GuideHtml() {
    return `
      <details style="margin-top:8px;padding:8px 11px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;line-height:1.6;">
        <summary style="cursor:pointer;font-weight:800;color:#0f172a;">📌 「주요 등기사항 요약」 3줄 확인법 보기</summary>
        <div class="bass-muted" style="font-size:12px;margin:6px 0 4px;">열람 시 <strong>「주요 등기사항 요약 포함」</strong>을 체크하면 마지막 페이지에 요약표가 나옵니다.</div>
        <div>① <strong>소유자(갑구)</strong>: 임대인 이름과 같은지 확인</div>
        <div>② <strong>압류·가압류·신탁(갑구)</strong>: <em>"해당사항 없음"</em>이면 안전</div>
        <div>③ <strong>근저당권(을구)</strong>: 채권최고액 합계 확인 (<em>"해당사항 없음"</em>이면 대출 없음)</div>
      </details>`;
  }

  function safety2StageHtml() {
    return `
      <div style="padding:11px 13px;border-radius:12px;background:#fffbeb;border:1px solid #f59e0b;font-size:12.5px;line-height:1.65;color:#78350f;margin-bottom:12px;">
        <div style="font-weight:800;margin-bottom:4px;">🛡️ 등기부등본 2단계 확인</div>
        <div><strong>① 매물 등록 (임대인):</strong> 임대인이 등기부등본을 등록하며 <strong>이상 없음</strong>을 확인했습니다.</div>
        <div><strong>② 잔금 송금 전 (임차인):</strong> 잔금 송금 직전 임차인이 법원 인터넷등기소(700원)에서 <strong>1회 직접 열람 후 확인 체크</strong>합니다.</div>
      </div>`;
  }

  function brokerAltNoticeHtml() {
    return `
      <div style="margin-top:12px;padding:11px 13px;border-radius:12px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;line-height:1.65;color:#334155;">
        <div style="font-weight:800;color:#0f172a;margin-bottom:3px;">🏢 온라인 계약이 부담스럽거나 신뢰하기 어려우신가요?</div>
        <div>인근 <strong>부동산중개사무소에서 직접 대면 계약(중개보수 발생)</strong>하실 수 있습니다. 계약 후 임대인이 종이 계약서를 <strong>사진으로 촬영해 앱에 등록</strong>하면, 이후 월세·관리비·수납 관리는 동일하게 편리하게 이용하실 수 있습니다.</div>
      </div>`;
  }

  function safety3StageHtml() {
    return safety2StageHtml();
  }

  window.R3RegistryGuide = {
    GOV_BUILDING_URL,
    GOV_LAND_URL,
    esc,
    irosUrl,
    copySync,
    openIrosWithCopy,
    pcPdfStepsHtml,
    summary3GuideHtml,
    safety2StageHtml,
    safety3StageHtml,
    brokerAltNoticeHtml,
  };
})();
