"""Delete a review post using the configured approval engine's paths and scheduler."""

from __future__ import annotations

import argparse
import importlib.util
import json
from typing import Any


def delete_post(engine: Any, rel_file: str, actor_role: str, actor: str) -> dict[str, Any]:
    if actor_role != "admin":
        raise PermissionError("Chỉ Admin mới được huỷ bài.")
    engine.require_web_actor(rel_file, actor, actor_role, allowed_roles=('ADMIN',))
    with engine.publishing_lock():
        target = engine.resolve_post_file(rel_file)
        if target is None:
            raise ValueError("Không tìm thấy bài viết hoặc đường dẫn không hợp lệ.")
        meta, body = engine.parse_frontmatter(target.read_text(encoding="utf-8"))
        if engine.normalize_status(str(meta.get("status") or "")) != engine.STATUS_CHO_DUYET:
            raise PermissionError("Chỉ được huỷ bài đang Chờ duyệt. Bài đã đăng phải dùng Thu hồi.")
        job_id = str(meta.get("publish_job_id") or "").strip()
        if meta.get('publish_cancel_pending') or meta.get('publish_uncertain') or meta.get('publishing_started_at'):
            raise ValueError('Lịch/kết quả đăng chưa xác định. Cần đối soát trước khi xoá.')
        if job_id:
            engine.cancel_publish_job(target, meta, body)
        rel = target.relative_to(engine.FANPAGES_DIR.resolve()).as_posix()
        target.unlink()
        engine.audit(actor, "delete_post", rel)
    try:
        engine.sync_pending_queue_file()
    except Exception:
        return {"ok": True, "message": "Đã xoá bài. Sổ chờ duyệt sẽ được cập nhật ở lần đồng bộ tiếp theo."}
    return {"ok": True, "message": "Đã huỷ và xoá bài viết."}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", required=True)
    parser.add_argument("--file", required=True)
    parser.add_argument("--actor-role", required=True)
    parser.add_argument("--actor", required=True)
    args = parser.parse_args()
    try:
        spec = importlib.util.spec_from_file_location("approval_engine", args.server)
        if spec is None or spec.loader is None:
            raise ValueError("Không tải được hệ thống duyệt bài.")
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
        result = delete_post(engine, args.file, args.actor_role, args.actor)
    except Exception as exc:
        result = {"ok": False, "error": str(exc), "forbidden": isinstance(exc, PermissionError)}
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
