"""
apps/equip_rent/_equip_core/cosign.py — 채팅 기반 건설기계 스마트 계약 세션 (`EquipCoSignSession`).

Step 0 연결 → 1 적격·안전 확인 → 2 출고 전 점검(사진 SHA-256) → 3 공정위 제10059호 표준계약서 동의
→ 4 전자서명(SHA-256 봉인) → 5 현장 인도 & 장부 개설(EquipContract 생성 + Equipment DEPLOYED)

규칙
- 단계는 순서대로만 진행된다(앞 단계 미완료 시 Conflict).
- revision lock: 계약 조건(terms)이 바뀌면 terms_revision 이 올라가고 양측 동의·서명이 자동 초기화된다.
- 출고 점검 내용·사진이 바뀌면 점검 확인과 서명이 초기화된다(무결성 해시에 포함되므로).
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
from datetime import date, timedelta
from typing import Any, ClassVar, Dict, List, Optional

from pydantic import Field

from core.errors import Conflict, DomainError, Forbidden, Mismatch

from .models import EquipContract, Equipment, LesseeCompany, LessorCompany, WorkSite
from .pool import PoolObj, now_iso, pool

PARTIES = ("lessor", "lessee")
PARTY_KO = {"lessor": "임대사", "lessee": "임차사"}
CHECK_ITEMS = ("외관(차체·도장·파손)", "유압장치(누유·호스)", "와이어로프·후크", "안전장치(과부하방지·경보)", "계기판·가동시간계", "타이어·하부주행체")
MAX_PHOTOS = 12
MAX_PHOTO_BYTES = 5 * 1024 * 1024
DEFAULT_DELAY_INTEREST = 15.5  # 공정위 고시 지연이자율(하도급법 기준) — 당사자 협의로 변경 가능
_IMG_MAGIC = {b"\xff\xd8\xff": "jpg", b"\x89PNG": "png", b"RIFF": "webp"}

STEP_TITLES = ["연결", "적격·안전 확인", "출고 전 상태 점검", "표준계약서 확인·동의", "전자서명", "현장 인도 & 장부 개설"]

# 공정위 「건설기계임대차 표준계약서」(표준약관 제10059호) 일반조건 요지 — 앱이 정리한 요약문(원문 전문은 공정위 고시본 참조)
STANDARD_GENERAL_TERMS = [
    ("목적", "임대인은 계약서에 기재된 건설기계(조종사 포함 여부 명시)를 임차인의 공사현장에 대여하고, 임차인은 약정한 임대료를 지급한다."),
    ("사용기간·가동시간", "사용기간은 계약서에 기재한 시작일부터 종료일까지로 하며, 기준 가동시간은 1일 8시간·월 174시간으로 한다. 기준을 넘는 가동은 약정한 초과 할증 단가로 정산한다."),
    ("임대료 지급", "1개월 초과 임대는 매월 종료일로부터, 1개월 이하 임대는 사용 종료일로부터 약정 기한 내에 지급한다. 부가가치세 별도 여부는 계약서에 따른다."),
    ("지연이자", "임차인이 지급기한까지 임대료를 지급하지 않으면 미지급액에 대하여 약정 지연이자율을 적용한 지연이자를 지급한다."),
    ("대여대금 지급보증", "임차인은 관계 법령에 따라 건설기계 대여대금 지급보증서를 발급하여 임대인에게 교부한다. 법령상 면제 대상은 그 사유를 기재한다."),
    ("부대비용", "유류비, 장비 운반(회송)비, 조종사 숙식비 등의 부담 주체는 계약서 기재에 따른다."),
    ("인도·반납", "임대인은 정비된 상태로 장비를 인도하고, 임차인은 사용기간 종료 시 통상의 마모를 제외한 원상태로 반납한다. 출고·반납 시 상태 점검표와 사진으로 상태를 확인한다."),
    ("안전관리", "임차인은 현장 안전수칙과 작업계획을 조종사에게 알리고, 조종사는 이를 준수한다. 기상악화(강풍·폭우 등) 시 안전을 위해 작업을 중지할 수 있다."),
    ("손해배상", "각 당사자는 자기의 고의·과실로 상대방 또는 제3자에게 끼친 손해를 배상한다. 장비 결함으로 인한 손해는 임대인이, 임차인의 지시·관리 잘못으로 인한 손해는 임차인이 부담한다."),
    ("보험", "임대인은 건설기계 의무보험(공제)에 가입하고 사용기간 동안 유지한다."),
    ("계약 해지", "상대방이 계약상 의무를 이행하지 않아 상당한 기간을 정하여 최고하였음에도 이행하지 않으면 계약을 해지할 수 있다."),
    ("분쟁 해결", "분쟁은 상호 협의로 해결하되, 협의가 되지 않으면 건설기계분쟁조정위원회(또는 관계 법령상 조정기구)의 조정을 거쳐 관할 법원에서 해결한다."),
]


def _sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def decode_data_url(data_url: str) -> tuple[bytes, str]:
    m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", data_url or "", re.S)
    if not m:
        raise Mismatch("이미지는 PNG/JPEG/WEBP data URL 형식이어야 합니다.")
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except Exception:
        raise Mismatch("이미지 데이터를 해석하지 못했습니다.")
    if len(raw) > MAX_PHOTO_BYTES:
        raise Mismatch("사진 1장은 5MB 이하여야 합니다.", hint="휴대폰 카메라 해상도를 낮추거나 압축해 주세요.")
    ext = next((e for magic, e in _IMG_MAGIC.items() if raw.startswith(magic)), "")
    if not ext:
        raise Mismatch("실제 이미지 파일이 아닙니다.")
    return raw, ext


def store_image(raw: bytes, ext: str, folder: str = "photos") -> Dict[str, Any]:
    digest = _sha256(raw)
    d = pool().sub_dir(folder)
    path = os.path.join(d, f"{digest}.{ext}")
    if not os.path.exists(path):
        with open(path, "wb") as fp:
            fp.write(raw)
    return {"sha256": digest, "file": f"{folder}/{digest}.{ext}", "size": len(raw), "at": now_iso()}


def parse_registry_text(text: str) -> Dict[str, Any]:
    """(선택) 건설기계등록원부·검사증·보험증 텍스트에서 핵심값을 읽어 제안한다. 확정은 사람이 체크한다."""
    t = text or ""
    reg = re.search(r"[가-힣]{2}\s?\d{2}\s?[가-힣]\s?\d{4}", t)
    owner = re.search(r"소유자\s*[:：]?\s*([가-힣A-Za-z0-9()㈜\s]{2,30}?)(?:\n|$|\s{2,}|,)", t)
    dates = re.findall(r"(20\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})", t)
    insp = re.search(r"(?:검사\s*유효기간|유효기간|검사만료)[^\d]*(20\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})", t)
    lien_words = [w for w in ("저당", "압류", "가압류", "근저당") if w in t and not re.search(w + r"\s*(없음|해당\s*없음|무)", t)]
    fmt = lambda y, m, d: f"{int(y):04d}-{int(m):02d}-{int(d):02d}"  # noqa: E731
    return {"reg_no": reg.group(0).replace(" ", "") if reg else "",
            "owner_name": owner.group(1).strip() if owner else "",
            "inspection_until": fmt(*insp.groups()) if insp else (fmt(*dates[-1]) if dates else ""),
            "lien_or_seizure_words": lien_words,
            "lien_free_suggest": not lien_words,
            "note": "자동 읽기 결과는 참고용입니다. 원본 서류와 대조한 뒤 체크해 주세요."}


class EquipCoSignSession(PoolObj):
    collection: ClassVar[str] = "cosign_sessions"
    id_prefix: ClassVar[str] = "ses"

    code: str = ""
    equipment_id: str = ""
    lessor_id: str = ""
    lessee_id: str = ""
    created_by: str = ""
    status: str = "IN_PROGRESS"          # IN_PROGRESS | COMPLETED | CANCELLED
    identity_ok: Dict[str, bool] = Field(default_factory=lambda: {"lessor": False, "lessee": False})
    eligibility: Dict[str, Any] = Field(default_factory=lambda: {
        "registry_owner_ok": False, "lien_free": False, "inspection_ok": False, "insurance_ok": False,
        "guarantee_no": "", "guarantee_issuer": "", "guarantee_ok": False, "ai_read": {}})
    eligibility_confirmed: Dict[str, bool] = Field(default_factory=lambda: {"lessor": False, "lessee": False})
    dispatch: Dict[str, Any] = Field(default_factory=lambda: {
        "checklist": {}, "hour_meter": 0.0, "memo": "", "photos": []})
    dispatch_confirmed: Dict[str, bool] = Field(default_factory=lambda: {"lessor": False, "lessee": False})
    terms: Dict[str, Any] = Field(default_factory=dict)
    terms_revision: int = 0
    consents: Dict[str, int] = Field(default_factory=lambda: {"lessor": -1, "lessee": -1})
    signatures: Dict[str, Any] = Field(default_factory=dict)
    integrity_hash: str = ""
    delivery: Dict[str, Any] = Field(default_factory=lambda: {"lessor": False, "lessee": False, "hour_meter_start": 0.0, "note": ""})
    contract_id: str = ""
    messages: List[Dict[str, Any]] = Field(default_factory=list)

    # ── 생성 & 참가 ──
    @classmethod
    def open(cls, role: str, company_id: str, equipment_id: str) -> "EquipCoSignSession":
        eq = Equipment.must(equipment_id)
        if eq.status != "AVAILABLE":
            raise Conflict(f"'{eq.equipment_name}' 장비는 현재 {eq.status} 상태라 새 계약을 시작할 수 없습니다.",
                           hint="임대 가능(AVAILABLE) 장비만 계약할 수 있습니다.")
        if role == "lessor" and eq.lessor_id != company_id:
            raise Forbidden("자사 보유 장비만 계약을 시작할 수 있습니다.")
        s = cls(code=cls._new_code(), equipment_id=eq.id, lessor_id=eq.lessor_id, created_by=role,
                lessee_id=company_id if role == "lessee" else "")
        s.terms = s._default_terms(eq)
        s.eligibility["inspection_ok"] = eq.inspection_valid()
        s.eligibility["insurance_ok"] = eq.insurance_valid()
        s.system("지금부터 장비 스마트 계약을 시작합니다. 초대 코드를 상대방에게 전달해 주세요.")
        eq.set_status("RESERVED").save()
        return s.save()

    @staticmethod
    def _new_code() -> str:
        used = {s.code for s in EquipCoSignSession.find(status="IN_PROGRESS")}
        while True:
            c = f"{secrets.randbelow(900000) + 100000}"
            if c not in used:
                return c

    @classmethod
    def by_code(cls, code: str) -> "EquipCoSignSession":
        s = cls.first(code=(code or "").strip(), status="IN_PROGRESS")
        if s is None:
            raise DomainError("유효한 초대 코드가 아닙니다.", hint="6자리 코드를 다시 확인하거나 상대방에게 새 코드를 요청해 주세요.", status_code=404, level="error")
        return s

    def join(self, role: str, company_id: str) -> "EquipCoSignSession":
        self._require_open()
        if role == "lessor":
            if company_id != self.lessor_id:
                raise Forbidden("이 장비의 보유 임대사 계정만 참가할 수 있습니다.")
        else:
            if self.lessee_id and self.lessee_id != company_id:
                raise Conflict("이미 다른 건설사가 참가한 계약방입니다.")
            if not self.lessee_id:
                self.lessee_id = company_id
                self.system(f"임차사 {LesseeCompany.must(company_id).company_name} 담당자가 연결되었습니다.")
        return self.save()

    def party_of(self, role: str, company_id: str) -> str:
        if role == "lessor" and company_id == self.lessor_id:
            return "lessor"
        if role == "lessee" and company_id == self.lessee_id:
            return "lessee"
        raise Forbidden("이 계약방의 당사자가 아닙니다.", hint="초대 코드로 먼저 참가해 주세요.")

    # ── 진행 상태 ──
    def step_done(self) -> List[bool]:
        e = self.eligibility
        elig = all(e.get(k) for k in ("registry_owner_ok", "lien_free", "inspection_ok", "insurance_ok")) and \
            (e.get("guarantee_ok") or not self._guarantee_required())
        disp = self.dispatch
        return [
            bool(self.lessor_id and self.lessee_id),
            elig and all(self.identity_ok.values()) and all(self.eligibility_confirmed.values()),
            all(k in disp["checklist"] for k in CHECK_ITEMS) and len(disp["photos"]) > 0 and all(self.dispatch_confirmed.values()),
            all(v == self.terms_revision for v in self.consents.values()),
            all(p in self.signatures for p in PARTIES),
            self.status == "COMPLETED",
        ]

    def current_step(self) -> int:
        done = self.step_done()
        for i, d in enumerate(done):
            if not d:
                return i
        return 5

    def _require_step(self, n: int) -> None:
        self._require_open()
        done = self.step_done()
        if not all(done[:n]):
            first = next(i for i, d in enumerate(done) if not d)
            raise Conflict(f"Step {first}({STEP_TITLES[first]})을(를) 먼저 완료해 주세요.",
                           hint="채팅창의 앱 카드 순서대로 진행합니다.")

    def _require_open(self) -> None:
        if self.status != "IN_PROGRESS":
            raise Conflict(f"이미 {'체결 완료' if self.status == 'COMPLETED' else '취소'}된 계약방입니다.")

    def _guarantee_required(self) -> bool:
        eq = Equipment.get(self.equipment_id)
        return bool(eq and eq.payment_guarantee_required)

    def _reset_from(self, step: int) -> None:
        if step <= 2:
            self.dispatch_confirmed = {"lessor": False, "lessee": False}
        if step <= 3:
            self.consents = {"lessor": -1, "lessee": -1}
        if self.signatures:
            self.signatures = {}
            self.integrity_hash = ""
            self.system("계약 내용이 변경되어 기존 전자서명이 무효화되었습니다. 다시 확인·서명해 주세요.")

    # ── Step 1 ──
    def confirm_identity(self, party: str) -> "EquipCoSignSession":
        self._require_step(1)
        self.identity_ok[party] = True
        self.system(f"{PARTY_KO[party]} 담당자·사업자 확인 [✓]")
        return self.save()

    def update_eligibility(self, party: str, data: Dict[str, Any]) -> "EquipCoSignSession":
        self._require_step(1)
        e = self.eligibility
        if party == "lessor":
            for k in ("registry_owner_ok", "lien_free"):
                if k in data:
                    e[k] = bool(data[k])
        if party == "lessee":
            for k in ("guarantee_no", "guarantee_issuer"):
                if k in data:
                    e[k] = str(data[k]).strip()[:60]
        if "guarantee_ok" in data:
            if data["guarantee_ok"] and not e.get("guarantee_no"):
                raise Mismatch("지급보증서 번호를 먼저 입력해야 확인할 수 있습니다.")
            e["guarantee_ok"] = bool(data["guarantee_ok"])
        if "ai_read" in data:
            e["ai_read"] = data["ai_read"]
        eq = Equipment.must(self.equipment_id)
        end = date.fromisoformat(self.terms.get("end_date") or date.today().isoformat())
        e["inspection_ok"] = eq.inspection_valid(max(date.today(), end))
        e["insurance_ok"] = eq.insurance_valid(max(date.today(), end))
        self.eligibility_confirmed = {"lessor": False, "lessee": False}
        return self.save()

    def confirm_eligibility(self, party: str) -> "EquipCoSignSession":
        self._require_step(1)
        e = self.eligibility
        missing = [label for k, label in (("registry_owner_ok", "등록원부 소유자 일치"), ("lien_free", "저당·압류 없음"),
                                          ("inspection_ok", "정기검사 유효(사용기간 종료일까지)"),
                                          ("insurance_ok", "의무보험 유효(사용기간 종료일까지)")) if not e.get(k)]
        if self._guarantee_required() and not e.get("guarantee_ok"):
            missing.append("대여대금 지급보증서 확인")
        if missing:
            raise Mismatch("적격·안전 확인이 끝나지 않은 항목이 있습니다.", hint=" · ".join(missing))
        self.eligibility_confirmed[party] = True
        self.system(f"{PARTY_KO[party]}가 건설기계 적격·보험·지급보증 확인을 승인했습니다.")
        return self.save()

    # ── Step 2 ──
    def update_dispatch(self, party: str, checklist: Optional[Dict[str, Any]] = None,
                        hour_meter: Optional[float] = None, memo: Optional[str] = None) -> "EquipCoSignSession":
        self._require_step(2)
        if checklist:
            for k, v in checklist.items():
                if k not in CHECK_ITEMS:
                    raise Mismatch(f"알 수 없는 점검 항목 '{k}'")
                self.dispatch["checklist"][k] = {"ok": bool((v or {}).get("ok")), "note": str((v or {}).get("note", ""))[:200], "by": party}
        if hour_meter is not None:
            if hour_meter < 0:
                raise Mismatch("가동시간계 값은 0 이상이어야 합니다.")
            self.dispatch["hour_meter"] = float(hour_meter)
        if memo is not None:
            self.dispatch["memo"] = memo[:1000]
        self._reset_from(2)
        return self.save()

    def add_dispatch_photo(self, party: str, data_url: str, label: str = "") -> Dict[str, Any]:
        self._require_step(2)
        if len(self.dispatch["photos"]) >= MAX_PHOTOS:
            raise Conflict(f"출고 전 사진은 최대 {MAX_PHOTOS}장까지 봉인할 수 있습니다.")
        raw, ext = decode_data_url(data_url)
        meta = store_image(raw, ext)
        if any(p["sha256"] == meta["sha256"] for p in self.dispatch["photos"]):
            raise Conflict("같은 사진이 이미 봉인되어 있습니다.")
        meta.update({"label": label[:40], "by": party})
        self.dispatch["photos"].append(meta)
        self._reset_from(2)
        self.system(f"출고 전 사진 봉인: {label or '사진'} · SHA-256 {meta['sha256'][:16]}…")
        self.save()
        return meta

    def confirm_dispatch(self, party: str) -> "EquipCoSignSession":
        self._require_step(2)
        miss = [k for k in CHECK_ITEMS if k not in self.dispatch["checklist"]]
        if miss:
            raise Mismatch("점검표 항목을 모두 기록해 주세요.", hint=" · ".join(miss))
        if not self.dispatch["photos"]:
            raise Mismatch("출고 전 사진을 1장 이상 봉인해 주세요.")
        self.dispatch_confirmed[party] = True
        self.system(f"{PARTY_KO[party]}가 출고 전 점검표·사진을 확인했습니다.")
        return self.save()

    # ── Step 3 ──
    def _default_terms(self, eq: Equipment) -> Dict[str, Any]:
        today = date.today()
        monthly = eq.rate_monthly > 0
        return {
            "billing_unit": "MONTHLY" if monthly else "DAILY",
            "unit_rate": eq.rate_monthly if monthly else eq.rate_daily,
            "vat_separate": True,
            "start_date": today.isoformat(), "end_date": (today + timedelta(days=30)).isoformat(),
            "std_hours_day": eq.std_hours_day, "std_hours_month": eq.std_hours_month,
            "overtime_rate_hr": eq.overtime_rate_hr, "cost_terms": dict(eq.cost_terms),
            "transport_fee": 0, "payment_due_days": eq.payment_due_days,
            "delay_interest_pct": DEFAULT_DELAY_INTEREST,
            "site_id": "", "site_name": "", "site_address": "", "prime_contractor": "",
            "custom_clauses": eq.custom_clauses,
        }

    TERM_KEYS: ClassVar[tuple] = ("billing_unit", "unit_rate", "vat_separate", "start_date", "end_date", "std_hours_day",
                                  "std_hours_month", "overtime_rate_hr", "cost_terms", "transport_fee", "payment_due_days",
                                  "delay_interest_pct", "site_id", "site_name", "site_address", "prime_contractor",
                                  "custom_clauses")

    def propose_terms(self, party: str, changes: Dict[str, Any]) -> "EquipCoSignSession":
        self._require_step(3)
        new = dict(self.terms)
        for k, v in changes.items():
            if k in self.TERM_KEYS:
                new[k] = v
        if new.get("site_id"):
            site = WorkSite.must(str(new["site_id"]))
            if site.lessee_id != self.lessee_id:
                raise Forbidden("임차사 소유 현장만 선택할 수 있습니다.")
            new.update(site_name=site.site_name, site_address=site.site_address, prime_contractor=site.prime_contractor)
        probe = EquipContract(**{k: new[k] for k in ("billing_unit", "start_date", "end_date", "payment_due_days")},
                              unit_rate=int(new.get("unit_rate") or 0), delay_interest_pct=float(new.get("delay_interest_pct") or 0))
        probe.validate_terms()
        eq = Equipment.must(self.equipment_id)
        end = date.fromisoformat(str(new["end_date"]))
        if not eq.inspection_valid(end) or not eq.insurance_valid(end):
            raise Mismatch("사용 종료일이 장비 정기검사 또는 의무보험 유효기간을 넘습니다.",
                           hint=f"정기검사 {eq.inspection_until} · 보험 {eq.insurance_info.get('valid_until', '')} 이내로 정해 주세요.")
        for k in ("unit_rate", "overtime_rate_hr", "transport_fee", "std_hours_day", "std_hours_month", "payment_due_days"):
            new[k] = int(new.get(k) or 0)
        new["delay_interest_pct"] = float(new.get("delay_interest_pct") or 0)
        if new == self.terms:
            return self
        changed = [k for k in self.TERM_KEYS if new.get(k) != self.terms.get(k)]
        self.terms = new
        self.terms_revision += 1
        self._reset_from(3)
        self.system(f"{PARTY_KO[party]}가 계약 조건을 제시했습니다 (변경: {', '.join(changed)}) · 개정 r{self.terms_revision}. 양측 재동의가 필요합니다.")
        return self.save()

    def consent(self, party: str, revision: int) -> "EquipCoSignSession":
        self._require_step(3)
        if revision != self.terms_revision:
            raise Conflict("확인하신 뒤 계약 조건이 변경되었습니다.", hint=f"최신 조건(r{self.terms_revision})을 다시 확인해 주세요.")
        if not (self.terms.get("site_id") or (self.terms.get("site_name") and self.terms.get("site_address"))):
            raise Mismatch("공사 현장(현장명·소재지)을 먼저 지정해 주세요.")
        self.consents[party] = revision
        self.system(f"{PARTY_KO[party]} 동의 [✓] (조건 r{revision})")
        return self.save()

    # ── Step 4 ──
    def seal_payload(self) -> Dict[str, Any]:
        eq = Equipment.must(self.equipment_id)
        return {
            "session": self.id, "equipment": {k: getattr(eq, k) for k in ("id", "equipment_type", "equipment_name", "reg_no", "model_spec", "inspection_until")},
            "lessor_id": self.lessor_id, "lessee_id": self.lessee_id, "eligibility": {k: v for k, v in self.eligibility.items() if k != "ai_read"},
            "dispatch": {"checklist": self.dispatch["checklist"], "hour_meter": self.dispatch["hour_meter"],
                         "photos": [p["sha256"] for p in self.dispatch["photos"]]},
            "terms": self.terms, "terms_revision": self.terms_revision,
            "general_terms": [t for t, _ in STANDARD_GENERAL_TERMS],
        }

    def sign(self, party: str, signer_name: str, image_data_url: str) -> "EquipCoSignSession":
        self._require_step(4)
        if not signer_name.strip():
            raise Mismatch("서명자 성명을 입력해 주세요.")
        raw, ext = decode_data_url(image_data_url)
        if len(raw) < 200:
            raise Mismatch("서명 이미지가 비어 있습니다.", hint="서명란에 직접 서명해 주세요.")
        meta = store_image(raw, ext, folder="signatures")
        self.signatures[party] = {"name": signer_name.strip()[:30], "image_sha256": meta["sha256"], "file": meta["file"],
                                  "signed_at": now_iso(), "agreed_text": "상기 내용에 동의합니다."}
        if all(p in self.signatures for p in PARTIES):
            body = {"payload": self.seal_payload(),
                    "signatures": {p: self.signatures[p]["image_sha256"] for p in PARTIES}}
            self.integrity_hash = _sha256(json.dumps(body, ensure_ascii=False, sort_keys=True, default=str).encode())
            self.system(f"양측 전자서명 완료 · 계약서 SHA-256 봉인 {self.integrity_hash[:20]}…")
        else:
            self.system(f"{PARTY_KO[party]} 전자서명 완료")
        return self.save()

    # ── Step 5 ──
    def confirm_delivery(self, party: str, hour_meter_start: Optional[float] = None, note: str = "") -> "EquipCoSignSession":
        self._require_step(5)
        self.delivery[party] = True
        if hour_meter_start is not None:
            self.delivery["hour_meter_start"] = float(hour_meter_start)
        if note:
            self.delivery["note"] = note[:300]
        self.system(f"{PARTY_KO[party]}가 장비 현장 인도(키·운행 개시)를 확인했습니다.")
        if self.delivery["lessor"] and self.delivery["lessee"]:
            self._finalize()
        return self.save()

    def _finalize(self) -> None:
        t = self.terms
        site_id = t.get("site_id") or ""
        if not site_id:
            site = WorkSite(lessee_id=self.lessee_id, site_name=t["site_name"], site_address=t["site_address"],
                            prime_contractor=t.get("prime_contractor", ""),
                            payment_guarantee_no=self.eligibility.get("guarantee_no", ""),
                            guarantee_issuer=self.eligibility.get("guarantee_issuer", "")).validate_fields().save()
            site_id = site.id
        terms_doc = standard_contract_document(self)
        c = EquipContract(
            lessor_id=self.lessor_id, lessee_id=self.lessee_id, site_id=site_id, equipment_id=self.equipment_id,
            session_id=self.id, billing_unit=t["billing_unit"], unit_rate=int(t["unit_rate"]), vat_separate=bool(t["vat_separate"]),
            start_date=t["start_date"], end_date=t["end_date"], std_hours_day=int(t["std_hours_day"]),
            std_hours_month=int(t["std_hours_month"]), overtime_rate_hr=int(t["overtime_rate_hr"]),
            cost_terms=dict(t.get("cost_terms") or {}), transport_fee=int(t.get("transport_fee") or 0),
            payment_due_days=int(t["payment_due_days"]), delay_interest_pct=float(t["delay_interest_pct"]),
            payment_guarantee_no=self.eligibility.get("guarantee_no", ""),
            dispatch_checklist=self.dispatch["checklist"], dispatch_hour_meter=float(self.dispatch["hour_meter"]),
            dispatch_photos=self.dispatch["photos"], standard_terms={"sections": terms_doc["sections"], "special": t.get("custom_clauses", "")},
            signatures=self.signatures, integrity_hash=self.integrity_hash, status="ACTIVE", delivered_at=now_iso(),
        ).validate_terms().save()
        Equipment.must(self.equipment_id).set_status("DEPLOYED").save()
        self.contract_id = c.id
        self.status = "COMPLETED"
        self.system("장비 현장 인도 & 계약 체결이 완료되었습니다. 임대사·임차사 다중 장비 임차료 장부에 즉시 추가되었습니다.")

    def cancel(self, party: str) -> "EquipCoSignSession":
        self._require_open()
        self.status = "CANCELLED"
        eq = Equipment.get(self.equipment_id)
        if eq and eq.status == "RESERVED":
            eq.set_status("AVAILABLE").save()
        self.system(f"{PARTY_KO[party]}가 계약방을 종료했습니다.")
        return self.save()

    # ── 채팅 ──
    def system(self, text: str) -> None:
        self.messages.append({"by": "system", "text": text, "at": now_iso()})

    def post(self, party: str, text: str) -> "EquipCoSignSession":
        text = (text or "").strip()
        if not text:
            raise Mismatch("메시지를 입력해 주세요.")
        self.messages.append({"by": party, "text": text[:1000], "at": now_iso()})
        self.messages = self.messages[-300:]
        return self.save()

    def view(self) -> Dict[str, Any]:
        d = self.model_dump(mode="json")
        eq = Equipment.get(self.equipment_id)
        lsr = LessorCompany.get(self.lessor_id)
        lse = LesseeCompany.get(self.lessee_id) if self.lessee_id else None
        d.update(step=self.current_step(), step_done=self.step_done(), step_titles=STEP_TITLES, check_items=list(CHECK_ITEMS),
                 equipment=eq.public_view() if eq else None, lessor_name=lsr.company_name if lsr else "",
                 lessee_name=lse.company_name if lse else "", guarantee_required=self._guarantee_required(),
                 max_photos=MAX_PHOTOS)
        return d


def standard_contract_document(s: EquipCoSignSession) -> Dict[str, Any]:
    """공정위 제10059호 기반 표준계약서 시트(4방향 스크롤 모달용 구조화 데이터)."""
    eq = Equipment.must(s.equipment_id)
    lsr = LessorCompany.get(s.lessor_id)
    lse = LesseeCompany.get(s.lessee_id) if s.lessee_id else None
    t = s.terms
    ct = t.get("cost_terms") or {}
    unit = "월대" if t.get("billing_unit") == "MONTHLY" else "일대"
    rows = [
        ("1. 목적물(장비)", [("건설기계명", eq.equipment_name), ("유형", eq.equipment_type), ("등록번호", eq.reg_no),
                          ("형식·규격", eq.model_spec), ("제작연식", str(eq.year_made or "")),
                          ("의무보험(공제)", f"{eq.insurance_info.get('provider', '')} (만료 {eq.insurance_info.get('valid_until', '')})"),
                          ("정기검사 유효기간", eq.inspection_until)]),
        ("2. 현장 및 당사자", [("공사 현장명", t.get("site_name", "")), ("현장 소재지", t.get("site_address", "")),
                           ("발주자(원수급인)", t.get("prime_contractor", "")),
                           ("임차인(건설업자)", f"{lse.company_name} / {lse.biz_no} / 대표 {lse.ceo_name}" if lse else "(미연결)"),
                           ("임대인(장비사업자)", f"{lsr.company_name} / {lsr.biz_no} / 대표 {lsr.ceo_name}" if lsr else "")]),
        ("3. 대여대금 지급보증", [("지급보증서 번호", s.eligibility.get("guarantee_no") or "(미입력)"),
                             ("발급기관", s.eligibility.get("guarantee_issuer", "")),
                             ("교부 확인", "확인" if s.eligibility.get("guarantee_ok") else "미확인")]),
        ("4. 사용기간 및 가동시간", [("사용기간", f"{t.get('start_date')} ~ {t.get('end_date')}"),
                               ("기준 가동시간", f"1일 {t.get('std_hours_day')}시간 / 월 {t.get('std_hours_month')}시간"),
                               ("초과 가동 할증", f"시간당 {int(t.get('overtime_rate_hr') or 0):,}원")]),
        ("5. 임대료 및 지급방법", [("청구 단위·단가", f"{unit} {int(t.get('unit_rate') or 0):,}원"),
                              ("부가가치세", "별도(10%)" if t.get("vat_separate") else "포함"),
                              ("지급 기한", f"1개월 초과 시 매월 종료일로부터, 1개월 이하 시 사용 종료일로부터 {t.get('payment_due_days')}일 이내"),
                              ("지연이자율", f"연 {t.get('delay_interest_pct')}%"),
                              ("운반(회송)비", f"{int(t.get('transport_fee') or 0):,}원 (첫 달 청구)")]),
        ("6. 부대비용 부담", [("조종사(기사)", "포함" if ct.get("operator_included") else "미포함"),
                          ("유류비", ct.get("fuel_payer", "")), ("운반비", ct.get("transport_payer", "")),
                          ("숙식비", ct.get("lodging_payer", ""))]),
        ("7. 안전관리·책임 및 분쟁해결", [("안전수칙", "현장 안전수칙 준수 · 기상악화 시 작업중지"),
                                  ("과실 책임", "각자 고의·과실 범위 내 배상"),
                                  ("분쟁 조정", "건설기계분쟁조정위원회 조정 후 관할 법원")]),
    ]
    sections = [{"title": title, "rows": [{"label": a, "value": b} for a, b in items]} for title, items in rows]
    return {"title": "건설기계 임대차 표준계약서 (공정거래위원회 표준약관 제10059호 기반)",
            "sections": sections,
            "general_terms": [{"no": i + 1, "title": a, "text": b} for i, (a, b) in enumerate(STANDARD_GENERAL_TERMS)],
            "special_terms": t.get("custom_clauses", ""), "terms_revision": s.terms_revision,
            "dispatch": {"checklist": s.dispatch["checklist"], "hour_meter": s.dispatch["hour_meter"],
                         "photos": s.dispatch["photos"]},
            "signatures": s.signatures, "integrity_hash": s.integrity_hash,
            "notice": "주택임대차 전용 절차(RTMS 신고·전입신고·확정일자·5% 상한·도어락)는 건설기계 임대차에 적용하지 않습니다."}

