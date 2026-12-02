# Approval post image optimization Implementation Plan

> **For agentic workers:** Implement these tasks natively in the current session, in order. Track steps with checkboxes.

**Goal:** Reduce mobile preview downloads without changing the image used to publish the post to Facebook.

**Architecture:** Generate a cached WebP when the authenticated dashboard requests a raster image preview; re-check session and Fanpage authorization on every request before serving an image or returning 304. The post card uses the preview URL while the existing lightbox keeps the source URL.

**Tech Stack:** Python 3, Pillow, `http.server`, HTML and browser image lazy loading.

**Spec:** `docs/superpowers/specs/2026-12-02-approval-post-image-optimization-design.md`

## Global Constraints

- Limit preview longest edge to 960 px and encode WebP suitable for clear post review.
- Keep source images unchanged for publishing to Facebook and lightbox zoom.
- Authenticate and re-check the viewer's Fanpage permission on every image request, including browser-cache revalidation.
- Preserve the existing 24-post incremental UI and browser lazy loading; do not add client/server post pagination.
- Do not put credentials or session IDs in media URLs.

## Review Focus

- User without a valid session requests a preview or source: image must not be disclosed.
- Customer requests another Fanpage's preview or matching ETag: return not found; never return 304.
- Authorized repeat request sends current ETag: return empty 304 only after authorization.
- Source image is replaced: fresh WebP and ETag replace cached image.
- SVG, video, GIF, corrupt image, traversal and unsupported formats: avoid broadening preview behavior or breaking existing media access.

---

### Task 1: Add safe, versioned WebP previews

**Files:**
- Create: `tools/approval-ui/test_media_optimization.py`
- Modify: `tools/approval-ui/server.py`
- Create: `tools/approval-ui/requirements.txt`
- Modify: `tools/approval-ui/README.md`

**Interfaces:**
- `image_version(path: Path) -> str` returns a source version derived from current filesystem modification time in nanoseconds and byte size.
- `preview_cache_path(path: Path, version: str) -> Path` returns a private, version-specific cache file under a source-specific directory in `DATA_DIR` without exposing the source path in the cache name.
- `preview_image(path: Path, version: str) -> bytes` writes/reads the on-demand WebP cache, honors EXIF orientation, and constrains the longest edge to 960 px.
- The authenticated `GET /media/<path>?preview=1` serves WebP for supported raster sources; an authorized request may receive 304 after current session and Fanpage authorization have passed.

- [x] **Step 1: Add `Pillow>=11,<13` in `tools/approval-ui/requirements.txt` and document how to install it into the Python environment running the approval dashboard in its README.** Do not install into or change a global Python environment.
- [x] **Step 2: Add failing media tests.** Assert a large EXIF-oriented raster preview is WebP, has its orientation corrected, and has longest edge at most 960 px; replacing an image with the same dimensions and a new modification time yields a new ETag and preview; matching ETag returns an empty 304 for an authorized viewer; the same ETag returns 404 for a customer without access; invalid session returns 401; path traversal is denied; SVG, GIF and MP4 retain their existing behavior; invalid raster input returns HTTP 415.
- [x] **Step 3: Run the focused test and verify expected failures** with `py -3.12 -m unittest discover -s tools/approval-ui -p test_media_optimization.py -v`.
- [x] **Step 4: Implement `image_version`, `preview_cache_path`, `media_etag`, and `preview_image` in `tools/approval-ui/server.py`.** Use Pillow to EXIF-correct and proportionally constrain to 960 px; create WebP at quality 82, cache atomically, remove obsolete cache versions for the changed image, and reject corrupt or oversized files gracefully.
- [x] **Step 5: Update the authenticated `/media/` route to validate the resolved path and user/Fanpage permission before reading the original or a cached preview or comparing ETags.** Use weak ETag comparison, then return 200 or an empty 304 with `private, no-cache, must-revalidate` and `Vary: Cookie`.
- [x] **Step 6: Run the focused media tests and the existing Python approval UI test suite.** Confirm they pass.

### Task 2: Load only resized card images

**Files:**
- Modify: `tools/approval-ui/index.html`
- Review: `tools/approval-ui/server.py`

- [x] **Step 1: Render post-card `<img>` with the preview query, `loading="lazy"` and `decoding="async"`; preserve the unmodified source URL in `data-zoom` for the full-resolution lightbox.** Confirm HTML provides distinct preview and zoom URLs.
- [x] **Step 2: Review image authorization, cache headers and file-version invalidation against the five Review Focus cases.** Add or refine focused tests for any uncovered case.
- [x] **Step 3: Run `py -3.12 -m unittest discover -s tools/approval-ui -p "test_*.py" -v`, `npm test`, `npm run typecheck`, `npm run lint`, and `node --check` on the approval dashboard's inline JavaScript.** Confirm each result and check the final diff and working-tree status. Do not run the Next.js production build against its active `.next` development output; this standalone dashboard change does not alter the Next.js application.
