"""Create only the CRM scaffold for a newly saved Brand; never send or delete messages."""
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

CHANNEL_NAMES = ("🎨・brand-kit", "🖼️・hinh-anh", "📝・note", "📂・tai-lieu", "✍️・giong-van", "🧠・gop-y-khach-hang", "📢・bai-da-dang")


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
            categories = [c for c in remote if c.get("type") == 4]
            configured_template = os.environ.get("DISCORD_CRM_TEMPLATE_CATEGORY_ID", "")
            templates = [c for c in categories if c.get("id") == configured_template] if configured_template else [c for c in categories if c.get("name") == "0A - CRM - Phúc Khánh Digital"]
            if len(templates) != 1:
                raise ValueError("Chưa xác định được danh mục CRM mẫu của Phúc Khánh Digital.")
            matches = [c for c in categories if c.get("id") == state["category_id"]] if state["category_id"] else [c for c in categories if c.get("name") == state["category_name"]] if state["category_name"] else [c for c in categories if c.get("name", "").partition(" - CRM - ")[2].casefold() == profile["brandName"].strip().casefold()]
            if len(matches) > 1:
                raise ValueError("Có nhiều danh mục trùng thương hiệu; cần kiểm tra trước khi khởi tạo.")
            category = matches[0] if matches else None
            if category and db.execute("SELECT 1 FROM studio_discord WHERE category_id=? AND customer_id<>?", (category["id"], customer["id"])).fetchone():
                raise ValueError("Danh mục Discord đã thuộc một hồ sơ thương hiệu khác; cần kiểm tra lại.")
            if not category:
                if pending or state["category_id"]:
                    raise RemoteFailure("Chưa tìm thấy danh mục sau lượt chưa rõ kết quả. Giữ nguyên yêu cầu để đối chiếu, không tự tạo lại.", True)
                db.execute("BEGIN IMMEDIATE")
                try:
                    reserved = [r[0] for r in db.execute("SELECT category_name FROM studio_discord WHERE category_name<>''")]
                    name = state["category_name"] or new_category_name([c["name"] for c in categories] + reserved, profile.get("brandType"), profile["brandName"], now.year)
                    db.execute("UPDATE studio_discord SET category_name=?,pending_name='category',uncertain=1 WHERE customer_id=? AND attempt_id=?", (name, customer["id"], attempt))
                    db.commit()
                except Exception:
                    db.rollback()
                    raise
                pending = "category"
                check_current_access()
                category = transport("POST", "/guilds/" + guild_id + "/channels", {"name": name, "type": 4, "permission_overwrites": templates[0].get("permission_overwrites", [])})
                if not isinstance(category, dict) or category.get("type") != 4 or not re.fullmatch(r"\d{16,22}", str(category.get("id", ""))):
                    raise RemoteFailure("Discord chưa xác nhận mã danh mục.", True)
            pending = "" if pending == "category" else pending
            update(category_id=category["id"], category_name=category["name"], pending_name=pending, uncertain=int(bool(pending)))
            channel_ids = json.loads(state["channels"])
            for name in CHANNEL_NAMES:
                matches = [c for c in remote if c.get("parent_id") == category["id"] and c.get("name") == name and c.get("type") == 0]
                if len(matches) > 1:
                    raise ValueError("Có kênh trùng trong danh mục; cần kiểm tra thủ công.")
                if matches:
                    channel_ids[name] = matches[0]["id"]
                    if pending == name:
                        pending = ""
                elif pending == name:
                    raise RemoteFailure("Chưa tìm thấy kênh sau lượt chưa rõ kết quả. Giữ nguyên yêu cầu, không tự tạo lại.", True)
                elif name in channel_ids:
                    raise ValueError("Kênh đã ghi nhận không còn trong danh mục. Cần kiểm tra trước khi tạo lại.")
                else:
                    pending = name
                    update(pending_name=name, uncertain=1)
                    marker = hashlib.sha256(customer["id"].encode()).hexdigest()[:20]
                    channel = transport("POST", "/guilds/" + guild_id + "/channels", {"name": name, "type": 0, "parent_id": category["id"], "topic": "CRM · " + profile["brandName"][:180] + " | pkd-studio:" + marker, "permission_overwrites": category.get("permission_overwrites", [])})
                    if not isinstance(channel, dict) or channel.get("parent_id") != category["id"] or not re.fullmatch(r"\d{16,22}", str(channel.get("id", ""))):
                        raise RemoteFailure("Discord chưa xác nhận mã kênh.", True)
                    channel_ids[name] = channel["id"]
                    pending = ""
                update(channels=json.dumps(channel_ids, ensure_ascii=False), pending_name=pending, uncertain=int(bool(pending)))
            update(status="ready", lease_until="", error="", pending_name="", uncertain=0)
            return {"ok": True, "status": "ready"}
        except (RemoteFailure, ValueError) as error:
            uncertain = bool(pending) and (state["uncertain"] or isinstance(error, RemoteFailure) and error.uncertain)
            update(status="unknown" if uncertain else "failed", lease_until="", error=str(error)[:700], pending_name=pending if uncertain else "", uncertain=int(uncertain))
            return {"ok": True, "status": "unknown" if uncertain else "failed"}
