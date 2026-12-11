"""Create only the CRM Forum posts for a newly saved Brand; never delete anything."""
import ast
import hashlib
import json
import os
import re
import sqlite3
import urllib.error
import urllib.request
import uuid
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

# Từ 11/12/2026: mỗi Brand = 1 bài trong Forum hồ sơ + 1 bài trong Forum thư viện ảnh (không tạo danh mục/kênh mới).
FORUMS = {"profile": "📇・ho-so-khach-hang", "images": "🖼️・thu-vien-anh"}


def post_title(category_name):
    code, _, brand = category_name.partition(" - CRM - ")
    return (code + " - " + brand)[:100] if brand else category_name[:100]


def legacy_name(title):
    match = re.match(r"^(\d{2,3}[A-Z]|0[A-Z]) - (.+)$", title)
    return match.group(1) + " - CRM - " + match.group(2) if match else title


class RemoteFailure(Exception):
    def __init__(self, message, uncertain=False):
        super().__init__(message)
        self.uncertain = uncertain


def discord_settings(brain):
    guild = os.environ.get("DISCORD_CRM_GUILD_ID", "")
    if not guild:
        config = Path(brain) / "Javis/scripts/sync_crm_discord.py"
        if not config.is_file():
            raise ValueError("Chưa có cấu hình Discord CRM của hệ thống.")
        for node in ast.parse(config.read_text(encoding="utf-8-sig")).body:
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "GUILD_ID" for t in node.targets):
                guild = ast.literal_eval(node.value)
    token = os.environ.get("DISCORD_BOT_TOKEN", "").strip()
    if not token:
        source = Path.home() / ".claude/channels/discord/.env"
        if source.is_file():
            for line in source.read_text(encoding="utf-8-sig").splitlines():
                if line.startswith("DISCORD_BOT_TOKEN="):
                    token = line.split("=", 1)[1].strip().strip("\"'")
    if not isinstance(guild, str) or not re.fullmatch(r"\d{16,22}", guild) or not token:
        raise ValueError("Chưa cấu hình đủ bot hoặc máy chủ Discord CRM.")
    return guild, token


def rest_client(token):
    def request(method, path, payload=None):
        body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
        req = urllib.request.Request("https://discord.com/api/v10" + path, data=body, method=method,
                                     headers={"Authorization": "Bot " + token, "Content-Type": "application/json", "User-Agent": "PKD-Studio-CRM/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                raw = response.read(1024 * 1024 + 1)
                if len(raw) > 1024 * 1024:
                    raise RemoteFailure("Phản hồi Discord quá lớn; cần kiểm tra lại.", method == "POST")
                return json.loads(raw)
        except urllib.error.HTTPError as error:
            if error.code >= 500:
                raise RemoteFailure("Discord chưa xác nhận thao tác. Bấm kiểm tra để đối chiếu trước khi thử lại.", method == "POST") from None
            raise RemoteFailure("Discord từ chối yêu cầu (HTTP " + str(error.code) + "). Kiểm tra quyền bot hoặc giới hạn yêu cầu.") from None
        except (OSError, ValueError):
            raise RemoteFailure("Mất kết nối Discord; chưa xác nhận kết quả. Bấm kiểm tra để đối chiếu.", method == "POST") from None
    return request


def new_category_name(existing_names, brand_type, brand_name, year):
    clean = re.sub(r"[\x00-\x1f\x7f]", " ", brand_name).strip()
    if not clean:
        raise ValueError("Thiếu tên thương hiệu để tạo kênh.")
    if brand_type == "internal":
        used = [ord(m.group(1)) - ord("A") for name in existing_names if (m := re.match(r"^0([A-Z]) - CRM - ", name))]
        index = max(used, default=-1) + 1
        if index > 25:
            raise ValueError("Đã hết mã Brand nội bộ tự động; cần chọn quy ước tiếp theo.")
        prefix = "0" + chr(ord("A") + index)
    else:
        if not 2026 <= year <= 2051:
            raise ValueError("Năm tạo Brand nằm ngoài quy ước mã CRM hiện có.")
        code = chr(ord("A") + year - 2026)
        used = [int(m.group(1)) for name in existing_names if (m := re.match(r"^(\d{2,3})" + code + r" - CRM - ", name))]
        prefix = str(max(used, default=0) + 1).zfill(2) + code
    return (prefix + " - CRM - " + clean)[:100]


def provision_brand(engine, db_path, request, authorize, customer_for, active_profile, transport=None, guild_id=None):
    with closing(sqlite3.connect(db_path, timeout=5)) as db:
        db.row_factory = sqlite3.Row
        actor = authorize(db, request)
        customer = customer_for(db, actor, request.get("customerId"))
        revision, profile = active_profile(db, customer["id"])
        if revision is None or not profile or not profile.get("brandName"):
            raise ValueError("Cần lưu Brand Kit cơ bản trước khi tạo kênh.")
        state = db.execute("SELECT * FROM studio_discord WHERE customer_id=?", (customer["id"],)).fetchone()
        if not state:
            raise ValueError("Brand này không có yêu cầu khởi tạo Discord từ biểu mẫu.")
        now = datetime.now(timezone.utc)
        if state["status"] == "ready" or state["lease_until"] > now.isoformat():
            return {"ok": True, "status": state["status"]}
        attempt = str(uuid.uuid4())
        with db:
            claimed = db.execute("UPDATE studio_discord SET status='running',attempt_id=?,lease_until=?,updated_at=? WHERE customer_id=? AND lease_until<=?",
                                 (attempt, (now + timedelta(minutes=2)).isoformat(), now.isoformat(), customer["id"], now.isoformat())).rowcount
        if not claimed:
            return {"ok": True, "status": "running"}

        def check_current_access():
            current_actor = authorize(db, request)
            customer_for(db, current_actor, customer["id"])

        def update(**values):
            check_current_access()
            values["updated_at"] = datetime.now(timezone.utc).isoformat()
            with db:
                changed = db.execute("UPDATE studio_discord SET " + ",".join(key + "=?" for key in values) + " WHERE customer_id=? AND attempt_id=?",
                                     (*values.values(), customer["id"], attempt)).rowcount
            if not changed:
                raise ValueError("Lượt khởi tạo đã thay đổi; cần kiểm tra trạng thái mới.")

        pending = state["pending_name"]
        try:
            if transport is None:
                guild_id, token = discord_settings(engine.BRAIN_ROOT)
                transport = rest_client(token)
            if not guild_id or not re.fullmatch(r"\d{16,22}", guild_id):
                raise ValueError("Máy chủ Discord không hợp lệ.")
            remote = transport("GET", "/guilds/" + guild_id + "/channels")
            if not isinstance(remote, list) or len(remote) > 500:
                raise ValueError("Danh sách kênh Discord không hợp lệ.")
            forums = {key: [c for c in remote if c.get("type") == 15 and c.get("name") == name] for key, name in FORUMS.items()}
            if any(len(found) != 1 for found in forums.values()):
                raise ValueError("Chưa có đủ 2 Forum CRM (hồ sơ, thư viện ảnh); chạy sync_crm_discord.py --forum-now trước.")
            threads = transport("GET", "/guilds/" + guild_id + "/threads/active").get("threads", [])
            for forum in forums.values():
                archived = transport("GET", "/channels/" + forum[0]["id"] + "/threads/archived/public?limit=100")
                threads += archived.get("threads", []) if isinstance(archived, dict) else []
            known = [c["name"] for c in remote if c.get("type") == 4] + [legacy_name(t.get("name", "")) for t in threads]
            channel_ids = json.loads(state["channels"])
            name = state["category_name"]
            if not name:
                db.execute("BEGIN IMMEDIATE")
                try:
                    reserved = [r[0] for r in db.execute("SELECT category_name FROM studio_discord WHERE category_name<>''")]
                    same = sorted({n for n in known if n.partition(" - CRM - ")[2].casefold() == profile["brandName"].strip().casefold()})
                    name = same[0] if len(same) == 1 else new_category_name(known + reserved, profile.get("brandType"), profile["brandName"], now.year)
                    db.execute("UPDATE studio_discord SET category_name=? WHERE customer_id=? AND attempt_id=?", (name, customer["id"], attempt))
                    db.commit()
                except Exception:
                    db.rollback()
                    raise
            title = post_title(name)
            update(category_name=name)
            for key, forum in forums.items():
                forum = forum[0]
                matches = [t for t in threads if t.get("parent_id") == forum["id"] and t.get("name") == title]
                if len(matches) > 1:
                    raise ValueError("Có bài Forum trùng tên Brand; cần kiểm tra thủ công.")
                if matches:
                    channel_ids[key] = matches[0]["id"]
                    if pending == key:
                        pending = ""
                elif pending == key:
                    raise RemoteFailure("Chưa tìm thấy bài Forum sau lượt chưa rõ kết quả. Giữ nguyên yêu cầu, không tự tạo lại.", True)
                elif key in channel_ids:
                    raise ValueError("Bài Forum đã ghi nhận không còn. Cần kiểm tra trước khi tạo lại.")
                else:
                    pending = key
                    update(pending_name=key, uncertain=1)
                    check_current_access()
                    intro = ("# 📌 " if key == "profile" else "# 🖼️ Thư viện ảnh\n**") + profile["brandName"][:180] + ("" if key == "profile" else "**")
                    intro += "\nBrand mới từ Dashboard. Bot sẽ bổ sung hồ sơ/ảnh ở đợt 18:00."
                    tags = [t["id"] for t in forum.get("available_tags", []) if t.get("name") == ("Nội bộ" if profile.get("brandType") == "internal" else "Khách hàng")]
                    thread = transport("POST", "/channels/" + forum["id"] + "/threads", {"name": title, "auto_archive_duration": 10080, "applied_tags": tags,
                                                                                          "message": {"content": intro, "allowed_mentions": {"parse": []}, "flags": 4096}})
                    if not isinstance(thread, dict) or not re.fullmatch(r"\d{16,22}", str(thread.get("id", ""))):
                        raise RemoteFailure("Discord chưa xác nhận mã bài Forum.", True)
                    channel_ids[key] = thread["id"]
                    pending = ""
                update(channels=json.dumps(channel_ids, ensure_ascii=False), pending_name=pending, uncertain=int(bool(pending)))
            update(category_id=channel_ids.get("profile", ""))
            update(status="ready", lease_until="", error="", pending_name="", uncertain=0)
            return {"ok": True, "status": "ready"}
        except (RemoteFailure, ValueError) as error:
            uncertain = bool(pending) and (state["uncertain"] or isinstance(error, RemoteFailure) and error.uncertain)
            update(status="unknown" if uncertain else "failed", lease_until="", error=str(error)[:700], pending_name=pending if uncertain else "", uncertain=int(uncertain))
            return {"ok": True, "status": "unknown" if uncertain else "failed"}
