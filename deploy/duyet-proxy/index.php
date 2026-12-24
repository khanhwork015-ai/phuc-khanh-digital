<?php
// Reverse proxy: duyet.phuckhanh.digital -> web duyet bai tren may Phuc Khanh (Tailscale Funnel).
// Khach chi thay duyet.phuckhanh.digital tren thanh dia chi.
const UPSTREAM = 'https://phuckhanhstudio.tail158e96.ts.net:10000';
const UPSTREAM_HOST = 'phuckhanhstudio.tail158e96.ts.net';
const UPSTREAM_PORT = 10000;
const PUBLIC_HOST = 'duyet.phuckhanh.digital';
const CONNECT_TIMEOUT_SEC = 4;
const BAD_IP_TTL_SEC = 90;
const DNS_CACHE_TTL_SEC = 300;
const PROXY_CACHE_FILE = '/tmp/pk_duyet_upstream_cache.json';

function proxy_load_cache(): array {
  $raw = @file_get_contents(PROXY_CACHE_FILE);
  if (!is_string($raw) || $raw === '') return [];
  $data = json_decode($raw, true);
  return is_array($data) ? $data : [];
}

function proxy_save_cache(array $cache): void {
  @file_put_contents(PROXY_CACHE_FILE, json_encode($cache), LOCK_EX);
}

function proxy_discover_ips(string $host, array &$cache): array {
  $now = time();
  $ips = [];

  $cachedIps = $cache['ips'] ?? [];
  $cachedAt = (int)($cache['ips_at'] ?? 0);
  if (is_array($cachedIps) && count($cachedIps) >= 2 && ($now - $cachedAt) < DNS_CACHE_TTL_SEC) {
    $ips = $cachedIps;
  } else {
    $recs = @dns_get_record($host, DNS_A);
    if (is_array($recs)) {
      foreach ($recs as $r) {
        $ip = $r['ip'] ?? '';
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) $ips[] = $ip;
      }
    }
    if (count($ips) < 2) {
      $list = @gethostbynamel($host);
      if (is_array($list)) {
        foreach ($list as $ip) {
          if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) $ips[] = $ip;
        }
      }
    }
    if (count($ips) < 2) {
      $doh = curl_init('https://cloudflare-dns.com/dns-query?name=' . rawurlencode($host) . '&type=A');
      curl_setopt_array($doh, [
        CURLOPT_HTTPHEADER => ['Accept: application/dns-json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 2,
        CURLOPT_TIMEOUT => 3,
      ]);
      $body = curl_exec($doh);
      curl_close($doh);
      if (is_string($body) && $body !== '') {
        $json = json_decode($body, true);
        foreach (($json['Answer'] ?? []) as $ans) {
          $ip = $ans['data'] ?? '';
          if (($ans['type'] ?? 0) === 1 && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            $ips[] = $ip;
          }
        }
      }
    }
    $ips = array_values(array_unique($ips));
    if (!empty($ips)) {
      $cache['ips'] = $ips;
      $cache['ips_at'] = $now;
    } elseif (is_array($cachedIps)) {
      $ips = $cachedIps;
    }
  }

  $ips = array_values(array_unique(array_filter($ips, fn($ip) => filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4))));
  if (empty($ips)) return [];

  $goodIp = $cache['good_ip'] ?? '';
  $bad = is_array($cache['bad'] ?? null) ? $cache['bad'] : [];
  $healthy = [];
  $staleBad = [];
  foreach ($ips as $ip) {
    $badAt = (int)($bad[$ip] ?? 0);
    if ($badAt > 0 && ($now - $badAt) < BAD_IP_TTL_SEC) $staleBad[] = $ip;
    else $healthy[] = $ip;
  }

  $ordered = array_merge($healthy, $staleBad);
  if ($goodIp !== '' && in_array($goodIp, $healthy, true)) {
    $ordered = array_values(array_unique(array_merge([$goodIp], $ordered)));
  }
  return $ordered;
}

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

$postBody = null;
if (!in_array($method, ['GET', 'HEAD'], true)) {
  $raw = file_get_contents('php://input');
  $ctype = $_SERVER['CONTENT_TYPE'] ?? '';
  if ($raw === '' && stripos($ctype, 'multipart/form-data') === 0 && (!empty($_FILES) || !empty($_POST))) {
    // PHP da tu doc multipart nen php://input rong: dung lai body tu $_FILES/$_POST.
    $fields = [];
    foreach ($_POST as $k => $v) if (is_scalar($v)) $fields[$k] = (string)$v;
    foreach ($_FILES as $k => $f) {
      if (!is_string($f['tmp_name'] ?? null)) continue;
      if (($f['error'] ?? 0) !== UPLOAD_ERR_OK) {
        http_response_code(413); header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => false, 'message' => 'Máy chủ trung gian từ chối tệp (quá giới hạn hoặc lỗi tải). Thử ảnh nhỏ hơn hoặc báo Admin.']); exit;
      }
      $fields[$k] = new CURLFile($f['tmp_name'], $f['type'] ?: 'application/octet-stream', $f['name']);
    }
    $headers = array_values(array_filter($headers, fn($h) => stripos($h, 'content-type:') !== 0));
    $postBody = $fields;
  } else {
    $postBody = $raw;
  }
}

$cache = proxy_load_cache();
$candidates = proxy_discover_ips(UPSTREAM_HOST, $cache);
if (empty($candidates)) $candidates = [''];

$fixUrl = function ($v) {
  return preg_replace('#https?://(phuckhanhstudio\.tail158e96\.ts\.net:10000|duyet\.phuckhanh\.digital(:\d+)?)#i', 'https://' . PUBLIC_HOST, $v);
};

$sent = false;
$status = 502;
$resHeaders = [];
$ok = false;
$errors = [];
$retryableErrnos = [6, 7, 28, 35, 52, 55, 56];

while (ob_get_level()) ob_end_clean();

foreach ($candidates as $ip) {
  $sent = false;
  $status = 502;
  $resHeaders = [];

  $ch = curl_init(UPSTREAM . $uri);
  $opts = [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => CONNECT_TIMEOUT_SEC,
    CURLOPT_TIMEOUT => 300,
    CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1,
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
  ];
  if ($ip !== '') {
    $opts[CURLOPT_RESOLVE] = [UPSTREAM_HOST . ':' . UPSTREAM_PORT . ':' . $ip];
  }
  if ($postBody !== null) $opts[CURLOPT_POSTFIELDS] = $postBody;
  if ($method === 'HEAD') $opts[CURLOPT_NOBODY] = true;

  $opts[CURLOPT_HEADERFUNCTION] = function ($ch, $line) use (&$status, &$resHeaders, $fixUrl) {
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
  };
  $sendHeaders = function () use (&$sent, &$status, &$resHeaders) {
    if ($sent) return; $sent = true;
    http_response_code($status);
    foreach ($resHeaders as $h) header($h, false);
  };
  $opts[CURLOPT_WRITEFUNCTION] = function ($ch, $chunk) use ($sendHeaders) {
    $sendHeaders(); echo $chunk; flush(); return strlen($chunk);
  };

  curl_setopt_array($ch, $opts);
  $ok = curl_exec($ch);
  $errno = curl_errno($ch);
  $errmsg = curl_error($ch);
  curl_close($ch);

  if ($ok !== false || $sent) {
    if ($ip !== '') {
      $changed = (($cache['good_ip'] ?? '') !== $ip) || isset($cache['bad'][$ip]);
      $cache['good_ip'] = $ip;
      unset($cache['bad'][$ip]);
      if ($changed) proxy_save_cache($cache);
    }
    break;
  }

  $errors[] = ($ip !== '' ? $ip : 'dns') . ": errno={$errno} {$errmsg}";
  if ($ip !== '') {
    $cache['bad'][$ip] = time();
    proxy_save_cache($cache);
  }
  if (!in_array($errno, $retryableErrnos, true)) break;
}

if ($ok === false && !$sent) {
  error_log('[duyet-proxy] All upstreams failed: ' . implode(' | ', $errors));
  http_response_code(502);
  header('Content-Type: text/html; charset=utf-8');
  header('Retry-After: 15');
  echo '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Đang bảo trì</title><style>'
    . '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:linear-gradient(160deg,#eef4ff 0%,#f7f0ff 55%,#fff4ec 100%);color:#1f2937}'
    . '.card{width:100%;max-width:420px;background:#fff;border-radius:24px;padding:40px 28px;text-align:center;box-shadow:0 20px 50px rgba(79,70,229,.12),0 2px 6px rgba(0,0,0,.04)}'
    . '.ico{width:76px;height:76px;margin:0 auto 22px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#8b5cf6);display:flex;align-items:center;justify-content:center;font-size:36px;animation:spin 2.4s linear infinite}'
    . '@keyframes spin{to{transform:rotate(360deg)}}'
    . 'h1{margin:0 0 10px;font-size:22px;line-height:1.35;color:#111827}p{margin:0;font-size:15px;line-height:1.6;color:#6b7280}'
    . '.bar{height:6px;border-radius:99px;background:#eef0f6;margin:26px 0 22px;overflow:hidden}.bar i{display:block;height:100%;width:40%;border-radius:99px;background:linear-gradient(90deg,#6366f1,#8b5cf6);animation:slide 1.4s ease-in-out infinite}'
    . '@keyframes slide{0%{margin-left:-40%}100%{margin-left:100%}}'
    . 'button{border:0;border-radius:12px;padding:13px 28px;font-size:15px;font-weight:600;color:#fff;background:linear-gradient(135deg,#6366f1,#8b5cf6);cursor:pointer;box-shadow:0 8px 20px rgba(99,102,241,.3)}'
    . '.f{margin-top:22px;font-size:12px;color:#9ca3af}'
    . '</style></head><body><div class="card"><div class="ico">⚙️</div><h1>Trang duyệt bài đang khởi động lại</h1>'
    . '<p>Hệ thống đang cập nhật, anh/chị vui lòng chờ trong ít phút. Trang sẽ tự tải lại.</p>'
    . '<div class="bar"><i></i></div><button onclick="location.reload()">Tải lại ngay</button>'
    . '<div class="f">Phúc Khánh Digital</div></div>'
    . '<script>setTimeout(function(){location.reload()},20000)</script></body></html>';
} else { $sendHeaders(); }
