"""
apps/_rent3_core/domains/ops_expiry.py — 만기 6~2개월 전 전출계획 확인 및 연장 재계약 예고(ExpiryRenewalCheck) 도메인 객체.
"""
from __future__ import annotations

import time
from typing import Any, ClassVar, Dict, List, Optional, Tuple
from uuid import uuid4

from pydantic import Field

from core.errors import DomainError
from ..models import Contract, Room, date_today, normalize_branch_id, resolve_auto_vat, room_is_vat_target
from ..pool import PoolObj, now_iso
from .ops_support import DirectChat


class ExpiryRenewalCheck(PoolObj):
    """만기 6~2개월 전 전출계획 확인 및 전출의사 없을 때 연장 재계약 예고 객체 (주택임대차보호법 제6조·제7조)."""
    collection: ClassVar[str] = "ops"
    label: ClassVar[str] = "만기 전출확인·재계약예고"

    id: str = Field(default_factory=lambda: f"exp_{uuid4().hex[:8]}")
    branch: str = "main"
    id_building: str = ""
    id_room: str = ""
    room_no: str = ""
    id_contract: str = ""
    id_tenant: str = ""
    tenant_name: str = ""
    lessor_name: str = ""
    expiry_date: str = ""
    notice_deadline_date: str = ""

    # AWAITING_TENANT -> MOVEOUT_PLANNED | STAY_CONFIRMED -> RENEWAL_PREVIEWED -> RENEWAL_ACKNOWLEDGED
    status: str = "AWAITING_TENANT"
    tenant_plan: str = "UNDECIDED"           # UNDECIDED / MOVE_OUT / STAY
    planned_move_out_date: str = ""
    tenant_memo: str = ""
    check_requested_at: str = ""
    tenant_responded_at: str = ""

    renewal_type: str = ""                   # SAME_TERMS / ADJUSTED_WITHIN_5PCT
    current_deposit: int = 0
    current_monthly_rent: int = 0
    current_maintenance_fee: int = 0
    proposed_deposit: int = 0
    proposed_monthly_rent: int = 0
    proposed_maintenance_fee: int = 0
    proposed_term_months: int = 12
    deposit_increase_pct: float = 0.0
    rent_increase_pct: float = 0.0
    renewal_note: str = ""
    cosign_session_id: str = ""
    cosign_session_code: str = ""
    renewal_preview_sent_at: str = ""
    renewal_acknowledged_at: str = ""
    prelist_pending: bool = False            # 전출 예정은 회신되었고, 임대인이 PDF를 만들어 매물 등록할 시점(중도 퇴실 즉시 / 만기 30일 전)을 기다리거나 알림 중
    prelist_open_date: str = ""              # 임대인에게 매물(PDF) 등록 알림을 보내는 날(YYYY-MM-DD: 중도 퇴실은 즉시, 만기 전출은 만기 30일 전)
    prelist_notified_at: str = ""            # 임대인에게 'PDF 작성·매물 등록' 채팅/알림을 보낸 시각

    def summary(self) -> str:
        return f"만기확인 [{self.room_no}호 {self.tenant_name}] {self.status} (만기 {self.expiry_date})"

    _last_due_check: ClassVar[Tuple[str, float]] = ("", 0.0)

    @classmethod
    def activate_due(cls, app_source: str = "rent3_system", force: bool = False) -> int:
        """공개를 미뤄 둔 전출 예정 호실 중 공개일이 된 것을 사전 매물로 올린다(스케줄러가 없어 목록 조회·로그인 때 부른다). 올린 건수를 돌려준다.
        같은 날 60초 안의 반복 호출은 건너뛴다(force=True 는 항상)."""
        today = date_today().isoformat()
        last_day, last_at = cls._last_due_check
        if not force and last_day == today and time.time() - last_at < 60:
            return 0
        cls._last_due_check = (today, time.time())
        n = 0
        for ct in Contract.find(status="SCHEDULED"):        # 미리 체결한 연장 재계약: 시작일(이전 계약 만기일)이 되면 새 조건을 적용한다
            if ct.renews_contract_id and (ct.move_in_date or "9999") <= today:
                room = Room.get(ct.id_room)
                if room is not None and room.reserved_contract_id == ct.id:
                    room.activate_renewal(ct, app_source=app_source)
                    n += 1
        for chk in cls.find(prelist_pending=True):
            if chk.status != "MOVEOUT_PLANNED" or chk.tenant_plan != "MOVE_OUT":
                chk.prelist_pending = False
                chk.save(action="prelisting_pending_dropped", app_source=app_source)
                continue
            room = Room.get(chk.id_room)
            if room is None or not room.is_occupied or room.active_contract_id != chk.id_contract or room.is_published or room.reservation() is not None:
                chk.prelist_pending = False
                chk.save(action="prelisting_pending_cleared", app_source=app_source)
                continue
            if chk.prelist_open_date and today < chk.prelist_open_date:
                continue
            # 자동 공개하지 않고 만기 30일 전(또는 중도 퇴실 즉시) 임대인에게 PDF 작성·매물 등록 알림을 보낸다
            if not chk.prelist_notified_at:
                chk.prelist_notified_at = now_iso()
                chk.save(action="prelisting_alert_notified", app_source=app_source)
                DirectChat(
                    branch=chk.branch,
                    id_room=chk.id_room,
                    room_no=chk.room_no,
                    sender_role="system",
                    sender_name="매물 등록 알림",
                    message=(
                        f"[📄 매물 등록(PDF 작성) 시점 도래] {chk.room_no}호({chk.tenant_name})의 전출 예정일"
                        f"({chk.planned_move_out_date or chk.expiry_date})이 30일 이내로 다가왔습니다. "
                        f"임대매물 등록 화면에서 표준 임대조건서(PDF)를 작성해 매물을 등록해 주세요."
                    ),
                    quick_action_label="📄 PDF 작성 · 매물 등록",
                    quick_action_url=f"/rent3_lessor/?branch={chk.branch}&tab=rooms&room={chk.room_no}",
                ).save(action="chat_auto_sent", app_source=app_source)
                n += 1
        return n

    @classmethod
    def lessor_listing_alerts(cls, branch: str) -> List[Dict[str, Any]]:
        """임대인에게 '지금 표준 임대조건 PDF를 만들어 매물을 등록해야 할' 입주 중 호실 목록을 산출한다.
        - 중도 퇴실 신청(CheckOutSettlement) 또는 만기 이전 전출 예정(planned < expiry): 확인 즉시 알림
        - 만기 전출 예정(MOVEOUT_PLANNED): 만기(전출 예정일) 30일 전부터 알림
        이미 매물 공개(is_published)되었거나 예약 계약이 체결된 호실은 자동으로 제외한다."""
        from .ops_checkout import CheckOutSettlement

        b_id = normalize_branch_id(branch)
        today = date_today().isoformat()
        rooms = sorted(Room.find(branch=b_id), key=lambda r: r.room_no)
        open_co_by_room: Dict[str, CheckOutSettlement] = {}
        for co in CheckOutSettlement.find(branch=b_id):
            if co.status in ("REQUESTED", "CALCULATED", "AGREED", "PAID", "DISPUTED") or (co.status == "DRAFT" and co.requested_at):
                open_co_by_room[co.id_room] = co

        alerts: List[Dict[str, Any]] = []
        for room in rooms:
            if not room.is_occupied or room.is_published or room.reservation() is not None:
                continue
            ct = Contract.get(room.active_contract_id) if room.active_contract_id else None
            co = open_co_by_room.get(room.id)
            if co is not None:
                move_date = (co.desired_date or "").strip() or (ct.expiry_date if ct else "")
                is_early = bool(ct and ct.expiry_date and (not co.desired_date or co.desired_date < ct.expiry_date))
                label = "중도 퇴실 확인" if is_early else "퇴실 신청 확인"
                alerts.append({
                    "room_id": room.id,
                    "room_no": room.room_no,
                    "tenant_name": co.tenant_name or (ct.tenant_name if ct else ""),
                    "reason": "EARLY_MOVEOUT" if is_early else "CHECKOUT_REQUESTED",
                    "move_out_date": move_date,
                    "alert_date": today,
                    "title": f"📄 {room.room_no}호 {label} — PDF 작성 · 매물 등록",
                    "detail": f"퇴실 희망일 {move_date or '미정'} · 지금 표준 임대조건 PDF를 만들어 매물을 등록해 주세요.",
                })
                continue
            chk = cls.for_contract(room.active_contract_id) if room.active_contract_id else None
            if chk is None or chk.status != "MOVEOUT_PLANNED" or chk.tenant_plan != "MOVE_OUT":
                continue
            planned = (chk.planned_move_out_date or chk.expiry_date or "").strip()
            expiry = (chk.expiry_date or (ct.expiry_date if ct else "") or "").strip()
            is_early = bool(planned and expiry and planned < expiry)
            if is_early:
                alerts.append({
                    "room_id": room.id,
                    "room_no": room.room_no,
                    "tenant_name": chk.tenant_name or (ct.tenant_name if ct else ""),
                    "reason": "EARLY_MOVEOUT",
                    "move_out_date": planned,
                    "alert_date": today,
                    "title": f"📄 {room.room_no}호 중도 퇴실 확인 — PDF 작성 · 매물 등록",
                    "detail": f"중도 퇴실 예정일 {planned} · 만기까지 기다리지 않고 지금 PDF를 만들어 매물을 등록해 주세요.",
                })
                continue
            alert_date = (chk.prelist_open_date or room.prelist_open_date(planned)).strip()
            if not alert_date or today >= alert_date:
                alerts.append({
                    "room_id": room.id,
                    "room_no": room.room_no,
                    "tenant_name": chk.tenant_name or (ct.tenant_name if ct else ""),
                    "reason": "EXPIRY_30D",
                    "move_out_date": planned,
                    "alert_date": alert_date or today,
                    "title": f"📄 {room.room_no}호 만기 30일 전 전출 예정 — PDF 작성 · 매물 등록",
                    "detail": f"전출 예정일 {planned} · 표준 임대조건 PDF를 만들어 매물을 등록해 주세요.",
                })
        return alerts

    @classmethod
    def cancel_pending_prelist(cls, contract_id: str, app_source: str = "rent3_lessor") -> None:
        """임대인이 사전 매물 공개를 직접 거둔 경우 미뤄 둔 자동 공개도 취소한다."""
        for chk in cls.find(id_contract=contract_id, prelist_pending=True):
            chk.prelist_pending = False
            chk.save(action="prelisting_pending_cancelled", app_source=app_source)

    @classmethod
    def for_contract(cls, contract_id: str) -> Optional["ExpiryRenewalCheck"]:
        if not contract_id:
            return None
        matches = cls.find(id_contract=contract_id)
        if not matches:
            return None
        return sorted(matches, key=lambda x: x.updated_at, reverse=True)[0]

    @classmethod
    def request_moveout_check(
        cls,
        branch: str,
        room_no: str,
        message_note: str = "",
        app_source: str = "rent3_lessor",
    ) -> "ExpiryRenewalCheck":
        b_id = normalize_branch_id(branch)
        room = Room.first(branch=b_id, room_no=room_no)
        if not room or not room.active_contract_id:
            raise DomainError(f"{room_no}호에는 현재 진행 중인 활성 임대차 계약이 없습니다.")

        ct = Contract.require(room.active_contract_id)
        win = ct.expiry_window_status()
        existing = cls.for_contract(ct.id)

        if existing:
            chk = existing
            chk.expiry_date = ct.expiry_date
            chk.notice_deadline_date = win["notice_deadline_date"]
            chk.status = "AWAITING_TENANT"
            chk.tenant_plan = "UNDECIDED"
            chk.check_requested_at = now_iso()
        else:
            chk = cls(
                branch=b_id,
                id_building=ct.id_building,
                id_room=room.id,
                room_no=room.room_no,
                id_contract=ct.id,
                id_tenant=ct.id_tenant,
                tenant_name=ct.tenant_name,
                lessor_name=ct.lessor_name,
                expiry_date=ct.expiry_date,
                notice_deadline_date=win["notice_deadline_date"],
                status="AWAITING_TENANT",
                tenant_plan="UNDECIDED",
                check_requested_at=now_iso(),
                current_deposit=ct.deposit,
                current_monthly_rent=ct.monthly_rent,
                current_maintenance_fee=ct.maintenance_fee,
                proposed_deposit=ct.deposit,
                proposed_monthly_rent=ct.monthly_rent,
                proposed_maintenance_fee=ct.maintenance_fee,
                proposed_term_months=ct.lease_term_months or 12,
            )
        chk.save(action="expiry_moveout_check_requested", app_source=app_source)

        extra = f" ({message_note.strip()})" if message_note.strip() else ""
        DirectChat(
            branch=b_id,
            id_room=room.id,
            room_no=room.room_no,
            sender_role="lessor",
            sender_name=ct.lessor_name or "임대인",
            message=(
                f"[📅 만기 6~2개월 전 전출계획 확인 요청] {room.room_no}호 계약 만기일({ct.expiry_date}, "
                f"법정 통지마감 {win['notice_deadline_date']})을 앞두고 퇴실(전출) 계획 여부를 확인 중입니다. "
                f"연장(전출의사 없음) 시에는 월세 5% 범위 내 인상 조건으로 재계약이 진행됩니다. "
                f"임차인 마이홈에서 [전출 예정] 또는 [전출의사 없음(연장 희망)]을 회신해 주세요.{extra}"
            ),
            quick_action_label="마이홈 전출계획 회신",
            quick_action_url=f"/rent3_tenant/?tenant={ct.id_tenant}",
        ).save(action="chat_auto_sent", app_source=app_source)
        return chk

    @classmethod
    def ensure_for_contract(cls, ct: Contract) -> "ExpiryRenewalCheck":
        existing = cls.for_contract(ct.id)
        if existing:
            return existing
        win = ct.expiry_window_status()
        return cls(
            branch=ct.branch,
            id_building=ct.id_building,
            id_room=ct.id_room,
            room_no=ct.room_no,
            id_contract=ct.id,
            id_tenant=ct.id_tenant,
            tenant_name=ct.tenant_name,
            lessor_name=ct.lessor_name,
            expiry_date=ct.expiry_date,
            notice_deadline_date=win["notice_deadline_date"],
            status="AWAITING_TENANT",
            tenant_plan="UNDECIDED",
            check_requested_at=now_iso(),
            current_deposit=ct.deposit,
            current_monthly_rent=ct.monthly_rent,
            current_maintenance_fee=ct.maintenance_fee,
            proposed_deposit=ct.deposit,
            proposed_monthly_rent=ct.monthly_rent,
            proposed_maintenance_fee=ct.maintenance_fee,
            proposed_term_months=ct.lease_term_months or 12,
        )

    def respond_moveout_plan(
        self,
        tenant_plan: str,
        planned_move_out_date: str = "",
        tenant_memo: str = "",
        prelist_vacancy: bool = True,
        app_source: str = "rent3_tenant",
    ) -> "ExpiryRenewalCheck":
        plan = (tenant_plan or "").strip().upper()
        if plan not in ("MOVE_OUT", "STAY"):
            raise DomainError("전출계획 회신 값은 'MOVE_OUT'(전출 예정) 또는 'STAY'(전출의사 없음/연장 희망)여야 합니다.")

        self.tenant_plan = plan
        self.tenant_memo = (tenant_memo or "").strip()
        self.tenant_responded_at = now_iso()

        room = Room.get(self.id_room)
        if room is not None and room.reservation() is not None:
            if room.reservation_is_renewal():
                if plan == "MOVE_OUT":
                    raise DomainError(
                        "이미 연장 재계약이 체결되어 '전출 예정'으로 바꿀 수 없습니다.",
                        hint="퇴실하려면 임대인이 먼저 연장 재계약 예약을 취소해야 합니다.",
                    )
            elif plan == "STAY":
                raise DomainError(
                    "이미 다음 입주자와 예약 계약이 체결되어 '전출의사 없음'으로 바꿀 수 없습니다.",
                    hint="연장하려면 임대인이 먼저 예약 계약을 취소해야 합니다.",
                )

        if plan == "MOVE_OUT":
            self.status = "MOVEOUT_PLANNED"
            self.planned_move_out_date = (planned_move_out_date or "").strip() or self.expiry_date
            today = date_today().isoformat()
            is_early = bool(self.planned_move_out_date and self.expiry_date and self.planned_move_out_date < self.expiry_date)
            alert_date = today if is_early else (room.prelist_open_date(self.planned_move_out_date) if room else "")
            self.prelist_open_date = alert_date or today
            already_listed = bool(room and room.is_published and room.pre_moveout_notice)
            if room and prelist_vacancy and not already_listed:
                self.prelist_pending = True
                alert_now = is_early or (today >= self.prelist_open_date)
                self.prelist_notified_at = now_iso() if alert_now else ""
            else:
                self.prelist_pending = False
                self.prelist_notified_at = ""
                alert_now = False
            self.save(action="tenant_planned_moveout", app_source=app_source)

            if is_early:
                chat_msg = (
                    f"[📦 중도 퇴실 예정 확인] {self.room_no}호 {self.tenant_name} 세입자가 "
                    f"만기({self.expiry_date}) 전인 {self.planned_move_out_date} 중도 퇴실을 회신했습니다. "
                    f"지금 바로 표준 임대조건서(PDF)를 작성해 매물을 등록해 주세요."
                )
            elif alert_now:
                chat_msg = (
                    f"[📦 만기 전출(퇴실) 예정 확인] {self.room_no}호 {self.tenant_name} 세입자가 "
                    f"{self.planned_move_out_date} 퇴실 예정을 회신했습니다. "
                    f"만기 30일 이내이므로 지금 표준 임대조건서(PDF)를 작성해 매물을 등록해 주세요."
                )
            else:
                chat_msg = (
                    f"[📦 만기 전출(퇴실) 예정 회신] {self.room_no}호 {self.tenant_name} 세입자가 "
                    f"{self.planned_move_out_date} 퇴실 예정을 회신했습니다."
                    + (f" (만기 30일 전인 {self.prelist_open_date}에 임대인에게 PDF 작성·매물 등록 알림이 발송됩니다)" if self.prelist_pending else "")
                )
            DirectChat(
                branch=self.branch,
                id_room=self.id_room,
                room_no=self.room_no,
                sender_role="tenant",
                sender_name=self.tenant_name,
                message=chat_msg,
                quick_action_label="📄 PDF 작성 · 매물 등록" if alert_now else "",
                quick_action_url=f"/rent3_lessor/?branch={self.branch}&tab=rooms&room={self.room_no}" if alert_now else "",
            ).save(action="chat_auto_sent", app_source=app_source)
        else:
            self.status = "STAY_CONFIRMED"
            self.planned_move_out_date = ""
            self.prelist_pending = False
            self.prelist_notified_at = ""
            self.save(action="tenant_confirmed_no_moveout", app_source=app_source)

            if room and room.pre_moveout_notice:
                room.pre_moveout_notice = False
                room.next_listing = {}
                room.is_published = False
                room.available_from = "즉시입주"
                room.save(action="room_prelist_cancelled_for_stay", app_source=app_source)

            DirectChat(
                branch=self.branch,
                id_room=self.id_room,
                room_no=self.room_no,
                sender_role="tenant",
                sender_name=self.tenant_name,
                message=(
                    f"[🏠 전출의사 없음(거주 연장 희망) 회신] {self.room_no}호 {self.tenant_name} 세입자가 전출 계획이 없음을 "
                    f"확인했습니다. 임대인 앱에서 연장 재계약 조건을 예고해 주세요."
                ),
            ).save(action="chat_auto_sent", app_source=app_source)

        return self

    def send_renewal_preview(
        self,
        proposed_deposit: Optional[int] = None,
        proposed_monthly_rent: Optional[int] = None,
        proposed_maintenance_fee: Optional[int] = None,
        proposed_term_months: int = 12,
        renewal_note: str = "",
        open_cosign_session: bool = True,
        app_source: str = "rent3_lessor",
        proposed_cleaning_fee: Optional[int] = None,
        lessor_registry_responsibility_checked: Optional[bool] = None,
        vat_target: Optional[bool] = None,
        vat_separate: Optional[bool] = None,
        tax_invoice_requested: Optional[bool] = None,
        lessor_account: Optional[str] = None,
        tenant_refund_account: Optional[str] = None,
    ) -> "ExpiryRenewalCheck":
        if self.tenant_plan == "MOVE_OUT":
            raise DomainError(
                "임차인이 '전출(퇴실) 예정'으로 회신한 상태입니다.",
                hint="연장 재계약 예고를 발송하려면 먼저 전출의사 없음(연장 희망) 상태로 전환해 주세요.",
            )

        ct = Contract.require(self.id_contract)
        room_now = Room.get(self.id_room)
        if room_now is not None and room_now.reservation() is not None:
            raise DomainError("이미 다음 계약(연장 또는 예약)이 체결되어 있어 연장 예고를 다시 보낼 수 없습니다.",
                              hint="체결된 예약 계약을 취소한 뒤에 다시 진행해 주세요.")
        draft = (room_now.next_terms or {}) if room_now else {}      # 임대인이 저장해 둔 '다음 계약 조건'이 있으면 기본값으로 쓴다
        dep = int(draft.get("deposit", ct.deposit)) if proposed_deposit is None else proposed_deposit
        rent = int(draft.get("monthly_rent", ct.monthly_rent)) if proposed_monthly_rent is None else proposed_monthly_rent
        maint = int(draft.get("maintenance_fee", ct.maintenance_fee)) if proposed_maintenance_fee is None else proposed_maintenance_fee
        clean = (int(draft["cleaning_fee"]) if draft.get("cleaning_fee") is not None else (ct.cleaning_fee or 0)) if proposed_cleaning_fee is None else proposed_cleaning_fee
        months = max(1, proposed_term_months or 12)
        is_vr = room_is_vat_target(room_now, room_no=ct.room_no, branch=ct.branch)
        v_tax_inv = bool(ct.tax_invoice_requested or ct.tenant_business_number) if tax_invoice_requested is None else bool(tax_invoice_requested)
        v_target, v_sep = resolve_auto_vat(is_vr, v_tax_inv)
        l_acct_in = str(lessor_account).strip()[:80] if lessor_account is not None else None
        t_acct_in = str(tenant_refund_account).strip()[:80] if tenant_refund_account is not None else None

        # 주택임대차보호법 제7조 법정 5% 상한 검증 (초과 시 Mismatch 422 발생)
        ct.validate_renewal_cap(new_deposit=dep, new_rent=rent)

        dep_inc = round(((dep - ct.deposit) / ct.deposit) * 100, 2) if ct.deposit > 0 else 0.0
        rent_inc = round(((rent - ct.monthly_rent) / ct.monthly_rent) * 100, 2) if ct.monthly_rent > 0 else 0.0
        is_same = (dep == ct.deposit and rent == ct.monthly_rent and maint == ct.maintenance_fee and clean == (ct.cleaning_fee or 0))

        self.tenant_plan = "STAY"
        self.current_deposit = ct.deposit
        self.current_monthly_rent = ct.monthly_rent
        self.current_maintenance_fee = ct.maintenance_fee
        self.proposed_deposit = dep
        self.proposed_monthly_rent = rent
        self.proposed_maintenance_fee = maint
        self.proposed_term_months = months
        self.deposit_increase_pct = dep_inc
        self.rent_increase_pct = rent_inc
        self.renewal_type = "SAME_TERMS" if is_same else "ADJUSTED_WITHIN_5PCT"
        self.renewal_note = (renewal_note or "").strip() or (
            "종전과 동일한 임대 조건으로 연장 재계약을 예고합니다."
            if is_same else f"주택임대차보호법 5% 상한 이내(월세 {rent_inc:+.2f}%)로 조정된 연장 재계약 조건을 예고합니다."
        )

        if room_now is not None and room_now.is_occupied and room_now.reservation() is None:
            nt_next = dict(room_now.next_terms or {})
            nt_next.update({
                "deposit": dep,
                "monthly_rent": rent,
                "maintenance_fee": maint,
                "cleaning_fee": clean,
                "lease_term_months": months,
                "vat_target": v_target,
                "vat_separate": v_sep,
                "tax_invoice_requested": v_tax_inv,
                **({"lessor_account": l_acct_in} if l_acct_in is not None else {}),
                **({"tenant_refund_account": t_acct_in} if t_acct_in is not None else {}),
            })
            room_now.next_terms = nt_next
            room_now.save(action="room_next_terms_synced_from_renewal", app_source=app_source)

        if l_acct_in:
            from .models_users import Lessor as _Lessor
            _lsr = (_Lessor.get(ct.id_lessor) if ct.id_lessor else None) or _Lessor.first(branch=self.branch)
            if _lsr is not None and (_lsr.account_number or "").strip() != l_acct_in:
                _lsr.account_number = l_acct_in
                _lsr.save(action="lessor_account_synced_from_renewal", app_source=app_source)

        if open_cosign_session:
            from .. import contract_chat
            from ..cosign import CoSignSession
            sess = CoSignSession.get(self.cosign_session_id) if self.cosign_session_id else None
            if not sess or sess.status != "IN_PROGRESS":
                sess = next(
                    (
                        x
                        for x in CoSignSession.find(branch=self.branch, room_no=self.room_no, status="IN_PROGRESS")
                        if x.mode == "RENEWAL"
                    ),
                    None,
                )
            reused = sess is not None
            if not sess:
                sess = CoSignSession.open_session(
                    branch=self.branch,
                    room_no=self.room_no,
                    tenant_name=ct.tenant_name,
                    tenant_phone=ct.tenant_phone,
                    mode="RENEWAL",
                    app_source=app_source,
                )
            # 새 재계약 예고 조건이 반영되면 이전에 임대인이 올려 둔 미처리 일괄 제시 카드는 자동 정리한다
            for prev_msg in contract_chat.open_items(sess.id):
                if prev_msg.kind == "bundle" and prev_msg.sender_role == "lessor":
                    prev_msg.status = "withdrawn"
                    prev_msg.resolved_by = "system"
                    prev_msg.resolved_at = now_iso()
                    prev_msg.save(action="contract_bundle_replaced_by_renewal_notice", app_source=app_source)
            before_rev = sess.revision
            sess.update_terms(
                role="lessor",
                updates={
                    "deposit": dep,
                    "monthly_rent": rent,
                    "maintenance_fee": maint,
                    "cleaning_fee": clean,
                    "lease_term_months": months,
                    "vat_target": v_target,
                    "vat_separate": v_sep,
                    "tax_invoice_requested": v_tax_inv,
                    "move_in_date": ct.expiry_date or date_today().isoformat(),
                    "special_terms": (
                        f"[만기 연장 재계약 예고 반영] {self.renewal_note}\n"
                        "자연 마모 수선은 임대인 부담이며, 종전 입실 점검표를 승계함."
                    ),
                },
                app_source=app_source,
            )
            acct_changed = False
            if l_acct_in is not None and (sess.lessor_account or "") != l_acct_in:
                sess.lessor_account = l_acct_in
                acct_changed = True
            if t_acct_in is not None and (sess.tenant_refund_account or "") != t_acct_in:
                sess.tenant_refund_account = t_acct_in
                acct_changed = True
            if acct_changed:
                sess.save(action="renewal_accounts_synced", app_source=app_source)
            if reused and sess.revision != before_rev:
                contract_chat.system_note(
                    sess,
                    f"임대인이 재계약 예고 조건을 업데이트했습니다 (보증금 {dep:,}원 · 월세 {rent:,}원 · 관리비 {maint:,}원 · {months}개월).",
                    step=min(sess.current_step, 3),
                )
            if lessor_registry_responsibility_checked is not None:
                sess.attest_renewal_lessor_registry(
                    room_now,
                    checked=bool(lessor_registry_responsibility_checked),
                    app_source=app_source,
                )
            elif room_now is not None and not sess.option_checks and getattr(room_now, "option_list", None):
                sess.option_checks = [
                    {
                        "item": str(x.get("item") if isinstance(x, dict) else x).strip(),
                        "quantity": int(x.get("quantity") or 1) if isinstance(x, dict) else 1,
                        "condition": str(x.get("condition") or "정상") if isinstance(x, dict) else "정상",
                        "checked": True,
                    }
                    for x in (room_now.option_list or [])
                    if (isinstance(x, dict) and str(x.get("item") or "").strip()) or (isinstance(x, str) and x.strip())
                ]
                sess.save(action="renewal_options_synced", app_source=app_source)
            self.cosign_session_id = sess.id
            self.cosign_session_code = sess.session_code

        self.status = "RENEWAL_PREVIEWED"
        self.renewal_preview_sent_at = now_iso()
        self.save(action="renewal_contract_preview_sent", app_source=app_source)

        type_label = "동일조건 연장" if is_same else f"5% 이내 조정({rent_inc:+.1f}%)"
        code_info = f" · 공동재계약 코드 [{self.cosign_session_code}]" if self.cosign_session_code else ""
        DirectChat(
            branch=self.branch,
            id_room=self.id_room,
            room_no=self.room_no,
            sender_role="lessor",
            sender_name=ct.lessor_name or "임대인",
            message=(
                f"[📝 연장 재계약 예고 도착 — {type_label}] 보증금 {dep:,}원 / 월세 {rent:,}원 / "
                f"관리비 {maint:,}원 ({months}개월 연장){code_info}. 마이홈에서 예고 조건 확인 및 전자서명을 진행해 주세요."
            ),
            quick_action_label="공동 재계약방 열기" if self.cosign_session_id else "",
            quick_action_url=f"/rent3_contract/?session={self.cosign_session_id}&role=tenant" if self.cosign_session_id else "",
        ).save(action="chat_auto_sent", app_source=app_source)

        return self

    def acknowledge_renewal_preview(
        self,
        tenant_memo: str = "",
        app_source: str = "rent3_tenant",
    ) -> "ExpiryRenewalCheck":
        if self.status not in ("RENEWAL_PREVIEWED", "RENEWAL_ACKNOWLEDGED"):
            raise DomainError("아직 임대인의 연장 재계약 예고가 발송되지 않았습니다.")
        if tenant_memo.strip():
            self.tenant_memo = tenant_memo.strip()
        self.status = "RENEWAL_ACKNOWLEDGED"
        self.renewal_acknowledged_at = now_iso()
        self.save(action="renewal_preview_acknowledged_by_tenant", app_source=app_source)

        DirectChat(
            branch=self.branch,
            id_room=self.id_room,
            room_no=self.room_no,
            sender_role="tenant",
            sender_name=self.tenant_name,
            message=(
                f"[✅ 연장 재계약 예고 동의 완료] {self.room_no}호 {self.tenant_name} 세입자가 예고된 연장 조건"
                f"(보 {self.proposed_deposit:,}원 / 월 {self.proposed_monthly_rent:,}원)을 확인·동의했습니다."
            ),
        ).save(action="chat_auto_sent", app_source=app_source)
        return self
