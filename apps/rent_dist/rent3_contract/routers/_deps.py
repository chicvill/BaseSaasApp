"""
apps/rent_dist/rent3_contract/routers/_deps.py — 공동 임대계약 라우터 공통 상수·헬퍼.
"""
import calendar
import re
from datetime import date
from typing import Any, Dict, List, Optional
from fastapi import Request

from core.errors import DomainError
from apps.rent_dist._rent3_core import Lessor, Tenant, chatsessions as chat_sessions
from apps.rent_dist._rent3_core.authz import LESSOR_ROLES, claims_from, is_admin, is_local_request, need_claims
from apps.rent_dist._rent3_core.domains.cosign_bank import sanitize_session_dict

APP_SRC = "rent3_contract"
REGISTRY_AI_MAX_CALLS = 5  # 계약 1건당 Gemini 호출 상한 (비용 보호)


def _digits(raw: str) -> str:
    return re.sub(r"\D", "", raw or "")


def _loopback(request: Request) -> bool:
    return is_local_request(request)


def _tenant_of(request: Request) -> Tenant:
    c = claims_from(request) or {}
    if c.get("r") != "tenant":
        raise DomainError("임차인 계정으로 로그인했을 때만 쓸 수 있습니다.", hint="임대인은 가맹 신청 단계에서 본인인증을 합니다.")
    t = Tenant.get(str(c.get("u", "")).removeprefix("tenant:"))
    if t is None:
        raise DomainError("임차인 정보를 찾을 수 없습니다. 다시 로그인해 주세요.")
    return t


def _viewer_role(request: Optional[Request], fallback_role: str = "") -> str:
    """요청 토큰에서 현재 조회자 역할('lessor' | 'tenant' | '')을 결정한다."""
    if request is not None:
        c = claims_from(request) or {}
        if is_admin(c):
            return ""
        if c.get("r") in LESSOR_ROLES:
            return "lessor"
        if c.get("r") == "tenant":
            return "tenant"
    return fallback_role if fallback_role in ("lessor", "tenant") else ""


def _session_view(s: Any, request: Optional[Request] = None, role: str = "") -> Dict[str, Any]:
    """세션 응답 직전 역할에 맞게 1원 난수 4자리 코드를 안전하게 필터링하고 호실 부가세 대상 여부를 주입한다."""
    data = sanitize_session_dict(s.model_dump(), _viewer_role(request, role))
    try:
        from apps.rent_dist._rent3_core.models import Room, room_is_vat_target
        rm = Room.get(s.id_room) if getattr(s, "id_room", "") else None
        data["is_vat_room"] = room_is_vat_target(rm, room_no=getattr(s, "room_no", ""), branch=getattr(s, "branch", ""))
    except Exception:
        data["is_vat_room"] = bool((data.get("terms") or {}).get("is_vat_room"))
    return data


def _chat_actor(request: Request, s) -> Dict[str, str]:
    """토큰으로 이 대화의 발화자(역할·이름)를 정한다. 본문에 적은 역할은 믿지 않는다. 관리인은 읽기만 가능(쓰기는 authz 가 막는다)."""
    c = need_claims(request)
    if is_admin(c):
        return {"role": "", "name": "관리인"}
    if c.get("r") in LESSOR_ROLES:
        return {"role": "lessor", "name": s.lessor_name or "임대인"}
    return {"role": "tenant", "name": str((s.terms or {}).get("tenant_name") or "임차인")}


def _touch_chat_session(s, role: str, request: Request) -> None:
    try:
        if role == "lessor":
            me = Lessor.for_branch(s.branch)
            viewer = f"lessor:{me.id}" if me else ""
        else:
            c = claims_from(request) or {}
            tid = str(c.get("u", "")).removeprefix("tenant:")
            tid = tid if Tenant.get(tid) else (s.id_tenant or "")
            viewer = f"tenant:{tid}" if tid else ""
        if viewer:
            chat_sessions.touch(viewer, "contract", s.id, f"{s.room_no}호 계약방", s.branch)
    except Exception:  # 목록 기록이 실패해도 채팅은 계속 된다
        pass


def _add_months_iso(start_iso: str, months: int) -> str:
    raw = str(start_iso or "").strip()[:10]
    if not raw:
        return ""
    try:
        d = date.fromisoformat(raw)
        total_m = (d.year * 12 + (d.month - 1)) + max(1, int(months or 12))
        y, m = divmod(total_m, 12)
        m += 1
        last_day = calendar.monthrange(y, m)[1]
        return date(y, m, min(d.day, last_day)).isoformat()
    except ValueError:
        return ""


def _fmt_won(val: int) -> str:
    return f"{int(val or 0):,}원"


def build_renewal_diff(prev_ct: Any, new_terms: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """이전 계약 대비 재계약(연장) 변경 항목 비교 데이터를 생성한다."""
    t = dict(new_terms or {})
    months = max(1, int(t.get("lease_term_months") or 12))
    new_start = str(t.get("move_in_date") or (prev_ct.expiry_date if prev_ct else "") or "")
    new_end = str(t.get("expiry_date") or _add_months_iso(new_start, months) or "")

    items: List[Dict[str, Any]] = []

    def _add_money(field: str, label: str, prev_val: int, next_val: int, include_if_zero: bool = True) -> None:
        if not include_if_zero and prev_val == 0 and next_val == 0:
            return
        diff = int(next_val) - int(prev_val)
        changed = diff != 0
        if not changed:
            diff_text = "동일"
        else:
            sign = "+" if diff > 0 else "-"
            pct = f" ({abs(diff) * 100 / prev_val:.1f}%)" if prev_val > 0 else ""
            diff_text = f"{sign}{abs(diff):,}원{pct}"
        items.append({
            "field": field,
            "label": label,
            "prev": _fmt_won(prev_val),
            "next": _fmt_won(next_val),
            "prev_num": int(prev_val),
            "next_num": int(next_val),
            "diff": diff,
            "diff_text": diff_text,
            "changed": changed,
            "kind": "money",
        })

    prev_dep = int(getattr(prev_ct, "deposit", 0) or 0) if prev_ct else 0
    prev_rent = int(getattr(prev_ct, "monthly_rent", 0) or 0) if prev_ct else 0
    prev_fee = int(getattr(prev_ct, "maintenance_fee", 0) or 0) if prev_ct else 0
    prev_clean = int(getattr(prev_ct, "cleaning_fee", 0) or 0) if prev_ct else 0
    prev_timing = str(getattr(prev_ct, "pay_timing", "") or "후불") if prev_ct else "후불"
    prev_start = str(getattr(prev_ct, "move_in_date", "") or "") if prev_ct else ""
    prev_end = str(getattr(prev_ct, "expiry_date", "") or "") if prev_ct else ""
    prev_spec = str(getattr(prev_ct, "special_terms", "") or "").strip() if prev_ct else ""

    next_dep = int(t.get("deposit") or 0)
    next_rent = int(t.get("monthly_rent") or 0)
    next_fee = int(t.get("maintenance_fee") or 0)
    next_clean = int(t.get("cleaning_fee") or 0)
    next_timing = str(t.get("pay_timing") or prev_timing or "후불")
    next_spec = str(t.get("special_terms") or "").strip()

    _add_money("deposit", "보증금", prev_dep, next_dep, include_if_zero=True)
    _add_money("monthly_rent", "월 임차료", prev_rent, next_rent, include_if_zero=True)
    _add_money("maintenance_fee", "관리비", prev_fee, next_fee, include_if_zero=True)
    _add_money("cleaning_fee", "퇴실 청소비", prev_clean, next_clean, include_if_zero=False)

    timing_changed = prev_timing != next_timing
    items.append({
        "field": "pay_timing",
        "label": "납부 방식",
        "prev": prev_timing,
        "next": next_timing,
        "diff_text": "변경" if timing_changed else "동일",
        "changed": timing_changed,
        "kind": "text",
    })

    def _vat_label(vt: bool, vs: bool) -> str:
        if not vt:
            return "없음 (면세)"
        return "별도 (10%)" if vs else "포함 (임대료 내)"

    prev_vt = bool(getattr(prev_ct, "vat_target", False)) if prev_ct else False
    prev_vs = bool(getattr(prev_ct, "vat_separate", True)) if prev_ct else True
    prev_inv = bool(getattr(prev_ct, "tax_invoice_requested", False)) if prev_ct else False

    next_vt = bool(t["vat_target"]) if "vat_target" in t and t["vat_target"] is not None else prev_vt
    next_vs = bool(t["vat_separate"]) if "vat_separate" in t and t["vat_separate"] is not None else prev_vs
    next_inv = bool(t["tax_invoice_requested"]) if "tax_invoice_requested" in t and t["tax_invoice_requested"] is not None else prev_inv

    prev_vat_txt = _vat_label(prev_vt, prev_vs)
    next_vat_txt = _vat_label(next_vt, next_vs)
    vat_changed = prev_vat_txt != next_vat_txt
    items.append({
        "field": "vat_mode",
        "label": "부가세 부과",
        "prev": prev_vat_txt,
        "next": next_vat_txt,
        "diff_text": "변경" if vat_changed else "동일",
        "changed": vat_changed,
        "kind": "text",
    })

    prev_inv_txt = "요청함" if prev_inv else "요청 안 함"
    next_inv_txt = "요청함" if next_inv else "요청 안 함"
    inv_changed = prev_inv != next_inv
    items.append({
        "field": "tax_invoice_requested",
        "label": "세금계산서 요청",
        "prev": prev_inv_txt,
        "next": next_inv_txt,
        "diff_text": "변경" if inv_changed else "동일",
        "changed": inv_changed,
        "kind": "text",
    })

    prev_l_acct = str(getattr(prev_ct, "lessor_account", "") or "").strip() if prev_ct else ""
    next_l_acct = str(t["lessor_account"]).strip() if ("lessor_account" in t and t["lessor_account"] is not None) else prev_l_acct
    if prev_l_acct or next_l_acct:
        l_acct_changed = bool(prev_l_acct and next_l_acct and prev_l_acct != next_l_acct) or (not prev_l_acct and bool(next_l_acct))
        items.append({
            "field": "lessor_account",
            "label": "임차료 수납 계좌",
            "prev": prev_l_acct or "미등록",
            "next": next_l_acct or "미등록",
            "diff_text": "변경" if l_acct_changed else "동일",
            "changed": l_acct_changed,
            "kind": "text",
        })

    prev_t_acct = str(getattr(prev_ct, "tenant_refund_account", "") or "").strip() if prev_ct else ""
    next_t_acct = str(t["tenant_refund_account"]).strip() if ("tenant_refund_account" in t and t["tenant_refund_account"] is not None) else prev_t_acct
    if prev_t_acct or next_t_acct:
        t_acct_changed = bool(prev_t_acct and next_t_acct and prev_t_acct != next_t_acct) or (not prev_t_acct and bool(next_t_acct))
        items.append({
            "field": "tenant_refund_account",
            "label": "보증금 환불 계좌",
            "prev": prev_t_acct or "미등록",
            "next": next_t_acct or "미등록",
            "diff_text": "변경" if t_acct_changed else "동일",
            "changed": t_acct_changed,
            "kind": "text",
        })

    prev_period = f"{prev_start} ~ {prev_end}" if (prev_start or prev_end) else "-"
    next_period = f"{new_start} ~ {new_end} ({months}개월)" if new_start else f"{months}개월 연장"
    items.append({
        "field": "period",
        "label": "계약 기간",
        "prev": prev_period,
        "next": next_period,
        "diff_text": f"+{months}개월 연장",
        "changed": True,
        "kind": "period",
    })

    if prev_spec or next_spec:
        spec_changed = prev_spec != next_spec
        items.append({
            "field": "special_terms",
            "label": "특약 사항",
            "prev": prev_spec or "없음",
            "next": next_spec or "없음",
            "diff_text": "변경됨" if spec_changed else "동일",
            "changed": spec_changed,
            "kind": "longtext",
        })

    cond_changed = sum(1 for it in items if it["changed"] and it["field"] != "period")
    return {
        "items": items,
        "changed_count": sum(1 for it in items if it["changed"]),
        "condition_changed_count": cond_changed,
        "new_start": new_start,
        "new_end": new_end,
        "lease_term_months": months,
    }
