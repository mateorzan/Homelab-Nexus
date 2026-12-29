(() => {
  const form = document.getElementById('login-form');
  const usernameInput = document.getElementById('login-username');
  const passwordInput = document.getElementById('login-password');
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit');

  if (!form || !usernameInput || !passwordInput || !errorEl || !submitBtn) return;

  const showError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = false;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    submitBtn.disabled = true;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: usernameInput.value.trim(),
          password: passwordInput.value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'No se pudo iniciar sesión');
        submitBtn.disabled = false;
        return;
      }
      window.location.assign('/');
    } catch {
      showError('Error de conexión con el servidor');
      submitBtn.disabled = false;
    }
  });
})();
