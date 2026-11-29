<?php
/* language: PHP, file: app/auth.php
   Session handling plus a persisted login lockout.

   Five wrong passwords from one IP lock that IP for ten minutes. The counter
   lives in database/attempts.json, not in memory, so a PHP host that recycles
   workers between requests cannot be used to reset it. */

declare(strict_types=1);

const SESSION_NAME = 'gt_admin';
const SESSION_TTL = 8 * 3600;          /* 8 hours */
const MAX_FAILS = 5;
const LOCK_SECONDS = 600;              /* 10 minutes */

function attempts_file(): string
{
    return ROOT . '/database/attempts.json';
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');

    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.cookie_httponly', '1');

    session_name(SESSION_NAME);
    session_set_cookie_params([
        'lifetime' => SESSION_TTL,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => $secure,
    ]);
    session_start();
}

function is_authed(): bool
{
    start_session();
    $user = $_SESSION['user'] ?? null;
    $seen = $_SESSION['seen'] ?? 0;
    if (!is_string($user) || $user === '') {
        return false;
    }
    if ($seen > 0 && (time() - $seen) > SESSION_TTL) {
        drop_session();
        return false;
    }
    $_SESSION['seen'] = time();
    return true;
}

function require_auth(): void
{
    if (!is_authed()) {
        json_out(401, ['error' => 'Sign in first.']);
    }
}

function new_session(string $user): void
{
    start_session();
    session_regenerate_id(true);
    $_SESSION['user'] = $user;
    $_SESSION['seen'] = time();
}

function drop_session(): void
{
    start_session();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(SESSION_NAME, '', [
            'expires' => time() - 42000,
            'path' => $p['path'],
            'domain' => $p['domain'],
            'secure' => $p['secure'],
            'httponly' => $p['httponly'],
            'samesite' => $p['samesite'],
        ]);
    }
    session_destroy();
}

/* ---------- lockout ---------- */

function attempts_read(): array
{
    $file = attempts_file();
    if (!is_file($file)) {
        return [];
    }
    $fp = @fopen($file, 'r');
    if ($fp === false) {
        return [];
    }
    flock($fp, LOCK_SH);
    $raw = stream_get_contents($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    $data = $raw ? json_decode($raw, true) : null;
    return is_array($data) ? $data : [];
}

function attempts_write(array $data): void
{
    $file = attempts_file();
    $dir = dirname($file);
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    if (count($data) > 500) {
        $data = array_slice($data, -500, null, true);
    }
    $fp = fopen($file, 'c');
    if ($fp === false) {
        return;
    }
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return;
    }
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, json_encode($data));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    @chmod($file, 0600);
}

/** Seconds left on the lock, or 0 when not locked. */
function login_lock(string $ip): int
{
    $data = attempts_read();
    $until = (int) ($data[$ip]['until'] ?? 0);
    $left = $until - time();
    return $left > 0 ? $left : 0;
}

function note_failure(string $ip): void
{
    $data = attempts_read();
    $row = $data[$ip] ?? ['fails' => 0, 'until' => 0];
    $row['fails'] = (int) $row['fails'] + 1;
    if ($row['fails'] >= MAX_FAILS) {
        $row['until'] = time() + LOCK_SECONDS;
        $row['fails'] = 0;
    }
    $data[$ip] = $row;
    attempts_write($data);
}

function clear_failures(string $ip): void
{
    $data = attempts_read();
    if (isset($data[$ip])) {
        unset($data[$ip]);
        attempts_write($data);
    }
}

/* ---------- coarse write throttle ---------- */

function write_throttled(string $ip, int $max = 120, int $window = 60): bool
{
    $data = attempts_read();
    $key = 'w:' . $ip;
    $now = time();
    $row = $data[$key] ?? ['start' => $now, 'n' => 0];
    if ($now - (int) $row['start'] > $window) {
        $row = ['start' => $now, 'n' => 0];
    }
    $row['n'] = (int) $row['n'] + 1;
    $data[$key] = $row;
    attempts_write($data);
    return $row['n'] > $max;
}
