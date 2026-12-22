/* ===== Shared (base.html) ===== */
  /* Shared helpers: dates, one-click status, toasts, undoable delete */
  (function () {
    var now = new Date();
    var t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    // Tell the server the user's own "today" (it may run in another time zone)
    var pad = function (n) { return String(n).padStart(2, '0'); };
    document.cookie = 'taskat_today=' + now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
                      '; path=/; max-age=86400; SameSite=Lax';

    var LABELS = { pending: 'Pending', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
    var T = window.Taskat = {};

    T.isOpen = function (status) { return status === 'pending' || status === 'in_progress'; };

    // whole days from today until the ISO date (negative = past)
    T.daysUntil = function (iso) {
      if (!iso) return null;
      var p = iso.split('-');
      return Math.round((new Date(p[0], p[1] - 1, p[2]) - t0) / 86400000);
    };

    // { text, late } for an open task that has a due date, otherwise null
    T.note = function (iso, status) {
      var d = T.daysUntil(iso);
      if (d === null || !T.isOpen(status)) return null;
      if (d < 0)   return { text: -d + (d === -1 ? ' day late' : ' days late'), late: true };
      if (d === 0) return { text: 'Today', late: false };
      if (d === 1) return { text: 'Tomorrow', late: false };
      return { text: 'In ' + d + ' days', late: false };
    };

    // Pages listen to this to recount things (status changed, row hidden or removed)
    T.changed = function (el) {
      document.dispatchEvent(new CustomEvent('taskat:change', { detail: { el: el } }));
    };

    /* ----- network ----- */
    T.csrf = function () {
      var m = document.querySelector('meta[name="csrf-token"]');
      return m ? m.content : '';
    };
    T.post = function (url, data) {
      return fetch(url, {
        method: 'POST', credentials: 'same-origin',
        headers: {
          'X-CSRFToken': T.csrf(), 'X-Requested-With': 'XMLHttpRequest',
          'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams(data || {})
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    };

    /* ----- toast ----- */
    var box = null;
    T.toast = function (message, opts) {
      opts = opts || {};
      if (!box) {
        box = document.createElement('div');
        box.className = 'toasts';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        document.body.appendChild(box);
      }
      var el = document.createElement('div');
      el.className = 'toast';
      var text = document.createElement('span');
      text.textContent = message;
      el.appendChild(text);

      var timer = null;
      function close() { clearTimeout(timer); if (el.parentNode) el.parentNode.removeChild(el); }

      if (opts.action) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = opts.action;
        b.addEventListener('click', function () { close(); if (opts.onAction) opts.onAction(); });
        el.appendChild(b);
      }
      box.appendChild(el);
      timer = setTimeout(function () { close(); if (opts.onExpire) opts.onExpire(); }, opts.duration || 5000);
      return { close: close };
    };

    /* ----- one-click status ----- */
    T.applyStatus = function (box, status, animate) {
      var title = box.dataset.title || '';
      box.dataset.status = status;
      ['pending', 'in_progress', 'completed', 'cancelled'].forEach(function (s) { box.classList.remove(s); });
      box.classList.add(status);

      box.querySelectorAll('.mark-btn').forEach(function (btn) {
        btn.dataset.status = status;
        btn.setAttribute('aria-pressed', String(status === 'completed'));
        btn.setAttribute('aria-label', status === 'completed'
          ? 'Reopen task: ' + title : 'Mark as completed: ' + title);
        if (animate && status === 'completed') {
          btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
        }
      });

      var st = box.querySelector('.row-sub [class^="st-"]');
      if (st) { st.className = 'st-' + status; st.textContent = LABELS[status]; }

      var noteEl = box.querySelector('.due-note');
      if (noteEl) {
        var n = T.note(box.dataset.due, status);
        noteEl.textContent = n ? n.text : '';
        box.classList.toggle('is-late', !!(n && n.late));
      }
      T.changed(box);
    };

    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-toggle-status]');
      if (!btn) return;
      var box = btn.closest('[data-status-url]');
      if (!box) return;
      e.preventDefault();

      var from = box.dataset.status;
      var to = from === 'completed' ? 'pending' : 'completed';
      T.applyStatus(box, to, true);                       // instant, then confirm with the server

      T.post(box.dataset.statusUrl, { status: to }).then(function (d) {
        if (d.status !== to) T.applyStatus(box, d.status, false);
      }).catch(function () {
        T.applyStatus(box, from, false);
        T.toast("Couldn't update the task. Try again.");
      });
    });

    /* ----- delete with undo ----- */
    // The task is only deleted when the toast runs out. The pending delete lives in
    // sessionStorage, so it also survives the redirect from a task page to the list.
    var KEY = 'taskat-pending-delete';
    var pending = null, leavingOnPurpose = false;

    function rowFor(url) { return document.querySelector('[data-delete-url="' + url + '"].task-row'); }
    function hideRow(url, on) {
      var r = rowFor(url);
      if (r) { r.classList.toggle('is-deleting', on); T.changed(r); }
    }
    function store(p) { try { p ? sessionStorage.setItem(KEY, JSON.stringify(p)) : sessionStorage.removeItem(KEY); } catch (e) {} }

    function commit(p) {
      store(null); pending = null;
      T.post(p.url).then(function () {
        var r = rowFor(p.url);
        if (r) { r.remove(); T.changed(document); }
      }).catch(function () {
        hideRow(p.url, false);
        T.toast("Couldn't delete the task. Try again.");
      });
    }

    function schedule(p) {
      if (pending) commit(pending);            // only one undo at a time
      pending = p; store(p);
      hideRow(p.url, true);
      T.toast(p.label, {
        action: 'Undo',
        duration: Math.max(0, p.deadline - Date.now()),
        onAction: function () { hideRow(p.url, false); pending = null; store(null); },
        onExpire: function () { if (pending && pending.url === p.url) commit(pending); }
      });
    }

    T.deleteWithUndo = function (url, title, redirect) {
      schedule({ url: url, label: 'Task deleted.', deadline: Date.now() + 6000 });
      if (redirect) { leavingOnPurpose = true; window.location.href = redirect; }
    };

    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-delete-row], [data-delete-page]');
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      var holder = a.closest('[data-delete-url]');
      T.deleteWithUndo(holder.dataset.deleteUrl, holder.dataset.title, a.dataset.redirect);
    });

    // Leaving the page for good while a delete is pending: finish the delete
    window.addEventListener('pagehide', function () {
      if (!pending || leavingOnPurpose) return;
      var fd = new FormData();
      fd.append('csrfmiddlewaretoken', T.csrf());
      navigator.sendBeacon(pending.url, fd);
      store(null);
    });

    // Arriving on a page with a pending delete (after the redirect): carry on
    try {
      var saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (saved && saved.url) {
        if (saved.deadline <= Date.now()) { commit(saved); }
        else { schedule(saved); }
      }
    } catch (e) {}

    /* ----- relative due dates on every list row ----- */
    document.querySelectorAll('[data-task]').forEach(function (row) {
      var n = T.note(row.dataset.due, row.dataset.status);
      var el = row.querySelector('.due-note');
      if (n && el) {
        el.textContent = n.text;
        if (n.late) row.classList.add('is-late');
      }
    });

    /* ----- account menu ----- */
    (function () {
      var wrap = document.getElementById('account');
      if (!wrap) return;
      var btn = document.getElementById('accountBtn');
      var menu = document.getElementById('accountMenu');
      function setOpen(open, focusBtn) {
        menu.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        if (open) { var first = menu.querySelector('a, button'); if (first) first.focus(); }
        else if (focusBtn) btn.focus();
      }
      btn.addEventListener('click', function () { setOpen(menu.hidden); });
      document.addEventListener('click', function (e) { if (!menu.hidden && !wrap.contains(e.target)) setOpen(false); });
      document.addEventListener('keydown', function (e) {
        if (menu.hidden) return;
        if (e.key === 'Escape') { setOpen(false, true); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          var items = Array.prototype.slice.call(menu.querySelectorAll('a, button'));
          var i = items.indexOf(document.activeElement);
          i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
          items[i].focus();
        }
      });
    })();

    /* ----- theme toggle ----- */
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var root = document.documentElement;
        var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        root.setAttribute('data-theme', next);
        try { localStorage.setItem('taskat-theme', next); } catch (e) {}
      });
    });
  })();

/* ===== templates/accounts/login.html ===== */
if (document.body.classList.contains('page-login')) {
  // Show or hide the password
  (function () {
    var input = document.getElementById('password');
    var btn   = document.getElementById('togglePassword');
    var icon  = document.getElementById('eyeIcon');

    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      icon.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  })();
}

/* ===== templates/accounts/signup.html ===== */
if (document.body.classList.contains('page-signup')) {
  // Show or hide each password field
  document.querySelectorAll('.toggle-password').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.dataset.target);
      var use = btn.querySelector('use');
      var show = input.type === 'password';

      input.type = show ? 'text' : 'password';
      use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });
}

/* ===== templates/planner/home.html ===== */
if (document.body.classList.contains('page-home')) {
  (function () {
    var root = document.getElementById('today');
    var hero = document.getElementById('upNext');

    /* ----- headline: relative due text ----- */
    if (hero) {
      var due = document.getElementById('unDue');
      var note = Taskat.note(hero.dataset.due, hero.dataset.status);
      if (hero.dataset.due) {
        due.textContent = (note ? note.text + ', ' : 'Due ') + due.dataset.label;
        if (note && note.late) due.className = 'late';
      }
    }

    /* ----- week strip + groups ----- */
    var week = document.getElementById('week');
    var filter = null;                       // null, 'late' or 'YYYY-MM-DD'
    var reloadTimer = null;

    function rows() { return Array.prototype.slice.call(document.querySelectorAll('.task-row')); }
    function isLive(r) {
      return Taskat.isOpen(r.dataset.status) && !r.classList.contains('is-deleting') && !r.classList.contains('leaving');
    }
    function matches(r) {
      if (!filter) return true;
      if (filter === 'late') return Taskat.daysUntil(r.dataset.due) < 0 && !!r.dataset.due;
      return r.dataset.due === filter;
    }

    function render() {
      if (!week) return;
      var all = rows().filter(isLive);
      var filtering = !!filter;
      root.classList.toggle('filtering', filtering);

      // counts on the strip
      var lateCount = all.filter(function (r) { return r.dataset.due && Taskat.daysUntil(r.dataset.due) < 0; }).length;
      week.querySelectorAll('.day').forEach(function (btn) {
        var key = btn.dataset.day;
        var n = key === 'late' ? lateCount : all.filter(function (r) { return r.dataset.due === key; }).length;
        if (key === 'late') {
          btn.hidden = n === 0;
          btn.querySelector('.dnum').textContent = n;
        } else {
          btn.querySelector('.dcount').textContent = n ? n + ' due' : 'Free';
          btn.dataset.has = n ? '1' : '';
        }
        btn.setAttribute('aria-pressed', String(filter === key));
      });
      if (filter === 'late' && lateCount === 0) { filter = null; filtering = false; root.classList.remove('filtering'); }

      // which rows show
      var visibleTotal = 0;
      rows().forEach(function (r) { r.hidden = !(isLive(r) && matches(r)); });

      document.querySelectorAll('.group').forEach(function (g) {
        var shown = Array.prototype.filter.call(g.querySelectorAll('.task-row'), function (r) {
          return !r.hidden && !r.classList.contains('is-deleting') && (filtering || !r.classList.contains('is-hero'));
        }).length;
        g.hidden = shown === 0;
        g.querySelector('.gcount').textContent = shown;
        visibleTotal += shown;
      });

      var note = document.getElementById('weekNote');
      note.hidden = !filtering;
      if (filtering) {
        var btn = week.querySelector('[data-day="' + filter + '"]');
        document.getElementById('weekNoteText').textContent =
          filter === 'late' ? 'Showing late tasks' : 'Showing ' + btn.querySelector('.dname').textContent + ' ' + btn.querySelector('.dnum').textContent;
      }
      document.getElementById('dayEmpty').hidden = !(filtering && visibleTotal === 0);
    }

    if (week) {
      week.addEventListener('click', function (e) {
        var btn = e.target.closest('.day');
        if (!btn) return;
        filter = filter === btn.dataset.day ? null : btn.dataset.day;
        render();
      });
      document.getElementById('clearFilter').addEventListener('click', function () { filter = null; render(); });
    }

    /* ----- reacting to changes ----- */
    document.addEventListener('taskat:change', function (e) {
      var el = e.detail.el;

      // The headline task was marked done: let the title fade, then show the next one
      if (el === hero) {
        var title = document.getElementById('unTitle');
        var done = hero.dataset.status === 'completed';
        title.classList.toggle('done', done);
        document.getElementById('unDone').lastChild.textContent = done ? 'Done' : 'Mark done';
        clearTimeout(reloadTimer);
        if (done) reloadTimer = setTimeout(function () { window.location.reload(); }, 1100);
        return;
      }

      // A row was completed: fade it out, then take it off the page
      if (el && el.classList && el.classList.contains('task-row') && el.dataset.status === 'completed') {
        el.classList.add('leaving');
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); render(); }, 450);
        return;
      }
      render();
    });

    render();
  })();
}

/* ===== templates/planner/subject_detail.html ===== */
if (document.body.classList.contains('page-subject-detail')) {
  (function () {
    var tabs = document.querySelectorAll('.filter-btn');
    var none = document.getElementById('noFilterResults');
    var active = 'all';

    function live() {
      return Array.prototype.filter.call(document.querySelectorAll('.task-row'),
        function (r) { return !r.classList.contains('is-deleting'); });
    }

    function update() {
      var rows = live();
      var counts = { all: rows.length, pending: 0, in_progress: 0, completed: 0, cancelled: 0 };
      var visible = 0;

      rows.forEach(function (row) {
        var s = row.dataset.status;
        if (counts[s] !== undefined) counts[s]++;
        var show = active === 'all' || s === active;
        row.hidden = !show;
        if (show) visible++;
      });

      document.querySelectorAll('[data-count]').forEach(function (el) { el.textContent = counts[el.dataset.count]; });

      var percent = rows.length ? Math.round(counts.completed / rows.length * 100) : 0;
      document.getElementById('totalTasks').textContent = rows.length;
      document.getElementById('doneCount').textContent = counts.completed;
      document.getElementById('percentText').textContent = percent + '%';
      document.getElementById('progressBar').style.width = percent + '%';
      if (none) none.hidden = visible !== 0;
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        active = tab.dataset.filter;
        tabs.forEach(function (t) { t.classList.toggle('active', t === tab); });
        update();
      });
    });

    document.addEventListener('taskat:change', update);
    update();
  })();
}

/* ===== templates/planner/subject_form.html ===== */
if (document.body.classList.contains('page-subject-form')) {
  (function () {
    var nameInput   = document.getElementById('name');
    var descInput   = document.getElementById('description');
    var colorValue  = document.getElementById('colorValue');
    var colorPicker = document.getElementById('colorPicker');
    var colorName   = document.getElementById('colorName');
    var swatches    = document.querySelectorAll('.swatch');

    var nameCount = document.getElementById('nameCount');
    var pvCard    = document.getElementById('pvCard');
    var pvName    = document.getElementById('pvName');
    var pvDesc    = document.getElementById('pvDesc');

    function updateText() {
      nameCount.textContent = nameInput.value.length;
      pvName.textContent = nameInput.value.trim() || 'Subject name';
      pvDesc.textContent = descInput.value.trim() || 'No description yet.';
    }

    function setColor(hex) {
      colorValue.value = hex;
      colorPicker.value = hex;
      pvCard.style.setProperty('--c', hex);

      var label = 'Custom';
      swatches.forEach(function (swatch) {
        var active = swatch.dataset.color.toLowerCase() === hex.toLowerCase();
        swatch.classList.toggle('selected', active);
        swatch.setAttribute('aria-pressed', String(active));
        if (active) label = swatch.dataset.name;
      });
      colorName.textContent = label;
    }

    nameInput.addEventListener('input', updateText);
    descInput.addEventListener('input', updateText);

    swatches.forEach(function (swatch) {
      swatch.addEventListener('click', function () { setColor(swatch.dataset.color); });
    });

    colorPicker.addEventListener('input', function () { setColor(colorPicker.value); });

    updateText();
    setColor(colorValue.value);
  })();
}

/* ===== templates/planner/subject_list.html ===== */
if (document.body.classList.contains('page-subject-list')) {
  (function () {
    var input = document.getElementById('searchInput');
    if (!input) return;
    var cards = document.querySelectorAll('.subject-row');
    var none = document.getElementById('noResults');

    input.addEventListener('input', function () {
      var text = input.value.toLowerCase().trim();
      var visible = 0;
      cards.forEach(function (card) {
        var match = card.dataset.name.indexOf(text) !== -1;
        card.hidden = !match;
        if (match) visible++;
      });
      none.hidden = visible !== 0;
    });
  })();
}

/* ===== templates/planner/task_detail.html ===== */
if (document.body.classList.contains('page-task-detail')) {
  (function () {
    var card = document.getElementById('taskCard');
    var LABELS = { pending: 'Pending', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };

    /* ----- due date notes + status display (also runs after a status change) ----- */
    function refresh() {
      var status = card.dataset.status;
      var n = Taskat.note(card.dataset.due, status);

      var dueNote = document.getElementById('dueNote');
      if (dueNote) dueNote.textContent = n ? n.text : '';
      document.getElementById('latePill').textContent = n && n.late ? n.text : '';
      document.getElementById('overdueAlert').hidden = !(n && n.late);
      document.getElementById('dueBox').classList.toggle('late', !!(n && n.late));

      document.getElementById('statusLabel').textContent = LABELS[status];
      document.getElementById('statusText').className = 'st st-' + status;
      document.getElementById('statusMark').setAttribute('class', 'mark mark-' + status);
      document.getElementById('statusUse').setAttribute('href', '#st-' + status);

      var title = document.getElementById('detailTitle');
      title.classList.toggle('finished', status === 'completed' || status === 'cancelled');
      title.classList.toggle('cancelled', status === 'cancelled');

      document.getElementById('doneBtnText').textContent = status === 'completed' ? 'Reopen' : 'Mark done';

      var open = Taskat.isOpen(status);
      document.getElementById('focus').hidden = !open;
      if (!open) stopFocus();
    }

    /* ----- focus timer ----- */
    var KEY = 'taskat-focus';
    var taskId = card.dataset.taskId;
    var baseTitle = document.title;
    var minutes = parseInt(document.getElementById('focus').dataset.default, 10) || 25;   // set in Settings
    var run = null;               // { total, endsAt | null, remaining | null }
    var tick = null;
    var audio = null;

    var el = {
      idle: document.getElementById('focusIdle'), runBox: document.getElementById('focusRun'),
      done: document.getElementById('focusDone'), timer: document.getElementById('timer'),
      bar: document.getElementById('focusBar'), pause: document.getElementById('focusPause')
    };

    function unlockAudio() {
      try {
        if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
        if (audio.state === 'suspended') audio.resume();
      } catch (e) {}
    }
    function beep() {
      if (!audio) return;
      [0, 0.3].forEach(function (t, i) {
        var o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + t;
        o.frequency.value = i ? 660 : 880;
        o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.2, at + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
        o.start(at); o.stop(at + 0.55);
      });
    }

    function save() {
      try {
        if (run) localStorage.setItem(KEY, JSON.stringify({ task: taskId, total: run.total, endsAt: run.endsAt, remaining: run.remaining }));
        else localStorage.removeItem(KEY);
      } catch (e) {}
    }

    function show(which) {        // 'idle' | 'run' | 'done'
      el.idle.hidden = which !== 'idle';
      el.runBox.hidden = which !== 'run';
      el.done.hidden = which !== 'done';
      document.body.classList.toggle('focusing', which === 'run');
      if (which !== 'run') document.title = baseTitle;
    }

    function left() { return run.endsAt ? Math.max(0, run.endsAt - Date.now()) : run.remaining; }

    function paint() {
      var ms = left();
      var s = Math.ceil(ms / 1000);
      var text = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      el.timer.textContent = text;
      el.bar.style.width = ((1 - ms / run.total) * 100) + '%';
      document.title = text + ' - ' + card.dataset.title;
      if (run.endsAt && ms <= 0) finish();
    }

    function startTick() { clearInterval(tick); tick = setInterval(paint, 250); }

    function finish() {
      clearInterval(tick);
      run = null; save();
      show('done');
      beep();
      Taskat.toast('Focus session complete.');
    }

    function stopFocus() {
      clearInterval(tick);
      run = null; save();
      show('idle');
    }

    function begin() {
      unlockAudio();
      var total = minutes * 60000;
      run = { total: total, endsAt: Date.now() + total, remaining: null };
      save(); show('run'); el.timer.classList.remove('paused'); el.pause.textContent = 'Pause';
      paint(); startTick();
    }

    document.getElementById('focusStart').addEventListener('click', begin);
    document.getElementById('focusAgain').addEventListener('click', begin);
    document.getElementById('focusStop').addEventListener('click', stopFocus);

    el.pause.addEventListener('click', function () {
      unlockAudio();
      if (run.endsAt) {                       // pause
        run.remaining = left(); run.endsAt = null;
        el.timer.classList.add('paused'); el.pause.textContent = 'Resume';
      } else {                                // resume
        run.endsAt = Date.now() + run.remaining; run.remaining = null;
        el.timer.classList.remove('paused'); el.pause.textContent = 'Pause';
      }
      save(); paint();
    });

    var custom = document.getElementById('focusCustom');
    custom.addEventListener('input', function () {
      var v = parseInt(custom.value, 10);
      if (v >= 1 && v <= 300) {
        minutes = v;
        document.querySelectorAll('.lengths button').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
      }
    });
    custom.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (minutes) begin(); } });

    document.querySelectorAll('.lengths button').forEach(function (b) {
      b.addEventListener('click', function () {
        custom.value = '';
        minutes = parseInt(b.dataset.min, 10);
        document.querySelectorAll('.lengths button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        document.getElementById('focusStart').textContent = 'Start focus';
      });
    });

    // A session survives a page reload
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && String(saved.task) === String(taskId) && Taskat.isOpen(card.dataset.status)) {
        run = { total: saved.total, endsAt: saved.endsAt, remaining: saved.remaining };
        if (run.endsAt && run.endsAt <= Date.now()) { run = null; save(); show('done'); }
        else {
          show('run');
          el.timer.classList.toggle('paused', !run.endsAt);
          el.pause.textContent = run.endsAt ? 'Pause' : 'Resume';
          paint(); if (run.endsAt) startTick();
        }
      }
    } catch (e) {}

    document.addEventListener('taskat:change', function (e) { if (e.detail.el === card) refresh(); });
    refresh();

    /* ----- study assistant ----- */
    var assist = document.getElementById('assist');
    var form = document.getElementById('assistForm');
    if (!form) return;

    var RUN_LABEL = { summarize: 'Summarize', explain: 'Explain', quiz: 'Make a quiz', keywords: 'Find keywords', ask: 'Ask' };
    var mode = 'summarize';
    var busy = false;
    var fileInput = document.getElementById('assistFile');
    var qField = document.getElementById('questionField');
    var qInput = document.getElementById('assistQuestion');
    var runBtn = document.getElementById('assistRun');
    var statusEl = document.getElementById('assistStatus');
    var resultEl = document.getElementById('assistResult');
    var maxBytes = parseInt(assist.dataset.maxMb, 10) * 1024 * 1024;

    function setStatus(text, isError) {
      statusEl.textContent = text || '';
      statusEl.classList.toggle('error', !!isError);
    }

    function setMode(m) {
      mode = m;
      form.querySelectorAll('.modes button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === m)); });
      qField.hidden = m !== 'ask';
      document.getElementById('fileLabel').textContent = m === 'ask' ? 'Study file (optional)' : 'Study file';
      runBtn.textContent = RUN_LABEL[m];
      setStatus('');
    }
    form.querySelectorAll('.modes button').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.dataset.mode); });
    });

    /* Safe rendering: everything goes in with textContent, never innerHTML */
    function inline(parent, text) {
      // **bold** (may contain `code`), `code`, *italic*
      text.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![\w*])\*[^*\s](?:[^*]*[^*\s])?\*(?![\w*]))/).forEach(function (part) {
        if (!part) return;
        var node;
        if (part.length > 4 && part.slice(0, 2) === '**' && part.slice(-2) === '**') {
          node = document.createElement('strong'); inline(node, part.slice(2, -2));
        } else if (part.length > 2 && part[0] === '`' && part.slice(-1) === '`') {
          node = document.createElement('code'); node.textContent = part.slice(1, -1);
        } else if (part.length > 2 && part[0] === '*' && part.slice(-1) === '*' && part[1] !== '*') {
          node = document.createElement('em'); inline(node, part.slice(1, -1));
        } else {
          node = document.createTextNode(part);
        }
        parent.appendChild(node);
      });
    }

    function codeBlock(lines, lang) {
      var wrap = document.createElement('div'); wrap.className = 'code-block';
      var bar = document.createElement('div'); bar.className = 'code-bar';
      var label = document.createElement('span'); label.textContent = lang || 'code';
      var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'code-copy'; copy.textContent = 'Copy';
      var pre = document.createElement('pre'); var code = document.createElement('code');
      var source = lines.join('\n').replace(/\s+$/, '');
      code.textContent = source; pre.appendChild(code);
      copy.addEventListener('click', function () {
        var done = function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(source).then(done, function () {});
      });
      bar.appendChild(label); bar.appendChild(copy);
      wrap.appendChild(bar); wrap.appendChild(pre);
      return wrap;
    }

    function renderMarkdown(text) {
      var box = document.createElement('div');
      box.className = 'answer';
      var list = null, listType = '', para = null;
      var fence = null;                      // { lang, lines } while inside a ``` block
      function endBlocks() { list = null; listType = ''; para = null; }
      function addItem(type, content) {
        para = null;
        if (!list || listType !== type) { list = document.createElement(type); listType = type; box.appendChild(list); }
        var li = document.createElement('li'); inline(li, content); list.appendChild(li);
      }
      text.split('\n').forEach(function (line) {
        var trimmed = line.trim();
        var m;
        if (fence) {
          if (/^```\s*$/.test(trimmed)) { box.appendChild(codeBlock(fence.lines, fence.lang)); fence = null; }
          else fence.lines.push(line);
          return;
        }
        if ((m = trimmed.match(/^```\s*([\w#+.-]*)\s*$/))) { endBlocks(); fence = { lang: m[1], lines: [] }; return; }
        if (!trimmed) { endBlocks(); return; }
        if ((m = trimmed.match(/^#{1,4}\s+(.*)$/))) {
          endBlocks();
          var h = document.createElement('h3'); inline(h, m[1]); box.appendChild(h);
        } else if ((m = trimmed.match(/^[-*•]\s+(.*)$/))) {
          addItem('ul', m[1]);
        } else if ((m = trimmed.match(/^\d+[.)]\s+(.*)$/))) {
          addItem('ol', m[1]);
        } else {
          list = null; listType = '';
          if (!para) { para = document.createElement('p'); box.appendChild(para); }
          else para.appendChild(document.createElement('br'));
          inline(para, trimmed);
        }
      });
      if (fence) box.appendChild(codeBlock(fence.lines, fence.lang));   // reply cut off before the closing fence
      return box;
    }

    function renderQuiz(questions) {
      var box = document.createElement('div');
      var answered = 0, correct = 0;
      var score = document.createElement('div'); score.className = 'score';
      var scoreText = document.createElement('span');
      var again = document.createElement('button'); again.type = 'button'; again.className = 'btn'; again.textContent = 'Try again'; again.hidden = true;
      score.appendChild(scoreText); score.appendChild(again);

      function updateScore() {
        scoreText.textContent = answered === questions.length
          ? 'Score: ' + correct + ' of ' + questions.length
          : 'Answered ' + answered + ' of ' + questions.length;
        again.hidden = answered !== questions.length;
      }

      questions.forEach(function (q, qi) {
        var wrap = document.createElement('div'); wrap.className = 'q';
        var text = document.createElement('p'); text.className = 'q-text'; text.textContent = (qi + 1) + '. ' + q.question;
        var opts = document.createElement('div'); opts.className = 'q-opts';
        var why = document.createElement('p'); why.className = 'q-why'; why.hidden = true;
        var buttons = q.options.map(function (label, oi) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'q-opt'; b.textContent = label;
          b.addEventListener('click', function () {
            buttons.forEach(function (x, xi) { x.disabled = true; if (xi === q.answer_index) x.classList.add('right'); });
            answered += 1;
            if (oi === q.answer_index) correct += 1; else b.classList.add('wrong');
            if (q.explanation) { why.textContent = q.explanation; why.hidden = false; }
            updateScore();
          });
          opts.appendChild(b);
          return b;
        });
        wrap.appendChild(text); wrap.appendChild(opts); wrap.appendChild(why);
        box.appendChild(wrap);
      });
      box.appendChild(score);
      again.addEventListener('click', function () { box.parentNode.replaceChildren(renderQuiz(questions)); });
      updateScore();
      return box;
    }

    function renderKeywords(items) {
      var dl = document.createElement('dl'); dl.className = 'kw';
      items.forEach(function (k) {
        var wrap = document.createElement('div');
        var dt = document.createElement('dt'); dt.textContent = k.term;
        var dd = document.createElement('dd'); dd.textContent = k.meaning;
        wrap.appendChild(dt); if (k.meaning) wrap.appendChild(dd); dl.appendChild(wrap);
      });
      return dl;
    }

    /* ----- showing and saving results ----- */
    var panel = document.getElementById('assistPanel');
    var toggle = document.getElementById('assistToggle');
    var savedBox = document.getElementById('savedBox');
    var savedList = document.getElementById('savedList');
    var savedCount = document.getElementById('savedCount');
    var saved = [];
    var openId = null;
    try { saved = JSON.parse(document.getElementById('savedResults').textContent) || []; } catch (e) { saved = []; }

    function whenText(iso) {
      var d = new Date(iso);
      if (isNaN(d)) return '';
      return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    }
    function subtitle(r) {
      if (r.mode === 'ask' && r.question) return r.question;
      return r.filename || 'No file';
    }

    function showResult(r) {
      openId = r.id;
      var wrap = document.createElement('div');
      var head = document.createElement('div'); head.className = 'result-head';
      var title = document.createElement('strong'); title.textContent = r.label || r.mode;
      var sub = document.createElement('span'); sub.textContent = subtitle(r) + (r.created ? ' - ' + whenText(r.created) : '');
      head.appendChild(title); head.appendChild(sub);
      var body = document.createElement('div');
      if (r.quiz) body.appendChild(renderQuiz(r.quiz));
      else if (r.keywords) body.appendChild(renderKeywords(r.keywords));
      else body.appendChild(renderMarkdown(r.text || ''));
      wrap.appendChild(head); wrap.appendChild(body);
      if (r.truncated) {
        var note = document.createElement('p'); note.className = 'answer-meta';
        note.textContent = 'The file was long, so only the first part was used.';
        wrap.appendChild(note);
      }
      resultEl.replaceChildren(wrap);
      renderSaved();
    }

    function renderSaved() {
      savedBox.hidden = saved.length === 0;
      savedCount.textContent = saved.length ? '(' + saved.length + ')' : '';
      savedList.replaceChildren();
      saved.forEach(function (r) {
        var li = document.createElement('li'); li.className = 'saved-item' + (r.id === openId ? ' is-open' : '');
        var open = document.createElement('button'); open.type = 'button'; open.className = 'saved-open';
        var t1 = document.createElement('span'); t1.className = 's-title'; t1.textContent = (r.label || r.mode) + ' - ' + whenText(r.created);
        var t2 = document.createElement('span'); t2.className = 's-sub'; t2.textContent = subtitle(r);
        open.appendChild(t1); open.appendChild(t2);
        open.addEventListener('click', function () { showResult(r); resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); });

        var del = document.createElement('button'); del.type = 'button'; del.className = 'saved-del';
        del.textContent = 'Delete'; del.setAttribute('aria-label', 'Delete saved ' + (r.label || r.mode));
        var timer = null;
        del.addEventListener('click', function () {
          if (!del.classList.contains('confirm')) {
            del.classList.add('confirm'); del.textContent = 'Sure?';
            timer = setTimeout(function () { del.classList.remove('confirm'); del.textContent = 'Delete'; }, 3000);
            return;
          }
          clearTimeout(timer);
          del.disabled = true;
          fetch(assist.dataset.deleteUrl.replace('/0/delete/', '/' + r.id + '/delete/'), {
            method: 'POST', credentials: 'same-origin',
            headers: { 'X-CSRFToken': Taskat.csrf(), 'X-Requested-With': 'XMLHttpRequest' }
          }).then(function (res) {
            if (!res.ok) throw new Error('failed');
            saved = saved.filter(function (x) { return x.id !== r.id; });
            if (openId === r.id) { openId = null; resultEl.replaceChildren(); }
            renderSaved();
          }).catch(function () {
            del.disabled = false; del.classList.remove('confirm'); del.textContent = 'Delete';
            setStatus('Could not delete. Try again.', true);
          });
        });
        li.appendChild(open); li.appendChild(del); savedList.appendChild(li);
      });
    }

    function setPanel(open) {
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Close AI mode' : 'Start AI mode';
      toggle.classList.toggle('btn-primary', !open);
      if (open) setMode(mode);
    }
    toggle.addEventListener('click', function () { setPanel(panel.hidden); });
    renderSaved();

    function busyState(on) {
      busy = on;
      runBtn.disabled = on;
      runBtn.textContent = on ? 'Working...' : RUN_LABEL[mode];
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return;
      var file = fileInput.files[0];
      var question = qInput.value.trim();

      if (mode !== 'ask' && !file) { setStatus('Attach a file first.', true); return; }
      if (mode === 'ask' && !question) { setStatus('Type your question first.', true); qInput.focus(); return; }
      if (file && file.size > maxBytes) { setStatus('This file is too large. The limit is ' + assist.dataset.maxMb + ' MB.', true); return; }

      var data = new FormData();
      data.append('mode', mode);
      if (file) data.append('file', file);
      if (mode === 'ask') data.append('question', question);

      busyState(true);
      setStatus(file ? 'Reading your file and thinking. This can take up to a minute.' : 'Thinking...');
      resultEl.replaceChildren();

      fetch(assist.dataset.url, {
        method: 'POST', body: data, credentials: 'same-origin',
        headers: { 'X-CSRFToken': Taskat.csrf(), 'X-Requested-With': 'XMLHttpRequest' }
      }).then(function (res) {
        return res.json().catch(function () { return { ok: false, error: 'Something went wrong. Try again.' }; });
      }).then(function (r) {
        busyState(false);
        if (!r.ok) { setStatus(r.error || 'Something went wrong. Try again.', true); return; }
        setStatus('');
        saved.unshift(r);
        renderSaved();
        showResult(r);
      }).catch(function () {
        busyState(false);
        setStatus('Could not reach the server. Check your connection and try again.', true);
      });
    });
  })();
}

/* ===== templates/planner/task_form.html ===== */
if (document.body.classList.contains('page-task-form')) {
  (function () {
    var titleInput = document.getElementById('title');
    var titleCount = document.getElementById('titleCount');
    var dueInput   = document.getElementById('id_due_date');
    var statusSel  = document.getElementById('status');
    var warning    = document.getElementById('pastWarning');

    function updateCount() { titleCount.textContent = titleInput.value.length; }

    function checkPastDate() {
      var now = new Date();
      var today = now.getFullYear() + '-' +
                  String(now.getMonth() + 1).padStart(2, '0') + '-' +
                  String(now.getDate()).padStart(2, '0');
      var open = Taskat.isOpen(statusSel.value);
      var isPast = dueInput.value && dueInput.value < today;
      warning.hidden = !(open && isPast);
    }

    titleInput.addEventListener('input', updateCount);
    dueInput.addEventListener('change', checkPastDate);
    statusSel.addEventListener('change', checkPastDate);

    updateCount();
    checkPastDate();
  })();
}

/* ===== templates/planner/task_list.html ===== */
if (document.body.classList.contains('page-task-list')) {
  (function () {
    if (!document.querySelector('.task-row')) return;

    var tabs = document.querySelectorAll('.filter-btn');
    var none = document.getElementById('noFilterResults');
    var active = 'all';

    function live() {
      return Array.prototype.filter.call(document.querySelectorAll('.task-row'),
        function (r) { return !r.classList.contains('is-deleting'); });
    }

    // Recount everything and apply the active filter (runs on load and after any change)
    function update() {
      var rows = live();
      var counts = { all: rows.length, pending: 0, in_progress: 0, completed: 0, cancelled: 0 };
      var late = 0, visible = 0;

      rows.forEach(function (row) {
        var s = row.dataset.status;
        if (counts[s] !== undefined) counts[s]++;
        if (row.classList.contains('is-late')) late++;
        var show = active === 'all' || s === active;
        row.hidden = !show;
        if (show) visible++;
      });

      document.querySelectorAll('[data-count]').forEach(function (el) { el.textContent = counts[el.dataset.count]; });
      document.getElementById('overdueCount').textContent = late;
      document.getElementById('progressCount').textContent = counts.in_progress;
      document.getElementById('doneCount').textContent = counts.completed;
      document.getElementById('shownCount').textContent = visible;
      document.getElementById('totalCount').textContent = rows.length;
      none.hidden = visible !== 0;
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        active = tab.dataset.filter;
        tabs.forEach(function (t) { t.classList.toggle('active', t === tab); });
        update();
      });
    });

    document.addEventListener('taskat:change', update);
    update();
  })();
}
