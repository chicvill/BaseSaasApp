"""
apps/rent_dist/_rent3_core/registered_rental.py — 지자체 등록 주택임대사업자(민간임대주택) 1단계 핵심 방어 도메인 모듈.

1) 건물·호실 단위 등록 민간임대주택 판정 (단기 6년 / 장기 10년, 건물 전체 또는 지정 호실)
2) 신규 세입자 교체 포함 '직전 계약 대비 5% 인상 상한' 검증 (민간임대주택법 제44조)
3) 계약 체결·연장·변경 후 '3개월 이내 렌트홈(지자체) 임대차계약 신고' D-Day 산출 및 신고 완료 관리

2·3단계
4) 임대보증금 보증(민간임대주택법 제49조): 최우선변제금 이하 → 임차인 '보증 미가입 동의' 전자서명, 초과 → 가입 증권 등록·만료 알림
5) 표준임대차계약서(별지 제24호) 확인란: 선순위 담보권·국세/지방세 체납·부기등기 — 계약서 PDF 자동 기재 데이터
6) 임대의무기간 트래커(남은 기간·자동말소 예정일)
"""
from __future__ import annotations

import hashlib
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from core.errors import DomainError
from .domains.models_contract import Contract
from .domains.models_property import Building, Room
from .domains.models_utils import add_months_str, date_today
from .pool import now_iso

RENTAL_REG_TYPES: Dict[str, str] = {
    "SHORT_6Y": "6년 단기 민간임대",
    "LONG_10Y": "10년 장기 민간임대",
}

RENTHOME_URL = "https://www.renthome.go.kr"


def normalize_reg_type(val: Any) -> str:
    s = str(val or "").strip().upper()
    return s if s in RENTAL_REG_TYPES else ""


def reg_type_label(val: Any) -> str:
    return RENTAL_REG_TYPES.get(normalize_reg_type(val), "등록 민간임대주택")


def building_for_room(room: Optional[Room]) -> Optional[Building]:
    if room is None:
        return None
    if room.id_building:
        b = Building.get(room.id_building)
        if b is not None:
            return b
    return Building.first(branch=room.branch)


def is_registered_room(room: Optional[Room], bldg: Optional[Building] = None) -> bool:
    if room is None:
        return False
    b = bldg or building_for_room(room)
    if b is None:
        return False
    return b.is_registered_rental_room(room.room_no)


def prev_contract_for_cap(room: Optional[Room], exclude_contract_id: str = "") -> Optional[Contract]:
    """등록 임대주택의 신규·연장 계약 5% 인상 상한 기준이 되는 직전 계약(ACTIVE/ENDED/RENEWED/TERMINATED)을 찾는다."""
    if room is None:
        return None
    cands = [
        c
        for c in Contract.find(id_room=room.id)
        if c.id != exclude_contract_id
        and c.status in ("ACTIVE", "ENDED", "RENEWED", "TERMINATED")
        and (int(c.deposit or 0) > 0 or int(c.monthly_rent or 0) > 0)
    ]
    if not cands:
        return None
    # 현재 계약(ACTIVE)이 있으면 가장 우선, 없으면 만기일·종료일·생성일 최신순
    cands.sort(
        key=lambda c: (
            1 if c.status == "ACTIVE" else 0,
            str(c.ended_at or ""),
            str(c.expiry_date or ""),
            str(c.contract_date or ""),
            str(c.created_at or ""),
        ),
        reverse=True,
    )
    return cands[0]


def cap_summary(
    room: Optional[Room],
    bldg: Optional[Building] = None,
    exclude_contract_id: str = "",
) -> Optional[Dict[str, Any]]:
    """등록 임대주택 호실이면 직전 계약 기준 5% 상한 정보를 돌려준다(미등록 호실이면 None)."""
    if room is None:
        return None
    b = bldg or building_for_room(room)
    if b is None or not b.is_registered_rental_room(room.room_no):
        return None
    prev_ct = prev_contract_for_cap(room, exclude_contract_id=exclude_contract_id)
    out: Dict[str, Any] = {
        "registered": True,
        "rental_reg_type": normalize_reg_type(b.rental_reg_type),
        "rental_reg_label": b.rental_reg_label(),
        "rental_reg_number": b.rental_reg_number or "",
        "rental_obligation_start": b.rental_obligation_start or "",
        "rental_obligation_end": b.rental_obligation_end or "",
        "has_prev_contract": prev_ct is not None,
        "prev_contract_id": prev_ct.id if prev_ct else "",
        "prev_tenant_name": prev_ct.tenant_name if prev_ct else "",
        "prev_deposit": int(prev_ct.deposit or 0) if prev_ct else 0,
        "prev_monthly_rent": int(prev_ct.monthly_rent or 0) if prev_ct else 0,
        "prev_expiry_date": (prev_ct.expiry_date or "") if prev_ct else "",
        "max_deposit": int(int(prev_ct.deposit or 0) * 1.05) if prev_ct and int(prev_ct.deposit or 0) > 0 else None,
        "max_monthly_rent": int(int(prev_ct.monthly_rent or 0) * 1.05) if prev_ct and int(prev_ct.monthly_rent or 0) > 0 else None,
    }
    return out


def validate_new_lease_cap(
    room: Optional[Room],
    new_deposit: int,
    new_rent: int,
    bldg: Optional[Building] = None,
    exclude_contract_id: str = "",
) -> None:
    """등록 민간임대주택 호실은 신규 세입자 교체 시에도 직전 계약 대비 5% 초과 인상을 차단한다."""
    info = cap_summary(room, bldg=bldg, exclude_contract_id=exclude_contract_id)
    if not info or not info["has_prev_contract"]:
        return
    prev_dep = int(info["prev_deposit"] or 0)
    prev_rent = int(info["prev_monthly_rent"] or 0)
    max_dep = info["max_deposit"]
    max_rent = info["max_monthly_rent"]
    if max_dep is not None and int(new_deposit or 0) > max_dep:
        raise DomainError(
            f"[등록 민간임대주택 5% 상한 초과] 보증금 {int(new_deposit):,}원은 직전 계약({prev_dep:,}원) 대비 5% 상한({max_dep:,}원)을 초과합니다.",
            hint="민간임대주택법상 신규 임차인 교체 계약에도 직전 임대료 대비 5% 상한이 적용됩니다(위반 시 최대 3,000만 원 이하 과태료).",
        )
    if max_rent is not None and int(new_rent or 0) > max_rent:
        raise DomainError(
            f"[등록 민간임대주택 5% 상한 초과] 월세 {int(new_rent):,}원은 직전 계약({prev_rent:,}원) 대비 5% 상한({max_rent:,}원)을 초과합니다.",
            hint="민간임대주택법상 신규 임차인 교체 계약에도 직전 임대료 대비 5% 상한이 적용됩니다(위반 시 최대 3,000만 원 이하 과태료).",
        )


def compute_due_date(contract_date: str) -> str:
    base = str(contract_date or "").strip()[:10]
    if not base:
        base = date_today().isoformat()
    try:
        datetime.strptime(base, "%Y-%m-%d")
    except ValueError:
        base = date_today().isoformat()
    return add_months_str(base, 3)


def apply_renthome_requirement(
    ct: Contract,
    room: Optional[Room] = None,
    bldg: Optional[Building] = None,
) -> bool:
    """계약 객체 생성·변경 시 등록 임대주택 호실이면 렌트홈 3개월 내 신고 의무를 자동 부착한다."""
    rm = room or (Room.get(ct.id_room) if ct.id_room else Room.first(branch=ct.branch, room_no=ct.room_no))
    b = bldg or (Building.get(ct.id_building) if ct.id_building else None) or building_for_room(rm)
    if b is None or not b.is_registered_rental_room(ct.room_no or (rm.room_no if rm else "")):
        return False
    ct.renthome_report_required = True
    ct.renthome_report_due_date = compute_due_date(ct.contract_date or date_today().isoformat())
    attach_registered_info(ct, b)
    return True


def _parse_iso_date(s: str) -> Optional[date]:
    try:
        return datetime.strptime(str(s or "")[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def pending_renthome_reports(
    branch: str,
    as_of: Optional[date] = None,
) -> List[Dict[str, Any]]:
    """지점의 미신고 렌트홈 임대차계약 신고 목록(D-Day 오름차순)을 반환한다."""
    ref = as_of or date_today()
    bldg = Building.first(branch=branch)
    bname = (bldg.building_name if bldg else "") or branch
    reg_no = (bldg.rental_reg_number if bldg else "") or ""
    reg_label = bldg.rental_reg_label() if bldg else "등록 민간임대주택"
    rows: List[Dict[str, Any]] = []
    for ct in Contract.find(branch=branch):
        if ct.status not in ("ACTIVE", "SCHEDULED"):
            continue
        if ct.renthome_reported_at:
            continue
        if not ct.renthome_report_required:
            continue
        due_str = ct.renthome_report_due_date or compute_due_date(ct.contract_date)
        due_dt = _parse_iso_date(due_str)
        days_left = (due_dt - ref).days if due_dt else 90
        if days_left < 0:
            urgency = "OVERDUE"
            dday_label = f"기한 초과 D+{abs(days_left)}"
        elif days_left <= 1:
            urgency = "D1"
            dday_label = "오늘 마감 (D-Day)" if days_left == 0 else "내일 마감 (D-1)"
        elif days_left <= 7:
            urgency = "D7"
            dday_label = f"D-{days_left} (임박)"
        elif days_left <= 30:
            urgency = "D30"
            dday_label = f"D-{days_left}"
        else:
            urgency = "NORMAL"
            dday_label = f"D-{days_left}"
        kind = "연장 재계약" if ct.renews_contract_id else "신규 계약"
        copy_lines = [
            f"[렌트홈 임대차계약 신고 정리]",
            f"• 건물/호실: {bname} {ct.room_no}호 ({reg_label}{f' · 등록번호 {reg_no}' if reg_no else ''})",
            f"• 계약구분: {kind} ({ct.lease_type} / {ct.pay_timing})",
            f"• 임차인: {ct.tenant_name} ({ct.tenant_phone or '-'})",
            f"• 계약체결일: {ct.contract_date or '-'} (신고 마감: {due_str})",
            f"• 임대기간: {ct.move_in_date or '-'} ~ {ct.expiry_date or '-'} ({ct.lease_term_months}개월)",
            f"• 임대조건: 보증금 {int(ct.deposit or 0):,}원 / 월세 {int(ct.monthly_rent or 0):,}원 / 관리비 {int(ct.maintenance_fee or 0):,}원",
        ]
        rows.append({
            "contract_id": ct.id,
            "room_no": ct.room_no,
            "tenant_name": ct.tenant_name,
            "tenant_phone": ct.tenant_phone,
            "contract_kind": kind,
            "lease_type": ct.lease_type,
            "pay_timing": ct.pay_timing,
            "deposit": int(ct.deposit or 0),
            "monthly_rent": int(ct.monthly_rent or 0),
            "maintenance_fee": int(ct.maintenance_fee or 0),
            "contract_date": ct.contract_date or "",
            "move_in_date": ct.move_in_date or "",
            "expiry_date": ct.expiry_date or "",
            "due_date": due_str,
            "days_left": days_left,
            "dday_label": dday_label,
            "urgency": urgency,
            "renthome_url": RENTHOME_URL,
            "pdf_url": f"/api/rent3_contract/contracts/{ct.id}/pdf",
            "copy_text": "\n".join(copy_lines),
        })
    rows.sort(key=lambda x: (x["days_left"], str(x["room_no"])))
    return rows


def mark_renthome_reported(
    ct: Contract,
    memo: str = "",
    app_source: str = "rent3_lessor",
) -> Contract:
    """임대인이 렌트홈(지자체) 계약 신고 완료를 기록한다."""
    ct.renthome_report_required = True
    if not ct.renthome_report_due_date:
        ct.renthome_report_due_date = compute_due_date(ct.contract_date)
    ct.renthome_reported_at = now_iso()
    ct.renthome_report_memo = (memo or "").strip()[:200]
    return ct.save(action="renthome_report_completed", app_source=app_source)


# ═══════════════════════════════════════════════════════════════════════════
# 2단계 — 임대보증금 보증(법 제49조) · 표준임대차계약서 확인란(별지 제24호)
# ═══════════════════════════════════════════════════════════════════════════

# 최우선변제금(우선변제금액) — 주택임대차보호법 시행령 제10조(2023.2.21. 개정 기준).
# 법령이 개정되면 아래 표만 고치면 된다. 임대보증금이 이 금액 이하이고 임차인이 동의하면 보증 가입이 면제된다.
GUARANTEE_REGIONS: Dict[str, str] = {
    "SEOUL": "서울특별시",
    "OVERCROWDED": "수도권 과밀억제권역(서울 제외)·세종·용인·화성·김포",
    "METRO": "광역시(과밀억제권역·군 제외)·안산·광주·파주·이천·평택",
    "OTHER": "그 밖의 지역",
}
PRIORITY_REPAYMENT_LIMITS: Dict[str, int] = {
    "SEOUL": 55_000_000,
    "OVERCROWDED": 48_000_000,
    "METRO": 28_000_000,
    "OTHER": 25_000_000,
}
PRIORITY_REPAYMENT_BASIS = "주택임대차보호법 시행령 제10조(2023.2.21. 개정 기준)"
GUARANTEE_FEE_SHARE = {"lessor": 75, "tenant": 25}   # 보증수수료 분담(민간임대주택법 시행령 제40조)
GUARANTEE_RENEW_WARN_DAYS = 60                       # 보증기간 만료 임박 알림 시작(일)
OBLIGATION_WARN_DAYS = 180                           # 임대의무기간 만료 임박 알림 시작(일)

GUARANTEE_STATUS_LABELS: Dict[str, str] = {
    "PENDING": "보증 처리 필요",
    "WAIVED_CONSENT": "미가입 동의 완료(최우선변제금 이하)",
    "WAIVED_OTHER": "기타 사유 면제",
    "ENROLLED": "보증 가입 완료",
}
GUARANTEE_CONSENT_TEXT = (
    "본인(임차인)은 위 임대주택의 임대보증금이 「주택임대차보호법 시행령」 제10조에 따른 최우선변제금 이하임을 "
    "확인하였고, 임대사업자가 「민간임대주택에 관한 특별법」 제49조에 따른 임대보증금 보증에 "
    "가입하지 않는 것에 동의합니다."
)

# 과밀억제권역 일부 지역만 해당하는 시·광역시는 주소만으로 확정할 수 없다 → 보수적으로(낮은 한도) 추정하고 확인을 요청한다.
_REGION_RULES: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ("SEOUL", ("서울",)),
    ("OVERCROWDED", ("세종", "용인", "화성", "김포", "의정부", "구리", "하남", "고양", "수원", "성남", "안양",
                     "부천", "광명", "과천", "의왕", "군포")),
    ("METRO", ("부산", "대구", "대전", "울산", "광주", "안산", "파주", "이천", "평택")),
)
_PARTIAL_OVERCROWDED = ("인천", "남양주", "시흥")


def infer_region(address: str) -> Tuple[str, str]:
    """주소 문자열로 최우선변제금 지역을 추정한다. (지역코드, 확인 안내문)을 돌려준다."""
    addr = str(address or "")
    if not addr.strip():
        return "OTHER", "건물 주소가 없어 '그 밖의 지역'(가장 낮은 한도)으로 가정했습니다. 건물 정보에서 지역을 선택해 주세요."
    for code, kws in _REGION_RULES:
        if any(k in addr for k in kws):
            return code, "주소로 추정한 지역입니다. 건물 정보에서 지역을 직접 선택하면 확정됩니다."
    if any(k in addr for k in _PARTIAL_OVERCROWDED):
        return "OTHER", (
            "인천·남양주·시흥은 일부 지역만 과밀억제권역이라 주소만으로 확정할 수 없어 낮은 한도('그 밖의 지역')로 "
            "보수적으로 가정했습니다. 건물 정보에서 정확한 지역을 선택해 주세요."
        )
    return "OTHER", "주소로 추정한 지역입니다. 건물 정보에서 지역을 직접 선택하면 확정됩니다."


def resolve_region(bldg: Optional[Building]) -> Dict[str, Any]:
    code = str(getattr(bldg, "rental_region", "") or "").strip().upper() if bldg else ""
    if code in GUARANTEE_REGIONS:
        return {"code": code, "label": GUARANTEE_REGIONS[code], "limit": PRIORITY_REPAYMENT_LIMITS[code],
                "confirmed": True, "note": "", "basis": PRIORITY_REPAYMENT_BASIS}
    code, note = infer_region(getattr(bldg, "address", "") if bldg else "")
    return {"code": code, "label": GUARANTEE_REGIONS[code], "limit": PRIORITY_REPAYMENT_LIMITS[code],
            "confirmed": False, "note": note, "basis": PRIORITY_REPAYMENT_BASIS}


def resolve_obligation(bldg: Optional[Building]) -> Tuple[str, str, bool]:
    """(의무기간 시작일, 만료일, 만료일 추정 여부). 만료일이 비어 있으면 유형(6년/10년)으로 계산한다."""
    if bldg is None:
        return "", "", False
    start = str(bldg.rental_obligation_start or "").strip()[:10]
    end = str(bldg.rental_obligation_end or "").strip()[:10]
    if end and _parse_iso_date(end):
        return start, end, False
    t = normalize_reg_type(bldg.rental_reg_type)
    if start and _parse_iso_date(start) and t:
        return start, add_months_str(start, 72 if t == "SHORT_6Y" else 120), True
    return start, "", False


def reg_snapshot(bldg: Optional[Building]) -> Dict[str, Any]:
    start, end, est = resolve_obligation(bldg)
    return {
        "reg_type": normalize_reg_type(getattr(bldg, "rental_reg_type", "")) if bldg else "",
        "reg_label": bldg.rental_reg_label() if bldg else "등록 민간임대주택",
        "reg_number": (bldg.rental_reg_number if bldg else "") or "",
        "obligation_start": start,
        "obligation_end": end,
        "obligation_end_estimated": est,
        "boki": (bldg.rental_boki_registered if bldg else "") or "",
        "region": resolve_region(bldg)["code"] if bldg else "",
    }


def _building_of(ct: Contract, bldg: Optional[Building] = None) -> Optional[Building]:
    if bldg is not None:
        return bldg
    if ct.id_building:
        b = Building.get(ct.id_building)
        if b is not None:
            return b
    return Building.first(branch=ct.branch)


def is_tracked_contract(ct: Contract, bldg: Optional[Building] = None) -> bool:
    """보증·의무 관리 대상 계약(진행 중이고, 등록 계약으로 체결됐거나 지금 등록 호실인 계약)."""
    if ct.status not in ("ACTIVE", "SCHEDULED"):
        return False
    if ct.is_registered_rental or ct.renthome_report_required:
        return True
    b = _building_of(ct, bldg)
    return bool(b is not None and b.is_registered_rental_room(ct.room_no))


def attach_registered_info(ct: Contract, bldg: Optional[Building] = None) -> Contract:
    """등록 호실 계약에 체결 시점 등록 정보 스냅샷과 보증 판정 기준을 부착한다(저장은 호출자가 한다).

    보증금이 올라 최우선변제금을 넘으면 이전에 받은 '미가입 동의'는 효력이 없으므로 다시 처리 필요 상태로 돌린다.
    """
    b = _building_of(ct, bldg)
    ct.is_registered_rental = True
    if not ct.rental_reg_snapshot:
        ct.rental_reg_snapshot = reg_snapshot(b)
    reg = resolve_region(b)
    ct.deposit_guarantee_region = reg["code"]
    ct.deposit_guarantee_limit = reg["limit"]
    if not ct.deposit_guarantee_status:
        ct.deposit_guarantee_status = "PENDING"
    elif ct.deposit_guarantee_status == "WAIVED_CONSENT" and int(ct.deposit or 0) > reg["limit"]:
        prev = ct.deposit_guarantee_consent_at or ""
        ct.deposit_guarantee_status = "PENDING"
        ct.deposit_guarantee_consent_signature = ""
        ct.deposit_guarantee_consent_sha256 = ""
        ct.deposit_guarantee_consent_memo = f"보증금 증액으로 이전 미가입 동의({prev[:10]})가 효력을 잃음"
    return ct


def guarantee_assessment(
    ct: Contract,
    bldg: Optional[Building] = None,
    as_of: Optional[date] = None,
) -> Dict[str, Any]:
    """계약 1건의 임대보증금 보증 상태·필요 조치를 계산한다(읽기 전용)."""
    b = _building_of(ct, bldg)
    reg = resolve_region(b)
    ref = as_of or date_today()
    deposit = int(ct.deposit or 0)
    limit = reg["limit"]
    under = deposit <= limit
    raw = str(ct.deposit_guarantee_status or "PENDING")
    consent_void = raw == "WAIVED_CONSENT" and not under
    status = "PENDING" if consent_void else raw
    days_left: Optional[int] = None
    if status == "ENROLLED" and ct.deposit_guarantee_end:
        d_end = _parse_iso_date(ct.deposit_guarantee_end)
        days_left = (d_end - ref).days if d_end else None
    action = "NONE"
    if status == "PENDING":
        action = "SIGN_CONSENT" if under else "ENROLL"
    elif status == "ENROLLED" and days_left is not None:
        if days_left < 0:
            action = "EXPIRED"
        elif days_left <= GUARANTEE_RENEW_WARN_DAYS:
            action = "RENEW"
    guide = ""
    if action == "SIGN_CONSENT":
        guide = (f"보증금 {deposit:,}원은 최우선변제금({limit:,}원) 이하라 임차인의 '보증 미가입 동의'를 받으면 "
                 "가입이 면제됩니다. 동의 없이는 가입 의무 대상입니다.")
    elif action == "ENROLL":
        guide = (f"보증금 {deposit:,}원이 최우선변제금({limit:,}원)을 넘어 보증 가입 대상입니다. "
                 f"보증수수료는 임대사업자 {GUARANTEE_FEE_SHARE['lessor']}% · 임차인 {GUARANTEE_FEE_SHARE['tenant']}% 부담입니다. "
                 "가입 후 보증서 번호와 보증기간을 등록해 주세요. 미가입 시 위반 건당 임대보증금 10% 이하 과태료가 부과될 수 있습니다.")
    elif action == "EXPIRED":
        guide = "보증기간이 끝났습니다. 남은 임대차 기간 동안 보증을 다시 가입하고 새 보증서를 등록해 주세요."
    elif action == "RENEW":
        guide = f"보증기간 만료까지 {days_left}일 남았습니다. 재가입 후 새 보증서를 등록해 주세요."
    return {
        "contract_id": ct.id,
        "deposit": deposit,
        "region": reg,
        "limit": limit,
        "under_limit": under,
        "path": "WAIVER" if under else "ENROLL",
        "stored_status": raw,
        "status": status,
        "status_label": GUARANTEE_STATUS_LABELS.get(status, status),
        "consent_void": consent_void,
        "action": action,
        "needs_action": action != "NONE",
        "days_left": days_left,
        "insurer": ct.deposit_guarantee_insurer or "",
        "policy_no": ct.deposit_guarantee_policy_no or "",
        "coverage_amount": int(ct.deposit_guarantee_amount or 0),
        "coverage_start": ct.deposit_guarantee_start or "",
        "coverage_end": ct.deposit_guarantee_end or "",
        "consent_at": ct.deposit_guarantee_consent_at or "",
        "consent_by": ct.deposit_guarantee_consent_by or "",
        "consent_method": ct.deposit_guarantee_consent_method or "",
        "other_reason": ct.deposit_guarantee_other_reason or "",
        "fee_share": dict(GUARANTEE_FEE_SHARE),
        "consent_text": GUARANTEE_CONSENT_TEXT,
        "guide": guide,
    }


def _consent_digest(ct: Contract, name: str, at: str, signature: str, limit: int, region: str) -> str:
    sig_sha = hashlib.sha256((signature or "").encode("utf-8")).hexdigest()
    raw = "|".join([ct.id, str(int(ct.deposit or 0)), str(limit), region, name, at, sig_sha, GUARANTEE_CONSENT_TEXT])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _refresh_pdf(ct: Contract) -> None:
    try:
        from . import contract_pdf as _cpdf
        _cpdf.save_contract_pdf(ct)
    except Exception:  # noqa: BLE001 — PDF 갱신 실패가 기록 저장을 막지 않는다(다운로드 때 다시 만든다)
        pass


def record_guarantee_consent(
    ct: Contract,
    consenter_name: str = "",
    signature_image: str = "",
    method: str = "E_SIGN",
    memo: str = "",
    app_source: str = "rent3_lessor",
) -> Contract:
    """임차인의 '임대보증금 보증 미가입 동의'를 기록한다(최우선변제금 이하일 때만 유효)."""
    from .contract_pdf import validate_signature_image

    b = _building_of(ct)
    attach_registered_info(ct, b)
    limit = int(ct.deposit_guarantee_limit or 0)
    if int(ct.deposit or 0) > limit:
        raise DomainError(
            f"보증금 {int(ct.deposit or 0):,}원이 최우선변제금({limit:,}원)을 넘어 '보증 미가입 동의'로는 면제되지 않습니다.",
            hint="이 계약은 임대보증금 보증에 가입한 뒤 보증서 번호를 등록해 주세요.",
        )
    m = str(method or "E_SIGN").strip().upper()
    if m not in ("E_SIGN", "PAPER"):
        raise DomainError("동의 방식이 올바르지 않습니다.")
    name = (consenter_name or ct.tenant_name or "").strip()[:40]
    if not name:
        raise DomainError("동의한 임차인 이름을 확인할 수 없습니다.")
    sig = validate_signature_image(signature_image) if m == "E_SIGN" else ""
    if m == "E_SIGN" and not sig:
        raise DomainError("임차인 자필 서명이 필요합니다. 화면에 서명을 그려 주세요.")
    note = (memo or "").strip()[:200]
    if m == "PAPER" and not note:
        raise DomainError("종이 동의서 보관 위치나 확인 메모를 입력해 주세요.")
    at = now_iso()
    ct.deposit_guarantee_status = "WAIVED_CONSENT"
    ct.deposit_guarantee_consent_at = at
    ct.deposit_guarantee_consent_by = name
    ct.deposit_guarantee_consent_method = m
    ct.deposit_guarantee_consent_signature = sig
    ct.deposit_guarantee_consent_memo = note
    ct.deposit_guarantee_consent_sha256 = _consent_digest(ct, name, at, sig, limit, ct.deposit_guarantee_region)
    ct.save(action="deposit_guarantee_consent", app_source=app_source)
    _refresh_pdf(ct)
    return ct


def record_guarantee_enrollment(
    ct: Contract,
    insurer: str,
    policy_no: str,
    coverage_amount: int = 0,
    start: str = "",
    end: str = "",
    app_source: str = "rent3_lessor",
) -> Contract:
    """임대보증금 보증 가입(보증서 번호·보증기간)을 기록한다."""
    b = _building_of(ct)
    attach_registered_info(ct, b)
    ins = (insurer or "").strip()[:40]
    pno = (policy_no or "").strip()[:60]
    if not ins:
        raise DomainError("보증기관(예: 주택도시보증공사)을 입력해 주세요.")
    if len(pno) < 3:
        raise DomainError("보증서(증권) 번호를 입력해 주세요.")
    d_start, d_end = _parse_iso_date(start), _parse_iso_date(end)
    if not d_end:
        raise DomainError("보증기간 만료일을 YYYY-MM-DD 형식으로 입력해 주세요.")
    if start and not d_start:
        raise DomainError("보증기간 시작일을 YYYY-MM-DD 형식으로 입력해 주세요.")
    if d_start and d_end < d_start:
        raise DomainError("보증기간 만료일이 시작일보다 빠를 수 없습니다.")
    try:
        amt = max(0, int(coverage_amount or 0))
    except (TypeError, ValueError):
        raise DomainError("보증대상 금액은 숫자로 입력해 주세요.")
    ct.deposit_guarantee_status = "ENROLLED"
    ct.deposit_guarantee_insurer = ins
    ct.deposit_guarantee_policy_no = pno
    ct.deposit_guarantee_amount = amt
    ct.deposit_guarantee_start = (start or "").strip()[:10]
    ct.deposit_guarantee_end = (end or "").strip()[:10]
    ct.save(action="deposit_guarantee_enrolled", app_source=app_source)
    _refresh_pdf(ct)
    return ct


def record_guarantee_other_waiver(ct: Contract, reason: str, app_source: str = "rent3_lessor") -> Contract:
    """최우선변제금 이하 동의 외의 사유로 가입이 면제되는 경우(예: 선순위 담보권+보증금이 주택가격의 60% 미만)를 기록한다."""
    b = _building_of(ct)
    attach_registered_info(ct, b)
    why = (reason or "").strip()[:200]
    if len(why) < 5:
        raise DomainError("면제 사유를 5자 이상 구체적으로 입력해 주세요(해당 동의서·근거 서식은 별도 보관).")
    ct.deposit_guarantee_status = "WAIVED_OTHER"
    ct.deposit_guarantee_other_reason = why
    ct.save(action="deposit_guarantee_other_waiver", app_source=app_source)
    _refresh_pdf(ct)
    return ct


# ── 표준임대차계약서 확인란(선순위 담보권·국세/지방세 체납) ──────────────────────
def _won_txt(n: Any) -> str:
    try:
        return f"{int(n or 0):,}원"
    except (TypeError, ValueError):
        return "-"


def derive_disclosure(ct: Contract, bldg: Optional[Building] = None) -> Dict[str, Any]:
    """계약서 확인란 값을 정한다. 임대인이 직접 입력한 값이 우선이고, 없으면 체결 시점 등기 확인 값으로 채운다."""
    d = dict(ct.rental_disclosure or {})
    lien = str(d.get("senior_lien") or "").upper()
    src = "입력" if lien in ("NONE", "EXISTS") else ""
    lien_type, lien_amount, lien_date = d.get("lien_type", ""), int(d.get("lien_amount") or 0), d.get("lien_date", "")
    if lien not in ("NONE", "EXISTS"):
        reg = (ct.registry_snapshot or {})
        tdr = reg.get("tenant_direct_registry") or {}
        mort: Optional[int] = None
        if tdr.get("submitted") and tdr.get("mortgage_amount") is not None:
            mort = int(tdr.get("mortgage_amount") or 0)
        seizure = ""
        rm = Room.get(ct.id_room) if ct.id_room else None
        if mort is None and rm is not None and (rm.registry_info or {}):
            ri = rm.registry_info or {}
            if ri.get("mortgage_amount") is not None:
                mort = int(ri.get("mortgage_amount") or 0)
            seizure = str(ri.get("seizure_or_trust") or "")
        if mort is not None:
            has_seizure = bool(seizure) and seizure.strip() not in ("없음", "-", "")
            if mort > 0 or has_seizure:
                lien, lien_amount = "EXISTS", mort
                lien_type = ("근저당권" if mort > 0 else "") + (" · " if mort > 0 and has_seizure else "") + (seizure if has_seizure else "")
            else:
                lien = "NONE"
            src = "등기부 확인값"
    tax = str(d.get("tax_arrears") or "").upper()
    if tax not in ("NONE", "EXISTS"):
        tax = ""
    return {
        "senior_lien": lien if lien in ("NONE", "EXISTS") else "",
        "lien_type": str(lien_type or "")[:60],
        "lien_amount": lien_amount,
        "lien_date": str(lien_date or "")[:10],
        "tax_arrears": tax,
        "source": src,
        "confirmed": bool(lien in ("NONE", "EXISTS") and tax),
    }


def record_disclosure(
    ct: Contract,
    senior_lien: str,
    lien_type: str = "",
    lien_amount: int = 0,
    lien_date: str = "",
    tax_arrears: str = "",
    app_source: str = "rent3_lessor",
) -> Contract:
    lien = str(senior_lien or "").strip().upper()
    tax = str(tax_arrears or "").strip().upper()
    if lien not in ("NONE", "EXISTS"):
        raise DomainError("선순위 담보권 등 권리관계는 '없음' 또는 '있음'으로 선택해 주세요.")
    if tax not in ("NONE", "EXISTS"):
        raise DomainError("국세·지방세 체납사실은 '없음' 또는 '있음'으로 선택해 주세요.")
    try:
        amt = max(0, int(lien_amount or 0))
    except (TypeError, ValueError):
        raise DomainError("설정금액은 숫자로 입력해 주세요.")
    if lien_date and not _parse_iso_date(lien_date):
        raise DomainError("설정일자를 YYYY-MM-DD 형식으로 입력해 주세요.")
    attach_registered_info(ct, _building_of(ct))
    ct.rental_disclosure = {
        "senior_lien": lien,
        "lien_type": (lien_type or "").strip()[:60] if lien == "EXISTS" else "",
        "lien_amount": amt if lien == "EXISTS" else 0,
        "lien_date": (lien_date or "").strip()[:10] if lien == "EXISTS" else "",
        "tax_arrears": tax,
        "confirmed_at": now_iso(),
    }
    ct.save(action="rental_disclosure_recorded", app_source=app_source)
    _refresh_pdf(ct)
    return ct


def standard_form_rows(ct: Contract, bldg: Optional[Building] = None) -> List[Tuple[str, str]]:
    """등록 민간임대주택 계약서 PDF에 추가할 표준임대차계약서(별지 제24호) 확인 항목 (라벨, 값)."""
    b = _building_of(ct, bldg)
    snap = dict(ct.rental_reg_snapshot or {}) or reg_snapshot(b)
    start, end = snap.get("obligation_start") or "", snap.get("obligation_end") or ""
    period = f"{start or '-'} ~ {end or '-'}" + (" (유형 기준 자동 계산)" if snap.get("obligation_end_estimated") else "")
    boki = {"Y": "부기등기 완료", "N": "부기등기 미완료"}.get(str(snap.get("boki") or ""), "미확인(확인 필요)")
    disc = derive_disclosure(ct, b)
    if disc["senior_lien"] == "NONE":
        lien_txt = "[v] 없음   [ ] 있음"
    elif disc["senior_lien"] == "EXISTS":
        lien_txt = (f"[ ] 없음   [v] 있음 — 종류: {disc['lien_type'] or '-'} · 설정금액: {_won_txt(disc['lien_amount'])}"
                    f" · 설정일자: {disc['lien_date'] or '-'}")
    else:
        lien_txt = "[ ] 없음   [ ] 있음  (임대인 확인 필요)"
    tax_txt = {"NONE": "[v] 없음   [ ] 있음", "EXISTS": "[ ] 없음   [v] 있음"}.get(disc["tax_arrears"], "[ ] 없음   [ ] 있음  (임대인 확인 필요)")

    a = guarantee_assessment(ct, b)
    st = a["status"]
    if st == "ENROLLED":
        g_txt = (f"의무 가입 대상 — 가입 완료 (보증기관 {a['insurer']} · 보증서 {a['policy_no']} · "
                 f"보증대상 금액 {_won_txt(a['coverage_amount'])} · 기간 {a['coverage_start'] or '-'} ~ {a['coverage_end'] or '-'})")
    elif st == "WAIVED_CONSENT":
        g_txt = (f"보증금이 최우선변제금({_won_txt(a['limit'])}, {a['region']['label']}) 이하 — 임차인 미가입 동의 "
                 f"({(a['consent_at'] or '')[:10]}, 별첨 동의서 참조)")
    elif st == "WAIVED_OTHER":
        g_txt = f"가입 면제(기타 사유): {a['other_reason']}"
    else:
        g_txt = "보증 가입 여부 확인 중 (가입 또는 임차인 미가입 동의 필요)"
    fee = f"보증수수료는 임대사업자 {GUARANTEE_FEE_SHARE['lessor']}% · 임차인 {GUARANTEE_FEE_SHARE['tenant']}% 부담 (시행령 제40조)"
    return [
        ("임대사업자 등록번호", snap.get("reg_number") or "미입력"),
        ("민간임대주택 유형", snap.get("reg_label") or "등록 민간임대주택"),
        ("임대의무기간", period),
        ("부기등기 여부", boki),
        ("선순위 담보권 등 권리관계", lien_txt),
        ("국세·지방세 체납사실", tax_txt),
        ("임대보증금 보증 가입 여부", g_txt),
        ("보증수수료 분담", fee),
        ("임대료 증액 제한", "증액 시 직전 임대료의 5% 이내 (민간임대주택법 제44조)"),
    ]


# ── 대시보드용 목록 · 알림 ─────────────────────────────────────────────────
_ACTION_ORDER = {"EXPIRED": 0, "ENROLL": 1, "SIGN_CONSENT": 2, "RENEW": 3, "NONE": 9}


def registered_contracts_overview(branch: str, as_of: Optional[date] = None) -> List[Dict[str, Any]]:
    """보증·권리관계를 관리해야 하는 진행 중 등록 계약 목록(조치 필요 순)."""
    ref = as_of or date_today()
    bldg = Building.first(branch=branch)
    if bldg is None or not bldg.is_registered_rental:
        return []
    rows: List[Dict[str, Any]] = []
    for ct in Contract.find(branch=branch):
        if not is_tracked_contract(ct, bldg):
            continue
        a = guarantee_assessment(ct, bldg, as_of=ref)
        disc = derive_disclosure(ct, bldg)
        rows.append({
            "contract_id": ct.id,
            "room_no": ct.room_no,
            "tenant_name": ct.tenant_name,
            "deposit": int(ct.deposit or 0),
            "monthly_rent": int(ct.monthly_rent or 0),
            "contract_date": ct.contract_date or "",
            "guarantee": a,
            "disclosure": disc,
            "needs_action": a["needs_action"] or not disc["confirmed"],
            "pdf_url": f"/api/rent3_lessor/contracts/{ct.id}/contract.pdf",
        })
    rows.sort(key=lambda r: (_ACTION_ORDER.get(r["guarantee"]["action"], 9), 0 if not r["disclosure"]["confirmed"] else 1, str(r["room_no"])))
    return rows


def obligation_tracker(branch: str, as_of: Optional[date] = None) -> Optional[Dict[str, Any]]:
    """건물의 임대의무기간 진행 현황(남은 기간·자동말소 예정일)."""
    ref = as_of or date_today()
    b = Building.first(branch=branch)
    if b is None or not b.is_registered_rental:
        return None
    start, end, estimated = resolve_obligation(b)
    d_start, d_end = _parse_iso_date(start), _parse_iso_date(end)
    rooms = b.clean_registered_rental_rooms()
    out: Dict[str, Any] = {
        "reg_label": b.rental_reg_label(),
        "reg_number": b.rental_reg_number or "",
        "scope": ", ".join(f"{r}호" for r in rooms) if rooms else "건물 전체 호실",
        "start": start,
        "end": end,
        "end_estimated": estimated,
        "has_dates": bool(d_end),
        "status": "UNSET",
        "days_left": None,
        "label": "임대의무기간 만료일을 입력해 주세요",
        "progress_pct": 0,
        "auto_cancel_date": end,
        "note": "임대의무기간이 끝나면 등록이 자동 말소됩니다. 만료 후 처리(말소 후 세제·잔여 계약 보증)는 지자체(렌트홈)와 세무사에게 확인하세요.",
    }
    if not d_end:
        return out
    days_left = (d_end - ref).days
    out["days_left"] = days_left
    if d_start and d_end > d_start:
        total = (d_end - d_start).days
        out["progress_pct"] = max(0, min(100, round((ref - d_start).days / total * 100)))
    if days_left < 0:
        out["status"] = "EXPIRED"
        out["label"] = f"임대의무기간 종료 D+{abs(days_left)}"
    elif days_left <= OBLIGATION_WARN_DAYS:
        out["status"] = "EXPIRING"
        out["label"] = f"만료 임박 D-{days_left}"
    else:
        out["status"] = "ACTIVE"
        yrs, rem = divmod(days_left, 365)
        out["label"] = f"약 {yrs}년 {rem // 30}개월 남음 (D-{days_left})"
    return out
