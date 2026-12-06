"""Read existing review audit and explicit author metadata, without returning post bodies or credentials."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
from pathlib import Path


CONTENT_ACTIONS = {"admin_approve", "customer_approve", "request_edit", "schedule", "delete_post", "recall_post", "update_content"}


def read_audit(audit_file: Path, after: int = 0) -> list[dict]:
    if not audit_file.is_file():
        return []
    size = audit_file.stat().st_size
    start = max(0, min(after, size), size - 8 * 1024 * 1024)
    with audit_file.open("rb") as handle:
        handle.seek(start)
        data = handle.read()
    if start > after:
        boundary = data.find(b"\n")
        if boundary < 0:
            return []
        start += boundary + 1
        data = data[boundary + 1:]
    events = []
    offset = start
    source = hashlib.sha256(str(audit_file.resolve()).encode()).hexdigest()[:16]
    for raw in data.splitlines(keepends=True):
        position = offset
        offset += len(raw)
        if not raw.endswith(b"\n"):
            continue
        line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
        parts = line.split("\t", 3)
        if len(parts) != 4 or parts[2] not in CONTENT_ACTIONS:
            continue
        match = re.match(r"(.+?\.md)(?:\s|$)", parts[3])
        if not match:
            continue
        events.append({"eventKey": f"engine:{source}:{position}:{hashlib.sha256(raw).hexdigest()[:16]}",
                       "occurredAt": parts[0], "actorName": parts[1], "action": parts[2],
                       "file": match.group(1).replace("\\", "/"), "detail": parts[3][match.end():].strip()[:2000]})
    return events


def read_posts(engine) -> list[dict]:
    _, posts = engine.load_all_posts()
    result = []
    for post in posts:
        target = engine.resolve_post_file(post["file"])
        if target is None:
            continue
        meta, _ = engine.parse_frontmatter(target.read_text(encoding="utf-8"))
        creator = str(meta.get("generated_by") or meta.get("created_by") or meta.get("agent") or meta.get("author") or "").strip()
        if not creator:
            continue
        ai = bool(meta.get("generated_by") or meta.get("agent") or re.match(r"^(ai\b|agent\b|cs-|brain-|javis\b)", creator, re.I))
        result.append({"file": post["file"], "brandSlug": post["fanpage_slug"], "brandName": post["fanpage_name"],
                       "title": post["title"], "creator": creator[:160], "isAi": ai,
                       "createdAt": str(meta.get("created_at") or meta.get("generated_at") or "").strip(),
                       "generationRequestId": str(meta.get("generation_request_id") or "").strip()[:80]})
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", required=True)
    parser.add_argument("--after", type=int, default=0)
    parser.add_argument("--audit-only", action="store_true")
    args = parser.parse_args()
    try:
        spec = importlib.util.spec_from_file_location("approval_engine", args.server)
        if spec is None or spec.loader is None:
            raise ValueError("Không tải được hệ thống duyệt bài.")
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
        result = {"ok": True, "events": read_audit(engine.AUDIT_FILE, args.after),
                  "truncated": engine.AUDIT_FILE.is_file() and engine.AUDIT_FILE.stat().st_size > 8 * 1024 * 1024,
                  "posts": [] if args.audit_only else read_posts(engine)}
    except Exception as exc:
        result = {"ok": False, "error": str(exc)}
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
