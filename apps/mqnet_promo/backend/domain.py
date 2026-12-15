"""
apps/mqnet_promo/backend/domain.py — MQnet 스마트 SaaS 쇼케이스 & 홍보 허브 도메인.

설계 원칙:
  1. Rent3 스마트 직거래 임대차를 MQnet 플랫폼의 대표 주력(Flagship Hero)으로 전면 배치
  2. 실제로 게이트웨이에 마운트된 합법 SaaS·AI 서비스만 큐레이션 노출
  3. ytdownloader 및 내부 관리 앱(deployer, rent3_admin, files, photos)은 공개 홍보 목록에서 영구 제외
  4. 비로그인 추천 위저드 + 시간당 IP 레이트 제한이 적용된 도입·제휴 문의 저장
"""
from __future__ import annotations

import os
import threading
import time
from datetime import datetime
from typing import Any, Dict, List

from core import DomainError, Obj

EXCLUDED_APP_IDS = frozenset({
    "ytdownloader",
    "deployer",
    "rent3_admin",
    "files",
    "photos",
    "studycafe",
    "selfstudy",
})

ALLOWED_CATEGORIES = ("all", "realestate", "business", "ai_fun")
ALLOWED_PERSONAS = ("tenant", "landlord", "shop_owner", "general")
ALLOWED_GOALS = ("safe_contract", "asset_automation", "unmanned_store", "ai_fun")
ALLOWED_INQUIRY_INTERESTS = ("rent3", "tax", "unmanned_store", "ai_custom", "partnership")
ALLOWED_STAT_KEYS = {"rent3_click", "app_launch", "recommend_use", "share_click", "inquiry_submit"}

_RATE_LOCK = threading.Lock()
_INQUIRY_CALL_LOG: Dict[str, List[float]] = {}
_RATE_WINDOW_SECONDS = 3600


class MqnetPromoStat(Obj):
    """MQnet 쇼케이스 익명 사용 통계."""
    namespace = "mqnet_promo"
    label = "MQnet 쇼케이스 통계"

    stat_name: str = ""
    hits: int = 0
    updated_at: str = ""


class MqnetInquiry(Obj):
    """도입 · 파트너십 간편 문의 엔티티."""
    namespace = "mqnet_promo"
    label = "MQnet 도입/제휴 문의"

    inquirer_name: str = ""
    contact: str = ""
    interest_category: str = "rent3"
    inquiry_text: str = ""
    created_at: str = ""
    inquiry_status: str = "NEW"


def _inquiry_hourly_limit() -> int:
    try:
        return max(1, int(os.getenv("MQNET_PROMO_INQUIRY_HOURLY_LIMIT", "5")))
    except ValueError:
        return 5


def reset_rate_limit_for_test() -> None:
    """테스트 격리를 위해 메모리 레이트 제한 기록을 비운다."""
    with _RATE_LOCK:
        _INQUIRY_CALL_LOG.clear()


def increment_stat(stat_name: str, amount: int = 1) -> int:
    """허용된 통계 항목을 증가시키고 누적 카운트를 반환한다."""
    if stat_name not in ALLOWED_STAT_KEYS:
        raise DomainError(f"지원하지 않는 통계 항목입니다: {stat_name}")
    step = max(1, int(amount))
    now_iso = datetime.now().isoformat(timespec="seconds")
    for item in MqnetPromoStat.all():
        if item.stat_name == stat_name:
            item.hits = int(item.hits or 0) + step
            item.updated_at = now_iso
            item.save("increment")
            return item.hits
    created = MqnetPromoStat(stat_name=stat_name, hits=step, updated_at=now_iso).save("created")
    return created.hits


def seed() -> None:
    """기본 통계 카운터가 없으면 초기화한다."""
    existing = {s.stat_name for s in MqnetPromoStat.all()}
    now_iso = datetime.now().isoformat(timespec="seconds")
    for k in sorted(ALLOWED_STAT_KEYS):
        if k not in existing:
            MqnetPromoStat(stat_name=k, hits=0, updated_at=now_iso).save("seed")


def get_stats_summary() -> Dict[str, int]:
    """모든 익명 통계 카운터를 dict 로 반환한다."""
    summary = {k: 0 for k in sorted(ALLOWED_STAT_KEYS)}
    for item in MqnetPromoStat.all():
        if item.stat_name in summary:
            summary[item.stat_name] = int(item.hits or 0)
    return summary


# ── 큐레이션된 MQnet 합법 SaaS 쇼케이스 카탈로그 ─────────────────────────────────────

SHOWCASE_APPS: List[Dict[str, Any]] = [
    # 1. 대표 주력 · 부동산 / 임대 / 세무
    {
        "app_id": "rent3",
        "name": "Rent3 스마트 직거래 임대차",
        "icon": "🏡",
        "category": "realestate",
        "category_label": "부동산 · 임대 · 세무",
        "url": "/rent3/",
        "flagship": True,
        "summary": "중개보수 0원, 당일 등기부 AI 자동 검증, 1분 간편 가계약부터 모바일 전자서명·입주 수납까지 올인원 직거래 플랫폼.",
        "tags": ["대표주력", "복비 0원", "AI 등기클린"],
    },
    {
        "app_id": "rent3_promo",
        "name": "임대차 안심 허브 (무료 진단 · 계산기)",
        "icon": "🛡️",
        "category": "realestate",
        "category_label": "부동산 · 임대 · 세무",
        "url": "/rent3_promo/",
        "flagship": True,
        "summary": "계약 전 무료 AI 등기부 위험 진단, 5% 상한·전월세 전환·월세 환급 계산기, 임대차보호법과 입주 체크리스트를 무료 제공합니다.",
        "tags": ["무료 AI진단", "3종 계산기", "임대차보호법"],
    },
    {
        "app_id": "rent3_lessor",
        "name": "Rent3 임대인 수납 · 연장계약 관제",
        "icon": "🏢",
        "category": "realestate",
        "category_label": "부동산 · 임대 · 세무",
        "url": "/rent3_lessor/",
        "flagship": False,
        "summary": "호실별 월세·관리비 FIFO 자동 수납, 미납 문자 발송, 공실 매물 등록 및 카톡/문자 원클릭 비대면 연장계약 콘솔.",
        "tags": ["수납자동화", "비대면 연장계약", "만기통보"],
    },
    {
        "app_id": "tax",
        "name": "스마트 부동산 세무 (Tax)",
        "icon": "⚖️",
        "category": "realestate",
        "category_label": "부동산 · 임대 · 세무",
        "url": "/tax/",
        "flagship": False,
        "summary": "임대사업자 부가가치세 매출·매입 자동 집계, 종합부동산세 시뮬레이터 및 Rent3 수납 장부 원클릭 연동.",
        "tags": ["부가세 자동집계", "종부세 시뮬레이션", "Rent3 연동"],
    },
    # 2. 무인매장 · 스마트 비즈니스 운영 SaaS
    {
        "app_id": "laundry",
        "name": "스마트 24시 무인빨래방",
        "icon": "🧺",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/laundry/",
        "flagship": False,
        "summary": "세탁기·건조기 실시간 가동 관제, 코스별 요금 정산, 원격 제어 및 일별 매출 리포트를 제공합니다.",
        "tags": ["무인매장", "원격관제", "자동정산"],
    },
    {
        "app_id": "studycafe2",
        "name": "스마트 스터디카페 (StudyCafe2)",
        "icon": "📚",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/studycafe2/",
        "flagship": False,
        "summary": "실시간 좌석 배치도, 시간권·정액권·사물함 관리 및 모바일 입퇴실 자동화 운영 콘솔.",
        "tags": ["좌석관제", "무인운영", "이용권 관리"],
    },
    {
        "app_id": "selfstudy2",
        "name": "관리형 독서실 (SelfStudy2)",
        "icon": "🎓",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/selfstudy2/",
        "flagship": False,
        "summary": "학습 시간 관리, 출결 알림, 정기권 자동 청구 및 좌석별 학습 리포트를 통합 관리합니다.",
        "tags": ["출결관리", "학습시간", "정기결제"],
    },
    {
        "app_id": "equip_portal",
        "name": "EquipRent 건설장비 직거래 포털",
        "icon": "🚜",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/equip_portal/",
        "flagship": False,
        "summary": "임대사와 건설 현장을 직접 연결해 굴착기·크레인 등 건설기계 배차, 전자계약, 작업일보를 처리합니다.",
        "tags": ["B2B 직거래", "전자계약", "장비배차"],
    },
    {
        "app_id": "store",
        "name": "매장 QR 주문 & POS 관제",
        "icon": "🧾",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/store/",
        "flagship": False,
        "summary": "테이블 QR 스캔 비대면 주문, 실시간 주문 상태 알림 및 매장 매출 대시보드 통합 제공.",
        "tags": ["QR오더", "실시간 POS", "소상공인"],
    },
    {
        "app_id": "mqfarm",
        "name": "스마트팜 센서 관제 (MQFarm)",
        "icon": "🌱",
        "category": "business",
        "category_label": "무인매장 · 비즈니스",
        "url": "/mqfarm/",
        "flagship": False,
        "summary": "온습도·조도·토양 센서 텔레메트리 모니터링 및 작물 생육 AI 분석 대시보드.",
        "tags": ["IoT 센서", "스마트팜", "생육분석"],
    },
    # 3. AI · 교육 · 재미 바이럴 체험관
    {
        "app_id": "ai_gwansang",
        "name": "AI 관상 & 동물상 분석",
        "icon": "🔮",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/ai_gwansang/",
        "flagship": False,
        "summary": "Gemini AI가 사진 속 이목구비 특징과 닮은 동물상, 오늘의 재물·성격 리포트를 재미있게 풀어줍니다.",
        "tags": ["인기 AI", "관상분석", "동물상"],
    },
    {
        "app_id": "face_analy",
        "name": "테토 vs 에겐 AI 얼굴 분석",
        "icon": "🧑‍🎨",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/face_analy/",
        "flagship": False,
        "summary": "얼굴 분위기와 스타일 비율을 분석해 테토상/에겐상 지수와 맞춤형 헤어·패션 스타일링을 제안합니다.",
        "tags": ["트렌드 AI", "스타일링", "무료체험"],
    },
    {
        "app_id": "ai_guide",
        "name": "AI 실생활 활용 실전 가이드",
        "icon": "📘",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/ai_guide/",
        "flagship": False,
        "summary": "업무 문서 작성부터 생활 자동화까지 바로 복사해 쓰는 실전 AI 프롬프트 가이드북.",
        "tags": ["AI 교육", "프롬프트", "업무자동화"],
    },
    {
        "app_id": "grammer",
        "name": "AI 영문법 퀘스트 (Grammar Quest)",
        "icon": "✍️",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/grammer/",
        "flagship": False,
        "summary": "게임처럼 퀘스트를 풀며 AI 즉시 첨삭과 문법 해설을 받는 영어 학습 앱.",
        "tags": ["AI 튜터", "영어문법", "퀴즈"],
    },
    {
        "app_id": "videobooth",
        "name": "레트로 TV 비디오 부스",
        "icon": "📺",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/videobooth/",
        "flagship": False,
        "summary": "브라운관 레트로 감성 인터페이스로 즐기는 인터랙티브 웹캠 미디어 체험.",
        "tags": ["레트로 감성", "웹캠 체험"],
    },
    {
        "app_id": "ironman",
        "name": "아이언맨 제스처 게임",
        "icon": "🦾",
        "category": "ai_fun",
        "category_label": "AI · 교육 · 재미",
        "url": "/ironman/",
        "flagship": False,
        "summary": "손동작 인식과 모션 이펙트로 즐기는 브라우저 인터랙티브 액션 체험.",
        "tags": ["모션게임", "인터랙티브"],
    },
]


def _sanitized_catalog() -> List[Dict[str, Any]]:
    return [dict(item) for item in SHOWCASE_APPS if item["app_id"] not in EXCLUDED_APP_IDS]


def get_showcase_payload(category: str = "all") -> Dict[str, Any]:
    """MQnet 브랜드 히어로, Rent3 대표 주력 하이라이트 및 카테고리별 앱 목록을 반환한다."""
    cat = (category or "all").strip().lower()
    if cat not in ALLOWED_CATEGORIES:
        raise DomainError(f"지원하지 않는 카테고리입니다: {cat}")

    all_items = _sanitized_catalog()
    filtered = all_items if cat == "all" else [a for a in all_items if a["category"] == cat]

    return {
        "brand": {
            "name": "MQnet Smart SaaS Platform",
            "tagline": "복비 0원 스마트 직거래 Rent3부터 무인매장 자동화·생활 AI까지 하나의 플랫폼에서",
            "app_count": len(all_items),
        },
        "flagship": {
            "badge": "🏆 MQnet 대표 주력 솔루션",
            "title": "Rent3 · 부동산 직거래 & 임대관리의 새로운 표준",
            "subtitle": (
                "당일 등기부 AI 검증으로 전세·월세 사기를 예방하고, 중개보수 없이 모바일 전자계약·수납·세무까지 "
                "한 번에 연결하는 MQnet의 핵심 플랫폼입니다."
            ),
            "highlights": [
                "🛡️ 임차인: 무료 AI 등기부 위험 진단 · 1분 간편 가계약 · 복비 0원",
                "🏢 임대인: 호실별 FIFO 자동 수납 · 미납 문자 · 비대면 연장계약",
                "⚖️ 세무 연동: 임대 매출 부가세·종부세 자동 계산(Tax 앱 동기화)",
            ],
            "primary_links": [
                {"label": "🛡️ 무료 AI 등기부 진단 · 계산기", "url": "/rent3_promo/"},
                {"label": "🏡 Rent3 직거래 포털 체험", "url": "/rent3/"},
                {"label": "🏢 임대인 수납·연장 관제", "url": "/rent3_lessor/"},
            ],
        },
        "categories": [
            {"id": "all", "label": "전체 보기"},
            {"id": "realestate", "label": "🏡 부동산 · 임대 · 세무"},
            {"id": "business", "label": "🏪 무인매장 · 비즈니스"},
            {"id": "ai_fun", "label": "🔮 AI · 교육 · 재미"},
        ],
        "active_category": cat,
        "apps": filtered,
        "strengths": [
            {"icon": "⚡", "title": "제로터치 클라우드 통합", "desc": "설치 없이 모바일 웹·PWA로 즉시 실행하고 홈 화면에 앱처럼 고정합니다."},
            {"icon": "🛡️", "title": "검증된 법령·보안 설계", "desc": "공인중개사법 안전 구조와 5역할 AI 거버넌스로 실거래 리스크를 낮춥니다."},
            {"icon": "🔗", "title": "도메인 간 자동 연동", "desc": "Rent3 임대 수납이 스마트 세무(Tax) 부가세 집계로 바로 이어집니다."},
        ],
        "stats": get_stats_summary(),
        "public_base_url": os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/"),
    }


def recommend_apps(persona: str, goal: str = "safe_contract") -> Dict[str, Any]:
    """사용자 유형(persona)과 목적(goal)에 맞춰 최적의 MQnet 앱 조합을 추천한다."""
    p = (persona or "").strip().lower()
    g = (goal or "").strip().lower()
    if p not in ALLOWED_PERSONAS:
        raise DomainError("사용자 유형을 올바르게 선택해 주세요.")
    if g not in ALLOWED_GOALS:
        raise DomainError("원하시는 목적을 올바르게 선택해 주세요.")

    by_id = {a["app_id"]: a for a in _sanitized_catalog()}

    if p == "tenant" or g == "safe_contract":
        headline = "안전한 방 구하기 · 보증금 철벽 수비 패키지"
        reason = "계약 전 AI 등기부 무료 진단으로 위험을 먼저 거르고, Rent3 직거래로 중개보수를 0원으로 아끼세요."
        pick_ids = ["rent3_promo", "rent3", "ai_gwansang"]
    elif p == "landlord" or g == "asset_automation":
        headline = "건물주 · 임대사업자 수납 & 세무 완전 자동화 패키지"
        reason = "공실 홍보부터 미납 관리, 비대면 연장 재계약, 부가세·종부세 세무 정리까지 수작업 없이 운영할 수 있습니다."
        pick_ids = ["rent3_lessor", "tax", "rent3_promo"]
    elif p == "shop_owner" or g == "unmanned_store":
        headline = "무인매장 · 현장 비즈니스 스마트 관제 패키지"
        reason = "매장 방문 없이 원격 장비 제어, 좌석·주문·정산 관제 및 건설장비 직거래까지 한 곳에서 운영하세요."
        pick_ids = ["laundry", "studycafe2", "store", "equip_portal"]
    else:
        headline = "누구나 즐기는 무료 AI 체험 & 생활 도우미 패키지"
        reason = "관상·얼굴분석 같은 인기 AI 콘텐츠부터 생활 유틸리티·영문법 학습까지 가볍게 즐겨 보세요."
        pick_ids = ["ai_gwansang", "face_analy", "rent3_promo", "grammer"]

    recommendations = [by_id[aid] for aid in pick_ids if aid in by_id]
    return {
        "persona": p,
        "goal": g,
        "headline": headline,
        "reason": reason,
        "apps": recommendations,
    }


def _consume_inquiry_quota(client_key: str) -> int:
    limit = _inquiry_hourly_limit()
    now = time.time()
    cutoff = now - _RATE_WINDOW_SECONDS
    with _RATE_LOCK:
        stamps = [t for t in _INQUIRY_CALL_LOG.get(client_key, []) if t > cutoff]
        if len(stamps) >= limit:
            raise DomainError(
                f"도입·제휴 문의는 시간당 최대 {limit}회까지 접수할 수 있습니다.",
                hint="잠시 후 다시 시도해 주세요.",
            )
        stamps.append(now)
        _INQUIRY_CALL_LOG[client_key] = stamps
        return max(0, limit - len(stamps))


def submit_inquiry(
    name: str,
    contact: str,
    interest_category: str,
    message: str,
    *,
    client_key: str = "anon",
    bypass_rate_limit: bool = False,
) -> Dict[str, Any]:
    """MQnet SaaS 도입 또는 파트너십 문의를 검증 후 저장한다."""
    clean_name = (name or "").strip()
    clean_contact = (contact or "").strip()
    clean_msg = (message or "").strip()
    clean_interest = (interest_category or "").strip().lower()

    if len(clean_name) < 2 or len(clean_name) > 40:
        raise DomainError("성함 또는 상호명을 2~40자 이내로 입력해 주세요.")
    if len(clean_contact) < 5 or len(clean_contact) > 60:
        raise DomainError("회신받으실 연락처(전화번호 또는 이메일)를 정확히 입력해 주세요.")
    if clean_interest not in ALLOWED_INQUIRY_INTERESTS:
        raise DomainError("관심 분야를 올바르게 선택해 주세요.")
    if len(clean_msg) < 5 or len(clean_msg) > 1000:
        raise DomainError("문의 내용을 5~1,000자 이내로 입력해 주세요.")

    remaining = _inquiry_hourly_limit() if bypass_rate_limit else _consume_inquiry_quota(client_key or "anon")

    rec = MqnetInquiry(
        inquirer_name=clean_name,
        contact=clean_contact,
        interest_category=clean_interest,
        inquiry_text=clean_msg,
        created_at=datetime.now().isoformat(timespec="seconds"),
        inquiry_status="NEW",
    ).save("submitted")

    increment_stat("inquiry_submit")

    return {
        "success": True,
        "inquiry_id": rec.id,
        "message": f"{clean_name}님의 문의가 정상 접수되었습니다. 확인 후 빠르게 안내드리겠습니다.",
        "remaining_quota": remaining,
    }
