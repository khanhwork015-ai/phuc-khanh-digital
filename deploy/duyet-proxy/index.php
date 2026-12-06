<?php
// Reverse proxy: duyet.phuckhanh.digital -> web duyet bai tren may Phuc Khanh (Tailscale Funnel).
// Khach chi thay duyet.phuckhanh.digital tren thanh dia chi.
const UPSTREAM = 'https://phuckhanhstudio.tail158e96.ts.net:10000';
const PUBLIC_HOST = 'duyet.phuckhanh.digital';

$uri = $_SERVER['REQUEST_URI'] ?? '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$ua = $_SERVER['HTTP_USER_AGENT'] ?? '';
$accept = $_SERVER['HTTP_ACCEPT'] ?? '';

// 1) Mo trong app (Zalo, Facebook, Messenger...) -> dua ra trinh duyet that.
$inApp = preg_match('/Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\//i', $ua);
$isPage = $method === 'GET' && strpos($accept, 'text/html') !== false
  && strpos($uri, '/_next/') !== 0 && strpos($uri, '/api/') !== 0;
if ($inApp && $isPage && empty($_COOKIE['pk_inapp_ok']) && !isset($_GET['inapp'])) {
  $isAndroid = stripos($ua, 'Android') !== false;
  $url = 'https://' . PUBLIC_HOST . $uri;
  $intent = 'intent://' . PUBLIC_HOST . $uri . '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' . rawurlencode($url) . ';end';
  $stay = $url . (strpos($uri, '?') === false ? '?' : '&') . 'inapp=1';
  header('Content-Type: text/html; charset=utf-8');
  header('Cache-Control: no-store');
  $e = fn($s) => htmlspecialchars($s, ENT_QUOTES);
  ?><!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mở bằng trình duyệt - Phúc Khánh Digital</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#09090b;color:#f4f4f5;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
.c{max-width:420px;width:100%;background:#18181b;border:1px solid #27272a;border-radius:16px;padding:24px}h1{font-size:20px;margin:0 0 8px}p{color:#a1a1aa;line-height:1.5;margin:8px 0}
a.b,button{display:block;width:100%;box-sizing:border-box;text-align:center;padding:14px;border-radius:10px;font-size:16px;font-weight:600;text-decoration:none;border:0;margin-top:12px;cursor:pointer}
.p{background:#f59e0b;color:#111}.s{background:#27272a;color:#f4f4f5}.l{background:none;color:#71717a;font-weight:400;font-size:14px}ol{color:#d4d4d8;padding-left:20px;line-height:1.7}</style></head><body><div class="c">
<h1>Mở bằng trình duyệt để duyệt bài</h1>
<p>Trang duyệt bài chạy ổn định nhất trên Chrome hoặc Safari.</p>
<?php if ($isAndroid): ?><a class="b p" href="<?= $e($intent) ?>">Mở bằng Chrome</a><?php endif; ?>
<ol><li>Bấm nút <b>⋯</b> ở góc trên bên phải</li><li>Chọn <b>Mở bằng trình duyệt</b></li></ol>
<button class="s" onclick="navigator.clipboard&&navigator.clipboard.writeText('<?= $e($url) ?>').then(()=>{this.textContent='Đã sao chép link'})">Sao chép link</button>
<a class="b l" href="<?= $e($stay) ?>">Vẫn xem trong ứng dụng</a>
</div><?php if ($isAndroid): ?><script>setTimeout(function(){location.href=<?= json_encode($intent) ?>},300)</script><?php endif; ?></body></html><?php
  exit;
}
if (isset($_GET['inapp'])) setcookie('pk_inapp_ok', '1', ['expires' => time() + 86400, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);

// 2) Chuyen tiep request.
$skip = ['host', 'connection', 'content-length', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'x-real-ip'];
$headers = [];
foreach (getallheaders() as $k => $v) if (!in_array(strtolower($k), $skip, true)) $headers[] = "$k: $v";
$headers[] = 'Host: ' . PUBLIC_HOST;
$headers[] = 'X-Forwarded-Host: ' . PUBLIC_HOST;
$headers[] = 'X-Forwarded-Proto: https';
$headers[] = 'X-Forwarded-For: ' . ($_SERVER['REMOTE_ADDR'] ?? '');
$headers[] = 'Expect:';

$ch = curl_init(UPSTREAM . $uri);
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => $method,
  CURLOPT_HTTPHEADER => $headers,
  CURLOPT_FOLLOWLOCATION => false,
  CURLOPT_CONNECTTIMEOUT => 15,
  CURLOPT_TIMEOUT => 300,
  CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1,
]);
if (!in_array($method, ['GET', 'HEAD'], true)) curl_setopt($ch, CURLOPT_POSTFIELDS, file_get_contents('php://input'));
if ($method === 'HEAD') curl_setopt($ch, CURLOPT_NOBODY, true);

$sent = false; $status = 502; $resHeaders = [];
$fixUrl = function ($v) {
  return preg_replace('#https?://(phuckhanhstudio\.tail158e96\.ts\.net:10000|duyet\.phuckhanh\.digital(:\d+)?)#i', 'https://' . PUBLIC_HOST, $v);
};
curl_setopt($ch, CURLOPT_HEADERFUNCTION, function ($ch, $line) use (&$status, &$resHeaders, $fixUrl) {
  $t = trim($line);
  if (preg_match('#^HTTP/\S+\s+(\d+)#', $t, $m)) { $status = (int)$m[1]; $resHeaders = []; }
  elseif ($t !== '' && strpos($t, ':') !== false) {
    [$k, $v] = array_map('trim', explode(':', $t, 2));
    $lk = strtolower($k);
    if (in_array($lk, ['transfer-encoding', 'connection', 'keep-alive', 'alt-svc', 'strict-transport-security'], true)) return strlen($line);
    if ($lk === 'location' || $lk === 'content-location' || $lk === 'refresh') $v = $fixUrl($v);
    $resHeaders[] = "$k: $v";
  }
  return strlen($line);
});
$sendHeaders = function () use (&$sent, &$status, &$resHeaders) {
  if ($sent) return; $sent = true;
  http_response_code($status);
  foreach ($resHeaders as $h) header($h, false);
};
while (ob_get_level()) ob_end_clean();
curl_setopt($ch, CURLOPT_WRITEFUNCTION, function ($ch, $chunk) use ($sendHeaders) {
  $sendHeaders(); echo $chunk; flush(); return strlen($chunk);
});
$ok = curl_exec($ch);
if ($ok === false && !$sent) {
  http_response_code(502);
  header('Content-Type: text/html; charset=utf-8');
  echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Đang bảo trì</title><body style="font-family:system-ui;padding:40px;text-align:center"><h2>Trang duyệt bài đang khởi động lại</h2><p>Anh/chị vui lòng thử lại sau ít phút.</p></body>';
} else { $sendHeaders(); }
curl_close($ch);
