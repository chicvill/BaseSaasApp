"""
apps/rent_dist/_rent3_core/registered_rental.py — 지자체 등록 주택임대사업자(민간임대주택) 1단계 핵심 방어 도메인 모듈.

1) 건물·호실 단위 등록 민간임대주택 판정 (단기 6년 / 장기 10년, 건물 전체 또는 지정 호실)
2) 신규 세입자 교체 포함 '직전 계약 대비 5% 인상 상한' 검증 (민간임대주택법 제44조)
3) 계약 체결·연장·변경 후 '3개월 이내 렌트홈(지자체) 임대차계약 신고' D-Day 산출 및 신고 완료 관리
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Dict, List, Optional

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
