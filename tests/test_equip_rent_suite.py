"""
tests/test_equip_rent_suite.py — EquipRent(건설장비 임대차) 전용 자동 검증 스위트.

격리: 임시 EQUIP_POOL_DIR + 임시 platform DB, EquipRent 4개 앱만 마운트 (Rent3 데이터 풀과 무관).

검증 항목
  1. 제로터치 마운트: equip_portal · equip_contract · equip_lessor · equip_lessee 4개 앱 정상 로드
  2. JSON Data Pool: data/equip_rent_pool 분리 경로 · 원자적 저장 · revision 증가 · 백업
  3. 포털: 유형·톤수·지역 필터 · 사양 PDF · 회사 등록/로그인 · 권한 분리
  4. 채팅형 스마트 계약 Step 0~5 (순서 강제 · 조건 변경 시 재동의 잠금 · 사진/서명 SHA-256 · 체결 시 DEPLOYED)
  5. End-to-End: 임대사 1곳 다중 장비 + 건설사 1곳 다중 현장·다중 장비 동시 임차 → 가동일지 → 월 마감
     → 장비별 월대/일대/초과가동/부가세 → FIFO 수납 · 체불 경보 · 지연이자 → 회사 합산 청구 → 홈택스 CSV → 반납 정산
"""
import base64
import csv
import io
import os
import shutil
import sys
import tempfile
import unittest
from datetime import date, timedelta

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

_TMP = tempfile.mkdtemp(prefix="equip_rent_test_")
os.environ["EQUIP_POOL_DIR"] = os.path.join(_TMP, "pool")
os.environ["EQUIP_SEED_PIN"] = "4321"
os.environ["EQUIP_SECRET"] = "test-secret"

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from core.gateway import create_gateway  # noqa: E402
from apps.equip_rent._equip_core import (EquipBill, EquipContract, Equipment, LesseeCompany, LessorCompany,  # noqa: E402
                                         OperationLog, pool, use_pool)
from apps.equip_rent._equip_core import billing  # noqa: E402

APPS = ["equip_portal", "equip_contract", "equip_lessor", "equip_lessee"]
PIN = "4321"


def png(color=(200, 50, 50), size=(64, 48)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def signature_png(seed: int) -> str:
    img = Image.new("RGB", (300, 120), "white")
    for x in range(20, 280):
        img.putpixel((x, 60 + ((x * seed) % 30) - 15), (0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def fresh_client() -> TestClient:
    pool_dir = os.path.join(_TMP, "pool")
    shutil.rmtree(pool_dir, ignore_errors=True)
    use_pool(pool_dir)
    app = create_gateway(apps_root=os.path.join(ROOT, "apps"), db_path=os.path.join(_TMP, "platform.db"), only=APPS)
    return TestClient(app)


class Base(unittest.TestCase):
    def setUp(self):
        self.c = fresh_client()

    def login(self, role, biz_no):
        r = self.c.post("/api/equip_portal/auth/login", json={"role": role, "biz_no": biz_no, "pin": PIN})
        self.assertEqual(r.status_code, 200, r.text)
        return {"X-Equip-Token": r.json()["token"]}

    def ok(self, r, code=200):
        self.assertEqual(r.status_code, code, r.text)
        return r.json()


class TestMountAndPool(Base):
    def test_four_apps_mounted(self):
        cat = self.c.get("/api/apps").json()
        ids = {a["app_id"] for a in cat["apps"]}
        self.assertTrue(set(APPS) <= ids, cat)
        self.assertEqual(cat["failed"], [])
        h = self.c.get("/api/health").json()
        for a in APPS:
            self.assertEqual(h["apps"][a]["status"], "HEALTHY")
        for a in APPS:
            self.assertEqual(self.c.get(f"/{a}/").status_code, 200, a)
            self.assertEqual(self.c.get(f"/{a}/manual.html").status_code, 200, a)

    def test_pool_is_separate_atomic_and_versioned(self):
        p = pool()
        self.assertTrue(p.pool_dir.endswith("pool"))
        self.assertNotIn("rent3_pool", p.pool_dir)
        rev = p.revision("equipment")
        e = Equipment.all()[0]
        e.region = "경기 화성시"
        e.save()
        self.assertEqual(p.revision("equipment"), rev + 1)
        self.assertTrue(os.listdir(os.path.join(p.pool_dir, "_backup")))
        self.assertFalse([f for f in os.listdir(p.pool_dir) if f.endswith(".tmp")])


class TestPortal(Base):
    def test_filters_and_pdf(self):
        all_items = self.ok(self.c.get("/api/equip_portal/equipment"))["items"]
        self.assertGreaterEqual(len(all_items), 6)
        cranes = self.ok(self.c.get("/api/equip_portal/equipment", params={"type": "크레인"}))["items"]
        self.assertTrue(cranes and all(i["equipment_type"] == "크레인" for i in cranes))
        heavy = self.ok(self.c.get("/api/equip_portal/equipment", params={"min_ton": 30}))["items"]
        self.assertTrue(all(i["tonnage"] >= 30 for i in heavy))
        inch = self.ok(self.c.get("/api/equip_portal/equipment", params={"region": "인천"}))["items"]
        self.assertTrue(inch and all("인천" in i["region"] for i in inch))
        self.assertNotIn("policy_no", all_items[0]["insurance_info"])
        r = self.c.get(f"/api/equip_portal/equipment/{all_items[0]['id']}/spec.pdf")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))

    def test_register_login_and_role_guard(self):
        r = self.ok(self.c.post("/api/equip_portal/auth/register", json={
            "role": "lessee", "company_name": "테스트건설", "biz_no": "1112233333", "ceo_name": "홍길동", "pin": "9999"}))
        self.assertEqual(r["company"]["biz_no"], "111-22-33333")
        self.assertNotIn("pin_hash", r["company"])
        self.assertEqual(self.c.post("/api/equip_portal/auth/register", json={
            "role": "lessee", "company_name": "테스트건설", "biz_no": "111-22-33333", "ceo_name": "홍", "pin": "9999"}).status_code, 409)
        self.assertEqual(self.c.post("/api/equip_portal/auth/login", json={"role": "lessee", "biz_no": "111-22-33333", "pin": "0000"}).status_code, 403)
        lessee = {"X-Equip-Token": r["token"]}
        self.assertEqual(self.c.get("/api/equip_lessor/dashboard", headers=lessee).status_code, 403)
        self.assertEqual(self.c.get("/api/equip_lessor/dashboard").status_code, 401)
        self.ok(self.c.get("/api/equip_lessee/dashboard", headers=lessee))


class TestListingPhotos(Base):
    def test_lessor_uploads_listing_photos(self):
        lessor = self.login("lessor", "123-45-67890")
        other = self.login("lessor", "220-81-12345")
        items = self.ok(self.c.get("/api/equip_portal/equipment"))["items"]
        # 사진이 없으면 유형별 예시 사진이 대표 사진으로 나온다.
        self.assertTrue(all(i["cover_url"].startswith("https://images.unsplash.com/") and i["cover_is_sample"] for i in items))
        mine = self.ok(self.c.get("/api/equip_lessor/equipment", headers=lessor))["items"][0]
        eid = mine["id"]
        url = f"/api/equip_lessor/equipment/{eid}/photos"
        self.ok(self.c.post(url, json={"data_url": png((10, 20, 30))}), 401)
        self.ok(self.c.post(url, json={"data_url": png((10, 20, 30))}, headers=other), 403)
        self.ok(self.c.post(url, json={"data_url": "data:image/png;base64,AAAA"}, headers=lessor), 422)
        a = self.ok(self.c.post(url, json={"data_url": png((10, 20, 30)), "label": "좌측 외관"}, headers=lessor))["item"]
        self.ok(self.c.post(url, json={"data_url": png((10, 20, 30))}, headers=lessor), 409)
        b = self.ok(self.c.post(url, json={"data_url": png((40, 50, 60))}, headers=lessor))["item"]
        self.assertEqual(len(b["photos"]), 2)
        self.assertFalse(b["cover_is_sample"])
        self.assertEqual(b["cover_url"], a["photos"][0]["url"])
        # 포털 공개 열람: 인증 없이 사진이 내려온다.
        card = next(i for i in self.ok(self.c.get("/api/equip_portal/equipment"))["items"] if i["id"] == eid)
        self.assertEqual(len(card["photos"]), 2)
        r = self.c.get(card["cover_url"])
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content[1:4], b"PNG")
        self.assertEqual(self.c.get("/api/equip_portal/photos/" + "0" * 64 + ".png").status_code, 404)
        self.assertEqual(self.c.get("/api/equip_portal/photos/..%2Fsecret.png").status_code, 404)
        # 대표 사진 변경 · 삭제
        second = b["photos"][1]["sha256"]
        c = self.ok(self.c.post(f"{url}/{second}/cover", json={}, headers=lessor))["item"]
        self.assertEqual(c["photos"][0]["sha256"], second)
        # 사양 PDF 에 대표 사진이 들어간다.
        pdf = self.c.get(f"/api/equip_portal/equipment/{eid}/spec.pdf")
        self.assertEqual(pdf.status_code, 200)
        self.assertIn(b"/Image", pdf.content)
        # 비공개로 바꾸면 포털 사진 URL 도 막힌다.
        self.ok(self.c.put(f"/api/equip_lessor/equipment/{eid}", json={"published": False}, headers=lessor))
        self.assertEqual(self.c.get(c["cover_url"]).status_code, 404)
        self.ok(self.c.put(f"/api/equip_lessor/equipment/{eid}", json={"published": True}, headers=lessor))
        d = self.ok(self.c.delete(f"{url}/{second}", headers=lessor))["item"]
        self.assertEqual(len(d["photos"]), 1)
        self.ok(self.c.delete(f"{url}/{second}", headers=lessor), 404)
        for i in range(7):
            self.ok(self.c.post(url, json={"data_url": png((100 + i, 0, 0))}, headers=lessor))
        self.ok(self.c.post(url, json={"data_url": png((200, 200, 0))}, headers=lessor), 409)


class TestSmartContractFlow(Base):
    def _open(self):
        lessor = self.login("lessor", "123-45-67890")
        lessee = self.login("lessee", "301-86-55555")
        eq = next(e for e in self.ok(self.c.get("/api/equip_lessor/equipment", headers=lessor))["items"]
                  if e["status"] == "AVAILABLE" and e["equipment_type"] == "지게차")
        s = self.ok(self.c.post("/api/equip_contract/sessions", json={"equipment_id": eq["id"]}, headers=lessor))["session"]
        self.assertEqual(Equipment.must(eq["id"]).status, "RESERVED")
        return lessor, lessee, eq, s

    def test_full_five_steps(self):
        lessor, lessee, eq, s = self._open()
        base = f"/api/equip_contract/sessions/{s['id']}"
        # 순서 강제: 연결 전 Step1 불가
        self.assertEqual(self.c.post(f"{base}/identity", headers=lessor).status_code, 409)
        # Step 0
        s = self.ok(self.c.post("/api/equip_contract/sessions/join", json={"code": s["code"]}, headers=lessee))["session"]
        self.assertTrue(s["step_done"][0])
        # Step 1
        for h in (lessor, lessee):
            self.ok(self.c.post(f"{base}/identity", headers=h))
        ai = self.ok(self.c.post(f"{base}/eligibility/ai-read", headers=lessor,
                                 json={"text": f"등록번호 {eq['reg_no']}\n소유자: 한빛중기(주)\n검사유효기간 2027.06.30\n저당 없음"}))
        self.assertTrue(ai["result"]["reg_no_match"])
        self.assertEqual(self.c.post(f"{base}/eligibility/confirm", headers=lessor).status_code, 422)
        self.ok(self.c.post(f"{base}/eligibility", json={"registry_owner_ok": True, "lien_free": True}, headers=lessor))
        self.assertEqual(self.c.post(f"{base}/eligibility", json={"guarantee_ok": True}, headers=lessee).status_code, 422)
        self.ok(self.c.post(f"{base}/eligibility", json={"guarantee_no": "GB-TEST-1", "guarantee_issuer": "건설공제조합", "guarantee_ok": True}, headers=lessee))
        for h in (lessor, lessee):
            self.ok(self.c.post(f"{base}/eligibility/confirm", headers=h))
        # Step 2
        items = s["check_items"]
        self.ok(self.c.post(f"{base}/dispatch", headers=lessor, json={
            "checklist": {k: {"ok": True, "note": "양호"} for k in items}, "hour_meter": 1520.5, "memo": "출고 전 점검 완료"}))
        ph = self.ok(self.c.post(f"{base}/dispatch/photo", headers=lessor, json={"data_url": png(), "label": "외관"}))["photo"]
        self.assertEqual(len(ph["sha256"]), 64)
        self.assertEqual(self.c.post(f"{base}/dispatch/photo", headers=lessor, json={"data_url": png(), "label": "중복"}).status_code, 409)
        img = self.c.get(f"/api/equip_contract/files/{ph['file']}", params={"t": lessee["X-Equip-Token"]})
        self.assertEqual(img.status_code, 200)
        other = self.ok(self.c.post("/api/equip_portal/auth/register", json={
            "role": "lessee", "company_name": "제3건설", "biz_no": "999-88-77777", "ceo_name": "김", "pin": "5555"}))
        self.assertEqual(self.c.get(f"/api/equip_contract/files/{ph['file']}", params={"t": other["token"]}).status_code, 403)
        for h in (lessor, lessee):
            self.ok(self.c.post(f"{base}/dispatch/confirm", headers=h))
        # Step 3: 조건 제시 → 양측 동의 → 조건 변경 시 동의 초기화(revision lock)
        start = date.today()
        terms = {"billing_unit": "DAILY", "unit_rate": 160000, "start_date": start.isoformat(),
                 "end_date": (start + timedelta(days=20)).isoformat(), "site_name": "송도 오피스텔 신축",
                 "site_address": "인천 연수구 송도동 1", "prime_contractor": "인천도시공사", "transport_fee": 200000}
        s = self.ok(self.c.post(f"{base}/terms", json=terms, headers=lessor))["session"]
        rev = s["terms_revision"]
        self.ok(self.c.post(f"{base}/consent", json={"revision": rev}, headers=lessor))
        s = self.ok(self.c.post(f"{base}/terms", json={"unit_rate": 155000}, headers=lessee))["session"]
        self.assertEqual(s["terms_revision"], rev + 1)
        self.assertEqual(s["consents"]["lessor"], -1)
        self.assertEqual(self.c.post(f"{base}/consent", json={"revision": rev}, headers=lessor).status_code, 409)
        for h in (lessor, lessee):
            self.ok(self.c.post(f"{base}/consent", json={"revision": rev + 1}, headers=h))
        doc = self.ok(self.c.get(f"{base}/document", headers=lessee))["document"]
        self.assertIn("10059", doc["title"])
        self.assertGreaterEqual(len(doc["general_terms"]), 10)
        self.assertEqual(len(doc["sections"]), 7)
        # Step 4
        self.ok(self.c.post(f"{base}/sign", json={"signer_name": "김한빛", "image": signature_png(3)}, headers=lessor))
        s = self.ok(self.c.post(f"{base}/sign", json={"signer_name": "정미래", "image": signature_png(7)}, headers=lessee))["session"]
        self.assertEqual(len(s["integrity_hash"]), 64)
        # Step 5
        self.ok(self.c.post(f"{base}/delivery", json={"hour_meter_start": 1520.5}, headers=lessor))
        s = self.ok(self.c.post(f"{base}/delivery", json={}, headers=lessee))["session"]
        self.assertEqual(s["status"], "COMPLETED")
        c = EquipContract.must(s["contract_id"])
        self.assertEqual(c.status, "ACTIVE")
        self.assertEqual(c.unit_rate, 155000)
        self.assertEqual(c.integrity_hash, s["integrity_hash"])
        self.assertEqual(Equipment.must(eq["id"]).status, "DEPLOYED")
        v = self.ok(self.c.get(f"/api/equip_contract/verify/{c.integrity_hash}"))
        self.assertTrue(v["valid"])
        # 체결 즉시 양측 장부에 추가
        self.assertIn(c.id, [x["id"] for x in self.ok(self.c.get("/api/equip_lessee/contracts", headers=lessee))["items"]])
        self.assertIn(c.id, [x["id"] for x in self.ok(self.c.get("/api/equip_lessor/contracts", headers=lessor))["items"]])

    def test_cancel_releases_equipment(self):
        lessor, _, eq, s = self._open()
        self.ok(self.c.post(f"/api/equip_contract/sessions/{s['id']}/cancel", headers=lessor))
        self.assertEqual(Equipment.must(eq["id"]).status, "AVAILABLE")
        self.assertEqual(self.c.post("/api/equip_contract/sessions", json={"equipment_id": next(
            e.id for e in Equipment.all() if e.status == "DEPLOYED")}, headers=lessor).status_code, 409)


class TestMultiEquipmentBillingE2E(Base):
    """임대사 1곳(다중 장비) + 건설사 1곳(다중 현장·다중 장비) 동시 임차료 정산."""

    def test_end_to_end(self):
        lessor = self.login("lessor", "123-45-67890")
        lessee = self.login("lessee", "301-86-55555")
        lsr = LessorCompany.first(biz_no="123-45-67890")
        lse = LesseeCompany.first(biz_no="301-86-55555")
        # 3번째 장비(지게차)를 세 번째 현장에 직접 원장 생성 (계약 흐름은 별도 테스트에서 검증)
        site3 = self.ok(self.c.post("/api/equip_lessee/sites", headers=lessee, json={
            "site_name": "평택 반도체 지원동", "site_address": "경기 평택시 고덕면 1", "prime_contractor": "평택개발"}))["item"]
        fork = next(e for e in Equipment.find(lessor_id=lsr.id) if e.equipment_type == "지게차")
        ym = "2026-03"
        c3 = EquipContract(lessor_id=lsr.id, lessee_id=lse.id, site_id=site3["id"], equipment_id=fork.id, billing_unit="MONTHLY",
                           unit_rate=2800000, start_date="2026-03-11", end_date="2026-06-30", overtime_rate_hr=25000,
                           payment_due_days=15, delay_interest_pct=15.5).validate_terms().save()
        # 가동일지 (건설사 입력): 3/11~3/31 21일 × 10h = 210h → 일할 기준 174×21/31 = 117.87h 초과 92.13h
        for d in range(11, 32):
            self.ok(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/logs", headers=lessee,
                                json={"work_date": f"2026-03-{d:02d}", "hours_worked": 10}))
        self.assertEqual(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/logs", headers=lessee,
                                     json={"work_date": "2026-03-11", "hours_worked": 8}).status_code, 409)
        self.assertEqual(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/logs", headers=lessee,
                                     json={"work_date": "2026-03-01", "hours_worked": 8}).status_code, 422)
        self.assertEqual(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/logs", headers=lessee,
                                     json={"work_date": "2026-03-12", "hours_worked": 0}).status_code, 422)
        # 일대 계약(DAILY) 4번째 장비 — 같은 현장
        exc_d = Equipment(lessor_id=lsr.id, equipment_type="굴착기", equipment_name="03W 미니굴착기", reg_no="경기06가0001",
                          model_spec="0.3㎥", rate_daily=250000, overtime_rate_hr=30000).validate_fields().save()
        c4 = EquipContract(lessor_id=lsr.id, lessee_id=lse.id, site_id=site3["id"], equipment_id=exc_d.id, billing_unit="DAILY",
                           unit_rate=250000, start_date="2026-03-02", end_date="2026-03-20", overtime_rate_hr=30000,
                           transport_fee=300000, extras=[{"ym": ym, "label": "브레이커 부착비", "amount": 100000}],
                           payment_due_days=10, delay_interest_pct=15.5).validate_terms().save()
        for d, h, idle in ((2, 8, ""), (3, 11, ""), (4, 0, "우천"), (5, 9.5, "")):
            self.ok(self.c.post(f"/api/equip_lessee/contracts/{c4.id}/logs", headers=lessee,
                                json={"work_date": f"2026-03-{d:02d}", "hours_worked": h, "idle_reason": idle}))

        est = self.ok(self.c.get("/api/equip_lessee/estimate", params={"ym": ym}, headers=lessee))["estimate"]
        self.assertEqual(len(est["lines"]), 2)
        self.assertEqual(EquipBill.count(), 0)  # 미리보기는 저장하지 않는다

        closed = self.ok(self.c.post("/api/equip_lessor/billing/close", json={"ym": ym}, headers=lessor))
        self.assertEqual(closed["count"], 2)
        b3 = EquipBill.first(contract_id=c3.id, ym=ym)
        b4 = EquipBill.first(contract_id=c4.id, ym=ym)
        # MONTHLY 일할: 2,800,000 × 21/31 = 1,896,774 / 초과 = 210 − 117.87 = 92.13h × 25,000
        self.assertEqual(b3.base_amount, round(2800000 * 21 / 31))
        self.assertAlmostEqual(b3.overtime_hours, round(210 - 174 * 21 / 31, 2), places=2)
        self.assertEqual(b3.overtime_amount, int(round(b3.overtime_hours * 25000)))
        self.assertEqual(b3.vat, b3.supply_amount // 10)
        self.assertEqual(b3.due_date, "2026-04-15")
        # DAILY: 가동 3일(우천 제외) × 250,000 + 초과(3h + 1.5h) × 30,000 + 운반 300,000 + 부대 100,000
        self.assertEqual(b4.work_days, 3)
        self.assertEqual(b4.base_amount, 750000)
        self.assertAlmostEqual(b4.overtime_hours, 4.5)
        self.assertEqual(b4.overtime_amount, 135000)
        self.assertEqual(b4.extras_amount, 400000)
        self.assertEqual(b4.supply_amount, 1285000)
        self.assertEqual(b4.total, 1285000 + 128500)
        self.assertEqual(b4.due_date, "2026-03-30")
        # 재마감해도 중복 생성 없음
        self.ok(self.c.post("/api/equip_lessor/billing/close", json={"ym": ym}, headers=lessor))
        self.assertEqual(len(EquipBill.find(ym=ym)), 2)

        # FIFO: 지급기한 빠른 b4 부터 상계 → 일부는 b3 로
        pay_amt = b4.total + 1_000_000
        self.ok(self.c.post("/api/equip_lessor/payments", headers=lessor,
                            json={"lessee_id": lse.id, "amount": pay_amt, "paid_date": "2026-04-05"}))
        led = billing.ledger(lessor_id=lsr.id, lessee_id=lse.id, as_of=date(2026, 5, 15))
        r3 = next(r for r in led["bills"] if r["id"] == b3.id)
        r4 = next(r for r in led["bills"] if r["id"] == b4.id)
        self.assertEqual(r4["status_label"], "PAID")
        self.assertEqual(r3["paid"], 1_000_000)
        self.assertEqual(r3["status_label"], "OVERDUE")
        self.assertEqual(r3["overdue_days"], 30)
        self.assertEqual(r3["delay_interest"], int(r3["outstanding"] * 0.155 * 30 / 365))
        # b4: 지급기한 3/30 → 4/5 입금(6일 지연) 지연이자
        self.assertEqual(r4["delay_interest"], int(b4.total * 0.155 * 6 / 365))
        self.assertTrue(any(a["bill_id"] == b3.id for a in led["alerts"]))

        # 계약 지정 입금은 해당 장비 청구서 우선
        self.ok(self.c.post("/api/equip_lessor/payments", headers=lessor,
                            json={"lessee_id": lse.id, "contract_id": c3.id, "amount": r3["outstanding"], "paid_date": "2026-04-10"}))
        led = billing.ledger(lessor_id=lsr.id, lessee_id=lse.id, as_of=date(2026, 5, 15))
        self.assertEqual(next(r for r in led["bills"] if r["id"] == b3.id)["status_label"], "PAID")
        self.assertEqual(led["totals"]["credit"], 0)

        # 회사·현장 합산 청구서
        summ = self.ok(self.c.get("/api/equip_lessee/summary", params={"ym": ym}, headers=lessee))["summary"]
        self.assertEqual(summ["equipment_count"], 2)
        self.assertEqual(summ["total"], b3.total + b4.total)
        self.assertEqual(len(summ["sites"]), 1)

        # 홈택스 CSV — 건설사 1곳 = 계산서 1장(장비 2대 합산)
        r = self.c.get("/api/equip_lessor/hometax.csv", params={"ym": ym}, headers=lessor)
        self.assertEqual(r.status_code, 200)
        rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
        self.assertEqual(len(rows), 2)
        head, row = rows
        self.assertEqual(row[head.index("공급받는자 등록번호")], "3018655555")
        self.assertEqual(int(row[head.index("공급가액")]), b3.supply_amount + b4.supply_amount)
        self.assertEqual(int(row[head.index("세액")]), b3.vat + b4.vat)
        self.assertTrue(row[head.index("품목2")])
        # 세금계산서 발행 후 가동일지 잠금
        self.assertEqual(self.c.post(f"/api/equip_lessee/contracts/{c4.id}/logs", headers=lessee,
                                     json={"work_date": "2026-03-06", "hours_worked": 8}).status_code, 409)

        # 시드 계약 2건 + 신규 2건 = 건설사 1곳 · 현장 3곳 · 장비 4대
        dash = self.ok(self.c.get("/api/equip_lessee/dashboard", headers=lessee))
        self.assertEqual(len(dash["sites"]), 3)
        self.assertEqual(dash["active_equipment"], 4)
        ld = self.ok(self.c.get("/api/equip_lessor/dashboard", headers=lessor))
        self.assertEqual(ld["active_contracts"], 4)
        filt = self.ok(self.c.get("/api/equip_lessor/contracts", params={"site_id": site3["id"]}, headers=lessor))["items"]
        self.assertEqual({x["id"] for x in filt}, {c3.id, c4.id})

        # 반납 정산: 반납 사진 + 가동시간계 → 요청 → 임대사 확인 → 장비 AVAILABLE
        fork.set_status("DEPLOYED").save()
        self.assertEqual(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/return", headers=lessee,
                                     json={"return_hour_meter": 10}).status_code, 422)
        rp = self.ok(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/return/photo", headers=lessee, json={"data_url": png((10, 120, 10)), "label": "외관"}))["photo"]
        # <img> 태그용 ?t= 토큰 열람: 헤더 인증 라우터 밖에서도 당사자만 열람 가능
        self.assertEqual(self.c.get(f"/api/equip_lessee/files/{rp['file']}", params={"t": lessee["X-Equip-Token"]}).status_code, 200)
        self.assertEqual(self.c.get(f"/api/equip_lessor/files/{rp['file']}", params={"t": lessor["X-Equip-Token"]}).status_code, 200)
        self.assertEqual(self.c.get(f"/api/equip_lessor/files/{rp['file']}").status_code, 401)
        res = self.ok(self.c.post(f"/api/equip_lessee/contracts/{c3.id}/return", headers=lessee,
                                  json={"return_hour_meter": 210, "checklist": {"외관(차체·도장·파손)": {"ok": False, "note": "후면 스크래치"}}}))
        self.assertEqual(res["item"]["status"], "RETURN_PENDING")
        self.assertEqual(len(res["compare"]["return_photos"]), 1)
        self.ok(self.c.post(f"/api/equip_lessor/contracts/{c3.id}/return/confirm", headers=lessor, json={"note": "스크래치 확인, 협의 종결"}))
        self.assertEqual(EquipContract.must(c3.id).status, "ENDED")
        self.assertEqual(Equipment.must(fork.id).status, "AVAILABLE")

    def test_operation_log_overtime_and_operator_ok(self):
        lessor = self.login("lessor", "123-45-67890")
        c = EquipContract.find(billing_unit="DAILY")[0]
        log = OperationLog.find(contract_id=c.id)[0]
        self.ok(self.c.post(f"/api/equip_lessor/oplogs/{log.id}/operator-ok", headers=lessor))
        self.assertTrue(OperationLog.must(log.id).operator_ok)


def tearDownModule():
    shutil.rmtree(_TMP, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
