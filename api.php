<?php
/* language: PHP, file: api.php
   Single entry point for /api/*. The .htaccess rewrite sends every API path
   here; nothing else in the app folder is web-reachable. */

declare(strict_types=1);

define('ROOT', __DIR__);

require ROOT . '/app/http.php';
require ROOT . '/app/config.php';
require ROOT . '/app/store.php';
require ROOT . '/app/auth.php';
require ROOT . '/app/routes.php';

/* first boot writes config/config.php with a hashed password */
ensure_config();

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) && $path !== '' ? $path : '/';
$path = rtrim($path, '/');
if ($path === '') {
    $path = '/';
}

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

/* only the API lives here */
if (!str_starts_with($path, '/api')) {
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"error":"Unknown endpoint."}';
    exit;
}

/* a small allowlist keeps stray methods from reaching the router */
if (!in_array($method, ['GET', 'POST', 'DELETE'], true)) {
    json_out(405, ['error' => 'Method not allowed.']);
}

try {
    api_dispatch($path, $method);
} catch (Throwable $err) {
    error_log('api error: ' . get_class($err));
    json_out(500, ['error' => 'Something went wrong. Try again.']);
}
