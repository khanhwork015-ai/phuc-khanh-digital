"""Recall through Javis's authenticated MCP hub, then reuse the revision workflow."""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def hub_token(engine: Any) -> str:
    token = os.environ.get("JAVIS_HUB_TOKEN", "").strip()
    if token:
        return token
    explicit = os.environ.get("JAVIS_HUB_TOKEN_FILE", "").strip()
    state = os.environ.get("JAVIS_STATE_DIR", "").strip()
    candidates = [Path(explicit)] if explicit else []
    if state:
        candidates.append(Path(state) / ".hub_token")
    for parent in [engine.BRAIN_ROOT, *engine.BRAIN_ROOT.parents]:
        candidates.append(parent / "server" / ".hub_token")
    for candidate in candidates:
        if candidate.is_file():
            token = candidate.read_text(encoding="utf-8").strip()
            if token:
                return token
    raise ValueError("Chưa cấu hình kết nối thu hồi với Javis (JAVIS_HUB_TOKEN_FILE). Bài chưa được gỡ.")


def remove_facebook_post(engine: Any, post_id: str, page_id: str) -> None:
    reminder_url = urllib.parse.urlsplit(engine.JAVIS_REMINDERS_URL)
    url = os.environ.get("JAVIS_HUB_URL", "").strip() or urllib.parse.urlunsplit(
        (reminder_url.scheme, reminder_url.netloc, "/hub/mcp", "", ""))
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https") or parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Kết nối Javis thu hồi phải dùng địa chỉ loopback trên máy chủ.")
    token = hub_token(engine)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def rpc(method: str, params: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(url, method="POST",
            data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode("utf-8"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                     "X-Javis-Mode": "full", "X-Javis-Vault": str(engine.BRAIN_ROOT),
                     "X-Javis-Tool-Allowlist": json.dumps(["fb_page_delete", "javis_run_tool"])})
        try:
            with opener.open(request, timeout=45) as response:
                data = json.load(response)
        except Exception:
            raise ValueError("Không nhận được xác nhận từ Javis. Kiểm tra kết nối và bài trên Fanpage trước khi thử lại.") from None
        if not isinstance(data, dict) or data.get("error") or not isinstance(data.get("result"), dict):
            raise ValueError("Javis không chấp nhận yêu cầu thu hồi. Bài chưa được chuyển sang sửa.")
        return data["result"]

    tools = rpc("tools/list", {}).get("tools", [])
    names = {tool.get("name") for tool in tools if isinstance(tool, dict)}
    args = {"post_id": post_id, "page_id": page_id}
    if "fb_page_delete" in names:
        params = {"name": "fb_page_delete", "arguments": args}
    elif "javis_run_tool" in names:
        params = {"name": "javis_run_tool", "arguments": {"name": "fb_page_delete", "args": args}}
    else:
        raise ValueError("Kết nối Javis chưa cho phép fb_page_delete. Bài chưa được gỡ.")
    result = rpc("tools/call", params)
    if not result.get("isError"):
        for block in result.get("content", []):
            if block.get("type") != "text":
                continue
            try:
                data, _ = json.JSONDecoder().raw_decode(block.get("text", "").lstrip())
            except (ValueError, TypeError):
                continue
            if isinstance(data, dict) and data.get("ok") is True and data.get("post_id") == post_id:
                return
    raise ValueError("Facebook chưa xác nhận gỡ đúng bài. Bài vẫn ở Đã đăng để kiểm tra, chưa chuyển sang sửa.")


def recall_post(engine: Any, rel_file: str, actor_role: str, actor: str, reason: str) -> dict[str, Any]:
    if actor_role != "admin":
        raise PermissionError("Chỉ Admin mới được thu hồi bài.")
    reason = reason.strip()
    if not 3 <= len(reason) <= 1500:
        raise ValueError("Vui lòng nhập lý do thu hồi từ 3 đến 1500 ký tự.")
    with engine.publishing_lock():
        target = engine.resolve_post_file(rel_file)
        if target is None:
            raise ValueError("Không tìm thấy bài viết hoặc đường dẫn không hợp lệ.")
        meta, body = engine.parse_frontmatter(target.read_text(encoding="utf-8"))
        if engine.normalize_status(str(meta.get("status") or "")) != engine.STATUS_DA_DANG:
            raise PermissionError("Chỉ được thu hồi bài đang Đã đăng. Tải lại để xem trạng thái mới.")
        post_id = str(meta.get("post_id") or "").strip()
        page_id = str(engine.get_page_info(target.parent.parent).get("page_id") or "").strip()
        if not post_id or not page_id or ("_" in post_id and post_id.split("_", 1)[0] != page_id):
            raise ValueError("Thiếu hoặc không khớp Post ID / Fanpage. Bài chưa được gỡ.")
        # A persisted receipt allows recovery after local finalization fails, without deleting on Facebook twice.
        if str(meta.get("recall_removed_post_id") or "") != post_id:
            remove_facebook_post(engine, post_id, page_id)
            meta["recall_removed_post_id"] = post_id
            meta["recalled_at"] = engine.now_str()
            meta["recalled_by"] = actor
            meta["recall_reason"] = reason
            engine.write_post(target, meta, body)
        reason = str(meta.get("recall_reason") or reason)
        meta["last_published_at"] = meta.get("published_at") or meta.get("last_published_at") or ""
        meta.update(publishing_started_at="", publish_uncertain="", approval_digest="", status=engine.STATUS_SUA_LAI, feedback=reason, reviewed_at=engine.now_str(),
                    edit_requested_by=actor, edit_requested_by_role="admin", post_id="", published_at="",
                    publish_job_id="", publish_token="", publish_at="", scheduled_at="", schedule_error="",
                    admin_approved_at="", admin_approved_by="", customer_approved_at="", customer_approved_by="")
        body = engine.append_feedback_section(body, f"[{engine.now_str()}] [Thu hồi bởi Admin {actor}] Post {post_id}: {reason}")
        engine.write_post(target, meta, body)
        engine.audit(actor, "recall_post", f"{rel_file} post {post_id}: {reason}")
        try:
            revision = engine.queue_revision(target, reason, {"username": actor, "display_name": actor, "role": "admin"})
        except Exception:
            revision = {"ok": False}
        if not revision.get("ok"):
            meta["schedule_error"] = "Đã gỡ khỏi Facebook và lưu lý do, nhưng chưa giao được việc sửa cho Javis."
            engine.write_post(target, meta, body)
    try:
        engine.sync_pending_queue_file()
    except Exception:
        pass
    return {"ok": True, "message": (
        "Đã gỡ bài trên Fanpage và chuyển sang Sửa lại. Sửa xong bài sẽ về Chờ duyệt để Admin duyệt lại."
        if revision.get("ok") else meta["schedule_error"])}


def main() -> int:
    parser = argparse.ArgumentParser()
    for name in ("server", "file", "actor-role", "actor", "reason"):
        parser.add_argument(f"--{name}", required=True)
    args = parser.parse_args()
    try:
        spec = importlib.util.spec_from_file_location("approval_engine", args.server)
        if spec is None or spec.loader is None:
            raise ValueError("Không tải được hệ thống duyệt bài.")
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
        result = recall_post(engine, args.file, args.actor_role, args.actor, args.reason)
    except Exception as exc:
        result = {"ok": False, "error": str(exc), "forbidden": isinstance(exc, PermissionError)}
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
