import sqlite3
import unittest

from web_session import require_verified_pin

FUTURE = '2098-01-01T00:00:00.000Z'
PAST = '2000-01-01T00:00:00.000Z'


class RequireVerifiedPinTest(unittest.TestCase):
    def db(self, pin_enabled, verified, with_column=True):
        db = sqlite3.connect(':memory:')
        db.executescript('CREATE TABLE users(id TEXT,pin_enabled INTEGER DEFAULT 1)' if with_column else 'CREATE TABLE users(id TEXT)')
        db.execute('CREATE TABLE sessions(id TEXT,user_id TEXT,expires_at TEXT,pin_verified_until TEXT)')
        db.execute('INSERT INTO users(id,pin_enabled) VALUES(?,?)' if with_column else 'INSERT INTO users(id) VALUES(?)',
                   ('u', pin_enabled) if with_column else ('u',))
        db.execute('INSERT INTO sessions VALUES(?,?,?,?)', ('s', 'u', FUTURE, verified))
        return db

    def test_pin_off_passes_without_verification(self):
        require_verified_pin(self.db(0, None), 's')

    def test_pin_on_without_verification_is_blocked(self):
        with self.assertRaises(PermissionError):
            require_verified_pin(self.db(1, None), 's')

    def test_pin_on_expired_is_blocked(self):
        with self.assertRaises(PermissionError):
            require_verified_pin(self.db(1, PAST), 's')

    def test_pin_on_verified_passes(self):
        require_verified_pin(self.db(1, FUTURE), 's')

    def test_old_schema_without_column_still_requires_pin(self):
        with self.assertRaises(PermissionError):
            require_verified_pin(self.db(1, None, with_column=False), 's')
        require_verified_pin(self.db(1, FUTURE, with_column=False), 's')

    def test_missing_session_is_blocked(self):
        with self.assertRaises(PermissionError):
            require_verified_pin(self.db(0, None), 'other')


if __name__ == '__main__':
    unittest.main()
