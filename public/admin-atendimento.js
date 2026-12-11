// Central de Atendimento do WhatsApp e do Instagram (trazida do painel do
// flat): lista de conversas, conversa aberta com resposta, o agente de IA
// (sugerir resposta, pausar e reativar) e os pedidos do cliente ao lado.
// Atualiza por consulta curta a cada poucos segundos (a Vercel nao mantem
// conexao aberta).
(function () {
  const { escapeHtml } = PL.dom;
  const api = PL.api.client({ token: PL.auth.requireToken() });
  const POLL_MS = 6000;

  const el = (id) => document.getElementById(id);
  const lista = el('atdConversas');
  const aviso = el('atdAviso');
  const conversaBox = el('atdConversa');
  const vazio = el('atdVazio');
  const mensagensBox = el('atdMensagens');
  const resposta = el('atdResposta');
  const mensagem = el('atdMensagem');
  const simularForm = el('atdSimular');
  const simularAbrir = el('atdSimularAbrir');

  const sugerir = el('atdSugerir');
  const agenteLinha = el('atdAgente');
  const agenteTexto = el('atdAgenteTexto');
  const agenteBotao = el('atdAgenteBotao');

  let atual = null;
  let atualDados = null;
  let agenteModo = 'desligado';
  let ultimaAssinatura = '';
  const CANAL = { whatsapp: 'WhatsApp', instagram: 'Instagram' };
  const selo = (canal) => `<span class="atd-canal" data-canal="${escapeHtml(canal)}">${escapeHtml(CANAL[canal] || canal)}</span>`;

  // Datas do banco vem em UTC ("2026-12-11 18:05:00").
  function data(value) {
    if (!value) return null;
    const text = String(value).replace(' ', 'T');
    return new Date(/Z|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
  }
  function hora(value) {
    const d = data(value);
    if (!d) return '';
    const hoje = new Date();
    return d.toDateString() === hoje.toDateString()
      ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function telefone(waId) {
    const d = String(waId || '');
    const local = d.startsWith('55') ? d.slice(2) : d;
    if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
    if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
    return `+${d}`;
  }
  const STATUS = { enviada: '✓', entregue: '✓✓', lida: '✓✓ lida', falhou: 'não enviada', recebida: '' };

  function avisoDeConfiguracao(data) {
    const partes = [];
    if (!data.envio.modo) partes.push('Respostas do WhatsApp desligadas: ligue em Configurações > Integrações e agentes.');
    else if (data.envio.modo === 'simulado') partes.push('Modo simulado: as respostas ficam só no painel, nada vai para o cliente.');
    else if (data.envio.pendencias.length) partes.push(`Falta configurar ${data.envio.pendencias.join(', ')}.`);
    if (!data.webhook.configurado) {
      partes.push(`Para receber mensagens, cole a chave secreta do app e o token de verificação em Configurações > Integrações e cadastre o webhook ${data.webhook.url} na Meta.`);
    }
    if (data.instagram?.ativo && data.instagram.pendencias.length) partes.push(`Instagram: falta ${data.instagram.pendencias.join(', ')}.`);
    if (data.agente && data.agente.modo !== 'desligado' && !data.agente.chave) partes.push('Agente de IA ligado, mas sem a chave da Anthropic.');
    aviso.textContent = partes.join(' ');
    aviso.classList.toggle('hidden', !partes.length);
  }

  function renderLista(conversas) {
    if (!conversas.length) {
      lista.innerHTML = '<li class="muted-text atd-sem">Nenhuma conversa ainda. Quando um cliente escrever no WhatsApp ou no Instagram da loja, ela aparece aqui.</li>';
      return;
    }
    lista.innerHTML = conversas
      .map(
        (c) => `
          <li>
            <button type="button" class="atd-item${atual === c.id ? ' is-active' : ''}" data-id="${escapeHtml(c.id)}">
              <span class="atd-item__top">
                <strong>${selo(c.canal)}${escapeHtml(c.nome || (c.canal === 'instagram' ? 'Cliente do Instagram' : telefone(c.waId)))}</strong>
                <small>${escapeHtml(hora(c.ultimaEm))}</small>
              </span>
              <span class="atd-item__previa">${c.ultimaDirecao === 'saida' ? 'Você: ' : ''}${escapeHtml(c.previa || '')}</span>
              ${c.anuncio ? '<span class="atd-tag">Veio de anúncio</span>' : ''}
              ${c.agentePausado && agenteModo === 'automatico' ? '<span class="atd-tag">Agente pausado</span>' : ''}
              ${c.naoLidas ? `<span class="atd-badge" aria-label="${c.naoLidas} não lidas">${c.naoLidas}</span>` : ''}
            </button>
          </li>`
      )
      .join('');
  }

  async function carregarLista() {
    try {
      const data = await api('/api/atendimento/conversas');
      avisoDeConfiguracao(data);
      simularAbrir.classList.toggle('hidden', !data.simulador);
      agenteModo = data.agente?.modo || 'desligado';
      sugerir.classList.toggle('hidden', agenteModo === 'desligado');
      renderLista(data.conversas);
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  }

  function renderAgente(c) {
    if (agenteModo !== 'automatico') {
      agenteLinha.classList.add('hidden');
      return;
    }
    agenteLinha.classList.remove('hidden');
    agenteTexto.textContent = c.agentePausado
      ? 'Agente de IA pausado nesta conversa (um atendente respondeu ou ele passou para a equipe).'
      : `Agente de IA respondendo nesta conversa (${c.respostasDoAgente} resposta(s) automática(s)).`;
    agenteBotao.textContent = c.agentePausado ? 'Reativar agente' : 'Pausar agente';
    agenteBotao.dataset.pausar = c.agentePausado ? 'nao' : 'sim';
  }

  function renderConversa(data) {
    const c = data.conversa;
    atualDados = c;
    const instagram = c.canal === 'instagram';
    el('atdNome').innerHTML = `${selo(c.canal)}${escapeHtml(c.nome || (instagram ? 'Cliente do Instagram' : telefone(c.waId)))}`;
    el('atdTelefone').textContent = ` ${instagram ? 'Instagram Direct' : telefone(c.waId)}${c.anuncio?.titulo ? ` · anúncio: ${c.anuncio.titulo}` : ''}`;
    const abrirWhats = el('atdAbrirWhats');
    abrirWhats.classList.toggle('hidden', instagram);
    if (!instagram) abrirWhats.href = `https://wa.me/${encodeURIComponent(c.waId)}`;
    resposta.texto.maxLength = instagram ? 1000 : 4096;
    const janela = el('atdJanela');
    janela.classList.toggle('hidden', c.janelaAberta);
    janela.textContent = c.janelaAberta
      ? ''
      : `Mais de 24 horas sem mensagem do cliente: o ${instagram ? 'Instagram' : 'WhatsApp'} só entrega texto livre dentro dessa janela.`;
    renderAgente(c);

    const assinatura = data.mensagens.map((m) => `${m.id}:${m.status}`).join('|');
    if (assinatura !== ultimaAssinatura) {
      ultimaAssinatura = assinatura;
      mensagensBox.innerHTML = data.mensagens
        .map(
          (m) => `
            <li class="atd-msg atd-msg--${m.direcao === 'saida' ? 'saida' : 'entrada'}">
              <p>${escapeHtml(m.texto || '')}</p>
              <small>${escapeHtml(hora(m.quando))}${m.autor ? ` · ${escapeHtml(m.autor)}` : ''}${
                m.direcao === 'saida' && STATUS[m.status] ? ` · ${escapeHtml(STATUS[m.status])}` : ''
              }${m.erro ? ` · ${escapeHtml(m.erro)}` : ''}</small>
            </li>`
        )
        .join('');
      mensagensBox.scrollTop = mensagensBox.scrollHeight;
    }

    el('atdPedidos').innerHTML = data.pedidos.length
      ? data.pedidos
          .map(
            (p) => `
              <li>
                <strong>${escapeHtml(p.codigo)}</strong>
                <span>${escapeHtml(p.statusLabel)} · ${escapeHtml(PL.format.currency(p.total))}</span>
                <small class="muted-text">${escapeHtml(hora(p.quando))}</small>
              </li>`
          )
          .join('')
      : `<li class="muted-text">${data.conversa.canal === 'instagram' ? 'No Instagram não há telefone: procure pelo código do pedido.' : 'Nenhum pedido com este telefone.'}</li>`;
  }

  async function abrir(id, { silencioso = false } = {}) {
    if (atual !== id) ultimaAssinatura = '';
    atual = id;
    vazio.classList.add('hidden');
    conversaBox.classList.remove('hidden');
    try {
      renderConversa(await api(`/api/atendimento/conversas/${encodeURIComponent(id)}`));
      if (!silencioso) carregarLista();
    } catch (error) {
      mensagem.textContent = error.message;
    }
  }

  lista.addEventListener('click', (event) => {
    const button = event.target.closest('[data-id]');
    if (button) abrir(Number(button.dataset.id));
  });

  resposta.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!atual) return;
    const texto = resposta.texto.value.trim();
    if (!texto) return;
    const botao = resposta.querySelector('button');
    botao.disabled = true;
    mensagem.textContent = '';
    try {
      const enviado = await api(`/api/atendimento/conversas/${encodeURIComponent(atual)}/mensagens`, {
        method: 'POST',
        body: { texto },
      });
      resposta.texto.value = '';
      if (enviado.simulado) mensagem.textContent = 'Modo simulado: a mensagem ficou só no painel.';
      await abrir(atual);
    } catch (error) {
      mensagem.textContent = error.message;
      await abrir(atual, { silencioso: true });
    } finally {
      botao.disabled = false;
    }
  });

  // Enter envia; Shift+Enter quebra a linha.
  resposta.texto.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      resposta.requestSubmit();
    }
  });

  sugerir.addEventListener('click', async () => {
    if (!atual) return;
    sugerir.disabled = true;
    mensagem.textContent = 'O agente está escrevendo uma sugestão…';
    try {
      const r = await api(`/api/atendimento/conversas/${encodeURIComponent(atual)}/sugestao`, { method: 'POST', body: {} });
      if (r.texto) {
        resposta.texto.value = r.texto;
        resposta.texto.focus();
        mensagem.textContent = 'Sugestão do agente: revise antes de enviar.';
      } else {
        mensagem.textContent = r.aviso || 'Sem sugestão.';
      }
    } catch (error) {
      mensagem.textContent = error.message;
    } finally {
      sugerir.disabled = false;
    }
  });

  agenteBotao.addEventListener('click', async () => {
    if (!atual) return;
    try {
      await api(`/api/atendimento/conversas/${encodeURIComponent(atual)}/agente`, {
        method: 'POST',
        body: { pausado: agenteBotao.dataset.pausar === 'sim' },
      });
      await abrir(atual);
    } catch (error) {
      mensagem.textContent = error.message;
    }
  });

  simularForm.canal.addEventListener('change', () => {
    simularForm.telefone.classList.toggle('hidden', simularForm.canal.value === 'instagram');
  });

  simularAbrir.addEventListener('click', () => simularForm.classList.toggle('hidden'));
  simularForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const result = await api('/api/atendimento/simular', {
        method: 'POST',
        body: { canal: simularForm.canal.value, nome: simularForm.nome.value, telefone: simularForm.telefone.value, texto: simularForm.texto.value },
      });
      simularForm.texto.value = '';
      await carregarLista();
      if (result.conversaId) abrir(result.conversaId);
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  });

  carregarLista();
  setInterval(() => {
    if (document.hidden) return;
    carregarLista();
    if (atual) abrir(atual, { silencioso: true });
  }, POLL_MS);
})();
