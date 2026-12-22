"""자산대장·감가상각표 엑셀. 미검토 가정을 쓰면 상단에 표시한다."""
import json
from openpyxl import Workbook
from openpyxl.styles import Font
from .. import assets


def export_asset_ledger(store, entity_id: str, up_to_fy: str, path: str) -> str:
    led = assets.ledger(store, entity_id, up_to_fy)
    wb = Workbook()
    ws = wb.active; ws.title = "자산대장"
    ws.append(["자산대장·감가상각표 (참고용 — 내용연수·상각 방식은 세무사 확인 전 임시 가정)"])
    ws["A1"].font = Font(bold=True)
    ws.append(["자산", "구분", "취득월", "취득가", "내용연수(년)", "방법", "처분월"])
    for c in ws[2]: c.font = Font(bold=True)
    for a in led:
        ws.append([a["name"], a["kind"], a["acquired_on"], a["cost"], a["life_years"], a["method"], a["disposed_on"] or ""])
    d = wb.create_sheet("감가상각표")
    d.append(["자산", "결산기", "상각월수", "상각액", "상각누계액", "장부가"])
    for c in d[1]: c.font = Font(bold=True)
    for a in led:
        for r in a["schedule"]:
            d.append([a["name"], r["fy_end"], r["months"], r["amount"], r["accumulated"], r["book_value"]])
    for sh in (ws, d):
        for row in sh.iter_rows(min_row=2):
            for c in row:
                if isinstance(c.value, int): c.number_format = "#,##0"
    wb.save(path)
    return path
