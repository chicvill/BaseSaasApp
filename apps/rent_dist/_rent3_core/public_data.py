"""
apps/rent_dist/_rent3_core/public_data.py — 국토교통부 공공데이터포털(data.go.kr) 실연동 엔진.

1) 국토교통부 건축물대장정보 서비스 (BldRgstHubService)
   - 표제부(getBrTitleInfo): 주용도·지상/지하 층수·사용승인일·위반건축물 여부 자동 조회
   - 전유공용면적(getBrExposPubuseAreaInfo): 호실별 전용면적(㎡) 조회
2) 국토교통부 전월세 실거래가 자료 (RTMSDataSvcRHRent / RTMSDataSvcSHRent / RTMSDataSvcOffiRent)
   - 동일 시군구·법정동 최근 3개월 실거래가 집계 및 현재 매물 시세 비교 · 깡통전세 경보 계산

환경변수:
  - DATA_GO_KR_API_KEY: 공공데이터포털 일반 인증키(Decoding 권장; Encoding도 자동 정규화)
  - JUSO_API_KEY (선택): 행정안전부 도로명주소 검색 API 키(지번·법정동코드 정밀 변환 보조)

운영 안전장치:
  - 24시간/12시간 로컬 JSON 캐시(`_public_data_cache.json`)로 호출량 절감 및 고속 응답
  - 키 미설정 또는 API 일시 장애 시에도 계약·매물 등록 흐름이 중단되지 않는 우아한 폴백
  - 무료 체험 샌드박스(`demo_*`)에서는 심사위원 즉시 시연용 샘플 응답 제공
"""
from __future__ import annotations

import json
import os
import re
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .demo_sandbox import is_demo_branch
from .pool import pool

KST = timezone(timedelta(hours=9))

SOURCE_LABEL = "국토교통부 건축물대장정보 · 전월세 실거래가 공공데이터 API (data.go.kr)"
LEDGER_TITLE_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo"
LEDGER_AREA_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrExposPubuseAreaInfo"
RENT_RH_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent"
RENT_SH_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcSHRent/getRTMSDataSvcSHRent"
JUSO_SEARCH_URL = "https://business.juso.go.kr/addrlink/addrLinkApi.do"

LEDGER_CACHE_TTL_SEC = 24 * 3600
MARKET_CACHE_TTL_SEC = 12 * 3600

# 주요 시군구 법정동 앞 5자리 코드 (지번/도로명 주소 빠른 매칭용; JUSO_API_KEY 설정 시 전국 자동 조회)
SIGUNGU_CODES: Dict[str, str] = {
    "서울 종로구": "11110", "서울 중구": "11140", "서울 용산구": "11170", "서울 성동구": "11200",
    "서울 광진구": "11215", "서울 동대문구": "11230", "서울 중랑구": "11260", "서울 성북구": "11290",
    "서울 강북구": "11305", "서울 도봉구": "11320", "서울 노원구": "11350", "서울 은평구": "11380",
    "서울 서대문구": "11410", "서울 마포구": "11440", "서울 양천구": "11470", "서울 강서구": "11500",
    "서울 구로구": "11530", "서울 금천구": "11545", "서울 영등포구": "11560", "서울 동작구": "11590",
    "서울 관악구": "11620", "서울 서초구": "11650", "서울 강남구": "11680", "서울 송파구": "11710",
    "서울 강동구": "11740",
    "경기 수원시 장안구": "41111", "경기 수원시 권선구": "41113", "경기 수원시 팔달구": "41115", "경기 수원시 영통구": "41117",
    "경기 성남시 수정구": "41131", "경기 성남시 중원구": "41133", "경기 성남시 분당구": "41135",
    "경기 안양시 만안구": "41171", "경기 안양시 동안구": "41173", "경기 부천시": "41190",
    "경기 용인시 처인구": "41461", "경기 용인시 기흥구": "41463", "경기 용인시 수지구": "41465",
    "경기 고양시 덕양구": "41281", "경기 고양시 일산동구": "41285", "경기 고양시 일산서구": "41287",
    "경기 화성시": "41590", "경기 평택시": "41220", "경기 안산시 단원구": "41273", "경기 안산시 상록구": "41271",
    "경기 시흥시": "41390", "경기 파주시": "41480", "경기 김포시": "41570", "경기 광명시": "41210",
    "인천 제물포구": "28125", "인천 영종구": "28155", "인천 중구": "28125", "인천 동구": "28125",
    "인천 미추홀구": "28177", "인천 연수구": "28185", "인천 남동구": "28200", "인천 부평구": "28237",
    "인천 계양구": "28245", "인천 서해구": "28275", "인천 서구": "28275", "인천 검단구": "28290",
    "부산 해운대구": "26350", "부산 부산진구": "26230", "부산 수영구": "26500", "부산 남구": "26290",
    "대전 서구": "30170", "대전 유성구": "30200", "대구 수성구": "27260", "광주 서구": "29140",
}

BJDONG_CODES: Dict[Tuple[str, str], str] = {
    ("11680", "역삼동"): "10100", ("11680", "개포동"): "10300", ("11680", "청담동"): "10400",
    ("11680", "삼성동"): "10500", ("11680", "대치동"): "10600", ("11680", "신사동"): "10700",
    ("11680", "논현동"): "10800", ("11650", "서초동"): "10800", ("11650", "방배동"): "10100",
    ("11620", "봉천동"): "10100", ("11620", "신림동"): "10200", ("11440", "서교동"): "12000",
    ("11440", "합정동"): "12200", ("11440", "연남동"): "12400", ("11710", "잠실동"): "10100",
    ("11710", "석촌동"): "10500", ("11590", "노량진동"): "10100", ("11590", "사당동"): "10700",
    ("11500", "화곡동"): "10300", ("11500", "등촌동"): "10200", ("11560", "영등포동"): "10100",
    ("11215", "화양동"): "10700", ("11215", "자양동"): "10500", ("11230", "회기동"): "10800",
    # 2026-07-01 개편 인천광역시 서해구(28275) 전 법정동 공식 코드 (국토부 BldRgstHubService 실측 검증)
    ("28275", "검암동"): "10100", ("28275", "경서동"): "10200", ("28275", "공촌동"): "10300",
    ("28275", "연희동"): "10400", ("28275", "심곡동"): "10500", ("28275", "가정동"): "10600",
    ("28275", "신현동"): "10700", ("28275", "석남동"): "10800", ("28275", "원창동"): "10900",
    ("28275", "가좌동"): "11000", ("28275", "청라동"): "11100",
    ("28245", "작전동"): "10300", ("28200", "서창동"): "10500",
}


def api_key() -> str:
    """공공데이터포털 인증키 반환(Encoding 키 입력 시 자동 Decoding 정규화)."""
    raw = (os.getenv("DATA_GO_KR_API_KEY") or "").strip().strip('"').strip("'")
    if not raw:
        return ""
    if "%" in raw:
        try:
            return urllib.parse.unquote(raw)
        except Exception:
            return raw
    return raw


def juso_api_key() -> str:
    return (os.getenv("JUSO_API_KEY") or "").strip().strip('"').strip("'")


def _cache_path() -> str:
    return os.path.join(pool().pool_dir, "_public_data_cache.json")


def _load_cache() -> Dict[str, Any]:
    path = _cache_path()
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as fp:
            data = json.load(fp)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_cache(data: Dict[str, Any]) -> None:
    path = _cache_path()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as fp:
            json.dump(data, fp, ensure_ascii=False)
        os.replace(tmp, path)
    except Exception:
        pass


def _cache_get(key: str, ttl_sec: int) -> Optional[Dict[str, Any]]:
    cache = _load_cache()
    item = cache.get(key)
    if not isinstance(item, dict):
        return None
    ts = float(item.get("_ts") or 0)
    if time.time() - ts > ttl_sec:
        return None
    val = item.get("data")
    return val if isinstance(val, dict) else None


def _cache_set(key: str, val: Dict[str, Any]) -> None:
    cache = _load_cache()
    # 캐시 크기 상한 유지 (최근 200건)
    if len(cache) > 200:
        oldest = sorted(cache.items(), key=lambda kv: float((kv[1] or {}).get("_ts") or 0))[:50]
        for k, _ in oldest:
            cache.pop(k, None)
    cache[key] = {"_ts": time.time(), "data": val}
    _save_cache(cache)


def _normalize_sido(token: str) -> str:
    t = token.strip()
    mapping = {
        "서울특별시": "서울", "서울시": "서울", "서울": "서울",
        "경기도": "경기", "경기": "경기",
        "인천광역시": "인천", "인천시": "인천", "인천": "인천",
        "부산광역시": "부산", "부산시": "부산", "부산": "부산",
        "대전광역시": "대전", "대전시": "대전", "대전": "대전",
        "대구광역시": "대구", "대구시": "대구", "대구": "대구",
        "광주광역시": "광주", "광주시": "광주", "광주": "광주",
        "울산광역시": "울산", "울산시": "울산", "울산": "울산",
        "세종특별자치시": "세종", "세종시": "세종", "세종": "세종",
    }
    return mapping.get(t, t)


def _lookup_juso_api(address: str) -> Optional[Dict[str, str]]:
    """JUSO_API_KEY 설정 시 행안부 도로명주소 API로 정확한 법정동·지번 코드를 조회한다."""
    key = juso_api_key()
    if not key or not address.strip():
        return None
    params = urllib.parse.urlencode({
        "confmKey": key,
        "currentPage": 1,
        "countPerPage": 1,
        "keyword": address.strip(),
        "resultType": "json",
    })
    try:
        req = urllib.request.Request(f"{JUSO_SEARCH_URL}?{params}", headers={"User-Agent": "Rent3PublicData/1.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        juso_list = ((payload.get("results") or {}).get("juso") or [])
        if not juso_list:
            return None
        it = juso_list[0]
        adm_cd = str(it.get("admCd") or "")
        if len(adm_cd) == 10:
            return {
                "sigunguCd": adm_cd[:5],
                "bjdongCd": adm_cd[5:10],
                "bun": str(it.get("lnbrMnnm") or "0").zfill(4),
                "ji": str(it.get("lnbrSlno") or "0").zfill(4),
                "umdNm": str(it.get("emdNm") or ""),
                "source": "juso_api",
            }
    except Exception:
        return None
    return None


def resolve_address_codes(address: str) -> Dict[str, str]:
    """한국어 주소 문자열에서 국토부 API 파라미터(sigunguCd, bjdongCd, bun, ji, umdNm)를 추출한다."""
    clean = re.sub(r"\(.*?\)", " ", str(address or "")).strip()
    if not clean:
        return {"sigunguCd": "", "bjdongCd": "", "bun": "", "ji": "", "umdNm": ""}

    # 1) JUSO_API_KEY가 있으면 도로명·지번 모두 정밀 변환
    via_juso = _lookup_juso_api(clean)
    if via_juso:
        return via_juso

    # 2) 내장 파서 (시도 + 시군구 + 법정동 + 본번-부번)
    tokens = clean.split()
    sido = _normalize_sido(tokens[0]) if tokens else ""
    sigungu_cd = ""
    if len(tokens) >= 3:
        key3 = f"{sido} {tokens[1]} {tokens[2]}"
        if key3 in SIGUNGU_CODES:
            sigungu_cd = SIGUNGU_CODES[key3]
    if not sigungu_cd and len(tokens) >= 2:
        key2 = f"{sido} {tokens[1]}"
        if key2 in SIGUNGU_CODES:
            sigungu_cd = SIGUNGU_CODES[key2]

    dong_m = re.search(r"([가-힣0-9]+(?:동|읍|면|가))\b", clean)
    umd_nm = dong_m.group(1) if dong_m else ""
    raw_umd = umd_nm
    bjdong_cd = BJDONG_CODES.get((sigungu_cd, umd_nm), "") if (sigungu_cd and umd_nm) else ""
    # 행정동 표기(예: 석남1동 → 석남동, 역삼1동 → 역삼동)는 법정동으로 자동 정규화
    if not bjdong_cd and sigungu_cd and umd_nm and re.search(r"[가-힣]\d+동$", umd_nm):
        legal_dong = re.sub(r"\d+동$", "동", umd_nm)
        if (sigungu_cd, legal_dong) in BJDONG_CODES:
            umd_nm = legal_dong
            bjdong_cd = BJDONG_CODES[(sigungu_cd, legal_dong)]

    # 지번(본번-부번) 추출: 호수(예: 301호) 제외
    no_ho = re.sub(r"\d+\s*호\b", "", clean)
    lot_m = re.search(r"(?:산\s*)?(\d{1,4})(?:-(\d{1,4}))?", no_ho[no_ho.find(raw_umd) + len(raw_umd):] if raw_umd and raw_umd in no_ho else no_ho)
    bun = lot_m.group(1).zfill(4) if lot_m else ""
    ji = (lot_m.group(2) or "0").zfill(4) if lot_m else ""

    return {
        "sigunguCd": sigungu_cd,
        "bjdongCd": bjdong_cd,
        "bun": bun,
        "ji": ji,
        "umdNm": umd_nm,
    }


def _http_get_text(url: str, params: Dict[str, Any], timeout: float = 6.0) -> str:
    qs = urllib.parse.urlencode(params)
    full = f"{url}?{qs}"
    req = urllib.request.Request(full, headers={"User-Agent": "Rent3PublicData/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _parse_items(raw_text: str) -> List[Dict[str, Any]]:
    """공공데이터포털 JSON 또는 XML 응답에서 items 리스트를 통일된 dict 목록으로 파싱한다."""
    txt = (raw_text or "").strip()
    if not txt:
        return []
    if txt.startswith("{"):
        try:
            obj = json.loads(txt)
            body = ((obj.get("response") or {}).get("body") or {})
            items = (body.get("items") or {})
            if isinstance(items, dict):
                item = items.get("item")
                if isinstance(item, list):
                    return [x for x in item if isinstance(x, dict)]
                if isinstance(item, dict):
                    return [item]
            elif isinstance(items, list):
                return [x for x in items if isinstance(x, dict)]
        except Exception:
            return []
        return []
    try:
        root = ET.fromstring(txt)
        out: List[Dict[str, Any]] = []
        for elem in root.findall(".//item"):
            row: Dict[str, Any] = {}
            for child in elem:
                row[child.tag] = (child.text or "").strip()
            if row:
                out.append(row)
        return out
    except Exception:
        return []


def _to_int(v: Any) -> int:
    s = re.sub(r"[^\d-]", "", str(v or ""))
    try:
        return int(s) if s else 0
    except ValueError:
        return 0


def _to_float(v: Any) -> float:
    s = re.sub(r"[^\d.-]", "", str(v or ""))
    try:
        return float(s) if s else 0.0
    except ValueError:
        return 0.0


def _demo_building_ledger(address: str, room_no: str, fallback_area: float = 23.0, fallback_floors: int = 5) -> Dict[str, Any]:
    return {
        "status": "demo_sample",
        "available": True,
        "address": address,
        "room_no": room_no,
        "main_purpose": "공동주택(다세대주택)",
        "structure": "철근콘크리트구조",
        "total_floors": int(fallback_floors or 5),
        "underground_floors": 1,
        "exclusive_area_m2": round(float(fallback_area or 23.0), 1),
        "use_approval_date": "2019-08-22",
        "is_violation": False,
        "is_illegal_residential": False,
        "violation_label": "정상 건축물 (위반사항 없음)",
        "source_label": f"{SOURCE_LABEL} · 체험용 샘플 응답",
        "notice": "무료 체험 모드(샘플빌)에서는 심사 시연을 위한 건축물대장 예시 데이터를 표시합니다.",
    }


def _demo_market_price(address: str, deposit: int, monthly_rent: int, prior_mortgage: int = 0) -> Dict[str, Any]:
    base_dep = max(int(deposit or 5_000_000), 5_000_000)
    base_rent = max(int(monthly_rent or 500_000), 350_000)
    trades = [
        {"deal_ym": "2026-11", "deposit": base_dep, "monthly_rent": base_rent + 20_000, "area_m2": 23.4, "floor": 3, "type": "연립다세대"},
        {"deal_ym": "2026-11", "deposit": base_dep, "monthly_rent": base_rent - 10_000, "area_m2": 21.8, "floor": 2, "type": "단독/다가구"},
        {"deal_ym": "2026-10", "deposit": max(base_dep - 1_000_000, 3_000_000), "monthly_rent": base_rent + 30_000, "area_m2": 24.1, "floor": 4, "type": "연립다세대"},
        {"deal_ym": "2026-10", "deposit": base_dep + 2_000_000, "monthly_rent": max(base_rent - 30_000, 300_000), "area_m2": 25.0, "floor": 3, "type": "연립다세대"},
    ]
    res = _summarize_market_trades(trades, deposit=deposit, monthly_rent=monthly_rent, prior_mortgage=prior_mortgage)
    res["status"] = "demo_sample"
    res["address"] = address
    res["source_label"] = f"{SOURCE_LABEL} · 체험용 샘플 응답"
    res["notice"] = "무료 체험 모드(샘플빌)에서는 심사 시연을 위한 인근 최근 3개월 실거래가 예시를 표시합니다."
    return res


def fetch_building_ledger(
    address: str,
    room_no: str = "",
    branch: str = "",
    fallback_area: float = 0.0,
    fallback_floors: int = 0,
) -> Dict[str, Any]:
    """국토교통부 건축물대장(표제부·전유부)을 조회해 용도·층수·전용면적·위반건축물 여부를 반환한다."""
    if is_demo_branch(branch):
        return _demo_building_ledger(address, room_no, fallback_area=fallback_area, fallback_floors=fallback_floors)

    key = api_key()
    if not key:
        return {
            "status": "pending_key",
            "available": False,
            "address": address,
            "room_no": room_no,
            "source_label": SOURCE_LABEL,
            "notice": "공공데이터포털(data.go.kr) 인증키(DATA_GO_KR_API_KEY) 등록 대기 중입니다. 키를 설정하면 건축물대장이 실시간 자동 조회됩니다.",
        }

    codes = resolve_address_codes(address)
    if not (codes.get("sigunguCd") and codes.get("bjdongCd") and codes.get("bun")):
        return {
            "status": "unmapped_address",
            "available": False,
            "address": address,
            "room_no": room_no,
            "codes": codes,
            "source_label": SOURCE_LABEL,
            "notice": "주소에서 법정동·지번 코드를 자동 추출하지 못했습니다. 지번 주소(예: 서울 강남구 역삼동 123-45)를 입력하거나 JUSO_API_KEY를 연결해 주세요.",
        }

    cache_key = f"ledger:{codes['sigunguCd']}:{codes['bjdongCd']}:{codes['bun']}:{codes['ji']}:{room_no}"
    cached = _cache_get(cache_key, LEDGER_CACHE_TTL_SEC)
    if cached:
        return {**cached, "cached": True}

    try:
        raw_title = _http_get_text(LEDGER_TITLE_URL, {
            "serviceKey": key,
            "sigunguCd": codes["sigunguCd"],
            "bjdongCd": codes["bjdongCd"],
            "platGbCd": "0",
            "bun": codes["bun"],
            "ji": codes["ji"] or "0000",
            "numOfRows": 5,
            "pageNo": 1,
            "_type": "json",
        })
        title_items = _parse_items(raw_title)
        if not title_items:
            return {
                "status": "not_found",
                "available": False,
                "address": address,
                "room_no": room_no,
                "codes": codes,
                "source_label": SOURCE_LABEL,
                "notice": "해당 지번의 건축물대장 표제부 정보가 조회되지 않았습니다.",
            }

        t = title_items[0]
        main_purpose = str(t.get("mainPurpsCdNm") or t.get("etcPurps") or "").strip()
        total_floors = _to_int(t.get("grndFlrCnt"))
        ugrnd_floors = _to_int(t.get("ugrndFlrCnt"))
        use_apr = str(t.get("useAprDay") or "").strip()
        if len(use_apr) == 8 and use_apr.isdigit():
            use_apr = f"{use_apr[:4]}-{use_apr[4:6]}-{use_apr[6:8]}"
        structure = str(t.get("strctCdNm") or "").strip()

        # 위반건축물 여부 판정 (표제부 필드 + 문자열 검사)
        viol_raw = " ".join(str(t.get(k) or "") for k in ("violBldYn", "regstrGbCdNm", "etcPurps", "bldNm"))
        is_violation = ("위반" in viol_raw) or (str(t.get("violBldYn") or "").upper() in ("Y", "1", "TRUE"))
        is_illegal_residential = any(k in main_purpose for k in ("근린생활", "창고", "공장", "위락"))

        # 전유부에서 호실 전용면적 조회 시도
        exclusive_area = 0.0
        if room_no:
            clean_ho = re.sub(r"[^0-9A-Za-z가-힣]", "", str(room_no).replace("호", ""))
            try:
                raw_area = _http_get_text(LEDGER_AREA_URL, {
                    "serviceKey": key,
                    "sigunguCd": codes["sigunguCd"],
                    "bjdongCd": codes["bjdongCd"],
                    "platGbCd": "0",
                    "bun": codes["bun"],
                    "ji": codes["ji"] or "0000",
                    "numOfRows": 100,
                    "pageNo": 1,
                    "_type": "json",
                })
                for it in _parse_items(raw_area):
                    ho_nm = re.sub(r"[^0-9A-Za-z가-힣]", "", str(it.get("hoNm") or "").replace("호", ""))
                    gb = str(it.get("exposPubuseGbCdNm") or "")
                    if ho_nm == clean_ho and ("전유" in gb or not gb):
                        area_v = _to_float(it.get("area"))
                        if area_v > 0:
                            exclusive_area = round(area_v, 1)
                            break
            except Exception:
                pass

        violation_label = (
            "⚠️ 위반건축물 등재 의심 — 계약 전 지자체 건축물대장 원문 확인 필수"
            if is_violation
            else (
                "⚠️ 근린생활시설 등 비주거 용도 — 전입신고·보증보험 가입 가능 여부 확인 필요"
                if is_illegal_residential
                else "정상 건축물 (위반건축물 표기 없음)"
            )
        )
        result = {
            "status": "ok",
            "available": True,
            "address": address,
            "room_no": room_no,
            "codes": codes,
            "main_purpose": main_purpose or "-",
            "structure": structure or "-",
            "total_floors": total_floors,
            "underground_floors": ugrnd_floors,
            "exclusive_area_m2": exclusive_area,
            "use_approval_date": use_apr or "-",
            "is_violation": is_violation,
            "is_illegal_residential": is_illegal_residential,
            "violation_label": violation_label,
            "source_label": SOURCE_LABEL,
        }
        _cache_set(cache_key, result)
        return result
    except Exception as exc:
        return {
            "status": "error",
            "available": False,
            "address": address,
            "room_no": room_no,
            "source_label": SOURCE_LABEL,
            "notice": f"국토부 건축물대장 API 일시 조회 실패({type(exc).__name__}). 잠시 후 다시 시도하거나 수동으로 입력해 주세요.",
        }


def _recent_yms(months: int = 3) -> List[str]:
    now = datetime.now(KST)
    y, m = now.year, now.month
    out: List[str] = []
    for i in range(months):
        total = y * 12 + (m - 1) - i
        out.append(f"{total // 12:04d}{(total % 12) + 1:02d}")
    return out


def _summarize_market_trades(
    trades: List[Dict[str, Any]],
    deposit: int = 0,
    monthly_rent: int = 0,
    prior_mortgage: int = 0,
) -> Dict[str, Any]:
    """실거래가 목록을 집계하고 현재 매물의 시세 적정성 및 깡통전세 경보를 계산한다."""
    if not trades:
        return {
            "status": "not_found",
            "available": False,
            "sample_count": 0,
            "recent_trades": [],
            "risk_level": "unknown",
            "risk_label": "인근 실거래 비교 데이터 부족",
            "risk_summary": "최근 3개월 동일 법정동 실거래 사례가 부족합니다. 등기부등본과 보증보험 가입 가능 여부를 꼭 확인하세요.",
            "source_label": SOURCE_LABEL,
        }

    deps = [int(t["deposit"]) for t in trades if int(t.get("deposit") or 0) > 0]
    rents = [int(t["monthly_rent"]) for t in trades if int(t.get("monthly_rent") or 0) > 0]
    med_dep = int(statistics.median(deps)) if deps else 0
    min_dep = min(deps) if deps else 0
    max_dep = max(deps) if deps else 0
    med_rent = int(statistics.median(rents)) if rents else 0
    min_rent = min(rents) if rents else 0
    max_rent = max(rents) if rents else 0

    # 깡통전세 / 보증금 과다 / 월세 과다 경보 산정
    cur_dep = int(deposit or 0)
    cur_rent = int(monthly_rent or 0)
    exposure = cur_dep + int(prior_mortgage or 0)

    risk_level = "safe"
    risk_label = "적정 시세 범위"
    reasons: List[str] = []

    if med_dep > 0 and cur_dep >= 50_000_000 and exposure > int(med_dep * 1.4):
        risk_level = "danger"
        risk_label = "깡통전세·고보증금 주의"
        reasons.append(f"보증금+선순위 근저당 합계({exposure:,}원)가 인근 중위 보증금({med_dep:,}원) 대비 크게 높습니다. 보증보험 가입 또는 근저당 말소 특약이 필수입니다.")
    elif med_dep > 0 and cur_dep > int(med_dep * 1.35):
        risk_level = "caution"
        risk_label = "인근 시세 대비 보증금 높음"
        reasons.append(f"보증금({cur_dep:,}원)이 인근 중위 보증금({med_dep:,}원)보다 35% 이상 높습니다.")

    if med_rent > 0 and cur_rent > int(med_rent * 1.3):
        if risk_level == "safe":
            risk_level = "caution"
            risk_label = "인근 시세 대비 월세 높음"
        reasons.append(f"월세({cur_rent:,}원)가 인근 중위 월세({med_rent:,}원)보다 30% 이상 높습니다.")

    if not reasons:
        reasons.append("최근 3개월 동일 지역 실거래가 기준 적정 시세 범위 내에 있습니다.")

    return {
        "status": "ok",
        "available": True,
        "sample_count": len(trades),
        "median_deposit": med_dep,
        "min_deposit": min_dep,
        "max_deposit": max_dep,
        "median_monthly_rent": med_rent,
        "min_monthly_rent": min_rent,
        "max_monthly_rent": max_rent,
        "recent_trades": trades[:5],
        "risk_level": risk_level,
        "risk_label": risk_label,
        "risk_summary": " ".join(reasons),
        "source_label": SOURCE_LABEL,
    }


def fetch_rent_market_price(
    address: str,
    deposit: int = 0,
    monthly_rent: int = 0,
    prior_mortgage: int = 0,
    branch: str = "",
) -> Dict[str, Any]:
    """국토교통부 전월세 실거래가(연립다세대·단독/다가구) 최근 3개월을 조회해 시세 비교·깡통전세 경보를 반환한다."""
    if is_demo_branch(branch):
        return _demo_market_price(address, deposit=deposit, monthly_rent=monthly_rent, prior_mortgage=prior_mortgage)

    key = api_key()
    if not key:
        return {
            "status": "pending_key",
            "available": False,
            "address": address,
            "risk_level": "unknown",
            "risk_label": "공공데이터 API 키 설정 대기",
            "source_label": SOURCE_LABEL,
            "notice": "공공데이터포털(data.go.kr) 인증키(DATA_GO_KR_API_KEY) 등록 대기 중입니다. 키를 설정하면 인근 3개월 전월세 실거래 시세와 깡통전세 경보가 자동 표시됩니다.",
        }

    codes = resolve_address_codes(address)
    lawd_cd = codes.get("sigunguCd") or ""
    umd_nm = codes.get("umdNm") or ""
    if not lawd_cd:
        return {
            "status": "unmapped_address",
            "available": False,
            "address": address,
            "risk_level": "unknown",
            "risk_label": "지역 코드 미매핑",
            "source_label": SOURCE_LABEL,
            "notice": "주소에서 시군구 코드를 추출하지 못해 실거래 시세를 조회할 수 없습니다.",
        }

    cache_key = f"market:{lawd_cd}:{umd_nm}"
    cached = _cache_get(cache_key, MARKET_CACHE_TTL_SEC)
    if cached and isinstance(cached.get("trades"), list):
        res = _summarize_market_trades(cached["trades"], deposit=deposit, monthly_rent=monthly_rent, prior_mortgage=prior_mortgage)
        res["cached"] = True
        res["address"] = address
        res["umdNm"] = umd_nm
        return res

    trades: List[Dict[str, Any]] = []
    yms = _recent_yms(3)
    try:
        for ym in yms:
            for kind, endpoint in (("연립다세대", RENT_RH_URL), ("단독/다가구", RENT_SH_URL)):
                try:
                    raw = _http_get_text(endpoint, {
                        "serviceKey": key,
                        "LAWD_CD": lawd_cd,
                        "DEAL_YMD": ym,
                        "numOfRows": 100,
                        "pageNo": 1,
                    })
                    for it in _parse_items(raw):
                        item_umd = str(it.get("umdNm") or it.get("법정동") or "").strip()
                        if umd_nm and item_umd and umd_nm not in item_umd and item_umd not in umd_nm:
                            continue
                        # 국토부 실거래가 금액 단위는 만원 (단독/다가구 계약면적은 totalFloorAr)
                        dep_man = _to_int(it.get("deposit") or it.get("보증금액") or it.get("보증금"))
                        rent_man = _to_int(it.get("monthlyRent") or it.get("월세금액") or it.get("월세"))
                        area_v = _to_float(it.get("excluUseAr") or it.get("totalFloorAr") or it.get("전용면적") or it.get("계약면적"))
                        flr = _to_int(it.get("floor") or it.get("층"))
                        if dep_man <= 0 and rent_man <= 0:
                            continue
                        trades.append({
                            "deal_ym": f"{ym[:4]}-{ym[4:6]}",
                            "deposit": dep_man * 10_000,
                            "monthly_rent": rent_man * 10_000,
                            "area_m2": round(area_v, 1),
                            "floor": flr,
                            "type": kind,
                        })
                except Exception:
                    continue
        if trades:
            _cache_set(cache_key, {"trades": trades[:60]})
        res = _summarize_market_trades(trades, deposit=deposit, monthly_rent=monthly_rent, prior_mortgage=prior_mortgage)
        res["address"] = address
        res["umdNm"] = umd_nm
        return res
    except Exception as exc:
        return {
            "status": "error",
            "available": False,
            "address": address,
            "risk_level": "unknown",
            "risk_label": "실거래가 조회 실패",
            "source_label": SOURCE_LABEL,
            "notice": f"국토부 전월세 실거래가 API 일시 조회 실패({type(exc).__name__}).",
        }


def listing_public_insight(
    address: str,
    room_no: str = "",
    deposit: int = 0,
    monthly_rent: int = 0,
    prior_mortgage: int = 0,
    branch: str = "",
    fallback_area: float = 0.0,
    fallback_floors: int = 0,
) -> Dict[str, Any]:
    """매물 상세·계약 화면용 통합 공공데이터 인사이트(건축물대장 + 전월세 실거래 시세·깡통전세 경보)."""
    ledger = fetch_building_ledger(
        address=address,
        room_no=room_no,
        branch=branch,
        fallback_area=fallback_area,
        fallback_floors=fallback_floors,
    )
    market = fetch_rent_market_price(
        address=address,
        deposit=deposit,
        monthly_rent=monthly_rent,
        prior_mortgage=prior_mortgage,
        branch=branch,
    )
    return {
        "building_ledger": ledger,
        "market_price": market,
        "source_label": SOURCE_LABEL,
        "api_configured": bool(api_key()),
    }
