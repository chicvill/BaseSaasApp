"""
apps/face_analy/backend/routers/analysis.py
Face Analysis (Teto vs Egen) & AI Hair Preview router based on 제물포AI FaceType AI.
Uses shared GeminiClient & QuotaManager.
"""
import asyncio
import os
import base64
import hashlib
import logging
from typing import Optional, Dict, Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from dotenv import load_dotenv

from shared.ai.gemini_client import (
    DEFAULT_IMAGE_MODELS,
    DEFAULT_MODEL,
    GeminiClient,
    extract_base64_data,
    genai,
    resolve_gemini_api_key,
    types,
)
from shared.utils.quota_manager import get_client_identifier, check_and_increment_quota
from shared.core.exceptions import RateLimitError

logger = logging.getLogger("mqnet.face_analy")

router = APIRouter(prefix="", tags=["Face Analysis (Teto/Egen)"])


def _get_gemini_api_key() -> str:
    key = resolve_gemini_api_key()
    if not key:
        load_dotenv(override=False)
        key = resolve_gemini_api_key()
    return key


def get_dynamic_fallback(image_str: str) -> Dict[str, Any]:
    """네트워크나 API 실패 시 일관되면서도 이미지별로 다른 대체 결과 생성 (전체 이미지 바이트 해시)"""
    h = int(hashlib.md5(image_str.encode("utf-8", errors="ignore")).hexdigest(), 16)
    is_teto = (h % 2 == 0)
    confidence = 72 + (h % 21)  # 72 ~ 92

    if is_teto:
        return {
            "type": "TETO",
            "confidence": confidence,
            "tetoScore": confidence,
            "egenScore": 100 - confidence,
            "description": "눈매가 또렷하고 전체적인 윤곽이 깔끔해 시크하고 세련된 인상을 주는 테토상입니다. 도시적이면서도 깔끔한 분위기가 잘 어울립니다.",
            "traits": [
                {"label": "눈매", "value": "또렷하고 깔끔하게 뻗은 시크한 눈매"},
                {"label": "얼굴 윤곽", "value": "선이 살아 있는 세련된 페이스라인"},
                {"label": "전체 분위기", "value": "도시적이고 자신감 있는 깔끔한 이미지"},
            ],
            "stylingAdvice": {
                "fashion": "블랙·화이트·네이비 등 모노톤 기반의 깔끔하고 단정한 미니멀 스타일",
                "makeup": "눈매 라인을 깔끔하게 살리고 자연스러운 음영으로 입체감을 더하는 포인트",
                "hair": "깔끔하게 떨어지는 슬릭 댄디컷 또는 자연스러운 스트레이트 레이어드 스타일",
                "vibe": "단정하고 자신감 있는 표정과 깔끔한 실루엣으로 세련된 무드 연출",
            },
        }
    return {
        "type": "EGEN",
        "confidence": confidence,
        "tetoScore": 100 - confidence,
        "egenScore": confidence,
        "description": "눈매가 부드럽고 전체적인 선이 둥글어 따뜻하고 친근한 인상을 주는 에겐상입니다. 편안하고 다정한 분위기가 돋보입니다.",
        "traits": [
            {"label": "눈매", "value": "둥글고 순하게 웃는 듯한 부드러운 눈매"},
            {"label": "얼굴 윤곽", "value": "곡선미가 살아 있는 부드러운 달걀형 라인"},
            {"label": "전체 분위기", "value": "따뜻하고 친근하며 편안한 호감형 이미지"},
        ],
        "stylingAdvice": {
            "fashion": "크림·베이지·파스텔 톤의 포근한 니트나 부드러운 캐주얼 스타일",
            "makeup": "생기 있는 피치·코랄 계열 치크와 자연스럽고 투명한 립 포인트",
            "hair": "자연스러운 C컬 볼륨이 들어간 소프트 애즈펌 또는 부드러운 레이어드 웨이브",
            "vibe": "밝은 미소와 부드러운 컬러 매치로 따뜻하고 친근한 분위기 연출",
        },
    }


class AnalyzeRequest(BaseModel):
    image: str  # Base64 data URL or raw base64 string
    user_id: Optional[str] = None


class HairPreviewRequest(BaseModel):
    image: str  # Base64 data URL or raw base64 string
    hair: str
    user_id: Optional[str] = None


@router.post("/analyze")
async def analyze_face_type(request: Request, payload: AnalyzeRequest):
    if not payload.image:
        raise HTTPException(status_code=400, detail="이미지 데이터가 전달되지 않았습니다.")

    client_id = get_client_identifier(request, payload.user_id)
    try:
        check_and_increment_quota(app_id="face_analy", client_key=client_id, daily_limit=100)
    except RateLimitError as e:
        raise HTTPException(status_code=429, detail=e.message)

    api_key = _get_gemini_api_key()
    client = GeminiClient(api_key=api_key, model=DEFAULT_MODEL)

    system_instruction = (
        "당신은 객관적이고 균형 잡힌 관상학 및 퍼스널 이미지 분석 전문가입니다.\n"
        "사용자의 얼굴 사진을 보고 '테토상(TETO)'과 '에겐상(EGEN)' 중 어느 쪽에 더 가까운지 정밀하게 분석합니다.\n\n"
        "[중요 — 편향 방지 원칙]\n"
        "- 절대로 예의 바르게 칭찬하려다가 모든 사람을 '에겐상(부드럽고 친근함)'으로 치우쳐 판정하지 마세요!\n"
        "- 테토상과 에겐상은 우열이 없는 서로 다른 매력 유형이며, 실제 인구 분포처럼 약 50:50의 균형 잡힌 기준으로 판별해야 합니다.\n"
        "- 아래 5가지 얼굴 지표를 각각 관찰해 직선·선명·입체 요소(TETO)와 곡선·둥근선·부드러움 요소(EGEN)를 공정하게 채점하세요:\n"
        "  1) T존(눈썹·미간·콧대): 눈썹이 진하거나 직선형이고 콧대·골격 윤곽이 뚜렷하면 TETO / 연하고 둥근 눈썹·부드러운 콧대면 EGEN\n"
        "  2) 눈매: 가로로 시원하게 뻗거나 눈빛이 또렷·선명·지적이면 TETO / 동글동글하고 눈꼬리가 순하게 내려가면 EGEN\n"
        "  3) 턱선 & 하관: 각지거나 직선적·샤프한 턱선, 또렷한 광대·골격감이면 TETO / 둥글고 부드러운 U라인·볼살이 도톰하면 EGEN\n"
        "  4) 전체 분위기: 당당함·카리스마·지적임·도시적·활기·신뢰감·시크함(고양이상·여우상·늑대상·호랑이상·공룡상)이면 TETO / "
        "온화함·포근함·순수함·귀여움·동안(강아지상·토끼상·사슴상·햄스터상)이면 EGEN\n"
        "  5) 안경·헤어·표정 포함 첫인상: 선명하고 단정한 에너지는 TETO, 몽글몽글하고 부드러운 에너지는 EGEN\n\n"
        "[출력 규칙]\n"
        "- tetoScore(0~100 정수)와 egenScore(0~100 정수)의 합은 반드시 100이어야 합니다.\n"
        "- tetoScore >= egenScore 이면 type은 반드시 'TETO', egenScore > tetoScore 이면 type은 반드시 'EGEN'으로 지정하세요.\n"
        "- confidence는 우세한 쪽 점수(예: max(tetoScore, egenScore))와 일관되게 55~96 사이의 정수로 지정하세요.\n"
        "- 말투는 어떤 유형이 나오든 긍정적이고 친절하며 예의 바른 한국어를 사용하세요.\n\n"
        "분석 결과는 반드시 아래 JSON 형식으로만 반환해야 합니다:\n"
        "{\n"
        '  "type": "TETO" 또는 "EGEN",\n'
        '  "confidence": 55~96 정수,\n'
        '  "tetoScore": 0~100 정수,\n'
        '  "egenScore": 0~100 정수,\n'
        '  "description": "이 사람의 실제 이목구비 특징을 근거로 왜 해당 유형인지 설명 (한국어 2~3문장)",\n'
        '  "traits": [\n'
        '    {"label": "눈매 & T존", "value": "구체적 관찰 내용"},\n'
        '    {"label": "얼굴 윤곽 & 턱선", "value": "구체적 관찰 내용"},\n'
        '    {"label": "전체 분위기", "value": "구체적 관찰 내용"}\n'
        "  ],\n"
        '  "stylingAdvice": {\n'
        '    "fashion": "추천 패션 스타일",\n'
        '    "makeup": "추천 메이크업/그루밍 포인트",\n'
        '    "hair": "추천 헤어스타일",\n'
        '    "vibe": "전체적인 분위기 연출 팁"\n'
        "  }\n"
        "}"
    )

    prompt = f"{system_instruction}\n\n이 사진 속 인물의 이목구비 5가지 지표를 객관적으로 채점해 테토상(TETO)과 에겐상(EGEN) 비율을 계산하고 JSON으로 반환해주세요."
    fallback = get_dynamic_fallback(payload.image)

    result = await client.generate_structured_with_image(
        prompt=prompt,
        image_base64=payload.image,
        fallback_data=fallback,
    )

    if not isinstance(result, dict) or result.get("type") not in ("TETO", "EGEN"):
        logger.warning(f"Gemini 응답 규격 불일치, 동적 fallback 적용: {result}")
        result = fallback

    # tetoScore / egenScore / type 일관성 보정
    try:
        t_score = int(result.get("tetoScore", -1))
        e_score = int(result.get("egenScore", -1))
    except Exception:
        t_score, e_score = -1, -1

    if 0 <= t_score <= 100 and 0 <= e_score <= 100 and (t_score + e_score) > 0:
        t_score = round(t_score * 100 / (t_score + e_score))
        e_score = 100 - t_score
        result["tetoScore"] = t_score
        result["egenScore"] = e_score
        result["type"] = "TETO" if t_score >= e_score else "EGEN"
        if not isinstance(result.get("confidence"), (int, float)):
            result["confidence"] = max(t_score, e_score)
    else:
        conf = int(result.get("confidence", 75) or 75)
        conf = max(55, min(96, conf))
        if result["type"] == "TETO":
            result["tetoScore"] = conf
            result["egenScore"] = 100 - conf
        else:
            result["egenScore"] = conf
            result["tetoScore"] = 100 - conf

    if not isinstance(result.get("traits"), list) or len(result["traits"]) == 0:
        result["traits"] = fallback["traits"]
    if not isinstance(result.get("stylingAdvice"), dict):
        result["stylingAdvice"] = fallback["stylingAdvice"]

    return result


@router.post("/hair-preview")
async def generate_hair_preview(request: Request, payload: HairPreviewRequest):
    if not payload.image or not payload.hair:
        raise HTTPException(status_code=400, detail="이미지와 추천 헤어스타일 설명이 필요합니다.")

    client_id = get_client_identifier(request, payload.user_id)
    try:
        check_and_increment_quota(app_id="face_analy_hair", client_key=client_id, daily_limit=50)
    except RateLimitError as e:
        raise HTTPException(status_code=429, detail=e.message)

    api_key = _get_gemini_api_key()
    if not api_key or genai is None or types is None:
        raise HTTPException(
            status_code=503,
            detail="서버에 GEMINI_API_KEY 또는 google-genai 패키지가 설정되어 있지 않습니다.",
        )

    b64_clean, detected_mime = extract_base64_data(payload.image, default_mime="image/jpeg")
    try:
        image_bytes = base64.b64decode(b64_clean)
    except Exception:
        raise HTTPException(status_code=400, detail="유효하지 않은 이미지 데이터입니다.")

    image_part = types.Part.from_bytes(data=image_bytes, mime_type=detected_mime)
    prompt_text = (
        f"이 사람의 얼굴에 다음 헤어스타일을 적용한 이미지를 생성해주세요: {payload.hair}. "
        "얼굴 특징은 유지하면서 헤어스타일만 자연스럽게 변경해주세요."
    )

    ai_client = genai.Client(api_key=api_key)
    candidate_models = list(DEFAULT_IMAGE_MODELS)
    last_err: Optional[Exception] = None

    for model_name in candidate_models:
        try:
            response = await asyncio.to_thread(
                ai_client.models.generate_content,
                model=model_name,
                contents=[image_part, prompt_text],
            )
            candidates = getattr(response, "candidates", None) or []
            if candidates and getattr(candidates[0], "content", None):
                for part in candidates[0].content.parts or []:
                    inline = getattr(part, "inline_data", None)
                    if inline and getattr(inline, "data", None):
                        raw = inline.data
                        mime = getattr(inline, "mime_type", None) or "image/png"
                        if isinstance(raw, bytes):
                            encoded = base64.b64encode(raw).decode("ascii")
                        else:
                            encoded = str(raw)
                        return {"image": f"data:{mime};base64,{encoded}", "model": model_name}
        except Exception as e:
            last_err = e
            logger.warning(f"Gemini 헤어 미리보기({model_name}) 실패: {e}")
            low = str(e).lower()
            if "api_key_invalid" in low or "permission_denied" in low or "unauthenticated" in low:
                break
            continue

    detail_msg = (
        GeminiClient._format_api_error(last_err)
        if last_err is not None
        else "헤어 스타일 이미지를 생성하지 못했습니다."
    )
    raise HTTPException(status_code=502, detail=detail_msg)
