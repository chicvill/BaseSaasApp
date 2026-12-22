"""정관 값과 법인 지배구조 검증. 외부 의존 없음(순수 함수).

원칙(구현 계획서 4.7):
- 자본금 = 액면가 × 설립 시 발행 주식 수. 입력받지 않고 계산한다.
- 발행예정 총수 < 설립 시 발행 수 이면 오류. (둘의 비율 제한은 현행 법에 없다는 것이 정관 문서의 결론이다. 법제처 원문 확인 필요)
- 임기 만료는 알림만 한다. 권한을 자동으로 멈추지 않는다(상법 제386조: 후임 선임 전까지 권리의무 유지 — 세부 요건 미확인).
- 법적 판단이 필요한 항목은 level="info"/"warn" 로 알리고 막지 않는다. 오류(error)는 값이 모순일 때만 쓴다.
- 이 모듈의 문구는 법률 자문이 아니다.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Iterable, List, Optional, Sequence

# 정관 예제 제20조의 주주총회 결의사항(소규모회사: 이사회가 없어 총회가 맡는 것). 금액 기준이 있는 것은 AMOUNT_KINDS.
RESOLUTION_KINDS = {
    "REP_DIRECTOR": "대표이사 선임·해임",
    "SHARE_TRANSFER": "주식 양도 승인",
    "NEW_SHARES": "신주 발행",
    "BONDS": "사채 발행",
    "DIRECTOR_TRANSACTION": "이사 거래·경업 승인",
    "PROPERTY_DEAL": "부동산 취득·처분·담보 제공",
    "BORROWING": "차입·보증",
    "DEPOSIT_BULK_REFUND": "임대보증금 일괄 반환",
    "OTHER": "기타",
}
AMOUNT_KINDS = {"PROPERTY_DEAL", "BORROWING", "DEPOSIT_BULK_REFUND"}   # 금액이 기준 이상이면 결의서를 요구
ALWAYS_KINDS = set(RESOLUTION_KINDS) - AMOUNT_KINDS - {"OTHER"}       # 금액과 관계없이 총회 결의가 필요한 것


@dataclass(frozen=True)
class Issue:
    level: str       # error | warn | info
    code: str
    message: str

    def __str__(self) -> str:
        return f"[{self.level}] {self.code}: {self.message}"


@dataclass(frozen=True)
class Articles:
    name: str
    authorized_shares: int      # 발행예정 주식의 총수
    par_value: int              # 1주의 금액(액면)
    initial_shares: int         # 설립 시 발행 주식 총수
    fiscal_year_end_month: int = 12
    purposes: Sequence[str] = ()


@dataclass(frozen=True)
class Shareholder:
    name: str
    shares: int


@dataclass(frozen=True)
class Director:
    name: str
    role: str                   # REP(대표이사) | DIRECTOR(이사) | AUDITOR(감사)
    term_start: str = ""
    term_end: str = ""          # "YYYY-MM-DD", 비면 임기 미입력


def capital(a: Articles) -> int:
    return a.par_value * a.initial_shares


def validate_articles(a: Articles, small_company_limit: int) -> List[Issue]:
    out: List[Issue] = []
    if not a.name.strip():
        out.append(Issue("error", "NAME_EMPTY", "상호가 비어 있습니다."))
    if a.par_value <= 0:
        out.append(Issue("error", "PAR_VALUE", "1주의 금액은 0보다 커야 합니다."))
    if a.initial_shares <= 0:
        out.append(Issue("error", "INITIAL_SHARES", "설립 시 발행 주식 수는 0보다 커야 합니다."))
    if a.authorized_shares < a.initial_shares:
        out.append(Issue("error", "AUTHORIZED_LT_INITIAL",
                         f"발행예정 총수({a.authorized_shares:,})가 설립 시 발행 수({a.initial_shares:,})보다 작습니다."))
    if not 1 <= a.fiscal_year_end_month <= 12:
        out.append(Issue("error", "FISCAL_MONTH", "결산월은 1~12 여야 합니다."))
    if not a.purposes:
        out.append(Issue("info", "PURPOSE_EMPTY", "목적(사업 목적)이 비어 있습니다. 부동산 임대 목적이 정관에 있는지 확인하세요."))
    elif not any("임대" in p for p in a.purposes):
        out.append(Issue("warn", "PURPOSE_NO_RENTAL", "정관 목적에 '임대'가 들어간 항목이 없습니다. 참고 알림입니다. 실제 등기·정관을 확인하세요."))
    if a.par_value > 0 and a.initial_shares > 0 and capital(a) >= small_company_limit:
        out.append(Issue("warn", "CAPITAL_OVER_LIMIT",
                         f"자본금 {capital(a):,}원이 기준({small_company_limit:,}원) 이상입니다. 이사회·감사 등 기관 구성이 달라질 수 있어 "
                         "이 앱의 소규모회사 가정이 맞지 않습니다. 구성 확인이 필요합니다."))
    return out


def validate_shareholders(a: Articles, holders: Iterable[Shareholder]) -> List[Issue]:
    hs = list(holders)
    out: List[Issue] = []
    if not hs:
        return [Issue("info", "NO_SHAREHOLDERS", "주주 명부가 비어 있습니다.")]
    if any(h.shares <= 0 for h in hs):
        out.append(Issue("error", "SHARES_NONPOSITIVE", "주식 수가 0 이하인 주주가 있습니다."))
    total = sum(h.shares for h in hs)
    if total != a.initial_shares:
        out.append(Issue("warn", "SHARES_SUM", f"주주 주식 합계({total:,})가 설립 시 발행 수({a.initial_shares:,})와 다릅니다. "
                                              "설립 후 증자·양도가 있었다면 정상일 수 있습니다."))
    if total > a.authorized_shares:
        out.append(Issue("error", "SHARES_OVER_AUTHORIZED", f"주주 주식 합계({total:,})가 발행예정 총수({a.authorized_shares:,})를 넘습니다."))
    return out


def _d(s: str) -> Optional[date]:
    try:
        return date.fromisoformat(s[:10]) if s else None
    except ValueError:
        return None


def validate_directors(a: Articles, directors: Iterable[Director], as_of: date, small_company_limit: int,
                       notice_days: int = 60) -> List[Issue]:
    ds = list(directors)
    out: List[Issue] = []
    reps = [d for d in ds if d.role == "REP"]
    boards = [d for d in ds if d.role in ("REP", "DIRECTOR")]
    if not reps:
        out.append(Issue("warn", "NO_REP", "대표이사가 지정되어 있지 않습니다."))
    if len(reps) > 1:
        out.append(Issue("info", "MULTI_REP", "대표이사가 2명 이상입니다. 각자 대표인지 공동 대표인지 정관을 확인하세요."))
    small = a.par_value > 0 and capital(a) < small_company_limit
    if small and len(boards) > 2:
        out.append(Issue("warn", "DIRECTORS_OVER_SMALL", f"이사가 {len(boards)}명입니다. 소규모회사 가정(이사 1~2명, 이사회 없음)과 다릅니다. "
                                                         "이사회가 있는 구성이라면 이 앱의 결의·결재 설계를 조정해야 합니다."))
    if small and not boards:
        out.append(Issue("warn", "NO_DIRECTORS", "이사가 한 명도 없습니다."))
    for d in ds:
        end = _d(d.term_end)
        if d.term_end and end is None:
            out.append(Issue("warn", "TERM_BAD_DATE", f"{d.name}: 임기 만료일 형식이 올바르지 않습니다."))
        elif end and end < as_of:
            out.append(Issue("info", "TERM_EXPIRED", f"{d.name}({d.role}) 임기가 {end} 에 끝났습니다. 알림입니다. "
                                                    "후임 선임 전까지 권한이 이어질 수 있어 앱은 권한을 자동으로 멈추지 않습니다. 중임·변경등기를 확인하세요."))
        elif end and end <= as_of + timedelta(days=notice_days):
            out.append(Issue("info", "TERM_SOON", f"{d.name}({d.role}) 임기가 {end} 에 끝납니다({(end - as_of).days}일 남음)."))
    return out


def requires_resolution(kind: str, amount: int, threshold: int) -> bool:
    """주주총회 결의서(증빙)를 요구해야 하는 거래인가. 정관이 더 엄격하면 그 값을 threshold 로 넣는다.
    법정 요건과 정관 요건 중 엄격한 쪽을 적용하는 것은 사용자 책임이다. 이 함수는 앱의 증빙 요구 기준일 뿐이다."""
    if kind not in RESOLUTION_KINDS:
        raise ValueError(f"알 수 없는 결의 종류: {kind}")
    if kind in ALWAYS_KINDS:
        return True
    if kind in AMOUNT_KINDS:
        return amount >= threshold
    return False


def validate_resolution(kind: str, resolved_on: str, title: str, evidence_ref: str) -> List[Issue]:
    out: List[Issue] = []
    if kind not in RESOLUTION_KINDS:
        out.append(Issue("error", "RES_KIND", f"알 수 없는 결의 종류: {kind}"))
    if _d(resolved_on) is None:
        out.append(Issue("error", "RES_DATE", "결의일이 없거나 형식이 올바르지 않습니다."))
    if not title.strip():
        out.append(Issue("error", "RES_TITLE", "결의 제목이 비어 있습니다."))
    if not evidence_ref.strip():
        out.append(Issue("warn", "RES_NO_EVIDENCE", "결의서(증빙) 파일 또는 보관 위치가 연결되지 않았습니다."))
    return out
