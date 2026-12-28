/* apps/rent_dist/rent3/frontend/r3_modes_meta.js — Rent3 3축 운영 유형(기본 4종 + 확장 7종) 공용 메타데이터·렌더러 단일 원천(SSOT).
 *
 * rent3_admin(신규 등록·수정 모달)과 rent3_lessor(건물 설정·퀵 메뉴·대시보드)가 동일한 정의를 공유한다.
 */
(function () {
  "use strict";

  const E = (s) => (window.Bass && Bass.escapeHtml ? Bass.escapeHtml(s == null ? "" : String(s)) : String(s == null ? "" : s));

  const BUILDING_TYPES = [
    ["", "자동 판별 (미지정)"],
    ["MULTIFAMILY", "다가구주택 (단일 등기부 · 원룸/투룸 건물)"],
    ["DETACHED", "단독주택 (단일 등기부)"],
    ["ROW_VILLA", "다세대·연립(빌라 · 호실별 구분등기)"],
    ["APARTMENT", "아파트 (호실별 구분등기)"],
    ["OFFICETEL", "오피스텔 (호실별 구분등기)"],
    ["MIXED", "상가주택·복합건물 (주거+상가 혼합)"],
    ["COMMERCIAL", "상가·사무실 (근린생활시설)"],
  ];

  const TAXPAYER_TYPES = [
    ["UNREGISTERED", "개인 (사업자 미등록)", "소규모 비과세 주택임대 · 수납·계약 중심"],
    ["INDIVIDUAL_EXEMPT", "개인 면세사업자 (세무서 주택임대)", "주택임대 면세 · 2월 사업장현황신고 · 종소세"],
    ["INDIVIDUAL_TAXABLE", "개인 과세·겸영사업자 (일반·간이)", "상가/겸영 · 1월/7월 부가세 · 전자세금계산서 · 종소세"],
    ["CORPORATION", "법인 임대사업자", "법인세 · 결재/의사록 · 3월 결산 · 법인 관리(/rent3_corp/) 연동"],
    ["NONPROFIT_CLAN", "종중 · 종교단체 · 비영리법인", "고유번호증 수익사업 · 고유목적사업 회계 분리"],
  ];

  const TAXPAYER_BADGE_LABELS = {
    UNREGISTERED: "개인(비사업자)",
    INDIVIDUAL_EXEMPT: "개인 면세(주택임대)",
    INDIVIDUAL_TAXABLE: "개인 과세·겸영",
    CORPORATION: "법인 임대사업자",
    NONPROFIT_CLAN: "종중·비영리",
  };

  const CORP_ROLES = ["대표", "임원", "경리", "현장 관리인", "세무사"];

  const WORK_MODULES = [
    ["ledger_billing", "호실 · 수납 장부 · 연체 관리 (필수)", true],
    ["tenant_chat", "임차인 채팅 · A/S 접수", false],
    ["direct_contract", "직거래 전자계약 · 공실 포털 홍보", false],
    ["sms_auto_match", "SMS 입금 문자 자동 매칭", false],
    ["expenses_ai", "지출경비 · AI 영수증 / 카드·통장 엑셀", false],
    ["mgmt_fee_basis", "관리비 산출근거", false],
  ];

  const WORK_MODULE_SHORT_LABELS = {
    ledger_billing: "호실·수납",
    tenant_chat: "임차인 채팅",
    direct_contract: "직거래 전자계약",
    sms_auto_match: "SMS 자동매칭",
    expenses_ai: "지출·AI 영수증",
    mgmt_fee_basis: "관리비 산출근거",
    non_rental_sales: "법인 겸업매출",
  };

  const PRESETS = {
    personal_housing: {
      taxpayer: "UNREGISTERED",
      own: [],
      props: ["residential_housing", "multifamily_single_reg"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
      corpRoles: ["대표"],
    },
    co_ownership: {
      taxpayer: "INDIVIDUAL_EXEMPT",
      own: ["co_ownership"],
      props: ["residential_housing", "multifamily_single_reg"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
      corpRoles: ["대표"],
    },
    commercial_mixed: {
      taxpayer: "INDIVIDUAL_TAXABLE",
      own: [],
      props: ["residential_housing", "commercial_basic", "commercial_law_pro"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis"],
      corpRoles: ["대표"],
    },
    registered_rental: {
      taxpayer: "INDIVIDUAL_EXEMPT",
      own: ["registered_rental"],
      props: ["residential_housing"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai"],
      corpRoles: ["대표"],
    },
    corporation: {
      taxpayer: "CORPORATION",
      own: [],
      props: ["residential_housing", "commercial_basic", "commercial_law_pro"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis", "non_rental_sales"],
      corpRoles: ["대표", "임원", "경리", "세무사"],
    },
    short_term_goshiwon: {
      taxpayer: "INDIVIDUAL_TAXABLE",
      own: [],
      props: ["residential_housing", "short_term_goshiwon"],
      ctrs: ["direct_two_party"],
      mods: ["ledger_billing", "tenant_chat", "sms_auto_match", "expenses_ai"],
      corpRoles: ["대표"],
    },
    entrusted_mgmt: {
      taxpayer: "INDIVIDUAL_TAXABLE",
      own: ["entrusted_mgmt"],
      props: ["residential_housing", "commercial_basic"],
      ctrs: ["direct_two_party", "sublease"],
      mods: ["ledger_billing", "tenant_chat", "direct_contract", "sms_auto_match", "expenses_ai", "mgmt_fee_basis"],
      corpRoles: ["대표"],
    },
  };

  // 7가지 확장 유형 중 체크박스 ON/OFF 7항목(비영리는 세무서 사업자 유형 라디오로 선택)
  const EXTENDED_MODES = [
    { grp: "own", val: "co_ownership", label: "👫 공동명의 (부부·가족 지분별 종소세 분배)", badge: "👫 공동명의" },
    { grp: "own", val: "entrusted_mgmt", label: "🤝 위탁관리 · 대리 운영 (소유자 월 정산서)", badge: "🤝 위탁관리" },
    { grp: "prop", val: "commercial_law_pro", label: "🏪 상가임대차 특화 (3기 연체·10년 갱신·권리금·계량기 검침)", badge: "🏪 상가특화" },
    { grp: "prop", val: "short_term_goshiwon", label: "🏨 단기임대 · 고시원 · 원룸텔 (입퇴실 현황·선불 계산)", badge: "🏨 단기·고시원" },
    { grp: "prop", val: "special_nonres", label: "🅿️ 비주거 특수자산 (월정기 주차장·창고·지산·토지 대장)", badge: "🅿️ 특수자산" },
    { grp: "ctr", val: "sublease", label: "🔁 전대차 · 서브리스 (원임대인 전대 동의서)", badge: "전대차" },
    { grp: "ctr", val: "public_three_party", label: "🏛️ 공공지원 3자 계약 (LH·SH 보증금 분리 원장)", badge: "LH·SH 3자" },
  ];

  function computeModeFlags(bldg) {
    const b = bldg || {};
    const tp = String(b.taxpayer_type || "").toUpperCase();
    const corpOn = tp ? tp === "CORPORATION" : /(\(주\)|주식회사|㈜|유한회사)/.test(String(b.biz_company_name || ""));
    const prof = b.operating_profile || {};
    const own = Array.isArray(prof.ownership_options) ? prof.ownership_options : [];
    const prp = Array.isArray(prof.property_types) ? prof.property_types : [];
    const ctr = Array.isArray(prof.contract_modes) ? prof.contract_modes : [];
    const mods = Array.isArray(prof.modules) && prof.modules.length ? prof.modules : null;
    return {
      reg_on: Boolean(b.is_registered_rental),
      corp_on: corpOn,
      modules: mods,
      mode_flags: {
        co_ownership: own.includes("co_ownership"),
        commercial_law_pro: prp.includes("commercial_law_pro"),
        entrusted_or_sublease: own.includes("entrusted_mgmt") || ctr.includes("sublease"),
        short_term_goshiwon: prp.includes("short_term_goshiwon"),
        special_nonres: prp.includes("special_nonres"),
        public_three_party: ctr.includes("public_three_party"),
        nonprofit_clan: tp === "NONPROFIT_CLAN",
      },
    };
  }

  function renderProfileBadges(bp) {
    if (!bp) return "";
    const tags = [];
    const op = bp.operating_profile || {};
    const own = Array.isArray(op.ownership_options) ? op.ownership_options : [];
    const props = Array.isArray(op.property_types) ? op.property_types : [];
    const ctrs = Array.isArray(op.contract_modes) ? op.contract_modes : [];
    if (bp.taxpayer_type && TAXPAYER_BADGE_LABELS[bp.taxpayer_type]) tags.push(TAXPAYER_BADGE_LABELS[bp.taxpayer_type]);
    if (bp.is_registered_rental) tags.push("🏛️ 등록임대");
    if (bp.is_multifamily) tags.push("다가구");
    EXTENDED_MODES.forEach((m) => {
      const hit = (m.grp === "own" && own.includes(m.val))
        || (m.grp === "prop" && props.includes(m.val))
        || (m.grp === "ctr" && ctrs.includes(m.val));
      if (hit) tags.push(m.badge);
    });
    const mods = Array.isArray(op.modules) ? op.modules : [];
    if (mods.length) tags.push(`모듈 ${mods.length}개`);
    if (!tags.length) return "";
    return `<div style="margin:3px 0;">${tags.map((t) => `<span class="op-chip">${E(t)}</span>`).join("")}</div>`;
  }

  function renderExtendedModeCheckboxes(profile, opts) {
    const o = opts || {};
    const cls = o.cls || "r3-op-ext";
    const disabled = Boolean(o.disabled);
    const minH = o.minHeight || 34;
    const op = profile || {};
    const own = Array.isArray(op.ownership_options) ? op.ownership_options : [];
    const prp = Array.isArray(op.property_types) ? op.property_types : [];
    const ctr = Array.isArray(op.contract_modes) ? op.contract_modes : [];
    return EXTENDED_MODES.map((m) => {
      const on = (m.grp === "own" && own.includes(m.val))
        || (m.grp === "prop" && prp.includes(m.val))
        || (m.grp === "ctr" && ctr.includes(m.val));
      return `<label style="display:flex;align-items:center;gap:8px;min-height:${minH}px;cursor:${disabled ? "not-allowed" : "pointer"};">` +
        `<input type="checkbox" class="${E(cls)}" data-grp="${m.grp}" value="${m.val}" ${on ? "checked" : ""} ${disabled ? "disabled" : ""}>` +
        `<span>${E(m.label)}</span></label>`;
    }).join("");
  }

  function collectExtendedProfile(curProfile, rootEl, cls) {
    const cur = curProfile || {};
    const extValsByGrp = {
      own: new Set(EXTENDED_MODES.filter((m) => m.grp === "own").map((m) => m.val)),
      prop: new Set(EXTENDED_MODES.filter((m) => m.grp === "prop").map((m) => m.val)),
      ctr: new Set(EXTENDED_MODES.filter((m) => m.grp === "ctr").map((m) => m.val)),
    };
    const nextOwn = new Set((cur.ownership_options || []).filter((x) => !extValsByGrp.own.has(x)));
    const nextPrp = new Set((cur.property_types || ["residential_housing"]).filter((x) => !extValsByGrp.prop.has(x)));
    const nextCtr = new Set((cur.contract_modes || ["direct_two_party"]).filter((x) => !extValsByGrp.ctr.has(x)));
    (rootEl || document).querySelectorAll(`.${cls}:checked`).forEach((el) => {
      if (el.dataset.grp === "own") nextOwn.add(el.value);
      else if (el.dataset.grp === "prop") nextPrp.add(el.value);
      else if (el.dataset.grp === "ctr") nextCtr.add(el.value);
    });
    return {
      ...cur,
      ownership_options: [...nextOwn],
      property_types: nextPrp.size ? [...nextPrp] : ["residential_housing"],
      contract_modes: nextCtr.size ? [...nextCtr] : ["direct_two_party"],
    };
  }

  function renderBuildingTypeOptions(selected) {
    return BUILDING_TYPES.map(([code, lbl]) =>
      `<option value="${code}" ${selected === code ? "selected" : ""}>${E(lbl)}</option>`
    ).join("");
  }

  window.R3ModesMeta = {
    BUILDING_TYPES,
    TAXPAYER_TYPES,
    TAXPAYER_BADGE_LABELS,
    CORP_ROLES,
    WORK_MODULES,
    WORK_MODULE_SHORT_LABELS,
    PRESETS,
    EXTENDED_MODES,
    computeModeFlags,
    renderProfileBadges,
    renderExtendedModeCheckboxes,
    collectExtendedProfile,
    renderBuildingTypeOptions,
  };
})();
