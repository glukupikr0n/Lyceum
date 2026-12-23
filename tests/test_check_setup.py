"""설정 점검 도구: 가짜 응답으로 좋은 설정과 위험한 설정을 구별하는지 본다."""
import base64
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from check_setup import checks, is_secret_key  # noqa: E402


def fake(external, anon_write=401):
    def request(method, path, key, body=None):
        if path == "/auth/v1/settings":
            return 200, {"external": external}
        if method == "POST":
            return anon_write, None
        if path.startswith("/rest/v1/reports"):
            return 401, None
        return 200, [{"id": 1}]
    return request


class CheckSetup(unittest.TestCase):
    def test_good_setup_passes(self):
        self.assertTrue(all(ok for ok, _, _ in checks(fake({"google": True, "email": False}), "anon", "service")))

    def test_email_login_and_open_writes_fail(self):
        failed = [what for ok, what, _ in checks(fake({"google": True, "email": True}, anon_write=201), "anon", "s") if not ok]
        self.assertEqual(failed, ["구글 외 로그인이 꺼짐", "로그인 없이 쓸 수 없음", "관리용 함수는 비공개"])

    def test_secret_key_in_the_public_slot_is_caught_and_never_sent(self):
        payload = base64.urlsafe_b64encode(json.dumps({"role": "service_role"}).encode()).decode().rstrip("=")
        self.assertTrue(is_secret_key(f"x.{payload}.y"))
        self.assertTrue(is_secret_key("sb_secret_abc"))
        self.assertFalse(is_secret_key("sb_publishable_abc"))
        results = checks(lambda *args: self.fail("must not send the key"), "sb_secret_abc", "")
        self.assertEqual([ok for ok, _, _ in results], [False])


if __name__ == "__main__":
    unittest.main()
