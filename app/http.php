<?php
/* language: PHP, file: app/http.php
   Request/response helpers shared by every endpoint.
   No framework, no dependencies — plain PHP 8.1+. */

declare(strict_types=1);

/** Emit JSON and stop. Every API response goes through here so the
 *  no-store / nosniff headers can never be forgotten. */
function json_out(int $code, array $data, array $headers = []): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    foreach ($headers as $name => $value) {
        header($name . ': ' . $value);
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** Decode the JSON request body, capped so a huge POST cannot exhaust memory. */
function read_json_body(int $limit = 16384): array
{
    $raw = file_get_contents('php://input', false, null, 0, $limit + 1);
    if ($raw === false) {
        return [];
    }
    if (strlen($raw) > $limit) {
        json_out(413, ['error' => 'Request body is too large.']);
    }
    if (trim($raw) === '') {
        return [];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        json_out(400, ['error' => 'Body must be a JSON object.']);
    }
    return $data;
}

/** IPv6 is bucketed by /64 so an attacker cannot rotate through 2^64 addresses. */
function client_ip(): string
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    if (strpos($ip, ':') === false) {
        return $ip;
    }
    $parts = array_values(array_filter(explode(':', $ip), static fn ($p) => $p !== ''));
    return implode(':', array_slice($parts, 0, 4)) . '::/64';
}

/** Reject writes that did not originate from this site.
 *  Sec-Fetch-Site is the cheapest signal; Origin is the fallback. */
function same_origin(): bool
{
    $site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    if ($site !== '' && $site !== 'same-origin' && $site !== 'none') {
        return false;
    }

    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin === '') {
        /* Some older clients / CLI tools send no Origin. Fall back to
           Referer so a missing header cannot be used to forge a write. */
        $referer = $_SERVER['HTTP_REFERER'] ?? '';
        if ($referer === '') {
            return true;                   /* curl / PowerShell / same-site fetch */
        }
        $origin = $referer;
    }
    if ($origin === 'null') {
        return false;
    }
    $host = parse_url($origin, PHP_URL_HOST);
    $port = parse_url($origin, PHP_URL_PORT);
    if (!is_string($host) || $host === '') {
        return false;
    }
    $given = strtolower($host) . ($port ? ':' . $port : '');
    $expected = strtolower($_SERVER['HTTP_HOST'] ?? '');
    return hash_equals($expected, $given);
}

/** Constant-time string compare. */
function safe_equal(string $a, string $b): bool
{
    return hash_equals($a, $b);
}

function ist_now(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('c');
}

function ist_today(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
}

function valid_date($s): bool
{
    if (!is_string($s) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $s)) {
        return false;
    }
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $s, new DateTimeZone('UTC'));
    return $d !== false && $d->format('Y-m-d') === $s;
}

/** Strip control characters, enforce length, refuse angle brackets. */
function clean_text($v, int $max, string $label): string
{
    $s = preg_replace('/[\x00-\x1f\x7f]/u', ' ', (string) ($v ?? ''));
    $s = trim((string) $s);
    if (mb_strlen($s, 'UTF-8') > $max) {
        throw new RuntimeException($label . ' is too long (max ' . $max . ' chars).');
    }
    if (strpbrk($s, '<>') !== false) {
        throw new RuntimeException($label . ' cannot contain < or >.');
    }
    return $s;
}

function slugify($s): string
{
    $s = (string) ($s ?? '');
    if (function_exists('iconv')) {
        $conv = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s);
        if ($conv !== false) {
            $s = $conv;
        }
    }
    $s = strtolower($s);
    $s = preg_replace('/[^a-z0-9\s-]/', '', $s) ?? '';
    $s = preg_replace('/[\s_]+/', '-', $s) ?? '';
    $s = preg_replace('/-+/', '-', $s) ?? '';
    return substr(trim($s, '-'), 0, 80);
}

/** Send a file as an attachment without loading it fully into memory. */
function send_download(string $path, string $filename): void
{
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Content-Length: ' . (string) filesize($path));
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    readfile($path);
    exit;
}
