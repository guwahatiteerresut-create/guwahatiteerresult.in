<?php
/* language: PHP, file: app/routes.php
   Every endpoint the public pages and the admin panel call. The JSON shapes
   are identical to the Node build, so admin/assets/js keeps working untouched. */

declare(strict_types=1);

function clean_time($v, string $label): string
{
    $s = trim((string) ($v ?? ''));
    if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $s)) {
        throw new RuntimeException($label . ' must be HH:MM (24h)');
    }
    return $s;
}

function clean_round($v, string $label): ?string
{
    if ($v === null || $v === undefined_value() || $v === '') {
        return null;
    }
    $s = trim((string) $v);
    if (!preg_match('/^\d{1,2}$/', $s) || (int) $s > 99) {
        throw new RuntimeException($label . ' must be 0-99');
    }
    return str_pad((string) (int) $s, 2, '0', STR_PAD_LEFT);
}

/** PHP has no `undefined`; this keeps the port readable. */
function undefined_value()
{
    return "\0__undefined__";
}

function merge_settings(array $body, array $current): array
{
    $next = $current;

    if (array_key_exists('fr', $body) || array_key_exists('sr', $body)) {
        $next['fr'] = clean_time($body['fr'] ?? $next['fr'], 'First round');
        $next['sr'] = clean_time($body['sr'] ?? $next['sr'], 'Second round');
    }

    if (array_key_exists('theme', $body)) {
        if (!is_array($body['theme'])) {
            throw new RuntimeException('theme must be an object.');
        }
        foreach ($body['theme'] as $k => $v) {
            if (!array_key_exists($k, default_theme())) {
                throw new RuntimeException('Unknown theme key: ' . $k);
            }
            if ($v !== null && $v !== '') {
                if (!is_string($v) || !preg_match(HEX_COLOUR, $v)) {
                    throw new RuntimeException($k . ' must be a hex colour like #00695c.');
                }
                $next['theme'][$k] = strtolower($v);
            }
        }
    }

    if (array_key_exists('site', $body)) {
        if (!is_array($body['site'])) {
            throw new RuntimeException('site must be an object.');
        }
        foreach ($body['site'] as $k => $v) {
            if (!array_key_exists($k, default_site())) {
                throw new RuntimeException('Unknown site field: ' . $k);
            }
            $max = in_array($k, ['phone', 'email', 'whatsapp', 'telegram'], true) ? 120 : 300;
            $next['site'][$k] = clean_text($v, $max, $k);
        }
    }

    if (array_key_exists('pages', $body)) {
        if (!is_array($body['pages'])) {
            throw new RuntimeException('pages must be an object.');
        }
        foreach ($body['pages'] as $k => $p) {
            if (!array_key_exists($k, default_pages())) {
                throw new RuntimeException('Unknown page: ' . $k);
            }
            if (!is_array($p)) {
                throw new RuntimeException('pages.' . $k . ' must be an object.');
            }
            foreach ($p as $f => $v) {
                if ($f !== 'title' && $f !== 'h1') {
                    throw new RuntimeException('Unknown page field: ' . $f);
                }
                $next['pages'][$k][$f] = clean_text($v, 200, $k . '.' . $f);
            }
        }
    }

    return $next;
}

function upsert_row(array &$store, string $date, ?string $r1, ?string $r2, $status): array
{
    $index = null;
    foreach ($store['results'] as $i => $r) {
        if ($r['date'] === $date) {
            $index = $i;
            break;
        }
    }
    if ($index === null) {
        $store['results'][] = ['date' => $date, 'r1' => null, 'r2' => null, 'status' => 'draft'];
        $index = count($store['results']) - 1;
    }
    if ($r1 !== null) {
        $store['results'][$index]['r1'] = $r1;
    }
    if ($r2 !== null) {
        $store['results'][$index]['r2'] = $r2;
    }
    if (in_array($status, STATUSES, true)) {
        $store['results'][$index]['status'] = $status;
    }
    return $store['results'][$index];
}

/* ---------- dispatcher ---------- */

function api_dispatch(string $path, string $method): void
{
    $ip = client_ip();
    $authed = is_authed();

    /* ----- public reads ----- */

    if ($path === '/api/results' && $method === 'GET') {
        json_out(200, public_snapshot(store_read()));
    }

    if ($path === '/api/settings' && $method === 'GET') {
        $store = store_read();
        json_out(200, ['settings' => $store['settings'], 'updated' => $store['updated']]);
    }

    if ($path === '/api/admin/results' && $method === 'GET') {
        require_auth();
        $store = store_read();
        $live = count(live_rows($store));
        $draft = 0;
        foreach ($store['results'] as $r) {
            if ($r['status'] === 'draft') {
                $draft++;
            }
        }
        json_out(200, [
            'updated' => $store['updated'],
            'settings' => $store['settings'],
            'results' => $store['results'],
            'counts' => ['total' => count($store['results']), 'live' => $live, 'draft' => $draft],
        ]);
    }

    /* ----- blog ----- */

    if ($path === '/api/posts' && $method === 'GET') {
        $store = store_read();
        $posts = array_values(array_filter($store['posts'], static fn ($p) => $p['status'] === 'live'));
        usort($posts, static fn ($a, $b) => strcmp(
            (string) ($b['updated'] ?? $b['created'] ?? ''),
            (string) ($a['updated'] ?? $a['created'] ?? '')
        ));
        $out = array_map(static fn ($p) => [
            'slug' => $p['slug'],
            'title' => $p['title'],
            'excerpt' => $p['excerpt'],
            'updated' => $p['updated'],
            'created' => $p['created'],
        ], $posts);
        json_out(200, ['posts' => $out]);
    }

    if (str_starts_with($path, '/api/posts/') && $method === 'GET') {
        $slug = rawurldecode(substr($path, strlen('/api/posts/')));
        $store = store_read();
        foreach ($store['posts'] as $p) {
            if ($p['slug'] === $slug && $p['status'] === 'live') {
                json_out(200, ['post' => $p]);
            }
        }
        json_out(404, ['error' => 'Post not found.']);
    }

    if ($path === '/api/admin/posts' && $method === 'GET') {
        require_auth();
        $store = store_read();
        $posts = $store['posts'];
        usort($posts, static fn ($a, $b) => strcmp(
            (string) ($b['updated'] ?? $b['created'] ?? ''),
            (string) ($a['updated'] ?? $a['created'] ?? '')
        ));
        json_out(200, ['posts' => $posts]);
    }

    /* ----- session ----- */

    if ($path === '/api/session' && $method === 'GET') {
        json_out(200, ['auth' => $authed, 'user' => $authed ? admin_username() : null]);
    }

    if ($path === '/api/login' && $method === 'POST') {
        $locked = login_lock($ip);
        if ($locked > 0) {
            json_out(429, [
                'error' => 'Too many wrong passwords. Locked for ' . (int) ceil($locked / 60) . ' more minute(s).',
            ], ['Retry-After' => (string) $locked]);
        }

        $body = read_json_body(4096);
        $givenUser = (string) ($body['username'] ?? '');
        $givenPass = (string) ($body['password'] ?? '');

        $userOk = safe_equal($givenUser, admin_username());
        $passOk = verify_password($givenPass);

        if (!($userOk && $passOk)) {
            note_failure($ip);
            usleep(400000);                    /* slow down guessing */
            json_out(401, ['error' => 'Wrong username or password.']);
        }

        clear_failures($ip);
        new_session(admin_username());
        json_out(200, ['ok' => true, 'user' => admin_username()]);
    }

    if ($path === '/api/logout' && $method === 'POST') {
        drop_session();
        json_out(200, ['ok' => true]);
    }

    /* ----- guarded writes ----- */

    $isWrite = in_array($path, [
        '/api/results', '/api/settings', '/api/backup', '/api/posts',
        '/api/admin/password', '/api/admin/purge-drafts',
    ], true)
        || str_starts_with($path, '/api/results/')
        || str_starts_with($path, '/api/posts/');

    if ($isWrite) {
        require_auth();
        if (!same_origin()) {
            json_out(403, ['error' => 'Cross-origin write refused.']);
        }
        if (write_throttled($ip)) {
            json_out(429, ['error' => 'Slow down — too many writes.']);
        }
    }

    /* POST /api/results — save or update one draw */
    if ($path === '/api/results' && $method === 'POST') {
        $body = read_json_body();
        $date = (string) ($body['date'] ?? '');
        if (!valid_date($date)) {
            json_out(400, ['error' => 'Date must be YYYY-MM-DD.']);
        }

        try {
            $r1 = clean_round($body['r1'] ?? null, '1st round');
            $r2 = clean_round($body['r2'] ?? null, '2nd round');
        } catch (RuntimeException $err) {
            json_out(400, ['error' => $err->getMessage()]);
        }
        if ($r1 === null && $r2 === null) {
            json_out(400, ['error' => 'Enter at least one round.']);
        }

        $status = $body['status'] ?? null;
        $row = store_commit(static function (array &$store) use ($date, $r1, $r2, $status) {
            return upsert_row($store, $date, $r1, $r2, $status);
        });
        $fresh = store_read();
        json_out(200, ['ok' => true, 'row' => $row, 'updated' => $fresh['updated']]);
    }

    /* POST /api/results/:date/status — publish or unpublish */
    if (str_starts_with($path, '/api/results/') && str_ends_with($path, '/status') && $method === 'POST') {
        $date = rawurldecode(substr($path, strlen('/api/results/'), -strlen('/status')));
        if (!valid_date($date)) {
            json_out(400, ['error' => 'Bad date.']);
        }
        $body = read_json_body(2048);
        $status = $body['status'] ?? null;
        if (!in_array($status, STATUSES, true)) {
            json_out(400, ['error' => 'status must be draft or live.']);
        }

        $row = store_commit(static function (array &$store) use ($date, $status) {
            foreach ($store['results'] as $i => $r) {
                if ($r['date'] === $date) {
                    if ($status === 'live' && $r['r1'] === null && $r['r2'] === null) {
                        throw new RuntimeException('Enter a number before publishing.');
                    }
                    $store['results'][$i]['status'] = $status;
                    return $store['results'][$i];
                }
            }
            throw new RuntimeException('No entry for that date.');
        });
        $fresh = store_read();
        json_out(200, ['ok' => true, 'row' => $row, 'updated' => $fresh['updated']]);
    }

    /* POST /api/settings — partial merge of times, theme, site text, page titles */
    if ($path === '/api/settings' && $method === 'POST') {
        $body = read_json_body();
        $store = store_read();
        try {
            $next = merge_settings($body, $store['settings']);
        } catch (RuntimeException $err) {
            json_out(400, ['error' => $err->getMessage()]);
        }
        store_commit(static function (array &$store) use ($next) {
            $store['settings'] = $next;
            return true;
        });
        json_out(200, ['ok' => true, 'settings' => $next]);
    }

    /* POST /api/posts — create or update a post */
    if ($path === '/api/posts' && $method === 'POST') {
        $body = read_json_body(80 * 1024);

        try {
            $title = clean_text($body['title'] ?? '', 140, 'Title');
            $excerpt = clean_text($body['excerpt'] ?? '', 300, 'Excerpt');
            $text = str_replace("\r\n", "\n", (string) ($body['body'] ?? ''));
            $text = trim($text);
            if (mb_strlen($title, 'UTF-8') < 3) {
                throw new RuntimeException('Title needs at least 3 characters.');
            }
            if ($text === '') {
                throw new RuntimeException('Post body is empty.');
            }
            if (mb_strlen($text, 'UTF-8') > 60000) {
                throw new RuntimeException('Post body is too long (60,000 chars max).');
            }
        } catch (RuntimeException $err) {
            json_out(400, ['error' => $err->getMessage()]);
        }

        $status = in_array($body['status'] ?? '', STATUSES, true) ? $body['status'] : 'draft';
        $original = trim((string) ($body['original'] ?? ''));

        $store = store_read();
        $existingIndex = null;
        if ($original !== '') {
            foreach ($store['posts'] as $i => $p) {
                if ($p['slug'] === $original) {
                    $existingIndex = $i;
                    break;
                }
            }
            if ($existingIndex === null) {
                json_out(404, ['error' => 'That post no longer exists.']);
            }
        }

        $slug = slugify(trim((string) ($body['slug'] ?? '')) !== '' ? $body['slug'] : $title);
        if ($slug === '') {
            json_out(400, ['error' => 'Could not build a URL from that title — set a slug.']);
        }

        $taken = false;
        foreach ($store['posts'] as $i => $p) {
            if ($p['slug'] === $slug && $i !== $existingIndex) {
                $taken = true;
                break;
            }
        }
        if ($taken) {
            if ($existingIndex !== null) {
                json_out(409, ['error' => 'Another post already uses that slug.']);
            }
            $n = 2;
            while (true) {
                $candidate = $slug . '-' . $n;
                $clash = false;
                foreach ($store['posts'] as $p) {
                    if ($p['slug'] === $candidate) {
                        $clash = true;
                        break;
                    }
                }
                if (!$clash) {
                    $slug = $candidate;
                    break;
                }
                $n++;
            }
        }

        $now = ist_now();
        $post = $existingIndex !== null
            ? $store['posts'][$existingIndex]
            : ['slug' => $slug, 'created' => $now, 'updated' => $now];

        $post['slug'] = $slug;
        $post['title'] = $title;
        $post['excerpt'] = $excerpt !== ''
            ? $excerpt
            : mb_substr(preg_replace('/\s+/', ' ', $text) ?? '', 0, 160, 'UTF-8');
        $post['body'] = $text;
        $post['status'] = $status;
        $post['updated'] = $now;

        store_commit(static function (array &$store) use ($post, $existingIndex) {
            if ($existingIndex === null) {
                $store['posts'][] = $post;
            } else {
                $store['posts'][$existingIndex] = $post;
            }
            return $post;
        });

        json_out(200, ['ok' => true, 'post' => $post]);
    }

    /* DELETE /api/posts/:slug */
    if (str_starts_with($path, '/api/posts/') && $method === 'DELETE') {
        $slug = rawurldecode(substr($path, strlen('/api/posts/')));
        $removed = store_commit(static function (array &$store) use ($slug) {
            $before = count($store['posts']);
            $store['posts'] = array_values(array_filter(
                $store['posts'],
                static fn ($p) => $p['slug'] !== $slug
            ));
            return $before - count($store['posts']);
        });
        if (!$removed) {
            json_out(404, ['error' => 'Post not found.']);
        }
        json_out(200, ['ok' => true, 'removed' => $removed]);
    }

    /* POST /api/backup */
    if ($path === '/api/backup' && $method === 'POST') {
        $store = store_read();
        json_out(200, ['ok' => true] + write_backup($store));
    }

    /* POST /api/admin/purge-drafts */
    if ($path === '/api/admin/purge-drafts' && $method === 'POST') {
        $snap = write_backup(store_read());
        $removed = store_commit(static function (array &$store) {
            $before = count($store['results']);
            $store['results'] = array_values(array_filter(
                $store['results'],
                static fn ($r) => $r['status'] !== 'draft'
            ));
            return $before - count($store['results']);
        });
        json_out(200, ['ok' => true, 'removed' => $removed, 'backup' => $snap['file']]);
    }

    /* POST /api/admin/password */
    if ($path === '/api/admin/password' && $method === 'POST') {
        $body = read_json_body(4096);
        $current = (string) ($body['current'] ?? '');
        $next = (string) ($body['next'] ?? '');

        if (!verify_password($current)) {
            json_out(401, ['error' => 'Current password is wrong.']);
        }
        if (strlen($next) < 8) {
            json_out(400, ['error' => 'New password must be at least 8 characters.']);
        }
        if (strlen($next) > 128) {
            json_out(400, ['error' => 'New password is too long.']);
        }

        set_password($next);
        drop_session();                    /* force a fresh sign-in */
        json_out(200, ['ok' => true]);
    }

    /* GET /api/admin/export */
    if ($path === '/api/admin/export' && $method === 'GET') {
        require_auth();
        if (write_throttled($ip, 20, 60)) {
            json_out(429, ['error' => 'Slow down — too many exports.']);
        }
        $file = store_paths()['db'];
        if (!is_file($file)) {
            store_write(store_read());
        }
        send_download($file, 'guwahatiteer-database-' . date('Y-m-d') . '.json');
    }

    /* DELETE /api/results/:date */
    if (str_starts_with($path, '/api/results/') && $method === 'DELETE') {
        $date = rawurldecode(substr($path, strlen('/api/results/')));
        if (!valid_date($date)) {
            json_out(400, ['error' => 'Bad date.']);
        }
        $removed = store_commit(static function (array &$store) use ($date) {
            $before = count($store['results']);
            $store['results'] = array_values(array_filter(
                $store['results'],
                static fn ($r) => $r['date'] !== $date
            ));
            return $before - count($store['results']);
        });
        if (!$removed) {
            json_out(404, ['error' => 'No entry for that date.']);
        }
        json_out(200, ['ok' => true, 'removed' => $removed]);
    }

    json_out(404, ['error' => 'Unknown endpoint.']);
}
