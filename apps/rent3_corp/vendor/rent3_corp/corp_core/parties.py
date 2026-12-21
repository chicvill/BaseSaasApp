"""사업자등록번호·법인등록번호 형식 검증 (체크섬). 외부 의존 없음."""
import re

_BIZ_WEIGHTS = (1, 3, 7, 1, 3, 7, 1, 3, 5)


def _digits(value: str) -> str:
    return re.sub(r"[\s-]", "", value or "")


def is_valid_business_number(value: str) -> bool:
    """사업자등록번호(10자리) 체크섬 검사. 존재 여부는 확인하지 않는다."""
    d = _digits(value)
    if not re.fullmatch(r"\d{10}", d):
        return False
    nums = [int(c) for c in d]
    total = sum(n * w for n, w in zip(nums[:9], _BIZ_WEIGHTS))
    total += (nums[8] * 5) // 10
    return (10 - total % 10) % 10 == nums[9]


def is_valid_corporate_number(value: str) -> bool:
    """법인등록번호(13자리) 체크섬 검사. 존재 여부는 확인하지 않는다."""
    d = _digits(value)
    if not re.fullmatch(r"\d{13}", d):
        return False
    nums = [int(c) for c in d]
    total = sum(n * (1 if i % 2 == 0 else 2) for i, n in enumerate(nums[:12]))
    return (10 - total % 10) % 10 == nums[12]


def make_fake_business_number(prefix9: str) -> str:
    """샘플 데이터용: 9자리 앞부분에서 체크섬이 맞는 가짜 사업자번호를 만든다."""
    d = _digits(prefix9)
    assert re.fullmatch(r"\d{9}", d), "9자리 숫자가 필요합니다"
    nums = [int(c) for c in d]
    total = sum(n * w for n, w in zip(nums, _BIZ_WEIGHTS)) + (nums[8] * 5) // 10
    return d + str((10 - total % 10) % 10)


def make_fake_corporate_number(prefix12: str) -> str:
    d = _digits(prefix12)
    assert re.fullmatch(r"\d{12}", d), "12자리 숫자가 필요합니다"
    total = sum(int(c) * (1 if i % 2 == 0 else 2) for i, c in enumerate(d))
    return d + str((10 - total % 10) % 10)
