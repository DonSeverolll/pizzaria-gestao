// Central de Atendimento do WhatsApp (trazida do painel do flat): lista de
// conversas, conversa aberta com resposta e os pedidos do cliente ao lado.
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

  let atual = null;
  let ultimaAssinatura = '';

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
    if (!data.envio.modo) partes.push('Respostas desligadas: defina WHATSAPP_PROVIDER=meta na Vercel.');
    else if (data.envio.modo === 'simulado') partes.push('Modo simulado: as respostas ficam só no painel, nada vai para o cliente.');
    else if (data.envio.pendencias.length) partes.push(`Falta configurar ${data.envio.pendencias.join(', ')}.`);
    if (!data.webhook.configurado) {
      partes.push(`Para receber mensagens, cadastre o webhook ${data.webhook.url} na Meta e defina WHATSAPP_VERIFY_TOKEN e WHATSAPP_APP_SECRET.`);
    }
    aviso.textContent = partes.join(' ');
    aviso.classList.toggle('hidden', !partes.length);
  }

  function renderLista(conversas) {
    if (!conversas.length) {
      lista.innerHTML = '<li class="muted-text atd-sem">Nenhuma conversa ainda. Quando um cliente escrever no WhatsApp da loja, ela aparece aqui.</li>';
      return;
    }
    lista.innerHTML = conversas
      .map(
        (c) => `
          <li>
            <button type="button" class="atd-item${atual === c.id ? ' is-active' : ''}" data-id="${escapeHtml(c.id)}">
              <span class="atd-item__top">
                <strong>${escapeHtml(c.nome || telefone(c.waId))}</strong>
                <small>${escapeHtml(hora(c.ultimaEm))}</small>
              </span>
              <span class="atd-item__previa">${c.ultimaDirecao === 'saida' ? 'Você: ' : ''}${escapeHtml(c.previa || '')}</span>
              ${c.anuncio ? '<span class="atd-tag">Veio de anúncio</span>' : ''}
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
      renderLista(data.conversas);
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  }

  function renderConversa(data) {
    const c = data.conversa;
    el('atdNome').textContent = c.nome || telefone(c.waId);
    el('atdTelefone').textContent = ` ${telefone(c.waId)}${c.anuncio?.titulo ? ` · anúncio: ${c.anuncio.titulo}` : ''}`;
    el('atdAbrirWhats').href = `https://wa.me/${encodeURIComponent(c.waId)}`;
    const janela = el('atdJanela');
    janela.classList.toggle('hidden', c.janelaAberta);
    janela.textContent = c.janelaAberta
      ? ''
      : 'Mais de 24 horas sem mensagem do cliente: o WhatsApp só entrega texto livre dentro dessa janela.';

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
      : '<li class="muted-text">Nenhum pedido com este telefone.</li>';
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

  simularAbrir.addEventListener('click', () => simularForm.classList.toggle('hidden'));
  simularForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const result = await api('/api/atendimento/simular', {
        method: 'POST',
        body: { nome: simularForm.nome.value, telefone: simularForm.telefone.value, texto: simularForm.texto.value },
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
