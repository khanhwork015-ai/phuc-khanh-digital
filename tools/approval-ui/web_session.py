"""Verify the same persisted PIN window used by the web API guards."""
from datetime import datetime, timezone
import re
import sqlite3


def require_verified_pin(db, session_id):
    try:
        try:
            row = db.execute('SELECT s.expires_at,s.pin_verified_until,u.pin_enabled FROM sessions s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=?', (session_id,)).fetchone()
            pin_enabled = row[2] if row else None
        except sqlite3.OperationalError as exc:
            if 'pin_enabled' not in str(exc):
                raise
            # Cơ sở dữ liệu cũ chưa có cột pin_enabled: PIN luôn bật.
            row = db.execute('SELECT expires_at,pin_verified_until FROM sessions WHERE id=?', (session_id,)).fetchone()
            pin_enabled = None
    except sqlite3.Error as exc:
        raise PermissionError('Phiên web chưa có xác minh PIN hợp lệ. Mở khóa lại trên trang duyệt.') from exc
    if not row:
        raise PermissionError('Phiên web đã hết hạn.')
    if pin_enabled == 0:
        # Admin đã tắt PIN cho tài khoản này: khớp với web (auth.ts coi là đã xác nhận suốt phiên).
        # Vẫn kiểm hạn phiên ở bước tra người dùng của nơi gọi.
        return
    values = tuple(row)[:2]
    try:
        if not all(isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z', value) for value in values):
            raise ValueError('Noncanonical verification window')
        expiry, verified = (datetime.fromisoformat(value.replace('Z', '+00:00')) for value in values)
        now = datetime.now(timezone.utc)
        if not now < verified <= expiry:
            raise ValueError('Expired verification window')
    except (ValueError, TypeError) as exc:
        raise PermissionError('Mã PIN chưa được xác minh hoặc đã hết hạn. Mở khóa lại trên trang duyệt.') from exc
