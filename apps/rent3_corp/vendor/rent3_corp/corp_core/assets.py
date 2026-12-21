"""자산대장과 감가상각(정액법, 월할). 토지는 상각하지 않는다.

방식: 사용 개시월부터 월 단위로 센다. 누계상각액 = (취득가 − 잔존가) × 경과월수 ÷ 내용연수월수 를 원 단위로 반올림하고,
연도(결산기) 상각액은 '그 해 말 누계 − 전년 말 누계'로 구한다. 그래서 반올림 오차가 쌓이지 않고 마지막 달에 정확히 끝난다.
등록 시점의 규칙값(내용연수·방법·잔존가·첫 달 포함 여부)을 자산에 스냅샷으로 저장한다. 규칙 파일을 나중에 바꿔도 기존 자산은 바뀌지 않는다.
모든 규칙값은 임시 가정(needs_review)이다. 세무상 내용연수·상각 방법은 세무사 확인 전까지 참고용이다.
"""
import json
from fractions import Fraction
from typing import Any, Dict, List, Optional

from . import taxrules
from .billing import index_to_ym, parse_ym, ym_index
from .vat import round_money

DEPRECIABLE = {"BUILDING", "STRUCTURE", "EQUIPMENT"}
KINDS = DEPRECIABLE | {"LAND"}


def fy_end_idx(idx: int, fye_month: int) -> int:
    """월 인덱스가 속한 결산기의 마지막 월 인덱스."""
    y, m = (idx - 1) // 12, (idx - 1) % 12 + 1
    return ym_index(y if m <= fye_month else y + 1, fye_month)


def accumulated(cost: int, salvage: int, life_months: int, n: int, mode: str) -> int:
    n = max(0, min(n, life_months))
    return round_money(Fraction((cost - salvage) * n, life_months), mode)


def schedule(asset: Dict[str, Any], fye_month: int, up_to_fy: str) -> List[Dict[str, Any]]:
    """결산기별 상각표. up_to_fy 는 마지막 결산기의 'YYYY-MM'(결산월). 상각 대상이 아니면 빈 목록."""
    if asset["kind"] not in DEPRECIABLE:
        return []
    acq = parse_ym(asset["acquired_on"])
    last = parse_ym(up_to_fy)
    if not acq or not last:
        raise ValueError("취득일 또는 기준 결산월 형식이 올바르지 않습니다.")
    start = ym_index(*acq) + (0 if asset["first_month_included"] else 1)
    life_m = int(asset["life_years"]) * 12
    if life_m <= 0 or asset["cost"] < 0 or not 0 <= asset["salvage_value"] <= asset["cost"]:
        raise ValueError("내용연수·취득가·잔존가 값이 올바르지 않습니다.")
    disp = parse_ym(asset.get("disposed_on") or "")
    cap = life_m if not disp else max(0, min(life_m, ym_index(*disp) - start + 1))   # 처분한 달까지 상각

    def n_at(idx: int) -> int:                                  # idx 월 말까지 상각한 개월 수
        return max(0, min(idx - start + 1, cap))

    rows = []
    idx = fy_end_idx(start, fye_month)
    end = ym_index(*last)
    prev_acc = 0
    while idx <= end:
        acc = accumulated(asset["cost"], asset["salvage_value"], life_m, n_at(idx), asset["rounding"])
        rows.append({"fy_end": index_to_ym(idx), "months": n_at(idx) - n_at(idx - 12), "amount": acc - prev_acc,
                     "accumulated": acc, "book_value": asset["cost"] - acc})
        prev_acc = acc
        idx += 12
    return rows


def register_asset(store, entity_id: str, source_id: str, name: str, kind: str, acquired_on: str, cost: int, rules: List[Dict[str, Any]],
                   registered_on: str, life_years: Optional[int] = None, property_source_id: str = "", disposed_on: str = "") -> None:
    """자산 등록. 내용연수 등을 입력하지 않으면 등록일 기준 규칙값을 쓰고 그 값을 자산에 고정해 저장한다."""
    if kind not in KINDS:
        raise ValueError(f"알 수 없는 자산 구분: {kind}")
    if cost <= 0:
        raise ValueError("취득가는 0보다 커야 합니다.")
    life = life_years if life_years is not None else taxrules.value(rules, "building_useful_life_years", registered_on)
    salvage_ratio = taxrules.value(rules, "depreciation_salvage_ratio", registered_on)
    snap = {"method": taxrules.value(rules, "depreciation_method", registered_on),
            "rounding": taxrules.value(rules, "depreciation_rounding", registered_on),
            "first_month_included": taxrules.value(rules, "depreciation_first_month_included", registered_on),
            "registered_on": registered_on,
            "unreviewed": taxrules.unreviewed(rules, ["building_useful_life_years", "depreciation_method", "depreciation_rounding",
                                                      "depreciation_first_month_included", "depreciation_salvage_ratio"], registered_on)}
    store.upsert("assets", entity_id, source_id, {
        "property_source_id": property_source_id, "name": name, "kind": kind, "acquired_on": acquired_on, "cost": cost,
        "life_years": life if kind in DEPRECIABLE else 0, "method": snap["method"],
        "salvage_value": round_money(Fraction(cost) * Fraction(str(salvage_ratio)), snap["rounding"]) if kind in DEPRECIABLE else 0,
        "first_month_included": snap["first_month_included"], "disposed_on": disposed_on,
        "rules_snapshot": json.dumps(snap, ensure_ascii=False)})
    store.db.commit()


def _asset_dict(row: Any) -> Dict[str, Any]:
    d = dict(row)
    snap = json.loads(d.get("rules_snapshot") or "{}")
    d["first_month_included"] = bool(d["first_month_included"])
    d["rounding"] = snap.get("rounding", "half_up")
    return d


def generate_depreciation(store, entity_id: str, up_to_fy: str) -> Dict[str, int]:
    """저장소의 자산마다 up_to_fy 결산기까지 상각표를 만든다(멱등)."""
    fye = store.get_entity(entity_id)["fiscal_year_end_month"]
    counts = {"inserted": 0, "updated": 0, "unchanged": 0}
    for row in store.rows("assets", entity_id):
        a = _asset_dict(row)
        for r in schedule(a, fye, up_to_fy):
            res = store.upsert("depreciation", entity_id, f"{a['source_id']}:{r['fy_end']}", {"asset_source_id": a["source_id"], **r})
            counts[res] += 1
    store.db.commit()
    return counts


def ledger(store, entity_id: str, up_to_fy: str) -> List[Dict[str, Any]]:
    """자산대장 한 줄씩: 자산 정보 + 결산기별 상각표."""
    fye = store.get_entity(entity_id)["fiscal_year_end_month"]
    out = []
    for row in store.rows("assets", entity_id):
        a = _asset_dict(row)
        a["schedule"] = schedule(a, fye, up_to_fy)
        out.append(a)
    return out
