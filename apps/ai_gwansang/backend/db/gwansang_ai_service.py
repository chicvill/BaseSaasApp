"""apps/ai_gwansang/backend/db/gwansang_ai_service.py - 관상 AI 서비스"""
import base64
import io
import logging
from typing import Optional

from shared.ai.gemini_client import DEFAULT_MODEL, GeminiClient, extract_base64_data

logger = logging.getLogger("mqnet.gwansang")


def _validate_face_image_bytes(image_base64: str) -> Optional[str]:
    """
    업로드된 이미지가 비어 있거나 깨졌거나 단색(검정/흰색 크롭 실패 등)인지 사전 검사합니다.
    문제가 있으면 사용자 안내 문구를 반환하고, 정상이면 None을 반환합니다.
    """
    if not image_base64 or len(image_base64) < 100:
        return "이미지 데이터가 비어 있습니다. 얼굴 사진을 다시 선택해 주세요."

    try:
        b64_clean, _ = extract_base64_data(image_base64)
        raw = base64.b64decode(b64_clean)
    except Exception:
        return "이미지 형식이 올바르지 않습니다. 다른 사진으로 다시 시도해 주세요."

    if len(raw) < 400:
        return "선택된 이미지가 너무 작습니다. 얼굴 영역을 조금 더 넓게 선택해 주세요."

    try:
        from PIL import Image, ImageStat

        with Image.open(io.BytesIO(raw)) as img:
            w, h = img.size
            if w < 40 or h < 40:
                return "선택된 얼굴 영역이 너무 작습니다. 네모 박스를 넓혀 얼굴 전체가 들어가도록 선택해 주세요."
            rgb = img.convert("RGB")
            stat = ImageStat.Stat(rgb)
            # 채널 표준편차가 모두 매우 낮으면 단색(검정/흰색/크롭 실패) 이미지
            if max(stat.stddev) < 6.0:
                return "얼굴이 보이지 않는 단색/어두운 이미지입니다. 밝은 곳에서 얼굴이 선명하게 나오도록 다시 선택해 주세요."
    except Exception as e:
        logger.debug(f"PIL 이미지 사전 검증 건너뜀: {e}")

    return None


class GwansangAIService(GeminiClient):
    """
    AI 관상 분석 서비스.
    GeminiClient를 상속하여 관상 분석에 특화된 메서드를 추가합니다.
    """

    def __init__(self, api_key: str = "", model: str = DEFAULT_MODEL):
        super().__init__(
            api_key=api_key,
            model=model,
            system_prompt=(
                "너는 30년 경력의 관상학 및 인상 분석 전문가이다. "
                "반드시 실제 사진 속 인물의 이목구비(눈매·눈꼬리, 눈썹 굵기·각도, 이마, 콧대·코끝, 광대·볼, 턱선·얼굴형, 입매, 표정·안경 유무)를 "
                "직접 관찰한 근거를 바탕으로 개성 있는 동물상과 관상 풀이를 한국어로 제공한다. "
                "사진에 사람 얼굴이 보이지 않거나 지나치게 어둡고 흐려 판별이 불가능하면 절대 억지로 지어내지 말고 faceDetected를 false로 반환한다."
            ),
        )

    async def analyze_face(self, image_base64: str, user_name: str) -> dict:
        """얼굴 이미지 관상 분석"""
        img_err = _validate_face_image_bytes(image_base64)
        if img_err:
            return {
                "faceDetected": False,
                "is_mock": False,
                "error_message": img_err,
            }

        if not self.is_available:
            return self._mock_gwansang_result(
                user_name,
                error_message=self.last_error or "GEMINI_API_KEY가 설정되지 않았습니다.",
            )

        prompt = f"""
사용자 이름: {user_name}님

[1단계 — 얼굴 판별 필수 검증]
- 사진에 사람의 얼굴(눈·코·입·윤곽)이 실제로 명확하게 보이는지 먼저 확인하세요.
- 얼굴이 없거나(배경·사물·단색), 너무 어둡거나, 심하게 가려져 이목구비를 관찰할 수 없다면 반드시 아래 JSON만 반환하세요:
  {{"faceDetected": false, "error_message": "사진에서 얼굴 이목구비를 선명하게 확인할 수 없습니다. 정면 얼굴이 밝고 크게 나오도록 다시 선택해 주세요."}}

[2단계 — 실제 관찰 근거 기반 동물상 분류 (편향 금지 원칙)]
- 절대로 습관적으로 '학상', '백학상', '백조상', '사슴상' 같은 특정 동물상만 반복하지 마세요!
- 특히 안경을 썼거나 단정한 인상이라는 이유만으로 '학상'을 배정하지 마세요.
- 아래 다양한 동물상 스펙트럼 중에서 이 사진의 실제 골격·눈매·인상에 가장 잘 맞는 1가지를 정확히 고르세요:
  1) 둥글고 순한 눈매·부드러운 볼·온화한 미소: 강아지상, 토끼상, 햄스터상, 물개상, 쿼카상, 판다상
  2) 가로로 길거나 올라간 눈매·날렵한 턱선·도도/총명한 눈빛: 고양이상, 여우상, 늑대상, 표범상, 흑표범상
  3) 진하거나 직선형 눈썹·각지거나 듬직한 턱선·힘 있는 코: 호랑이상, 사자상, 곰상, 황소상, 공룡상, 불독상
  4) 또렷하고 깊은 눈매·단정하고 지적인 분위기: 부엉이상, 매상, 독수리상, 펭귄상, 수달상
  5) 길고 수려한 얼굴형·맑고 고요한 눈매: 사슴상, 말상, 알파카상, 학상(매우 갸름하고 고요한 특수 인상일 때만)
- overallScore는 매번 92점처럼 고정하지 말고, 사진 속 인상의 균형·생기·표정에 따라 76~96 사이의 자연스러운 정수로 부여하세요.
- animalDescription과 observedFeatures에는 반드시 이 사진에서 실제로 확인되는 구체적인 시각 특징(예: 안경 착용 여부, 눈썹 두께, 턱선 형태, 눈꼬리 방향, 미소 등)을 포함하세요.

[3단계 — 출력 JSON 형식 (순수 JSON만 출력)]
{{
  "faceDetected": true,
  "animalType": "형용사 + 동물상 (예: 듬직하고 카리스마 있는 호랑이상 / 다정하고 선한 강아지상 / 날카롭고 총명한 부엉이상)",
  "animalDescription": "이 사진에서 관찰된 실제 이목구비 특징을 근거로 해당 동물상인 이유 설명 (2-3문장)",
  "observedFeatures": {{
    "eyes": "관찰된 눈매·눈꼬리·눈빛 특징 (1문장)",
    "eyebrowsAndForehead": "관찰된 눈썹·이마 특징 (1문장)",
    "noseAndCheeks": "관찰된 코·광대·볼 특징 (1문장)",
    "jawAndVibe": "관찰된 턱선·입매·전체 인상 (1문장)"
  }},
  "overallScore": 84,
  "personality": "성격 분석 (3-4문장)",
  "wealthLuck": "{user_name}님의 재물운 (3-4문장)",
  "careerLuck": "직업운 (3-4문장)",
  "loveLuck": "연애운 (3-4문장)",
  "healthLuck": "건강운 (2-3문장)",
  "advice": "오늘의 조언 (2-3문장)"
}}
        """
        fallback = self._mock_gwansang_result(user_name)
        result = await self.generate_structured_with_image(
            prompt=prompt,
            image_base64=image_base64,
            fallback_data=fallback,
        )
        if isinstance(result, dict) and result.get("faceDetected") is False:
            return {
                "faceDetected": False,
                "is_mock": False,
                "error_message": result.get("error_message")
                or "사진에서 얼굴 이목구비를 선명하게 확인할 수 없습니다. 정면 얼굴이 밝고 크게 나오도록 다시 선택해 주세요.",
            }
        if result.get("is_mock") and not result.get("error_message"):
            result["error_message"] = self.last_error or "Gemini API 호출에 실패하여 샘플 결과를 반환했습니다."
        result.setdefault("faceDetected", True)
        return result

    def _mock_gwansang_result(self, user_name: str, error_message: str | None = None) -> dict:
        return {
            "faceDetected": True,
            "animalType": "지혜로운 백조상",
            "animalDescription": "눈매가 차분하고 고요하며 얼굴선이 정돈되어 있어 신뢰감을 줍니다.",
            "overallScore": 88,
            "personality": "차분하고 신중하며 주변 사람들에게 안정감을 주는 성격입니다.",
            "wealthLuck": f"{user_name}님은 꾸준한 노력으로 재물을 안정적으로 쌓는 흐름입니다.",
            "careerLuck": "명확한 판단력과 리더십이 있어 장기적으로 성과를 만들어냅니다.",
            "loveLuck": "인연을 천천히 바라보는 타입이라 깊고 믿음직한 관계를 만들어갑니다.",
            "healthLuck": "규칙적인 생활을 유지하면 건강을 잘 관리할 수 있습니다.",
            "advice": "오늘의 선택은 장기적인 흐름에 유리합니다. 차분하게 실행하세요.",
            "is_mock": True,
            "error_message": error_message,
        }
