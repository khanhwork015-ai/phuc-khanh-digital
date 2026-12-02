# Approval post image optimization

Reduce image transfer and prevent stale or unauthorized previews in the separate Python approval dashboard, particularly on mobile. Keep source images unchanged for publishing to Facebook; preserve the existing 24-card incremental UI and browser lazy loading.

Serve private WebP previews with the longest edge limited to 960 px and quality set for clear post review. Generate them on first request into a cache keyed to the current source file version and remove the previous cached versions for that same source image after writing the current preview. Authenticate and re-check the viewer's Fanpage permission on every image request, including browser-cache revalidation; return a private, immediately revalidated response. Continue serving the original image URL in the lightbox. If a file is replaced, its new version gets a fresh preview.

Approaches: reuse the original for both card and lightbox (no benefit); permanently compress originals or convert the publishing input (changes publishing assets); or generate a versioned, permission-checked WebP preview while retaining originals for Facebook and zoom (chosen to reduce mobile transfer without touching publishing). Client/server pagination is excluded; the existing 24-post initial render and lazy loading remain.

Constraints: preserve existing file and account access rules; do not put credentials or session IDs in media URLs; do not cache bypassable authorization decisions. Add Pillow as the Python runtime dependency for the approval dashboard. Validation will cover preview size/format, cache invalidation, HTTP revalidation, media authorization, and the existing dashboard test suite.
