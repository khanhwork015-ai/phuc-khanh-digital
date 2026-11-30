import unittest

from queue_content import build_task_text


class QueueContentTests(unittest.TestCase):
    def test_prompt_contains_brand_quantity_and_collaborator_note(self):
        text = build_task_text({
            "requestId": "batch-123",
            "brandName": "Vựa Tôm Khô Cà Mau",
            "brandSlug": "vuatom",
            "count": 3,
            "note": "Ưu tiên món ăn gia đình, giọng gần gũi.",
        })

        self.assertIn("Mã yêu cầu: batch-123", text)
        self.assertIn("tạo chính xác 3 bài riêng biệt", text)
        self.assertIn("Ưu tiên món ăn gia đình, giọng gần gũi.", text)
        self.assertIn("workspace/fanpages/vuatom/bai-nhap/", text)
        self.assertIn("generated_by 'cs-content-humanizer'", text)
        self.assertIn("Không duyệt, không hẹn lịch và không đăng bài.", text)

    def test_empty_note_gets_explicit_default(self):
        text = build_task_text({
            "requestId": "batch-456",
            "brandName": "Brand",
            "brandSlug": "brand",
            "count": 1,
            "note": "  ",
        })
        self.assertIn("Ghi chú/prompt bổ sung từ Admin: Không có ghi chú bổ sung.", text)


if __name__ == "__main__":
    unittest.main()
