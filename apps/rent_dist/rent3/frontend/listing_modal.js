/* apps/rent_dist/rent3/frontend/listing_modal.js — 매물 사진 클릭 시 열리는 좌우 스크롤 상세·표준 임대조건 PDF 모달 (포털·임차인·계약 앱 공용) */
(function () {
  "use strict";

  const DEFAULT_IMG = "https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=800&q=80";

  function esc(v) {
    if (window.Bass && Bass.escapeHtml) return Bass.escapeHtml(v == null ? "" : String(v));
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function fmtWon(amt) {
    const n = Number(amt || 0);
    if (!n) return "0원";
    const man = Math.floor(n / 10000);
    const rem = n % 10000;
    if (man > 0 && rem === 0) return `${man.toLocaleString("ko-KR")}만원`;
    if (man > 0) return `${man.toLocaleString("ko-KR")}만 ${rem.toLocaleString("ko-KR")}원`;
    return `${n.toLocaleString("ko-KR")}원`;
  }

  function ensureStyle() {
    if (document.getElementById("r3ListingModalStyle")) return;
    const style = document.createElement("style");
    style.id = "r3ListingModalStyle";
    style.textContent = `
      .r3-lm-backdrop {
        position: fixed; inset: 0; z-index: 960;
        background: rgba(15, 23, 42, 0.62);
        backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
        display: flex; align-items: center; justify-content: center;
        padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
      }
      body.r3-lm-open .r3-bottom-nav {
        pointer-events: none !important;
        visibility: hidden !important;
      }
      .r3-lm-card {
        width: 100%; max-width: 680px; max-height: 92vh;
        background: #ffffff; color: #0f172a;
        border-radius: 20px; border: 1px solid #e2e8f0;
        box-shadow: 0 22px 48px rgba(15, 23, 42, 0.28);
        display: flex; flex-direction: column; overflow: hidden;
        font-family: "Pretendard", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .r3-lm-head {
        display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;
        padding: 14px 18px 10px; border-bottom: 1px solid #e2e8f0; background: #ffffff;
      }
      .r3-lm-title { margin: 0; font-size: 17px; font-weight: 800; color: #0f172a; line-height: 1.3; }
      .r3-lm-sub { font-size: 12.5px; color: #64748b; margin-top: 3px; }
      .r3-lm-close {
        flex: none; width: 36px; height: 36px; border-radius: 9999px;
        border: 1px solid #e2e8f0; background: #f8fafc; color: #334155;
        font-size: 18px; font-weight: 700; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .r3-lm-tabs {
        flex: 0 0 auto;
        display: flex; flex-wrap: nowrap; align-items: center; gap: 6px;
        padding: 8px 14px; background: #f8fafc; border-bottom: 1px solid #e2e8f0;
        overflow-x: auto; overflow-y: hidden;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: thin;
      }
      .r3-lm-tabs::-webkit-scrollbar { height: 4px; }
      .r3-lm-tabs::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 9999px; }
      .r3-lm-tab {
        flex: 0 0 auto;
        border: 1px solid #e2e8f0; background: #ffffff; color: #475569;
        border-radius: 9999px; padding: 7px 12px; font-size: 12.5px; font-weight: 700;
        cursor: pointer; white-space: nowrap; transition: all .16s ease;
      }
      .r3-lm-tab.is-active {
        background: #0f172a; color: #ffffff; border-color: #0f172a;
      }
      .r3-lm-stage {
        position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column;
      }
      .r3-lm-track {
        display: flex; flex: 1; min-height: 0;
        overflow-x: auto; overflow-y: hidden;
        scroll-snap-type: x mandatory; scroll-behavior: smooth;
        -webkit-overflow-scrolling: touch;
      }
      .r3-lm-track::-webkit-scrollbar { height: 6px; }
      .r3-lm-track::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 9999px; }
      .r3-lm-slide {
        flex: 0 0 100%; width: 100%; min-width: 100%;
        scroll-snap-align: start; scroll-snap-stop: always;
        overflow-y: auto; padding: 14px 18px 18px; box-sizing: border-box;
      }
      .r3-lm-photo-wrap {
        position: relative; border-radius: 14px; overflow: hidden;
        aspect-ratio: 16 / 9; background: #f1f5f9; margin-bottom: 12px;
      }
      .r3-lm-photo-wrap img {
        width: 100%; height: 100%; object-fit: cover; display: block;
      }
      .r3-lm-photo-pdf {
        position: absolute; right: 10px; bottom: 10px;
        background: rgba(15, 23, 42, 0.88); color: #ffffff;
        padding: 7px 12px; border-radius: 9999px; text-decoration: none;
        font-size: 12.5px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;
        border: 1px solid rgba(255, 255, 255, 0.22);
      }
      .r3-lm-photo-pdf:hover { background: #1d4ed8; color: #ffffff; }
      .r3-lm-kpi {
        display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 12px;
      }
      .r3-lm-kpi-item {
        background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 9px 11px;
      }
      .r3-lm-kpi-lbl { font-size: 12px; color: #64748b; font-weight: 600; }
      .r3-lm-kpi-val { font-size: 15px; color: #0f172a; font-weight: 800; margin-top: 2px; }
      .r3-lm-table {
        width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 12px;
      }
      .r3-lm-table th, .r3-lm-table td {
        border: 1px solid #e2e8f0; padding: 7px 10px; text-align: left; vertical-align: top;
      }
      .r3-lm-table th {
        width: 30%; background: #f8fafc; color: #334155; font-weight: 700;
      }
      .r3-lm-fac-grid {
        display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 12px;
      }
      .r3-lm-fac {
        border: 1px solid #e2e8f0; border-radius: 12px; padding: 10px 12px; background: #ffffff;
        display: flex; justify-content: space-between; align-items: center; font-size: 13px;
      }
      .r3-lm-fac strong { color: #0f172a; }
      .r3-lm-pill {
        display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 9999px;
        font-size: 12px; font-weight: 700; border: 1px solid #e2e8f0; background: #f8fafc; color: #1e293b;
      }
      .r3-lm-pill--ok { background: #dcfce7; border-color: #86efac; color: #166534; }
      .r3-lm-pill--warn { background: #fef3c7; border-color: #fde68a; color: #92400e; }
      .r3-lm-pill--no { background: #fee2e2; border-color: #fecaca; color: #991b1b; }
      .r3-lm-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 12px; }
      .r3-lm-sec { font-size: 14px; font-weight: 800; color: #0f172a; margin: 0 0 8px; }
      .r3-lm-clause-list {
        display: grid; gap: 7px; margin-bottom: 12px;
      }
      .r3-lm-clause {
        padding: 9px 11px; border-radius: 10px; background: #fffbeb; border: 1px solid #fde68a;
        font-size: 13px; line-height: 1.5; color: #1e293b;
      }
      .r3-lm-pdf-box {
        background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 14px;
        padding: 12px 14px; margin-top: 8px;
      }
      .r3-lm-pdf-frame {
        width: 100%; height: 360px; border: 1px solid #cbd5e1; border-radius: 10px;
        background: #f8fafc; margin-top: 10px; display: block;
      }
      .r3-lm-pager {
        display: flex; justify-content: space-between; align-items: center; gap: 8px;
        padding: 8px 16px; background: #f8fafc; border-top: 1px solid #e2e8f0;
      }
      .r3-lm-dots { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: #475569; font-weight: 700; }
      .r3-lm-dot {
        width: 8px; height: 8px; border-radius: 9999px; background: #cbd5e1; border: none; padding: 0; cursor: pointer;
      }
      .r3-lm-dot.is-active { width: 20px; background: #0f172a; }
      .r3-lm-foot {
        display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: center;
        padding: 10px 16px 12px; border-top: 1px solid #e2e8f0; background: #ffffff;
      }
      .r3-lm-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        padding: 9px 14px; border-radius: 9999px; border: 1px solid #cbd5e1;
        background: #ffffff; color: #0f172a; font-size: 13px; font-weight: 700;
        text-decoration: none; cursor: pointer; min-height: 38px;
      }
      .r3-lm-btn:disabled {
        opacity: .45; background: #f1f5f9; color: #94a3b8; border-color: #e2e8f0;
        cursor: not-allowed; pointer-events: none;
      }
      .r3-lm-btn:hover { border-color: #0f172a; }
      .r3-lm-btn--primary { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
      .r3-lm-btn--primary:hover { background: #1e40af; color: #ffffff; }
      .r3-lm-btn--dark { background: #0f172a; color: #ffffff; border-color: #0f172a; }
      .r3-lm-btn--dark:hover { background: #000000; color: #ffffff; }
      @media (max-width: 560px) {
        .r3-lm-card { max-height: 94vh; border-radius: 16px; }
        .r3-lm-slide { padding: 12px 14px 14px; }
        .r3-lm-tab { font-size: 12px; padding: 6px 4px; }
        .r3-lm-foot .r3-lm-btn { flex: 1 1 auto; }
      }
    `;
    document.head.appendChild(style);
  }

  function facBadgeClass(val) {
    if (val === "설치됨" || val === "가능") return "r3-lm-pill r3-lm-pill--ok";
    if (val === "미설치" || val === "없음" || val === "불가") return "r3-lm-pill r3-lm-pill--no";
    return "r3-lm-pill r3-lm-pill--warn";
  }

  function isUserLoggedIn() {
    try {
      const raw = window.localStorage.getItem("rent3_session");
      const u = raw ? JSON.parse(raw) : null;
      return Boolean(u && u.name);
    } catch (_) {
      return false;
    }
  }

  function formatMoveInShort(rawVal, preMoveout) {
    const raw = String(rawVal || "").trim();
    const m = raw.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (m) return `입주예정일 : ${m[1]}. ${String(Number(m[2])).padStart(2, "0")}. ${String(Number(m[3])).padStart(2, "0")}`;
    if (preMoveout) return `입주예정일 : ${raw || "협의"}`;
    return raw || "즉시입주";
  }

  function open(listing, opts) {
    if (!listing) return;
    ensureStyle();
    close();
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("listing.detail", null, { force: true });

    const options = opts || {};
    const loggedIn = isUserLoggedIn();
    const spec = listing.listing_spec || {};
    const pdfUrl = listing.terms_pdf_url || `/api/rent3/pool/listings/${encodeURIComponent(listing.id)}/terms.pdf`;
    const downloadUrl = `${pdfUrl}${pdfUrl.includes("?") ? "&" : "?"}download=1`;
    const imgs = Array.isArray(listing.images) && listing.images.length ? listing.images : [listing.image || DEFAULT_IMG];
    const optItems = Array.isArray(spec.options) && spec.options.length ? spec.options : (Array.isArray(listing.options) ? listing.options : []);
    const maintInc = Array.isArray(spec.maintenance_includes) ? spec.maintenance_includes : [];
    const areaSqm = Number(listing.area_sqm || 0);
    const pyeong = areaSqm > 0 ? (areaSqm / 3.3058).toFixed(1) : "";
    const floorStr = `${listing.floor || "-"}층${listing.total_floors ? ` / 전체 ${listing.total_floors}층` : ""}`;
    const dep = Number(listing.deposit || 0);
    const contractDep = Math.floor(dep / 10);
    const cleanFee = Number(listing.cleaning_fee || 0);
    const noPets = spec.no_pets !== false;
    const noSmoking = spec.no_smoking !== false;
    const term2m = spec.terminate_on_2m_arrears !== false;
    const noSublease = spec.no_sublease !== false;
    const termMonths = Number(spec.lease_term_months || 12);
    const moveInText = formatMoveInShort(listing.available_from, listing.pre_moveout_notice);
    const pv = listing.lessor_registry_preview || null;
    const regRoomNoStr = String(listing.room_no || "").trim();
    const regUnit = regRoomNoStr ? (/호$/.test(regRoomNoStr) ? regRoomNoStr : `${regRoomNoStr}호`) : "";
    const regFullAddr = `${String(listing.address || "").trim()} ${regUnit}`.trim();

    function buildRegistryLiveHtml(curPv) {
      const docUrl = (curPv && curPv.has_file && curPv.doc_url) ? curPv.doc_url : "";
      const docDownloadUrl = docUrl ? `${docUrl}${docUrl.includes("?") ? "&" : "?"}download=1` : "";
      const summaryHtml = curPv
        ? `<div class="r3-lm-sec">
             <h4>🛡️ 임대인 등록 등기부 요약</h4>
             <table class="r3-lm-table">
               <tr><th>발급 · 확인 날짜</th><td><strong>${esc(curPv.verified_at || "-")}</strong> ${curPv.clean_title ? `<span class="r3-lm-pill r3-lm-pill--ok" style="margin-left:6px;">🛡️ 등기클린</span>` : (curPv.fresh ? "" : `<span class="r3-lm-pill r3-lm-pill--warn" style="margin-left:6px;">기간 경과 · 재확인 필요</span>`)}</td></tr>
               <tr><th>갑구 소유자</th><td><strong>${esc(curPv.owner_name || "-")}</strong>${loggedIn && listing.lessor_name ? ` (매물 임대인: ${esc(listing.lessor_name)})` : " (계약 시 신분증·직접 열람 대조)"}</td></tr>
               <tr><th>을구 선순위 근저당</th><td>${Number(curPv.mortgage_count || 0)}건 · 채권최고액 합계 <strong>${fmtWon(curPv.mortgage_amount || 0)}</strong></td></tr>
               <tr><th>압류 · 가압류 · 신탁</th><td><strong>${esc(curPv.seizure_or_trust || "없음")}</strong></td></tr>
               ${curPv.lessor_accuracy_confirmed
                 ? `<tr><th>임대인 현황 확인</th><td><strong style="color:#15803d;">✅ 현재 등기부 상태와 다름없음 확인 완료</strong>${curPv.lessor_accuracy_confirmed_at ? ` <span style="color:#64748b;font-size:12px;">(${esc(String(curPv.lessor_accuracy_confirmed_at).slice(0, 16).replace("T", " "))})</span>` : ""}</td></tr>`
                 : ""}
             </table>
           </div>`
        : "";
      const pdfHtml = `
        <div class="r3-lm-pdf-box" style="margin-top:10px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e3a8a;margin-bottom:6px;">📜 임대인 등록 등기부등본 (PC 저장 PDF)</div>
          ${docUrl
            ? `<div style="font-size:12.5px;color:#334155;margin-bottom:10px;">
                 임대인이 PC에서 PDF로 저장해 올린 참고용 등기부등본입니다. 열람 시 <strong>발급 날짜</strong>를 반드시 확인하세요.
               </div>
               <div style="display:flex;flex-wrap:nowrap;gap:8px;">
                 <a href="${esc(docUrl)}" target="_blank" rel="noopener" class="r3-lm-btn r3-lm-btn--primary" style="flex:1;justify-content:center;white-space:nowrap;">📄 PDF 미리보기</a>
                 <a href="${esc(docDownloadUrl)}" download class="r3-lm-btn" style="flex:1;justify-content:center;white-space:nowrap;">⬇️ PDF 다운로드</a>
               </div>`
            : `<div style="font-size:12.5px;color:#475569;line-height:1.6;">
                 임대인이 아직 PC에서 저장한 등기부등본 PDF를 등록하지 않았습니다.<br>
                 방문 문의로 요청하거나, <strong>계약 전·잔금 전</strong>에 아래 버튼으로 법원 인터넷등기소에서 직접 열람해 확인하세요.
               </div>`}
        </div>`;
      return summaryHtml + pdfHtml;
    }

    function buildBuildingLiveHtml(curBld) {
      const docUrl = (curBld && curBld.has_file && curBld.doc_url) ? curBld.doc_url : "";
      const docDownloadUrl = docUrl ? `${docUrl}${docUrl.includes("?") ? "&" : "?"}download=1` : "";
      const areaSqmBld = Number(curBld && curBld.exclusive_area_sqm || 0);
      const areaText = areaSqmBld > 0
        ? `${areaSqmBld}㎡${curBld.exclusive_area_pyeong ? ` (약 ${curBld.exclusive_area_pyeong}평)` : ""}`
        : "-";
      const summaryHtml = curBld
        ? `<div class="r3-lm-sec">
             <h4>🏢 임대인 등록 건축물대장 요약</h4>
             <table class="r3-lm-table">
               <tr><th>확인일 · 위반여부</th><td><strong>${esc(curBld.verified_at || "-")}</strong> ${curBld.is_violating_building ? `<span class="r3-lm-pill r3-lm-pill--no" style="margin-left:6px;">🚨 위반건축물 표기 있음${curBld.violation_detail ? ` (${esc(curBld.violation_detail)})` : ""}</span>` : `<span class="r3-lm-pill r3-lm-pill--ok" style="margin-left:6px;">✅ 위반건축물 없음</span>`}</td></tr>
               <tr><th>주용도 · 호실용도</th><td><strong>${esc(curBld.unit_use || curBld.main_use || "-")}</strong>${curBld.housing_type ? ` (${esc(curBld.housing_type)})` : ""}</td></tr>
               <tr><th>전용면적 · 사용승인</th><td>${esc(areaText)} · 승인일 <strong>${esc(curBld.approval_date || "-")}</strong></td></tr>
               <tr><th>대장 소유자</th><td><strong>${esc(curBld.owner_name || "-")}</strong></td></tr>
               ${curBld.lessor_accuracy_confirmed
                 ? `<tr><th>임대인 확인</th><td><strong style="color:#15803d;">✅ 건축물대장 이상 없음 확인 완료</strong></td></tr>`
                 : ""}
             </table>
           </div>`
        : "";
      const pdfHtml = `
        <div class="r3-lm-pdf-box" style="margin-bottom:12px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e3a8a;margin-bottom:6px;">🏢 임대인 등록 건축물대장 (${curBld && curBld.ledger_kind ? esc(curBld.ledger_kind) : "정부24 무료발급"})</div>
          ${docUrl
            ? `<div style="font-size:12.5px;color:#334155;margin-bottom:10px;">
                 임대인이 등록한 건축물대장 참고본입니다. 전세대출·보증보험 가입 시 <strong>위반건축물 없음</strong>과 <strong>주용도</strong>를 확인하세요.
               </div>
               <div style="display:flex;flex-wrap:nowrap;gap:8px;">
                 <a href="${esc(docUrl)}" target="_blank" rel="noopener" class="r3-lm-btn r3-lm-btn--primary" style="flex:1;justify-content:center;white-space:nowrap;">📄 PDF 미리보기</a>
                 <a href="${esc(docDownloadUrl)}" download class="r3-lm-btn" style="flex:1;justify-content:center;white-space:nowrap;">⬇️ PDF 다운로드</a>
               </div>`
            : `<div style="font-size:12.5px;color:#475569;line-height:1.6;">
                 임대인이 아직 건축물대장을 등록하지 않았습니다. 정부24에서 누구나 무료로 직접 확인하실 수 있습니다.
                 <div style="margin-top:8px;">
                   <a href="https://www.gov.kr/mw/AA020InfoCappView.do?CappBizCD=15000000098" target="_blank" rel="noopener noreferrer" class="r3-lm-btn" style="padding:6px 12px;font-size:12.5px;">정부24 건축물대장 무료발급 ↗</a>
                 </div>
               </div>`}
        </div>`;
      return summaryHtml + pdfHtml;
    }

    const wrap = document.createElement("div");
    wrap.id = "r3ListingDetailModal";
    wrap.className = "r3-lm-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", `${listing.building_name || ""} ${listing.room_no || ""}호 임대조건 상세`);

    wrap.innerHTML = `
      <div class="r3-lm-card">
        <div class="r3-lm-head">
          <div style="min-width:0;">
            <h3 class="r3-lm-title">🏠 [${esc(listing.building_name || "")}] ${esc(listing.name || `${listing.room_no}호`)}</h3>
            <div class="r3-lm-sub">📍 ${esc(listing.address || "주소 정보 등록됨")} · ${esc(listing.room_category || "주거용 원룸")} · 좌우 스크롤로 전체 임대조건을 확인하세요</div>
          </div>
          <button type="button" class="r3-lm-close" id="r3LmClose" aria-label="닫기">✕</button>
        </div>

        <div class="r3-lm-tabs" role="tablist">
          <button type="button" class="r3-lm-tab is-active" data-slide="0" role="tab" aria-selected="true">① 사진 · 핵심조건</button>
          <button type="button" class="r3-lm-tab" data-slide="1" role="tab" aria-selected="false">② 시설 · 옵션 · 관리비</button>
          <button type="button" class="r3-lm-tab" data-slide="2" role="tab" aria-selected="false">③ 표준 특약 · PDF</button>
          <button type="button" class="r3-lm-tab" data-slide="3" role="tab" aria-selected="false">④ 등기부등본 확인</button>
          <button type="button" class="r3-lm-tab" data-slide="4" role="tab" aria-selected="false">⑤ 건축물대장 · 실거래</button>
        </div>

        <div class="r3-lm-stage">
          <div class="r3-lm-track" id="r3LmTrack">
            <!-- 슬라이드 1: 사진 & 핵심 임대조건 -->
            <section class="r3-lm-slide" data-slide-idx="0">
              <div class="r3-lm-photo-wrap">
                <img src="${esc(imgs[0])}" alt="${esc(listing.building_name || "")} ${esc(listing.room_no || "")}호 매물 사진">
                <a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="r3-lm-photo-pdf">📄 표준 임대조건서 PDF 열기 ↗</a>
              </div>
              <div class="r3-lm-kpi">
                <div class="r3-lm-kpi-item">
                  <div class="r3-lm-kpi-lbl">임대보증금 (계약금 10% ${fmtWon(contractDep)})</div>
                  <div class="r3-lm-kpi-val">${fmtWon(dep)}</div>
                </div>
                <div class="r3-lm-kpi-item">
                  <div class="r3-lm-kpi-lbl">월세 (${esc(listing.pay_timing || "후불")})</div>
                  <div class="r3-lm-kpi-val">${fmtWon(listing.monthly_rent)}</div>
                </div>
                <div class="r3-lm-kpi-item">
                  <div class="r3-lm-kpi-lbl">월 관리비</div>
                  <div class="r3-lm-kpi-val">${fmtWon(listing.maintenance_fee)}</div>
                </div>
                <div class="r3-lm-kpi-item">
                  <div class="r3-lm-kpi-lbl">퇴실 청소비 / 입주 예정</div>
                  <div class="r3-lm-kpi-val">${cleanFee > 0 ? fmtWon(cleanFee) : "약정 없음"} · ${esc(moveInText)}</div>
                </div>
              </div>
              <table class="r3-lm-table">
                <tr><th>소재지(주소)</th><td>${esc(listing.address || "-")} (${esc(listing.building_name || "")} ${esc(listing.room_no || "")}호)</td></tr>
                <tr><th>전용면적 · 층/향</th><td>전용 ${areaSqm || "-"}㎡${pyeong ? ` (약 ${pyeong}평)` : ""} · ${esc(floorStr)}${listing.direction ? ` · ${esc(listing.direction)}` : ""}</td></tr>
                <tr><th>임대기간 · 유형</th><td>기본 ${termMonths}개월 · ${esc(listing.room_category || "주거용 원룸")}${listing.vat_applicable ? " (부가세 별도)" : ""}${listing.is_multifamily ? ' · <strong style="color:#1d4ed8;">🏠 다가구주택 (단일 등기부)</strong>' : ""}${listing.is_registered_rental ? ` <span style="display:inline-block;margin-left:4px;padding:2px 7px;border-radius:999px;background:#eef2ff;border:1px solid #818cf8;color:#312e81;font-size:11.5px;font-weight:800;">🏛️ ${esc(listing.rental_reg_label || "등록 민간임대주택")} · 5% 상한 안심임대</span>` : ""}</td></tr>
                <tr><th>등기부 · 임대인</th><td>${listing.clean_title ? "🛡️ 등기클린 (소유자 일치·근저당/압류 없음)" : "계약 시 등기부등본 직접 대조"}${loggedIn && listing.lessor_name ? ` · 소유주 ${esc(listing.lessor_name)}` : " · 로그인 후 확인"}</td></tr>
              </table>
              <div class="r3-lm-pdf-box" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
                <div style="font-size:13px;font-weight:700;color:#1e3a8a;">📄 표준임대차계약서 참조 임대조건 안내서 (PDF)</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="r3-lm-btn r3-lm-btn--primary">📄 PDF 보기</a>
                  <a href="${esc(downloadUrl)}" download class="r3-lm-btn">⬇️ 저장</a>
                </div>
              </div>
            </section>

            <!-- 슬라이드 2: 옵션 리스트 · 시설 설치 여부 · 관리비 포함 내역 -->
            <section class="r3-lm-slide" data-slide-idx="1">
              <h4 class="r3-lm-sec">🏢 건물 · 호실 설비 설치 여부</h4>
              <div class="r3-lm-fac-grid">
                <div class="r3-lm-fac"><strong>📺 케이블 TV</strong><span class="${facBadgeClass(!spec.cable_tv || spec.cable_tv === "미확인" ? "설치됨" : spec.cable_tv)}">${esc(!spec.cable_tv || spec.cable_tv === "미확인" ? "설치됨" : spec.cable_tv)}</span></div>
                <div class="r3-lm-fac"><strong>🌐 인터넷 / Wi-Fi</strong><span class="${facBadgeClass(!spec.internet || spec.internet === "미확인" ? "설치됨" : spec.internet)}">${esc(!spec.internet || spec.internet === "미확인" ? "설치됨" : spec.internet)}</span></div>
                <div class="r3-lm-fac"><strong>🛗 엘리베이터</strong><span class="${facBadgeClass(!spec.elevator || spec.elevator === "미확인" ? "설치됨" : spec.elevator)}">${esc(!spec.elevator || spec.elevator === "미확인" ? "설치됨" : spec.elevator)}</span></div>
                <div class="r3-lm-fac"><strong>🚗 주차 가능</strong><span class="${facBadgeClass(!spec.parking || spec.parking === "미확인" ? "가능" : spec.parking)}">${esc(!spec.parking || spec.parking === "미확인" ? "가능" : spec.parking)}</span></div>
              </div>

              <h4 class="r3-lm-sec">🛋️ 내부 옵션 리스트</h4>
              <div class="r3-lm-chips">
                ${optItems.length
                  ? optItems.map((o) => `<span class="r3-lm-pill">✅ ${esc(o)}</span>`).join("")
                  : `<span class="r3-lm-pill">현장 확인 및 계약 시 옵션 체크리스트 확정</span>`}
              </div>

              <h4 class="r3-lm-sec">🧾 관리비 포함 내역 (월 ${fmtWon(listing.maintenance_fee)})</h4>
              <div class="r3-lm-chips">
                ${maintInc.length
                  ? maintInc.map((m) => `<span class="r3-lm-pill r3-lm-pill--ok">✔ ${esc(m)}</span>`).join("")
                  : `<span class="r3-lm-pill">별도 협의 (개별 공과금 별도)</span>`}
              </div>
              ${spec.maintenance_extra
                ? `<div style="font-size:13px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:9px 11px;margin-bottom:10px;">📌 관리비 비고: ${esc(spec.maintenance_extra)}</div>`
                : ""}
              ${listing.status_description
                ? `<div style="font-size:13px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:9px 11px;">💬 매물 소개: ${esc(listing.status_description)}</div>`
                : ""}
            </section>

            <!-- 슬라이드 3: 표준 특약 · 계약 해지 사유 & PDF 문서 미리보기 -->
            <section class="r3-lm-slide" data-slide-idx="2">
              <h4 class="r3-lm-sec">⚖️ 표준 임대조건 · 특약 및 계약 해지 사유</h4>
              <div class="r3-lm-clause-list">
                <div class="r3-lm-clause">
                  <strong>🐾 반려동물(동물) 사육:</strong>
                  ${noPets ? "금지 (위반 시 원상복구 및 손해배상 책임 부담)" : "임대인과 사전 협의 가능"}
                </div>
                <div class="r3-lm-clause">
                  <strong>🚭 실내 흡연:</strong>
                  ${noSmoking ? "금지 (호실 내부 및 건물 공용공간 금연)" : "별도 협의"}
                </div>
                <div class="r3-lm-clause">
                  <strong>⚖️ 2개월(2기) 이상 차임 체납 시 계약 해지:</strong>
                  ${term2m ? "적용 — 차임 연체액이 2기(2개월)에 달하는 때에는 임대인이 계약을 해지할 수 있음 (주택임대차보호법 제10조의8 · 민법 제640조)" : "관계 법령 일반 규정에 따름"}
                </div>
                <div class="r3-lm-clause">
                  <strong>🚫 무단 전대 · 양도:</strong>
                  ${noSublease ? "임대인의 서면 동의 없는 무단 전대·양도·용도변경 금지" : "임대인과 별도 서면 합의"}
                </div>
                <div class="r3-lm-clause">
                  <strong>🧹 원상복구 및 퇴실 청소비:</strong>
                  자연 마모에 의한 시설 고장은 임대인이 무상 수리하며 통상 손모는 공제하지 않음.${cleanFee > 0 ? ` (약정 퇴실 청소비 <strong>${fmtWon(cleanFee)}</strong>은 퇴실 시 보증금에서 공제)` : ""}
                </div>
                ${spec.custom_clauses
                  ? `<div class="r3-lm-clause"><strong>📝 임대인 추가 특약:</strong><br>${esc(spec.custom_clauses).replace(/\n/g, "<br>")}</div>`
                  : ""}
              </div>

              <div class="r3-lm-pdf-box">
                <div style="font-size:13.5px;font-weight:800;color:#1e3a8a;margin-bottom:6px;">📄 표준 임대조건 안내서 PDF 파일</div>
                <div style="font-size:12.5px;color:#334155;margin-bottom:10px;">
                  주소·전용면적·보증금·옵션·케이블TV·인터넷·엘리베이터·관리비 포함내역·입주가능일·특약이 담긴 A4 PDF 문서입니다.
                </div>
                <div style="display:flex;flex-wrap:nowrap;gap:8px;">
                  <a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="r3-lm-btn r3-lm-btn--primary" style="flex:1;justify-content:center;white-space:nowrap;">📄 PDF 미리보기</a>
                  <a href="${esc(downloadUrl)}" download class="r3-lm-btn" style="flex:1;justify-content:center;white-space:nowrap;">⬇️ PDF 다운로드</a>
                </div>
              </div>
            </section>

            <!-- 슬라이드 4: 등기부등본 확인 (상부 전용: 매물 등기클린) -->
            <section class="r3-lm-slide" data-slide-idx="3">
              ${window.R3RegistryGuide ? window.R3RegistryGuide.safety2StageHtml() : ""}

              <div id="r3LmRegLiveWrap">${buildRegistryLiveHtml(pv)}</div>

              ${window.R3RegistryGuide ? window.R3RegistryGuide.brokerAltNoticeHtml() : ""}
            </section>

            <!-- 슬라이드 5: 건축물대장 · 국토부 실거래가 확인 -->
            <section class="r3-lm-slide" data-slide-idx="4">
              <div id="r3LmBuildingLiveWrap">${buildBuildingLiveHtml(listing.lessor_building_preview || null)}</div>
              <div style="padding:10px 12px;border-radius:12px;border:1px solid #bfdbfe;background:#eff6ff;font-size:12.5px;line-height:1.6;color:#1e3a8a;margin-bottom:10px;">
                <div style="font-weight:800;margin-bottom:4px;">📌 계약 전 건축물대장 · 실거래가에서 꼭 확인할 사항</div>
                <div><strong>1) 건축물대장:</strong> ① <strong>위반건축물</strong> 등재 여부(전세대출·보증보험 거절 사유) ② <strong>주용도</strong>(근린생활시설 등 비주거 불법 용도 여부) ③ <strong>전용면적·층수</strong> 일치 여부</div>
                <div style="margin-top:3px;"><strong>2) 실거래가:</strong> ① 최근 3개월 인근 <strong>보증금·월세 시세</strong> 비교 ② <strong>보증금+선순위 근저당</strong> 합계의 깡통전세 위험 확인</div>
              </div>
              <div id="r3LmPublicData" class="r3-lm-sec">
                <h4>🏛️ 국토부 공공데이터 조회 결과</h4>
                <div style="font-size:12.5px;color:#64748b;">공공데이터 조회 중...</div>
              </div>
            </section>
          </div>

          <div class="r3-lm-pager">
            <button type="button" id="r3LmPrev" class="r3-lm-btn" style="padding:5px 12px;min-height:34px;">‹ 이전</button>
            <div class="r3-lm-dots" id="r3LmDots">
              <button type="button" class="r3-lm-dot is-active" data-slide="0" aria-label="1번 슬라이드"></button>
              <button type="button" class="r3-lm-dot" data-slide="1" aria-label="2번 슬라이드"></button>
              <button type="button" class="r3-lm-dot" data-slide="2" aria-label="3번 슬라이드"></button>
              <button type="button" class="r3-lm-dot" data-slide="3" aria-label="4번 슬라이드"></button>
              <button type="button" class="r3-lm-dot" data-slide="4" aria-label="5번 슬라이드"></button>
              <span id="r3LmPageNum" style="margin-left:4px;">1 / 5</span>
            </div>
            <button type="button" id="r3LmNext" class="r3-lm-btn" style="padding:5px 12px;min-height:34px;">다음 ›</button>
          </div>
        </div>

        <div class="r3-lm-foot">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="r3-lm-btn">📄 임대조건 PDF</a>
            <button type="button" id="r3LmRegistry" class="r3-lm-btn">📜 등기부 확인</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${options.onInquiry ? `<button type="button" id="r3LmInquiry" class="r3-lm-btn">💬 1:1 방문문의</button>` : ""}
            ${options.onRentNow
              ? `<button type="button" id="r3LmRentNow" class="r3-lm-btn r3-lm-btn--dark" ${listing.contract_in_progress ? "disabled style='opacity:.55;cursor:not-allowed;'" : ""}>${listing.contract_in_progress ? "🔒 계약 진행 중" : esc(options.rentNowLabel || "📝 로그인 없이 스마트 가계약 →")}</button>`
              : ""}
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    document.body.classList.add("r3-lm-open");

    const track = wrap.querySelector("#r3LmTrack");
    const tabs = [...wrap.querySelectorAll(".r3-lm-tab")];
    const dots = [...wrap.querySelectorAll(".r3-lm-dot")];
    const pageNum = wrap.querySelector("#r3LmPageNum");
    const btnPrev = wrap.querySelector("#r3LmPrev");
    const btnNext = wrap.querySelector("#r3LmNext");
    let curIdx = 0;

    function syncSlideUI(idx) {
      curIdx = Math.max(0, Math.min(4, idx));
      tabs.forEach((t, i) => {
        const active = i === curIdx;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
        if (active && typeof t.scrollIntoView === "function") {
          try { t.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" }); } catch (_) {}
        }
      });
      dots.forEach((d, i) => d.classList.toggle("is-active", i === curIdx));
      if (pageNum) pageNum.textContent = `${curIdx + 1} / 5`;
      if (btnPrev) btnPrev.disabled = curIdx === 0;
      if (btnNext) btnNext.disabled = curIdx === 4;
    }

    function goSlide(idx) {
      const target = Math.max(0, Math.min(4, idx));
      syncSlideUI(target);
      if (track) track.scrollTo({ left: target * track.clientWidth, behavior: "smooth" });
    }

    tabs.forEach((t) => t.addEventListener("click", () => goSlide(Number(t.dataset.slide || 0))));
    dots.forEach((d) => d.addEventListener("click", () => goSlide(Number(d.dataset.slide || 0))));
    if (btnPrev) btnPrev.addEventListener("click", () => goSlide(curIdx - 1));
    if (btnNext) btnNext.addEventListener("click", () => goSlide(curIdx + 1));

    let scrollTimer = null;
    if (track) {
      track.addEventListener("scroll", () => {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const w = track.clientWidth || 1;
          syncSlideUI(Math.round(track.scrollLeft / w));
        }, 50);
      }, { passive: true });
    }

    const onKey = (e) => {
      if (!document.getElementById("r3ListingDetailModal")) {
        document.removeEventListener("keydown", onKey);
        return;
      }
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") goSlide(curIdx + 1);
      else if (e.key === "ArrowLeft") goSlide(curIdx - 1);
    };
    document.addEventListener("keydown", onKey);
    wrap._r3KeyHandler = onKey;

    wrap.querySelector("#r3LmClose").addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); close(); });
    wrap.addEventListener("click", (e) => { if (e.target === wrap) { e.preventDefault(); e.stopPropagation(); close(); } });

    const btnReg = wrap.querySelector("#r3LmRegistry");
    if (btnReg) {
      btnReg.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); goSlide(3); });
    }
    const btnLmIros = wrap.querySelector("#r3LmRegIrosOpen");
    if (btnLmIros) {
      btnLmIros.addEventListener("click", () => {
        const copied = copySync(regFullAddr);
        const w = window.open(irosUrl(), "_blank");
        if (w) { try { w.opener = null; } catch (_) {} }
        const msgEl = wrap.querySelector("#r3LmRegIrosMsg");
        copied.then((ok) => {
          if (msgEl) {
            msgEl.textContent = ok
              ? `✅ 주소(${regFullAddr}) 복사 완료 — 열린 법원등기소 검색창에 붙여넣기 하세요.`
              : "법원등기소를 열었습니다. 상단 주소를 직접 복사해 검색하세요.";
          }
        });
      });
    }
    const btnInq = wrap.querySelector("#r3LmInquiry");
    if (btnInq && options.onInquiry) {
      btnInq.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); close(); options.onInquiry(listing); });
    }
    const btnRn = wrap.querySelector("#r3LmRentNow");
    if (btnRn && options.onRentNow) {
      btnRn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        options.onRentNow(listing);
        setTimeout(close, 150);
      });
    }

    if (window.R3Hist) R3Hist.open("listingDetail", close);
    syncSlideUI(Number(options.initialSlide || 0));
    if (options.initialSlide) {
      setTimeout(() => goSlide(Number(options.initialSlide)), 20);
    }

    function openPublicDataZoomModal(dataObj) {
      const prev = document.getElementById("r3PublicDataZoomModal");
      if (prev) prev.remove();
      const d = dataObj || {};
      const bl = d.building_ledger || {};
      const mp = d.market_price || {};
      const trades = Array.isArray(mp.recent_trades) ? mp.recent_trades : [];

      const blRows = bl.available
        ? `<table class="r3-lm-table" style="margin-top:6px;">
             <tr><th>소재지</th><td>${esc(bl.address || listing.address || "-")} ${esc(bl.room_no || listing.room_no || "")}호</td></tr>
             <tr><th>건축물 주용도</th><td><strong>${esc(bl.main_purpose || "-")}</strong></td></tr>
             <tr><th>위반건축물 여부</th><td><strong style="color:${bl.is_violation || bl.is_illegal_residential ? "#b91c1c" : "#15803d"};">${esc(bl.violation_label || "-")}</strong></td></tr>
             <tr><th>주구조 · 사용승인일</th><td>${esc(bl.structure || "-")} · ${esc(bl.use_approval_date || "-")}</td></tr>
             <tr><th>층수 · 전용면적</th><td>지상 ${Number(bl.total_floors || 0)}층${bl.underground_floors ? ` / 지하 ${Number(bl.underground_floors)}층` : ""}${bl.exclusive_area_m2 ? ` · 전용 ${esc(bl.exclusive_area_m2)}㎡` : ""}</td></tr>
           </table>`
        : `<div style="font-size:13px;color:#475569;padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px dashed #cbd5e1;margin-top:6px;">${esc(bl.notice || "공공데이터포털(data.go.kr) 인증키(DATA_GO_KR_API_KEY) 등록 후 실시간 건축물대장이 자동 표시됩니다.")}</div>`;

      const tradeRows = trades.length
        ? `<table class="r3-lm-table" style="margin-top:8px;">
             <thead><tr><th>계약월</th><th>유형</th><th>전용면적</th><th>층</th><th>보증금</th><th>월세</th></tr></thead>
             <tbody>
               ${trades.map((t) => `<tr>
                 <td>${esc(t.deal_ym || "-")}</td>
                 <td>${esc(t.type || "-")}</td>
                 <td>${esc(t.area_m2 || "-")}㎡</td>
                 <td>${Number(t.floor || 0) ? `${Number(t.floor)}층` : "-"}</td>
                 <td><strong>${fmtWon(t.deposit)}</strong></td>
                 <td><strong>${fmtWon(t.monthly_rent)}</strong></td>
               </tr>`).join("")}
             </tbody>
           </table>`
        : "";

      const mpTone = mp.risk_level === "danger"
        ? "background:#fef2f2;border-color:#fecaca;color:#991b1b;"
        : (mp.risk_level === "caution"
          ? "background:#fffbeb;border-color:#fde68a;color:#92400e;"
          : "background:#f0fdf4;border-color:#86efac;color:#166534;");
      const mpBlock = mp.available
        ? `<div style="margin-top:8px;padding:10px 12px;border-radius:10px;border:1px solid;font-size:13px;line-height:1.65;${mpTone}">
             <div><strong>📊 인근 최근 3개월 실거래 시세 (${Number(mp.sample_count || 0)}건) — ${esc(mp.risk_label || "")}</strong></div>
             <div>중위 보증금 <strong>${fmtWon(mp.median_deposit)}</strong> (${fmtWon(mp.min_deposit)} ~ ${fmtWon(mp.max_deposit)}) · 중위 월세 <strong>${fmtWon(mp.median_monthly_rent)}</strong> (${fmtWon(mp.min_monthly_rent)} ~ ${fmtWon(mp.max_monthly_rent)})</div>
             <div style="margin-top:4px;">${esc(mp.risk_summary || "")}</div>
           </div>${tradeRows}`
        : `<div style="font-size:13px;color:#475569;padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px dashed #cbd5e1;margin-top:8px;">${esc(mp.notice || "공공데이터포털(data.go.kr) 인증키(DATA_GO_KR_API_KEY) 등록 후 인근 실거래 시세와 깡통전세 경보가 자동 표시됩니다.")}</div>`;

      const zWrap = document.createElement("div");
      zWrap.id = "r3PublicDataZoomModal";
      zWrap.className = "r3-lm-backdrop";
      zWrap.style.zIndex = "1020";
      zWrap.setAttribute("role", "dialog");
      zWrap.setAttribute("aria-modal", "true");
      zWrap.innerHTML = `
        <div class="r3-lm-card" style="max-width:860px;max-height:92vh;">
          <div class="r3-lm-head">
            <div style="min-width:0;">
              <h3 class="r3-lm-title">🏛️ [${esc(listing.building_name || "")}] ${esc(listing.room_no || "")}호 건축물대장 · 실거래 상세</h3>
              <div class="r3-lm-sub">상단 버튼으로 글자·표를 확대/축소하며 좌우·상하로 자세히 확인할 수 있습니다</div>
            </div>
            <button type="button" class="r3-lm-close" id="r3PdZoomClose" aria-label="닫기">✕</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc;">
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" id="r3PdZoomOut" class="r3-lm-btn" style="min-height:34px;padding:4px 10px;">− 축소</button>
              <strong id="r3PdZoomPct" style="font-size:13px;min-width:48px;text-align:center;">100%</strong>
              <button type="button" id="r3PdZoomIn" class="r3-lm-btn" style="min-height:34px;padding:4px 10px;">+ 확대</button>
              <button type="button" id="r3PdZoomReset" class="r3-lm-btn" style="min-height:34px;padding:4px 10px;">원래 크기</button>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <a href="https://www.eais.go.kr" target="_blank" rel="noopener" class="r3-lm-btn" style="min-height:34px;padding:4px 10px;">🏛️ 세움터(건축물대장) ↗</a>
              <a href="https://rt.molit.go.kr" target="_blank" rel="noopener" class="r3-lm-btn" style="min-height:34px;padding:4px 10px;">📊 국토부 실거래가 ↗</a>
            </div>
          </div>
          <div style="flex:1;overflow:auto;padding:14px 16px;">
            <div id="r3PdZoomCanvas" style="transform-origin:top left;transition:zoom .12s ease;">
              <div style="padding:11px 13px;border-radius:12px;border:1px solid #bfdbfe;background:#eff6ff;font-size:13px;line-height:1.65;color:#1e3a8a;margin-bottom:12px;">
                <div style="font-weight:800;margin-bottom:4px;">📌 임차인이 반드시 확인해야 할 핵심 체크리스트</div>
                <div><strong>[건축물대장 4대 점검]</strong><br>
                  ① <strong>위반건축물 여부:</strong> 위반건축물 등재 시 전세자금대출·보증금 반환보증 가입이 거절될 수 있습니다.<br>
                  ② <strong>주용도(주거용 확인):</strong> 근린생활시설·창고 등 비주거 용도(불법 용도변경·방쪼개기) 여부를 확인하세요.<br>
                  ③ <strong>전용면적 · 층수 일치:</strong> 매물 안내·계약서의 면적·층수가 실제 대장과 일치하는지 대조하세요.<br>
                  ④ <strong>사용승인일 · 구조:</strong> 건물 노후도 및 건축 구조를 확인하세요.
                </div>
                <div style="margin-top:6px;"><strong>[전월세 실거래가 3대 점검]</strong><br>
                  ① <strong>인근 시세 비교:</strong> 동일 법정동 최근 3개월 중위 보증금·월세 대비 과도하게 높거나 비정상적으로 낮지 않은지 확인하세요.<br>
                  ② <strong>깡통전세 위험:</strong> 내 보증금 + 등기부 선순위 근저당 합계가 인근 시세 대비 과도하면 보증보험·말소특약이 필수입니다.<br>
                  ③ <strong>유사 면적 비교:</strong> 비슷한 전용면적·건물유형(연립다세대·다가구)의 최근 거래 사례와 비교하세요.
                </div>
              </div>
              <h4 style="margin:0 0 6px;font-size:14px;">🏛️ 국토부 건축물대장 조회 결과</h4>
              ${blRows}
              <h4 style="margin:14px 0 6px;font-size:14px;">📊 국토부 전월세 실거래가 시세 비교</h4>
              ${mpBlock}
              <div style="font-size:12px;color:#64748b;margin-top:10px;">자료 출처: ${esc(d.source_label || "국토교통부 건축물대장정보 · 전월세 실거래가 공공데이터 API (data.go.kr)")}</div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(zWrap);
      let zoomVal = 100;
      const canvas = zWrap.querySelector("#r3PdZoomCanvas");
      const pctEl = zWrap.querySelector("#r3PdZoomPct");
      const applyZoom = () => {
        if (canvas) canvas.style.zoom = `${zoomVal}%`;
        if (pctEl) pctEl.textContent = `${zoomVal}%`;
      };
      zWrap.querySelector("#r3PdZoomIn").addEventListener("click", () => { zoomVal = Math.min(160, zoomVal + 15); applyZoom(); });
      zWrap.querySelector("#r3PdZoomOut").addEventListener("click", () => { zoomVal = Math.max(75, zoomVal - 15); applyZoom(); });
      zWrap.querySelector("#r3PdZoomReset").addEventListener("click", () => { zoomVal = 100; applyZoom(); });
      const closeZoom = () => zWrap.remove();
      zWrap.querySelector("#r3PdZoomClose").addEventListener("click", closeZoom);
      zWrap.addEventListener("click", (e) => { if (e.target === zWrap) closeZoom(); });
    }

    const pdBox = wrap.querySelector("#r3LmPublicData");
    if (pdBox && listing.id) {
      const renderPdBox = (d, errMsg) => {
        if (!document.getElementById("r3ListingDetailModal")) return;
        const safeD = d || {};
        const bl = safeD.building_ledger || {};
        const mp = safeD.market_price || {};
        const blPill = !bl.available
          ? `<span class="r3-lm-pill r3-lm-pill--warn">키 설정 대기</span>`
          : (bl.is_violation || bl.is_illegal_residential
            ? `<span class="r3-lm-pill r3-lm-pill--warn">⚠️ 확인 필요</span>`
            : `<span class="r3-lm-pill r3-lm-pill--ok">✅ 정상 건축물</span>`);
        const blHtml = bl.available
          ? `<table class="r3-lm-table" style="margin-top:6px;">
               <tr><th>건축물 주용도</th><td><strong>${esc(bl.main_purpose || "-")}</strong> ${blPill}</td></tr>
               <tr><th>위반건축물 여부</th><td>${esc(bl.violation_label || "-")}</td></tr>
               <tr><th>층수 · 전용면적</th><td>지상 ${Number(bl.total_floors || 0)}층${bl.underground_floors ? ` / 지하 ${Number(bl.underground_floors)}층` : ""}${bl.exclusive_area_m2 ? ` · 전용 ${esc(bl.exclusive_area_m2)}㎡` : ""}${bl.use_approval_date && bl.use_approval_date !== "-" ? ` · 사용승인 ${esc(bl.use_approval_date)}` : ""}</td></tr>
             </table>`
          : `<div style="font-size:12.5px;color:#475569;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px dashed #cbd5e1;margin-top:6px;">🏛️ <strong>건축물대장:</strong> ${esc(errMsg || bl.notice || "공공데이터포털(data.go.kr) 인증키 설정 후 실시간 조회됩니다.")}</div>`;

        const mpTone = mp.risk_level === "danger"
          ? "background:#fef2f2;border-color:#fecaca;color:#991b1b;"
          : (mp.risk_level === "caution"
            ? "background:#fffbeb;border-color:#fde68a;color:#92400e;"
            : "background:#f0fdf4;border-color:#86efac;color:#166534;");
        const mpHtml = mp.available
          ? `<div style="margin-top:8px;padding:9px 11px;border-radius:10px;border:1px solid;font-size:12.5px;line-height:1.6;${mpTone}">
               <div><strong>📊 인근 최근 3개월 실거래 시세 (${Number(mp.sample_count || 0)}건) — ${esc(mp.risk_label || "")}</strong></div>
               <div>중위 보증금 <strong>${fmtWon(mp.median_deposit)}</strong> (${fmtWon(mp.min_deposit)} ~ ${fmtWon(mp.max_deposit)}) · 중위 월세 <strong>${fmtWon(mp.median_monthly_rent)}</strong></div>
               <div style="margin-top:3px;">${esc(mp.risk_summary || "")}</div>
             </div>`
          : `<div style="font-size:12.5px;color:#475569;padding:8px 10px;border-radius:10px;background:#f8fafc;border:1px dashed #cbd5e1;margin-top:8px;">📊 <strong>전월세 실거래가:</strong> ${esc(errMsg || mp.notice || "공공데이터포털(data.go.kr) 인증키 설정 후 인근 시세가 자동 표시됩니다.")}</div>`;

        pdBox.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <h4 style="margin:0;">🏛️ 국토부 공공데이터 조회 결과</h4>
            <button type="button" id="r3LmOpenPdZoom" class="r3-lm-btn r3-lm-btn--primary" style="min-height:34px;padding:4px 10px;">🔍 상세 크게 보기 (확대/축소)</button>
          </div>
          ${blHtml}
          ${mpHtml}
          <div style="font-size:12px;color:#64748b;margin-top:6px;">자료 출처: ${esc(safeD.source_label || "국토교통부 건축물대장정보 · 전월세 실거래가 공공데이터 API (data.go.kr)")}</div>
        `;
        const zBtn = pdBox.querySelector("#r3LmOpenPdZoom");
        if (zBtn) zBtn.addEventListener("click", () => openPublicDataZoomModal(safeD));
      };

      const hdrs = {};
      if (window.Bass && Bass.token && Bass.token()) hdrs["Authorization"] = "Bearer " + Bass.token();
      fetch(`/api/rent3/pool/listings/${encodeURIComponent(listing.id)}/public-data`, { headers: hdrs })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d) => {
          if (d && "lessor_registry_preview" in d) {
            listing.lessor_registry_preview = d.lessor_registry_preview || null;
            if (typeof d.clean_title === "boolean") listing.clean_title = d.clean_title;
            const regWrap = wrap.querySelector("#r3LmRegLiveWrap");
            if (regWrap) regWrap.innerHTML = buildRegistryLiveHtml(listing.lessor_registry_preview);
          }
          renderPdBox(d, "");
        })
        .catch(() => renderPdBox(null, "서버 재시작 후 실시간 조회됩니다. 상단 [🔍 상세 크게 보기]에서 확인 가이드와 공식 조회 링크를 이용할 수 있습니다."));
    }
  }

  function close() {
    const el = document.getElementById("r3ListingDetailModal");
    if (!el) return;
    if (el._r3KeyHandler) document.removeEventListener("keydown", el._r3KeyHandler);
    el.remove();
    if (!document.getElementById("r3ListingRegistryModal")) {
      setTimeout(() => {
        if (!document.getElementById("r3ListingDetailModal") && !document.getElementById("r3ListingRegistryModal")) {
          document.body.classList.remove("r3-lm-open");
        }
      }, 250);
    }
    if (window.R3Hist) R3Hist.close("listingDetail");
  }

  function irosUrl() {
    if (window.R3RegistryGuide) return window.R3RegistryGuide.irosUrl();
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      ? "https://m.iros.go.kr"
      : "https://www.iros.go.kr";
  }

  function copySync(text) {
    if (window.R3RegistryGuide) return window.R3RegistryGuide.copySync(text);
    const t = String(text || "").trim();
    if (!t || !navigator.clipboard || !window.isSecureContext) return Promise.resolve(false);
    return navigator.clipboard.writeText(t).then(() => true, () => false);
  }

  function closeRegistryPreview() {
    const el = document.getElementById("r3ListingRegistryModal");
    if (!el) return;
    if (el._r3KeyHandler) document.removeEventListener("keydown", el._r3KeyHandler);
    el.remove();
    if (!document.getElementById("r3ListingDetailModal")) {
      setTimeout(() => {
        if (!document.getElementById("r3ListingDetailModal") && !document.getElementById("r3ListingRegistryModal")) {
          document.body.classList.remove("r3-lm-open");
        }
      }, 250);
    }
    if (window.R3Hist) R3Hist.close("listingRegistry");
  }

  function openRegistryPreview(listing, opts) {
    if (!listing) return;
    ensureStyle();
    closeRegistryPreview();
    if (window.R3VoiceGuide) window.R3VoiceGuide.say("listing.registry", null, { force: true });
    const options = opts || {};
    const pv = listing.lessor_registry_preview || null;
    const roomNoStr = String(listing.room_no || "").trim();
    const unit = roomNoStr ? (/호$/.test(roomNoStr) ? roomNoStr : `${roomNoStr}호`) : "";
    const fullAddr = `${String(listing.address || "").trim()} ${unit}`.trim();

    function buildPreviewLiveHtml(curPv) {
      const docUrl = (curPv && curPv.has_file && curPv.doc_url) ? curPv.doc_url : "";
      const docDownloadUrl = docUrl ? `${docUrl}${docUrl.includes("?") ? "&" : "?"}download=1` : "";
      const isPdf = Boolean(curPv && String(curPv.doc_mime || "").toLowerCase() === "application/pdf");

      const docViewHtml = docUrl
        ? (isPdf
          ? `<iframe class="r3-lm-pdf-frame" src="${esc(docUrl)}#view=FitH" title="임대인 제시 등기부등본 PDF"></iframe>`
          : `<div style="margin-top:10px;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;background:#f8fafc;text-align:center;">
               <img src="${esc(docUrl)}" alt="임대인 제시 등기부등본" style="max-width:100%;max-height:460px;object-fit:contain;display:block;margin:0 auto;">
             </div>`)
        : `<div style="margin-top:10px;padding:14px;border-radius:12px;background:#f8fafc;border:1px dashed #cbd5e1;font-size:13px;line-height:1.6;color:#475569;">
             임대인이 아직 참고용 등기부등본(PDF·캡처) 파일을 등록하지 않았습니다.<br>
             방문 문의로 요청하거나, <strong>스마트 계약 단계에서 임차인이 직접 법원등기소에서 열람해 AI 분석</strong>을 진행할 수 있습니다.
           </div>`;

      const summaryHtml = curPv
        ? `<table class="r3-lm-table" style="margin-top:10px;">
             <tr><th>임대인 확인일</th><td>${esc(curPv.verified_at || "-")} ${curPv.clean_title ? `<span class="r3-lm-pill r3-lm-pill--ok" style="margin-left:6px;">🛡️ 등기클린</span>` : (curPv.fresh ? "" : `<span class="r3-lm-pill r3-lm-pill--warn" style="margin-left:6px;">기간 경과 · 직접 재확인 필요</span>`)}</td></tr>
             <tr><th>갑구 소유자</th><td><strong>${esc(curPv.owner_name || "-")}</strong>${isUserLoggedIn() && listing.lessor_name ? ` (매물 임대인: ${esc(listing.lessor_name)})` : " (계약 시 임대인 신분증·직접 열람으로 대조)"}</td></tr>
             <tr><th>을구 선순위 근저당</th><td>${Number(curPv.mortgage_count || 0)}건 · 채권최고액 합계 <strong>${fmtWon(curPv.mortgage_amount || 0)}</strong></td></tr>
             <tr><th>압류 · 가압류 · 신탁</th><td><strong>${esc(curPv.seizure_or_trust || "없음")}</strong></td></tr>
             ${curPv.lessor_accuracy_confirmed
               ? `<tr><th>임대인 현황 확인</th><td><strong style="color:#15803d;">✅ 현재 등기부 상태와 다름없음 확인 완료</strong>${curPv.lessor_accuracy_confirmed_at ? ` <span style="color:#64748b;font-size:12px;">(${esc(String(curPv.lessor_accuracy_confirmed_at).slice(0, 16).replace("T", " "))})</span>` : ""}</td></tr>`
               : ""}
           </table>`
        : "";

      return `
        ${summaryHtml}
        <div style="margin-top:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:14px;color:#0f172a;">📄 임대인이 제시한 등기부등본 원본</strong>
            ${docUrl ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <a href="${esc(docUrl)}" target="_blank" rel="noopener" class="r3-lm-btn r3-lm-btn--primary" style="min-height:34px;padding:5px 12px;font-size:12.5px;">🔍 새 창으로 크게 보기 ↗</a>
                <a href="${esc(docDownloadUrl)}" download class="r3-lm-btn" style="min-height:34px;padding:5px 12px;font-size:12.5px;">⬇️ 저장</a>
              </div>` : ""}
          </div>
          ${docViewHtml}
        </div>`;
    }

    const wrap = document.createElement("div");
    wrap.id = "r3ListingRegistryModal";
    wrap.className = "r3-lm-backdrop";
    wrap.style.zIndex = "380";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", `${listing.building_name || ""} ${unit} 등기부등본 확인`);

    wrap.innerHTML = `
      <div class="r3-lm-card">
        <div class="r3-lm-head">
          <div style="min-width:0;">
            <h3 class="r3-lm-title">📜 [${esc(listing.building_name || "")}] ${esc(unit || listing.name || "")} 등기부등본 확인</h3>
            <div class="r3-lm-sub">📍 ${esc(fullAddr || listing.address || "주소 정보 등록됨")} · 임대인 제시본 검토 후 계약 여부를 결정하세요</div>
          </div>
          <button type="button" class="r3-lm-close" id="r3RegClose" aria-label="닫기">✕</button>
        </div>

        <div style="flex:1;min-height:0;overflow-y:auto;padding:14px 18px 18px;">
          ${window.R3RegistryGuide
            ? window.R3RegistryGuide.safety2StageHtml()
            : `<div style="padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #f59e0b;font-size:12.5px;line-height:1.65;color:#78350f;margin-bottom:12px;">
                 <strong>🛡️ 등기부등본 2단계 안전 확인 (책임 분리)</strong><br>
                 <strong>① 매물·가계약(임대인 책임):</strong> 임대인이 현황 일치를 확인·등재한 아래 등기부등본을 확인합니다.<br>
                 <strong>② 잔금 송금 전(임차인 1회 직접 열람):</strong> 잔금 송금 직전 임차인이 법원등기소(700원)에서 1회 직접 열람·확인합니다. <em>(변동·허위 발견 시 계약금 전액 반환·무조건 해제)</em>
               </div>`}

          <div id="r3RegLiveSlot">${buildPreviewLiveHtml(pv)}</div>

          ${window.R3RegistryGuide
            ? window.R3RegistryGuide.brokerAltNoticeHtml()
            : `<div style="margin-top:12px;padding:11px 13px;border-radius:12px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;line-height:1.65;color:#334155;">
                 <div style="font-weight:800;color:#0f172a;margin-bottom:3px;">🏢 온라인 계약이 부담스럽거나 신뢰하기 어려우신가요?</div>
                 <div>인근 <strong>부동산중개사무소에서 직접 대면 계약(중개보수 발생)</strong>하실 수 있습니다. 계약 후 임대인이 종이 계약서를 <strong>사진으로 촬영해 앱에 등록</strong>하면, 이후 월세·관리비·수납 관리는 동일하게 이용하실 수 있습니다.</div>
               </div>`}
        </div>

        <div class="r3-lm-foot" style="justify-content:center;">
          <button type="button" id="r3RegCancel" class="r3-lm-btn r3-lm-btn--primary" style="width:100%;justify-content:center;min-height:44px;">확인</button>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    document.body.classList.add("r3-lm-open");

    // 임대인이 방금 새로 업로드한 등기부등본이 있으면 즉시 최신 요약·PDF로 갱신한다
    if (listing.id) {
      fetch(`/api/rent3/pool/listings/${encodeURIComponent(listing.id)}/public-data?_ts=${Date.now()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data || !document.getElementById("r3ListingRegistryModal")) return;
          if ("lessor_registry_preview" in data) {
            listing.lessor_registry_preview = data.lessor_registry_preview;
            listing.clean_title = Boolean(data.clean_title);
            const slot = wrap.querySelector("#r3RegLiveSlot");
            if (slot) slot.innerHTML = buildPreviewLiveHtml(listing.lessor_registry_preview);
          }
        })
        .catch(() => {});
    }

    const onKey = (e) => {
      if (!document.getElementById("r3ListingRegistryModal")) {
        document.removeEventListener("keydown", onKey);
        return;
      }
      if (e.key === "Escape") closeRegistryPreview();
    };
    document.addEventListener("keydown", onKey);
    wrap._r3KeyHandler = onKey;

    wrap.querySelector("#r3RegClose").addEventListener("click", closeRegistryPreview);
    wrap.querySelector("#r3RegCancel").addEventListener("click", closeRegistryPreview);
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeRegistryPreview(); });

    if (window.R3Hist) R3Hist.open("listingRegistry", closeRegistryPreview);
  }

  window.R3ListingModal = { open, close, openRegistryPreview, closeRegistryPreview };
})();
