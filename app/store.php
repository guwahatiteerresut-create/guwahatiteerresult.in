<?php
/* language: PHP, file: app/store.php
   The whole database is one JSON document, written atomically under an
   exclusive lock. No MySQL to provision — a PHP host with a writable
   database/ folder is enough.

   database/database.json   canonical store (denied over HTTP)
   database/backups/*.json  snapshots taken before destructive actions
   data/results.json        live-only snapshot, safe to serve statically */

declare(strict_types=1);

const HEX_COLOUR = '/^#[0-9a-fA-F]{6}$/';
const STATUSES = ['draft', 'live'];

function store_paths(): array
{
    return [
        'db' => ROOT . '/database/database.json',
        'lock' => ROOT . '/database/.store.lock',
        'backups' => ROOT . '/database/backups',
        'public' => ROOT . '/data/results.json',
        'seed' => ROOT . '/data/results.json',
    ];
}

function lock_handle(): mixed
{
    static $fp = null;
    if ($fp === null) {
        $dir = ROOT . '/database';
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
        $fp = fopen(store_paths()['lock'], 'c');
        if ($fp === false) {
            throw new RuntimeException('Could not open the store lock.');
        }
    }
    return $fp;
}

function lock_acquire(): void
{
    if (!flock(lock_handle(), LOCK_EX)) {
        throw new RuntimeException('Could not lock the store.');
    }
}

function lock_release(): void
{
    flock(lock_handle(), LOCK_UN);
}

/* ---------- defaults ---------- */

function default_theme(): array
{
    return ['brand' => '#00695c', 'deep' => '#004d40', 'mid' => '#00897b', 'soft' => '#e0f2f1', 'line' => '#b2dfdb'];
}

function default_site(): array
{
    return [
        'name' => 'Guwahati Teer Result',
        'brandName' => 'GuwahatiTeerResult',
        'domain' => 'guwahatiteerresult.in',
        'ticker1' => 'Guwahati Teer Result: numbers posted the minute each round closes',
        'ticker2' => 'First round 4:00 PM • Second round 5:00 PM • no draw on Sunday',
        'ticker3' => 'Common number, house-ending and previous result list updated daily',
        'notice' => 'Results are logged after each round closes. No draw on Sunday.',
        'footer' => 'We do not conduct draws, accept stakes or hold money. Play responsibly.',
        'phone' => '', 'email' => '', 'whatsapp' => '', 'telegram' => '',
    ];
}

function default_pages(): array
{
    return [
        'home' => ['title' => 'Guwahati Teer Result Today {date} | Teer Common Number | Previous Result List', 'h1' => 'Guwahati Teer Result Today {date} | Teer Common Number | Previous Result List'],
        'history' => ['title' => 'Guwahati Teer Result History — All Previous Results', 'h1' => 'Guwahati Teer Result History'],
        'record' => ['title' => 'Guwahati Teer Result Record — Full Draw History', 'h1' => 'Guwahati Teer Result Record'],
        'target' => ['title' => 'Guwahati Teer Target Number — Chart & Reference', 'h1' => 'Guwahati Teer Target Number'],
        'about' => ['title' => 'About Guwahati Teer — How the Draw Works', 'h1' => 'About Guwahati Teer'],
        'contact' => ['title' => 'Contact — Guwahati Teer Result', 'h1' => 'Contact'],
        'blog' => ['title' => 'Guwahati Teer Blog — News & Guides', 'h1' => 'Guwahati Teer Blog'],
    ];
}

function default_settings(): array
{
    return ['fr' => '16:00', 'sr' => '17:00', 'theme' => default_theme(), 'site' => default_site(), 'pages' => default_pages()];
}

function empty_store(): array
{
    return ['updated' => null, 'settings' => default_settings(), 'results' => [], 'posts' => []];
}

/* ---------- normalise / hydrate ---------- */

function normalise_settings($raw): array
{
    $s = is_array($raw) ? $raw : [];
    $out = default_settings();

    if (isset($s['fr']) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string) $s['fr'])) {
        $out['fr'] = (string) $s['fr'];
    }
    if (isset($s['sr']) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string) $s['sr'])) {
        $out['sr'] = (string) $s['sr'];
    }
    if (isset($s['theme']) && is_array($s['theme'])) {
        foreach (array_keys(default_theme()) as $k) {
            $v = $s['theme'][$k] ?? null;
            if (is_string($v) && preg_match(HEX_COLOUR, $v)) {
                $out['theme'][$k] = strtolower($v);
            }
        }
    }
    if (isset($s['site']) && is_array($s['site'])) {
        foreach (array_keys(default_site()) as $k) {
            $v = $s['site'][$k] ?? null;
            if (is_string($v)) {
                $out['site'][$k] = mb_substr($v, 0, 400, 'UTF-8');
            }
        }
    }
    if (isset($s['pages']) && is_array($s['pages'])) {
        foreach (array_keys(default_pages()) as $k) {
            $p = $s['pages'][$k] ?? null;
            if (!is_array($p)) {
                continue;
            }
            foreach (['title', 'h1'] as $f) {
                $v = $p[$f] ?? null;
                if (is_string($v) && trim($v) !== '') {
                    $out['pages'][$k][$f] = mb_substr($v, 0, 200, 'UTF-8');
                }
            }
        }
    }
    return $out;
}

function hydrate_post($p): ?array
{
    if (!is_array($p)) {
        return null;
    }
    $slug = (string) ($p['slug'] ?? '');
    if (!preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) || strlen($slug) > 80) {
        return null;
    }
    $title = mb_substr((string) ($p['title'] ?? ''), 0, 140, 'UTF-8');
    if ($title === '') {
        return null;
    }
    return [
        'slug' => $slug,
        'title' => $title,
        'excerpt' => mb_substr((string) ($p['excerpt'] ?? ''), 0, 300, 'UTF-8'),
        'body' => mb_substr((string) ($p['body'] ?? ''), 0, 60000, 'UTF-8'),
        'status' => in_array($p['status'] ?? '', STATUSES, true) ? $p['status'] : 'draft',
        'created' => $p['created'] ?? null,
        'updated' => $p['updated'] ?? null,
    ];
}

function hydrate($parsed): array
{
    $rows = is_array($parsed['results'] ?? null) ? $parsed['results'] : [];
    $out = empty_store();
    $out['updated'] = $parsed['updated'] ?? null;
    $out['settings'] = normalise_settings($parsed['settings'] ?? []);
    foreach ($rows as $r) {
        if (!is_array($r) || !valid_date($r['date'] ?? null)) {
            continue;
        }
        $out['results'][] = [
            'date' => $r['date'],
            'r1' => (is_string($r['r1'] ?? null) && preg_match('/^\d{2}$/', $r['r1'])) ? $r['r1'] : null,
            'r2' => (is_string($r['r2'] ?? null) && preg_match('/^\d{2}$/', $r['r2'])) ? $r['r2'] : null,
            'status' => in_array($r['status'] ?? '', STATUSES, true) ? $r['status'] : 'live',
        ];
    }
    $posts = is_array($parsed['posts'] ?? null) ? $parsed['posts'] : [];
    foreach ($posts as $p) {
        $post = hydrate_post($p);
        if ($post !== null) {
            $out['posts'][] = $post;
        }
    }
    return $out;
}

/* ---------- read / write ---------- */

function store_read_raw(): array
{
    $paths = store_paths();

    if (is_file($paths['db'])) {
        $raw = @file_get_contents($paths['db']);
        if ($raw !== false && $raw !== '') {
            $parsed = json_decode($raw, true);
            if (is_array($parsed)) {
                return hydrate($parsed);
            }
        }
        @rename($paths['db'], $paths['db'] . '.corrupt-' . date('Ymd-His'));
    }

    if (is_file($paths['seed'])) {
        $parsed = json_decode((string) @file_get_contents($paths['seed']), true);
        if (is_array($parsed)) {
            $store = hydrate($parsed);
            store_write_raw($store);
            return $store;
        }
    }

    return empty_store();
}

function store_read(): array
{
    lock_acquire();
    try {
        return store_read_raw();
    } finally {
        lock_release();
    }
}

function live_rows(array $store): array
{
    return array_values(array_filter($store['results'], static fn ($r) => ($r['status'] ?? 'live') === 'live'));
}

function public_snapshot(array $store): array
{
    return ['updated' => $store['updated'], 'settings' => $store['settings'], 'results' => live_rows($store)];
}

function store_write_raw(array $store): void
{
    $paths = store_paths();

    usort($store['results'], static fn ($a, $b) => strcmp($b['date'], $a['date']));
    $store['updated'] = ist_now();

    foreach ([dirname($paths['db']), dirname($paths['public'])] as $dir) {
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
    }

    $body = json_encode($store, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    $tmp = $paths['db'] . '.tmp';
    if (file_put_contents($tmp, $body, LOCK_EX) === false) {
        throw new RuntimeException('Could not write the database.');
    }
    @chmod($tmp, 0600);
    if (!rename($tmp, $paths['db'])) {
        throw new RuntimeException('Could not replace the database.');
    }

    $pub = json_encode(public_snapshot($store), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    $pubTmp = $paths['public'] . '.tmp';
    if (file_put_contents($pubTmp, $pub, LOCK_EX) !== false) {
        @rename($pubTmp, $paths['public']);
    }
}

function store_write(array $store): void
{
    lock_acquire();
    try {
        store_write_raw($store);
    } finally {
        lock_release();
    }
}

function store_commit(callable $mutate)
{
    lock_acquire();
    try {
        $store = store_read_raw();
        $out = $mutate($store);
        store_write_raw($store);
        return $out;
    } finally {
        lock_release();
    }
}

function write_backup(array $store): array
{
    $paths = store_paths();
    if (!is_dir($paths['backups'])) {
        mkdir($paths['backups'], 0755, true);
    }
    $name = 'database-' . date('Ymd-His') . '-' . bin2hex(random_bytes(4)) . '.json';
    $file = $paths['backups'] . '/' . $name;
    file_put_contents(
        $file,
        json_encode($store, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n",
        LOCK_EX
    );
    return ['file' => $name, 'rows' => count($store['results'])];
}
