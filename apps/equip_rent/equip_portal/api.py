"""
apps/equip_rent/equip_portal/api.py — 공개 장비 탐색 · 사양 PDF · 회사 계정 API.
"""
from __future__ import annotations

import os
import re

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from core.errors import Conflict, Mismatch, NotFound
from apps.equip_rent._equip_core import (EQUIPMENT_TYPES, EquipContract, Equipment, LesseeCompany, LessorCompany, Principal,
                                         any_company, hash_pin, issue_token, login, norm_biz_no)
from apps.equip_rent._equip_core import pool
from apps.equip_rent._equip_core.models import EQUIP_PHOTO_DIR
from apps.equip_rent._equip_core.spec_pdf import spec_pdf_path

router = APIRouter()


@router.get("/meta")
def meta():
    return {"success": True, "equipment_types": list(EQUIPMENT_TYPES),
            "regions": sorted({e.region.split()[0] for e in Equipment.all() if e.region}),
            "demo_accounts": [
                {"role": "lessor", "label": "임대사 데모 · 한빛중기", "biz_no": "123-45-67890"},
                {"role": "lessee", "label": "건설사 데모 · 미래건설", "biz_no": "301-86-55555"},
            ],
            "demo_pin_hint": "데모 PIN 은 서버 환경변수 EQUIP_SEED_PIN (기본값은 매뉴얼 참고)"}


@router.get("/equipment")
def search(type: str = "", region: str = "", q: str = "", min_ton: float = 0, max_ton: float = 0,
           available_only: bool = False, billing: str = ""):
    items = []
    for e in Equipment.all():
        if not e.published:
            continue
        if type and e.equipment_type != type:
            continue
        if region and region not in e.region:
            continue
        if min_ton and e.tonnage < min_ton:
            continue
        if max_ton and e.tonnage > max_ton:
            continue
        if available_only and e.status != "AVAILABLE":
            continue
        if billing == "MONTHLY" and not e.rate_monthly:
            continue
        if billing == "DAILY" and not e.rate_daily:
            continue
        if q and q.lower() not in f"{e.equipment_name} {e.model_spec} {e.reg_no} {e.region}".lower():
            continue
        items.append(e.public_view())
    items.sort(key=lambda x: (x["status"] != "AVAILABLE", x["equipment_type"], -x["tonnage"]))
    return {"success": True, "count": len(items), "items": items}


@router.get("/equipment/{equipment_id}")
def detail(equipment_id: str):
    e = Equipment.must(equipment_id)
    if not e.published:
        raise NotFound("비공개 장비입니다.")
    return {"success": True, "item": e.public_view()}


@router.get("/equipment/{equipment_id}/spec.pdf")
def spec_pdf(equipment_id: str):
    e = Equipment.must(equipment_id)
    if not e.published:
        raise NotFound("비공개 장비입니다.")
    return FileResponse(spec_pdf_path(e), media_type="application/pdf",
                        headers={"Content-Disposition": f"inline; filename=equip_spec_{e.id}.pdf"})


_PHOTO_RE = re.compile(r"^[0-9a-f]{64}\.(jpg|png|webp)$")


@router.get("/photos/{name}")
def equip_photo(name: str):
    """공개 매물 사진. 공개(published) 장비에 등록된 사진만 내려준다."""
    if not _PHOTO_RE.match(name):
        raise NotFound("사진을 찾을 수 없습니다.")
    digest = name.split(".")[0]
    if not any(x.get("sha256") == digest for e in Equipment.all() if e.published for x in e.photos):
        raise NotFound("공개된 매물 사진이 아닙니다.")
    path = os.path.join(pool().pool_dir, EQUIP_PHOTO_DIR, name)
    if not os.path.exists(path):
        raise NotFound("사진 파일이 없습니다.")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/stats")
def stats():
    eqs = Equipment.all()
    return {"success": True, "equipment": len(eqs), "available": sum(e.status == "AVAILABLE" for e in eqs),
            "lessors": LessorCompany.count(), "lessees": LesseeCompany.count(),
            "active_contracts": EquipContract.count(status="ACTIVE")}


class LoginIn(BaseModel):
    role: str
    biz_no: str
    pin: str


@router.post("/auth/login")
def do_login(body: LoginIn):
    return login(body.role, body.biz_no, body.pin)


class RegisterIn(BaseModel):
    role: str
    company_name: str = Field(min_length=2, max_length=60)
    biz_no: str
    ceo_name: str = Field(min_length=1, max_length=30)
    pin: str = Field(min_length=4, max_length=32)
    address: str = ""
    tax_email: str = ""
    manager_name: str = ""
    manager_phone: str = ""


@router.post("/auth/register")
def register(body: RegisterIn):
    if body.role not in ("lessor", "lessee"):
        raise Mismatch("역할은 임대사(lessor) 또는 건설사(lessee) 중 하나여야 합니다.")
    cls = LessorCompany if body.role == "lessor" else LesseeCompany
    biz = norm_biz_no(body.biz_no)
    if cls.first(biz_no=biz):
        raise Conflict("이미 등록된 사업자등록번호입니다.", hint="로그인해 주세요.")
    c = cls(biz_no=biz, company_name=body.company_name.strip(), ceo_name=body.ceo_name.strip(), address=body.address.strip(),
            tax_email=body.tax_email.strip(), manager_name=body.manager_name.strip(), manager_phone=body.manager_phone.strip(),
            pin_hash=hash_pin(body.pin)).save()
    return {"success": True, "message": f"{c.company_name} 회사 계정이 등록되었습니다.", "token": issue_token(body.role, c.id),
            "role": body.role, "company": c.public()}


@router.get("/auth/me")
def me(p: Principal = Depends(any_company)):
    return {"success": True, "role": p.role, "company": p.company().public()}

