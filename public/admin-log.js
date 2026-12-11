// Log do sistema (trazido do painel do flat): quando, quem, o que e sobre
// qual registro. Filtros por tipo de acao e por autor.
(function () {
  const { escapeHtml } = PL.dom;
  const api = PL.api.client({ token: PL.auth.requireToken() });
  const el = (id) => document.getElementById(id);
  const form = el('logFiltros');
  const corpo = el('logEventos');
  const mais = el('logMais');
  let proximo = null;
  let acoesCarregadas = false;

  function quando(value) {
    const text = String(value || '').replace(' ', 'T');
    const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
  }

  function linhas(eventos) {
    return eventos
      .map(
        (e) => `
          <tr>
            <td class="log-quando">${escapeHtml(quando(e.quando))}</td>
            <td>${escapeHtml(e.quem)}</td>
            <td><span class="log-acao" data-acao="${escapeHtml(e.acao)}">${escapeHtml(e.acaoLabel)}</span></td>
            <td>${escapeHtml(e.resumo || '')}${e.tipo && e.registro ? ` <small class="muted-text">(${escapeHtml(e.tipo)} ${escapeHtml(e.registro)})</small>` : ''}</td>
          </tr>`
      )
      .join('');
  }

  async function carregar({ continuar = false } = {}) {
    const params = new URLSearchParams();
    if (form.acao.value) params.set('acao', form.acao.value);
    if (form.autor.value.trim()) params.set('autor', form.autor.value.trim());
    if (continuar && proximo) params.set('antesDe', proximo);
    el('logMensagem').textContent = '';
    try {
      const data = await api(`/api/log?${params}`);
      if (!acoesCarregadas) {
        form.acao.insertAdjacentHTML(
          'beforeend',
          data.acoes.map((a) => `<option value="${escapeHtml(a.chave)}">${escapeHtml(a.label)}</option>`).join('')
        );
        acoesCarregadas = true;
      }
      if (continuar) corpo.insertAdjacentHTML('beforeend', linhas(data.eventos));
      else corpo.innerHTML = linhas(data.eventos) || '<tr><td colspan="4" class="muted-text">Nada registrado com esses filtros.</td></tr>';
      proximo = data.proximo;
      mais.classList.toggle('hidden', !proximo);
    } catch (error) {
      el('logMensagem').textContent = error.message;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    carregar();
  });
  mais.addEventListener('click', () => carregar({ continuar: true }));
  carregar();
})();
