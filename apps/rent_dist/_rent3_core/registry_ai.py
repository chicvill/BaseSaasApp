"""
apps/_rent3_core/registry_ai.py — 등기사항증명서(등기부등본)를 Gemini 로 읽어 구조화하고, 위험 신호는 코드로 계산한다.

역할 분담
- Gemini(공용 `shared.ai.gemini_client.GeminiClient`): 글자 읽기와 항목 추출만 한다.
- 이 모듈의 코드: 금액 합산, 소유자 대조, 담보 비율 같은 판단은 전부 직접 계산한다.
  (AI 가 숫자를 틀리게 읽거나 지어낼 수 있으므로 판단을 맡기지 않는다.)

주의: AI 는 서류의 '진위'를 가리지 못한다. 이 결과는 임차인이 인터넷등기소에서 직접 열람한 자료를
읽어 주는 참고용이며, 최종 확인과 책임은 임차인에게 있다.
"""
from __future__ import annotations

import asyncio
import base64
import json
import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from shared.ai.gemini_client import GeminiClient, clean_json_markdown

from .broker import ALLOWED_MIME_TO_EXT, MAX_PHOTO_BYTES

# 참고 기준: (채권최고액 합계 + 이번 보증금) ÷ 건물 가치
RATIO_HIGH = 0.80
RATIO_CAUTION = 0.60
RECENT_TRANSFER_DAYS = 180

PROMPT = """당신은 한국 등기사항증명서(등기부등본) 문서를 읽어 항목을 추출하는 도구입니다.
첨부된 문서를 읽고 아래 JSON 스키마로만 답하세요. 설명이나 마크다운 없이 순수 JSON만 출력합니다.

규칙:
- 문서에 적힌 내용만 옮기세요. 읽을 수 없거나 없는 값은 추측하지 말고 null 또는 빈 배열로 두세요.
- 이미 말소된 등기(말소기준, 말소됨, 취소선, '말소' 표기)는 "cancelled": true 로 표시하세요.
- 금액은 숫자만(원 단위 정수). 콤마·'금'·'원' 글자는 빼세요.
- 날짜는 YYYY-MM-DD.
- 이 문서가 등기사항증명서가 아니면 "document_type"을 "other"로 하세요.

스키마:
{
  "document_type": "registry" 또는 "other",
  "readable": true 또는 false,
  "issue_number": "발급확인번호(없으면 null)",
  "viewed_at": "문서에 찍힌 열람(발급) 일시 YYYY-MM-DD HH:MM (없으면 null)",
  "property_address": "부동산 소재지",
  "owners": [{"name": "소유자 성명", "share": "지분(없으면 null)", "id_front": "소유자 주민등록번호 앞 6자리(YYMMDD)만. 뒷자리는 절대 옮기지 마세요. 없으면 null"}],
  "mortgages": [{"creditor": "근저당권자", "amount": 채권최고액 숫자, "registered_date": "접수일", "cancelled": true/false}],
  "restrictions": [{"type": "압류|가압류|가처분|신탁|경매개시결정|임차권등기|기타", "detail": "요약", "cancelled": true/false}],
  "ownership_transfers": [{"date": "접수일", "cause": "원인(매매, 상속 등)"}],
  "notes": "읽기 어려웠던 부분이나 특이사항(없으면 null)"
}"""


def _client() -> GeminiClient:
    """테스트에서 가짜 클라이언트로 바꿔 끼울 수 있게 분리했다."""
    return GeminiClient()


def _to_int(v: Any) -> int:
    try:
        return int(re.sub(r"[^\d-]", "", str(v))) if v not in (None, "") else 0
    except ValueError:
        return 0


def _norm_name(v: Any) -> str:
    return re.sub(r"\s+", "", re.sub(r"\([^)]*\)", "", str(v or "")))


def _parse_date(v: Any) -> Optional[date]:
    m = re.match(r"^(\d{4})[-./](\d{1,2})[-./](\d{1,2})", str(v or "").strip())
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _norm_dt(v: Any) -> str:
    """열람 일시를 'YYYY-MM-DDTHH:MM'(입력창 형식)으로. 읽을 수 없으면 빈 문자열."""
    m = re.match(r"^\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?", str(v or ""))
    if not m:
        return ""
    try:
        datetime(int(m[1]), int(m[2]), int(m[3]))
    except ValueError:
        return ""
    return f"{int(m[1]):04d}-{int(m[2]):02d}-{int(m[3]):02d}T{int(m[4] or 0):02d}:{m[5] or '00'}"


def decode_data_url(data_url: str):
    m = re.match(r"^data:([a-zA-Z0-9.+/-]+);base64,(.+)$", (data_url or "").strip(), re.DOTALL)
    if not m or m.group(1).lower() not in ALLOWED_MIME_TO_EXT:
        from core.errors import DomainError
        raise DomainError("파일 형식을 읽을 수 없습니다.", hint="PDF 또는 이미지(JPG, PNG, WEBP)를 올려 주세요.")
    try:
        binary = base64.b64decode(m.group(2), validate=False)
    except Exception:
        from core.errors import DomainError
        raise DomainError("파일을 읽지 못했습니다. 다시 선택해 주세요.")
    if not binary:
        from core.errors import DomainError
        raise DomainError("비어 있는 파일입니다.")
    if len(binary) > MAX_PHOTO_BYTES:
        from core.errors import DomainError
        raise DomainError("파일은 최대 10MB 이하만 가능합니다.")
    return binary, m.group(1).lower()


def read_registry(binary: bytes, mime: str) -> Dict[str, Any]:
    """Gemini 에 문서를 보내 항목을 추출한다. 반환: {"status": ok|unavailable|failed, "raw": dict|None, "message": str}"""
    client = _client()
    if not client.is_available:
        return {"status": "unavailable", "raw": None,
                "message": "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 읽기를 쓸 수 없습니다. 직접 입력해 주세요."}
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        # 이 함수는 동기 라우트(스레드풀)에서 호출되므로 실행 중인 이벤트 루프가 없다.
        text = asyncio.run(client.generate_with_image(PROMPT, b64, mime_type=mime))
    except Exception as exc:  # 네트워크·쿼터 등
        return {"status": "failed", "raw": None, "message": f"AI 호출에 실패했습니다: {type(exc).__name__}"}
    try:
        raw = json.loads(clean_json_markdown(text))
    except Exception:
        return {"status": "failed", "raw": None, "message": "AI 응답을 해석하지 못했습니다. 직접 입력해 주세요."}
    if not isinstance(raw, dict) or raw.get("mock"):
        detail = (client.last_error or (raw.get("error_message") if isinstance(raw, dict) else "") or "").strip()
        lower = detail.lower()
        if (mime == "application/pdf" and b"/Encrypt" in binary) or any(
            k in lower for k in ("400", "invalid_argument", "password", "encrypt", "document has no pages")
        ):
            return {
                "status": "failed",
                "raw": None,
                "message": "보안(암호화) 처리된 PDF 문서여서 AI가 읽지 못했습니다. 화면 캡처(사진) 또는 [PDF로 인쇄]한 파일로 다시 올려 주세요.",
            }
        return {
            "status": "unavailable",
            "raw": None,
            "message": detail or "AI 서비스를 쓸 수 없는 상태입니다(키 또는 쿼터). 직접 입력해 주세요.",
        }
    return {"status": "ok", "raw": raw, "message": ""}


def normalize(raw: Dict[str, Any]) -> Dict[str, Any]:
    """AI 가 준 값을 형식을 맞춰 정리하고, 합계·여부는 AI 의 말이 아니라 목록에서 코드로 계산한다."""
    owners = [
        {"name": str(o.get("name") or "").strip(), "share": (str(o.get("share")).strip() if o.get("share") else ""),
         "id_front": "".join(ch for ch in str(o.get("id_front") or "") if ch.isdigit())[:6]}
        for o in (raw.get("owners") or []) if isinstance(o, dict) and str(o.get("name") or "").strip()
    ]
    mortgages = []
    for m in raw.get("mortgages") or []:
        if not isinstance(m, dict):
            continue
        mortgages.append({
            "creditor": str(m.get("creditor") or "").strip(),
            "amount": _to_int(m.get("amount")),
            "registered_date": str(m.get("registered_date") or "").strip(),
            "cancelled": bool(m.get("cancelled")),
        })
    restrictions = []
    for r in raw.get("restrictions") or []:
        if not isinstance(r, dict):
            continue
        restrictions.append({
            "type": str(r.get("type") or "기타").strip(),
            "detail": str(r.get("detail") or "").strip(),
            "cancelled": bool(r.get("cancelled")),
        })
    transfers = [
        {"date": str(t.get("date") or "").strip(), "cause": str(t.get("cause") or "").strip()}
        for t in (raw.get("ownership_transfers") or []) if isinstance(t, dict)
    ]
    active_m = [m for m in mortgages if not m["cancelled"]]
    active_r = [r for r in restrictions if not r["cancelled"]]
    return {
        "document_type": "registry" if raw.get("document_type") == "registry" else "other",
        "readable": bool(raw.get("readable", True)),
        "issue_number": str(raw.get("issue_number") or "").strip(),
        "viewed_at": _norm_dt(raw.get("viewed_at")),
        "property_address": str(raw.get("property_address") or "").strip(),
        "owners": owners,
        "owner_name": ", ".join(o["name"] for o in owners),
        "mortgages": mortgages,
        "mortgage_count": len(active_m),
        "mortgage_total": sum(int(m["amount"]) for m in active_m),
        "restrictions": restrictions,
        "seizure_or_trust": "있음" if active_r else "없음",
        "ownership_transfers": transfers,
        "notes": str(raw.get("notes") or "").strip(),
    }


def assess_risks(ex: Dict[str, Any], *, lessor_names: List[str], deposit: int, property_value: int,
                 today: Optional[date] = None) -> List[Dict[str, str]]:
    """코드로 계산하는 위험 신호. level: high | caution | info"""
    today = today or date.today()
    risks: List[Dict[str, str]] = []

    if ex["document_type"] != "registry":
        risks.append({"level": "high", "code": "NOT_REGISTRY",
                      "text": "등기사항증명서가 아닌 문서로 보입니다. 인터넷등기소에서 받은 PDF를 올려 주세요."})
        return risks
    if not ex["readable"]:
        risks.append({"level": "caution", "code": "UNREADABLE",
                      "text": "글자가 흐려 일부를 읽지 못했습니다. 아래 값을 원본과 꼼꼼히 대조해 주세요."})

    active = [r for r in ex["restrictions"] if not r["cancelled"]]
    for r in active:
        risks.append({"level": "high", "code": "RESTRICTION",
                      "text": f"{r['type']} 등기가 있습니다{(' — ' + r['detail']) if r['detail'] else ''}. 계약 전 반드시 전문가와 확인하세요."})

    names = {_norm_name(n) for n in lessor_names if n}
    if ex["owner_name"] and names and not any(_norm_name(o["name"]) in names for o in ex["owners"]):
        risks.append({"level": "high", "code": "OWNER_MISMATCH",
                      "text": f"등기부의 소유자({ex['owner_name']})가 임대인과 다릅니다. 대리 계약이면 위임장·인감증명서를 확인하세요."})
    elif len(ex["owners"]) > 1:
        risks.append({"level": "caution", "code": "MULTI_OWNER",
                      "text": "공동 소유입니다. 모든 소유자의 동의(또는 위임)가 있는지 확인하세요."})

    if property_value > 0:
        ratio = (ex["mortgage_total"] + max(deposit, 0)) / property_value
        pct = f"{ratio * 100:.0f}%"
        base = (f"채권최고액 합계 {ex['mortgage_total']:,}원 + 보증금 {deposit:,}원 = 건물 가치 "
                f"{property_value:,}원의 {pct}")
        if ratio >= RATIO_HIGH:
            risks.append({"level": "high", "code": "LTV_HIGH",
                          "text": f"{base}. 경매가 되면 보증금을 돌려받지 못할 위험이 큽니다(참고 기준 {int(RATIO_HIGH * 100)}%)."})
        elif ratio >= RATIO_CAUTION:
            risks.append({"level": "caution", "code": "LTV_CAUTION",
                          "text": f"{base}. 여유가 크지 않습니다(참고 기준 {int(RATIO_CAUTION * 100)}% 이상)."})
        else:
            risks.append({"level": "info", "code": "LTV_OK", "text": f"{base}."})
    elif ex["mortgage_total"] > 0:
        risks.append({"level": "caution", "code": "NO_VALUE",
                      "text": f"채권최고액 합계는 {ex['mortgage_total']:,}원입니다. 건물 가치 정보가 없어 비율은 계산하지 못했습니다."})

    dates = [d for d in (_parse_date(t["date"]) for t in ex["ownership_transfers"]) if d]
    if dates:
        latest = max(dates)
        if (today - latest).days <= RECENT_TRANSFER_DAYS:
            risks.append({"level": "caution", "code": "RECENT_TRANSFER",
                          "text": f"최근 {RECENT_TRANSFER_DAYS}일 안({latest.isoformat()})에 소유권이 바뀌었습니다. 매매 경위를 확인하세요."})

    if not any(r["level"] in ("high", "caution") for r in risks):
        risks.append({"level": "info", "code": "NO_FLAG",
                      "text": "AI가 읽은 범위에서 눈에 띄는 위험 신호는 없습니다. 그래도 인터넷등기소 원본과 직접 대조하세요."})
    return risks


def analyze(binary: bytes, mime: str, *, lessor_names: List[str], deposit: int, property_value: int) -> Dict[str, Any]:
    res = read_registry(binary, mime)
    if res["status"] != "ok":
        return {"status": res["status"], "message": res["message"], "extracted": None, "risks": [], "plain_summary": ""}
    ex = normalize(res["raw"])
    risks = assess_risks(ex, lessor_names=lessor_names, deposit=deposit, property_value=property_value)
    from . import contract_ai
    summary = contract_ai.plain_registry_summary(ex, risks, deposit=deposit, lessor_names=lessor_names)
    return {
        "status": "ok",
        "message": "",
        "extracted": ex,
        "risks": risks,
        "plain_summary": summary,
        "analyzed_at": datetime.now().isoformat(timespec="seconds"),
    }


BIZ_REG_PROMPT = """당신은 한국 사업자등록증(또는 주택임대사업자 등록증) 문서를 읽어 항목을 추출하는 도구입니다.
첨부된 사진 또는 PDF를 읽고 아래 JSON 스키마로만 답하세요. 설명이나 마크다운 없이 순수 JSON만 출력합니다.

규칙:
- 문서에 적힌 내용만 옮기세요. 읽을 수 없거나 없는 값은 추측하지 말고 null 로 두세요.
- 주민등록번호 뒷자리는 절대 옮기지 마세요.
- 사업자등록번호는 하이픈 포함 10자리 숫자(예: 123-45-67890)로 적으세요.
- 날짜는 YYYY-MM-DD 형식.
- 이 문서가 사업자등록증이 아니면 "document_type"을 "other"로 하세요.

스키마:
{
  "document_type": "business_registration" 또는 "other",
  "readable": true 또는 false,
  "business_number": "등록번호 XXX-XX-XXXXX (없으면 null)",
  "company_name": "상호 또는 법인명 (없으면 null)",
  "representative_name": "성명(대표자) (없으면 null)",
  "opening_date": "개업연월일 YYYY-MM-DD (없으면 null)",
  "business_address": "사업장 소재지 (없으면 null)",
  "business_type": "업태 (없으면 null)",
  "business_item": "종목 (없으면 null)",
  "tax_type": "일반과세자|간이과세자|면세사업자|법인사업자|기타 중 하나",
  "issue_number": "문서확인번호 또는 발급번호(없으면 null)"
}"""


def read_bizreg(binary: bytes, mime: str) -> Dict[str, Any]:
    """Gemini 로 사업자등록증을 읽어 항목을 추출한다."""
    client = _client()
    if not client.is_available:
        return {"status": "unavailable", "raw": None,
                "message": "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 읽기를 쓸 수 없습니다. 사업자등록번호를 직접 입력해 주세요."}
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        text = asyncio.run(client.generate_with_image(BIZ_REG_PROMPT, b64, mime_type=mime))
    except Exception as exc:
        return {"status": "failed", "raw": None, "message": f"AI 호출에 실패했습니다: {type(exc).__name__}"}
    try:
        raw = json.loads(clean_json_markdown(text))
    except Exception:
        return {"status": "failed", "raw": None, "message": "AI 응답을 해석하지 못했습니다. 직접 입력해 주세요."}
    if not isinstance(raw, dict) or raw.get("mock"):
        return {"status": "unavailable", "raw": None,
                "message": "AI 서비스를 쓸 수 없는 상태입니다. 사업자등록번호를 직접 입력해 주세요."}
    return {"status": "ok", "raw": raw, "message": ""}


def normalize_bizreg(raw: Dict[str, Any]) -> Dict[str, Any]:
    digits = "".join(ch for ch in str(raw.get("business_number") or "") if ch.isdigit())
    fmt_biz = f"{digits[:3]}-{digits[3:5]}-{digits[5:10]}" if len(digits) == 10 else str(raw.get("business_number") or "").strip()
    return {
        "document_type": "business_registration" if raw.get("document_type") == "business_registration" else "other",
        "readable": bool(raw.get("readable", True)),
        "business_number": fmt_biz,
        "company_name": str(raw.get("company_name") or "").strip(),
        "representative_name": str(raw.get("representative_name") or "").strip(),
        "opening_date": str(raw.get("opening_date") or "").strip(),
        "business_address": str(raw.get("business_address") or "").strip(),
        "business_type": str(raw.get("business_type") or "").strip(),
        "business_item": str(raw.get("business_item") or "").strip(),
        "tax_type": str(raw.get("tax_type") or "").strip(),
        "issue_number": str(raw.get("issue_number") or "").strip(),
    }


def analyze_bizreg(binary: bytes, mime: str) -> Dict[str, Any]:
    res = read_bizreg(binary, mime)
    if res["status"] != "ok":
        return {"status": res["status"], "message": res["message"], "extracted": None}
    return {
        "status": "ok",
        "message": "",
        "extracted": normalize_bizreg(res["raw"]),
        "analyzed_at": datetime.now().isoformat(timespec="seconds"),
    }


BUILDING_LEDGER_PROMPT = """당신은 한국 건축물대장(총괄표제부, 일반건축물대장, 집합건축물대장 표제부·전유부 등) 문서를 읽어 항목을 추출하는 도구입니다.
첨부된 문서를 읽고 아래 JSON 스키마로만 답하세요. 설명이나 마크다운 없이 순수 JSON만 출력합니다.

규칙:
- 문서에 적힌 내용만 옮기세요. 읽을 수 없거나 없는 값은 null 또는 빈 문자열로 두세요.
- 상단이나 우측, 변동사항란에 '위반건축물' 표기 또는 시정명령·무단증축·불법용도변경 등 위반 내역이 적혀 있으면 "is_violating_building": true 로 표시하세요.
- 면적은 숫자만(㎡ 단위 실수). 평수로 환산하지 마세요.
- 날짜는 YYYY-MM-DD (사용승인일).
- 이 문서가 건축물대장이 아니면 "document_type": "other" 로 하세요.

스키마:
{
  "document_type": "building_ledger" 또는 "other",
  "readable": true 또는 false,
  "ledger_kind": "집합건축물대장(전유부)|집합건축물대장(표제부)|일반건축물대장|총괄표제부|기타",
  "property_address": "대지위치 / 도로명주소",
  "building_name": "건물명(없으면 null)",
  "ho_name": "호명칭(예: 403호, 없으면 null)",
  "is_violating_building": true 또는 false,
  "violation_detail": "위반건축물 표기 또는 위반 내용 요약(없으면 null)",
  "main_use": "주용도(예: 단독주택(다가구주택), 공동주택(다세대주택), 업무시설(오피스텔), 제2종근린생활시설)",
  "unit_use": "전유부/해당 호실 용도(예: 다세대주택, 사무소, 근린생활시설, 없으면 null)",
  "housing_type": "다가구주택|다세대주택|연립주택|아파트|오피스텔|단독주택|근린생활시설|기타",
  "exclusive_area_sqm": 전유면적 숫자(㎡, 없으면 null),
  "approval_date": "사용승인일 YYYY-MM-DD(없으면 null)",
  "owner_name": "소유자 성명(복수면 쉼표 구분, 없으면 null)",
  "notes": "읽기 어려웠던 부분이나 특이사항(없으면 null)"
}"""


def _to_float_sqm(val: Any) -> Optional[float]:
    if val in (None, ""):
        return None
    m = re.search(r"\d+(?:\.\d+)?", str(val).replace(",", ""))
    if not m:
        return None
    try:
        return round(float(m.group(0)), 2)
    except ValueError:
        return None


def read_building_ledger(binary: bytes, mime: str) -> Dict[str, Any]:
    """Gemini 에 건축물대장 문서를 보내 항목을 추출한다."""
    client = _client()
    if not client.is_available:
        return {
            "status": "unavailable",
            "raw": None,
            "message": "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 읽기를 쓸 수 없습니다.",
        }
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        text = asyncio.run(client.generate_with_image(BUILDING_LEDGER_PROMPT, b64, mime_type=mime))
    except Exception as exc:
        return {"status": "failed", "raw": None, "message": f"AI 호출에 실패했습니다: {type(exc).__name__}"}
    try:
        raw = json.loads(clean_json_markdown(text))
    except Exception:
        return {"status": "failed", "raw": None, "message": "AI 응답을 해석하지 못했습니다. 선명한 파일로 다시 시도해 주세요."}
    if not isinstance(raw, dict) or raw.get("mock"):
        detail = (client.last_error or (raw.get("error_message") if isinstance(raw, dict) else "") or "").strip()
        lower = detail.lower()
        if (mime == "application/pdf" and b"/Encrypt" in binary) or any(
            k in lower for k in ("400", "invalid_argument", "password", "encrypt", "document has no pages")
        ):
            return {
                "status": "failed",
                "raw": None,
                "message": "보안(암호화) 처리된 PDF 문서여서 AI가 읽지 못했습니다. 화면 캡처(사진) 또는 [PDF로 인쇄]한 파일로 올려 주세요.",
            }
        return {
            "status": "unavailable",
            "raw": None,
            "message": detail or "AI 서비스를 쓸 수 없는 상태입니다(키 또는 쿼터).",
        }
    return {"status": "ok", "raw": raw, "message": ""}


def normalize_building_ledger(raw: Dict[str, Any]) -> Dict[str, Any]:
    sqm = _to_float_sqm(raw.get("exclusive_area_sqm"))
    pyeong = round(sqm / 3.3058, 1) if sqm and sqm > 0 else None
    app_d = _parse_date(raw.get("approval_date"))
    return {
        "document_type": "building_ledger" if raw.get("document_type") == "building_ledger" else "other",
        "readable": bool(raw.get("readable", True)),
        "ledger_kind": str(raw.get("ledger_kind") or "").strip(),
        "property_address": str(raw.get("property_address") or "").strip(),
        "building_name": str(raw.get("building_name") or "").strip(),
        "ho_name": str(raw.get("ho_name") or "").strip(),
        "is_violating_building": bool(raw.get("is_violating_building")),
        "violation_detail": str(raw.get("violation_detail") or "").strip(),
        "main_use": str(raw.get("main_use") or "").strip(),
        "unit_use": str(raw.get("unit_use") or "").strip(),
        "housing_type": str(raw.get("housing_type") or "").strip(),
        "exclusive_area_sqm": sqm,
        "exclusive_area_pyeong": pyeong,
        "approval_date": app_d.isoformat() if app_d else str(raw.get("approval_date") or "").strip(),
        "owner_name": str(raw.get("owner_name") or "").strip(),
        "notes": str(raw.get("notes") or "").strip(),
    }


def assess_building_risks(
    ex: Dict[str, Any],
    *,
    lessor_names: List[str],
    is_commercial: bool = False,
    today: Optional[date] = None,
) -> List[Dict[str, str]]:
    today = today or date.today()
    risks: List[Dict[str, str]] = []

    if ex["document_type"] != "building_ledger":
        risks.append({
            "level": "high",
            "code": "NOT_BUILDING_LEDGER",
            "text": "건축물대장이 아닌 문서로 보입니다. 정부24/세움터에서 발급한 건축물대장을 올려 주세요.",
        })
        return risks

    if not ex["readable"]:
        risks.append({
            "level": "caution",
            "code": "UNREADABLE",
            "text": "글자가 흐려 일부를 읽지 못했습니다. 원본과 대조해 주세요.",
        })

    if ex["is_violating_building"]:
        detail = f" ({ex['violation_detail']})" if ex["violation_detail"] else ""
        risks.append({
            "level": "high",
            "code": "VIOLATING_BUILDING",
            "text": f"위반건축물 표기가 감지되었습니다{detail}. 전세대출·보증보험 가입이 제한될 수 있습니다.",
        })

    combined_use = f"{ex['main_use']} {ex['unit_use']} {ex['housing_type']}"
    residential_keywords = ("주택", "아파트", "다세대", "다가구", "연립", "도시형")
    commercial_keywords = ("근린생활", "근생", "사무소", "소매점", "점포", "상가", "업무시설")

    if not is_commercial:
        unit_text = ex["unit_use"] or ex["main_use"]
        has_commercial = any(k in unit_text for k in commercial_keywords)
        has_residential = any(k in unit_text for k in residential_keywords)
        if has_commercial and not has_residential and "오피스텔" not in combined_use:
            risks.append({
                "level": "high",
                "code": "NON_RESIDENTIAL_USE",
                "text": f"용도가 '{unit_text}'(비주거용 근린생활시설 등)입니다. 주거용 임대 시 불법 용도변경 위험을 확인하세요.",
            })

    if "다가구" in combined_use:
        risks.append({
            "level": "caution",
            "code": "DAGAGU_WARNING",
            "text": "다가구주택입니다. 계약 시 타 호실 선순위 보증금 합계(전입세대열람내역) 안내가 필요합니다.",
        })

    if "오피스텔" in combined_use and not is_commercial:
        risks.append({
            "level": "caution",
            "code": "OFFICETEL_CHECK",
            "text": "오피스텔입니다. 주거용 전입신고 가능 여부 및 특약을 명시하세요.",
        })

    names = {_norm_name(n) for n in lessor_names if n}
    if ex["owner_name"] and names:
        owners = [_norm_name(o) for o in ex["owner_name"].split(",") if o.strip()]
        if owners and not any(o in names for o in owners):
            risks.append({
                "level": "caution",
                "code": "OWNER_MISMATCH",
                "text": f"건축물대장 소유자({ex['owner_name']})가 임대인과 다를 수 있습니다. 등기부등본과 대조해 주세요.",
            })

    app_d = _parse_date(ex["approval_date"])
    if app_d and (today - app_d).days >= 365 * 30:
        years = (today - app_d).days // 365
        risks.append({
            "level": "info",
            "code": "OLD_BUILDING",
            "text": f"사용승인일({app_d.isoformat()}) 기준 약 {years}년 경과 건물입니다.",
        })

    if not any(r["level"] in ("high", "caution") for r in risks):
        risks.append({
            "level": "info",
            "code": "NO_FLAG",
            "text": "위반건축물이나 용도 위반 위험이 보이지 않습니다.",
        })

    return risks


def analyze_building_ledger(
    binary: bytes,
    mime: str,
    *,
    lessor_names: List[str],
    is_commercial: bool = False,
) -> Dict[str, Any]:
    res = read_building_ledger(binary, mime)
    if res["status"] != "ok":
        return {"status": res["status"], "message": res["message"], "extracted": None, "risks": []}
    ex = normalize_building_ledger(res["raw"] or {})
    risks = assess_building_risks(ex, lessor_names=lessor_names, is_commercial=is_commercial)
    return {
        "status": "ok",
        "message": "",
        "extracted": ex,
        "risks": risks,
        "analyzed_at": datetime.now().isoformat(timespec="seconds"),
    }


BROKER_CONTRACT_PROMPT = """당신은 한국 공인중개사가 작성한 주택·상가 임대차계약서(표준임대차계약서) 사진 또는 PDF를 읽어 핵심 계약 조건을 추출하는 도구입니다.
첨부된 문서를 꼼꼼히 읽고 아래 JSON 스키마로만 답하세요. 설명이나 마크다운 없이 순수 JSON만 출력합니다.

규칙:
- 문서에 적힌 내용만 옮기세요. 읽을 수 없거나 없는 항목은 null 로 두세요.
- 주민등록번호 뒷자리 등 민감 식별번호는 절대 출력하지 마세요.
- 금액(보증금·월세·관리비·계약금·청소비)은 모두 원(KRW) 단위 정수로 환산하세요 (예: 500만원 -> 5000000, 30만원 -> 300000, 없으면 null).
- 날짜(계약일·입주일·만기일)는 YYYY-MM-DD 형식.
- 호실 번호는 숫자/호수만 (예: "403호" -> "403").
- 이 문서가 임대차계약서가 아니면 "document_type"을 "other"로 하세요.

스키마:
{
  "document_type": "lease_contract" 또는 "other",
  "readable": true 또는 false,
  "room_no": "호실 번호 숫자만 예: 403 (없으면 null)",
  "lease_type": "월세 또는 전세 (없으면 null)",
  "pay_timing": "후불 또는 선불 (없으면 null)",
  "deposit": 정수 보증금 원화 (없으면 null),
  "monthly_rent": 정수 월세/차임 원화 (없으면 null),
  "maintenance_fee": 정수 관리비 원화 (없으면 null),
  "contract_deposit": 정수 계약금 원화 (없으면 null),
  "cleaning_fee": 정수 퇴실/입주 청소비 원화 (없으면 null),
  "contract_date": "계약 체결일 YYYY-MM-DD (없으면 null)",
  "move_in_date": "입주/인도/임대차 시작일 YYYY-MM-DD (없으면 null)",
  "expiry_date": "임대차 만료일 YYYY-MM-DD (없으면 null)",
  "lease_term_months": 정수 계약기간 개월수 예: 12 또는 24 (없으면 null),
  "tenant_name": "임차인 성명 (없으면 null)",
  "tenant_phone": "임차인 전화번호 예: 010-1234-5678 (없으면 null)",
  "broker_agency_name": "개업공인중개사 사무소 상호 (없으면 null)",
  "broker_agent_name": "대표 공인중개사 성명 (없으면 null)",
  "broker_phone": "중개사무소 연락처 (없으면 null)",
  "special_terms": "주요 특약사항 요약 한두 문장 (없으면 null)"
}"""


def read_broker_contract(binary: bytes, mime: str) -> Dict[str, Any]:
    """Gemini Vision으로 공인중개사 작성 종이 임대차계약서 사진/PDF를 읽어 계약 항목을 추출한다."""
    client = _client()
    if not client.is_available:
        return {
            "status": "unavailable",
            "raw": None,
            "message": "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 사진 읽기를 쓸 수 없습니다. 아래 항목을 직접 입력해 주세요.",
        }
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        text = asyncio.run(client.generate_with_image(BROKER_CONTRACT_PROMPT, b64, mime_type=mime))
    except Exception as exc:
        return {"status": "failed", "raw": None, "message": f"AI 호출에 실패했습니다: {type(exc).__name__}"}
    try:
        raw = json.loads(clean_json_markdown(text))
    except Exception:
        return {"status": "failed", "raw": None, "message": "AI 응답을 해석하지 못했습니다. 선명한 사진으로 다시 시도하거나 직접 입력해 주세요."}
    if not isinstance(raw, dict) or raw.get("mock"):
        return {
            "status": "unavailable",
            "raw": None,
            "message": "AI 서비스를 쓸 수 없는 상태입니다(키 또는 쿼터). 아래 항목을 직접 입력해 주세요.",
        }
    return {"status": "ok", "raw": raw, "message": ""}


def normalize_broker_contract(raw: Dict[str, Any]) -> Dict[str, Any]:
    def _opt_int(val: Any) -> Optional[int]:
        if val is None or val == "":
            return None
        n = _to_int(val)
        return n if n >= 0 else None

    def _opt_date(val: Any) -> str:
        d = _parse_date(val)
        return d.isoformat() if d else ""

    room_raw = str(raw.get("room_no") or "").strip()
    m_rm = re.search(r"([A-Za-z]?\d{2,4})", room_raw)
    room_no = m_rm.group(1) if m_rm else room_raw.replace("호", "").strip()

    lease_raw = str(raw.get("lease_type") or "").strip()
    lease_type = "전세" if "전세" in lease_raw else ("월세" if "월세" in lease_raw else "")
    timing_raw = str(raw.get("pay_timing") or "").strip()
    pay_timing = "선불" if "선불" in timing_raw else ("후불" if "후불" in timing_raw else "")

    move_in = _opt_date(raw.get("move_in_date"))
    expiry = _opt_date(raw.get("expiry_date"))
    c_date = _opt_date(raw.get("contract_date"))
    months = _opt_int(raw.get("lease_term_months"))
    if (not months or months <= 0) and move_in and expiry:
        d1, d2 = _parse_date(move_in), _parse_date(expiry)
        if d1 and d2 and d2 > d1:
            est = round((d2 - d1).days / 30.4375)
            if 1 <= est <= 120:
                months = int(est)

    out: Dict[str, Any] = {
        "document_type": "lease_contract" if raw.get("document_type") == "lease_contract" else "other",
        "readable": bool(raw.get("readable", True)),
        "room_no": room_no,
        "lease_type": lease_type,
        "pay_timing": pay_timing,
        "deposit": _opt_int(raw.get("deposit")),
        "monthly_rent": _opt_int(raw.get("monthly_rent")),
        "maintenance_fee": _opt_int(raw.get("maintenance_fee")),
        "contract_deposit": _opt_int(raw.get("contract_deposit")),
        "cleaning_fee": _opt_int(raw.get("cleaning_fee")),
        "contract_date": c_date,
        "move_in_date": move_in,
        "expiry_date": expiry,
        "lease_term_months": months,
        "tenant_name": str(raw.get("tenant_name") or "").strip(),
        "tenant_phone": str(raw.get("tenant_phone") or "").strip(),
        "broker_agency_name": str(raw.get("broker_agency_name") or "").strip(),
        "broker_agent_name": str(raw.get("broker_agent_name") or "").strip(),
        "broker_phone": str(raw.get("broker_phone") or "").strip(),
        "special_terms": str(raw.get("special_terms") or "").strip(),
    }
    return out


def analyze_broker_contract(binary: bytes, mime: str) -> Dict[str, Any]:
    res = read_broker_contract(binary, mime)
    if res["status"] != "ok":
        return {"status": res["status"], "message": res["message"], "extracted": None}
    return {
        "status": "ok",
        "message": "",
        "extracted": normalize_broker_contract(res["raw"] or {}),
        "analyzed_at": datetime.now().isoformat(timespec="seconds"),
    }


