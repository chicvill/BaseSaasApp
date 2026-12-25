"""
apps/rent_dist/_rent3_core/expense_import.py — 지출 영수증 첨부 · AI 영수증/연간 납부내역 OCR · 법인카드/통장 CSV·엑셀 일괄 파싱 · 법인 마감잠금 확인.
"""
from __future__ import annotations

import asyncio
import base64
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

from shared.ai.gemini_client import GeminiClient, clean_json_markdown
from core.errors import DomainError

from .backup import corp_dir
from .domains.models_finance import Outlay
from .domains.models_utils import EXPENSE_CATEGORIES, date_today, normalize_branch_id
from .pool import pool
from . import registry_ai

MAX_RECEIPT_BYTES = 10 * 1024 * 1024
ALLOWED_RECEIPT_EXT = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}
RECEIPT_MIME = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

# 한국어 키워드 기반 지출 분류 자동 추정 (순서 중요: 구체적 키워드 우선)
CATEGORY_KEYWORDS: List[Tuple[str, Tuple[str, ...]]] = [
    ("electric_common", ("한전", "한국전력", "전기료", "전기요금", "전력")),
    ("water_common", ("상수도", "수도료", "수도요금", "아리수", "하수도")),
    ("utility_common", ("도시가스", "가스요금", "삼천리", "서울도시가스", "코원에너지", "열병합", "지역난방")),
    ("elevator", ("승강기", "엘리베이터", "오티스", "현대엘리", "티케이엘리", "미쓰비시엘리")),
    ("safety_fire", ("소방", "전기안전", "방화", "승강기안전", "정밀점검", "안전관리")),
    ("cleaning", ("청소", "미화", "소독", "방역", "쓰레기", "폐기물", "정화조")),
    ("insurance", ("화재보험", "배상책임", "손해보험", "삼성화재", "현대해상", "db손해", "kb손해", "메리츠화재", "보험료")),
    ("internet_tv", ("kt", "sk브로드", "lg유플러스", "lgu+", "인터넷", "iptv", "통신요금", "전화요금", "스카이라이프")),
    ("platform_fee", ("가맹비", "rent3", "플랫폼 이용료", "엠큐넷")),
    ("salary", ("급여", "월급", "상여", "보너스", "퇴직금", "4대보험", "국민연금", "건강보험", "고용보험", "산재보험", "원천세")),
    ("welfare", ("식대", "회식", "건강검진", "식당", "김밥", "커피", "카페", "스타벅스", "투썸", "이디야", "베이커리", "편의점", "gs25", "cu", "세븐일레븐")),
    ("congrat_condol", ("경조", "축의", "조의", "부조", "화환", "근조", "접대", "업무추진")),
    ("interest_expense", ("대출이자", "이자비용", "여신이자", "차입금이자", "이자납부")),
    ("taxes_dues", ("재산세", "종합부동산세", "종부세", "주민세", "지방세", "면허세", "등록면허세", "자동차세", "세금과공과", "국세")),
    ("tax_accounting", ("세무", "회계", "기장료", "법무사", "등기", "공인중개", "중개수수료", "중개보수", "변호사", "노무사")),
    ("vehicle", ("주유", "gs칼텍스", "sk에너지", "에쓰오일", "s-oil", "현대오일", "알뜰주유", "충전소", "주차장", "하이패스", "도로공사", "타이어", "자동차정비", "세차", "카센터", "엔진오일")),
    ("it_software", ("aws", "amazon web", "google cloud", "gcp", "azure", "cloudflare", "github", "openai", "anthropic", "adobe", "microsoft", "가비아", "카페24", "도메인", "호스팅", "서버", "클라우드", "소프트웨어", "구독")),
    ("goods_cost", ("컴퓨터", "노트북", "모니터", "ssd", "메모리", "그래픽카드", "다나와", "컴퓨존", "아이코다", "부품매입", "상품매입", "장비매입")),
    ("office_admin", ("택배", "우체국", "cj대한통운", "로젠", "한진택배", "다이소", "문구", "알파문구", "오피스디포", "복사용지", "토너", "쿠팡", "사무용품", "사무실 임차")),
    ("advertising", ("광고", "전단지", "인쇄", "현수막", "네이버광고", "카카오광고", "홍보", "마케팅", "명함")),
    ("repair_maint", ("수리", "수선", "보일러", "배관", "누수", "도배", "장판", "도어락", "열쇠", "철물", "led", "전구", "조명", "방수", "설비", "에어컨", "창호", "유리", "페인트")),
]

VALID_EVIDENCE = {"TAX_INVOICE", "CARD", "CASH_RECEIPT", "SIMPLE_RECEIPT", "EXEMPT", "EXEMPT_RECEIPT", "NONE"}


def guess_expense_category(text: str) -> str:
    low = (text or "").lower()
    if not low.strip():
        return "other"
    for cat, kws in CATEGORY_KEYWORDS:
        if any(k in low for k in kws):
            return cat
    return "other"


def _check_magic(ext: str, raw: bytes) -> bool:
    if ext == ".pdf":
        return raw.startswith(b"%PDF")
    if ext == ".png":
        return raw.startswith(b"\x89PNG")
    if ext in (".jpg", ".jpeg"):
        return raw.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def receipts_root(branch: str) -> Path:
    b_id = normalize_branch_id(branch)
    root = Path(pool().pool_dir) / "uploads" / "outlays" / b_id
    root.mkdir(parents=True, exist_ok=True)
    return root


def save_outlay_receipt(outlay: Outlay, filename: str, content_b64: str) -> Dict[str, Any]:
    """지출 1건에 영수증·증빙 파일(PDF/JPG/PNG/WEBP, 10MB 이하)을 안전하게 저장한다."""
    safe_name = os.path.basename((filename or "").strip())
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_RECEIPT_EXT:
        raise DomainError("PDF, JPG, PNG, WEBP 파일만 첨부할 수 있습니다.")
    b64 = (content_b64 or "").strip()
    if "," in b64 and b64.lower().startswith("data:"):
        b64 = b64.split(",", 1)[1]
    try:
        raw = base64.b64decode(b64, validate=False)
    except Exception as exc:
        raise DomainError("파일 데이터를 해석할 수 없습니다.") from exc
    if not raw:
        raise DomainError("빈 파일입니다.")
    if len(raw) > MAX_RECEIPT_BYTES:
        raise DomainError("영수증 파일은 10MB 이하만 첨부할 수 있습니다.")
    if not _check_magic(ext, raw):
        raise DomainError("파일 내용이 확장자와 일치하지 않습니다.")

    sha = hashlib.sha256(raw).hexdigest()
    for existing in outlay.receipt_files:
        if existing.get("sha256") == sha:
            return existing

    fid = f"rcp_{uuid4().hex[:10]}"
    stored_name = f"{outlay.id}_{fid}_{sha[:12]}{ext}"
    dest = receipts_root(outlay.branch) / stored_name
    dest.write_bytes(raw)
    meta = {
        "id": fid,
        "filename": safe_name or f"receipt{ext}",
        "stored_name": stored_name,
        "size": len(raw),
        "sha256": sha,
        "mime": RECEIPT_MIME.get(ext, "application/octet-stream"),
        "uploaded_at": datetime.now().isoformat(timespec="seconds"),
    }
    outlay.receipt_files = [*(outlay.receipt_files or []), meta]
    outlay.save(action="outlay_receipt_attached", app_source="rent3_lessor")
    return meta


def resolve_outlay_receipt_path(outlay: Outlay, file_id: str) -> Tuple[Path, Dict[str, Any]]:
    meta = next((f for f in (outlay.receipt_files or []) if f.get("id") == file_id), None)
    if not meta:
        raise DomainError("첨부된 영수증 파일을 찾을 수 없습니다.")
    stored = os.path.basename(str(meta.get("stored_name") or ""))
    root = receipts_root(outlay.branch).resolve()
    target = (root / stored).resolve()
    if target.parent != root or not target.is_file():
        raise DomainError("저장된 영수증 파일을 찾을 수 없습니다.")
    return target, meta


def delete_outlay_receipt(outlay: Outlay, file_id: str) -> Dict[str, Any]:
    meta = next((f for f in (outlay.receipt_files or []) if f.get("id") == file_id), None)
    if not meta:
        raise DomainError("첨부된 영수증 파일을 찾을 수 없습니다.")
    stored = os.path.basename(str(meta.get("stored_name") or ""))
    root = receipts_root(outlay.branch).resolve()
    target = (root / stored).resolve()
    if target.parent == root and target.is_file():
        try:
            target.unlink()
        except OSError:
            pass
    outlay.receipt_files = [f for f in (outlay.receipt_files or []) if f.get("id") != file_id]
    outlay.save(action="outlay_receipt_deleted", app_source="rent3_lessor")
    return meta


def is_corp_period_locked(branch: str, ym: str) -> Optional[str]:
    """해당 지점이 법인 DB에 연결돼 있고 ym(YYYY-MM)이 마감 잠금 상태이면 잠금 안내 문구를 반환한다."""
    if not ym or len(ym) < 7:
        return None
    ym7 = ym[:7]
    db_path = os.path.join(corp_dir(), "corp.db")
    if not os.path.isfile(db_path):
        return None
    b_id = normalize_branch_id(branch)
    try:
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        try:
            tbl = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='period_locks'").fetchone()
            if not tbl:
                return None
            ent = conn.execute("SELECT id, name FROM entities WHERE source_ref=?", (b_id,)).fetchone()
            if not ent:
                return None
            lock = conn.execute(
                "SELECT locked_by, locked_at, note FROM period_locks WHERE entity_id=? AND ym=?",
                (ent["id"], ym7),
            ).fetchone()
            if lock:
                return f"{ym7}월은 법인({ent['name']}) 세무 마감 잠금 상태입니다. 수정하려면 법인 임대 관리 ▸ 보고 탭에서 대표가 마감을 해제해 주세요."
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    return None


def _existing_outlay_keys(branch: str) -> set:
    b_id = normalize_branch_id(branch)
    return {(o.expense_date, int(o.amount or 0)) for o in Outlay.find(branch=b_id)}


def _parse_kr_date(val: Any) -> Optional[str]:
    if isinstance(val, datetime):
        return val.date().isoformat()
    if isinstance(val, date):
        return val.isoformat()
    s = str(val or "").strip()
    if not s:
        return None
    m = re.search(r"(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})", s)
    if m:
        try:
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        except ValueError:
            return None
    m2 = re.search(r"(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)", s)
    if m2:
        try:
            return date(int(m2[1]), int(m2[2]), int(m2[3])).isoformat()
        except ValueError:
            return None
    return None


def _parse_int(val: Any) -> int:
    if isinstance(val, bool):
        return 0
    if isinstance(val, (int, float)):
        return int(round(val))
    t = re.sub(r"[,\s원₩]", "", str(val or "").strip())
    if re.fullmatch(r"-?\d+(?:\.\d+)?", t):
        return int(round(float(t)))
    return 0


# ---------- 카드·통장 CSV / XLSX 일괄 파싱 ----------
STMT_HEADER_ALIASES = {
    "date": ("거래일시", "거래일자", "거래일", "승인일자", "승인일시", "승인일", "이용일자", "이용일시", "이용일", "매출일자", "결제일자", "일자", "날짜", "date"),
    "merchant": ("가맹점명", "가맹점", "이용가맹점", "적요", "기재내용", "거래내용", "내용", "거래처", "거래처명", "받는분", "상호", "이용내역", "merchant", "vendor", "title"),
    "out_amount": ("출금액", "출금금액", "출금", "찾으신금액", "지출금액", "지출"),
    "card_amount": ("이용금액", "승인금액", "결제금액", "청구금액", "매출금액", "거래금액", "금액", "합계", "합계금액", "amount"),
    "biz_no": ("사업자번호", "사업자등록번호", "가맹점사업자번호"),
    "status": ("상태", "승인구분", "취소여부", "매입상태", "거래구분"),
    "memo": ("메모", "비고", "업종", "가맹점업종", "업종명", "memo"),
}


def _decode_csv_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp949", "euc-kr", "utf-8"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise DomainError("CSV 파일 인코딩을 읽을 수 없습니다(UTF-8 또는 CP949/EUC-KR 지원).")


def _read_statement_rows(raw: bytes, filename: str) -> List[List[Any]]:
    ext = Path(filename or "").suffix.lower()
    if ext in (".xlsx", ".xlsm"):
        try:
            import openpyxl  # type: ignore[import-untyped]
        except ImportError as exc:
            raise DomainError("서버에 엑셀(openpyxl) 모듈이 없어 CSV로 저장 후 올려 주세요.") from exc
        try:
            wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
            ws = wb.active
            if ws is None:
                return []
            rows = [list(r) for r in ws.iter_rows(values_only=True)]
            wb.close()
            return rows
        except Exception as exc:
            raise DomainError(f"엑셀(.xlsx) 파일을 읽지 못했습니다: {type(exc).__name__}") from exc
    if ext == ".xls":
        raise DomainError("구형 .xls 파일은 엑셀에서 .xlsx 또는 .csv로 '다른 이름으로 저장'한 뒤 올려 주세요.")
    text = _decode_csv_bytes(raw)
    return list(csv.reader(io.StringIO(text)))


def _norm_header(cell: Any) -> str:
    return re.sub(r"[\s\(\)\[\]_\-]", "", str(cell or "").strip()).lower()


def parse_expense_statement(raw: bytes, filename: str, branch: str) -> Dict[str, Any]:
    """법인카드·법인통장 CSV/XLSX 거래내역을 지출 후보 목록으로 파싱하고 중복·분류를 자동 판별한다."""
    if not raw:
        raise DomainError("비어 있는 파일입니다.")
    if len(raw) > MAX_RECEIPT_BYTES:
        raise DomainError("파일 크기는 10MB 이하만 가능합니다.")
    rows = _read_statement_rows(raw, filename)
    if not rows:
        raise DomainError("파일에 거래 데이터가 없습니다.")

    alias_norm = {k: {_norm_header(a) for a in vals} for k, vals in STMT_HEADER_ALIASES.items()}
    best_score, hi = -1, None
    for idx, r in enumerate(rows[:30]):
        normed = [_norm_header(c) for c in r]
        has_date = any(c in alias_norm["date"] for c in normed)
        has_merch = any(c in alias_norm["merchant"] for c in normed)
        has_amt = any(c in alias_norm["out_amount"] or c in alias_norm["card_amount"] for c in normed)
        score = int(has_date) * 3 + int(has_merch) * 2 + int(has_amt) * 3
        if score > best_score and has_date and has_amt:
            best_score, hi = score, idx

    if hi is None:
        raise DomainError(
            "거래일자와 출금액/이용금액 열을 찾지 못했습니다.",
            hint="은행·카드사에서 내려받은 거래내역 CSV 또는 .xlsx 파일인지 확인해 주세요.",
        )

    head = [_norm_header(c) for c in rows[hi]]

    def find_col(key: str) -> Optional[int]:
        for i, h in enumerate(head):
            if h in alias_norm[key]:
                return i
        return None

    c_date = find_col("date")
    c_merch = find_col("merchant")
    c_out = find_col("out_amount")
    c_card = find_col("card_amount")
    c_biz = find_col("biz_no")
    c_status = find_col("status")
    c_memo = find_col("memo")

    is_bank = c_out is not None
    c_amt = c_out if is_bank else c_card
    detected_source = "BANK" if is_bank else "CARD"
    default_evidence = "SIMPLE_RECEIPT" if is_bank else "CARD"

    existing_keys = _existing_outlay_keys(branch)
    seen_in_file: set = set()
    items: List[Dict[str, Any]] = []
    skipped = 0

    for line_no, r in enumerate(rows[hi + 1:], start=hi + 2):
        if not any(str(c or "").strip() for c in r):
            continue
        dt = _parse_kr_date(r[c_date]) if (c_date is not None and c_date < len(r)) else None
        amt = _parse_int(r[c_amt]) if (c_amt is not None and c_amt < len(r)) else 0
        if not dt or amt <= 0:
            skipped += 1
            continue
        status_txt = str(r[c_status] or "").strip() if (c_status is not None and c_status < len(r)) else ""
        if any(w in status_txt for w in ("취소", "거절", "실패", "환불")):
            skipped += 1
            continue
        merch = str(r[c_merch] or "").strip() if (c_merch is not None and c_merch < len(r)) else ""
        memo = str(r[c_memo] or "").strip() if (c_memo is not None and c_memo < len(r)) else ""
        biz_no = str(r[c_biz] or "").strip() if (c_biz is not None and c_biz < len(r)) else ""
        title = merch or memo or ("통장 출금" if is_bank else "법인카드 결제")
        cat = guess_expense_category(f"{merch} {memo}")
        dup = (dt, amt) in existing_keys or (dt, amt, title) in seen_in_file
        seen_in_file.add((dt, amt, title))
        items.append({
            "line": line_no,
            "expense_date": dt,
            "category": cat,
            "category_label": EXPENSE_CATEGORIES.get(cat, cat),
            "title": title[:80],
            "amount": amt,
            "vendor": merch[:60],
            "vendor_business_number": biz_no[:20],
            "vendor_tax_type": "GENERAL",
            "evidence_type": default_evidence,
            "usage_scope": "COMMON",
            "memo": memo[:120],
            "duplicate": dup,
        })

    return {
        "detected_source": detected_source,
        "filename": os.path.basename(filename or ""),
        "items": items,
        "skipped": skipped,
        "duplicate_count": sum(1 for i in items if i["duplicate"]),
        "total_amount": sum(i["amount"] for i in items),
    }


# ---------- AI 영수증 · 연간 납부내역 OCR ----------
EXPENSE_OCR_PROMPT = f"""당신은 한국의 임대사업자·법인 회계 담당 보조 AI입니다.
첨부된 이미지 또는 PDF 문서는 영수증, 세금계산서, 카드전표, 또는 한전(전기)·상수도·도시가스 등의 월별/연간 납부내역서입니다.
문서에 있는 **지출 항목을 모두** 추출해 아래 JSON 형식으로만 답하세요(마크다운 설명 금지).
- 단일 영수증이면 items 배열에 1건, 월별/연간 납부내역서(예: 1월~12월 전기요금)이면 **각 월별(일자별) 행을 빠짐없이 개별 항목으로** 넣으세요.
- 합계/총계 행은 items에 넣지 마세요.
- category 는 반드시 다음 코드 중 가장 적절한 하나를 고르세요:
  {", ".join(f"{k}({v})" for k, v in EXPENSE_CATEGORIES.items())}
- evidence_type 은 TAX_INVOICE(세금계산서), CARD(카드전표), CASH_RECEIPT(현금영수증), SIMPLE_RECEIPT(간이영수증·계좌이체), EXEMPT(면세·청첩장) 중 하나.

JSON 형식:
{{
  "summary": "문서 요약 한 줄 (예: 2026년 공동전기요금 월별 납부내역 12건)",
  "items": [
    {{
      "expense_date": "YYYY-MM-DD (납부일 또는 발행일, 일자 없으면 해당 월 말일)",
      "title": "적요 (예: 2026년 3월 공동전기료)",
      "amount": 123400,
      "category": "electric_common",
      "vendor": "거래처명 (예: 한국전력공사)",
      "vendor_business_number": "사업자번호 또는 빈 문자열",
      "evidence_type": "TAX_INVOICE",
      "memo": "간단 메모"
    }}
  ]
}}"""


def _normalize_ocr_items(raw_items: Any, branch: str) -> List[Dict[str, Any]]:
    if not isinstance(raw_items, list):
        return []
    existing_keys = _existing_outlay_keys(branch)
    seen: set = set()
    today_iso = date_today().isoformat()
    out: List[Dict[str, Any]] = []
    for idx, it in enumerate(raw_items, start=1):
        if not isinstance(it, dict):
            continue
        amt = _parse_int(it.get("amount"))
        if amt <= 0:
            continue
        dt = _parse_kr_date(it.get("expense_date")) or today_iso
        vendor = str(it.get("vendor") or "").strip()[:60]
        title = str(it.get("title") or "").strip()[:80] or vendor or "영수증 지출"
        memo = str(it.get("memo") or "").strip()[:120]
        cat = str(it.get("category") or "").strip()
        if cat not in EXPENSE_CATEGORIES:
            cat = guess_expense_category(f"{title} {vendor} {memo}")
        evid = str(it.get("evidence_type") or "CARD").strip().upper()
        if evid not in VALID_EVIDENCE:
            evid = "CARD"
        biz_no = str(it.get("vendor_business_number") or "").strip()[:20]
        dup = (dt, amt) in existing_keys or (dt, amt, title) in seen
        seen.add((dt, amt, title))
        out.append({
            "line": idx,
            "expense_date": dt,
            "category": cat,
            "category_label": EXPENSE_CATEGORIES.get(cat, cat),
            "title": title,
            "amount": amt,
            "vendor": vendor,
            "vendor_business_number": biz_no,
            "vendor_tax_type": "GENERAL",
            "evidence_type": evid,
            "usage_scope": "COMMON",
            "memo": memo,
            "duplicate": dup,
        })
    return out


def ocr_expense_document(data_url: str, filename: str, branch: str) -> Dict[str, Any]:
    """영수증 사진·PDF 또는 월별/연간 납부내역서를 Gemini AI로 읽어 지출 후보 목록을 반환한다."""
    binary, mime = registry_ai.decode_data_url(data_url)
    client = GeminiClient()
    if not client.is_available:
        return {
            "status": "unavailable",
            "message": "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 읽기를 쓸 수 없습니다. 직접 입력하거나 CSV/엑셀 가져오기를 이용해 주세요.",
            "summary": "",
            "items": [],
        }
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        text = asyncio.run(client.generate_with_image(EXPENSE_OCR_PROMPT, b64, mime_type=mime))
        raw = json.loads(clean_json_markdown(text))
    except Exception as exc:
        return {
            "status": "failed",
            "message": f"영수증 AI 판독에 실패했습니다({type(exc).__name__}). 선명한 사진이나 PDF로 다시 시도해 주세요.",
            "summary": "",
            "items": [],
        }
    if not isinstance(raw, dict) or raw.get("mock"):
        detail = (client.last_error or (raw.get("error_message") if isinstance(raw, dict) else "") or "").strip()
        return {
            "status": "unavailable",
            "message": detail or "AI 서비스를 현재 사용할 수 없습니다. 직접 입력해 주세요.",
            "summary": "",
            "items": [],
        }
    items = _normalize_ocr_items(raw.get("items"), branch)
    return {
        "status": "ok",
        "filename": os.path.basename(filename or ""),
        "summary": str(raw.get("summary") or "").strip(),
        "items": items,
        "duplicate_count": sum(1 for i in items if i["duplicate"]),
        "total_amount": sum(i["amount"] for i in items),
        "message": "" if items else "문서에서 지출 금액 항목을 찾지 못했습니다.",
    }
