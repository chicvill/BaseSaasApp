"""
apps/equip_rent/_equip_core/spec_pdf.py — 건설기계 사양·보험·검사·단가 표준 임대조건서 PDF (ReportLab + 한글 폰트).

폰트 우선순위: Windows 맑은 고딕 → Linux 나눔고딕 → Noto Sans KR → ReportLab 내장 CID(HYSMyeongJo).
생성된 PDF 는 `data/equip_rent_pool/spec_pdf/<equipment_id>.pdf` 에 캐시되고, 장비 정보가 바뀌면 다시 만든다.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import threading
from typing import Any, List, Optional, Tuple

from .models import Equipment, LessorCompany
from .pool import pool

_FONT_LOCK = threading.Lock()
_FONTS: Optional[Tuple[str, str]] = None
_CANDIDATES = [
    ("ERMalgun", r"C:\Windows\Fonts\malgun.ttf", "ERMalgunBd", r"C:\Windows\Fonts\malgunbd.ttf"),
    ("ERNanum", "/usr/share/fonts/truetype/nanum/NanumGothic.ttf", "ERNanumBd", "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf"),
    ("ERNoto", "/usr/share/fonts/truetype/noto/NotoSansKR-Regular.ttf", "ERNotoBd", "/usr/share/fonts/truetype/noto/NotoSansKR-Bold.ttf"),
]


def _fonts() -> Tuple[str, str]:
    global _FONTS
    with _FONT_LOCK:
        if _FONTS:
            return _FONTS
        from reportlab.pdfbase import pdfmetrics  # type: ignore[import-untyped]
        from reportlab.pdfbase.cidfonts import UnicodeCIDFont  # type: ignore[import-untyped]
        from reportlab.pdfbase.ttfonts import TTFont  # type: ignore[import-untyped]
        for reg, rp, bold, bp in _CANDIDATES:
            if os.path.exists(rp):
                try:
                    pdfmetrics.registerFont(TTFont(reg, rp))
                    if os.path.exists(bp):
                        pdfmetrics.registerFont(TTFont(bold, bp))
                        _FONTS = (reg, bold)
                    else:
                        _FONTS = (reg, reg)
                    return _FONTS
                except Exception:
                    continue
        pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
        _FONTS = ("HYSMyeongJo-Medium", "HYSMyeongJo-Medium")
        return _FONTS


def _won(v: int) -> str:
    return f"{int(v or 0):,}원" if v else "-"


def _fingerprint(eq: Equipment, lessor: Optional[LessorCompany]) -> str:
    d = eq.model_dump(mode="json")
    for k in ("status", "updated_at", "spec_pdf_url", "created_at"):
        d.pop(k, None)
    d["_lessor"] = lessor.company_name if lessor else ""
    return hashlib.sha256(json.dumps(d, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]


def _cover(eq: Equipment, mm: float) -> List[Any]:
    """임대사가 올린 대표 매물 사진(로컬 파일)을 PDF 상단에 넣는다. 사진이 없으면 생략."""
    if not eq.photos:
        return []
    from reportlab.platypus import Image, Spacer  # type: ignore[import-untyped]
    path = os.path.join(pool().pool_dir, eq.photos[0]["file"])
    try:
        from reportlab.lib.utils import ImageReader  # type: ignore[import-untyped]
        w, h = ImageReader(path).getSize()
    except Exception:
        return []
    bw = 120 * mm
    bh = min(bw * h / w, 80 * mm)
    return [Image(path, width=bh * w / h, height=bh), Spacer(1, 4)]


def build_spec_pdf(eq: Equipment) -> bytes:
    from reportlab.lib import colors  # type: ignore[import-untyped]
    from reportlab.lib.pagesizes import A4  # type: ignore[import-untyped]
    from reportlab.lib.styles import ParagraphStyle  # type: ignore[import-untyped]
    from reportlab.lib.units import mm  # type: ignore[import-untyped]
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # type: ignore[import-untyped]

    reg, bold = _fonts()
    lessor = LessorCompany.get(eq.lessor_id)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=f"{eq.equipment_name} 표준 임대조건서", author=lessor.company_name if lessor else "EquipRent")
    h1 = ParagraphStyle("h1", fontName=bold, fontSize=16, leading=22, spaceAfter=4)
    h2 = ParagraphStyle("h2", fontName=bold, fontSize=11.5, leading=16, spaceBefore=8, spaceAfter=4, textColor=colors.HexColor("#b45309"))
    body = ParagraphStyle("b", fontName=reg, fontSize=9.5, leading=14)
    small = ParagraphStyle("s", fontName=reg, fontSize=8, leading=11, textColor=colors.HexColor("#475569"))

    def table(rows: List[Tuple[str, str]]) -> Table:
        data = [[Paragraph(a, ParagraphStyle("k", parent=body, fontName=bold)), Paragraph(b or "-", body)] for a, b in rows]
        t = Table(data, colWidths=[42 * mm, 136 * mm])
        t.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
            ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#fef3c7")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        return t

    ct = eq.cost_terms or {}
    ins = eq.insurance_info or {}
    story = [
        Paragraph("건설기계 사양·표준 임대조건서", h1),
        Paragraph(f"{eq.equipment_type} · {eq.equipment_name} · 등록번호 {eq.reg_no}", body),
        Paragraph("공정거래위원회 「건설기계임대차 표준계약서」(표준약관 제10059호) 필수 기재 항목 기준 안내서", small),
        Spacer(1, 6),
        *_cover(eq, mm),
        Paragraph("1. 목적물(장비 사양)", h2),
        table([("건설기계명", eq.equipment_name), ("유형", eq.equipment_type), ("등록번호", eq.reg_no),
               ("형식·규격", eq.model_spec), ("톤수", f"{eq.tonnage:g}톤" if eq.tonnage else "-"),
               ("제작연식", str(eq.year_made or "-")), ("보관·출고 지역", eq.region)]),
        Paragraph("2. 안전·적격 정보", h2),
        table([("정기검사 유효기간", f"{eq.inspection_until or '-'} ({'유효' if eq.inspection_valid() else '만료/미등록'})"),
               ("의무보험(공제)", f"{ins.get('provider') or '-'} · 만료 {ins.get('valid_until') or '-'} ({'유효' if eq.insurance_valid() else '만료/미등록'})"),
               ("대여대금 지급보증서", "발급·교부 필요" if eq.payment_guarantee_required else "협의")]),
        Paragraph("3. 임대 단가 (부가세 별도)", h2),
        table([("월대(월 기준)", _won(eq.rate_monthly)), ("일대(일 기준)", _won(eq.rate_daily)),
               ("기준 가동시간", f"1일 {eq.std_hours_day}시간 / 월 {eq.std_hours_month}시간"),
               ("초과 가동 할증", f"시간당 {_won(eq.overtime_rate_hr)}"),
               ("지급 기한", f"청구기간 종료일로부터 {eq.payment_due_days}일 이내")]),
        Paragraph("4. 부대비용 부담", h2),
        table([("조종사(기사)", "포함" if ct.get("operator_included") else "미포함(별도)"), ("유류비", ct.get("fuel_payer", "")),
               ("운반(회송)비", ct.get("transport_payer", "")), ("숙식비", ct.get("lodging_payer", ""))]),
        Paragraph("5. 특약사항", h2),
        Paragraph(eq.custom_clauses or "없음", body),
        Spacer(1, 10),
        Paragraph(f"임대인: {lessor.company_name if lessor else ''} (사업자 {lessor.biz_no if lessor else ''}) · "
                  f"담당 {lessor.manager_name if lessor else ''} {lessor.manager_phone if lessor else ''}", body),
        Paragraph("본 안내서는 계약 체결 전 참고용이며, 최종 조건은 EquipRent 스마트 계약(전자서명·SHA-256 봉인)으로 확정됩니다.", small),
    ]
    doc.build(story)
    return buf.getvalue()


def spec_pdf_path(eq: Equipment) -> str:
    """캐시된 PDF 경로를 돌려준다(장비 정보가 바뀌었으면 새로 생성)."""
    lessor = LessorCompany.get(eq.lessor_id)
    d = pool().sub_dir("spec_pdf")
    fp = _fingerprint(eq, lessor)
    path = os.path.join(d, f"{eq.id}.{fp}.pdf")
    if not os.path.exists(path):
        data = build_spec_pdf(eq)
        for old in os.listdir(d):
            if old.startswith(f"{eq.id}.") and old.endswith(".pdf"):
                try:
                    os.remove(os.path.join(d, old))
                except OSError:
                    pass
        tmp = f"{path}.tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    return path
