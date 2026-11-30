"""Queue a content batch through the same local Javis scheduler as approval actions."""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from pathlib import Path


def build_task_text(request: dict) -> str:
    note = request.get("note", "").strip() or "Không có ghi chú bổ sung."
    return (
        "TẠO BÀI FANPAGE THEO YÊU CẦU TỪ GIAO DIỆN DUYỆT BÀI.\n"
        f"Mã yêu cầu: {request['requestId']}\n"
        f"Brand: {request['brandName']} (slug {request['brandSlug']})\n"
        f"Số lượng: tạo chính xác {request['count']} bài riêng biệt.\n"
        f"Ghi chú/prompt bổ sung từ Admin: {note}\n\n"
        "Đọc brand-kit.md, ket-noi.md, bai-hoc.md, workspace/system/sop-tong.md, "
        "workspace/system/humanizer-rules.md và các hướng dẫn cs-content-humanizer, "
        "cs-image-prompt, cs-visual-director, cs-qa-approval trước khi làm.\n"
        f"Tạo bài mới trong workspace/fanpages/{request['brandSlug']}/bai-nhap/; "
        "mỗi bài dùng tên file riêng, ghi status 'Chờ duyệt', generated_by 'cs-content-humanizer' "
        "và created_at theo giờ Việt Nam. Đưa bài vào đúng hàng duyệt theo SOP.\n"
        "Tạo đủ đúng số lượng yêu cầu, dùng thông tin Brand đã xác minh, không tự bịa giá/ưu đãi/số liệu. "
        "Không duyệt, không hẹn lịch và không đăng bài. Khi xong, báo mã yêu cầu, số bài đã tạo "
        "và tên file để giao diện duyệt đồng bộ."
    )


def main() -> int:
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
        job = engine.create_javis_job(
            build_task_text(request), f"Tạo {request['count']} bài · {request['brandName'][:48]}",
            engine.REVISION_AGENT, None, engine.chat_id_from_sop(),
        )
        print(json.dumps({"ok": bool(job.get("ok") and job.get("id")), "id": str(job.get("id") or ""),
                          "error": str(job.get("error") or "Javis chưa xác nhận mã công việc.")[:180]}, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)[:180]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
