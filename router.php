<?php
/* language: PHP, file: router.php
   Dev-server router so `php -S 127.0.0.1:8080 router.php` behaves like the
   Apache .htaccess on the real host. Not used in production. */

declare(strict_types=1);

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) && $path !== '' ? $path : '/';

/* API goes straight to the front controller */
if (str_starts_with($path, '/api')) {
    require __DIR__ . '/api.php';
    return true;
}

/* private folders are never served, even on a dev box */
if (preg_match('#^/(app|config|database)(/|$)#', $path)) {
    http_response_code(403);
    header('Content-Type: text/plain');
    echo "Forbidden\n";
    return true;
}

$routes = [
    '/' => '/index.html',
    '/history' => '/history.html',
    '/record' => '/record.html',
    '/target' => '/target-numbers.html',
    '/about' => '/about.html',
    '/contact' => '/contact.html',
    '/blog' => '/blog.html',
    '/admin' => '/admin/index.html',
    '/admin/' => '/admin/index.html',
    '/admin/login' => '/admin/pages/login.html',
    '/admin/dashboard' => '/admin/pages/dashboard.html',
    '/login' => '/admin/pages/login.html',
    '/dashboard' => '/admin/pages/dashboard.html',
];

$trimmed = rtrim($path, '/');
if ($trimmed === '') {
    $trimmed = '/';
}

if (isset($routes[$path])) {
    readfile(__DIR__ . $routes[$path]);
    return true;
}
if (isset($routes[$trimmed])) {
    readfile(__DIR__ . $routes[$trimmed]);
    return true;
}

/* /blog/<slug> renders the post template; the slug is read client-side */
if (preg_match('#^/blog/[^/]+/?$#', $path)) {
    readfile(__DIR__ . '/blog-post.html');
    return true;
}

/* real files (css, js, images, json) are served as-is */
$file = __DIR__ . $path;
if ($path !== '/' && is_file($file) && strpos($path, '..') === false) {
    return false;
}

http_response_code(404);
readfile(__DIR__ . '/404.html');
return true;
