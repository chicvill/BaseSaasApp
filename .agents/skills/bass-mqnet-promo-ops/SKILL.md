---
name: bass-mqnet-promo-ops
description: Operational business rules, flagship Rent3 positioning, public catalog exclusion policy (excluding ytdownloader), 5-role governance, and verification instructions for MQnet Showcase & Promo Hub (apps/mqnet_promo).
---

# 🌐 MQnet 스마트 SaaS 쇼케이스 (`apps/mqnet_promo`) 운영 가이드 & 거버넌스

이 스킬은 **MQnet 스마트 SaaS 쇼케이스 (`apps/mqnet_promo`)** 의 대표 주력(Rent3) 홍보 전략, 공개 카탈로그 제외 정책, 도입·제휴 문의 레이트 제한, 5역할 협업 거버넌스 및 검증 절차를 정의합니다.

---

## 1. 5역할 협업 거버넌스 (Five-Role Collaboration)

| 역할 | 핵심 임무 | 준수 기준 |
| :--- | :--- | :--- |
| **Planner (기획)** | 2-Track 홍보 & 전환 설계 | 임대차 타깃 바이럴(`/rent3_promo/`)은 별도 유지하고, `/mqnet_promo/`는 **Rent3를 대표 주력(Hero)** 으로 세운 MQnet 종합 브랜드 쇼케이스 역할 수행 |
| **Architect (설계)** | 공개 카탈로그 안전 경계 | 실제 게이트웨이에 마운트된 합법 앱 URL만 노출하고, 비로그인 공개 추천·문의 API 제공 |
| **Domain Dev (구현)** | 카탈로그·추천·문의 레이트 제한 | `ytdownloader` 및 내부 관리 앱(`deployer`, `rent3_admin`, `files`, `photos`) 영구 제외; 문의 IP 레이트 제한(`MQNET_PROMO_INQUIRY_HOURLY_LIMIT`, 기본 5회/시간) |
| **UI/UX Designer** | 모바일·카톡·PWA 최적화 | `manifest.json`, `sw.js`, 카카오톡 인앱 브라우저 탈출 배너, `Bass.updateAppAlert` & `Bass.withLock` 적용 (`alert()` 금지) |
| **QA Verifier (검증)** | 카탈로그·라우트·격리 검증 | `ytdownloader` 미노출 검증, 모든 쇼케이스 URL의 실제 마운트 일치 검증, 추천·문의·게이트웨이 테스트 통과 |

---

## 2. 도메인 불변 규칙 (Domain Invariants)

1. **공개 홍보 제외 정책 (Exclusion Policy)**
   - **`ytdownloader` 영구 제외**: 저작권/플랫폼 약관 리스크가 있는 다운로더는 공식 MQnet 쇼케이스 및 추천 목록에 절대 포함하지 않는다.
   - 내부 관리/중복 레거시(`deployer`, `rent3_admin`, `files`, `photos`, `studycafe`, `selfstudy`)도 공개 홍보 카탈로그에서 제외한다.
2. **Rent3 대표 주력(Flagship Hero) 배치**
   - 페이지 최상단 Hero 및 `세입자/임대인` 추천 결과의 첫 번째 순위에는 항상 `rent3` · `rent3_promo` · `rent3_lessor`가 배치된다.
3. **도입·제휴 문의 보호**
   - `submit_inquiry`는 이름·연락처·문의 내용을 검증하고 IP 기준 시간당 `MQNET_PROMO_INQUIRY_HOURLY_LIMIT`(기본 5회)로 제한하며, 타인의 문의 목록을 공개 API로 조회할 수 없게 유지한다.
4. **프론트엔드 안전 표준**
   - 브라우저 기본 `alert()`/`confirm()`/`prompt()` 사용 금지.
   - `Obj` 서브클래스(`MqnetPromoStat`, `MqnetInquiry`)는 `Obj.key`/`Obj.count`와 충돌하지 않는 필드명을 사용한다.

---

## 3. 검증 절차 (Verification)

```powershell
py -m py_compile apps/mqnet_promo/app.py apps/mqnet_promo/backend/domain.py apps/mqnet_promo/backend/api.py apps/mqnet_promo/tests/test_domain.py
node --check apps/mqnet_promo/frontend/app.js
py -m unittest apps.mqnet_promo.tests.test_domain apps.rent3_promo.tests.test_domain tests.test_platform -v
```
