"""Resolve a Brand's dedicated Javis assistant before scheduling work."""
import re
from pathlib import Path


def brand_crm(brain_root, slug):
    if not slug or len(slug) > 100 or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", slug):
        raise ValueError("Mã Brand không hợp lệ.")
    name = "crm-" + slug
    agents = Path(brain_root) / "agents"
    file = agents / (name + ".md")
    if (agents.resolve() == Path(brain_root).resolve() / "agents" and file.is_file()
            and not file.is_symlink() and file.stat().st_size <= 512000):
        header = re.match(r"^---\n([\s\S]*?)\n---(?:\n|$)", file.read_text(encoding="utf-8-sig"))
        if (header and re.findall(r"(?m)^slug: *(.*)$", header[1]) == [name]
                and re.findall(r"(?m)^type: *(.*)$", header[1]) == ["agent"]):
            return name
    raise ValueError(f"Thiếu hoặc sai Cộng sự {name}. Đã dừng giao việc.")
