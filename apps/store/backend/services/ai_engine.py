import logging
from apps.store.backend.config import settings
from shared.ai.gemini_client import DEFAULT_MODEL, GeminiClient, resolve_gemini_api_key

logger = logging.getLogger("ai_engine")


class StoreAIEngine:
    def __init__(self, api_key: str = ""):
        self.api_key = resolve_gemini_api_key(api_key or settings.GEMINI_API_KEY)
        self.client = GeminiClient(api_key=self.api_key, model=DEFAULT_MODEL)

    async def analyze_situation_room(self, sales_today: float, order_count: int, low_stock_items: list) -> str:
        """Generates real-time AI Situation Room operational insights."""
        if not self.client.is_available:
            stock_str = ", ".join(low_stock_items) if low_stock_items else "없음"
            return (
                f"[상황실 분석 요약]\n"
                f"- 오늘 총 매출: {sales_today:,.0f}원 ({order_count}건 주문 완료)\n"
                f"- 재고 부족 품목: {stock_str}\n"
                f"- AI 상태 진단: 매장 운영 상태가 양호하며 재고 수급을 점검하세요."
            )

        prompt = (
            f"당신은 매장 종합 상황실(Situation Room) AI 분석관입니다.\n"
            f"오늘 매출: {sales_today}원, 주문 수: {order_count}건, 부족 재고: {low_stock_items}\n"
            f"매장 운영 이상 징후 및 피크 타임 대비 조언을 3문장 이내로 분석해주세요."
        )
        try:
            text = await self.client.generate_text(prompt)
            if text and not text.startswith("[Mock AI 응답]"):
                return text
            if self.client.last_error:
                return f"상황실 분석 중 오류 발생: {self.client.last_error}"
            return text
        except Exception as e:
            return f"상황실 분석 중 오류 발생: {str(e)}"


store_ai_engine = StoreAIEngine()
