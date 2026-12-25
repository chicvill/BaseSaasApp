"""Rent3 JSON 데이터 풀을 읽는 읽기 전용 어댑터.

파일 형식(실제 파일에서 확인): {"pool","collection","revision","updated_at","count","items":[...]}
- Rent3 코드는 import하지 않는다(core.* 의존). 파일만 읽는다. 원본을 쓰지 않는다.
- 값이 비어 있거나 키가 없으면 Rent3 모델의 기본값을 적용한다(저장 파일에는 기본값 키가 빠져 있을 수 있다).
- 이상한 데이터는 버리지 않고 data_quality() 에 모아 보여 준다.
"""
import json
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

_SKIP_CONTRACT = {"LISTING_DRAFT", "CANCELLED"}
_DATE_RE = re.compile(r"(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})")


def _iso(value: Any) -> str:
    """'2026.7.1' 같은 값도 'YYYY-MM-DD' 로. 해석 못 하면 ''."""
    m = _DATE_RE.search(str(value or ""))
    if not m:
        return ""
    y, mo, d = (int(x) for x in m.groups())
    return f"{y:04d}-{mo:02d}-{d:02d}" if 1 <= mo <= 12 and 1 <= d <= 31 else ""


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _is_carryover(r: Dict[str, Any]) -> bool:
    """Rent3 TaxSummaryMixin.is_carryover_payment 와 같은 3중 판별: 플래그 / 멱등키 끝 ':carry' / 문자 원문 표식."""
    return bool(r.get("is_carryover")) or str(r.get("idempotency_key") or "").endswith(":carry") \
        or "장부 이전 입금 합산" in str(r.get("raw_sms") or "")


class Rent3JsonSource:
    """ContractSource / PaymentSource / ExpenseSource 를 한 객체로 구현한다."""

    def __init__(self, pool_dir: str, branch: str = "main"):
        self.pool_dir = Path(pool_dir)
        self.branch = branch
        self._issues: List[Dict[str, Any]] = []
        self._meta: Dict[str, Dict[str, Any]] = {}
        self._cache: Dict[str, List[Dict[str, Any]]] = {}

    # ---- 파일 읽기 (컬렉션당 1회 캐시: 중복 디스크 I/O 및 중복 이슈 방지) ----
    def _items(self, collection: str) -> List[Dict[str, Any]]:
        if collection in self._cache:
            return self._cache[collection]
        path = self.pool_dir / f"{collection}.json"
        if not path.exists():
            self._issues.append({"kind": "missing_file", "collection": collection})
            self._cache[collection] = []
            return []
        doc = json.loads(path.read_text(encoding="utf-8"))
        self._meta[collection] = {k: v for k, v in doc.items() if k != "items"}
        rows = doc.get("items", [])
        if doc.get("count") is not None and doc["count"] != len(rows):
            self._issues.append({"kind": "count_mismatch", "collection": collection,
                                 "declared": doc["count"], "actual": len(rows)})
        filtered = [r for r in rows if r.get("branch", "main") == self.branch]
        self._cache[collection] = filtered
        return filtered

    @staticmethod
    def _clean_room(v: Any) -> str:
        return re.sub(r"\s+", "", str(v or "")).rstrip("호")

    def included_rooms(self) -> Optional[set]:
        """건물 설정의 income_tax_rooms(법인세·종소세 신고 대상 호실) 목록. 비어 있으면 None(전체 호실)."""
        rooms: set = set()
        for b in self._items("buildings"):
            raw = b.get("income_tax_rooms") or []
            if isinstance(raw, str):
                raw = [x for x in re.split(r"[,;\n]+", raw) if x.strip()]
            for tok in raw:
                t = self._clean_room(tok)
                if t:
                    rooms.add(t)
        return rooms or None

    def _room_ok(self, room_no: Any) -> bool:
        inc = self.included_rooms()
        if inc is None:
            return True
        return self._clean_room(room_no) in inc

    def _room_no_map(self) -> Dict[str, str]:
        """rooms.json 이 있으면 id_room -> room_no 매핑(없으면 빈 dict, missing_file 이슈는 내지 않음)."""
        if not (self.pool_dir / "rooms.json").exists():
            return {}
        return {str(r["id"]): str(r.get("room_no") or r["id"]) for r in self._items("rooms") if r.get("id")}

    def snapshot_date(self) -> str:
        """백업/내보내기 시점(payments.json 의 updated_at 날짜). 이보다 뒤 날짜의 수납은 미래 날짜다."""
        self._items("payments")
        return _iso(self._meta.get("payments", {}).get("updated_at", ""))

    # ---- 포트 구현 ----
    def buildings(self, entity_id: str) -> Iterable[Dict[str, Any]]:
        for r in self._items("buildings"):
            yield {"building_id": r["id"], "name": r.get("building_name", ""), "address": r.get("address", ""),
                   "valuation": _int(r.get("property_value")), "is_multifamily": bool(r.get("is_multifamily", False))}

    def contracts(self, entity_id: str, as_of: str) -> Iterable[Dict[str, Any]]:
        for r in self._items("contracts"):
            if not self._room_ok(r.get("room_no")):
                continue
            status = r.get("status", "ACTIVE")
            if status in _SKIP_CONTRACT:
                continue
            start = _iso(r.get("move_in_date"))
            if not start:
                self._issues.append({"kind": "bad_date", "contract_id": r.get("id"), "field": "move_in_date"})
                continue
            out = _iso(r.get("move_out_date"))
            if start > as_of or (out and out < as_of):
                continue
            yield self._contract_row(r, start, out, status)

    def closed_contracts(self, entity_id: str, as_of: str) -> Iterable[Dict[str, Any]]:
        """contracts() 가 내보내지 않는 끝난·취소된 계약. 이미 가져온 계약의 퇴실·취소를 반영하는 데만 쓴다."""
        for r in self._items("contracts"):
            if not self._room_ok(r.get("room_no")):
                continue
            status = r.get("status", "ACTIVE")
            start, out = _iso(r.get("move_in_date")), _iso(r.get("move_out_date"))
            if status in _SKIP_CONTRACT or (start and out and out < as_of):
                yield self._contract_row(r, start, out, status)

    @staticmethod
    def _contract_row(r: Dict[str, Any], start: str, out: str, status: str) -> Dict[str, Any]:
        return {
            "contract_id": r["id"], "building_id": r.get("id_building", ""), "unit_no": r.get("room_no", ""),
            "tenant_name": r.get("tenant_name", ""), "tenant_biz_no": r.get("tenant_business_number", ""),
            "tenant_company": r.get("tenant_company_name", ""), "tenant_ceo": r.get("tenant_ceo_name", ""),
            "tenant_email": r.get("tenant_email", ""),
            "lease_type": r.get("lease_type", "월세"), "pay_timing": r.get("pay_timing", "후불"),
            "start_date": start, "end_date": _iso(r.get("expiry_date")), "moved_out_date": out,
            "deposit": _int(r.get("deposit")), "monthly_rent": _int(r.get("monthly_rent")),
            "maintenance_fee": _int(r.get("maintenance_fee")),
            "vat_target": bool(r.get("vat_target", False)), "vat_separate": bool(r.get("vat_separate", True)),
            "status": status,
        }

    def voided_payment_ids(self, entity_id: str) -> List[str]:
        """Rent3 에서 취소(VOIDED)한 수납 ID. 취소는 기간과 상관없이 전부 돌려준다."""
        return [r["id"] for r in self._items("payments") if r.get("status") == "VOIDED" and r.get("id")]

    def payments(self, entity_id: str, start: str, end: str) -> Iterable[Dict[str, Any]]:
        for r in self._items("payments"):
            if not self._room_ok(r.get("room_no")):
                continue
            if r.get("status", "ACTIVE") == "VOIDED":
                continue
            paid = _iso(r.get("paid_date"))
            if not paid:
                self._issues.append({"kind": "bad_date", "payment_id": r.get("id"), "field": "paid_date"})
                continue
            bm = str(r.get("billing_month", ""))[:7]
            # 입금일이 기간 안이거나 귀속월(billing_month)이 기간 안이면 가져온다. 귀속 기준(원장·세무사 패키지)과 맞추기 위함.
            if not ((start <= paid <= end) or (bm and start[:7] <= bm <= end[:7])):
                continue
            yield {
                "payment_id": r["id"], "contract_id": r.get("id_contract", ""), "building_id": r.get("id_building", ""),
                "unit_no": r.get("room_no", ""), "billing_month": str(r.get("billing_month", ""))[:7],
                "paid_date": paid, "rent_amount": _int(r.get("rent_amount")),
                "maintenance_amount": _int(r.get("maintenance_amount")), "vat_amount": _int(r.get("vat_amount")),
                "total_amount": _int(r.get("total_amount")), "kind": r.get("payment_kind", "MONTHLY_RENT"),
                "is_carryover": _is_carryover(r), "cash_receipt_no": r.get("cash_receipt_no", ""),
            }

    def expenses(self, entity_id: str, start: str, end: str) -> Iterable[Dict[str, Any]]:
        room_map = self._room_no_map()
        for r in self._items("outlays"):
            d = _iso(r.get("expense_date"))
            if not d or not (start <= d <= end):
                continue
            raw_room = str(r.get("id_room") or "")
            yield {
                "expense_id": r["id"], "building_id": r.get("id_building", ""),
                "unit_no": room_map.get(raw_room, raw_room),
                "date": d, "category": r.get("category", "other"), "title": r.get("title", ""),
                "amount": _int(r.get("amount")), "vendor": r.get("vendor", ""),
                "vendor_tax_type": r.get("vendor_tax_type", "GENERAL"),
                "evidence_type": r.get("evidence_type", "TAX_INVOICE"),
                "usage_scope": r.get("usage_scope", "COMMON"),
                "vat_deductible": r.get("vat_deductible"), "reference_only": bool(r.get("reference_only", False)),
            }

    def expense_ids(self, entity_id: str) -> Optional[List[str]]:
        """원본에 지금 있는 지출 ID 전부(기간과 상관없이). 파일이 없으면 None(사라진 것으로 판단하지 않는다)."""
        if not (self.pool_dir / "outlays.json").exists():
            return None
        return [r["id"] for r in self._items("outlays") if r.get("id")]

    def contract_ids(self, entity_id: str) -> Optional[List[str]]:
        """원본에 지금 있는 계약 ID 전부(신고 대상 호실 기준). 파일이 없으면 None."""
        if not (self.pool_dir / "contracts.json").exists():
            return None
        return [r["id"] for r in self._items("contracts") if r.get("id") and self._room_ok(r.get("room_no"))]

    # ---- 데이터 품질 ----
    def data_quality(self, as_of: str = "9999-12-31") -> List[Dict[str, Any]]:
        """읽은 데이터의 이상 징후 목록. 호출 전에 contracts/payments 를 한 번 읽을 필요는 없다."""
        issues = list(self._issues)
        contracts = [c for c in self._items("contracts") if self._room_ok(c.get("room_no"))]
        pays = [p for p in self._items("payments") if p.get("status", "ACTIVE") != "VOIDED" and self._room_ok(p.get("room_no"))]
        ids = {c["id"] for c in contracts}
        paid_ids = {p.get("id_contract") for p in pays}
        snap = self.snapshot_date()
        for cid in sorted({p.get("id_contract", "") for p in pays} - ids):
            n = sum(1 for p in pays if p.get("id_contract") == cid)
            issues.append({"kind": "orphan_payments", "contract_id": cid, "count": n,
                           "hint": "수납은 있는데 계약 레코드가 없다(전임차인 계약이 정리된 경우 등)"})
        for c in contracts:
            if c["id"] not in paid_ids and c.get("status", "ACTIVE") == "ACTIVE":
                issues.append({"kind": "contract_without_payments", "contract_id": c["id"], "unit_no": c.get("room_no", "")})
        for p in pays:
            if snap and _iso(p.get("paid_date")) > snap:
                issues.append({"kind": "future_dated_payment", "payment_id": p["id"], "paid_date": _iso(p.get("paid_date")), "snapshot": snap})
            parts = _int(p.get("rent_amount")) + _int(p.get("maintenance_amount")) + _int(p.get("vat_amount"))
            if parts != _int(p.get("total_amount")):
                issues.append({"kind": "total_mismatch", "payment_id": p["id"]})
        defaulted = sum(1 for o in self._items("outlays") if "evidence_type" not in o or "usage_scope" not in o)
        if defaulted:
            issues.append({"kind": "outlay_fields_defaulted", "count": defaulted,
                           "hint": "증빙·거래처 과세유형·사용구분이 없어 기본값(세금계산서·일반과세·공통)을 적용했다. 실제 증빙과 다를 수 있다"})
        return issues
