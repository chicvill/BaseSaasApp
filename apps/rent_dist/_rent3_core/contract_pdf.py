"""
apps/rent_dist/_rent3_core/contract_pdf.py — 체결된 스마트 임대차 전자계약서 A4 PDF 생성·서버 영구 보관.

계약 체결 봉인 시점에 A4 PDF를 서버(pool/uploads/contracts/)에 자동 생성·저장하여,
입주 중은 물론 전출 후 다음 해 2월 말 연말정산 기간까지 임대인과 임차인이 언제든 동일한 원본 PDF를
원클릭으로 내려받을 수 있게 한다.
"""
from __future__ import annotations

import base64
import io
import os
import re
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote
from xml.sax.saxutils import escape as _xml_escape

from .listing_pdf import _ensure_korean_fonts
from .models import Building, Contract, date_today
from .pool import pool


def _clean_filename_token(val: Any) -> str:
    return re.sub(r'[\\/:*?"<>|\s]+', "", str(val or "")).strip()


def contract_pdf_filename(ct: Contract, building: Optional[Building] = None) -> str:
    """계약서 PDF 다운로드 파일명: 스마트계약서_{건물명}_{호실}호{YYYYMMDD}.pdf"""
    b = building or (Building.get(ct.id_building) if ct.id_building else None)
    bldg = _clean_filename_token((b.building_name if b else "") or ct.branch)
    raw_room = _clean_filename_token(ct.room_no)
    room = raw_room if (not raw_room or raw_room.endswith("호")) else f"{raw_room}호"
    raw_date = str(ct.contract_date or ct.created_at or "").strip()
    ymd = re.sub(r"\D", "", raw_date[:10])
    if len(ymd) != 8:
        ymd = date_today().strftime("%Y%m%d")
    parts = ["스마트계약서", bldg, f"{room}{ymd}"]
    stem = "_".join(p for p in parts if p)
    return f"{stem}.pdf"


def contract_pdf_path(contract_id: str) -> str:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "_", str(contract_id or "contract"))
    out_dir = os.path.join(pool().pool_dir, "uploads", "contracts")
    os.makedirs(out_dir, exist_ok=True)
    return os.path.join(out_dir, f"{safe}.pdf")


def content_disposition_attachment(filename: str, inline: bool = False) -> str:
    """RFC 5987 UTF-8 파일명 헤더(한글 파일명 깨짐 방지)."""
    ascii_fallback = re.sub(r"[^a-zA-Z0-9._-]", "_", filename) or "contract.pdf"
    if not ascii_fallback.lower().endswith(".pdf"):
        ascii_fallback += ".pdf"
    disp = "inline" if inline else "attachment"
    return f'{disp}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(filename)}'


def _won(n: Any) -> str:
    try:
        v = int(n or 0)
    except (TypeError, ValueError):
        return "-"
    return f"{v:,}원"


MAX_SIG_IMAGE_CHARS = 600_000


def validate_signature_image(signature_image: str) -> str:
    """자필 서명 data:image URL의 형식·크기를 검증하고 공백을 정리한다(단일 진실 원천)."""
    from core.errors import DomainError

    raw = (signature_image or "").strip()
    if not raw:
        return ""
    if not raw.startswith("data:image/"):
        raise DomainError("자필 서명 이미지 형식이 올바르지 않습니다.")
    if len(raw) > MAX_SIG_IMAGE_CHARS:
        raise DomainError("자필 서명 이미지 용량이 너무 큽니다. 다시 서명해 주세요.")
    return raw


def _sig_flowable(sig: str, style: Any):
    """data:image 서명이면 투명 배경을 흰색 RGB로 합성해 ReportLab Image로, 텍스트 서명이면 Paragraph로 변환."""
    from reportlab.platypus import Image, Paragraph  # type: ignore[import-untyped]
    from reportlab.lib.units import mm  # type: ignore[import-untyped]

    raw = str(sig or "").strip()
    if raw.startswith("data:image/"):
        m = re.match(r"^data:image/[a-zA-Z0-9.+-]+;base64,(.+)$", raw, re.DOTALL)
        if m:
            try:
                img_bytes = base64.b64decode(m.group(1), validate=False)
                if img_bytes:
                    out_bytes = img_bytes
                    draw_w, draw_h = 38 * mm, 13 * mm
                    try:
                        from PIL import Image as PILImage  # type: ignore[import-untyped]
                        with PILImage.open(io.BytesIO(img_bytes)) as pil_im:
                            if pil_im.mode in ("RGBA", "LA") or (pil_im.mode == "P" and "transparency" in pil_im.info):
                                rgba = pil_im.convert("RGBA")
                                bg = PILImage.new("RGB", rgba.size, (255, 255, 255))
                                bg.paste(rgba, mask=rgba.split()[-1])
                                flat = bg
                            else:
                                flat = pil_im.convert("RGB")
                            pw, ph = flat.size
                            if pw > 0 and ph > 0:
                                scale = min((38 * mm) / pw, (14 * mm) / ph)
                                draw_w = max(12 * mm, pw * scale)
                                draw_h = max(6 * mm, ph * scale)
                            out_buf = io.BytesIO()
                            flat.save(out_buf, format="PNG", optimize=True)
                            out_bytes = out_buf.getvalue()
                    except Exception:
                        pass
                    bio = io.BytesIO(out_bytes)
                    img = Image(bio, width=draw_w, height=draw_h)
                    img.hAlign = "LEFT"
                    return img
            except Exception:
                pass
    text = _xml_escape(raw) if raw else "(미서명)"
    return Paragraph(f"<b>{text}</b>", style)


def build_contract_pdf(
    ct: Contract,
    building: Optional[Building] = None,
    session: Any = None,
) -> bytes:
    """체결된 임대차 전자계약서를 A4 PDF 바이트로 생성한다."""
    from reportlab.lib import colors  # type: ignore[import-untyped]
    from reportlab.lib.pagesizes import A4  # type: ignore[import-untyped]
    from reportlab.lib.styles import ParagraphStyle  # type: ignore[import-untyped]
    from reportlab.lib.units import mm  # type: ignore[import-untyped]
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # type: ignore[import-untyped]

    reg_font, bold_font = _ensure_korean_fonts()
    b = building or (Building.get(ct.id_building) if ct.id_building else None)
    bldg_name = (b.building_name if b else "") or (getattr(session, "building_name", "") if session else "") or ct.branch
    bldg_addr = (b.address if b else "") or (getattr(session, "building_address", "") if session else "") or ""

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=contract_pdf_filename(ct, building=b),
    )

    s_title = ParagraphStyle("title", fontName=bold_font, fontSize=15, leading=20, textColor=colors.HexColor("#0f172a"))
    s_sub = ParagraphStyle("sub", fontName=reg_font, fontSize=8.5, leading=12, textColor=colors.HexColor("#475569"))
    s_th = ParagraphStyle("th", fontName=bold_font, fontSize=8.5, leading=12, textColor=colors.HexColor("#0f172a"))
    s_td = ParagraphStyle("td", fontName=reg_font, fontSize=8.5, leading=12.5, textColor=colors.HexColor("#1e293b"))
    s_mono = ParagraphStyle("mono", fontName=reg_font, fontSize=7.5, leading=10.5, textColor=colors.HexColor("#334155"))
    s_badge = ParagraphStyle("badge", fontName=bold_font, fontSize=8.5, leading=11.5, textColor=colors.HexColor("#b91c1c"), alignment=1)

    p = lambda txt, st=s_td: Paragraph(_xml_escape(str(txt or "-")).replace("\n", "<br/>"), st)  # noqa: E731
    th = lambda txt: Paragraph(_xml_escape(str(txt)), s_th)  # noqa: E731

    reg = ct.registry_snapshot or {}
    tdr = reg.get("tenant_direct_registry") or {}
    bsnap = reg.get("bank_verification") or {}
    b_acct = (getattr(b, "rent_bank_account", "") or getattr(b, "bank_account", "") or "") if b else ""
    lessor_acct = str(reg.get("lessor_account") or b_acct or "-").strip()
    refund_acct = str(ct.tenant_refund_account or reg.get("tenant_refund_account") or "").strip()

    opts = ct.option_snapshot or []
    opt_text = ", ".join(
        f"{o.get('item', '옵션')}"
        + (f"×{o.get('quantity')}" if int(o.get("quantity") or 1) > 1 else "")
        + f"({o.get('condition', '정상')})"
        for o in opts if isinstance(o, dict)
    ) or "별도 옵션 없음"

    verify_parts: List[str] = ["양측 본인인증 로그인 완료"]
    if reg.get("lessor_checked_tenant_id") and reg.get("tenant_checked_lessor_id"):
        verify_parts.append("상호 실물 신분증 확인 완료")
    if bsnap.get("to_lessor_verified") and bsnap.get("to_tenant_verified"):
        verify_parts.append("상호 1원 계좌 실명·점유 확인 완료")
    elif bsnap.get("mode") == "SKIPPED_MUTUAL":
        verify_parts.append("1원 계좌 확인 양측 합의 생략")
    if tdr.get("submitted"):
        verify_parts.append(
            f"임차인 등기부 직접 열람({tdr.get('viewed_at') or '-'}, 소유자 {tdr.get('owner_name') or '-'}, 근저당 {_won(tdr.get('mortgage_amount'))})"
        )
    if reg.get("tenant_recheck_at"):
        verify_parts.append(f"체결 직전 재열람 확인({str(reg.get('tenant_recheck_at'))[:16].replace('T', ' ')})")
    if reg.get("lessor_registry_attested_at"):
        verify_parts.append(f"임대인 등기부등본 현재 상태 일치·책임 확인({str(reg.get('lessor_registry_attested_at'))[:16].replace('T', ' ')})")
    if reg.get("renewal_registry_checked_at"):
        verify_parts.append(f"임차인 연장 전 당일 등기부등본 AI 검토·이상 없음 확인({str(reg.get('renewal_registry_checked_at'))[:16].replace('T', ' ')})")
    if reg.get("lessor_opinion_approved_at"):
        verify_parts.append(f"옵션·시설 임차인 의견 확인 및 임대인 최종 합의({str(reg.get('lessor_opinion_approved_at'))[:16].replace('T', ' ')})")

    # 상단 헤더
    header_tbl = Table(
        [[
            [
                Paragraph(
                    f"표준 부동산 임대차 전자계약서 ({_xml_escape(ct.lease_type or '월세')})"
                    + (" · 등록임대" if (ct.is_registered_rental or ct.renthome_report_required) else ""),
                    s_title,
                ),
                Paragraph(
                    f"계약번호: {_xml_escape(ct.id)} · 체결일: {_xml_escape(ct.contract_date or '-')} · 상태: {_xml_escape(ct.status)}",
                    s_sub,
                ),
            ],
            Paragraph(
                f"계약 접수번호<br/>{_xml_escape(ct.fixed_date_no or '-')}<br/><font size='7'>(법적 확정일자 아님)</font>",
                s_badge,
            ),
        ]],
        colWidths=[136 * mm, 46 * mm],
    )
    header_tbl.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW", (0, 0), (-1, 0), 1.5, colors.HexColor("#0f172a")),
        ("BOX", (1, 0), (1, 0), 1.2, colors.HexColor("#b91c1c")),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))

    addr_line = f"{bldg_addr} ({bldg_name} {ct.room_no}호)".strip() if bldg_addr else f"{bldg_name} {ct.room_no}호"
    clean_text = (
        f"{_won(ct.cleaning_fee)} (퇴실 시 정산 공제 약정)"
        if int(ct.cleaning_fee or 0) > 0
        else "약정 없음 (임차인 부담 없음)"
    )

    bal_amt = max(int(ct.deposit or 0) - int(ct.contract_deposit or 0), 0)
    if ct.keys_released is True:
        rel_dt = str(ct.keys_released_at or "")[:10].replace("-", ".")
        who_txt = f" · 확인: {ct.keys_released_by}" if ct.keys_released_by else ""
        bal_text = f"{_won(bal_amt)} ({rel_dt + ' ' if rel_dt else ''}영수함{who_txt})"
    elif ct.keys_released is False:
        bal_text = f"{_won(bal_amt)} (입주일 {ct.move_in_date or '-'} 지급 예정)"
    else:
        bal_text = f"{_won(bal_amt)} (영수함)" if bal_amt > 0 else "0원"

    vat_amt_calc = ct.compute_vat() if ct.vat_target else 0
    if not ct.vat_target:
        vat_mode_text = "부가세 없음 (면세)"
    elif ct.vat_separate:
        vat_mode_text = f"부가세 10% 별도 ({_won(vat_amt_calc)})"
    else:
        vat_mode_text = f"부가세 포함 ({_won(vat_amt_calc)})"
    tax_inv_extra = " · ".join(x for x in [ct.tenant_company_name, ct.tenant_business_number] if x)
    tax_inv_text = f"요청함 ({tax_inv_extra})" if (ct.tax_invoice_requested and tax_inv_extra) else ("요청함" if ct.tax_invoice_requested else "요청 안 함")

    rows: List[List[Any]] = [
        [th("목적물 소재지"), p(addr_line), "", ""],
        [th("보증금"), p(_won(ct.deposit)), th("계약금 (보증금 내)"), p(f"{_won(ct.contract_deposit)} (영수함)")],
        [th("잔금 (보증금 내)"), p(bal_text), "", ""],
        [th("월 임차료"), p(f"{_won(ct.monthly_rent)} ({ct.pay_timing or '후불'})"), th("월 관리비"), p(_won(ct.maintenance_fee))],
        [th("부가세 부과 여부"), p(vat_mode_text), th("세금계산서 요청"), p(tax_inv_text)],
        [th("임대차 기간"), p(f"{ct.move_in_date or '-'} ~ {ct.expiry_date or '-'} ({ct.lease_term_months or 12}개월)"), th("퇴실 청소비"), p(clean_text)],
        [th("임차료 수납 계좌"), p(lessor_acct), th("보증금 환불 계좌"), p(refund_acct or "-")],
        [th("옵션·시설 점검"), p(opt_text), "", ""],
        [th("본인·계좌·등기 확인"), p(" · ".join(verify_parts)), "", ""],
        [th("특약사항"), p(ct.special_terms or "특약 없음"), "", ""],
        [
            th("임대인(갑)"),
            [p(f"{ct.lessor_name or '-'}"), Spacer(1, 2), _sig_flowable(ct.lessor_signature, s_td)],
            th("임차인(을)"),
            [p(f"{ct.tenant_name or '-'} ({ct.tenant_phone or '-'})"), Spacer(1, 2), _sig_flowable(ct.tenant_signature, s_td)],
        ],
        [th("무결성 해시 (SHA-256)"), p(ct.integrity_hash or "-", s_mono), "", ""],
    ]

    body_tbl = Table(rows, colWidths=[34 * mm, 57 * mm, 34 * mm, 57 * mm])
    body_tbl.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#94a3b8")),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
        ("BACKGROUND", (2, 1), (2, 1), colors.HexColor("#f1f5f9")),
        ("BACKGROUND", (2, 3), (2, 6), colors.HexColor("#f1f5f9")),
        ("BACKGROUND", (2, 10), (2, 10), colors.HexColor("#f1f5f9")),
        ("SPAN", (1, 0), (3, 0)),
        ("SPAN", (1, 2), (3, 2)),
        ("SPAN", (1, 7), (3, 7)),
        ("SPAN", (1, 8), (3, 8)),
        ("SPAN", (1, 9), (3, 9)),
        ("SPAN", (1, 11), (3, 11)),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))

    footer_note = Paragraph(
        "※ 본 전자계약서는 Rent3 스마트 계약 서버에 원본 보관되며, 입주 중은 물론 전출 후 다음 해 2월 말 연말정산 기간까지 "
        "임대인과 임차인이 언제든 동일 원본을 내려받을 수 있습니다. 입주 당일 주민센터(행정복지센터) 또는 인터넷등기소에서 "
        "전입신고와 확정일자를 받으시기 바랍니다.",
        s_sub,
    )

    story: List[Any] = [header_tbl, Spacer(1, 6), body_tbl, Spacer(1, 8)]

    # 등록 민간임대주택: 표준임대차계약서(별지 제24호) 확인 항목 + (미가입 동의 시) 별첨 동의서
    if ct.is_registered_rental or ct.renthome_report_required:
        from . import registered_rental as _rr

        reg_rows = [[th(lbl), p(val)] for lbl, val in _rr.standard_form_rows(ct, b)]
        reg_tbl = Table(reg_rows, colWidths=[44 * mm, 138 * mm])
        reg_tbl.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#94a3b8")),
            ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#eff6ff")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story += [
            Paragraph("【등록 민간임대주택 표준임대차계약서 확인 항목 (민간임대주택법 시행규칙 별지 제24호서식)】", s_th),
            Spacer(1, 3),
            reg_tbl,
            Spacer(1, 8),
            footer_note,
        ]
        ga = _rr.guarantee_assessment(ct, b)
        if ga["status"] == "WAIVED_CONSENT":
            if ga["consent_method"] == "PAPER":
                sig_cell = [p(f"종이 동의서(자필 서명본) 별도 보관: {ct.deposit_guarantee_consent_memo or '-'}")]
            else:
                sig_cell = [_sig_flowable(ct.deposit_guarantee_consent_signature, s_td)]
            consent_rows = [
                [th("임대사업자(갑)"), p(f"{ct.lessor_name or '-'} (등록번호 {((ct.rental_reg_snapshot or {}).get('reg_number') or '-')})")],
                [th("임차인(을)"), p(f"{ct.deposit_guarantee_consent_by or ct.tenant_name or '-'} ({ct.tenant_phone or '-'})")],
                [th("임대주택"), p(addr_line)],
                [th("임대보증금"), p(_won(ct.deposit))],
                [th("적용 지역 · 최우선변제금"), p(f"{ga['region']['label']} · {_won(ga['limit'])} ({ga['region']['basis']})")],
                [th("동의 내용"), p(ga["consent_text"])],
                [th("동의 일시 · 방식"), p(f"{str(ga['consent_at'] or '')[:16].replace('T', ' ')} · "
                                          f"{'전자 자필서명' if ga['consent_method'] != 'PAPER' else '종이 서명본 보관'}")],
                [th("임차인 서명"), sig_cell],
                [th("무결성 해시 (SHA-256)"), p(ct.deposit_guarantee_consent_sha256 or "-", s_mono)],
            ]
            consent_tbl = Table(consent_rows, colWidths=[44 * mm, 138 * mm])
            consent_tbl.setStyle(TableStyle([
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#94a3b8")),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]))
            story += [
                PageBreak(),
                Paragraph("[별첨] 임대보증금 보증 미가입 임차인 동의서", s_title),
                Paragraph(f"계약번호: {_xml_escape(ct.id)} · 보증금이 최우선변제금 이하인 경우 · 민간임대주택법 시행규칙 별지 제25호의2서식 항목을 준용한 전자 동의 기록", s_sub),
                Spacer(1, 8),
                consent_tbl,
            ]
    else:
        story.append(footer_note)

    doc.build(story)
    return buf.getvalue()


def save_contract_pdf(
    ct: Contract,
    building: Optional[Building] = None,
    session: Any = None,
) -> str:
    """체결된 계약서의 A4 PDF를 서버 pool/uploads/contracts/에 원자적으로 저장한다."""
    pdf_bytes = build_contract_pdf(ct, building=building, session=session)
    path = contract_pdf_path(ct.id)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "wb") as fp:
        fp.write(pdf_bytes)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(tmp, path)
    return path


def ensure_contract_pdf(contract_id: str) -> Tuple[str, str]:
    """계약서 PDF 파일 경로와 한글 다운로드 파일명을 돌려준다(잔금 영수 등 최신 상태 반영을 위해 항상 갱신)."""
    ct = Contract.require(contract_id)
    b = Building.get(ct.id_building) if ct.id_building else None
    path = save_contract_pdf(ct, building=b)
    return path, contract_pdf_filename(ct, building=b)


def tax_certificate_pdf_filename(cert: Dict[str, Any]) -> str:
    """연말정산 월세 납부 내역 확인서 PDF 파일명."""
    lessor = cert.get("lessor") or {}
    tenant = cert.get("tenant") or {}
    bname = re.sub(r'[\\/:*?"<>|\s]+', "", str(lessor.get("building_name") or "").strip())
    room_raw = str(tenant.get("room_no") or "").strip()
    room_no = room_raw if (not room_raw or room_raw.endswith("호")) else f"{room_raw}호"
    yr = str(cert.get("tax_year") or "").strip()
    parts = ["연말정산_납부확인서"]
    if bname:
        parts.append(bname)
    if room_no:
        parts.append(room_no)
    if yr:
        parts.append(f"{yr}년")
    return "_".join(parts) + ".pdf"


def build_tax_certificate_pdf(cert: Dict[str, Any]) -> bytes:
    """연말정산 월세 세액공제 참고용 납부 내역 확인서를 정식 A4 PDF 바이너리로 생성한다."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    reg_font, bold_font = _ensure_korean_fonts()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=f"월세 납부 내역 확인서 ({cert.get('tax_year') or ''}년)",
    )

    s_title = ParagraphStyle("cert_title", fontName=bold_font, fontSize=15, leading=20, textColor=colors.HexColor("#0f172a"))
    s_sub = ParagraphStyle("cert_sub", fontName=reg_font, fontSize=8.5, leading=12, textColor=colors.HexColor("#475569"))
    s_th = ParagraphStyle("cert_th", fontName=bold_font, fontSize=8.5, leading=12, textColor=colors.HexColor("#0f172a"))
    s_td = ParagraphStyle("cert_td", fontName=reg_font, fontSize=8.5, leading=12.5, textColor=colors.HexColor("#1e293b"))
    s_td_r = ParagraphStyle("cert_td_r", fontName=reg_font, fontSize=8.5, leading=12.5, alignment=2, textColor=colors.HexColor("#1e293b"))
    s_th_r = ParagraphStyle("cert_th_r", fontName=bold_font, fontSize=8.5, leading=12, alignment=2, textColor=colors.HexColor("#0f172a"))
    s_badge = ParagraphStyle("cert_badge", fontName=bold_font, fontSize=9, leading=12, alignment=1, textColor=colors.HexColor("#b91c1c"))

    def p(text: Any, style=s_td) -> Paragraph:
        return Paragraph(_xml_escape(str(text if text is not None else "")).replace("\n", "<br/>"), style)

    def th(text: Any, style=s_th) -> Paragraph:
        return Paragraph(_xml_escape(str(text if text is not None else "")).replace("\n", "<br/>"), style)

    lessor = cert.get("lessor") or {}
    tenant = cert.get("tenant") or {}
    ct = cert.get("contract") or {}
    tax_year = str(cert.get("tax_year") or "")
    bname = str(lessor.get("building_name") or "").strip()
    biz_no = str(lessor.get("business_number") or "").strip()
    lessor_desc = f"{lessor.get('name') or '-'} ({f'사업자 {biz_no}' if biz_no else '개인임대/미등록'})"
    tenant_desc = f"{tenant.get('name') or '-'} ({tenant.get('room_no') or '-'}호)"
    rent_only = cert.get("rent_only_paid")
    if rent_only is None:
        rent_only = cert.get("total_paid", 0)
    maint_paid = cert.get("maintenance_paid") or 0
    total_paid = cert.get("total_paid") or 0

    header_tbl = Table(
        [[
            [
                Paragraph(f"월세 납부 내역 확인서 ({_xml_escape(tax_year)}년 귀속 · 연말정산 참고용)", s_title),
                Spacer(1, 3),
                Paragraph(
                    f"문서번호: {_xml_escape(cert.get('certificate_no') or '-')} · "
                    f"근거: {_xml_escape(cert.get('statute') or '')}",
                    s_sub,
                ),
            ],
            Paragraph(f"확인필<br/>{_xml_escape(bname or '임대인')}", s_badge),
        ]],
        colWidths=[150 * mm, 32 * mm],
    )
    header_tbl.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BOX", (1, 0), (1, 0), 1.4, colors.HexColor("#b91c1c")),
        ("LINEBELOW", (0, 0), (-1, 0), 1.5, colors.HexColor("#0f172a")),
        ("LEFTPADDING", (0, 0), (0, 0), 0),
        ("RIGHTPADDING", (0, 0), (0, 0), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))

    summary_rows = [
        [th("임대인"), p(lessor_desc), th("임차인"), p(tenant_desc)],
        [th("임대 목적물 주소"), p(lessor.get("address") or "-"), "", ""],
        [
            th("계약기간"),
            p(f"{ct.get('move_in_date') or '-'} ~ {ct.get('expiry_date') or '-'}"),
            th("계약 접수번호"),
            p(f"{ct.get('fixed_date_no') or '-'} (접수번호, 확정일자 아님)"),
        ],
        [
            th("연간 순수 월세 납입액\n(관리비 제외)"),
            p(f"{_won(rent_only)}\n(총 납부액 {_won(total_paid)} / 관리비 {_won(maint_paid)})", s_th),
            th("예상 세액공제\n(참고치)"),
            p(
                f"17%: {_won(cert.get('estimated_tax_credit_17pct') or 0)} (총급여 5,500만 이하)\n"
                f"15%: {_won(cert.get('estimated_tax_credit_15pct') or 0)} (5,500만~8,000만 이하)"
            ),
        ],
    ]
    summary_tbl = Table(summary_rows, colWidths=[35 * mm, 56 * mm, 32 * mm, 59 * mm])
    summary_tbl.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#64748b")),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
        ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f1f5f9")),
        ("SPAN", (1, 1), (3, 1)),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))

    pay_rows: List[List[Any]] = [[
        th("귀속년월"),
        th("납부일자"),
        th("납부수단"),
        th("현금영수증 승인번호"),
        th("순수 월세(공제대상)", s_th_r),
        th("관리비(제외)", s_th_r),
        th("납부합계", s_th_r),
    ]]
    pays = cert.get("payments") or []
    if pays:
        for item in pays:
            r_amt = item.get("rent_amount")
            if r_amt is None:
                r_amt = item.get("amount", 0)
            pay_rows.append([
                p(item.get("billing_month") or "-"),
                p(item.get("paid_date") or "-"),
                p(item.get("method") or "-"),
                p(item.get("cash_receipt_no") or "계좌이체 증빙(미발급)"),
                p(_won(r_amt), s_td_r),
                p(_won(item.get("maintenance_amount") or 0), s_td_r),
                p(_won(item.get("amount") or 0), s_td_r),
            ])
        pay_rows.append([
            th(f"합계 ({len(pays)}건)"),
            p(""),
            p(""),
            p(""),
            th(_won(rent_only), s_th_r),
            th(_won(maint_paid), s_th_r),
            th(_won(total_paid), s_th_r),
        ])
    else:
        pay_rows.append([p("해당 연도의 월세 납부 내역이 없습니다."), "", "", "", "", "", ""])

    pay_tbl = Table(
        pay_rows,
        colWidths=[20 * mm, 24 * mm, 20 * mm, 42 * mm, 28 * mm, 23 * mm, 25 * mm],
        repeatRows=1,
    )
    pay_style = [
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#94a3b8")),
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    if pays:
        pay_style.append(("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#eff6ff")))
        pay_style.append(("SPAN", (0, -1), (3, -1)))
    else:
        pay_style.append(("SPAN", (0, 1), (-1, 1)))
    pay_tbl.setStyle(TableStyle(pay_style))

    guidance = str(cert.get("guidance_notice") or "").strip()
    story: List[Any] = [
        header_tbl,
        Spacer(1, 8),
        summary_tbl,
        Spacer(1, 10),
        Paragraph("【월별 월세 납부 상세 내역】", s_th),
        Spacer(1, 4),
        pay_tbl,
        Spacer(1, 10),
        Paragraph(f"※ {_xml_escape(guidance)}", s_sub),
    ]
    doc.build(story)
    return buf.getvalue()
