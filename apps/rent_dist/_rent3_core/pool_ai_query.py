"""
apps/rent_dist/_rent3_core/pool_ai_query.py — 관리인 전용 읽기 전용 AI 자연어 Data Pool 조회 엔진.

설계 원칙:
  - 100% 읽기 전용(Read-Only): Data Pool에 어떠한 쓰기·수정·삭제도 수행하지 않는다.
  - 개인정보·보안 보호: 비밀번호·해시·토큰·도어락 비밀번호·계좌번호·기기 목록·본인인증 원문은 절대 읽거나 응답·AI에 전달하지 않는다.
  - 결정론적 정확성 우선: 날짜·호실·이름·건물·금액·미납(FIFO) 조회는 Python이 실제 Data Pool에서 정확히 추출·집계하고,
    GEMINI_API_KEY가 있으면 추출된(민감정보가 제거된) 결과 요약만 자연어로 다듬는다(키 없거나 실패해도 즉시 정확한 답 반환).
"""
from __future__ import annotations

import asyncio
import json
import os
import re
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from .models import Building, Contract, Outlay, Pay, Room, Tenant, current_ym, date_today
from .pool import pool


def _won(n: Any) -> str:
    try:
        return f"{int(n or 0):,}원"
    except (TypeError, ValueError):
        return f"{n or 0}원"


def _building_map() -> Dict[str, str]:
    out: Dict[str, str] = {}
    for b in Building.all():
        out[b.branch] = b.building_name or b.branch
    return out


def _branch_label(branch: str, bmap: Dict[str, str]) -> str:
    return bmap.get(branch, branch)


def _extract_dates(q: str, today: date) -> Dict[str, Any]:
    """질의에서 정확한 날짜(YYYY-MM-DD), 월(YYYY-MM), 연도(YYYY), 최근 기간을 추출한다."""
    exact_date = ""
    ym = ""
    year = ""
    since_date = ""

    # 1) YYYY.MM.DD / YYYY-MM-DD / YYYY/MM/DD / YYYY년 M월 D일
    for pat in (
        r"(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?",
        r"(?<!\d)(\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})(?!\d)",
    ):
        m = re.search(pat, q)
        if m:
            y, mo, dy = int(m.group(1)), int(m.group(2)), int(m.group(3))
            if y < 100:
                y += 2000
            try:
                exact_date = date(y, mo, dy).isoformat()
                ym = f"{y:04d}-{mo:02d}"
                year = f"{y:04d}"
                break
            except ValueError:
                pass

    # 2) M월 D일 (연도 생략)
    if not exact_date:
        m = re.search(r"(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일", q)
        if m:
            mo, dy = int(m.group(1)), int(m.group(2))
            try:
                exact_date = date(today.year, mo, dy).isoformat()
                ym = f"{today.year:04d}-{mo:02d}"
                year = f"{today.year:04d}"
            except ValueError:
                pass

    # 3) YYYY.MM / YYYY-MM / YYYY년 M월
    if not ym:
        m = re.search(r"(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*월?", q)
        if m:
            y, mo = int(m.group(1)), int(m.group(2))
            if 1 <= mo <= 12:
                ym = f"{y:04d}-{mo:02d}"
                year = f"{y:04d}"

    # 4) 상대 표현: 오늘, 어제, 이번 달, 지난달/저번달, 올해, 작년, N월, 최근 N개월/N일
    if not exact_date:
        if "오늘" in q:
            exact_date = today.isoformat()
            ym = f"{today.year:04d}-{today.month:02d}"
        elif "어제" in q:
            d = today - timedelta(days=1)
            exact_date = d.isoformat()
            ym = f"{d.year:04d}-{d.month:02d}"

    if not ym:
        if "이번 달" in q or "이번달" in q or "당월" in q:
            ym = f"{today.year:04d}-{today.month:02d}"
        elif "다음 달" in q or "다음달" in q or "익월" in q:
            ny = today.year + (1 if today.month == 12 else 0)
            nm = 1 if today.month == 12 else today.month + 1
            ym = f"{ny:04d}-{nm:02d}"
        elif "지난달" in q or "지난 달" in q or "저번달" in q or "저번 달" in q or "전월" in q:
            first = today.replace(day=1) - timedelta(days=1)
            ym = f"{first.year:04d}-{first.month:02d}"
        else:
            m = re.search(r"(?<!\d)(\d{1,2})\s*월(?!\s*\d)", q)
            if m:
                mo = int(m.group(1))
                if 1 <= mo <= 12:
                    y = today.year - 1 if ("작년" in q or "지난해" in q) else (today.year + 1 if ("내년" in q or "명년" in q) else today.year)
                    ym = f"{y:04d}-{mo:02d}"

    if not year:
        if "작년" in q or "지난해" in q:
            year = str(today.year - 1)
        elif "올해" in q or "금년" in q:
            year = str(today.year)
        else:
            m = re.search(r"(20\d{2})\s*년", q)
            if m:
                year = m.group(1)

    m_recent_m = re.search(r"최근\s*(\d{1,2})\s*개월", q)
    m_recent_d = re.search(r"최근\s*(\d{1,3})\s*일", q)
    if m_recent_m:
        since_date = (today - timedelta(days=int(m_recent_m.group(1)) * 31)).isoformat()
    elif m_recent_d:
        since_date = (today - timedelta(days=int(m_recent_d.group(1)))).isoformat()

    m_limit = re.search(r"(?:최근|상위)?\s*(\d{1,2})\s*건", q)
    limit = max(1, min(int(m_limit.group(1)), 50)) if m_limit else 30

    return {
        "exact_date": exact_date,
        "ym": ym,
        "year": year,
        "since_date": since_date,
        "limit": limit,
    }


def _extract_entities(q: str, *, forced_branch: str = "") -> Dict[str, Any]:
    """질의 문자열에서 실제 Data Pool에 존재하는 건물·호실·이름을 추출한다.
    forced_branch가 지정되면(임대인 전용 조회) 해당 지점의 객체만 스캔하며 타 지점은 절대 참조하지 않는다."""
    q_low = q.lower()
    bmap = _building_map()

    # 건물/지점 매칭
    branch = forced_branch.strip() if forced_branch else ""
    branch_name = bmap.get(branch, branch) if branch else ""
    if not branch:
        for b in Building.all():
            bname = b.building_name or ""
            candidates = [c for c in (bname, b.branch) if c and len(c) >= 2]
            # '시크빌[chic]' 형태에서도 앞부분 '시크빌' 매칭
            if bname and "[" in bname:
                candidates.append(bname.split("[", 1)[0].strip())
            if any(c.lower() in q_low for c in candidates):
                branch = b.branch
                branch_name = bname or b.branch
                break

    rooms_src = Room.find(branch=branch) if forced_branch else Room.all()
    tenants_src = Tenant.find(branch=branch) if forced_branch else Tenant.all()
    contracts_src = Contract.find(branch=branch) if forced_branch else Contract.all()
    pays_src = Pay.find(include_voided=True, branch=branch) if forced_branch else Pay.find(include_voided=True)

    # 호실 매칭 (예: 501호, 202호 또는 존재하는 호실 번호)
    room_no = ""
    m_room = re.search(r"(?<!\d)(\d{2,4})\s*호", q)
    if m_room:
        room_no = m_room.group(1)
    else:
        existing_rooms = {r.room_no for r in rooms_src if r.room_no}
        for tok in re.findall(r"(?<!\d)(\d{3,4})(?!\d)", q):
            if tok in existing_rooms and not (2000 <= int(tok) <= 2099):
                room_no = tok
                break

    # 이름 매칭 (임차인·계약·입금자명 중 2글자 이상인 실제 등록 이름, 긴 이름 우선)
    known_names: set[str] = set()
    for t in tenants_src:
        if t.name and len(t.name.strip()) >= 2:
            known_names.add(t.name.strip())
    for c in contracts_src:
        if c.tenant_name and len(c.tenant_name.strip()) >= 2:
            known_names.add(c.tenant_name.strip())
        for pn in (c.payer_names or []):
            if pn and len(str(pn).strip()) >= 2:
                known_names.add(str(pn).strip())
    for p in pays_src:
        if p.payer_name and len(p.payer_name.strip()) >= 2:
            known_names.add(p.payer_name.strip())

    matched_names = [nm for nm in sorted(known_names, key=len, reverse=True) if nm in q]
    person_name = matched_names[0] if matched_names else ""

    return {
        "branch": branch,
        "branch_name": branch_name,
        "room_no": room_no,
        "person_name": person_name,
        "bmap": bmap,
    }


def _detect_intent(q: str, entities: Dict[str, Any]) -> str:
    if any(k in q for k in ("미납", "연체", "밀린", "안 낸", "안낸", "미수", "대기액", "납부 예정", "납부예정")):
        return "unpaid"
    if any(k in q for k in ("공실", "빈 방", "빈방", "입주 가능")):
        return "vacancy"
    if any(k in q for k in ("목표액", "목표", "청구액", "청구 합계", "청구합계", "받을 돈", "받을돈", "수납 예정액", "수납예정액", "월세 합계", "월세합계", "수납률", "수납 현황", "수납현황")):
        return "monthly_target"
    if any(k in q for k in ("수납", "입금", "납부", "월세 낸", "결제", "이체", "무효")):
        return "payment"
    if any(k in q for k in ("만기", "계약", "보증금", "전입", "퇴실", "재계약", "연장")):
        return "contract"
    if any(k in q for k in ("지출", "경비", "수선", "청소비 지출", "운영비")):
        return "outlay"
    if any(k in q for k in ("감사", "이력", "로그", "변경 기록", "누가")):
        return "event"
    if entities["person_name"] or entities["room_no"]:
        return "person_overview"
    return "payment"


def _match_pay_person(p: Pay, name: str, contract_map: Dict[str, Contract]) -> bool:
    if not name:
        return True
    if name in (p.payer_name or ""):
        return True
    ct = contract_map.get(p.id_contract)
    if ct and (name in (ct.tenant_name or "") or any(name in str(x) for x in (ct.payer_names or []))):
        return True
    return False


def _query_payments(q: str, dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    include_voided = any(k in q for k in ("무효", "취소", "전체", "삭제"))
    all_pays = Pay.find(include_voided=include_voided)
    bmap = ent["bmap"]
    cmap = {c.id: c for c in Contract.all()}

    base: List[Pay] = []
    for p in all_pays:
        if ent["branch"] and p.branch != ent["branch"]:
            continue
        if ent["room_no"] and p.room_no != ent["room_no"]:
            continue
        if ent["person_name"] and not _match_pay_person(p, ent["person_name"], cmap):
            continue
        base.append(p)

    # 날짜/월/연도 필터 적용
    filtered: List[Pay] = list(base)
    fallback_note = ""
    if dt["exact_date"]:
        exact_hits = [p for p in base if (p.paid_date or "")[:10] == dt["exact_date"]]
        if exact_hits:
            filtered = exact_hits
        else:
            # 당일 입금이 없으면 같은 달 → 그래도 없으면 해당 인물/호실의 최근 내역을 친절히 안내
            month_hits = [p for p in base if (p.billing_month or "") == dt["ym"] or (p.paid_date or "").startswith(dt["ym"])]
            if month_hits:
                filtered = month_hits
                fallback_note = f"{dt['exact_date']} 당일 수납 기록은 없으며, 같은 달({dt['ym']}) 수납 내역 {len(month_hits)}건을 함께 표시했습니다."
            elif base and (ent["person_name"] or ent["room_no"]):
                filtered = base
                fallback_note = f"{dt['exact_date']} 당일 수납 기록은 없으며, 최근 수납 내역을 대신 표시했습니다."
            else:
                filtered = []
    elif dt["ym"]:
        filtered = [p for p in base if (p.billing_month or "") == dt["ym"] or (p.paid_date or "").startswith(dt["ym"])]
    elif dt["since_date"]:
        filtered = [p for p in base if (p.paid_date or "") >= dt["since_date"]]
    elif dt["year"]:
        filtered = [p for p in base if (p.billing_month or "").startswith(dt["year"]) or (p.paid_date or "").startswith(dt["year"])]

    filtered.sort(key=lambda p: (p.paid_date or "", p.billing_month or "", p.id), reverse=True)
    total_count = len(filtered)
    active_sum = sum(int(p.total_amount or 0) for p in filtered if p.status != "VOIDED")
    shown = filtered[: dt["limit"]]

    rows = [
        {
            "납부일": (p.paid_date or "")[:10],
            "귀속월": p.billing_month or "",
            "건물": _branch_label(p.branch, bmap),
            "호실": f"{p.room_no}호" if p.room_no else "",
            "입금자": p.payer_name or (cmap.get(p.id_contract).tenant_name if cmap.get(p.id_contract) else ""),
            "금액": _won(p.total_amount),
            "상태": "무효" if p.status == "VOIDED" else "정상",
            "구분": p.method or "",
        }
        for p in shown
    ]
    cols = ["납부일", "귀속월", "건물", "호실", "입금자", "금액", "상태"]

    who = " ".join(x for x in (ent["branch_name"], f"{ent['room_no']}호" if ent["room_no"] else "", ent["person_name"]) if x) or "전체"
    if total_count == 0:
        ans = f"{who} 조건에 해당하는 수납 내역이 없습니다."
    else:
        ans = f"{who} 수납 내역 {total_count}건(정상 합계 {_won(active_sum)})을 찾았습니다."
        if fallback_note:
            ans = f"{fallback_note} (표시 합계 {_won(active_sum)})"
        elif total_count > len(shown):
            ans += f" 최신 {len(shown)}건을 표시합니다."

    return {
        "intent": "payment",
        "answer": ans,
        "total": total_count,
        "summary_amount": active_sum,
        "columns": cols,
        "rows": rows,
    }


def _query_monthly_target(q: str, dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    """특정 월(기본: 당월)의 수납 목표액(청구 합계)·수납액·대기액·미납액을 대시보드 원장과 동일하게 집계한다."""
    bmap = ent["bmap"]
    target_ym = dt["ym"] or current_ym()
    rooms = Room.find(branch=ent["branch"]) if ent["branch"] else Room.all()
    rooms = sorted(rooms, key=lambda r: (r.branch, r.room_no))

    monthly_target = 0
    monthly_collected = 0
    monthly_due_soon = 0
    monthly_overdue = 0
    rows: List[Dict[str, Any]] = []

    for r in rooms:
        if ent["room_no"] and r.room_no != ent["room_no"]:
            continue
        if not r.active_contract_id:
            continue
        ct = Contract.get(r.active_contract_id)
        if not ct:
            continue
        if ent["person_name"] and ent["person_name"] not in (ct.tenant_name or ""):
            continue
        lg = ct.ledger(up_to_ym=target_ym)
        cur_row = next((m for m in lg.get("months", []) if m.get("ym") == target_ym), None)
        if not cur_row:
            continue
        due = int(cur_row.get("due", 0))
        paid = int(cur_row.get("paid", 0))
        unpaid = int(cur_row.get("unpaid", 0))
        if due <= 0 and paid <= 0 and unpaid <= 0:
            continue
        phase = cur_row.get("phase", "")
        monthly_target += due
        monthly_collected += paid
        if unpaid > 0:
            if phase == "DUE_SOON":
                monthly_due_soon += unpaid
                st_label = "납부 예정"
            else:
                monthly_overdue += unpaid
                st_label = "미납"
        else:
            st_label = "완납"
        rows.append(
            {
                "건물": _branch_label(r.branch, bmap),
                "호실": f"{r.room_no}호",
                "임차인": ct.tenant_name or "",
                "청구월": target_ym,
                "목표액": _won(due),
                "수납액": _won(paid),
                "잔여": _won(unpaid),
                "상태": st_label,
            }
        )

    rate = round(monthly_collected * 100 / monthly_target) if monthly_target > 0 else 0
    who = " ".join(x for x in (ent["branch_name"], f"{ent['room_no']}호" if ent["room_no"] else "", ent["person_name"]) if x) or "전체"
    if not rows:
        ans = f"{who} {target_ym} 청구 대상 호실이 없습니다 (목표액 0원)."
    else:
        ans = (
            f"{who} {target_ym} 수납 목표액은 {_won(monthly_target)}입니다 "
            f"({len(rows)}실 · 수납 {_won(monthly_collected)} [{rate}%] · 대기 {_won(monthly_due_soon)} · 미납 {_won(monthly_overdue)})."
        )

    cols = ["건물", "호실", "임차인", "청구월", "목표액", "수납액", "잔여", "상태"]
    return {
        "intent": "monthly_target",
        "answer": ans,
        "total": len(rows),
        "summary_amount": monthly_target,
        "columns": cols,
        "rows": rows[: dt["limit"]],
    }


def _query_unpaid(q: str, dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    bmap = ent["bmap"]
    today = date_today()
    want_waiting = any(k in q for k in ("대기", "예정", "납부 예정", "납부예정"))
    rows: List[Dict[str, Any]] = []
    overdue_sum = 0
    waiting_sum = 0

    for ct in Contract.find(status="ACTIVE"):
        if ent["branch"] and ct.branch != ent["branch"]:
            continue
        if ent["room_no"] and ct.room_no != ent["room_no"]:
            continue
        if ent["person_name"] and ent["person_name"] not in (ct.tenant_name or ""):
            continue
        sch = ct.billing_notice_schedule(as_of=today)
        past_amt = int(sch.get("past_unpaid_amount") or 0)
        up_amt = int(sch.get("upcoming_unpaid_amount") or 0)
        if past_amt > 0:
            overdue_sum += past_amt
            rows.append({
                "구분": "미납",
                "건물": _branch_label(ct.branch, bmap),
                "호실": f"{ct.room_no}호",
                "임차인": ct.tenant_name,
                "미납월": ", ".join(sch.get("unpaid_months") or []),
                "금액": _won(past_amt),
                "납부일": f"매월 {sch.get('payment_day')}일",
                "_sort": (0, -past_amt, ct.branch, ct.room_no),
            })
        elif (want_waiting or ent["person_name"] or ent["room_no"]) and up_amt > 0:
            waiting_sum += up_amt
            rows.append({
                "구분": "납부예정(대기)",
                "건물": _branch_label(ct.branch, bmap),
                "호실": f"{ct.room_no}호",
                "임차인": ct.tenant_name,
                "미납월": str(sch.get("upcoming_billing_ym") or ""),
                "금액": _won(up_amt),
                "납부일": f"{sch.get('upcoming_due_date')} (D-{sch.get('days_until_due')})",
                "_sort": (1, -up_amt, ct.branch, ct.room_no),
            })

    rows.sort(key=lambda r: r["_sort"])
    clean_rows = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows[: dt["limit"]]]
    cols = ["구분", "건물", "호실", "임차인", "미납월", "금액", "납부일"]

    who = " ".join(x for x in (ent["branch_name"], f"{ent['room_no']}호" if ent["room_no"] else "", ent["person_name"]) if x) or "전체"
    if not clean_rows:
        ans = f"{who} 기준으로 현재 확인되는 미납 내역이 없습니다."
    else:
        parts = []
        if overdue_sum:
            parts.append(f"미납 합계 {_won(overdue_sum)}")
        if waiting_sum:
            parts.append(f"납부예정 합계 {_won(waiting_sum)}")
        ans = f"{who} 기준 {len(rows)}건 ({' · '.join(parts)})이 확인되었습니다."

    return {
        "intent": "unpaid",
        "answer": ans,
        "total": len(rows),
        "summary_amount": overdue_sum + waiting_sum,
        "columns": cols,
        "rows": clean_rows,
    }


def _query_contracts(q: str, dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    bmap = ent["bmap"]
    only_expiring = any(k in q for k in ("만기", "임박", "곧 끝", "종료 예정"))
    include_all = any(k in q for k in ("전체", "종료", "퇴실", "과거", "이력"))
    cts = Contract.all() if include_all else Contract.find(status="ACTIVE")
    rows: List[Dict[str, Any]] = []
    for ct in cts:
        if ent["branch"] and ct.branch != ent["branch"]:
            continue
        if ent["room_no"] and ct.room_no != ent["room_no"]:
            continue
        if ent["person_name"] and ent["person_name"] not in (ct.tenant_name or ""):
            continue
        days = ct.days_to_expiry()
        if only_expiring and (days is None or days > 180):
            continue
        rows.append({
            "건물": _branch_label(ct.branch, bmap),
            "호실": f"{ct.room_no}호",
            "임차인": ct.tenant_name,
            "상태": ct.status,
            "보증금": _won(ct.deposit),
            "월세+관리비": _won(int(ct.monthly_rent or 0) + int(ct.maintenance_fee or 0)),
            "만기일": f"{ct.expiry_date} (D-{days})" if ct.expiry_date and days is not None else (ct.expiry_date or ""),
            "_sort": (days if days is not None else 99999, ct.branch, ct.room_no),
        })
    rows.sort(key=lambda r: r["_sort"])
    clean_rows = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows[: dt["limit"]]]
    cols = ["건물", "호실", "임차인", "상태", "보증금", "월세+관리비", "만기일"]
    ans = (
        f"조건에 맞는 계약 {len(rows)}건을 찾았습니다."
        if rows
        else "조건에 해당하는 계약이 없습니다."
    )
    return {"intent": "contract", "answer": ans, "total": len(rows), "columns": cols, "rows": clean_rows}


def _query_vacancies(dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    bmap = ent["bmap"]
    rows: List[Dict[str, Any]] = []
    for r in Room.all():
        if r.is_occupied:
            continue
        if ent["branch"] and r.branch != ent["branch"]:
            continue
        if ent["room_no"] and r.room_no != ent["room_no"]:
            continue
        rows.append({
            "건물": _branch_label(r.branch, bmap),
            "호실": f"{r.room_no}호",
            "보증금": _won(r.deposit),
            "월세+관리비": _won(int(r.monthly_rent or 0) + int(r.maintenance_fee or 0)),
            "매물공개": "공개 중" if r.is_published else "비공개",
        })
    cols = ["건물", "호실", "보증금", "월세+관리비", "매물공개"]
    ans = f"현재 공실은 총 {len(rows)}실입니다." if rows else "현재 조건에 해당하는 공실이 없습니다(전 호실 가동 중)."
    return {"intent": "vacancy", "answer": ans, "total": len(rows), "columns": cols, "rows": rows[: dt["limit"]]}


def _query_outlays(dt: Dict[str, Any], ent: Dict[str, Any]) -> Dict[str, Any]:
    bmap = ent["bmap"]
    items = []
    for o in Outlay.all():
        if ent["branch"] and o.branch != ent["branch"]:
            continue
        if dt["exact_date"] and (o.expense_date or "")[:10] != dt["exact_date"]:
            continue
        elif dt["ym"] and not (o.expense_date or "").startswith(dt["ym"]):
            continue
        elif dt["year"] and not (o.expense_date or "").startswith(dt["year"]):
            continue
        items.append(o)
    items.sort(key=lambda o: o.expense_date or "", reverse=True)
    total_amt = sum(int(o.amount or 0) for o in items)
    rows = [
        {
            "지출일": (o.expense_date or "")[:10],
            "건물": _branch_label(o.branch, bmap),
            "항목": o.category_label,
            "내용": o.title or o.memo or "",
            "거래처": o.vendor or "",
            "금액": _won(o.amount),
        }
        for o in items[: dt["limit"]]
    ]
    cols = ["지출일", "건물", "항목", "내용", "거래처", "금액"]
    ans = f"조건에 맞는 지출 {len(items)}건(합계 {_won(total_amt)})을 찾았습니다." if items else "해당 조건의 지출 내역이 없습니다."
    return {"intent": "outlay", "answer": ans, "total": len(items), "summary_amount": total_amt, "columns": cols, "rows": rows}


def _query_events(q: str, dt: Dict[str, Any], ent: Dict[str, Any], *, forced_branch: str = "") -> Dict[str, Any]:
    evs = pool().recent_events(limit=200)
    allowed_ids: Optional[set[str]] = None
    if forced_branch:
        allowed_ids = set()
        for b in Building.find(branch=forced_branch):
            allowed_ids.add(b.id)
        for r in Room.find(branch=forced_branch):
            allowed_ids.add(r.id)
        for t in Tenant.find(branch=forced_branch):
            allowed_ids.add(t.id)
        for c in Contract.find(branch=forced_branch):
            allowed_ids.add(c.id)
        for p in Pay.find(include_voided=True, branch=forced_branch):
            allowed_ids.add(p.id)
        for o in Outlay.find(branch=forced_branch):
            allowed_ids.add(o.id)
    matched = []
    for e in evs:
        if allowed_ids is not None and str(e.get("id") or "") not in allowed_ids:
            continue
        blob = f"{e.get('at','')} {e.get('collection','')} {e.get('action','')} {e.get('summary','')} {e.get('actor','')}"
        if ent["room_no"] and f"{ent['room_no']}호" not in blob and ent["room_no"] not in blob:
            continue
        if ent["person_name"] and ent["person_name"] not in blob:
            continue
        if dt["exact_date"] and not str(e.get("at") or "").startswith(dt["exact_date"]):
            continue
        elif dt["ym"] and not str(e.get("at") or "").startswith(dt["ym"]):
            continue
        matched.append({
            "시각": str(e.get("at") or "").replace("T", " "),
            "출처": str(e.get("app_source") or ""),
            "파일": f"{e.get('collection', '')}.json",
            "작업": str(e.get("action") or ""),
            "요약": str(e.get("summary") or ""),
        })
    cols = ["시각", "출처", "파일", "작업", "요약"]
    ans = f"최근 변경 이력 중 조건에 맞는 {len(matched)}건을 찾았습니다." if matched else "최근 변경 이력에서 일치하는 기록을 찾지 못했습니다."
    return {"intent": "event", "answer": ans, "total": len(matched), "columns": cols, "rows": matched[: dt["limit"]]}


async def _polish_with_gemini(question: str, result: Dict[str, Any]) -> Tuple[str, bool]:
    """GEMINI_API_KEY가 있으면 추출된 안전한 표 결과(민감정보 제외)만 바탕으로 1~2문장 한국어 요약을 만든다."""
    if not (os.getenv("GEMINI_API_KEY") or "").strip():
        return result["answer"], False
    try:
        from shared.ai.gemini_client import GeminiClient

        client = GeminiClient()
        if not client.is_available:
            return result["answer"], False

        sample_rows = (result.get("rows") or [])[:15]
        prompt = (
            "너는 임대관리 SaaS 총괄 관리인을 돕는 읽기 전용 조회 도우미다.\n"
            "아래 [질문]과 서버가 실제 DB에서 조회한 [사실 결과]만 근거로 한국어 1~2문장으로 간결하게 답해라.\n"
            "규칙: 사실 결과에 없는 금액·날짜·이름을 절대 지어내지 말고, 수정·삭제를 수행했다고 말하지 마라.\n\n"
            f"[질문] {question}\n"
            f"[기본 요약] {result.get('answer', '')}\n"
            f"[조회 건수] {result.get('total', 0)}건\n"
            f"[표 데이터(상위 15건)] {json.dumps(sample_rows, ensure_ascii=False)}\n"
        )

        def _sync_call() -> str:
            return asyncio.run(client.generate_text(prompt))

        text = await asyncio.wait_for(asyncio.to_thread(_sync_call), timeout=5.0)
        cleaned = (text or "").strip()
        if cleaned and not client.last_error and len(cleaned) <= 600:
            return cleaned, True
    except Exception:
        pass
    return result["answer"], False


async def ask_readonly(
    question: str,
    *,
    use_ai: bool = True,
    forced_branch: str = "",
    role: str = "",
    allow_menu: bool = True,
) -> Dict[str, Any]:
    """자연어 질문을 읽기 전용으로 처리해 역할별 메뉴 이동 또는 정확한 표·요약을 반환한다.
    forced_branch가 지정되면 해당 건물(지점) 데이터만 격리 조회한다."""
    q = (question or "").strip()
    if not q:
        return {
            "read_only": True,
            "mode": "query",
            "intent": "empty",
            "answer": "궁금한 내용을 입력해 주세요. 예: '2026.11.25 안동기 수납내역 찾아줘'",
            "total": 0,
            "columns": [],
            "rows": [],
            "ai_enhanced": False,
        }

    # 1순위: 로그인 역할에 허용된 메뉴 카탈로그에서 먼저 탐색 (매칭 시 Knowledge Pool 조회 생략)
    if allow_menu and role:
        from . import ai_menu_router
        menu_hit = await ai_menu_router.route_menu(role, q, use_ai=use_ai)
        if menu_hit is not None:
            return menu_hit

    today = date_today()
    dt = _extract_dates(q, today)
    ent = _extract_entities(q, forced_branch=forced_branch)
    intent = _detect_intent(q, ent)

    if intent == "unpaid":
        res = _query_unpaid(q, dt, ent)
    elif intent == "vacancy":
        res = _query_vacancies(dt, ent)
    elif intent == "monthly_target":
        res = _query_monthly_target(q, dt, ent)
    elif intent == "contract":
        res = _query_contracts(q, dt, ent)
    elif intent == "outlay":
        res = _query_outlays(dt, ent)
    elif intent == "event":
        res = _query_events(q, dt, ent, forced_branch=forced_branch)
    elif intent == "person_overview":
        # 호실/이름만 입력한 경우: 수납 내역 + 미납 요약 함께 제공
        pay_res = _query_payments(q, dt, ent)
        unpaid_res = _query_unpaid(q + " 대기", dt, ent)
        extra = f" / {unpaid_res['answer']}" if unpaid_res["total"] > 0 else " / 현재 미납 없음"
        pay_res["answer"] = pay_res["answer"] + extra
        res = pay_res
    else:
        res = _query_payments(q, dt, ent)

    ai_used = False
    if use_ai:
        res["answer"], ai_used = await _polish_with_gemini(q, res)

    return {
        "read_only": True,
        "mode": "query",
        "question": q,
        "parsed": {
            "intent": res["intent"],
            "branch": ent["branch_name"] or ent["branch"],
            "room_no": ent["room_no"],
            "person_name": ent["person_name"],
            "exact_date": dt["exact_date"],
            "ym": dt["ym"],
        },
        "answer": res["answer"],
        "total": res["total"],
        "columns": res["columns"],
        "rows": res["rows"],
        "ai_enhanced": ai_used,
    }
