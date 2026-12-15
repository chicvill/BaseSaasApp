---
name: bass-rent3-promo-ops
description: Operational business rules, statutory calculation formulas, AI registry free-tier limits, 5-role governance, and verification instructions for Rent3 Promo & Utility Hub (apps/rent3_promo).
---

# 🏠 Rent3 임대차 안심 허브 (`apps/rent3_promo`) 운영 가이드 & 거버넌스

이 스킬은 **임대차 안심 허브 · Rent3 홍보 앱 (`apps/rent3_promo`)** 의 비즈니스 로직, 계산 공식, 무료 AI 등기부 진단 보안 정책, 5역할 협업 거버넌스 및 검증 절차를 정의합니다.

---

## 1. 5역할 협업 거버넌스 (Five-Role Collaboration)

| 역할 | 핵심 임무 | 준수 기준 |
| :--- | :--- | :--- |
| **Planner (기획)** | 바이럴 유입 퍼널 설계 | 유튜브 다운로더 같은 저작권/약관 리스크 없이 100% 합법적인 임대차 유틸·재미 콘텐츠로 자연스럽게 `/rent3/` 및 `/rent3_lessor/` 전환 유도 |
| **Architect (설계)** | 무상태(Stateless) 공개 아키텍처 | 비로그인 공개 접근 허용, 업로드된 등기부등본 파일 디스크 비저장, 기존 `apps/rent_dist/_rent3_core/registry_ai.py` 재사용 |
| **Domain Dev (구현)** | 법령·산식 정확성 & 보안 | 5% 상한·전월세 전환·월세 세액공제 원 단위 정수 계산, IP 기반 시간당 AI 호출 레이트 제한(`RENT3_PROMO_AI_HOURLY_LIMIT`) |
| **UI/UX Designer** | 모바일·카톡 공유 최적화 | PWA (`manifest.json`, `sw.js`), Open Graph 태그, 카카오톡 인앱 브라우저 탈출 배너, `Bass.updateAppAlert` & `Bass.withLock` 적용 (`alert()` 금지) |
| **QA Verifier (검증)** | 단위·통합 회귀 테스트 | 계산기 3종 경계값, AI 진단 모킹·레이트 제한, 게이트웨이 마운트(`/rent3_promo/`, `/api/rent3_promo/*`) 자동 테스트 |

---

## 2. 도메인 불변 규칙 (Domain Invariants)

1. **임대차 3종 계산기**
   - **5% 인상 상한 (`calc_renewal_5pct`)**: 현행 보증금·월세 각각 최대 5% 이내(`int(val * 1.05)`), 전환율(`0.5% ~ 15.0%`, 기본 `4.5%`) 기반 보증금↔월세 상계 대안 동시 산출.
   - **전·월세 전환 (`calc_jeonse_monthly_conversion`)**:
     - `deposit_to_rent`: `round(amount * (rate_pct / 100) / 12)`
     - `rent_to_deposit`: `round(amount * 12 / (rate_pct / 100))`
     - 주택임대차보호법 시행령 법정 상한(연 10%와 기준금리 + 2%p 중 낮은 비율) 고지.
   - **연말정산 월세 세액공제 (`calc_rent_tax_credit`)**:
     - 연간 월세 합계 인정 한도: 최대 `10,000,000원`
     - 무주택 세대주 기준 총급여 `5,500만 원 이하` → `17%`, `5,500만 원 초과 ~ 8,000만 원 이하` → `15%`, `8,000만 원 초과` → 세액공제 제외 안내.

2. **무료 AI 등기부등본 · 건축물대장 위험 진단 (`diagnose_registry_free`, `diagnose_building_ledger_free`)**
   - **면책 동의 필수**: `agreed_disclaimer=True` 미체크 시 분석 거부.
   - **Zero Disk Persistence**: 사용자가 업로드한 등기부·건축물대장 PDF/이미지는 메모리(`decode_data_url`)로만 디코딩해 Gemini 분석 후 즉시 폐기하며, 디스크나 DB에 절대 저장하지 않는다.
   - **레이트 제한**: `RENT3_PROMO_AI_HOURLY_LIMIT` 환경변수(기본 `5`회/시간, IP 기준)로 Gemini 쿼터 남용 방지.
   - **재사용 원칙**: 등기부 분석 엔진은 `apps.rent_dist._rent3_core.registry_ai` (`decode_data_url`, `analyze`)를 호출하고, 건축물대장은 `decode_data_url` 재사용 + 코드 기반 위험 판정(`assess_building_risks`: 위반건축물·비주거용 근생빌라·다가구 선순위 경고·오피스텔·소유자 대조)을 수행한다.

3. **공인 도메인 자동 치환 (`PUBLIC_BASE_URL`)**
   - `localhost`/`127.0.0.1`에서 카톡 공유 시 서버 `PUBLIC_BASE_URL` 또는 사용자 입력(`localStorage` `mqnet_public_base_url`)으로 origin을 자동 치환해 클릭 가능한 링크를 생성한다.

4. **바이럴 퍼널 & 재미 요소**
   - **OX 퀴즈 & 15초 미니게임**: 순수 프론트엔드 + 익명 카운터(`PromoStat`)만 저장하여 서버 부담 최소화.
   - **AI 관상(`/ai_gwansang/`) · AI 얼굴분석(`/face_analy/`)**: 플랫폼 내 기존 마운트된 앱으로 자연스럽게 연결.
   - **Rent3 체험 시현**: 신규계약 5단계 & 연장계약 6단계 인터랙티브 시뮬레이션 및 실제 `/rent3/`, `/rent3_lessor/`, `/rent3_tenant/` 링크 제공.

---

## 3. 검증 절차 (Verification)

```powershell
py -m py_compile apps/rent3_promo/app.py apps/rent3_promo/backend/domain.py apps/rent3_promo/backend/api.py apps/rent3_promo/tests/test_domain.py
node --check apps/rent3_promo/frontend/app.js
py -m unittest apps.rent3_promo.tests.test_domain tests.test_platform -v
```
