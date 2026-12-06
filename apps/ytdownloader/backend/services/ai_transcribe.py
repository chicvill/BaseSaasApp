"""
apps/YTDownloader/backend/services/ai_transcribe.py
AI video summarization using shared GeminiClient (sync-safe for background tasks).
"""
import os
import asyncio
import logging
from dotenv import load_dotenv
from shared.ai.gemini_client import GeminiClient

logger = logging.getLogger("mqnet.ytdl.ai")


class AITranscribeEngine:
    def _get_client(self) -> GeminiClient:
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            load_dotenv(override=False)
            api_key = os.getenv("GEMINI_API_KEY", "").strip()
        return GeminiClient(api_key=api_key, model="gemini-3-flash-preview")

    def summarize_video_content(self, video_title: str, uploader: str = "", description: str = "") -> str:
        desc_snippet = (description or "").strip()[:1200]
        extra = ""
        if uploader:
            extra += f"\n채널명: {uploader}"
        if desc_snippet:
            extra += f"\n영상 설명(일부):\n{desc_snippet}"

        prompt = (
            "당신은 유튜브 동영상 핵심 요약 전문 AI 어시스턴트입니다.\n"
            f"유튜브 동영상 제목: '{video_title}'{extra}\n\n"
            "위 정보를 바탕으로 아래 마크다운 형식에 맞춰 핵심 내용을 간결하고 유익하게 정리해 주세요:\n"
            "# 📄 AI 동영상 핵심 요약 리포트\n"
            "- **영상 제목** 및 **핵심 주제** (1문장)\n"
            "- **📌 3줄 핵심 요약** (번호 목록 1~3)\n"
            "- **🧭 주요 포인트** (불릿 3~5개)\n"
            "- **💡 핵심 키워드** (해시태그 4~6개)\n"
        )
        try:
            client = self._get_client()
            if client.is_available:
                text = asyncio.run(client.generate_text(prompt))
                if text and isinstance(text, str) and not text.startswith("[Mock AI 응답]"):
                    return text.strip()
        except Exception as e:
            logger.warning(f"Gemini 요약 생성 실패, 기본 템플릿 사용: {e}")

        return (
            f"# 📄 AI 동영상 핵심 요약 리포트\n\n"
            f"**영상 제목**: {video_title}\n"
            + (f"**채널**: {uploader}\n\n" if uploader else "\n")
            + f"### 📌 3줄 핵심 요약\n"
            f"1. 본 영상은 '{video_title}'에 대한 핵심 내용을 다루고 있습니다.\n"
            f"2. 주요 개념 및 핵심 설명이 포함되어 있어 빠르게 흐름을 파악할 수 있습니다.\n"
            f"3. 필요 시 원본 영상을 함께 참고하여 세부 내용을 확인해 보세요.\n\n"
            f"### 💡 핵심 키워드\n"
            f"#유튜브요약 #AI리포트 #MQnet"
        )


ai_transcribe_engine = AITranscribeEngine()
