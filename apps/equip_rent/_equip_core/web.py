"""
apps/equip_rent/_equip_core/web.py — 4개 EquipRent 앱이 함께 쓰는 라우터 조각과 화면용 뷰 변환.
"""
from __future__ import annotations

import os
import re
from typing import Any, Dict, List

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from core.errors import Forbidden, NotFound

from .auth import Principal, read_token
from .cosign import EquipCoSignSession
from .models import EquipBill, EquipContract, Equipment, LesseeCompany, LessorCompany, OperationLog, WorkSite
from .pool import pool

_FILE_RE = re.compile(r"^[0-9a-f]{64}\.(jpg|png|webp)$")


def _owns_file(p: Principal, digest: str) -> bool:
    key = "lessor_id" if p.role == "lessor" else "lessee_id"
    for c in EquipContract.find(**{key: p.company_id}):
        hashes = [x["sha256"] for x in c.dispatch_photos + c.return_photos] + \
                 [s.get("image_sha256") for s in c.signatures.values()]
        if digest in hashes:
            return True
    for s in EquipCoSignSession.find(**{key: p.company_id}):
        if digest in [x["sha256"] for x in s.dispatch["photos"]] + [v.get("image_sha256") for v in s.signatures.values()]:
            return True
    return False


def files_router() -> APIRouter:
    """봉인된 사진·서명 이미지 열람 (<img> 태그용으로 토큰을 ?t= 로 받는다). 계약 당사자만 열람 가능."""
    r = APIRouter()

    @r.get("/files/{folder}/{name}")
    def get_file(folder: str, name: str, t: str = Query(default="")):
        data = read_token(t)
        if not data:
            raise Forbidden("로그인이 필요합니다.", status_code=401)
        if folder not in ("photos", "signatures") or not _FILE_RE.match(name):
            raise NotFound("파일을 찾을 수 없습니다.")
        if not _owns_file(Principal(data["role"], data["cid"]), name.split(".")[0]):
            raise Forbidden("이 계약의 당사자만 사진을 열람할 수 있습니다.")
        path = os.path.join(pool().pool_dir, folder, name)
        if not os.path.exists(path):
            raise NotFound("파일이 디스크에 없습니다.")
        return FileResponse(path, headers={"Cache-Control": "private, max-age=3600"})

    return r


def contract_view(c: EquipContract, with_logs: bool = False) -> Dict[str, Any]:
    d = c.model_dump(mode="json")
    eq = Equipment.get(c.equipment_id)
    site = WorkSite.get(c.site_id)
    lsr = LessorCompany.get(c.lessor_id)
    lse = LesseeCompany.get(c.lessee_id)
    d.update(equipment=eq.public_view() if eq else None, site=site.model_dump(mode="json") if site else None,
             lessor_name=lsr.company_name if lsr else "", lessee_name=lse.company_name if lse else "")
    logs = sorted(OperationLog.find(contract_id=c.id), key=lambda o: o.work_date)
    d["log_count"] = len(logs)
    d["total_hours"] = round(sum(o.hours_worked for o in logs), 1)
    if with_logs:
        d["logs"] = [o.model_dump(mode="json") for o in logs]
        d["bills"] = [b.model_dump(mode="json") for b in sorted(EquipBill.find(contract_id=c.id), key=lambda b: b.ym)]
    return d


def contracts_for(key: str, company_id: str, **filters: Any) -> List[Dict[str, Any]]:
    out = []
    for c in EquipContract.find(**{key: company_id}):
        if any(v and getattr(c, k) != v for k, v in filters.items()):
            continue
        out.append(contract_view(c))
    return sorted(out, key=lambda x: (x["status"] != "ACTIVE", x["start_date"]))
