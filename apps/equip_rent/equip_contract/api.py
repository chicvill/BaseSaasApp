"""
apps/equip_rent/equip_contract/api.py — 채팅형 건설기계 스마트 계약 세션 API.
"""
from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from core.errors import NotFound
from apps.equip_rent._equip_core import (EquipCoSignSession, EquipContract, Equipment, Principal, WorkSite, any_company,
                                         parse_registry_text, standard_contract_document)
from apps.equip_rent._equip_core.web import files_router

router = APIRouter()
router.include_router(files_router())


def _session(sid: str, p: Principal) -> tuple[EquipCoSignSession, str]:
    s = EquipCoSignSession.must(sid)
    return s, s.party_of(p.role, p.company_id)


def _ok(s: EquipCoSignSession, message: str = "") -> Dict[str, Any]:
    out: Dict[str, Any] = {"success": True, "session": s.view()}
    if message:
        out["message"] = message
    return out


class OpenIn(BaseModel):
    equipment_id: str


@router.post("/sessions")
def open_session(body: OpenIn, p: Principal = Depends(any_company)):
    s = EquipCoSignSession.open(p.role, p.company_id, body.equipment_id)
    return _ok(s, f"계약방이 열렸습니다. 초대 코드 {s.code} 를 상대방에게 전달해 주세요.")


class JoinIn(BaseModel):
    code: str


@router.post("/sessions/join")
def join(body: JoinIn, p: Principal = Depends(any_company)):
    s = EquipCoSignSession.by_code(body.code).join(p.role, p.company_id)
    return _ok(s, "계약방에 참가했습니다.")


@router.get("/sessions")
def my_sessions(p: Principal = Depends(any_company)):
    key = "lessor_id" if p.role == "lessor" else "lessee_id"
    items = []
    for s in sorted(EquipCoSignSession.find(**{key: p.company_id}), key=lambda x: x.created_at, reverse=True):
        eq = Equipment.get(s.equipment_id)
        items.append({"id": s.id, "code": s.code, "status": s.status, "step": s.current_step(), "created_at": s.created_at,
                      "equipment_name": eq.equipment_name if eq else "", "reg_no": eq.reg_no if eq else "",
                      "contract_id": s.contract_id})
    return {"success": True, "items": items, "role": p.role}


@router.get("/sessions/{sid}")
def get_session(sid: str, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    out = _ok(s)
    out["me"] = party
    return out


@router.get("/sessions/{sid}/sites")
def session_sites(sid: str, p: Principal = Depends(any_company)):
    s, _ = _session(sid, p)
    sites = WorkSite.find(lessee_id=s.lessee_id) if s.lessee_id else []
    return {"success": True, "items": [x.model_dump(mode="json") for x in sites]}


@router.post("/sessions/{sid}/identity")
def identity(sid: str, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.confirm_identity(party))


@router.post("/sessions/{sid}/eligibility")
def eligibility(sid: str, body: Dict[str, Any], p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.update_eligibility(party, body))


class TextIn(BaseModel):
    text: str


@router.post("/sessions/{sid}/eligibility/ai-read")
def ai_read(sid: str, body: TextIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    result = parse_registry_text(body.text)
    eq = Equipment.must(s.equipment_id)
    result["reg_no_match"] = bool(result["reg_no"]) and result["reg_no"] == eq.reg_no.replace(" ", "")
    s.update_eligibility(party, {"ai_read": result})
    return {"success": True, "result": result, "session": s.view()}


@router.post("/sessions/{sid}/eligibility/confirm")
def confirm_eligibility(sid: str, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.confirm_eligibility(party))


class DispatchIn(BaseModel):
    checklist: Optional[Dict[str, Any]] = None
    hour_meter: Optional[float] = None
    memo: Optional[str] = None


@router.post("/sessions/{sid}/dispatch")
def dispatch(sid: str, body: DispatchIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.update_dispatch(party, body.checklist, body.hour_meter, body.memo))


class PhotoIn(BaseModel):
    data_url: str
    label: str = ""


@router.post("/sessions/{sid}/dispatch/photo")
def dispatch_photo(sid: str, body: PhotoIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    meta = s.add_dispatch_photo(party, body.data_url, body.label)
    return {**_ok(s, f"사진이 SHA-256 으로 봉인되었습니다 ({meta['sha256'][:12]}…)."), "photo": meta}


@router.post("/sessions/{sid}/dispatch/confirm")
def confirm_dispatch(sid: str, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.confirm_dispatch(party))


@router.post("/sessions/{sid}/terms")
def terms(sid: str, body: Dict[str, Any], p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.propose_terms(party, body))


class ConsentIn(BaseModel):
    revision: int


@router.post("/sessions/{sid}/consent")
def consent(sid: str, body: ConsentIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.consent(party, body.revision))


@router.get("/sessions/{sid}/document")
def document(sid: str, p: Principal = Depends(any_company)):
    s, _ = _session(sid, p)
    return {"success": True, "document": standard_contract_document(s)}


class SignIn(BaseModel):
    signer_name: str
    image: str


@router.post("/sessions/{sid}/sign")
def sign(sid: str, body: SignIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.sign(party, body.signer_name, body.image))


class DeliveryIn(BaseModel):
    hour_meter_start: Optional[float] = None
    note: str = ""


@router.post("/sessions/{sid}/delivery")
def delivery(sid: str, body: DeliveryIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    s.confirm_delivery(party, body.hour_meter_start, body.note)
    return _ok(s, "계약 체결이 완료되었습니다." if s.status == "COMPLETED" else "인도 확인이 기록되었습니다.")


@router.post("/sessions/{sid}/cancel")
def cancel(sid: str, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.cancel(party), "계약방을 종료했습니다.")


@router.post("/sessions/{sid}/messages")
def message(sid: str, body: TextIn, p: Principal = Depends(any_company)):
    s, party = _session(sid, p)
    return _ok(s.post(party, body.text))


@router.get("/verify/{integrity_hash}")
def verify(integrity_hash: str):
    """공개 무결성 조회: 해시가 체결 계약과 일치하는지만 알려준다(개인정보 비노출)."""
    c = EquipContract.first(integrity_hash=integrity_hash.strip().lower())
    if c is None:
        raise NotFound("일치하는 체결 계약이 없습니다.", hint="계약서에 인쇄된 SHA-256 해시 전체(64자)를 입력해 주세요.")
    eq = Equipment.get(c.equipment_id)
    return {"success": True, "valid": True, "contract_id": c.id, "signed_parties": list(c.signatures.keys()),
            "equipment": eq.equipment_name if eq else "", "period": f"{c.start_date} ~ {c.end_date}", "status": c.status}
