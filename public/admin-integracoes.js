// Configuracoes > Integracoes e agentes (so o dono). A tela e desenhada a
// partir do catalogo que o servidor manda (GET /api/integracoes): um card por
// integracao, com os campos, o passo a passo e o botao de salvar. Segredos
// nunca voltam do servidor: o campo mostra "definido (…abcd)" e so e enviado
// se o dono colar um valor novo.
(() => {
  const lista = document.getElementById('intLista');
  const avisoCifra = document.getElementById('intCifra');
  if (!lista) return;

  const { escapeHtml } = PL.dom;
  const token = PL.auth.requireToken();
  const api = PL.api.client({ token, onUnauthorized: 'none', errorMessage: 'Erro ao salvar a integração.' });

  const ORIGEM = { painel: 'salvo no painel', ambiente: 'vindo da Vercel', padrao: 'padrão' };

  function gerarToken() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function estadoDoCard(item) {
    const campo = (nome) => item.campos.find((c) => c.nome === nome) || {};
    const valor = (nome) => campo(nome).valor;
    const definido = (nome) => Boolean(campo(nome).definido);
    switch (item.chave) {
      case 'META_APP':
        return definido('appSecret') && definido('verifyToken') ? ['ok', 'Pronto'] : ['pendente', 'Falta configurar'];
      case 'WHATSAPP':
        if (valor('modo') === 'meta') return valor('phoneNumberId') && definido('accessToken') ? ['ok', 'Ligado'] : ['pendente', 'Falta o número ou o token'];
        return valor('modo') === 'simulado' ? ['aviso', 'Simulação'] : ['off', 'Desligado'];
      case 'INSTAGRAM':
        if (valor('ativo') !== 'true') return ['off', 'Desligado'];
        return valor('pageId') && definido('pageToken') ? ['ok', 'Ligado'] : ['pendente', 'Falta a Página ou o token'];
      case 'META_ADS':
        return valor('adAccountId') && definido('accessToken') ? ['ok', 'Ligado'] : ['off', 'Desligado'];
      case 'AGENTE_IA':
        if (valor('modo') === 'desligado') return ['off', 'Desligado'];
        if (!definido('apiKey')) return ['pendente', 'Falta a chave da Anthropic'];
        return valor('modo') === 'automatico' ? ['ok', 'Respondendo sozinho'] : ['ok', 'Sugerindo respostas'];
      default:
        return ['off', ''];
    }
  }

  function campoHtml(item, campo) {
    const id = `int-${item.chave}-${campo.nome}`;
    const origem = campo.origem ? `<small class="int-origem">${escapeHtml(ORIGEM[campo.origem] || '')}</small>` : '';
    const ajuda = campo.ajuda ? `<small class="int-ajuda">${escapeHtml(campo.ajuda)}</small>` : '';
    const ilegivel = campo.ilegivel ? '<small class="int-erro">Não deu para ler o valor salvo (a chave de cifra mudou). Cole de novo.</small>' : '';
    let entrada;
    if (campo.tipo === 'segredo') {
      const placeholder = campo.definido ? `Salvo: ${campo.final}` : 'Cole aqui';
      entrada = `
        <div class="int-segredo">
          <input id="${id}" name="${campo.nome}" type="password" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(placeholder)}" />
          ${campo.gerar ? `<button type="button" class="button ghost int-gerar" data-alvo="${id}">Gerar</button>` : ''}
          ${campo.definido && campo.origem === 'painel' ? `<button type="button" class="button ghost int-limpar" data-campo="${campo.nome}">Remover</button>` : ''}
        </div>`;
    } else if (campo.tipo === 'select' || campo.tipo === 'booleano') {
      const opcoes = (campo.opcoes || [])
        .map((o) => `<option value="${escapeHtml(o.valor)}" ${o.valor === campo.valor ? 'selected' : ''}>${escapeHtml(o.rotulo)}</option>`)
        .join('');
      entrada = `<select id="${id}" name="${campo.nome}">${opcoes}</select>`;
    } else if (campo.tipo === 'textarea') {
      entrada = `<textarea id="${id}" name="${campo.nome}" rows="7" maxlength="${campo.max || 8000}">${escapeHtml(campo.valor || '')}</textarea>`;
    } else {
      entrada = `<input id="${id}" name="${campo.nome}" type="${campo.tipo === 'numero' ? 'number' : 'text'}" value="${escapeHtml(campo.valor || '')}" autocomplete="off" />`;
    }
    const largo = campo.tipo === 'textarea' ? ' int-campo--largo' : '';
    return `<div class="form-group int-campo${largo}"><label for="${id}">${escapeHtml(campo.rotulo)} ${origem}</label>${entrada}${ajuda}${ilegivel}</div>`;
  }

  function cardHtml(item, webhooks) {
    const [estado, rotulo] = estadoDoCard(item);
    const urls =
      item.chave === 'META_APP'
        ? `<div class="int-urls">
            <p class="eyebrow">URLs de webhook para colar na Meta</p>
            <label>WhatsApp <input type="text" readonly value="${escapeHtml(webhooks.whatsapp)}" /></label>
            <label>Instagram <input type="text" readonly value="${escapeHtml(webhooks.instagram)}" /></label>
          </div>`
        : '';
    const teste =
      item.chave === 'AGENTE_IA'
        ? `<div class="int-teste">
            <p class="eyebrow">Testar o agente</p>
            <div class="int-teste__linha">
              <input type="text" class="int-teste__pergunta" maxlength="500" placeholder="Ex.: Vocês têm pizza de calabresa? Quanto custa?" />
              <button type="button" class="button secondary int-testar">Perguntar</button>
            </div>
            <p class="int-teste__resposta muted-text" aria-live="polite"></p>
          </div>`
        : '';
    const atualizado = item.atualizadoEm
      ? `<small class="muted-text">Salvo por ${escapeHtml(item.atualizadoPor || '—')} em ${escapeHtml(PL.format.dateTime(item.atualizadoEm))}</small>`
      : '';
    return `
      <form class="int-card" data-chave="${item.chave}" autocomplete="off">
        <header class="int-card__head">
          <div>
            <h3>${escapeHtml(item.titulo)}</h3>
            <p class="muted-text">${escapeHtml(item.resumo)}</p>
          </div>
          <span class="int-estado" data-estado="${estado}">${escapeHtml(rotulo)}</span>
        </header>
        <details class="int-passos">
          <summary>Passo a passo</summary>
          <ol>${item.passos.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ol>
          ${item.docs ? `<a href="${escapeHtml(item.docs)}" target="_blank" rel="noopener">Documentação oficial</a>` : ''}
        </details>
        ${urls}
        <div class="int-campos">${item.campos.map((campo) => campoHtml(item, campo)).join('')}</div>
        <div class="int-card__acoes">
          <button type="submit" class="button primary">Salvar</button>
          ${atualizado}
          <span class="form-message int-msg" aria-live="polite"></span>
        </div>
        ${teste}
      </form>`;
  }

  let dados = null;

  function desenhar() {
    if (!dados.cifra.disponivel) {
      avisoCifra.textContent =
        'Para guardar chaves aqui, defina INTEGRATIONS_ENCRYPTION_KEY (32+ caracteres) ou JWT_SECRET na Vercel. Os outros campos já podem ser salvos.';
      avisoCifra.classList.remove('hidden');
    } else {
      avisoCifra.classList.add('hidden');
    }
    lista.innerHTML = dados.integracoes.map((item) => cardHtml(item, dados.webhooks)).join('');
  }

  async function carregar() {
    try {
      dados = await api('/api/integracoes');
      desenhar();
    } catch (error) {
      lista.innerHTML = `<p class="int-erro">${escapeHtml(error.message)}</p>`;
    }
  }

  function valoresDoForm(form, item) {
    const valores = {};
    for (const campo of item.campos) {
      const el = form.elements[campo.nome];
      if (!el) continue;
      if (campo.tipo === 'segredo') {
        if (el.value.trim()) valores[campo.nome] = el.value.trim();
      } else if (el.value !== (campo.valor || '')) {
        valores[campo.nome] = el.value;
      }
    }
    return valores;
  }

  async function salvar(form, extra = {}) {
    const chave = form.dataset.chave;
    const item = dados.integracoes.find((i) => i.chave === chave);
    const msg = form.querySelector('.int-msg');
    const valores = valoresDoForm(form, item);
    if (!Object.keys(valores).length && !extra.limpar) {
      msg.textContent = 'Nada mudou.';
      return;
    }
    msg.textContent = 'Salvando…';
    try {
      const resposta = await api(`/api/integracoes/${chave}`, { method: 'PUT', body: { valores, ...extra } });
      dados = { ...dados, ...resposta, webhooks: dados.webhooks };
      desenhar();
      const novo = lista.querySelector(`.int-card[data-chave="${chave}"] .int-msg`);
      if (novo) novo.textContent = resposta.alterados.length ? `Salvo: ${resposta.alterados.join(', ')}.` : 'Nada mudou.';
    } catch (error) {
      msg.textContent = error.message;
    }
  }

  lista.addEventListener('submit', (event) => {
    event.preventDefault();
    salvar(event.target);
  });

  lista.addEventListener('click', async (event) => {
    const gerar = event.target.closest('.int-gerar');
    if (gerar) {
      const alvo = document.getElementById(gerar.dataset.alvo);
      alvo.type = 'text';
      alvo.value = gerarToken();
      alvo.select();
      const msg = gerar.closest('form').querySelector('.int-msg');
      msg.textContent = 'Token gerado: copie e cole na Meta, depois clique em Salvar.';
      return;
    }
    const limpar = event.target.closest('.int-limpar');
    if (limpar) {
      salvar(limpar.closest('form'), { limpar: [limpar.dataset.campo] });
      return;
    }
    const testar = event.target.closest('.int-testar');
    if (testar) {
      const caixa = testar.closest('.int-teste');
      const pergunta = caixa.querySelector('.int-teste__pergunta').value.trim();
      const resposta = caixa.querySelector('.int-teste__resposta');
      if (!pergunta) {
        resposta.textContent = 'Escreva uma pergunta de cliente.';
        return;
      }
      testar.disabled = true;
      resposta.textContent = 'O agente está pensando…';
      try {
        const r = await api('/api/integracoes/agente/teste', { method: 'POST', body: { pergunta } });
        resposta.textContent =
          r.resultado === 'respondeu'
            ? r.texto
            : r.resultado === 'transferiu'
              ? `Passaria para um atendente: ${r.motivo}`
              : r.motivo || 'Sem resposta.';
      } catch (error) {
        resposta.textContent = error.message;
      } finally {
        testar.disabled = false;
      }
      return;
    }
    const url = event.target.closest('.int-urls input');
    if (url) url.select();
  });

  carregar();
})();
