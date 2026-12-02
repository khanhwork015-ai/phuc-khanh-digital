import io
import http.client
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from PIL import Image

import server as approval_server


class MediaOptimizationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.fanpages = root / "fanpages"
        self.images = self.fanpages / "brand-a" / "bai-nhap"
        self.images.mkdir(parents=True)
        self.data = root / "data"
        self.source = self.images / "post.jpg"
        exif = Image.Exif()
        exif[274] = 6
        Image.effect_noise((1200, 800), 32).convert("RGB").save(self.source, quality=92, exif=exif)
        for name, value in (("FANPAGES_DIR", self.fanpages), ("DATA_DIR", self.data)):
            manager = patch.object(approval_server, name, value)
            manager.start()
            self.addCleanup(manager.stop)

    def media_path(self, path=None, preview=True):
        relative = (path or self.source).relative_to(self.fanpages).as_posix()
        url = "/media/" + quote(relative, safe="/")
        return url + ("?preview=1" if preview else "")

    def request(self, connection, path, headers=None):
        connection.request("GET", path, headers=headers or {})
        response = connection.getresponse()
        status = response.status
        body = response.read()
        return status, response.headers, body

    def start_server(self, user):
        session = [user]

        class TestHandler(approval_server.ApprovalHandler):
            def current(self):
                return ("qa-session", "qa-key", session[0]) if session[0] else None

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), TestHandler)
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(worker.join, 5)
        self.addCleanup(httpd.shutdown)
        connection = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=5)
        self.addCleanup(connection.close)
        return session, connection

    def test_preview_is_resized_webp_with_authorized_private_revalidation(self):
        session, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})

        status, headers, body = self.request(connection, self.media_path())

        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "image/webp")
        self.assertIn("private", headers["Cache-Control"])
        self.assertIn("no-cache", headers["Cache-Control"])
        self.assertEqual(headers["Vary"], "Cookie")
        self.assertTrue(headers.get("ETag"))
        self.assertLess(len(body), self.source.stat().st_size)
        with Image.open(io.BytesIO(body)) as preview:
            self.assertEqual(preview.format, "WEBP")
            self.assertEqual(preview.size, (640, 960))

        status, _, cached = self.request(
            connection, self.media_path(), {"If-None-Match": f"W/{headers['ETag']}"}
        )

        self.assertEqual(status, 304)
        self.assertEqual(cached, b"")

    def test_image_update_invalidates_preview_and_full_size_source(self):
        _, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})
        status, headers, old_preview = self.request(connection, self.media_path())
        self.assertEqual(status, 200)
        old_stat = self.source.stat()
        Image.new("RGB", (1200, 800), "#d02040").save(self.source, quality=92)
        os.utime(self.source, ns=(old_stat.st_atime_ns, old_stat.st_mtime_ns + 1_000_000_000))
        updated_source = self.source.read_bytes()

        status, updated_headers, fresh_preview = self.request(
            connection, self.media_path(), {"If-None-Match": headers.get("ETag") or '"initial-version"'}
        )

        self.assertEqual(status, 200)
        self.assertNotEqual(updated_headers["ETag"], headers["ETag"])
        self.assertNotEqual(fresh_preview, old_preview)
        cached_versions = list(approval_server.preview_cache_path(self.source.resolve(), "probe").parent.glob("*.webp"))
        self.assertEqual([preview.name for preview in cached_versions], [
            approval_server.preview_cache_path(self.source.resolve(), approval_server.image_version(self.source)).name
        ])
        status, source_headers, source_body = self.request(connection, self.media_path(preview=False))
        self.assertEqual(status, 200)
        self.assertEqual(source_headers.get_content_type(), "image/jpeg")
        self.assertTrue(source_headers.get("ETag"))
        self.assertEqual(source_body, updated_source)

    def test_session_and_fanpage_authorization_precede_conditional_cache_response(self):
        session, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})
        status, headers, _ = self.request(connection, self.media_path())
        self.assertEqual(status, 200)

        session[0] = {"role": "customer", "fanpages": ["brand-b"]}
        etag = headers.get("ETag") or '"initial-version"'
        status, _, _ = self.request(connection, self.media_path(), {"If-None-Match": etag})
        self.assertEqual(status, 404)

        session[0] = None
        status, _, _ = self.request(connection, self.media_path(), {"If-None-Match": etag})
        self.assertEqual(status, 401)

    def test_media_path_traversal_is_not_served(self):
        _, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})

        status, _, _ = self.request(connection, "/media/%2E%2E/data/private.png?preview=1")

        self.assertEqual(status, 404)

    def test_non_raster_media_keeps_original_format(self):
        gif = self.images / "animation.gif"
        Image.new("RGB", (8, 8), "red").save(gif, format="GIF")
        svg = self.images / "logo.svg"
        svg.write_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'/>")
        video = self.images / "clip.mp4"
        video.write_bytes(b"test-video")
        _, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})

        for path, content_type in ((gif, "image/gif"), (svg, "image/svg+xml"), (video, "video/mp4")):
            with self.subTest(path=path.suffix):
                status, headers, body = self.request(connection, self.media_path(path))
                self.assertEqual(status, 200)
                self.assertEqual(headers.get_content_type(), content_type)
                self.assertEqual(body, path.read_bytes())

    def test_invalid_raster_preview_returns_http_error(self):
        invalid = self.images / "invalid.png"
        invalid.write_bytes(b"not an image")
        _, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})

        status, _, _ = self.request(connection, self.media_path(invalid))

        self.assertEqual(status, 415)

    def test_preview_cache_storage_failure_returns_server_error(self):
        _, connection = self.start_server({"role": "customer", "fanpages": ["brand-a"]})
        with patch.object(approval_server, "preview_image", side_effect=OSError("disk full")):
            status, _, _ = self.request(connection, self.media_path())

        self.assertEqual(status, 503)


if __name__ == "__main__":
    unittest.main()
