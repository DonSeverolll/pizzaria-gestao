// Modo Dev: libera ou bloqueia cada area do painel para cada conta da equipe.
// So a conta Dev chega aqui; para as outras, a API responde 404.
(function () {
  const { escapeHtml } = PL.dom;
  const api = PL.api.client({ token: PL.auth.requireToken() });
  const list = document.getElementById('devAccounts');
  const message = document.getElementById('devMessage');
  let areaLabels = {};

  function render(accounts) {
    if (!accounts.length) {
      list.innerHTML = '<p class="muted-text">Nenhuma outra conta cadastrada. Crie funcionários em Funcionários.</p>';
      return;
    }
    list.innerHTML = accounts
      .map(
        (account) => `
          <article class="dev-account" data-account="${escapeHtml(account.id)}">
            <header>
              <strong>${escapeHtml(account.name)}</strong>
              <span class="muted-text">${escapeHtml(account.username)} · ${escapeHtml(account.roleLabel)}</span>
            </header>
            <div class="dev-areas">
              ${account.areas
                .map(
                  (area) => `
                    <label class="dev-area">
                      <input type="checkbox" data-area="${escapeHtml(area)}" ${account.blocked.includes(area) ? '' : 'checked'} />
                      <span>${escapeHtml(areaLabels[area] || area)}</span>
                    </label>`
                )
                .join('')}
            </div>
          </article>`
      )
      .join('');

    list.querySelectorAll('.dev-account').forEach((card) => {
      card.addEventListener('change', async (event) => {
        if (!event.target.matches('input[data-area]')) return;
        const id = card.dataset.account;
        const blocked = [...card.querySelectorAll('input[data-area]')]
          .filter((input) => !input.checked)
          .map((input) => input.dataset.area);
        const inputs = card.querySelectorAll('input');
        inputs.forEach((input) => (input.disabled = true));
        try {
          const saved = await api(`/api/dev/accounts/${encodeURIComponent(id)}/blocked`, {
            method: 'PUT',
            body: { blocked },
          });
          message.textContent = `Acessos de ${saved.name} salvos.`;
        } catch (error) {
          event.target.checked = !event.target.checked;
          message.textContent = error.message;
        } finally {
          inputs.forEach((input) => (input.disabled = false));
        }
      });
    });
  }

  async function load() {
    try {
      const data = await api('/api/dev/accounts');
      areaLabels = data.areas;
      render(data.accounts);
    } catch (error) {
      list.innerHTML = '';
      message.textContent = error.status === 404 ? 'Esta área é exclusiva da conta Dev.' : error.message;
    }
  }

  load();
})();
