/* apps/rent_dist/rent3/frontend/demo_tour.js
 * 포털 무료 체험 가이드 모달 (방문자별 격리 샌드박스 demo_<id> · 1클릭 체험 · 종료 시 자동 정리):
 * 1) 임대인/임차인 역할별 핵심 기능과 체험 방법을 카드로 안내
 * 2) 기능을 선택하면 같은 모달 안(iframe)에서 해당 페이지를 바로 체험 (스마트 계약은 1클릭 즉시 계약방 진입)
 * 3) [✅ 체험 완료 · 닫기] / [✕ 닫기] 시 본인 체험 공간(demo_<id>)을 자동 삭제·초기화
 */
(function () {
  "use strict";

  const APP_ID = "rent3";
  const DEMO_KEY = "r3_demo_branch";
  let activeDemoBranch = "";

  function readDemoBranch() {
    try { return window.sessionStorage.getItem(DEMO_KEY) || ""; } catch (_) { return ""; }
  }
  function saveDemoBranch(br) {
    activeDemoBranch = br || "";
    try {
      if (br) window.sessionStorage.setItem(DEMO_KEY, br);
      else window.sessionStorage.removeItem(DEMO_KEY);
    } catch (_) {}
  }

  function buildGuides(demoBranch, tenantId) {
    const br = encodeURIComponent(demoBranch || "demo");
    const tid = encodeURIComponent(tenantId || `tenant_${demoBranch || "demo"}_201`);
    return {
      lessor: {
        title: "🏢 임대인 무료 체험 가이드 (샘플빌)",
        intro: "나만의 독립된 <strong>샘플빌 (201호 입주 · 301호 공실)</strong> 체험 공간입니다. 체험 종료 시 자동으로 정리됩니다.<br><span style='display:inline-block;margin-top:4px;font-size:12.5px;'>🧭 <strong>메뉴 활용:</strong> 좌측 상단 <strong>☰ 햄버거 메뉴</strong>는 건물 전체(세무·경비·만기통보·A/S·CSV), 각 호실 우측 <strong>⋯ 서브 메뉴</strong>는 호실별(수납·계약·매물등록/PDF·등기부·도어락) 기능을 바로 엽니다.</span>",
        items: [
          {
            icon: "📊",
            title: "호실 현황 & 월세 수납장부",
            desc: "호실별 입주·미납 현황을 한눈에 보고, 201호(이임차)의 미납 월세를 테스트 문자로 직접 수납 처리해 보세요.",
            how: "체험 팁: [📋 테스트 문자 넣기] → [⚡ 문자 읽고 수납 처리]를 누르거나 201호 카드를 터치해 보세요.",
            url: `/rent3_lessor/?branch=${br}`,
          },
          {
            icon: "🏷️",
            title: "매물 등록 · 4단계 상세 · A4 PDF",
            desc: "호실별 서브 메뉴(⋯) 활용법을 확인한 뒤, 301호 공실의 보증금·월세·옵션·특약·A4 매물 조건서 PDF 입력 창으로 바로 이동합니다.",
            how: "체험 팁: 301호 조건을 수정·저장하거나 [← 수납 현황]에서 호실 우측 [⋯] 서브 메뉴도 눌러 보세요.",
            preGuide: {
              title: "⋯ 호실별 서브 메뉴 활용법",
              lead: "호실 목록 우측의 <strong>[⋯] 버튼</strong>을 터치하면 해당 호실의 모든 관리 메뉴가 한 번에 열립니다.",
              bullets: [
                "🏷️ <strong>매물등록 · PDF</strong> — 보증금·월세·옵션·특약 입력 및 A4 표준 임대조건서 PDF 자동 생성",
                "💰 <strong>수납내역 · 📄 계약내용</strong> — 월별 납부 장부 수정, 계약 조건·송금자명 관리",
                "⚖️ <strong>만기통보 · 📦 전출정산 · 🤝 스마트 계약</strong> — 갱신/퇴실 통보, 보증금 정산, 전자계약 개시",
                "📜 <strong>등기부등본 등재 · 🔑 도어락/주차 · 🪪 입주안내 카드</strong> — 호실별 필수 자료 관리",
              ],
              confirmText: "✅ 확인 · 301호 매물 등록 입력 창으로 이동 →",
            },
            url: `/rent3_lessor/?branch=${br}&tab=rooms&room=301`,
          },
          {
            icon: "📅",
            title: "만기 D-45 통보 · 재계약 관리",
            desc: "만기 45일 전인 201호의 갱신·퇴실 통보 흐름과 법정 5% 상한 연장 계약을 체험해 보세요.",
            how: "체험 팁: 201호의 만기 D-45 통보 화면에서 갱신/퇴실 통보 절차를 확인하세요.",
            url: `/rent3_lessor/?branch=${br}&tab=expiry`,
          },
          {
            icon: "🤝",
            title: "스마트 전자계약 (13단계 위저드)",
            desc: "301호 공실의 표준계약서 조건·옵션을 조율하고, 임차인 응답 메시지 창과 함께 전자서명·체결까지 체험해 보세요.",
            how: "체험 팁: 내 차례가 끝나면 [💬 임차인 응답 메시지 창]이 자동으로 열립니다.",
            isContract: true,
            url: `/rent3_contract/?role=lessor&call_branch=${br}&call_room=301`,
          },
          {
            icon: "🔑",
            title: "입주 마무리 체험 (등기부2 · 잔금 · 비밀번호·전기·가스)",
            desc: "계약 체결 이후 임차인의 잔금 전 등기부 재확인 → 잔금 입금 확인 → 출입문 비밀번호와 전기·도시가스 사용자 등록 안내 교부를 바로 체험해 보세요.",
            how: "체험 팁: ⑪ 등기부2에서 임차인 응답을 보낸 뒤, ⑫ 잔금에서 [🔑 입금 확인 · 비밀번호·공과금 교부]를 눌러 ⑬ 입주 안내 카드를 확인하세요.",
            isMoveinDemo: true,
            hasPeerReplyBtn: true,
            url: `/rent3_contract/?role=lessor&call_branch=${br}&call_room=301`,
          },
          {
            icon: "🧾",
            title: "세무 리포트 & A/S · 1:1 채팅",
            desc: "좌측 상단 ☰ 햄버거 메뉴 활용법을 확인한 뒤, 부가세·종소세·세금계산서·경비 결산 화면으로 바로 이동합니다.",
            how: "체험 팁: 좌측 상단 [☰] 버튼을 누르면 세무·경비 외에도 만기통보·일괄통보·A/S·CSV 메뉴를 언제든 열 수 있습니다.",
            preGuide: {
              title: "☰ 햄버거 메뉴 활용법",
              lead: "화면 좌측 상단의 <strong>[☰] 햄버거 버튼</strong>을 터치하면 건물 전체 운영·세무 메뉴가 열립니다.",
              bullets: [
                "🧾 <strong>세무 · 경비 · 결산</strong> — 부가가치세·종합소득세·사업장현황신고, 세금계산서/현금영수증 일괄발급 CSV, 관리비 산출근거",
                "⚖️ <strong>만기 통보 · 🔔 일괄 납입 통보</strong> — 건물 전체 호실의 만기 예고 및 월세 안내 문자 일괄 관리",
                "🔧 <strong>A/S 접수 · 💬 임차인과 채팅</strong> — 시설 수리 요청 처리 및 호실별 1:1 대화",
                "📷 <strong>사업자등록증 촬영 · 📥 납부현황 엑셀(CSV)</strong> — 세무사 전달용 자료 자동 추출",
              ],
              confirmText: "✅ 확인 · 세무 리포트 화면으로 이동 →",
            },
            url: `/rent3_lessor/?branch=${br}&tab=tax`,
          },
        ],
      },
      tenant: {
        title: "🔑 임차인 무료 체험 가이드 (샘플빌)",
        intro: "나만의 독립된 <strong>샘플빌 체험 공간 (이임차)</strong>입니다. 체험 종료 시 자동으로 정리되므로 마음껏 눌러보세요.",
        items: [
          {
            icon: "🏠",
            title: "내 집 마이홈 & 월별 납부 내역",
            desc: "샘플빌 201호 입주자(이임차) 화면에서 월별 납부 현황·미납·만기 D-day와 내 계약 PDF를 확인해 보세요.",
            how: "체험 팁: 납부 내역 목록을 스크롤하고 하단바 [내 계약]을 눌러 PDF도 열어 보세요.",
            url: `/rent3_tenant/?tenant=${tid}`,
          },
          {
            icon: "🔍",
            title: "빈집 찾기 & 스마트 전자계약 체험",
            desc: "샘플빌 301호 매물 상세(①~④ 등기부등본 확인)를 둘러보고, [계약 요청]을 눌러 13단계 스마트 전자계약까지 한 번에 체험해 보세요.",
            how: "체험 팁: 301호 카드를 눌러 ①~④ 탭을 본 뒤 계약 요청을 누르면, 상대방 차례마다 [💬 임대인 응답 메시지 창]이 자동으로 열립니다.",
            hasPeerReplyBtn: true,
            url: `/rent3_tenant/?tenant=${tid}&view=listings`,
          },
          {
            icon: "🔑",
            title: "입주 마무리 체험 (등기부2 · 잔금 · 비밀번호·전기·가스)",
            desc: "계약이 이미 체결된 상태로 가정해 임차인 마이홈의 [💰 잔금 처리] 버튼 → ⑪ 등기부2 재확인 → ⑫ 잔금 송금 → ⑬ 비밀번호·전기·가스 안내까지 체험해 보세요.",
            how: "체험 팁: 마이홈 상단 [💰 잔금 처리] 버튼을 눌러 ⑪ 등기부2 → ⑫ 잔금 송금 → ⑬ 입주 안내 카드까지 진행하세요.",
            isMoveinDemo: true,
            hasPeerReplyBtn: true,
            url: `/rent3_tenant/?tenant=${tid}`,
          },
          {
            icon: "🔧",
            title: "A/S 수리 요청 & 임대인 1:1 채팅",
            desc: "시설 수리 요청을 직접 접수하고, 상단 ☰ 메뉴에서 도어락·차량 등록·연말정산 납부확인서를 확인해 보세요.",
            how: "체험 팁: 하단바 [A/S]에서 수리 제목을 입력해 체험 접수해 보세요.",
            url: `/rent3_tenant/?tenant=${tid}&svc=as`,
          },
        ],
      },
    };
  }

  function ensureStyle() {
    if (document.getElementById("r3DemoTourStyle")) return;
    const st = document.createElement("style");
    st.id = "r3DemoTourStyle";
    st.textContent = `
      .r3-dt-backdrop {
        position: fixed; inset: 0; z-index: 1200;
        background: rgba(15, 23, 42, .68);
        backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
        display: flex; align-items: center; justify-content: center;
        padding: 12px;
      }
      .r3-dt-card {
        width: 100%; max-width: 960px; height: 90vh; max-height: 860px;
        background: #ffffff; color: #0f172a;
        border-radius: 22px; border: 1px solid #cbd5e1;
        box-shadow: 0 24px 60px rgba(15, 23, 42, .35);
        display: flex; flex-direction: column; overflow: hidden;
        font-family: "Pretendard", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .r3-dt-head {
        flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 13px 18px;
        background: linear-gradient(90deg, #1d4ed8 0%, #4f46e5 55%, #7c3aed 100%);
        color: #ffffff;
      }
      .r3-dt-head__title { font-size: 16.5px; font-weight: 900; margin: 0; line-height: 1.3; }
      .r3-dt-head__acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .r3-dt-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        border: 1px solid rgba(255,255,255,.4); background: rgba(255,255,255,.16); color: #fff;
        border-radius: 999px; padding: 6px 12px; font-size: 12.5px; font-weight: 800;
        cursor: pointer; text-decoration: none; white-space: nowrap;
      }
      .r3-dt-btn:hover { background: rgba(255,255,255,.28); }
      .r3-dt-btn--solid { background: #ffffff; color: #1e3a8a; border-color: #ffffff; }
      .r3-dt-btn--solid:hover { background: #eff6ff; }
      .r3-dt-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 18px; background: #f8fafc; }
      .r3-dt-intro {
        padding: 12px 14px; border-radius: 14px; background: #eff6ff; border: 1px solid #bfdbfe;
        font-size: 13.5px; line-height: 1.6; color: #1e3a8a; margin-bottom: 14px;
      }
      .r3-dt-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
      .r3-dt-item {
        background: #ffffff; border: 1.5px solid #e2e8f0; border-radius: 16px; padding: 14px;
        display: flex; flex-direction: column; justify-content: space-between; gap: 10px;
        cursor: pointer; transition: transform .14s ease, border-color .14s ease, box-shadow .14s ease;
        text-align: left;
      }
      .r3-dt-item:hover { transform: translateY(-2px); border-color: #3b82f6; box-shadow: 0 10px 24px rgba(37, 99, 235, .12); }
      .r3-dt-item__top { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 900; color: #0f172a; }
      .r3-dt-item__ico { width: 34px; height: 34px; border-radius: 10px; background: #eff6ff; display: grid; place-items: center; font-size: 18px; flex: none; }
      .r3-dt-item__desc { font-size: 13px; color: #334155; line-height: 1.55; }
      .r3-dt-item__how { font-size: 12px; color: #1d4ed8; background: #f0f9ff; padding: 6px 9px; border-radius: 8px; line-height: 1.45; }
      .r3-dt-item__go { font-size: 13px; font-weight: 800; color: #2563eb; display: flex; justify-content: flex-end; }
      .r3-dt-frame-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; background: #fff; }
      .r3-dt-tipbar {
        flex: 0 0 auto; padding: 8px 14px; background: #fffbeb; border-bottom: 1px solid #fde68a;
        font-size: 12.5px; color: #78350f; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      }
      .r3-dt-iframe { flex: 1; width: 100%; border: 0; background: #ffffff; }
      .r3-dt-foot {
        flex: 0 0 auto; padding: 10px 16px; border-top: 1px solid #e2e8f0; background: #ffffff;
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      }
      @media (max-width: 640px) {
        .r3-dt-backdrop { padding: 0; }
        .r3-dt-card { height: 100vh; max-height: none; border-radius: 0; }
      }
    `;
    document.head.appendChild(st);
  }

  function cleanupDemoNow(br) {
    const target = br || activeDemoBranch || readDemoBranch();
    saveDemoBranch("");
    try {
      if (window.R3P && window.R3P.clearSession) window.R3P.clearSession();
      else {
        window.localStorage.removeItem("rent3_session");
        if (window.Bass && window.Bass.setToken) window.Bass.setToken("");
      }
    } catch (_) {}
    if (target) {
      try {
        window.fetch("/api/rent3/pool/auth/demo-end", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ demo_branch: target }),
          keepalive: true,
        }).catch(() => {});
      } catch (_) {}
    }
  }

  function closeTour(shouldCleanup = true) {
    const peerOv = document.getElementById("r3DemoPeerOverlay");
    if (peerOv) peerOv.remove();
    const el = document.getElementById("r3DemoTourModal");
    if (el) {
      if (el._onKey) document.removeEventListener("keydown", el._onKey);
      el.remove();
    }
    if (shouldCleanup) cleanupDemoNow();
  }

  async function ensureDemoAuth(role, reset, demoId) {
    const res = await Bass.api(APP_ID, "/pool/auth/demo-login", {
      method: "POST",
      body: { role, demo_id: demoId || readDemoBranch() || "", reset: Boolean(reset) },
    });
    if (res.demo_branch) saveDemoBranch(res.demo_branch);
    if (window.R3P && window.R3P.saveSession) {
      window.R3P.saveSession(res.user, res.token, "");
    } else {
      Bass.setToken(res.token);
      try { window.localStorage.setItem("rent3_session", JSON.stringify(res.user)); } catch (_) {}
    }
    return res;
  }

  async function open(role) {
    const r = role === "tenant" ? "tenant" : "lessor";
    ensureStyle();
    closeTour(false);

    const auth = await ensureDemoAuth(r, false);
    const demoBranch = auth.demo_branch || (auth.user && auth.user.branch) || "demo";
    const tenantId = (auth.user && (auth.user.tenant_id || auth.user.id)) || `tenant_${demoBranch}_201`;
    const otherRole = r === "lessor" ? "tenant" : "lessor";
    const otherLabel = r === "lessor" ? "🔑 임차인 체험으로 전환" : "🏢 임대인 체험으로 전환";

    const wrap = document.createElement("div");
    wrap.id = "r3DemoTourModal";
    wrap.className = "r3-dt-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");

    const peerPreviewMsg = (sess, peerKo) => {
      const peer = r === "lessor" ? "tenant" : "lessor";
      const peerName = peer === "tenant" ? ((sess.terms && sess.terms.tenant_name) || "이임차") : (sess.lessor_name || "김임대");
      const bv = sess.bank_verify || {};
      if (sess.call_status === "CALLING") return `“안녕하세요! ${peerName} ${peerKo}입니다. ${sess.building_name || "샘플빌"} ${sess.room_no}호 스마트 계약방에 입장하겠습니다.”`;
      if ((peer === "tenant" && !sess.tenant_checked_lessor_id) || (peer === "lessor" && !sess.lessor_checked_tenant_id)) {
        return `“상대방 실물 신분증을 대면 확인했습니다. 다음 단계로 진행해 주세요.”`;
      }
      if (sess.bank_verify_mode === "REQUIRED" && !((peer === "tenant" && bv.skip_tenant_agreed) || (peer === "lessor" && bv.skip_lessor_agreed))) {
        return `“계좌 정보를 등록했고, 대면 확인 1원 생략에 합의합니다.”`;
      }
      if (peer === "tenant" && !sess.step1_tenant_locked && sess.registry_check_mode !== "SKIPPED_BY_TENANT") {
        return `“등기부등본 권리관계 확인을 마쳤습니다.”`;
      }
      if (peer === "lessor" && !sess.step1_lessor_confirmed) {
        return `“등기부등본 제시 확인을 마쳤습니다.”`;
      }
      if (Number(sess.current_step || 1) <= 2 && ((peer === "lessor" && !sess.step2_lessor_confirmed) || (peer === "tenant" && !sess.step2_tenant_locked))) {
        return `“호실 옵션·시설설비 상태 점검 확인을 완료했습니다.”`;
      }
      if (Number(sess.current_step || 1) === 3 && ((peer === "lessor" && !sess.step3_lessor_agreed) || (peer === "tenant" && !sess.step3_tenant_agreed))) {
        return `“표준임대차계약서(v${sess.revision || 1}) 조건과 특약에 동의합니다.”`;
      }
      if (Number(sess.current_step || 1) === 4 && ((peer === "lessor" && !sess.lessor_signature) || (peer === "tenant" && !sess.tenant_signature))) {
        return `“계약 내용을 최종 확인하고 자필 전자서명을 완료했습니다.”`;
      }
      if (Number(sess.current_step || 1) === 5) {
        return peer === "lessor"
          ? `“계약금 입금을 통장에서 확인했습니다. 계약을 최종 체결합니다!”`
          : `“체결 직전 등기부 재확인 및 계약금 송금을 완료했습니다.”`;
      }
      return `“현재 단계 응답을 마쳤습니다. 이제 내 차례를 진행해 주세요.”`;
    };

    const openPeerReplyModal = (iframeEl) => {
      const peerKo = r === "lessor" ? "임차인" : "임대인";
      const prev = document.getElementById("r3DemoPeerOverlay");
      if (prev) prev.remove();
      const ov = document.createElement("div");
      ov.id = "r3DemoPeerOverlay";
      ov.style.cssText = "position:fixed;inset:0;z-index:1300;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;";
      ov.innerHTML = `
        <div style="width:100%;max-width:430px;background:#fff;color:#0f172a;border-radius:18px;padding:18px;box-shadow:0 20px 50px rgba(15,23,42,.35);font-family:inherit;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="font-size:16px;">💬 ${peerKo} 응답 메시지 창</strong>
            <button type="button" id="dpClose" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:999px;padding:4px 10px;font-size:12.5px;font-weight:800;cursor:pointer;">✕ 닫기</button>
          </div>
          <div style="font-size:13px;line-height:1.6;color:#334155;margin-bottom:10px;">
            혼자서도 스마트 계약을 끝까지 체험할 수 있도록, 아래 <strong>${peerKo} 응답 메시지</strong>를 보내 현재 단계를 바로 진행합니다.
          </div>
          <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:14px;padding:11px 13px;margin-bottom:12px;">
            <div style="font-size:12px;font-weight:800;color:#475569;margin-bottom:6px;">🙋 ${peerKo}의 다음 응답 메시지</div>
            <div id="dpPreview" style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:12px;padding:9px 11px;font-size:13px;line-height:1.55;font-weight:600;">
              현재 진행 중인 계약방 상태를 불러오는 중...
            </div>
          </div>
          <div id="dpStatus" style="display:none;padding:9px 11px;border-radius:10px;background:#f0fdf4;border:1px solid #86efac;color:#166534;font-size:13px;font-weight:700;margin-bottom:12px;"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="dpRun" style="flex:1;min-height:44px;border:0;border-radius:12px;background:#2563eb;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">✅ ${peerKo} 응답 보내기</button>
          </div>
        </div>`;
      document.body.appendChild(ov);
      const previewEl = ov.querySelector("#dpPreview");
      const refreshPreview = async () => {
        try {
          const list = await Bass.api("rent3_contract", "/sessions");
          const sess = (list.sessions || []).find((x) => x.branch === demoBranch && x.status === "IN_PROGRESS")
            || (list.sessions || []).find((x) => x.branch === demoBranch && x.status === "COMPLETED");
          previewEl.textContent = sess
            ? peerPreviewMsg(sess, peerKo)
            : "먼저 스마트 계약 화면에서 [계약방 개설 / 호출]을 시작해 주세요.";
        } catch (_) {
          previewEl.textContent = `${peerKo}의 현재 단계 응답을 보낼 준비가 되었습니다.`;
        }
      };
      refreshPreview();
      const closeOv = () => ov.remove();
      ov.querySelector("#dpClose").addEventListener("click", closeOv);
      ov.addEventListener("click", (e) => { if (e.target === ov) closeOv(); });
      ov.querySelector("#dpRun").addEventListener("click", function () {
        const statusEl = ov.querySelector("#dpStatus");
        Bass.withLock(this, async () => {
          const list = await Bass.api("rent3_contract", "/sessions");
          const sess = (list.sessions || []).find((x) => x.branch === demoBranch && x.status === "IN_PROGRESS")
            || (list.sessions || []).find((x) => x.branch === demoBranch && x.status === "COMPLETED");
          if (!sess) {
            statusEl.style.display = "block";
            statusEl.style.background = "#fffbeb";
            statusEl.style.borderColor = "#f59e0b";
            statusEl.style.color = "#92400e";
            statusEl.textContent = "먼저 스마트 계약 화면에서 [계약방 개설 / 호출]을 시작해 주세요.";
            return;
          }
          const res = await Bass.api("rent3_contract", `/sessions/${encodeURIComponent(sess.id)}/demo-peer-step`, {
            method: "POST",
            body: { my_role: r },
          });
          statusEl.style.display = "block";
          statusEl.style.background = "#f0fdf4";
          statusEl.style.borderColor = "#86efac";
          statusEl.style.color = "#166534";
          statusEl.textContent = `✅ ${res.action_done || `${peerKo} 응답 완료`}`;
          if (res.session) previewEl.textContent = peerPreviewMsg(res.session, peerKo);
          if (iframeEl) {
            try { iframeEl.contentWindow.location.reload(); } catch (_) { iframeEl.src = iframeEl.src; }
          }
        }, `${peerKo} 응답 전송 중... ⏳`);
      });
    };

    const openPreGuideModal = (guide, onConfirm) => {
      const prev = document.getElementById("r3DemoPreGuideOverlay");
      if (prev) prev.remove();
      const ov = document.createElement("div");
      ov.id = "r3DemoPreGuideOverlay";
      ov.style.cssText = "position:fixed;inset:0;z-index:1320;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:16px;";
      ov.innerHTML = `
        <div style="width:100%;max-width:480px;background:#fff;color:#0f172a;border-radius:18px;padding:20px;box-shadow:0 22px 54px rgba(15,23,42,.38);font-family:inherit;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;">
            <strong style="font-size:16.5px;">${guide.title}</strong>
            <button type="button" id="pgClose" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:999px;padding:4px 10px;font-size:12.5px;font-weight:800;cursor:pointer;">✕ 닫기</button>
          </div>
          <div style="font-size:13.5px;line-height:1.6;color:#1e3a8a;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:10px 12px;margin-bottom:12px;">
            ${guide.lead}
          </div>
          <ul style="margin:0 0 16px;padding:0 0 0 18px;font-size:13px;line-height:1.7;color:#334155;">
            ${(guide.bullets || []).map((b) => `<li style="margin-bottom:5px;">${b}</li>`).join("")}
          </ul>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" id="pgCancel" style="border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:12px;padding:10px 14px;font-size:13.5px;font-weight:800;cursor:pointer;">취소</button>
            <button type="button" id="pgGo" style="flex:1;min-height:44px;border:0;border-radius:12px;background:#2563eb;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">${guide.confirmText || "✅ 확인 · 이동"}</button>
          </div>
        </div>`;
      document.body.appendChild(ov);
      const closeOv = () => ov.remove();
      ov.querySelector("#pgClose").addEventListener("click", closeOv);
      ov.querySelector("#pgCancel").addEventListener("click", closeOv);
      ov.addEventListener("click", (e) => { if (e.target === ov) closeOv(); });
      ov.querySelector("#pgGo").addEventListener("click", () => {
        closeOv();
        if (typeof onConfirm === "function") onConfirm();
      });
    };

    const launchMoveinDemo = async (item) => {
      const res = await Bass.api("rent3_contract", "/sessions/demo-movein-ready", {
        method: "POST",
        body: { branch: demoBranch },
      });
      if (!res || !res.session || !res.session.id) {
        Bass.updateAppAlert("warning", "입주 마무리 체험 세션을 열지 못했습니다. 서버를 재시작한 뒤 다시 시도해 주세요.");
        return;
      }
      // 임차인은 마이홈의 [💰 잔금 처리] 버튼에서 11~13단계로 진입하는 실제 흐름을 체험하고, 임대인은 바로 11단계 계약방으로 입장한다.
      const targetUrl = r === "tenant"
        ? `/rent3_tenant/?tenant=${encodeURIComponent(tenantId)}`
        : `/rent3_contract/?role=lessor&session=${encodeURIComponent(res.session.id)}`;
      renderFeature({ ...item, url: targetUrl });
    };

    const launchContractDirect = async (item) => {
      let targetUrl = item.url;
      try {
        const list = await Bass.api("rent3_contract", "/sessions");
        const existing = (list.sessions || []).find((x) =>
          x.branch === demoBranch && x.room_no === "301" && (x.status === "IN_PROGRESS" || x.status === "PAUSED")
        );
        if (existing) {
          targetUrl = `/rent3_contract/?role=${r}&session=${encodeURIComponent(existing.id)}`;
        } else {
          const created = await Bass.api("rent3_contract", "/sessions/call", {
            method: "POST",
            body: {
              caller_role: r,
              branch: demoBranch,
              room_no: "301",
              mode: "NEW",
              tenant_name: "이임차",
              tenant_phone: "010-0000-2010",
              id_tenant: tenantId,
            },
          });
          if (created && created.session && created.session.id) {
            targetUrl = `/rent3_contract/?role=${r}&session=${encodeURIComponent(created.session.id)}`;
          }
        }
      } catch (_) { /* fallback to call_branch/call_room */ }
      renderFeature({ ...item, url: targetUrl });
    };

    const renderMenu = () => {
      const guide = buildGuides(demoBranch, tenantId)[r];
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">${guide.title}</h3>
            <div class="r3-dt-head__acts">
              <button type="button" id="dtSwitchRole" class="r3-dt-btn">${otherLabel}</button>
              <button type="button" id="dtReset" class="r3-dt-btn">🔄 초기화</button>
              <button type="button" id="dtClose" class="r3-dt-btn r3-dt-btn--solid">✕ 닫기</button>
            </div>
          </div>
          <div class="r3-dt-body">
            <div class="r3-dt-intro">${guide.intro}</div>
            <div class="r3-dt-grid">
              ${guide.items.map((it, idx) => `
                <button type="button" class="r3-dt-item" data-idx="${idx}">
                  <div>
                    <div class="r3-dt-item__top"><span class="r3-dt-item__ico">${it.icon}</span><span>${it.title}</span></div>
                    <div class="r3-dt-item__desc" style="margin-top:8px;">${it.desc}</div>
                  </div>
                  <div>
                    <div class="r3-dt-item__how">💡 ${it.how}</div>
                    <div class="r3-dt-item__go" style="margin-top:8px;">이 기능 바로 체험하기 →</div>
                  </div>
                </button>`).join("")}
            </div>
          </div>
          <div class="r3-dt-foot">
            <span style="font-size:12.5px;color:#64748b;">방문자 전용 격리 공간입니다. 창을 닫으면 체험 데이터가 자동 초기화됩니다.</span>
            <button type="button" id="dtFootClose" class="or-btn or-btn--outline or-btn--sm">체험 종료 · 닫기</button>
          </div>
        </div>`;

      wrap.querySelector("#dtClose").addEventListener("click", () => closeTour(true));
      wrap.querySelector("#dtFootClose").addEventListener("click", () => closeTour(true));
      wrap.querySelector("#dtSwitchRole").addEventListener("click", function () {
        Bass.withLock(this, () => open(otherRole), "전환 중... ⏳");
      });
      wrap.querySelector("#dtReset").addEventListener("click", function () {
        if (!window.confirm("내 샘플빌 체험 데이터를 처음 예제 상태로 초기화할까요?")) return;
        Bass.withLock(this, async () => {
          await ensureDemoAuth(r, true, demoBranch);
          Bass.updateAppAlert("success", "샘플빌 체험 데이터를 초기 상태로 리셋했습니다.");
        }, "초기화 중... ⏳");
      });
      wrap.querySelectorAll(".r3-dt-item").forEach((btn) => {
        btn.addEventListener("click", function () {
          const item = guide.items[Number(btn.dataset.idx || 0)];
          if (!item) return;
          if (item.isMoveinDemo) {
            Bass.withLock(this, () => launchMoveinDemo(item), "입주 마무리 체험 준비 중... ⏳");
          } else if (item.isContract) {
            Bass.withLock(this, () => launchContractDirect(item), "301호 스마트 계약방 여는 중... ⏳");
          } else if (item.preGuide) {
            openPreGuideModal(item.preGuide, () => renderFeature(item));
          } else {
            renderFeature(item);
          }
        });
      });
    };

    const renderFeature = (item) => {
      const showPeerBtn = Boolean(item.isContract || item.hasPeerReplyBtn) || String(item.url || "").indexOf("/rent3_contract/") === 0;
      const peerKo = r === "lessor" ? "임차인" : "임대인";
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">${item.icon} ${item.title}</h3>
            <div class="r3-dt-head__acts">
              ${showPeerBtn ? `<button type="button" id="dtPeerReply" class="r3-dt-btn" style="background:#f59e0b;border-color:#fde68a;color:#fff;">💬 ${peerKo} 응답 메시지 창</button>` : ""}
              <button type="button" id="dtBack" class="r3-dt-btn">← 다른 기능 고르기</button>
              <a href="${item.url}" target="_blank" rel="noopener" class="r3-dt-btn">↗ 새 창</a>
              <button type="button" id="dtDone" class="r3-dt-btn r3-dt-btn--solid">✅ 체험 완료 · 닫기</button>
            </div>
          </div>
          <div class="r3-dt-frame-wrap">
            <div class="r3-dt-tipbar">
              <span>💡 <strong>체험 방법:</strong> ${item.how}</span>
            </div>
            <iframe class="r3-dt-iframe" id="dtIframe" src="${item.url}" title="${item.title}"></iframe>
          </div>
        </div>`;

      const iframeEl = wrap.querySelector("#dtIframe");
      const peerBtn = wrap.querySelector("#dtPeerReply");
      if (peerBtn) peerBtn.addEventListener("click", () => openPeerReplyModal(iframeEl));
      wrap.querySelector("#dtBack").addEventListener("click", renderMenu);
      wrap.querySelector("#dtDone").addEventListener("click", () => closeTour(true));
    };

    const onKey = (e) => { if (e.key === "Escape") closeTour(true); };
    document.addEventListener("keydown", onKey);
    wrap._onKey = onKey;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeTour(true); });

    document.body.appendChild(wrap);
    renderMenu();
  }

  window.R3DemoTour = { open, close: () => closeTour(true) };
})();
