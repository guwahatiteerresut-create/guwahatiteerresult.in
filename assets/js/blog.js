/* language: JavaScript, file: assets/js/blog.js
   Blog listing + single-post rendering for /blog and /blog/<slug>.
   Body is plain text with a tiny markdown subset; it is rendered into DOM nodes
   (no innerHTML), so it is safe even if a body contains < or >. */

(function () {
  'use strict';

  function pad(n) { return String(n).padStart(2, '0'); }

  function fmtDate(v) {
    if (!v) return '';
    var d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    var dd = pad(d.getUTCDate());
    var mm = pad(d.getUTCMonth() + 1);
    var yyyy = d.getUTCFullYear();
    return dd + '.' + mm + '.' + yyyy;
  }

  function esc(s) { return String(s == null ? '' : s); }

  /* ---------- markdown-lite → DOM nodes ---------- */

  function inline(parent, text) {
    /* tokens: **bold**, *italic*, `code`, [label](url) */
    var re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
    var last = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      var tok = m[0];
      if (tok.slice(0, 2) === '**' && tok.slice(-2) === '**') {
        var b = document.createElement('strong');
        b.textContent = tok.slice(2, -2);
        parent.appendChild(b);
      } else if (tok.charAt(0) === '*' && tok.charAt(tok.length - 1) === '*') {
        var i = document.createElement('em');
        i.textContent = tok.slice(1, -1);
        parent.appendChild(i);
      } else if (tok.charAt(0) === '`') {
        var c = document.createElement('code');
        c.textContent = tok.slice(1, -1);
        parent.appendChild(c);
      } else {
        var mm = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        var a = document.createElement('a');
        a.textContent = mm ? mm[1] : tok;
        var href = mm ? mm[2] : '';
        if (/^https?:\/\//i.test(href)) {
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        } else {
          a.textContent = tok;
        }
        parent.appendChild(a);
      }
      last = m.index + tok.length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function renderBody(container, text) {
    container.innerHTML = '';
    var lines = String(text || '').split(/\n/);
    var i = 0;
    while (i < lines.length) {
      // skip blank lines
      if (lines[i].trim() === '') { i++; continue; }

      // heading
      var hm = lines[i].match(/^(#{1,3})\s+(.*)$/);
      if (hm) {
        var lvl = hm[1].length;
        var h = document.createElement('h' + (lvl === 1 ? 2 : lvl === 2 ? 3 : 4));
        inline(h, hm[2].trim());
        container.appendChild(h);
        i++;
        continue;
      }

      // blockquote
      if (lines[i].trim().charAt(0) === '>') {
        var bq = document.createElement('blockquote');
        var quoteLines = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '>') {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        inline(bq, quoteLines.join(' '));
        container.appendChild(bq);
        continue;
      }

      // list
      if (/^[-*]\s+/.test(lines[i].trim())) {
        var ul = document.createElement('ul');
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          var li = document.createElement('li');
          inline(li, lines[i].trim().replace(/^[-*]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // table
      if (lines[i].trim().charAt(0) === '|') {
        var rows = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '|') { rows.push(lines[i].trim()); i++; }
        var sepRe = /^\|[\s:\-|]+\|$/;
        var hasHead = rows.length > 1 && sepRe.test(rows[1]);
        var cellsOf = function (row) { return row.slice(1, -1).split('|'); };
        var tbl = document.createElement('table');
        tbl.className = 'post-table';
        var start = 0;
        if (hasHead) {
          var thead = document.createElement('thead');
          var htr = document.createElement('tr');
          cellsOf(rows[0]).forEach(function (c) {
            var th = document.createElement('th');
            inline(th, c.trim());
            htr.appendChild(th);
          });
          thead.appendChild(htr);
          tbl.appendChild(thead);
          start = 2;
        }
        var tbody = document.createElement('tbody');
        for (var ri = start; ri < rows.length; ri++) {
          var tr = document.createElement('tr');
          cellsOf(rows[ri]).forEach(function (c) {
            var td = document.createElement('td');
            inline(td, c.trim());
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        var twrap = document.createElement('div');
        twrap.className = 'table-wrap';
        twrap.appendChild(tbl);
        container.appendChild(twrap);
        continue;
      }

      // paragraph (collect consecutive non-blank, non-special lines)
      var para = [];
      while (i < lines.length && lines[i].trim() !== '' &&
             !/^(#{1,3})\s+/.test(lines[i].trim()) &&
             !/^[-*]\s+/.test(lines[i].trim()) &&
             lines[i].trim().charAt(0) !== '>' &&
             lines[i].trim().charAt(0) !== '|') {
        para.push(lines[i].trim());
        i++;
      }
      if (para.length) {
        var p = document.createElement('p');
        inline(p, para.join(' '));
        container.appendChild(p);
      }
    }
  }

  /* ---------- listing page ---------- */

  var listEl = document.getElementById('blog-list');
  if (listEl) {
    fetch('/api/posts', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        var posts = (j.posts || []);
        listEl.innerHTML = '';
        if (!posts.length) {
          var empty = document.createElement('p');
          empty.className = 'muted small';
          empty.textContent = 'No posts yet. Check back soon.';
          listEl.appendChild(empty);
          return;
        }
        posts.forEach(function (p) {
          var card = document.createElement('article');
          card.className = 'blog-card';

          var title = document.createElement('h2');
          var a = document.createElement('a');
          a.href = '/blog/' + encodeURIComponent(p.slug);
          a.textContent = p.title;
          title.appendChild(a);

          var meta = document.createElement('p');
          meta.className = 'post-meta small muted';
          meta.textContent = fmtDate(p.updated || p.created);

          var excerpt = document.createElement('p');
          excerpt.textContent = p.excerpt || '';

          var read = document.createElement('a');
          read.className = 'read-more';
          read.href = '/blog/' + encodeURIComponent(p.slug);
          read.textContent = 'Read more →';

          card.appendChild(title);
          card.appendChild(meta);
          if (p.excerpt) card.appendChild(excerpt);
          card.appendChild(read);
          listEl.appendChild(card);
        });
      })
      .catch(function () {
        listEl.innerHTML = '';
        var err = document.createElement('p');
        err.className = 'muted small';
        err.textContent = 'Could not load posts.';
        listEl.appendChild(err);
      });
  }

  /* ---------- single post page ---------- */

  var postEl = document.getElementById('post');
  if (postEl) {
    var slug = '';
    var m = location.pathname.match(/\/blog\/([^\/?#]+)/);
    if (m) slug = decodeURIComponent(m[1]);
    if (!slug) {
      // allow ?slug= fallback
      var q = new URLSearchParams(location.search);
      slug = q.get('slug') || '';
    }

    var titleEl = document.getElementById('post-title');
    var metaEl = document.getElementById('post-meta');
    var bodyEl = document.getElementById('post-body');

    if (!slug) {
      titleEl.textContent = 'Post not found';
      return;
    }

    fetch('/api/posts/' + encodeURIComponent(slug), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (j) {
        var post = j.post;
        document.title = post.title + ' — Guwahati Teer Blog';
        var h1 = document.querySelector('[data-page-h1]');
        if (h1) h1.textContent = post.title;
        if (metaEl) metaEl.textContent = fmtDate(post.updated || post.created);
        if (bodyEl) renderBody(bodyEl, post.body);
      })
      .catch(function () {
        if (titleEl) titleEl.textContent = 'Post not found';
        if (bodyEl) {
          bodyEl.innerHTML = '';
          var p = document.createElement('p');
          p.className = 'muted small';
          p.textContent = 'This post does not exist or is not published.';
          bodyEl.appendChild(p);
        }
      });
  }
})();
