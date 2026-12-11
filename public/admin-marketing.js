// Retorno por anuncio (trazido do painel do flat): gasto da Meta (ou lancado
// a mao) cruzado com os pedidos de cada campanha.
(function () {
  const { escapeHtml } = PL.dom;
  const api = PL.api.client({ token: PL.auth.requireToken() });
  const money = (value) => PL.format.currency(value);
  const el = (id) => document.getElementById(id);
  let dias = 30;

  function dataUtc(value) {
    if (!value) return null;
    const text = String(value).replace(' ', 'T');
    return new Date(/Z|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
  }

  const card = (label, value, extra = '') =>
    `<div class="summary-card"><span class="label">${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${extra ? `<span class="dash-trend">${escapeHtml(extra)}</span>` : ''}</div>`;

  function render(data) {
    const t = data.totais;
    el('mktKpis').innerHTML = [
      card('Gasto em anúncios', money(t.gasto), `${data.periodo.desde.split('-').reverse().join('/')} a ${data.periodo.ate.split('-').reverse().join('/')}`),
      card('Pedidos de anúncios', String(t.pedidos), `${t.pedidosSemCampanha} pedido(s) sem campanha`),
      card('Vendido por anúncios', money(t.faturamento)),
      card('Retorno', t.retorno === null ? '—' : `${t.retorno.toLocaleString('pt-BR')}x`, t.custoPorPedido === null ? 'sem gasto lançado' : `${money(t.custoPorPedido)} por pedido`),
    ].join('');

    el('mktMeta').textContent = data.meta.configurado
      ? `Meta conectada${data.meta.ultimaSincronizacao ? `. Última sincronização: ${dataUtc(data.meta.ultimaSincronizacao).toLocaleString('pt-BR')}` : '. Ainda não sincronizado'}.`
      : 'Para puxar o gasto da Meta sozinho, defina META_ADS_ACCESS_TOKEN e META_AD_ACCOUNT_ID na Vercel. Enquanto isso, lance os gastos abaixo.';
    el('mktSincronizar').disabled = !data.meta.configurado;

    el('mktCampanhas').innerHTML = data.campanhas.length
      ? data.campanhas
          .map(
            (c) => `
              <tr>
                <td><strong>${escapeHtml(c.nome)}</strong><br /><small class="muted-text">${escapeHtml([...c.fontes, c.origem].filter(Boolean).join(' · ') || 'sem gasto lançado')}</small></td>
                <td>${escapeHtml(money(c.gasto))}</td>
                <td>${escapeHtml(String(c.cliques || '—'))}</td>
                <td>${escapeHtml(String(c.pedidos))}</td>
                <td>${escapeHtml(money(c.faturamento))}</td>
                <td class="${c.retorno === null ? '' : c.retorno >= 1 ? 'is-good' : 'is-bad'}">${c.retorno === null ? '—' : `${escapeHtml(c.retorno.toLocaleString('pt-BR'))}x`}</td>
                <td>${c.custoPorPedido === null ? '—' : escapeHtml(money(c.custoPorPedido))}</td>
              </tr>`
          )
          .join('')
      : '<tr><td colspan="7" class="muted-text">Nenhuma campanha no período. Lance um gasto ou sincronize com a Meta.</td></tr>';

    const fonte = document.querySelector('#mktGasto select[name="fonte"]');
    if (!fonte.options.length) {
      fonte.innerHTML = data.fontes
        .filter((f) => f.chave !== 'meta')
        .map((f) => `<option value="${escapeHtml(f.chave)}">${escapeHtml(f.label)}</option>`)
        .join('');
    }

    el('mktLancamentos').innerHTML = data.lancamentos
      .map(
        (l) => `
          <li>
            <span>${escapeHtml(l.dia.split('-').reverse().join('/'))} · ${escapeHtml(l.fonte)} · <strong>${escapeHtml(l.campanha)}</strong> · ${escapeHtml(money(l.gasto))}</span>
            <button class="inline-button" type="button" data-excluir="${escapeHtml(l.id)}">Excluir</button>
          </li>`
      )
      .join('');
  }

  async function carregar() {
    el('mktMensagem').textContent = '';
    try {
      render(await api(`/api/marketing/retorno?dias=${dias}`));
    } catch (error) {
      el('mktMensagem').textContent = error.message;
    }
  }

  document.querySelectorAll('[data-dias]').forEach((button) => {
    button.addEventListener('click', () => {
      dias = Number(button.dataset.dias);
      document.querySelectorAll('[data-dias]').forEach((b) => {
        const ativo = b === button;
        b.classList.toggle('primary', ativo);
        b.setAttribute('aria-pressed', String(ativo));
      });
      carregar();
    });
  });

  el('mktSincronizar').addEventListener('click', async (event) => {
    event.target.disabled = true;
    el('mktMensagem').textContent = 'Buscando os gastos na Meta…';
    try {
      const result = await api('/api/marketing/sincronizar', { method: 'POST', body: {} });
      el('mktMensagem').textContent = `${result.gravadas} linha(s) atualizadas.`;
      await carregar();
    } catch (error) {
      el('mktMensagem').textContent = error.message;
      event.target.disabled = false;
    }
  });

  const form = el('mktGasto');
  form.dia.value = new Date().toISOString().slice(0, 10);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('/api/marketing/gastos', {
        method: 'POST',
        body: { dia: form.dia.value, fonte: form.fonte.value, campanha: form.campanha.value, gasto: Number(form.gasto.value) },
      });
      el('mktGastoMensagem').textContent = 'Gasto lançado.';
      form.gasto.value = '';
      await carregar();
    } catch (error) {
      el('mktGastoMensagem').textContent = error.message;
    }
  });

  el('mktLancamentos').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-excluir]');
    if (!button) return;
    try {
      await api(`/api/marketing/gastos/${encodeURIComponent(button.dataset.excluir)}`, { method: 'DELETE' });
      await carregar();
    } catch (error) {
      el('mktGastoMensagem').textContent = error.message;
    }
  });

  carregar();
})();
