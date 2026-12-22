"""홈택스 일괄발급 엑셀 출력.

실제 양식(국세청 '세금계산서등록양식(일반)', 템플릿 config/hometax_template.xlsx)의 시트를 그대로 열어 7행부터 값만 채운다.
양식을 새로 만들지 않는다: 안내 행·병합·서식이 달라지면 업로드 오류가 날 수 있다고 양식 안내문이 경고하기 때문이다.
템플릿 헤더가 config/hometax_columns.json 과 한 글자라도 다르면(양식이 바뀐 경우) 출력을 거부한다.
모든 칸은 텍스트로 쓴다(양식의 '올바른 예시'가 금액까지 텍스트 형식이다).

hometax_columns.json: form_version, template, sheet, header_row, first_data_row, batch_size, columns[{letter, header, field, format, required, max_bytes}]
템플릿이 없는 단순 모드(시험용): preamble + 헤더 한 줄 + 데이터.
"""
import json
import shutil
from pathlib import Path
from typing import Any, Dict, Iterable, List

from openpyxl import Workbook, load_workbook

FIELDS = {
    "doc_type", "write_date", "supplier_biz_no", "supplier_name", "supplier_ceo", "supplier_address", "supplier_biz_type",
    "supplier_biz_item", "supplier_email", "buyer_biz_no", "buyer_name", "buyer_ceo", "buyer_email", "supply_amount", "tax_amount",
    "item1_day", "item1_name", "item1_supply", "item1_tax", "item2_day", "item2_name", "item2_supply", "item2_tax",
    "receipt_kind", "remark", "blank",
}
FORMATS = {"text", "digits", "int", "date_yyyymmdd", "date_iso"}
CONFIG_DIR = Path(__file__).resolve().parents[2] / "config"
DEFAULT_PATH = CONFIG_DIR / "hometax_columns.json"


class FormNotConfigured(Exception):
    def __init__(self, problems: List[str]):
        super().__init__("홈택스 양식 설정이 완성되지 않았습니다: " + "; ".join(problems))
        self.problems = problems


def _kbytes(s: str) -> int:
    return sum(2 if ord(ch) > 127 else 1 for ch in s or "")


def load_form(path: Path = DEFAULT_PATH) -> Dict[str, Any]:
    path = Path(path)
    form = json.loads(path.read_text(encoding="utf-8"))
    problems = []
    if not form.get("form_version"):
        problems.append("form_version 이 비어 있음")
    if not isinstance(form.get("batch_size"), int) or form["batch_size"] <= 0:
        problems.append("batch_size(한 파일 최대 건수)가 없음")
    cols = form.get("columns") or []
    if not cols:
        problems.append("columns 가 비어 있음 — 홈택스 양식의 열을 채워야 함")
    for i, c in enumerate(cols):
        if not c.get("header"):
            problems.append(f"columns[{i}].header 없음")
        if c.get("field") not in FIELDS:
            problems.append(f"columns[{i}].field 알 수 없음: {c.get('field')}")
        if c.get("format", "text") not in FORMATS:
            problems.append(f"columns[{i}].format 알 수 없음: {c.get('format')}")
    if form.get("template"):
        tpath = path.parent / form["template"]
        if not tpath.exists():
            problems.append(f"템플릿 파일이 없음: {tpath.name}")
        elif not problems:
            ws = load_workbook(tpath)[form["sheet"]]
            for c in cols:
                actual = str(ws[f"{c['letter']}{form['header_row']}"].value or "").strip()
                if actual != c["header"].strip():
                    problems.append(f"템플릿 {c['letter']}{form['header_row']} 헤더가 설정과 다름 — 양식이 바뀌었을 수 있음")
    if problems:
        raise FormNotConfigured(problems)
    form["_dir"] = str(path.parent)
    return form


def _value(inv: Dict[str, Any], supplier: Dict[str, Any], field: str) -> Any:
    sup = {"supplier_biz_no": "business_no", "supplier_name": "name", "supplier_ceo": "rep_name", "supplier_address": "hq_address",
           "supplier_biz_type": "biz_type", "supplier_biz_item": "biz_item", "supplier_email": "contact_email"}
    if field in sup:
        return supplier.get(sup[field], "")
    label = f"{inv['ym'][:4]}년 {int(inv['ym'][5:7])}월"
    day = inv["write_date"][8:10]
    lines = [("임대료", inv["rent_supply"], inv["rent_tax"]), ("관리비", inv["maint_supply"], inv["maint_tax"])]
    lines = [x for x in lines if x[1]] or lines[:1]              # 금액 없는 품목(전세의 임대료)은 적지 않는다
    one, two = lines[0], lines[1] if len(lines) > 1 else None
    table = {
        "doc_type": "01",                                           # 일반 전자세금계산서(영세율 02 는 쓰지 않는다)
        "item1_day": day, "item1_name": f"{label} {one[0]}", "item1_supply": one[1], "item1_tax": one[2],
        "item2_day": day if two else "", "item2_name": f"{label} {two[0]}" if two else "",
        "item2_supply": two[1] if two else "", "item2_tax": two[2] if two else "",
        "receipt_kind": inv.get("receipt_kind", "02"),              # 모르면 청구(02): 대가를 받았다고 단정하지 않는다
        "remark": "", "blank": "",
    }
    return table[field] if field in table else inv[field]


def _format(v: Any, fmt: str, text_cells: bool) -> Any:
    if v == "" or v is None:
        return ""
    if fmt == "int":
        return str(int(v)) if text_cells else int(v)
    s = str(v)
    if fmt == "digits":
        return "".join(ch for ch in s if ch.isdigit())
    if fmt == "date_yyyymmdd":
        return s.replace("-", "")[:8]
    if fmt == "date_iso":
        return s[:10]
    return s


def _check_row(values: List[Any], cols: List[Dict[str, Any]], label: str) -> None:
    """필수값·길이 제한. 출력 직전 마지막 방어선이다(앞 단계 검증을 통과했어도 한 번 더 본다)."""
    for v, c in zip(values, cols):
        if c.get("required") and str(v) == "":
            raise ValueError(f"{label}: 필수 항목 '{c['header']}' 가 비어 있습니다.")
        if c.get("max_bytes") and _kbytes(str(v)) > c["max_bytes"]:
            raise ValueError(f"{label}: '{c['header']}' 가 길이 제한({c['max_bytes']}byte)을 넘습니다.")


def export_bulk(invoices: Iterable[Dict[str, Any]], supplier: Dict[str, Any], form: Dict[str, Any], out_dir: Path, stem: str) -> List[Path]:
    """READY 인 세금계산서만 받는다. batch_size 건씩 나눠 xlsx 를 쓰고 경로 목록을 돌려준다."""
    invs = list(invoices)
    bad = [i for i in invs if i.get("status") != "READY"]
    if bad:
        raise ValueError(f"READY 가 아닌 세금계산서 {len(bad)}건이 섞여 있습니다. 출력하지 않습니다.")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cols, size, paths = form["columns"], form["batch_size"], []
    templated = bool(form.get("template"))
    rows_all = []
    for inv in invs:
        vals = [_format(_value(inv, supplier, c["field"]), c.get("format", "text"), templated) for c in cols]
        _check_row(vals, cols, f"{inv['contract_source_id']} {inv['ym']}")
        rows_all.append(vals)
    for n, start in enumerate(range(0, len(rows_all), size), 1):
        chunk = rows_all[start:start + size]
        p = out_dir / f"{stem}_{n:02d}.xlsx"
        if templated:
            shutil.copyfile(Path(form["_dir"]) / form["template"], p)
            wb = load_workbook(p)
            ws = wb[form["sheet"]]
            for i, vals in enumerate(chunk):
                for c, v in zip(cols, vals):
                    cell = ws[f"{c['letter']}{form['first_data_row'] + i}"]
                    cell.value = v
                    cell.number_format = "@"
        else:
            wb = Workbook()
            ws = wb.active
            for row in form.get("preamble", []):
                ws.append(row)
            ws.append([c["header"] for c in cols])
            for vals in chunk:
                ws.append(vals)
            first = len(form.get("preamble", [])) + 2
            for r in ws.iter_rows(min_row=first, max_row=ws.max_row):
                for cell, c in zip(r, cols):
                    if c.get("format", "text") != "int":
                        cell.number_format = "@"
        wb.save(p)
        paths.append(p)
    return paths


def export_review_sheet(invoices: Iterable[Dict[str, Any]], path: Path) -> Path:
    """검토용 목록(우리 형식). 홈택스 양식이 아니다. 사람이 대상·사유를 훑어보는 용도."""
    wb = Workbook()
    ws = wb.active
    ws.title = "발행 대상 검토"
    ws.append(["이 파일은 검토용입니다. 홈택스 업로드용 양식이 아닙니다."])
    ws.append(["귀속월", "계약", "작성일자", "발급기한", "공급가액", "세액", "합계", "공급받는자 상호", "사업자번호", "상태", "사유"])
    for i in invoices:
        reasons = json.loads(i.get("reasons_json") or "[]")
        ws.append([i["ym"], i["contract_source_id"], i["write_date"], i["issue_deadline"], i["supply_amount"], i["tax_amount"],
                   i["total_amount"], i["buyer_name"], i["buyer_biz_no"], i["status"],
                   "; ".join(f"{x['level']}:{x['code']}" for x in reasons)])
    for cell in ws["I"]:
        cell.number_format = "@"
    wb.save(path)
    return path
