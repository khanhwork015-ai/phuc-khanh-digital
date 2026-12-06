"""Verify the same persisted PIN window used by the web API guards."""
from datetime import datetime, timezone
import re
import sqlite3


def require_verified_pin(db, session_id):
    try:
        row = db.execute('SELECT expires_at,pin_verified_until FROM sessions WHERE id=?', (session_id,)).fetchone()
    except sqlite3.Error as exc:
        raise PermissionError('Phiên web chưa có xác minh PIN hợp lệ. Mở khóa lại trên trang duyệt.') from exc
    if not row:
        raise PermissionError('Phiên web đã hết hạn.')
    values = tuple(row)
    try:
        if not all(isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z', value) for value in values):
            raise ValueError('Noncanonical verification window')
        expiry, verified = (datetime.fromisoformat(value.replace('Z', '+00:00')) for value in values)
        now = datetime.now(timezone.utc)
        if not now < verified <= expiry:
            raise ValueError('Expired verification window')
    except (ValueError, TypeError) as exc:
        raise PermissionError('Mã PIN chưa được xác minh hoặc đã hết hạn. Mở khóa lại trên trang duyệt.') from exc
