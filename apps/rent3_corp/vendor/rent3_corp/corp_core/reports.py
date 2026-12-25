"""월 마감 보고: 입금 CSV 매칭 제안, 미수금 연령, 손익, 공실, 세무사 전달 zip.
원칙: 매칭은 '제안'만 하고 수납을 자동 기록하지 않는다. 참고용 숫자이며 세무 신고 자료가 아니다."""
import csv
import hashlib
import io
import json
import re
import zipfile
from datetime import date
from fractions import Fraction
from typing import Any, Dict, Iterable, List, Optional

from . import assets, audit, billing, taxrules, vat
from .expenses import account_of, load_account_map

HEADER_ALIASES = {
    "date": ["거래일시", "거래일자", "거래일", "일자", "date"],
    "amount": ["입금액", "입금", "입금금액", "amount", "deposit"],
    "depositor": ["입금자", "입금자명", "보낸분", "보낸사람", "기재내용", "내용", "적요", "받는분", "거래기록사항", "depositor"],
    "memo": ["메모", "비고", "memo"],
}


def decode_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp949"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("CSV 인코딩을 알 수 없습니다(UTF-8·CP949 만 지원).")


def _num(s: str) -> int:
    t = re.sub(r"[,\s원]", "", s or "")
    return int(t) if re.fullmatch(r"-?\d+", t) else 0


def parse_bank_csv(text: str, mapping: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """은행 CSV → 입금 목록. mapping({date,amount,depositor} → 열 이름)으로 열을 직접 지정할 수 있다.
    은행마다 형식이 달라 열 이름을 못 찾으면 추측하지 않고 오류를 낸다. 입금액 0 이하(출금)는 제외한다."""
    rows = list(csv.reader(io.StringIO(text)))
    # 머리글 행 찾기: 별칭이 가장 많이 들어 있는 행
    best, hi = 0, None
    for i, r in enumerate(rows[:30]):
        score = sum(1 for k in ("date", "amount", "depositor") if any(c.strip() in HEADER_ALIASES[k] for c in r))
        if score > best:
            best, hi = score, i
    if hi is None or best < 3 and not mapping:
        raise ValueError("머리글(거래일·입금액·입금자)을 찾지 못했습니다. mapping 으로 열 이름을 지정하세요.")
    head = [c.strip() for c in rows[hi]]
    def col(k):
        if mapping and k in mapping:
            if mapping[k] not in head: raise ValueError(f"열 '{mapping[k]}' 없음")
            return head.index(mapping[k])
        for i, c in enumerate(head):
            if c in HEADER_ALIASES[k]: return i
        return None
    ci = {k: col(k) for k in ("date", "amount", "depositor", "memo")}
    if None in (ci["date"], ci["amount"], ci["depositor"]):
        raise ValueError("필수 열(거래일·입금액·입금자)을 찾지 못했습니다.")
    out, skipped = [], 0
    for n, r in enumerate(rows[hi + 1:], start=hi + 2):
        if not any(c.strip() for c in r):
            continue
        amt = _num(r[ci["amount"]]) if ci["amount"] < len(r) else 0
        d = re.search(r"(\d{4})[-./](\d{1,2})[-./](\d{1,2})", r[ci["date"]]) if ci["date"] < len(r) else None
        if amt <= 0 or not d:
            skipped += 1
            continue
        out.append({"line": n, "date": f"{int(d[1]):04d}-{int(d[2]):02d}-{int(d[3]):02d}", "amount": amt,
                    "depositor": r[ci["depositor"]].strip() if ci["depositor"] < len(r) else "",
                    "memo": r[ci["memo"]].strip() if ci["memo"] is not None and ci["memo"] < len(r) else ""})
    return {"deposits": out, "skipped": skipped}


def _norm(s: str) -> str:
    return re.sub(r"[\s\(\)\(주\)주식회사㈜]", "", s or "").lower()


def match_deposits(deposits: List[Dict[str, Any]], store, entity_id: str, as_of: date, rules) -> List[Dict[str, Any]]:
    """입금 → 계약·월 매칭 제안. 상태: MATCHED(이름+금액 일치, 후보 1개) / CANDIDATE / UNMATCHED / DUPLICATE_IN_FILE / ALREADY_RECORDED."""
    up_to = as_of.strftime("%Y-%m")
    ledgers = billing.iter_ledgers(store, entity_id, up_to, as_of, rules)
    recorded_keys = {(p["paid_date"], p["total_amount"]) for _, _, ps in ledgers for p in ps}
    seen, out = set(), []
    for d in deposits:
        key = (d["date"], d["amount"], _norm(d["depositor"]))
        res = {**d, "status": "UNMATCHED", "candidates": []}
        if key in seen:
            res["status"] = "DUPLICATE_IN_FILE"; out.append(res); continue
        seen.add(key)
        if (d["date"], d["amount"]) in recorded_keys:
            res["status"] = "ALREADY_RECORDED"; out.append(res); continue
        cands = []
        for c, led, _ in ledgers:
            names = {_norm(c.get("tenant_name")), _norm(c.get("tenant_company"))} - {""}
            name_ok = _norm(d["depositor"]) in names or any(n and n in _norm(d["depositor"]) for n in names)
            for m in led["months"]:
                if m["unpaid"] > 0 and (name_ok or m["unpaid"] == d["amount"]):
                    amt_ok = d["amount"] in (m["unpaid"], m["due"])
                    cands.append({"contract_id": c["contract_id"], "unit_no": c.get("unit_no"), "ym": m["ym"], "unpaid": m["unpaid"],
                                  "name_match": name_ok, "amount_match": amt_ok, "score": 2 * name_ok + amt_ok})
        cands.sort(key=lambda x: (-x["score"], x["ym"]))
        res["candidates"] = cands[:5]
        top = [x for x in cands if x["score"] == (cands[0]["score"] if cands else -1)]
        if cands and cands[0]["score"] == 3 and len({x["contract_id"] for x in top}) == 1:
            res["status"] = "MATCHED"; res["suggest"] = top[0]       # 가장 오래된 달 (정렬상)
        elif cands:
            res["status"] = "CANDIDATE"
        out.append(res)
    return out


def aging(store, entity_id: str, as_of: date, rules) -> Dict[str, Any]:
    """미수금 연령(연체 일수 기준 구간). 수납 기록이 한 건도 없는 계약은 합계에서 빼 따로 표시한다(기록 누락 가능성)."""
    buckets = {"0 (납기 전)": 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0}
    rows, no_rec = [], []
    up_to = as_of.strftime("%Y-%m")
    for c, led, _ in billing.iter_ledgers(store, entity_id, up_to, as_of, rules):
        if led["no_payment_records"]:
            no_rec.append({"contract_id": c["contract_id"], "unit_no": c.get("unit_no"), "would_be_unpaid": led["total_unpaid"]})
            continue
        for m in led["months"]:
            if m["unpaid"] <= 0:
                continue
            dd = billing.due_date(c, m["ym"])
            days = (as_of - dd).days if dd else 0
            b = "0 (납기 전)" if days <= 0 else "1-30" if days <= 30 else "31-60" if days <= 60 else "61-90" if days <= 90 else "90+"
            buckets[b] += m["unpaid"]
            rows.append({"contract_id": c["contract_id"], "unit_no": c.get("unit_no"), "ym": m["ym"], "unpaid": m["unpaid"], "days_overdue": max(days, 0), "bucket": b})
    return {"as_of": as_of.isoformat(), "buckets": buckets, "total": sum(buckets.values()), "rows": rows, "excluded_no_payment_records": no_rec}


def pnl(store, entity_id: str, start_ym: str, end_ym: str, rules) -> Dict[str, Any]:
    """기간 손익(발생주의 근사): 임대수익(공급가·VAT 제외) − 비용(계정과목별) − 감가상각. 이자비용·법인세 등은 미포함."""
    amap = load_account_map()
    rev_rent = rev_maint = 0
    billed = [dict(c) for c in store.rows("charges", entity_id) if start_ym <= c["ym"] <= end_ym and c["rule_state"] == "BILLABLE"]
    for c in _split_included_vat(store, entity_id, billed, rules):
        rev_rent += c["rent"]; rev_maint += c["maintenance"]
    exp: Dict[str, int] = {}
    review = set()
    for x in store.rows("expenses", entity_id):
        if x["reference_only"] or not (start_ym <= x["expense_date"][:7] <= end_ym):
            continue
        a = account_of(x["category"], amap)
        exp[a["name"]] = exp.get(a["name"], 0) + x["amount"]
        if a["review"]: review.add(a["name"])
    if store.rows("assets", entity_id):
        assets.generate_depreciation(store, entity_id, f"{end_ym[:4]}-12")
    dep = sum(d["amount"] for d in store.rows("depreciation", entity_id) if start_ym <= d["fy_end"] <= end_ym)
    other_rev = 0
    if store.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='other_revenues'").fetchone():
        row_or = store.db.execute(
            "SELECT COALESCE(SUM(supply_amount), 0) s FROM other_revenues WHERE entity_id=? AND substr(revenue_date,1,7)>=? AND substr(revenue_date,1,7)<=?",
            (entity_id, start_ym, end_ym),
        ).fetchone()
        other_rev = int(row_or["s"] or 0) if row_or else 0
    revenue = rev_rent + rev_maint + other_rev
    total_exp = sum(exp.values()) + dep
    rev_dict = {"임대료": rev_rent, "관리비": rev_maint, "임대 외 매출": other_rev, "계": revenue}
    return {"period": [start_ym, end_ym], "revenue": rev_dict,
            "expenses": exp, "depreciation": dep, "total_expenses": total_exp, "operating_profit": revenue - total_exp,
            "needs_review_accounts": sorted(review),
            "notes": ["비용은 지출 입력 금액 기준(부가세 포함 여부는 증빙에 따름)", "감가상각은 결산기말이 기간에 속한 연도분만 포함",
                      "법인세·간주임대료 미포함", "임대수익은 청구 기준, 임대 외 매출은 공급가액 기준"]}


def vacancy(store, entity_id: str, as_of: date) -> Dict[str, Any]:
    """공실: 계약 기록으로 알려진 호실 중 as_of 에 유효한 계약이 없는 곳. 호실 목록은 계약에서만 알 수 있어, 한 번도 계약이 없던 호실은 보이지 않는다."""
    iso = as_of.isoformat()
    units: Dict[tuple, List[Any]] = {}
    for r in store.rows("contracts", entity_id):
        if not billing.is_billable_contract(dict(r)):
            continue
        units.setdefault((r["building_source_id"], r["unit_no"]), []).append(r)
    occupied, vacant = [], []
    for (b, u), cs in sorted(units.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
        active = [c for c in cs if (c["start_date"] or "") <= iso and iso <= ((c["moved_out_date"] or c["end_date"]) or "9999-12-31")]
        if active:
            occupied.append({"building": b, "unit": u, "contract_id": active[0]["source_id"]})
        else:
            last = max(((c["moved_out_date"] or c["end_date"] or "") for c in cs))
            vacant.append({"building": b, "unit": u, "last_end": last})
    return {"as_of": iso, "occupied": occupied, "vacant": vacant, "rate": (len(occupied) / (len(occupied) + len(vacant))) if units else None,
            "note": "계약 기록에 나타난 호실만 집계"}


def _csv(rows: List[Dict[str, Any]], cols: List[str]) -> str:
    b = io.StringIO(); w = csv.writer(b); w.writerow(cols)
    for r in rows:
        w.writerow([r[c] for c in cols])
    return b.getvalue()



def _split_included_vat(store, entity_id: str, charges, rules):
    """'부가세 포함' 계약의 청구는 부가세가 0 으로 저장돼 있다. 집계용으로만 금액에서 부가세를 떼어 낸다."""
    included = {c["source_id"] for c in store.rows("contracts", entity_id) if c["vat_target"] and not c["vat_separate"]}
    out = []
    for c in charges:
        if c["contract_source_id"] in included and not c["vat"]:
            on = c["ym"] + "-28"
            rate = taxrules.value(rules, "vat_rate", on)
            total = c["rent"] + c["maintenance"]
            down, up = vat.vat_inclusive(total, rate, "floor"), vat.vat_inclusive(total, rate, "ceil")
            tax = down if down == up else vat.vat_inclusive(total, rate, taxrules.value(rules, "vat_rounding", on))
            rent = max(0, c["rent"] - tax)
            c = {**c, "vat": tax, "rent": rent, "maintenance": total - tax - rent}
        out.append(c)
    return out


def accountant_package(store, entity_id: str, start_ym: str, end_ym: str, as_of: date, rules, path: str, actor: str = "system", at: str = "") -> Dict[str, Any]:
    """세무사 전달용 zip: 청구·수납·지출·감가상각 CSV, 부가세 초안, 손익, 연령, 설명서, 파일별 SHA-256 목록. 생성 사실은 감사 로그에 남긴다."""
    ent = store.get_entity(entity_id)
    charges = [dict(c) for c in store.rows("charges", entity_id) if start_ym <= c["ym"] <= end_ym]
    pays = [dict(p) for p in store.rows("payments", entity_id) if start_ym <= (p["billing_month"] or "")[:7] <= end_ym]
    exps = [dict(x) for x in store.rows("expenses", entity_id) if start_ym <= x["expense_date"][:7] <= end_ym]
    if store.rows("assets", entity_id):
        assets.generate_depreciation(store, entity_id, f"{end_ym[:4]}-12")
    asset_info = {a["source_id"]: dict(a) for a in store.rows("assets", entity_id)}
    deps = [
        {
            **dict(d),
            "asset_name": (asset_info.get(d["asset_source_id"]) or {}).get("name", ""),
            "kind": (asset_info.get(d["asset_source_id"]) or {}).get("kind", ""),
        }
        for d in store.rows("depreciation", entity_id)
        if start_ym[:4] <= str(d["fy_end"])[:4] <= end_ym[:4]
    ]
    split_charges = _split_included_vat(store, entity_id, charges, rules)
    ratio = vat.taxable_ratio_from_charges(split_charges, start_ym, end_ym)
    vs = vat.period_summary(
        split_charges,
        [{**x, "date": x["expense_date"], "vat_deductible": None if x["vat_deductible"] is None else bool(x["vat_deductible"]),
          "reference_only": bool(x["reference_only"])} for x in exps],
        start_ym, end_ym, rules, taxable_ratio=ratio,
    )
    files: Dict[str, bytes] = {}
    def put(name, text): files[name] = ("\ufeff" + text).encode("utf-8")
    put("01_청구.csv", _csv(charges, ["contract_source_id", "ym", "rent", "maintenance", "vat", "due", "rule_state", "due_date"]))
    put("02_수납.csv", _csv(pays, ["contract_source_id", "unit_no", "billing_month", "paid_date", "rent_amount", "maintenance_amount", "vat_amount", "total_amount", "kind"]))
    put("03_지출.csv", _csv(exps, ["expense_date", "building_source_id", "unit_no", "category", "title", "amount", "vendor", "evidence_type", "reference_only"]))
    put("04_감가상각.csv", _csv(deps, ["asset_source_id", "asset_name", "kind", "fy_end", "months", "amount", "accumulated", "book_value"]))
    files["05_부가세_초안.json"] = json.dumps(vs, ensure_ascii=False, indent=2).encode()
    files["06_손익.json"] = json.dumps(pnl(store, entity_id, start_ym, end_ym, rules), ensure_ascii=False, indent=2).encode()
    files["07_미수금연령.json"] = json.dumps(aging(store, entity_id, as_of, rules), ensure_ascii=False, indent=2).encode()
    readme = (f"{ent['name']} 세무사 전달 자료 ({start_ym} ~ {end_ym}, 기준일 {as_of})\n\n"
              "이 자료는 앱이 계산한 참고용 초안이며 신고서가 아닙니다.\n"
              f"미검토 가정: {', '.join(vs['assumptions_unreviewed']) or '없음'}\n"
              f"미구현: {', '.join(vs['not_implemented'])}\n"
              "수납 기록이 없는 계약은 미수금 연령에서 제외하고 따로 표시했습니다(기록 누락 가능성).\n")
    files["00_설명서.txt"] = readme.encode("utf-8")
    manifest = {n: hashlib.sha256(b).hexdigest() for n, b in sorted(files.items())}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for n, b in sorted(files.items()):
            z.writestr(n, b)
        z.writestr("MANIFEST_sha256.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    audit.append(store, entity_id, at or as_of.isoformat(), actor, "DOWNLOAD_ACCOUNTANT_PACKAGE", path, None, {"files": len(files), "period": [start_ym, end_ym]})
    return {"path": path, "files": sorted(files), "manifest": manifest}
