"""Ghi nhớ đăng nhập: phiên 'remember' giữ 30 ngày không hoạt động, phiên thường giữ 7 ngày."""
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import server as engine  # noqa: E402


class RememberSessionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.sessions_file = Path(self.tmp.name) / "sessions.json"
        patcher = patch.object(engine, "SESSIONS_FILE", self.sessions_file)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def age(self, token, seconds_idle):
        """Giả lập phiên không hoạt động trong `seconds_idle` giây."""
        key = engine._sid_key(token)
        data = engine._read_json(self.sessions_file, {})
        data[key]["last_seen"] = time.time() - seconds_idle
        engine._write_json(self.sessions_file, data)

    def test_normal_session_expires_after_7_days_idle(self):
        token = engine.create_session("khach")
        self.age(token, engine.SESSION_IDLE_SEC + 60)
        self.assertIsNone(engine.get_session(token))

    def test_remember_session_survives_7_days_idle(self):
        token = engine.create_session("khach", remember=True)
        self.age(token, engine.SESSION_IDLE_SEC + 3600)
        self.assertIsNotNone(engine.get_session(token))

    def test_remember_session_expires_after_30_days_idle(self):
        token = engine.create_session("khach", remember=True)
        self.age(token, engine.SESSION_REMEMBER_SEC + 60)
        self.assertIsNone(engine.get_session(token))

    def test_remember_flag_is_stored(self):
        token = engine.create_session("khach", remember=True)
        _, sess = engine.get_session(token)
        self.assertTrue(sess["remember"])

    def test_default_is_not_remember(self):
        token = engine.create_session("khach")
        _, sess = engine.get_session(token)
        self.assertFalse(sess["remember"])

    def test_cookie_max_age_follows_remember(self):
        handler = engine.ApprovalHandler.__new__(engine.ApprovalHandler)
        handler.headers = {}
        self.assertIn(f"Max-Age={engine.SESSION_IDLE_SEC}", handler.make_cookie("t"))
        self.assertIn(f"Max-Age={engine.SESSION_REMEMBER_SEC}", handler.make_cookie("t", remember=True))


if __name__ == "__main__":
    unittest.main()
