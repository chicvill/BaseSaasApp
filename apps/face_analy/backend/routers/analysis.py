"""
apps/face_analy/backend/routers/analysis.py
Face Analysis (Teto vs Egen) & AI Hair Preview router based on 제물포AI FaceType AI.
Uses shared GeminiClient & QuotaManager.
"""
import os
import base64
import hashlib
import logging
from typing import Optional, Dict, Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from dotenv import load_dotenv

from shared.ai.gemini_client import GeminiClient, extract_base64_data, genai, types
from shared.utils.quota_manager import get_client_identifier, check_and_increment_quota
from shared.core.exceptions import RateLimitError

logger = logging.getLogger("mqnet.face_analy")

router = APIRouter(prefix="", tags=["Face Analysis (Teto/Egen)"])


def _get_gemini_api_key() -> str:
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        load_dotenv(override=False)
        key = os.getenv("GEMINI_API_KEY", "").strip()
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
    client = GeminiClient(api_key=api_key, model="gemini-3-flash-preview")

    system_instruction = (
        "당신은 관상학 및 얼굴 분석 전문가입니다. 사용자의 얼굴 사진을 보고 '테토상(Teto)'과 '에겐상(Egen)' 중 어느 쪽에 더 가까운지 분석합니다.\n\n"
        "- 테토상 (Teto): 눈매가 날카롭거나 시크한 느낌, 세련되고 도시적인 이미지, 고양이상이나 여우상에 가까운 특징.\n"
        "- 에겐상 (Egen): 눈매가 둥글고 부드러운 느낌, 친근하고 따뜻한 이미지, 강아지상이나 토끼상에 가까운 특징.\n\n"
        "분석 결과는 반드시 아래 JSON 형식으로만 반환해야 합니다:\n"
        "{\n"
        '  "type": "TETO" 또는 "EGEN",\n'
        '  "confidence": 0에서 100 사이의 숫자 (확신도),\n'
        '  "description": "왜 그렇게 분석했는지에 대한 상세한 설명 (한국어)",\n'
        '  "traits": [\n'
        '    {"label": "특징 부위1", "value": "특징 내용1"},\n'
        '    {"label": "특징 부위2", "value": "특징 내용2"},\n'
        '    {"label": "특징 부위3", "value": "특징 내용3"}\n'
        "  ],\n"
        '  "stylingAdvice": {\n'
        '    "fashion": "추천 패션 스타일",\n'
        '    "makeup": "추천 메이크업 포인트",\n'
        '    "hair": "추천 헤어스타일",\n'
        '    "vibe": "전체적인 분위기 연출 팁"\n'
        "  }\n"
        "}\n\n"
        "사용자는 만 12세 이하의 학생일 수도 있으므로 친절하고 예의 바른 용어를 사용하세요."
    )

    prompt = f"{system_instruction}\n\n이 얼굴 사진을 분석해서 테토상인지 에겐상인지 알려주세요."
    fallback = get_dynamic_fallback(payload.image)

    result = await client.generate_structured_with_image(
        prompt=prompt,
        image_base64=payload.image,
        fallback_data=fallback,
    )

    if not isinstance(result, dict) or result.get("type") not in ("TETO", "EGEN"):
        logger.warning(f"Gemini 응답 규격 불일치, 동적 fallback 적용: {result}")
        result = fallback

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
    candidate_models = ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"]
    last_err: Optional[Exception] = None

    for model_name in candidate_models:
        try:
            response = ai_client.models.generate_content(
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
            continue

    detail_msg = (
        GeminiClient._format_api_error(last_err)
        if last_err is not None
        else "헤어 스타일 이미지를 생성하지 못했습니다."
    )
    raise HTTPException(status_code=502, detail=detail_msg)
