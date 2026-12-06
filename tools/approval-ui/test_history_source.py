import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from history_source import read_audit, read_posts


class HistorySourceTests(unittest.TestCase):
    def test_import_is_stable_and_keeps_repeated_actions_without_including_login_data(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "audit.log"
            line = "2026-11-29 10:00:00\tadmin-a\tadmin_approve\tbrand/bai-nhap/bài có dấu.md\n"
            target.write_text(line + line + "2026-11-29 10:00:00\tadmin-a\tlogin\tprivate-ip\n", encoding="utf-8")
            events = read_audit(target)
            self.assertEqual(len(events), 2)
            self.assertNotEqual(events[0]["eventKey"], events[1]["eventKey"])
            self.assertEqual(events, read_audit(target))
            self.assertEqual(events[0]["file"], "brand/bai-nhap/bài có dấu.md")
            before = target.stat().st_size
            with target.open("a", encoding="utf-8") as handle:
                handle.write("2026-11-29 10:05:00\tclient-a\tcustomer_approve\tbrand/bai-nhap/new.md\n")
            self.assertEqual(len(read_audit(target, before)), 1)

    def test_ignores_partial_writes_and_unrelated_audit_actions(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "audit.log"
            target.write_text("2026-11-29 10:00:00\ta\tpassword_change\tsecret\npartial", encoding="utf-8")
            self.assertEqual(read_audit(target), [])

    def test_author_metadata_does_not_invent_creator_or_creation_time(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "post.md"
            target.write_text("source", encoding="utf-8")
            engine = Mock()
            engine.load_all_posts.return_value = ([], [{"file": "brand/bai-nhap/post.md", "fanpage_slug": "brand", "fanpage_name": "Brand", "title": "Test"}])
            engine.resolve_post_file.return_value = target
            engine.parse_frontmatter.return_value = ({}, "body")
            self.assertEqual(read_posts(engine), [])
            engine.parse_frontmatter.return_value = ({"generated_by": "cs-content-humanizer", "generation_request_id": "batch-123"}, "body")
            post = read_posts(engine)[0]
            self.assertTrue(post["isAi"])
            self.assertEqual(post["createdAt"], "")
            self.assertEqual(post.get("generationRequestId"), "batch-123")
            self.assertNotIn("body", post)


if __name__ == "__main__":
    unittest.main()
