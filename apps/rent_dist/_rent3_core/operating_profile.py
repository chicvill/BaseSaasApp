"""
apps/rent_dist/_rent3_core/operating_profile.py — Rent3 운영 유형(기존 4종 + 확장 7종) · 건물 프로필 · 과세 동기화 단일 원천(SSOT) 모듈.

`rent3_lessor`(rooms/tax/modes)와 `rent3_admin`(lessors)에 흩어져 있던
건물·임대인·과세호실·3축 운영프로필 갱신 및 모드 플래그 계산 로직을 한곳으로 통합한다.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from core.errors import DomainError
from .domains.models_contract import Contract
from .domains.models_property import (
    BUILDING_TYPES,
    SINGLE_REGISTRY_BUILDING_TYPES,
    TAXPAYER_TYPES,
    UNIT_REGISTRY_BUILDING_TYPES,
    VALID_CORP_ROLES,
    Building,
    Room,
    normalize_operating_profile,
    resolve_auto_vat,
)
from .domains.models_users import Lessor

_CORP_NAME_RE = re.compile(r"(\(주\)|주식회사|㈜|유한회사)")


def parse_room_tokens(raw: Any) -> List[str]:
    """쉼표/공백 구분 호실 문자열 또는 리스트를 중복 없는 호실 번호 리스트로 정규화한다."""
    if raw is None:
        return []
    if isinstance(raw, list):
        toks = [str(x).strip().replace("호", "") for x in raw]
    else:
        toks = [t.strip().replace("호", "") for t in re.split(r"[,，、\s]+", str(raw))]
    out: List[str] = []
    for t in toks:
        if t and t not in out:
            out.append(t)
    return out


def resolve_operating_flags(bldg: Optional[Building]) -> Dict[str, Any]:
    """건물 객체로부터 프론트·백엔드가 공용으로 쓰는 운영 모드 플래그 맵을 산출한다."""
    if bldg is None:
        return {
            "reg_on": False,
            "corp_on": False,
            "modules": None,
            "mode_flags": {
                "co_ownership": False,
                "commercial_law_pro": False,
                "entrusted_or_sublease": False,
                "short_term_goshiwon": False,
                "special_nonres": False,
                "public_three_party": False,
                "nonprofit_clan": False,
            },
        }
    tp = str(bldg.taxpayer_type or "").strip().upper()
    corp_on = (tp == "CORPORATION") if tp else bool(_CORP_NAME_RE.search(str(bldg.biz_company_name or "")))
    prof = bldg.operating_profile or {}
    own = prof.get("ownership_options") or []
    prp = prof.get("property_types") or []
    ctr = prof.get("contract_modes") or []
    mods_raw = prof.get("modules")
    modules = list(mods_raw) if isinstance(mods_raw, list) and mods_raw else None

    mode_flags = {
        "co_ownership": "co_ownership" in own,
        "commercial_law_pro": "commercial_law_pro" in prp,
        "entrusted_or_sublease": ("entrusted_mgmt" in own) or ("sublease" in ctr),
        "short_term_goshiwon": "short_term_goshiwon" in prp,
        "special_nonres": "special_nonres" in prp,
        "public_three_party": "public_three_party" in ctr,
        "nonprofit_clan": tp == "NONPROFIT_CLAN",
    }
    return {
        "reg_on": bool(bldg.is_registered_rental),
        "corp_on": corp_on,
        "modules": modules,
        "mode_flags": mode_flags,
    }


def sync_building_vat_targets(
    bldg: Building,
    *,
    app_source: str,
    sync_contracts: bool = True,
    sync_room_category: bool = False,
) -> Dict[str, int]:
    """건물의 `vat_rooms` 기준으로 소속 호실(Room) 및 활성/예약 계약(Contract)의 부가세 설정을 동기화한다."""
    rooms_updated = 0
    contracts_updated = 0

    for rm in Room.find(branch=bldg.branch):
        is_vr = bldg.is_vat_room(rm.room_no)
        changed = False
        if bool(rm.vat_applicable) != is_vr:
            rm.vat_applicable = is_vr
            changed = True
        if sync_room_category and is_vr and rm.room_category == "주거용 원룸":
            rm.room_category = "상가/사무실"
            changed = True
        if changed:
            rm.save(action="room_vat_synced_from_building", app_source=app_source)
            rooms_updated += 1

    if sync_contracts:
        for ct in Contract.find(branch=bldg.branch):
            if ct.status not in ("ACTIVE", "SCHEDULED"):
                continue
            is_vr = bldg.is_vat_room(ct.room_no)
            req_inv = bool(ct.tax_invoice_requested or ct.tenant_business_number)
            vt, vs = resolve_auto_vat(is_vr, req_inv)
            new_vat = ct.compute_vat() if (ct.vat_target == vt and ct.vat_separate == vs) else None
            if ct.vat_target != vt or ct.vat_separate != vs or (new_vat is not None and ct.vat != new_vat):
                ct.vat_target = vt
                ct.vat_separate = vs
                ct.vat = ct.compute_vat()
                ct.save(action="contract_vat_synced_from_building", app_source=app_source)
                contracts_updated += 1

    return {"rooms_updated": rooms_updated, "contracts_updated": contracts_updated}


def apply_building_profile_update(
    bldg: Building,
    lsr: Optional[Lessor],
    fields: Dict[str, Any],
    *,
    app_source: str,
    action: str = "building_edited",
    sync_contracts: bool = True,
) -> Dict[str, Any]:
    """건물·임대인·과세호실·3축 운영프로필 변경 사항을 일관된 규칙으로 검증·반영·저장한다.

    `fields`에 키가 존재하고 값이 `None`이 아닌 항목만 반영(부분 업데이트 지원).
    """
    from . import registered_rental as _rr_mod

    if "building_name" in fields and fields["building_name"] is not None:
        name = str(fields["building_name"]).strip()
        if not name:
            raise DomainError("건물 이름을 입력해 주세요.")
        bldg.building_name = name[:80]
    if "address" in fields and fields["address"] is not None:
        bldg.address = str(fields["address"]).strip()[:200]

    if "building_type" in fields and fields["building_type"] is not None:
        bt = str(fields["building_type"] or "").strip().upper()
        if bt and bt not in BUILDING_TYPES:
            raise DomainError("부동산 종류 값이 올바르지 않습니다.")
        bldg.building_type = bt
        if bt in SINGLE_REGISTRY_BUILDING_TYPES:
            bldg.is_multifamily = True
        elif bt in UNIT_REGISTRY_BUILDING_TYPES:
            bldg.is_multifamily = False

    if "is_multifamily" in fields and fields["is_multifamily"] is not None:
        bt_now = str(bldg.building_type or "").upper()
        if bt_now in SINGLE_REGISTRY_BUILDING_TYPES:
            bldg.is_multifamily = True
        elif bt_now in UNIT_REGISTRY_BUILDING_TYPES:
            bldg.is_multifamily = False
        else:
            bldg.is_multifamily = bool(fields["is_multifamily"])

    if "taxpayer_type" in fields and fields["taxpayer_type"] is not None:
        tp = str(fields["taxpayer_type"] or "").strip().upper()
        if tp and tp not in TAXPAYER_TYPES:
            raise DomainError("임대인 사업자 유형 값이 올바르지 않습니다.")
        bldg.taxpayer_type = tp

    if "corp_roles" in fields and fields["corp_roles"] is not None:
        roles_in = list(fields["corp_roles"])
        if any(r not in VALID_CORP_ROLES for r in roles_in):
            raise DomainError("법인 구성원 역할 값이 올바르지 않습니다.")
        if str(bldg.taxpayer_type or "").upper() == "CORPORATION":
            bldg.corp_roles = [r for r in VALID_CORP_ROLES if r == "대표" or r in roles_in] if roles_in else ["대표"]
        elif roles_in:
            bldg.corp_roles = [r for r in VALID_CORP_ROLES if r == "대표" or r in roles_in]
        else:
            bldg.corp_roles = []

    str_limits = (
        ("biz_company_name", 80),
        ("biz_type", 60),
        ("biz_item", 80),
        ("common_entrance_pwd", 40),
        ("default_doorlock_pwd", 40),
        ("wifi_info", 120),
        ("manager_phone", 40),
        ("rental_reg_number", 60),
        ("rental_obligation_start", 10),
        ("rental_obligation_end", 10),
    )
    for k, max_len in str_limits:
        if k in fields and fields[k] is not None:
            setattr(bldg, k, str(fields[k] or "").strip()[:max_len])

    if "property_value" in fields and fields["property_value"] is not None:
        pv = int(fields["property_value"])
        if pv >= 0:
            bldg.property_value = pv

    vat_changed = False
    if "vat_rooms" in fields and fields["vat_rooms"] is not None:
        bldg.vat_rooms = parse_room_tokens(fields["vat_rooms"])
        vat_changed = True
    if "income_tax_rooms" in fields and fields["income_tax_rooms"] is not None:
        bldg.income_tax_rooms = parse_room_tokens(fields["income_tax_rooms"])

    if "is_registered_rental" in fields and fields["is_registered_rental"] is not None:
        bldg.is_registered_rental = bool(fields["is_registered_rental"])
    if "rental_reg_type" in fields and fields["rental_reg_type"] is not None:
        bldg.rental_reg_type = _rr_mod.normalize_reg_type(fields["rental_reg_type"]) if (
            bldg.is_registered_rental or str(fields["rental_reg_type"]).strip()
        ) else ""
    if "registered_rental_rooms" in fields and fields["registered_rental_rooms"] is not None:
        bldg.registered_rental_rooms = parse_room_tokens(fields["registered_rental_rooms"])
    if "rental_region" in fields and fields["rental_region"] is not None:
        rg = str(fields["rental_region"] or "").strip().upper()
        if rg and rg not in _rr_mod.GUARANTEE_REGIONS:
            raise DomainError("보증 판정 지역 값이 올바르지 않습니다.")
        bldg.rental_region = rg
    if "rental_boki_registered" in fields and fields["rental_boki_registered"] is not None:
        bk = str(fields["rental_boki_registered"] or "").strip().upper()
        if bk not in ("", "Y", "N"):
            raise DomainError("부기등기 여부 값이 올바르지 않습니다.")
        bldg.rental_boki_registered = bk

    # 3축 operating_profile 일관성 동기화 (taxpayer_type / registered_rental / multifamily / corp_roles / modules)
    op_in = fields.get("operating_profile")
    mods_in = fields.get("operating_modules")
    if (
        op_in is not None
        or mods_in is not None
        or any(
            fields.get(k) is not None
            for k in ("taxpayer_type", "is_registered_rental", "rental_reg_type", "is_multifamily", "corp_roles")
        )
    ):
        cur_prof: Dict[str, Any] = {**(bldg.operating_profile or {}), **(op_in or {})}
        if cur_prof or op_in is not None or mods_in is not None:
            cur_prof["taxpayer_type"] = bldg.taxpayer_type or cur_prof.get("taxpayer_type") or "UNREGISTERED"
            own_list = list(cur_prof.get("ownership_options") or [])
            if bldg.is_registered_rental:
                if "registered_rental" not in own_list:
                    own_list.append("registered_rental")
                cur_prof["rental_reg_type"] = bldg.rental_reg_type or cur_prof.get("rental_reg_type") or "LONG_10Y"
            else:
                own_list = [x for x in own_list if x != "registered_rental"]
            cur_prof["ownership_options"] = own_list

            prp_list = list(cur_prof.get("property_types") or ["residential_housing"])
            if bldg.is_multifamily:
                if "multifamily_single_reg" not in prp_list:
                    prp_list.append("multifamily_single_reg")
            else:
                prp_list = [x for x in prp_list if x != "multifamily_single_reg"]
            cur_prof["property_types"] = prp_list or ["residential_housing"]

            if bldg.corp_roles:
                cur_prof["corp_roles"] = list(bldg.corp_roles)
            if mods_in is not None:
                cur_prof["modules"] = list(mods_in)
            bldg.operating_profile = normalize_operating_profile(cur_prof)

    bldg.save(action=action, app_source=app_source)

    if lsr is not None:
        lsr_map = (
            ("owner_name", "name", 60, True),
            ("owner_phone", "phone", 40, False),
            ("owner_account", "account_number", 80, False),
            ("owner_email", "email", 120, False),
            ("owner_business_number", "business_number", 40, False),
        )
        lsr_changed = False
        for req_k, attr_k, max_len, non_empty_only in lsr_map:
            if req_k not in fields or fields[req_k] is None:
                continue
            val = str(fields[req_k]).strip()[:max_len]
            if non_empty_only and not val:
                continue
            if val != (getattr(lsr, attr_k) or ""):
                setattr(lsr, attr_k, val)
                lsr_changed = True
        if lsr_changed:
            lsr.save(action=f"{action}_lessor", app_source=app_source)

    vat_sync = {"rooms_updated": 0, "contracts_updated": 0}
    if vat_changed:
        vat_sync = sync_building_vat_targets(bldg, app_source=app_source, sync_contracts=sync_contracts)

    return {
        "building": bldg,
        "lessor": lsr,
        "vat_sync": vat_sync,
        "operating_flags": resolve_operating_flags(bldg),
    }
