(() => {
  const openBtn = document.getElementById('auth-btn');
  const dialog = document.getElementById('auth-dialog');
  const closeBtn = document.getElementById('auth-close');
  const logoutBtn = document.getElementById('auth-logout');
  const currentUserEl = document.getElementById('auth-current-user');
  const sessionsList = document.getElementById('auth-sessions-list');
  const usersSection = document.getElementById('auth-users-section');
  const usersList = document.getElementById('auth-users-list');
  const createUserForm = document.getElementById('auth-create-user-form');
  const feedbackEl = document.getElementById('auth-feedback');

  if (!openBtn || !dialog) return;

  let currentUser = null;

  const setFeedback = (msg) => {
    if (!feedbackEl) return;
    if (!msg) {
      feedbackEl.hidden = true;
      feedbackEl.textContent = '';
      return;
    }
    feedbackEl.textContent = msg;
    feedbackEl.hidden = false;
  };

  const formatTime = (ms) => {
    try { return new Date(ms).toLocaleString(); } catch { return ''; }
  };

  const api = async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    if (res.status === 401) {
      window.location.assign('/login.html');
      return null;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error en la solicitud');
    return data;
  };

  const renderSessions = (sessions) => {
    if (!sessionsList) return;
    sessionsList.replaceChildren();
    if (!sessions.length) {
      const empty = document.createElement('p');
      empty.className = 'auth-row-meta';
      empty.textContent = 'No hay sesiones activas.';
      sessionsList.append(empty);
      return;
    }
    for (const s of sessions) {
      const row = document.createElement('div');
      row.className = 'auth-row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = `${s.username} (${s.role})${s.current ? ' · actual' : ''}`;
      const meta = document.createElement('div');
      meta.className = 'auth-row-meta';
      meta.textContent = `${s.ip} · expira ${formatTime(s.expiresAt)}`;
      info.append(title, meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-btn auth-btn-danger';
      btn.textContent = 'Revocar';
      btn.addEventListener('click', async () => {
        try {
          setFeedback('');
          await api(`/api/auth/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
          if (s.current) {
            window.location.assign('/login.html');
            return;
          }
          await refreshPanel();
        } catch (err) {
          setFeedback(err.message);
        }
      });

      row.append(info, btn);
      sessionsList.append(row);
    }
  };

  const renderUsers = (users) => {
    if (!usersList) return;
    usersList.replaceChildren();
    for (const u of users) {
      const row = document.createElement('div');
      row.className = 'auth-row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = `${u.username} (${u.role})`;
      const meta = document.createElement('div');
      meta.className = 'auth-row-meta';
      meta.textContent = u.enabled ? 'Activo' : 'Desactivado';
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'auth-row-actions';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'auth-btn';
      toggleBtn.textContent = u.enabled ? 'Desactivar' : 'Activar';
      toggleBtn.addEventListener('click', async () => {
        try {
          setFeedback('');
          await api(`/api/auth/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ enabled: !u.enabled }),
          });
          await refreshPanel();
        } catch (err) {
          setFeedback(err.message);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'auth-btn auth-btn-danger';
      delBtn.textContent = 'Eliminar';
      delBtn.addEventListener('click', async () => {
        try {
          setFeedback('');
          await api(`/api/auth/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
          await refreshPanel();
        } catch (err) {
          setFeedback(err.message);
        }
      });

      actions.append(toggleBtn, delBtn);
      row.append(info, actions);
      usersList.append(row);
    }
  };

  const refreshPanel = async () => {
    const sessData = await api('/api/auth/sessions');
    if (sessData) renderSessions(sessData.sessions || []);
    if (currentUser?.role === 'admin') {
      const usersData = await api('/api/auth/users');
      if (usersData) renderUsers(usersData.users || []);
    }
  };

  const init = async () => {
    try {
      const res = await fetch('/api/auth/me');
      if (res.status === 404) return; // Auth disabled: keep UI untouched.
      if (res.status === 401) {
        window.location.assign('/login.html');
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      currentUser = data.user;
      openBtn.hidden = false;
      if (currentUserEl) currentUserEl.textContent = `${currentUser.username} · ${currentUser.role}`;
      if (usersSection) usersSection.hidden = currentUser.role !== 'admin';
    } catch {
      // Ignore network errors on optional auth probe.
    }
  };

  openBtn.addEventListener('click', async () => {
    setFeedback('');
    dialog.showModal();
    try {
      await refreshPanel();
    } catch (err) {
      setFeedback(err.message);
    }
  });

  if (closeBtn) closeBtn.addEventListener('click', () => dialog.close());

  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
      window.location.assign('/login.html');
    });
  }

  if (createUserForm) {
    createUserForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(createUserForm);
      try {
        setFeedback('');
        await api('/api/auth/users', {
          method: 'POST',
          body: JSON.stringify({
            username: String(formData.get('username') || '').trim(),
            password: String(formData.get('password') || ''),
            role: String(formData.get('role') || 'viewer'),
          }),
        });
        createUserForm.reset();
        await refreshPanel();
      } catch (err) {
        setFeedback(err.message);
      }
    });
  }

  void init();
})();
