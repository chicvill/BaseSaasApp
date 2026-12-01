"""
apps/rent_dist/_rent3_core/ai_menu_router.py — 로그인 역할(임대인·임차인·관리인)별 AI 메뉴 카탈로그 라우터.

설계 원칙:
  1. 역할 격리: 로그인한 역할(lessor / tenant / admin)에 허용된 메뉴 카탈로그만 검색·AI 후보로 넘긴다.
     다른 역할의 메뉴나 서비스는 후보에 아예 포함되지 않으므로 권한 밖 이동·안내가 원천 차단된다.
  2. 메뉴 우선 → Knowledge Pool 폴백:
     - 구체적인 수치·호실·월 질의(예: "11월 수납 목표액은?", "403호 만기일", "안동기 수납")는 데이터 조회로 보낸다.
     - 그 외 메뉴 실행·이동 의도(예: "만기확인", "계약 끝나는 사람한테 연락하기", "비밀번호 바꾸기")는
       1단계(0ms 카탈로그 키워드/표현 매칭) → 2단계(GEMINI_API_KEY 있을 때 역할별 메뉴 목록 AI 분류)를 거쳐
       해당 메뉴 ID를 반환하고, Knowledge Pool 조회는 실행하지 않는다.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Any, Dict, List, Optional

MenuEntry = Dict[str, Any]

MENU_CATALOG: Dict[str, List[MenuEntry]] = {
    "lessor": [
        {
            "id": "expiry",
            "label": "만기 통보",
            "desc": "입주 호실 만기 현황 확인, 만기 6~2개월 법정 통보, 전출계획 확인, 연장 재계약 예고",
            "keywords": ["만기", "전출계획", "계약끝", "계약종료", "계약만료", "연장예고", "재계약예고", "만기확인", "만기현황", "만기통보", "만기연락", "만기안내"],
        },
        {
            "id": "notice",
            "label": "일괄 납입 통보",
            "desc": "납입일 3일 전 사전 안내 및 미납 호실 일괄 독촉 문자 발송",
            "keywords": ["납입통보", "일괄통보", "미납통보", "납부독촉", "월세독촉", "안낸사람문자", "안낸사람연락", "미납문자", "독촉문자"],
        },
        {
            "id": "contract",
            "label": "스마트 계약 (계약 선택 창)",
            "desc": "비대면 전자계약서 작성, 신규/연장 스마트 계약방 개설 및 선택",
            "keywords": ["스마트계약", "전자계약", "공동계약", "서식계약", "계약선택", "계약창", "계약하기", "새계약", "신규계약", "계약시작", "계약서작성", "임대계약"],
        },
        {
            "id": "rooms",
            "label": "임대매물 등록",
            "desc": "빈 방·공실·전출 예정 호실을 포털에 매물로 등록하고 임대조건 PDF 관리",
            "keywords": ["임대매물", "매물등록", "매물관리", "매물공개", "빈방등록", "공실등록", "집내놓", "방내놓", "방올리", "매물올리"],
        },
        {
            "id": "messages",
            "label": "임차인과 채팅 (호실별)",
            "desc": "입주 중인 세입자(임차인)와 호실별 1:1 채팅 대화",
            "keywords": ["임차인채팅", "세입자채팅", "입주자채팅", "세입자대화", "임차인대화", "세입자톡", "채팅방", "채팅창"],
        },
        {
            "id": "support",
            "label": "관리자와 채팅 (원격 지원)",
            "desc": "플랫폼 총괄 관리인(본사 고객센터)과 1:1 문의 및 원격 지원 요청",
            "keywords": ["관리자채팅", "관리인채팅", "원격지원", "본사문의", "운영자문의", "고객센터", "관리자문의"],
        },
        {
            "id": "registry",
            "label": "등기부 확인 (등기클린)",
            "desc": "건물·호실 등기부등본 발급 안내, 업로드 및 AI 안전 분석",
            "keywords": ["등기부", "등기클린", "등기사항", "등기떼", "등기열람", "등기분석"],
        },
        {
            "id": "broker",
            "label": "중개 계약서 사진 등록",
            "desc": "공인중개사 입회 지면 계약서 사진·PDF 등록 및 OCR 온보딩",
            "keywords": ["중개계약", "계약서사진", "지면계약서", "부동산계약서"],
        },
        {
            "id": "tax",
            "label": "세무 · 경비 · 결산",
            "desc": "월별 수입·지출 경비 등록, 부가가치세·종합소득세 세무 자료 확인",
            "keywords": ["세무", "경비", "결산", "지출등록", "종소세", "종합소득세", "부가세신고", "세금정리", "소득세"],
        },
        {
            "id": "tax_invoice",
            "label": "세금계산서 · 현금영수증",
            "desc": "사업자 임차인 세금계산서 발행 대장 및 현금영수증 발급 내역",
            "keywords": ["세금계산서", "현금영수증"],
        },
        {
            "id": "ops",
            "label": "A/S 접수",
            "desc": "임차인이 접수한 시설 고장·하자·수리 요청 확인 및 처리",
            "keywords": ["a/s", "as접수", "에이에스", "수리접수", "고장신고", "시설접수", "하자접수", "수리요청"],
        },
        {
            "id": "csv",
            "label": "납부현황 엑셀(CSV)",
            "desc": "월별 호실 납부현황 엑셀(CSV) 내려받기 및 일괄 업로드",
            "keywords": ["엑셀", "csv", "장부다운", "납부현황다운", "엑셀저장", "엑셀받"],
        },
        {
            "id": "mgmt_fee",
            "label": "관리비 산출근거",
            "desc": "공동 관리비 항목별 산출근거 및 내역서 확인·편집",
            "keywords": ["관리비산출", "관리비근거", "관리비내역서"],
        },
        {
            "id": "building",
            "label": "건물 정보 수정",
            "desc": "건물명, 주소, 임대료 수납 계좌, 공동현관 비밀번호, 와이파이 수정",
            "keywords": ["건물정보", "건물설정", "건물주소", "수납계좌수정", "와이파이수정"],
        },
        {
            "id": "bldgtax",
            "label": "부가세·소득세 대상 호실 설정",
            "desc": "호실별 부가가치세·소득세 과세 대상 여부 일괄 설정",
            "keywords": ["과세호실", "부가세대상", "소득세대상", "과세설정"],
        },
        {
            "id": "account",
            "label": "내 정보 · 비밀번호 변경",
            "desc": "임대인 계정 정보 및 로그인 비밀번호 변경",
            "keywords": ["내정보", "비밀번호변경", "암호변경", "비번변경", "비번바꾸", "비밀번호바꾸"],
        },
        {
            "id": "rooms_fold",
            "label": "호실별 수납내역",
            "desc": "건물 전체 호실별 수납 상태 목록으로 바로 스크롤",
            "keywords": ["호실별수납", "호실목록", "호실펼", "전체호실"],
        },
    ],
    "admin": [
        {
            "id": "support",
            "label": "채팅 · 원격 지원",
            "desc": "임대인·임차인 고객 문의 채팅 및 대리 원격 지원 접속",
            "keywords": ["원격지원", "지원채팅", "고객문의", "임대인문의", "채팅"],
        },
        {
            "id": "lessors",
            "label": "임대인 가맹 · 월 가맹비",
            "desc": "신규 임대인 가맹 심사·승인 및 월 이용료(가맹비) 청구 관리",
            "keywords": ["가맹", "임대인심사", "월이용료", "가맹비", "가맹승인"],
        },
        {
            "id": "portfolio",
            "label": "전 지점 건물 현황",
            "desc": "전체 가맹 건물·지점별 가동률 및 수납 현황 포트폴리오",
            "keywords": ["건물현황", "지점현황", "전지점", "포트폴리오"],
        },
        {
            "id": "ops",
            "label": "운영 안전 · 백업 · 계정",
            "desc": "데이터 백업·복원, Coolify 서버 복원, 2단계 인증(MFA), 시험 계정, 중복 점검",
            "keywords": ["백업", "복원", "운영안전", "2단계", "mfa", "시험임차인", "시험계정", "중복점검"],
        },
        {
            "id": "pool_hub",
            "label": "통합 Data Pool 허브",
            "desc": "전체 JSON Data Pool 허브 화면으로 이동",
            "keywords": ["통합풀", "데이터풀허브", "풀허브"],
        },
        {
            "id": "pool",
            "label": "Data Pool 탐색기",
            "desc": "컬렉션별 JSON 원문 탐색 및 감사 이벤트 스트림 조회",
            "keywords": ["데이터풀", "풀탐색", "감사스트림"],
        },
    ],
    "tenant": [
        {
            "id": "home",
            "label": "내 집 · 월세 이체",
            "desc": "내 호실 월세 납부 현황 확인 및 이체 알리기",
            "keywords": ["내집", "월세이체", "이체알리", "납부현황"],
        },
        {
            "id": "cert",
            "label": "연말정산 월세 납부확인서",
            "desc": "17% 월세 세액공제용 연말정산 납부확인서 조회 및 인쇄",
            "keywords": ["연말정산", "납부확인서", "세액공제"],
        },
        {
            "id": "paper",
            "label": "계약서 PDF 보관함",
            "desc": "체결된 스마트 임대차계약서 PDF 다운로드 및 확인",
            "keywords": ["계약서pdf", "내계약서", "계약서다운", "계약서보기"],
        },
        {
            "id": "msg",
            "label": "임대인과 채팅",
            "desc": "집주인(임대인)에게 1:1 메시지 보내기",
            "keywords": ["임대인채팅", "집주인채팅", "임대인문의", "채팅"],
        },
        {
            "id": "as",
            "label": "A/S · 수리 접수",
            "desc": "시설 고장·누수·가전 수리 요청 접수",
            "keywords": ["a/s", "에이에스", "수리접수", "고장신고"],
        },
        {
            "id": "co",
            "label": "퇴실 신청 · 정산",
            "desc": "퇴실 신청 및 보증금 반환 정산 명세서 확인",
            "keywords": ["퇴실신청", "전출정산", "보증금반환"],
        },
        {
            "id": "listings",
            "label": "빈 집 찾기",
            "desc": "계약 가능한 공실 매물 둘러보기",
            "keywords": ["빈집찾기", "매물찾기", "방구하"],
        },
    ],
}


def normalize_role(role: str) -> str:
    r = str(role or "").strip().lower()
    if r in ("lessor", "branch_admin"):
        return "lessor"
    if r == "admin":
        return "admin"
    if r == "tenant":
        return "tenant"
    return ""


def menu_catalog_for(role: str) -> List[MenuEntry]:
    """해당 역할에 허용된 메뉴 카탈로그 사본만 반환한다."""
    nr = normalize_role(role)
    return [dict(m) for m in MENU_CATALOG.get(nr, [])]


def _is_specific_data_query(q: str) -> bool:
    """특정 호실·날짜/월·수치 집계 등 Knowledge Pool 데이터 조회가 명확한 질의인지 판별한다."""
    s = (q or "").strip()
    compact = re.sub(r"\s+", "", s).lower()
    if re.search(r"\d{4}[.\-/]\d{1,2}|\d{1,2}\s*월|\d{2,4}\s*호", s):
        return True
    if re.search(r"(얼마|몇건|몇실|합계|총액|목표액|수납내역|입금내역|납부내역|최근수납|미납호실|미납목록|공실현황|누구)", compact):
        return True
    return False


def _match_deterministic(role: str, q: str) -> Optional[MenuEntry]:
    catalog = MENU_CATALOG.get(role) or []
    compact = re.sub(r"\s+", "", (q or "")).lower()
    if not compact:
        return None

    # 임대인 특수 조합 표현 우선 처리
    if role == "lessor":
        if re.search(r"(관리자|관리인|운영자|본사|고객센터|원격지원).*(채팅|문의|연결|지원|대화)", compact):
            return next((m for m in catalog if m["id"] == "support"), None)
        if re.search(r"(임차인|입주자|세입자).*(채팅|대화|메시지|톡|연락)|^채팅(방|창|열어|이동|메뉴|해줘|가기)?$", compact):
            return next((m for m in catalog if m["id"] == "messages"), None)
        if re.search(r"(부가세|소득세|과세).*(대상|호실설정)", compact):
            return next((m for m in catalog if m["id"] == "bldgtax"), None)
        if re.search(r"(계약.*끝|만료|만기).*(연락|문자|통보|확인|알림)", compact):
            return next((m for m in catalog if m["id"] == "expiry"), None)
        if re.search(r"(안\s*낸|미납|밀린).*(문자|연락|통보|독촉)", compact):
            return next((m for m in catalog if m["id"] == "notice"), None)

    best: Optional[MenuEntry] = None
    best_score = 0
    for item in catalog:
        score = 0
        for kw in item.get("keywords", []):
            k = kw.replace(" ", "").lower()
            if k and k in compact:
                score = max(score, len(k) * 2 + (4 if compact == k else 0))
        lbl = re.sub(r"[^가-힣a-z0-9]", "", item["label"].lower())
        if lbl and lbl in compact:
            score = max(score, len(lbl) * 2 + 2)
        if score > best_score:
            best_score = score
            best = item
    return best if best_score >= 4 else None


async def _classify_with_gemini(role: str, q: str, catalog: List[MenuEntry]) -> Optional[MenuEntry]:
    """GEMINI_API_KEY가 설정된 경우, 로그인 역할의 메뉴 카탈로그만 전달해 메뉴 이동 vs 데이터 조회를 판별한다."""
    if not (os.getenv("GEMINI_API_KEY") or "").strip():
        return None
    try:
        from shared.ai.gemini_client import GeminiClient

        client = GeminiClient()
        if not client.is_available:
            return None

        menu_lines = "\n".join(f'- "{m["id"]}": {m["label"]} — {m["desc"]}' for m in catalog)
        prompt = (
            f"너는 임대관리 앱의 '{role}' 역할 전용 메뉴 라우터다.\n"
            "사용자 입력이 아래 허용 메뉴 중 하나로 이동·실행하려는 의도이면 JSON으로 {\"action\":\"menu\",\"menu_id\":\"<id>\"}만 출력하고,\n"
            "특정 데이터·금액·이력을 검색하려는 질문이거나 허용 메뉴에 없으면 {\"action\":\"query\"}만 출력해라.\n"
            "규칙: 반드시 아래 목록에 있는 menu_id만 선택해라. 다른 설명 없이 JSON 한 줄만 출력해라.\n\n"
            f"[허용 메뉴 목록 ({role})]\n{menu_lines}\n\n"
            f"[사용자 입력] {q}\n"
        )

        def _sync_call() -> str:
            return asyncio.run(client.generate_text(prompt))

        text = await asyncio.wait_for(asyncio.to_thread(_sync_call), timeout=3.5)
        raw = (text or "").strip()
        m = re.search(r"\{.*\}", raw, re.DOTALL)
        if not m:
            return None
        parsed = json.loads(m.group(0))
        if parsed.get("action") == "menu":
            mid = str(parsed.get("menu_id") or "").strip()
            return next((item for item in catalog if item["id"] == mid), None)
    except Exception:
        return None
    return None


async def route_menu(role: str, question: str, *, use_ai: bool = True) -> Optional[Dict[str, Any]]:
    """로그인 역할에 허용된 메뉴가 매칭되면 메뉴 이동 응답을 반환하고, 아니면 None(Knowledge Pool 조회로 진행)을 반환한다."""
    nr = normalize_role(role)
    q = (question or "").strip()
    if not nr or not q:
        return None
    if _is_specific_data_query(q):
        return None

    catalog = MENU_CATALOG.get(nr) or []
    if not catalog:
        return None

    hit = _match_deterministic(nr, q)
    ai_used = False
    if hit is None and use_ai:
        hit = await _classify_with_gemini(nr, q, catalog)
        ai_used = hit is not None

    if hit is None:
        return None

    return {
        "read_only": True,
        "mode": "menu",
        "role": nr,
        "menu_id": hit["id"],
        "menu_label": hit["label"],
        "question": q,
        "answer": f"🚀 '{hit['label']}' 메뉴로 이동합니다.",
        "total": 0,
        "columns": [],
        "rows": [],
        "ai_enhanced": ai_used,
    }
