"""
shared/ai/gemini_client.py
Gemini AI 공통 클라이언트 (BaseAIClient 구현).
모든 앱의 AI 기능은 이 클래스를 상속하거나 직접 인스턴스화하여 사용합니다.

상속 예시:
    from shared.ai.gemini_client import GeminiClient

    class GwansangAIService(GeminiClient):
        async def analyze_face(self, image_data: str, user_name: str) -> dict:
            prompt = f"사용자: {user_name}\n" + self.system_prompt
            return await self.generate_with_image(prompt, image_data)
"""
import asyncio
import base64
import json
import logging
import os
import re
import urllib.error
import urllib.request
from typing import Optional, Dict, Any

from shared.ai.base import BaseAIClient

logger = logging.getLogger("mqnet.gemini")

genai: Any = None
types: Any = None
try:
    from google import genai as _genai
    from google.genai import types as _types
    genai = _genai
    types = _types
except Exception:
    try:
        import importlib
        genai = importlib.import_module("google.genai")
        types = importlib.import_module("google.genai.types")
    except Exception:
        genai = None
        types = None


DEFAULT_MODEL = "gemini-3.5-flash"

# 실시간 검증된 텍스트/비전 모델 우선순위 (폐지된 1.5/2.0/2.5 제외)
FALLBACK_MODELS = [
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
    "gemini-3-flash-preview",
    "gemini-3.8-flash",
]

# 이미지 생성(헤어 미리보기 등) 지원 모델 우선순위
DEFAULT_IMAGE_MODELS = [
    "gemini-3.1-flash-image",
    "gemini-2.5-flash-image",
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image",
]

# Google API에서 신규/일반 호출이 404로 폐지된 구형 모델 별칭 → DEFAULT_MODEL로 자동 치환
RETIRED_MODEL_ALIASES = frozenset({
    "gemini-1.5-flash",
    "gemini-1.5-flash-latest",
    "gemini-1.5-pro",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
    "gemini-2.0-flash-exp",
    "gemini-2.0-flash-exp-image-generation",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
})

_PLACEHOLDER_PREFIXES = ("MY_", "YOUR_", "REPLACE_", "여기에_")
_SECRET_SCRUB_RE = re.compile(r"(AIza[0-9A-Za-z_\-]{10,}|AQ\.[0-9A-Za-z_\-\.]{10,})")


def _clean_env_value(val: Optional[str]) -> str:
    if not val:
        return ""
    cleaned = str(val).strip().strip("'\" \t\r\n")
    upper = cleaned.upper()
    if any(upper.startswith(p) for p in _PLACEHOLDER_PREFIXES):
        return ""
    return cleaned


def resolve_gemini_api_key(explicit_key: str = "") -> str:
    """
    런타임 환경변수(GEMINI_API_KEY / GOOGLE_API_KEY)와 Vault(.env.encrypted)에서
    유효한 Gemini API 키를 안전하게 조회합니다. (따옴표/공백/플레이스홀더 자동 제거)
    """
    key = _clean_env_value(explicit_key)
    if not key:
        key = _clean_env_value(os.getenv("GEMINI_API_KEY")) or _clean_env_value(os.getenv("GOOGLE_API_KEY"))
    if not key:
        try:
            from shared.core.vault import load_encrypted_env
            load_encrypted_env()
            key = _clean_env_value(os.getenv("GEMINI_API_KEY")) or _clean_env_value(os.getenv("GOOGLE_API_KEY"))
        except Exception:
            pass
    return key


def normalize_gemini_model(model: Optional[str] = None) -> str:
    """환경변수 또는 인자로 받은 모델명을 정규화하고 폐지된 모델은 최신 기본 모델로 치환합니다."""
    env_model = _clean_env_value(os.getenv("GEMINI_MODEL"))
    chosen = env_model or _clean_env_value(model) or DEFAULT_MODEL
    if chosen.startswith("models/"):
        chosen = chosen[7:]
    if chosen in RETIRED_MODEL_ALIASES:
        logger.info(f"폐지된 Gemini 모델({chosen})을 최신 기본 모델({DEFAULT_MODEL})로 자동 전환합니다.")
        return DEFAULT_MODEL
    return chosen


def clean_json_markdown(text: str) -> str:
    """AI 응답 문자열에서 ```json ... ``` 코드 블록 마크다운을 안전하게 제거"""
    clean = text.strip()
    if clean.startswith("```json"):
        clean = clean[7:]
    elif clean.startswith("```"):
        clean = clean[3:]
    if clean.endswith("```"):
        clean = clean[:-3]
    return clean.strip()


def extract_base64_data(image_data: str, default_mime: str = "image/jpeg") -> tuple[str, str]:
    """Base64 data URL에서 순수 base64 문자열과 MIME 타입을 추출"""
    if "," in image_data:
        header, b64 = image_data.split(",", 1)
        mime = default_mime
        if header.startswith("data:") and ";base64" in header:
            mime = header[5:].split(";")[0]
        return b64.strip(), mime
    return image_data.strip(), default_mime


class GeminiClient(BaseAIClient):
    """
    Gemini AI 기반 공통 클라이언트 클래스.
    각 앱은 이 클래스를 상속하여 앱별 AI 로직을 구현합니다.
    """

    def __init__(self, api_key: str = "", model: str = DEFAULT_MODEL, system_prompt: str = ""):
        self.api_key = resolve_gemini_api_key(api_key)
        self.model = normalize_gemini_model(model)
        self.system_prompt = system_prompt
        self._client = None
        self._use_rest_fallback = False
        self.last_error: Optional[str] = None

        if self.api_key:
            if genai is not None:
                try:
                    self._client = genai.Client(api_key=self.api_key)
                    logger.info(f"Gemini AI 클라이언트 초기화 완료. 모델: {self.model}")
                except Exception as e:
                    self._use_rest_fallback = True
                    self.last_error = f"Gemini SDK 초기화 실패(REST 폴백 활성화): {e}"
                    logger.warning(self.last_error)
            else:
                self._use_rest_fallback = True
                logger.info(f"google-genai 미설치 환경: REST API 모드로 Gemini 호출을 활성화합니다. 모델: {self.model}")
        else:
            self.last_error = "GEMINI_API_KEY가 설정되지 않았습니다."
            logger.warning("GEMINI_API_KEY가 설정되지 않았습니다. Mock 모드로 실행됩니다.")

    @staticmethod
    def _format_api_error(exc: Exception) -> str:
        msg = _SECRET_SCRUB_RE.sub("[REDACTED_KEY]", str(exc))
        lower = msg.lower()
        if "402" in msg or "prepayment credits are depleted" in lower or "payment required" in lower:
            return "Gemini API 선불 크레딧 잔액이 소진되었습니다. AI Studio에서 크레딧을 충전하거나 무료 티어 API 키를 사용하세요. (402 Payment Required)"
        if "429" in msg or "resource_exhausted" in lower or "quota" in lower:
            return "Gemini API 요청 한도(Quota)를 초과했습니다. 잠시 후 다시 시도하거나 요금제를 확인하세요. (429 RESOURCE_EXHAUSTED)"
        if "401" in msg or "403" in msg or "api_key_invalid" in lower or "permission_denied" in lower or "unauthenticated" in lower:
            reason = "API_KEY_INVALID" if "api_key_invalid" in lower else ("PERMISSION_DENIED" if "permission_denied" in lower else "AUTH_ERROR")
            return f"Gemini API 키가 유효하지 않거나 접근 권한이 없습니다. 서버의 GEMINI_API_KEY(또는 GCP/AI Studio 키 제한 설정)를 확인하세요. ({reason})"
        if "404" in msg or "not_found" in lower or "no longer available" in lower:
            return f"요청한 Gemini 모델을 찾을 수 없습니다(404 NOT_FOUND). GEMINI_MODEL 설정을 확인하세요: {msg[:140]}"
        return f"Gemini API 호출 실패: {msg[:200]}"

    @property
    def is_available(self) -> bool:
        """Gemini AI 실제 사용 가능 여부 (SDK 또는 REST 모드)"""
        return bool(self.api_key and (self._client is not None or self._use_rest_fallback))

    def _candidate_models(self) -> list[str]:
        return [self.model] + [m for m in FALLBACK_MODELS if m != self.model]

    def _rest_generate_content(self, model_name: str, parts: list[dict]) -> str:
        """google-genai SDK 미설치/구버전 환경에서도 동작하는 직접 REST 호출"""
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={self.api_key}"
        payload = json.dumps({"contents": [{"parts": parts}]}).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as he:
            err_body = he.read().decode("utf-8", "ignore")[:300]
            raise RuntimeError(f"HTTP {he.code} {err_body}") from he
        candidates = data.get("candidates") or []
        if not candidates:
            return ""
        out_parts = (candidates[0].get("content") or {}).get("parts") or []
        return "".join(p.get("text", "") for p in out_parts if isinstance(p, dict)).strip()

    def _call_text_sync(self, model_name: str, full_prompt: str) -> str:
        if self._client is not None:
            response = self._client.models.generate_content(
                model=model_name,
                contents=full_prompt,
            )
            return (getattr(response, "text", None) or "").strip()
        return self._rest_generate_content(model_name, [{"text": full_prompt}])

    def _call_image_sync(self, model_name: str, full_prompt: str, b64_clean: str, mime_type: str) -> str:
        if self._client is not None and types is not None:
            image_bytes = base64.b64decode(b64_clean)
            image_part = types.Part.from_bytes(data=image_bytes, mime_type=mime_type)
            response = self._client.models.generate_content(
                model=model_name,
                contents=[image_part, full_prompt],
            )
            return (getattr(response, "text", None) or "").strip()
        return self._rest_generate_content(
            model_name,
            [
                {"inline_data": {"mime_type": mime_type, "data": b64_clean}},
                {"text": full_prompt},
            ],
        )

    async def generate_text(self, prompt: str) -> str:
        """텍스트 기반 AI 생성 (비동기 스레드 오프로드 + 가용 모델 자동 폴백)"""
        if not self.is_available:
            if not self.last_error:
                self.last_error = "GEMINI_API_KEY가 설정되지 않았습니다."
            return self._mock_text_response(prompt, self.last_error)

        self.last_error = None
        full_prompt = f"{self.system_prompt}\n\n{prompt}" if self.system_prompt else prompt
        last_exc: Optional[Exception] = None

        for model_name in self._candidate_models():
            try:
                text = await asyncio.to_thread(self._call_text_sync, model_name, full_prompt)
                if text:
                    if model_name != self.model:
                        logger.info(f"Gemini 모델 폴백 성공: {self.model} -> {model_name}")
                        self.model = model_name
                    return text
            except Exception as e:
                last_exc = e
                logger.warning(f"Gemini 모델({model_name}) 요청 실패, 다음 후보 시도: {_SECRET_SCRUB_RE.sub('[REDACTED_KEY]', str(e))}")
                # 인증 오류(401/403)는 다른 모델로 재시도해도 동일하므로 즉시 중단
                low = str(e).lower()
                if "api_key_invalid" in low or "permission_denied" in low or "unauthenticated" in low:
                    break
                continue

        self.last_error = (
            self._format_api_error(last_exc)
            if last_exc is not None
            else "Gemini API에서 빈 응답을 반환했습니다."
        )
        logger.error(f"모든 Gemini 텍스트 모델 요청 실패: {self.last_error}")
        return self._mock_text_response(prompt, self.last_error)

    async def generate_with_image(self, prompt: str, image_base64: str, mime_type: str = "image/jpeg") -> str:
        """이미지 + 텍스트 기반 AI 생성 (관상 분석, 스마트팜 진단 등)"""
        if not self.is_available:
            if not self.last_error:
                self.last_error = "GEMINI_API_KEY가 설정되지 않았습니다."
            return self._mock_image_response(self.last_error)

        self.last_error = None
        try:
            clean_b64, detected_mime = extract_base64_data(image_base64, default_mime=mime_type)
            full_prompt = f"{self.system_prompt}\n\n{prompt}" if self.system_prompt else prompt
            last_exc: Optional[Exception] = None

            for model_name in self._candidate_models():
                try:
                    text = await asyncio.to_thread(self._call_image_sync, model_name, full_prompt, clean_b64, detected_mime)
                    if text:
                        if model_name != self.model:
                            logger.info(f"Gemini 이미지 모델 폴백 성공: {self.model} -> {model_name}")
                            self.model = model_name
                        return text
                except Exception as e:
                    last_exc = e
                    logger.warning(f"Gemini 이미지 분석 ({model_name}) 실패, 다음 후보 시도: {_SECRET_SCRUB_RE.sub('[REDACTED_KEY]', str(e))}")
                    low = str(e).lower()
                    if "api_key_invalid" in low or "permission_denied" in low or "unauthenticated" in low:
                        break
                    continue

            self.last_error = (
                self._format_api_error(last_exc)
                if last_exc is not None
                else "Gemini API에서 빈 응답을 반환했습니다."
            )
            logger.error(f"모든 Gemini 이미지 모델 요청 실패: {self.last_error}")
            return self._mock_image_response(self.last_error)
        except Exception as e:
            self.last_error = self._format_api_error(e)
            logger.error(f"Gemini 이미지 분석 오류: {self.last_error}")
            return self._mock_image_response(self.last_error)

    async def generate_structured(
        self,
        prompt: str,
        schema: Optional[Dict[str, Any]] = None,
        fallback_data: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """구조화된 JSON 응답 생성 (데이터 분석 등)"""
        if not self.is_available:
            err = self.last_error or "GEMINI_API_KEY가 설정되지 않았습니다."
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": err}
            return {"mock": True, "is_mock": True, "error_message": err}

        json_prompt = f"{prompt}\n\n응답은 반드시 마크다운이나 부가 설명 없이 순수한 JSON 형식으로만 작성하세요."
        text = await self.generate_text(json_prompt)

        if self.last_error:
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": self.last_error}
            return {"raw": text, "mock": True, "is_mock": True, "error_message": self.last_error}

        try:
            clean = clean_json_markdown(text)
            parsed = json.loads(clean)
            if isinstance(parsed, dict):
                parsed.setdefault("is_mock", False)
            return parsed
        except Exception as e:
            err = f"Gemini 응답 JSON 파싱 실패: {e}"
            self.last_error = err
            logger.warning(f"JSON 파싱 실패 ({e}), fallback 또는 원본 반환")
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": err}
            return {"raw": text, "parse_error": True, "is_mock": True, "error_message": err}

    async def generate_structured_with_image(
        self,
        prompt: str,
        image_base64: str,
        mime_type: str = "image/jpeg",
        schema: Optional[Dict[str, Any]] = None,
        fallback_data: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """이미지 기반 구조화된 JSON 데이터 분석 및 생성 (관상, 얼굴분석, 작물진단 등)"""
        if not self.is_available:
            err = self.last_error or "GEMINI_API_KEY가 설정되지 않았습니다."
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": err}
            return json.loads(self._mock_image_response(err))

        b64_clean, detected_mime = extract_base64_data(image_base64, default_mime=mime_type)
        json_prompt = f"{prompt}\n\n응답은 반드시 마크다운(```json) 없이 순수한 JSON 형식으로만 작성하세요."
        raw_text = ""
        try:
            raw_text = await self.generate_with_image(json_prompt, b64_clean, mime_type=detected_mime)
            clean = clean_json_markdown(raw_text)
            parsed = json.loads(clean)
            if isinstance(parsed, dict) and parsed.get("mock") is True:
                err = self.last_error or parsed.get("message") or "Gemini API 호출에 실패했습니다."
                if fallback_data:
                    return {**fallback_data, "is_mock": True, "error_message": err}
                return {**parsed, "is_mock": True, "error_message": err}
            if isinstance(parsed, dict):
                parsed.setdefault("is_mock", False)
            return parsed
        except Exception as e:
            err = self.last_error or f"Gemini 응답 JSON 파싱 실패: {e}"
            logger.warning(f"Gemini 이미지 구조화 파싱 실패 ({e})")
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": err}
            return {"raw": raw_text, "parse_error": True, "is_mock": True, "error_message": err}

    def generate_with_image_sync(
        self,
        prompt: str,
        image_base64: str,
        mime_type: str = "image/jpeg",
        fallback_data: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        """동기 컨텍스트에서 안전하게 이미지 구조화 분석을 수행하는 헬퍼"""
        import concurrent.futures
        try:
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                loop = None

            if loop and loop.is_running():
                with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                    future = executor.submit(
                        asyncio.run,
                        self.generate_structured_with_image(prompt, image_base64, mime_type=mime_type, fallback_data=fallback_data)
                    )
                    return future.result()
            else:
                return asyncio.run(
                    self.generate_structured_with_image(prompt, image_base64, mime_type=mime_type, fallback_data=fallback_data)
                )
        except Exception as e:
            err = self._format_api_error(e)
            self.last_error = err
            logger.warning(f"generate_with_image_sync 실행 오류: {e}")
            if fallback_data:
                return {**fallback_data, "is_mock": True, "error_message": err}
            return {"mock": True, "is_mock": True, "error_message": err}

    # ─── Mock 응답 (API Key 없을 때 / 호출 실패 시) ───────────
    def _mock_text_response(self, prompt: str, reason: Optional[str] = None) -> str:
        detail = reason or "실제 운영 시 GEMINI_API_KEY를 설정하세요"
        return f"[Mock AI 응답] '{prompt[:30]}...' 에 대한 샘플 응답입니다. ({detail})"

    def _mock_image_response(self, reason: Optional[str] = None) -> str:
        return json.dumps({
            "mock": True,
            "is_mock": True,
            "message": reason or "이미지 분석 Mock 응답입니다. GEMINI_API_KEY를 설정하세요.",
            "error_message": reason or "GEMINI_API_KEY가 설정되지 않았습니다.",
        }, ensure_ascii=False)
