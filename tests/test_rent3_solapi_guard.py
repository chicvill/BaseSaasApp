"""Rent3 Solapi SMS 4중 안전장치(시크빌 main 전용 + PC/localhost 차단 + 가상번호 차단) 검증."""
from __future__ import annotations

import os
from unittest.mock import patch

from apps.rent_dist._rent3_core import franchise as fr


def test_solapi_blocked_on_windows_and_localhost():
    env = {
        "SOLAPI_API_KEY": "k",
        "SOLAPI_API_SECRET": "s",
        "SOLAPI_SENDER": "01055551234",
        "RENT3_SMS_ALLOW_LOCAL": "",
        "RENT3_SMS_ALLOWED_BRANCHES": "main",
    }
    with patch.dict(os.environ, env, clear=False):
        with patch.object(fr.os, "name", "nt"):
            ok, reason = fr.solapi_send_guard("01022223333", branch="main", host="rent3.chicvill.store")
            assert not ok and reason == "local_dev_blocked"

        with patch.object(fr.os, "name", "posix"):
            for h in ("localhost", "localhost:8080", "127.0.0.1:8080", "0.0.0.0", "::1"):
                ok, reason = fr.solapi_send_guard("01022223333", branch="main", host=h)
                assert not ok and reason == "local_dev_blocked", (h, ok, reason)


def test_solapi_only_main_allowed_by_default():
    env = {
        "SOLAPI_API_KEY": "k",
        "SOLAPI_API_SECRET": "s",
        "SOLAPI_SENDER": "01055551234",
        "RENT3_SMS_ALLOW_LOCAL": "",
        "RENT3_SMS_ALLOWED_BRANCHES": "main",
    }
    with patch.dict(os.environ, env, clear=False), patch.object(fr.os, "name", "posix"):
        # 시크빌(main)만 허용
        ok, reason = fr.solapi_send_guard("01022223333", branch="main", host="rent3.chicvill.store")
        assert ok and reason == "ok"

        # 시크테스트, 선호아트빌, 신원주택, 데모, 미지정 등 전체 차단
        for br in ("", "chictest", "sunho", "sinbi", "sinwon", "demo"):
            res = fr.send_rent3_sms("01022223333", "테스트", branch=br, host="rent3.chicvill.store")
            assert res["sent"] is False
            assert res["skipped"] is True
            assert res["reason"].startswith("branch_not_allowed:")


def test_solapi_virtual_phone_blocked_even_on_main():
    env = {
        "SOLAPI_API_KEY": "k",
        "SOLAPI_API_SECRET": "s",
        "SOLAPI_SENDER": "01055551234",
        "RENT3_SMS_ALLOW_LOCAL": "",
        "RENT3_SMS_ALLOWED_BRANCHES": "main",
    }
    with patch.dict(os.environ, env, clear=False), patch.object(fr.os, "name", "posix"):
        for ph in ("010-9900-1234", "01000001111", "010-1234-5678"):
            ok, reason = fr.solapi_send_guard(ph, branch="main", host="rent3.chicvill.store")
            assert not ok and reason == "virtual_phone_blocked", (ph, ok, reason)
