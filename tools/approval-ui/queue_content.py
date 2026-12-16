"""Queue a content batch through the same local Javis scheduler as approval actions."""
from __future__ import annotations

import importlib.util
import hashlib
import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from cycle_schedule import read_web_actor


def build_task_text(request: dict) -> str:
    note = request.get("note", "").strip() or "Không có ghi chú bổ sung."
    return (
        "TẠO BÀI FANPAGE THEO YÊU CẦU TỪ GIAO DIỆN DUYỆT BÀI.\n"
        f"Mã yêu cầu: {request['requestId']}\n"
        f"Brand: {request['brandName']} (slug {request['brandSlug']})\n"
        f"Số lượng: tạo chính xác {request['count']} bài riêng biệt.\n"
        f"Ghi chú/prompt bổ sung từ Admin: {note}\n\n"
        "CRM tự thực hiện, không giao lại. Dùng phong cách Fanpage đã chọn trong Brand Kit, ưu tiên góp ý đã chốt. "
        "Đọc brand-kit.md, ket-noi.md, bai-hoc.md, workspace/system/sop-tong.md, "
        "workspace/system/humanizer-rules.md và các hướng dẫn cs-content-humanizer, "
        "cs-image-prompt, cs-visual-director, cs-qa-approval trước khi làm.\n"
        f"Tạo bài mới trong workspace/fanpages/{request['brandSlug']}/bai-nhap/; "
        f"mỗi bài dùng tên file riêng, ghi status 'Chờ duyệt', generated_by 'crm-{request['brandSlug']}', "
        f"generation_request_id '{request['requestId']}' "
        "và created_at theo giờ Việt Nam. Đưa bài vào đúng hàng duyệt theo SOP.\n"
        "Tạo đủ đúng số lượng yêu cầu, dùng thông tin Brand đã xác minh, không tự bịa giá/ưu đãi/số liệu. "
        "Không duyệt, không hẹn lịch và không đăng bài. Khi xong, báo mã yêu cầu, số bài đã tạo "
        "và tên file để giao diện duyệt đồng bộ."
    )


def main() -> int:
    delivery_started = False
    try:
        raw = sys.stdin.read(12_001)
        if len(raw) > 12_000:
            raise ValueError("Yêu cầu tạo bài quá lớn.")
        request = json.loads(raw)
        if not isinstance(request, dict) or not 1 <= int(request.get("count", 0)) <= 30:
            raise ValueError("Số lượng bài không hợp lệ.")
        for field, maximum in (("requestId", 80), ("customerId", 160), ("brandSlug", 160), ("brandName", 240)):
            if not isinstance(request.get(field), str) or not request[field].strip() or len(request[field]) > maximum:
                raise ValueError("Thiếu thông tin Brand hoặc mã yêu cầu.")
        if not isinstance(request.get("note", ""), str) or len(request.get("note", "")) > 2_000:
            raise ValueError("Ghi chú không hợp lệ.")
        db_path = os.environ.get("PK_WEB_DB_PATH", "")
        token = os.environ.get("PK_WEB_SESSION_TOKEN", "")
        if not db_path or not token:
            raise PermissionError("Thiếu phiên web đã mở khóa để tạo bài.")
        with closing(sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            actor = db.execute("SELECT u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?",
                               (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
            if not actor:
                raise PermissionError("Phiên web đã hết hạn.")
            read_web_actor(db, request["customerId"], actor["username"])
            customer = db.execute("SELECT javis_client_slug,business_name FROM customers WHERE id=?",
                                  (request["customerId"],)).fetchone()
            if not customer or customer["javis_client_slug"] != request["brandSlug"]:
                raise PermissionError("Brand không khớp nguồn Javis được cấp quyền.")
            if db.execute("SELECT count(*) FROM customers WHERE javis_client_slug=? COLLATE NOCASE", (request["brandSlug"],)).fetchone()[0] != 1:
                raise ValueError("Brand không khớp duy nhất với CRM.")
            request["brandName"] = customer["business_name"]
        server_path = Path(sys.argv[sys.argv.index("--server") + 1]).resolve()
        runtime_path = Path(sys.argv[sys.argv.index("--runtime-server") + 1]).resolve()
        if not server_path.is_file() or not runtime_path.is_file():
            raise ValueError("Không tìm thấy engine duyệt bài đã cấu hình.")
        os.environ["PK_APPROVAL_RUNTIME_SERVER"] = str(runtime_path)
        spec = importlib.util.spec_from_file_location("approval_engine", server_path)
        if spec is None or spec.loader is None:
            raise ValueError("Không tải được engine duyệt bài.")
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
        task = build_task_text(request)
        chat_id = engine.chat_id_from_sop()
        from brand_crm import brand_crm
        agent = brand_crm(engine.BRAIN_ROOT, request["brandSlug"])
        delivery_started = True
        job = engine.create_javis_job(
            task, f"Tạo {request['count']} bài · {request['brandName'][:48]}",
            agent, None, chat_id,
        )
        job_id = job.get("id")
        job_id = job_id.strip() if isinstance(job_id, str) else ""
        outcome = job.get("outcome", "unknown")
        if (outcome not in ("accepted", "rejected", "unknown")
                or (outcome == "accepted" and not (job.get("ok") is True and job_id))
                or (outcome == "rejected" and job.get("ok") is not False)):
            outcome = "unknown"
        print(json.dumps({"ok": outcome == "accepted", "outcome": outcome, "id": job_id,
                          "error": str(job.get("error") or "Javis chưa xác nhận mã công việc.")[:180]}, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"ok": False, "outcome": "unknown" if delivery_started else "rejected",
                          "error": str(error)[:180]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
