"""config/tax_rules.json 에서 날짜 기준 규칙 값을 꺼낸다. 값은 코드에 박지 않고 항상 여기서 읽는다."""
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_PATH = Path(__file__).resolve().parents[1] / "config" / "tax_rules.json"


def load_rules(path: Optional[Path] = None) -> List[Dict[str, Any]]:
    return json.loads(Path(path or DEFAULT_PATH).read_text(encoding="utf-8"))["rules"]


def rule(rules: List[Dict[str, Any]], key: str, on: str) -> Dict[str, Any]:
    """on(YYYY-MM-DD)에 유효한 규칙. 없으면 KeyError — 값을 추측하지 않는다."""
    for r in rules:
        if r["key"] == key and r["from"] <= on and (r["to"] is None or on <= r["to"]):
            return r
    raise KeyError(f"{on} 에 유효한 세무 규칙 '{key}' 가 없습니다. config/tax_rules.json 을 확인하세요.")


def value(rules: List[Dict[str, Any]], key: str, on: str) -> Any:
    return rule(rules, key, on)["value"]


def unreviewed(rules: List[Dict[str, Any]], keys: List[str], on: str) -> List[str]:
    """사용한 규칙 중 아직 검토되지 않은(needs_review) 것의 키. 결과물에 '미검토 가정 사용' 표시를 붙이는 데 쓴다."""
    return [k for k in keys if rule(rules, k, on)["needs_review"]]
