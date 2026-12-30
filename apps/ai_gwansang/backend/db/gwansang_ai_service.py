"""apps/ai_gwansang/backend/services/gwansang_ai_service.py - 관상 AI 서비스"""
from shared.ai.gemini_client import GeminiClient


class GwansangAnalysisError(Exception):
    """AI 분석에 실패해 보여줄 결과가 없을 때"""


class NoFaceError(Exception):
    """사진에서 분석할 사람 얼굴을 찾지 못했을 때"""


class GwansangAIService(GeminiClient):
    """
    AI 관상 분석 서비스.
    GeminiClient를 상속하여 관상 분석에 특화된 메서드를 추가합니다.
    """

    def __init__(self, api_key: str, model: str = "gemini-3.5-flash"):
        super().__init__(
            api_key=api_key,
            model=model,
            system_prompt=(
                "너는 30년 경력의 정통 동양 관상가이다. "
                "얼굴의 이목구비, 눈썹, 이마, 턱, 피부 등의 특징을 세밀하게 분석하여 "
                "재물운, 연애운, 직업운, 건강운을 한국어로 분석한다. "
                "분석은 구체적이고 따뜻하며 긍정적인 방향으로 제시한다."
            )
        )

    async def analyze_face(self, image_base64: str, user_name: str) -> dict:
        """얼굴 이미지 관상 분석"""
        prompt = f"""
사용자 이름: {user_name}님

먼저 사진에 실제 사람의 얼굴이 눈, 코, 입을 알아볼 수 있게 찍혀 있는지 확인하세요.
사람 얼굴이 없으면(사물, 풍경, 도형, 동물, 만화 캐릭터, 빈 화면, 뒷모습 등) 절대 관상을 지어내지 말고
{{"faceDetected": false}} 만 답하세요.

사람 얼굴이 있으면 이 분의 얼굴을 관상학적으로 분석하여 다음 JSON 형식으로 반드시 답하세요:
{{
  "faceDetected": true,
  "animalType": "동물상 (예: 지혜로운 여우상)",
  "animalDescription": "해당 동물상 설명 (2-3문장)",
  "overallScore": 85,
  "personality": "성격 분석 (3-4문장)",
  "wealthLuck": "{user_name}님의 재물운 (3-4문장)",
  "careerLuck": "직업운 (3-4문장)",
  "loveLuck": "연애운 (3-4문장)",
  "healthLuck": "건강운 (2-3문장)",
  "advice": "오늘의 조언 (2-3문장)"
}}
        """
        # 실패 시 고정된 샘플 관상을 대신 보여주지 않는다 (누가 찍어도 같은 결과가 되기 때문).
        result = await self.generate_structured_with_image(
            prompt=prompt,
            image_base64=image_base64,
        )
        # 모델이 불리언을 문자열("false")로 줄 때도 있다.
        if isinstance(result, dict) and str(result.get("faceDetected")).lower() == "false":
            raise NoFaceError("사진에서 얼굴을 찾지 못했습니다. 얼굴이 잘 보이는 사진을 올려주세요.")
        if not isinstance(result, dict) or result.get("is_mock") or not result.get("animalType"):
            error = result.get("error_message") if isinstance(result, dict) else None
            raise GwansangAnalysisError(error or self.last_error or "AI 응답 형식이 올바르지 않습니다.")
        return result
