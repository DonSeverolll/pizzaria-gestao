// Tela de SEO (trazida do painel do flat): o que o site publica, os passos
// feitos no Google e quando o robo do Google passou em cada pagina.
(function () {
  const { escapeHtml } = PL.dom;
  const api = PL.api.client({ token: PL.auth.requireToken() });
  const el = (id) => document.getElementById(id);

  function quando(value) {
    if (!value) return null;
    const text = String(value).replace(' ', 'T');
    return new Date(/Z|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function render(data) {
    el('seoPublicado').innerHTML = data.publicado
      .map(
        (item) => `
          <li class="diag-item" data-status="${item.ok ? 'ok' : 'aviso'}">
            <span class="diag-item__badge">${item.ok ? 'Pronto' : 'Falta'}</span>
            <strong>${escapeHtml(item.titulo)}</strong>
            <small>${escapeHtml(item.ok && item.id !== 'sitemap' && item.id !== 'dominio' && item.id !== 'horarios' ? 'Publicado.' : item.detalhe)}</small>
          </li>`
      )
      .join('');

    el('seoPassos').innerHTML = data.passos
      .map((passo) => {
        const quem = passo.origem === 'manual' && passo.quando
          ? `${passo.feito ? 'Marcado' : 'Desmarcado'} por ${passo.quem || 'alguém'} em ${quando(passo.quando)}`
          : passo.detalhe || '';
        return `
          <li class="seo-passo${passo.feito ? ' is-done' : ''}">
            <label>
              <input type="checkbox" data-passo="${escapeHtml(passo.id)}" ${passo.feito ? 'checked' : ''} />
              <span>
                <strong>${escapeHtml(passo.titulo)}</strong>
                <small>${escapeHtml(passo.como)}</small>
                ${quem ? `<em>${escapeHtml(quem)}</em>` : ''}
              </span>
            </label>
          </li>`;
      })
      .join('');

    el('seoVisitas').innerHTML = data.visitas
      .map(
        (v) => `
          <tr>
            <td><strong>${escapeHtml(v.nome)}</strong><br /><small class="muted-text">${escapeHtml(v.caminho)}</small></td>
            <td>${v.ultima ? escapeHtml(quando(v.ultima)) : '<span class="muted-text">Ainda não passou</span>'}</td>
            <td>${escapeHtml(v.robo || '—')}</td>
            <td>${escapeHtml(String(v.visitas30d))}</td>
          </tr>`
      )
      .join('');
  }

  async function carregar() {
    try {
      render(await api('/api/seo'));
    } catch (error) {
      el('seoMensagem').textContent = error.message;
    }
  }

  el('seoPassos').addEventListener('change', async (event) => {
    const input = event.target.closest('[data-passo]');
    if (!input) return;
    input.disabled = true;
    try {
      await api('/api/seo/passos', { method: 'POST', body: { passo: input.dataset.passo, feito: input.checked } });
      el('seoMensagem').textContent = 'Salvo.';
      await carregar();
    } catch (error) {
      input.checked = !input.checked;
      el('seoMensagem').textContent = error.message;
    } finally {
      input.disabled = false;
    }
  });

  carregar();
})();
