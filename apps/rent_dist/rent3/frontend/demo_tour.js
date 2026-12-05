/* apps/rent_dist/rent3/frontend/demo_tour.js
 * 포털 무료 체험 가이드 모달:
 * 1) 임대인/임차인 역할별 핵심 기능과 체험 방법을 카드로 안내
 * 2) 기능을 선택하면 같은 모달 안(iframe)에서 해당 페이지를 바로 체험
 * 3) [← 다른 기능 고르기] 또는 [✅ 체험 완료 · 닫기]로 깔끔하게 복귀/종료
 */
(function () {
  "use strict";

  const APP_ID = "rent3";

  const ROLE_GUIDES = {
    lessor: {
      title: "🏢 임대인 무료 체험 가이드 (샘플빌 3실)",
      badge: "임대인 체험 모드",
      intro: "실제 데이터와 완전히 분리된 <strong>샘플빌(201·202·301호)</strong>입니다. 아래에서 체험할 기능을 선택하면 이 창 안에서 바로 실행해 볼 수 있습니다.",
      items: [
        {
          icon: "💰",
          title: "호실별 수납 장부 & 호실 서브 메뉴(⋮)",
          desc: "201호(미납 1개월) · 202호(완납) 현황을 한눈에 보고, 호실을 눌러 수납내역·기간별 이력과 ⋮ 메뉴를 체험해 보세요.",
          how: "체험 팁: 201호 줄을 터치하거나 우측 ⋮ 메뉴를 눌러 보세요.",
          url: "/rent3_lessor/?branch=demo&tab=ledger",
        },
        {
          icon: "🏷️",
          title: "매물 등록 & 표준 임대조건서 PDF",
          desc: "301호 공실의 보증금·월세·시설설비(설치됨)·옵션을 수정하고 공개용 A4 PDF를 즉시 생성해 보세요.",
          how: "체험 팁: 조건을 고친 뒤 [임대매물 등록] → [PDF 보기]를 눌러 보세요.",
          url: "/rent3_lessor/?branch=demo&tab=rooms&room=301",
        },
        {
          icon: "⚖️",
          title: "만기 6~2개월 통보 & 연장·전출 관리",
          desc: "만기 D-45인 202호의 만기 현황을 확인하고, 법정 통보 및 재계약·전출 관리 흐름을 체험해 보세요.",
          how: "체험 팁: 만기 목록에서 202호를 눌러 연장·전출 옵션을 확인하세요.",
          url: "/rent3_lessor/?branch=demo&tab=expiry",
        },
        {
          icon: "🤝",
          title: "스마트 전자계약 (13단계 위저드)",
          desc: "임대인이 표준계약서 조건·옵션을 직접 조율하고 전자서명·확정일자 접수까지 진행하는 계약 화면을 체험해 보세요.",
          how: "체험 팁: 301호 계약방에서 13단계 가로 탭과 3컬럼 합의 테이블을 둘러보세요.",
          url: "/rent3_contract/?role=lessor&call_branch=demo&call_room=301",
        },
        {
          icon: "📊",
          title: "세무(부가세·소득세) & A/S 관리",
          desc: "건물별 수입·경비 세무 집계와 세입자 시설 수리(A/S) 접수·배정 화면을 체험해 보세요.",
          how: "체험 팁: 하단바의 [A/S 접수] · [세무] 탭을 오가며 확인하세요.",
          url: "/rent3_lessor/?branch=demo&tab=tax",
        },
      ],
    },
    tenant: {
      title: "🔑 임차인 무료 체험 가이드 (샘플빌 201호)",
      badge: "임차인 체험 모드",
      intro: "<strong>샘플빌 201호 입주자(이체험)</strong> 계정으로 로그인되었습니다. 아래에서 체험할 기능을 선택하면 이 창 안에서 바로 실행해 볼 수 있습니다.",
      items: [
        {
          icon: "🏠",
          title: "내 집 마이홈 & 월별 납부 내역 (5줄 스크롤)",
          desc: "계약월부터 현재까지 월별 납부 현황을 상하 스크롤로 확인하고, 미납·만기 D-day를 한눈에 확인해 보세요.",
          how: "체험 팁: 납부 내역 목록을 스크롤하고 하단바 [내 계약]을 눌러 PDF도 열어 보세요.",
          url: "/rent3_tenant/?tenant=tenant_demo_201",
        },
        {
          icon: "🔍",
          title: "빈집 찾기 & 내 수입 대비 알맞은 월세 찾기",
          desc: "지역·건물·보증금·월세 풀다운 필터와 4단계 슬라이드 매물 상세(사진·설비·특약·④ 등기부등본 확인)를 체험해 보세요.",
          how: "체험 팁: 매물 카드를 눌러 ①~④ 탭을 좌우로 넘겨 보세요.",
          url: "/rent3_tenant/?tenant=tenant_demo_201&view=listings",
        },
        {
          icon: "🤝",
          title: "임차인 스마트 전자계약 체험",
          desc: "임대인이 올린 301호 매물의 표준계약서를 읽기 전용으로 검토하고 동의·서명하는 임차인 화면을 체험해 보세요.",
          how: "체험 팁: 301호 계약 요청 화면과 13단계 진행 흐름을 확인하세요.",
          url: "/rent3_contract/?role=tenant&call_branch=demo&call_room=301",
        },
        {
          icon: "🔧",
          title: "A/S 수리 요청 & 임대인 1:1 채팅",
          desc: "시설 수리 요청을 직접 접수하고, 상단 ☰ 메뉴에서 도어락·차량 등록·연말정산 납부확인서를 확인해 보세요.",
          how: "체험 팁: 하단바 [A/S]에서 수리 제목을 입력해 체험 접수해 보세요.",
          url: "/rent3_tenant/?tenant=tenant_demo_201&svc=as",
        },
      ],
    },
  };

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

  function closeTour() {
    const el = document.getElementById("r3DemoTourModal");
    if (!el) return;
    if (el._onKey) document.removeEventListener("keydown", el._onKey);
    el.remove();
  }

  async function ensureDemoAuth(role, reset, tenantId) {
    const body = { role, reset: Boolean(reset) };
    if (tenantId) body.tenant_id = tenantId;
    const res = await Bass.api(APP_ID, "/pool/auth/demo-login", {
      method: "POST",
      body,
    });
    if (window.R3P && window.R3P.saveSession) {
      window.R3P.saveSession(res.user, res.token, "");
    } else {
      Bass.setToken(res.token);
      try { window.localStorage.setItem("rent3_session", JSON.stringify(res.user)); } catch (_) {}
    }
    return res;
  }

  function fmtMan(v) {
    const n = Number(v || 0);
    if (!n) return "0원";
    if (n >= 10000 && n % 10000 === 0) return `${(n / 10000).toLocaleString("ko-KR")}만원`;
    return `${n.toLocaleString("ko-KR")}원`;
  }

  async function open(role) {
    const r = role === "tenant" ? "tenant" : "lessor";
    ensureStyle();
    closeTour();

    let catalog = null;
    let selectedRoom = null;
    let selectedTenant = null;

    if (r === "lessor") {
      await ensureDemoAuth("lessor", false);
    } else {
      await ensureDemoAuth("tenant", false);
      catalog = await Bass.api(APP_ID, "/pool/auth/demo-catalog");
    }

    const otherRole = r === "lessor" ? "tenant" : "lessor";
    const otherLabel = r === "lessor" ? "🔑 임차인 체험으로 전환" : "🏢 임대인 체험으로 전환";

    const wrap = document.createElement("div");
    wrap.id = "r3DemoTourModal";
    wrap.className = "r3-dt-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");

    const buildTenantGuide = () => {
      const roomNo = (selectedRoom && selectedRoom.room_no) || "301";
      const tId = (selectedTenant && selectedTenant.id) || "tenant_demo_201";
      const tName = (selectedTenant && selectedTenant.name) || "이체험";
      const tBadge = (selectedTenant && selectedTenant.badge) || "샘플빌 201호 거주 중";
      const isResident = Boolean(selectedTenant && selectedTenant.room_no);
      const items = [
        {
          icon: "🤝",
          title: "스마트 전자계약 체험 (매물 선택 → 임차인 로그인 → 계약 시작)",
          desc: "샘플빌 체험 매물 중에서 원하는 호실을 고르고, 체험 임차인 계정을 선택(로그인)해 13단계 스마트 전자계약을 시작해 보세요.",
          how: "진행 순서: ① 샘플빌 매물 선택 → ② 임차인 선택(로그인) → ③ 계약 시작 (임대인 응답 메시지 창 지원)",
          isDemoContractFlow: true,
          url: `/rent3_contract/?role=tenant&call_branch=demo&call_room=${encodeURIComponent(roomNo)}`,
        },
        {
          icon: "🔍",
          title: "빈집 찾기 & 내 수입 대비 알맞은 월세 찾기",
          desc: "지역·건물·보증금·월세 풀다운 필터와 4단계 슬라이드 매물 상세(사진·설비·특약·④ 등기부등본 확인)를 체험해 보세요.",
          how: "체험 팁: 매물 카드를 눌러 ①~④ 탭을 좌우로 넘겨 보세요.",
          url: `/rent3_tenant/?tenant=${encodeURIComponent(tId)}&view=listings`,
        },
      ];
      if (isResident) {
        items.push(
          {
            icon: "🏠",
            title: "내 집 마이홈 & 월별 납부 내역 (5줄 스크롤)",
            desc: "계약월부터 현재까지 월별 납부 현황을 상하 스크롤로 확인하고, 미납·만기 D-day와 내 계약 PDF를 확인해 보세요.",
            how: "체험 팁: 납부 내역 목록을 스크롤하고 하단바 [내 계약]을 눌러 PDF도 열어 보세요.",
            url: `/rent3_tenant/?tenant=${encodeURIComponent(tId)}`,
          },
          {
            icon: "🔧",
            title: "A/S 수리 요청 & 임대인 1:1 채팅",
            desc: "시설 수리 요청을 직접 접수하고, 상단 ☰ 메뉴에서 도어락·차량 등록·연말정산 납부확인서를 확인해 보세요.",
            how: "체험 팁: 하단바 [A/S]에서 수리 제목을 입력해 체험 접수해 보세요.",
            url: `/rent3_tenant/?tenant=${encodeURIComponent(tId)}&svc=as`,
          }
        );
      }
      return {
        title: `🔑 임차인 무료 체험 가이드 (${tName})`,
        intro: `실제 데이터와 완전히 분리된 <strong>샘플빌 (체험용)</strong>입니다. <strong>스마트 전자계약 체험</strong>을 선택하면 <strong>매물 선택 → 임차인 선택(로그인) → 계약 시작</strong> 순서로 바로 진행할 수 있습니다.`,
        items,
      };
    };

    const renderTenantPickRoom = () => {
      const listings = (catalog && catalog.listings) || [];
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">🤝 스마트 계약 · 1단계: 샘플빌 매물 선택</h3>
            <div class="r3-dt-head__acts">
              <button type="button" id="dtBackMenu" class="r3-dt-btn">← 다른 기능 고르기</button>
              <button type="button" id="dtClose" class="r3-dt-btn r3-dt-btn--solid">✕ 닫기</button>
            </div>
          </div>
          <div class="r3-dt-body">
            <div class="r3-dt-intro">
              <strong>① 샘플빌 매물 선택</strong> → ② 임차인 선택(로그인) → ③ 계약 시작<br>
              포털 메인에서는 숨겨진 <strong>샘플빌 (체험용)</strong> 전용 매물입니다. 계약 체험할 호실을 먼저 선택해 주세요.
            </div>
            <div class="r3-dt-grid">
              ${listings.map((rm, idx) => `
                <button type="button" class="r3-dt-item" data-ridx="${idx}">
                  <div>
                    <div class="r3-dt-item__top">
                      <span class="r3-dt-item__ico">🏠</span>
                      <span>${rm.building_name} ${rm.room_no}호</span>
                    </div>
                    <div class="r3-dt-item__desc" style="margin-top:8px;">
                      <strong style="color:#1e3a8a;font-size:14.5px;">보증금 ${fmtMan(rm.deposit)} / 월세 ${fmtMan(rm.monthly_rent)}</strong><br>
                      관리비 ${fmtMan(rm.maintenance_fee)} · ${rm.floor}/${rm.total_floors}층 · 전용 ${rm.area_sqm}㎡ · ${rm.direction || "남향"}<br>
                      <span style="color:#64748b;font-size:12px;">${rm.status_description || ""}</span>
                    </div>
                  </div>
                  <div>
                    <div class="r3-dt-item__how">🛋️ 옵션: ${(rm.options || []).slice(0, 4).join(" · ")}</div>
                    <div class="r3-dt-item__go" style="margin-top:8px;">이 매물 선택 →</div>
                  </div>
                </button>`).join("") || `<div style="padding:18px;text-align:center;color:#64748b;">현재 표시할 샘플빌 매물이 없습니다.</div>`}
            </div>
          </div>
          <div class="r3-dt-foot">
            <span style="font-size:12.5px;color:#64748b;">실제 회원 매물과 완전히 분리된 샘플빌 체험 공간입니다.</span>
            <button type="button" id="dtFootClose" class="or-btn or-btn--outline or-btn--sm">닫기</button>
          </div>
        </div>`;

      wrap.querySelector("#dtClose").addEventListener("click", closeTour);
      wrap.querySelector("#dtFootClose").addEventListener("click", closeTour);
      wrap.querySelector("#dtBackMenu").addEventListener("click", renderMenu);
      wrap.querySelectorAll("[data-ridx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedRoom = listings[Number(btn.dataset.ridx || 0)] || null;
          renderTenantPickPersona();
        });
      });
    };

    const renderTenantPickPersona = () => {
      const tenants = (catalog && catalog.tenants) || [];
      const rm = selectedRoom || {};
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">🤝 스마트 계약 · 2단계: 임차인 선택 (로그인)</h3>
            <div class="r3-dt-head__acts">
              <button type="button" id="dtPrevRoom" class="r3-dt-btn">← 매물 다시 고르기</button>
              <button type="button" id="dtClose" class="r3-dt-btn r3-dt-btn--solid">✕ 닫기</button>
            </div>
          </div>
          <div class="r3-dt-body">
            <div class="r3-dt-intro">
              ① 매물 선택 완료 (<strong>샘플빌 ${rm.room_no || "301"}호</strong> · 보증금 ${fmtMan(rm.deposit)} / 월 ${fmtMan(rm.monthly_rent)}) → <strong>② 임차인 선택(로그인)</strong> → ③ 계약 시작<br>
              계약할 체험용 임차인을 선택하면 회원가입·본인인증 없이 바로 로그인되어 <strong>스마트 계약이 시작</strong>됩니다.
            </div>
            <div class="r3-dt-grid">
              ${tenants.map((t, idx) => `
                <button type="button" class="r3-dt-item" data-tidx="${idx}">
                  <div>
                    <div class="r3-dt-item__top">
                      <span class="r3-dt-item__ico">${t.room_no ? "🔑" : "✨"}</span>
                      <span>${t.name} (체험)</span>
                    </div>
                    <div class="r3-dt-item__desc" style="margin-top:8px;">
                      <strong style="color:#1d4ed8;">${t.badge}</strong><br>
                      ${t.desc}
                    </div>
                  </div>
                  <div>
                    <div class="r3-dt-item__how">📱 ${t.phone} · 본인인증 완료(체험용)</div>
                    <div class="r3-dt-item__go" style="margin-top:8px;">${t.name} 계정으로 로그인 · 계약 시작 →</div>
                  </div>
                </button>`).join("")}
            </div>
          </div>
          <div class="r3-dt-foot">
            <span style="font-size:12.5px;color:#64748b;">선택한 체험 임차인으로 즉시 로그인됩니다.</span>
            <button type="button" id="dtFootClose" class="or-btn or-btn--outline or-btn--sm">닫기</button>
          </div>
        </div>`;

      wrap.querySelector("#dtClose").addEventListener("click", closeTour);
      wrap.querySelector("#dtFootClose").addEventListener("click", closeTour);
      wrap.querySelector("#dtPrevRoom").addEventListener("click", renderTenantPickRoom);
      wrap.querySelectorAll("[data-tidx]").forEach((btn) => {
        btn.addEventListener("click", function () {
          const picked = tenants[Number(btn.dataset.tidx || 0)];
          if (!picked) return;
          Bass.withLock(this, async () => {
            selectedTenant = picked;
            await ensureDemoAuth("tenant", false, picked.id);
            const roomNo = (selectedRoom && selectedRoom.room_no) || "301";
            renderFeature({
              icon: "🤝",
              title: `샘플빌 ${roomNo}호 스마트 전자계약 (${picked.name})`,
              how: `체험 팁: ${roomNo}호 계약 요청 후 상단/하단의 [💬 임대인 응답 메시지 창]으로 임대인 대답을 보내며 진행하세요.`,
              url: `/rent3_contract/?role=tenant&call_branch=demo&call_room=${encodeURIComponent(roomNo)}`,
            });
          }, `${picked.name} 로그인 · 계약 시작 중... ⏳`);
        });
      });
    };

    const renderMenu = () => {
      const guide = r === "tenant" ? buildTenantGuide() : ROLE_GUIDES.lessor;
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">${guide.title}</h3>
            <div class="r3-dt-head__acts">
              ${r === "tenant" ? `<button type="button" id="dtRepick" class="r3-dt-btn">← 매물·임차인 다시 선택</button>` : ""}
              <button type="button" id="dtSwitchRole" class="r3-dt-btn">${otherLabel}</button>
              <button type="button" id="dtReset" class="r3-dt-btn">🔄 예제 초기화</button>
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
            <span style="font-size:12.5px;color:#64748b;">실제 회원 데이터와 완전히 분리된 체험 공간입니다.</span>
            <button type="button" id="dtFootClose" class="or-btn or-btn--outline or-btn--sm">체험 종료 · 닫기</button>
          </div>
        </div>`;

      wrap.querySelector("#dtClose").addEventListener("click", closeTour);
      wrap.querySelector("#dtFootClose").addEventListener("click", closeTour);
      const repickBtn = wrap.querySelector("#dtRepick");
      if (repickBtn) repickBtn.addEventListener("click", renderTenantPickRoom);
      wrap.querySelector("#dtSwitchRole").addEventListener("click", function () {
        Bass.withLock(this, () => open(otherRole), "전환 중... ⏳");
      });
      wrap.querySelector("#dtReset").addEventListener("click", function () {
        if (!window.confirm("샘플빌 체험 데이터를 처음 예제 상태로 초기화할까요?")) return;
        Bass.withLock(this, async () => {
          await ensureDemoAuth(r, true, selectedTenant && selectedTenant.id);
          Bass.updateAppAlert("success", "샘플빌 체험 데이터를 초기 상태로 리셋했습니다.");
        }, "초기화 중... ⏳");
      });
      wrap.querySelectorAll(".r3-dt-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const item = guide.items[Number(btn.dataset.idx || 0)];
          if (!item) return;
          if (item.isDemoContractFlow) {
            renderTenantPickRoom();
          } else {
            renderFeature(item);
          }
        });
      });
    };

    const peerPreviewMsg = (sess, peerKo) => {
      const peer = r === "lessor" ? "tenant" : "lessor";
      const peerName = peer === "tenant" ? ((sess.terms && sess.terms.tenant_name) || "이체험") : (sess.lessor_name || "김체험");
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
          const sess = (list.sessions || []).find((x) => x.branch === "demo" && x.status === "IN_PROGRESS");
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
          const sess = (list.sessions || []).find((x) => x.branch === "demo" && x.status === "IN_PROGRESS");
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

    const renderFeature = (item) => {
      const isContract = String(item.url || "").indexOf("/rent3_contract/") === 0;
      const peerKo = r === "lessor" ? "임차인" : "임대인";
      wrap.innerHTML = `
        <div class="r3-dt-card">
          <div class="r3-dt-head">
            <h3 class="r3-dt-head__title">${item.icon} ${item.title}</h3>
            <div class="r3-dt-head__acts">
              ${isContract ? `<button type="button" id="dtPeerReply" class="r3-dt-btn" style="background:#f59e0b;border-color:#fde68a;color:#fff;">💬 ${peerKo} 응답 메시지 창</button>` : ""}
              <button type="button" id="dtBack" class="r3-dt-btn">← 다른 기능 고르기</button>
              <a href="${item.url}" target="_blank" rel="noopener" class="r3-dt-btn">↗ 새 창</a>
              <button type="button" id="dtDone" class="r3-dt-btn r3-dt-btn--solid">✅ 체험 완료 · 닫기</button>
            </div>
          </div>
          <div class="r3-dt-frame-wrap">
            <div class="r3-dt-tipbar">
              <span>💡 <strong>체험 방법:</strong> ${item.how}</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                ${isContract ? `<button type="button" id="dtPeerReply2" style="border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:999px;padding:4px 11px;font-size:12px;font-weight:800;cursor:pointer;">💬 ${peerKo} 응답 메시지 창</button>` : ""}
                <button type="button" id="dtDone2" style="border:1px solid #d97706;background:#fff;color:#92400e;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:800;cursor:pointer;">체험 마치고 닫기</button>
              </div>
            </div>
            <iframe class="r3-dt-iframe" id="dtIframe" src="${item.url}" title="${item.title}"></iframe>
          </div>
        </div>`;

      const iframeEl = wrap.querySelector("#dtIframe");
      const peerBtn1 = wrap.querySelector("#dtPeerReply");
      const peerBtn2 = wrap.querySelector("#dtPeerReply2");
      if (peerBtn1) peerBtn1.addEventListener("click", () => openPeerReplyModal(iframeEl));
      if (peerBtn2) peerBtn2.addEventListener("click", () => openPeerReplyModal(iframeEl));
      wrap.querySelector("#dtBack").addEventListener("click", renderMenu);
      wrap.querySelector("#dtDone").addEventListener("click", closeTour);
      wrap.querySelector("#dtDone2").addEventListener("click", closeTour);
    };

    const onKey = (e) => { if (e.key === "Escape") closeTour(); };
    document.addEventListener("keydown", onKey);
    wrap._onKey = onKey;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeTour(); });

    document.body.appendChild(wrap);
    renderMenu();
  }

  window.R3DemoTour = { open, close: closeTour };
})();
