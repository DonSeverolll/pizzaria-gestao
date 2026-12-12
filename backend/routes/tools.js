// Ferramentas trazidas do painel do flat:
//   /api/log                      Log do sistema (dono)
//   /api/atendimento/...          Central de Atendimento do WhatsApp
//   /api/webhooks/whatsapp        Webhook publico da WhatsApp Cloud API
//   /api/webhooks/instagram       Webhook publico do Instagram Direct
//   /api/integracoes              Chaves das integracoes e agente de IA (dono)
//   /api/marketing/...            Retorno por anuncio
//   /api/seo                      Tela de SEO e Google
const express = require('express');

const db = require('../db');
const config = require('../config');
const whatsapp = require('../whatsapp');
const instagram = require('../instagram');
const integracoes = require('../services/integracoes/store');
const agente = require('../services/agente/agente');
const { enviarNaConversa, canalDa } = require('../services/canais');
const { authMiddleware, requirePermission, requireOwnerArea } = require('../auth');
const { handle, badRequest, notFound } = require('../http/errors');
const { cleanText, positiveId } = require('../http/validation');
const { limiters } = require('../http/security');
const { publicBaseUrl } = require('../services/urls');
const { ACTIONS, registrar, labelOf } = require('../services/audit');
const { eventosWhatsApp, eventosInstagram, idDoInstagram, assinaturaValida, comparaSegura, janelaAberta } = require('../services/atendimento');
const marketing = require('../services/marketing');
const seo = require('../services/seo-painel');

const router = express.Router();

// ------------------------------------------------------------------- Log

router.get(
  '/log',
  authMiddleware,
  requireOwnerArea('log'),
  handle('Erro ao carregar o log.', async (req, res) => {
    const action = ACTIONS[req.query.acao] ? String(req.query.acao) : undefined;
    const actorName = cleanText(req.query.autor, 80) || undefined;
    const beforeId = positiveId(req.query.antesDe) || undefined;
    const limit = Math.min(Math.max(Number(req.query.limite) || 100, 1), 300);
    // Acoes da conta Dev nao aparecem para as outras contas: busca em lotes
    // ate juntar uma pagina so com o que esta conta pode ver.
    const visiveis = [];
    let cursor = beforeId;
    let acabou = false;
    for (let lote = 0; lote < 10 && visiveis.length <= limit && !acabou; lote += 1) {
      const rows = await db.listAuditEvents({ limit: limit + 1, action, actorName, beforeId: cursor });
      acabou = rows.length < limit + 1;
      if (rows.length) cursor = rows[rows.length - 1].id;
      visiveis.push(...(req.user.isDev ? rows : rows.filter((row) => !row.metadata?.porDev)));
    }
    const pagina = visiveis.slice(0, limit);
    const rows = visiveis;
    res.json({
      eventos: pagina.map((row) => ({
        id: row.id,
        quando: row.created_at,
        quem: row.actor_name || (row.action === 'GOOGLE_VISITA' || row.action.startsWith('WHATSAPP') || row.action.startsWith('INSTAGRAM') || row.action === 'PEDIDO_CRIADO' ? 'Sistema' : '—'),
        acao: row.action,
        acaoLabel: labelOf(row.action),
        tipo: row.entity_type,
        registro: row.entity_id,
        resumo: row.summary,
      })),
      proximo: rows.length > limit && pagina.length ? pagina[pagina.length - 1].id : null,
      acoes: Object.entries(ACTIONS).map(([chave, label]) => ({ chave, label })),
    });
  })
);

// ----------------------------------------------------------- Atendimento

// Variacoes do mesmo celular: o WhatsApp manda 55 + DDD + numero, as vezes
// sem o 9; no pedido o cliente digita do jeito dele.
function variantesDoTelefone(waId) {
  const digits = String(waId || '').replace(/\D/g, '');
  const local = digits.startsWith('55') ? digits.slice(2) : digits;
  const set = new Set([digits, local]);
  if (local.length === 10) set.add(`${local.slice(0, 2)}9${local.slice(2)}`);
  if (local.length === 11) set.add(`${local.slice(0, 2)}${local.slice(3)}`);
  for (const value of [...set]) {
    if (value.length === 11) set.add(`(${value.slice(0, 2)}) ${value.slice(2, 7)}-${value.slice(7)}`);
    if (value.length === 10) set.add(`(${value.slice(0, 2)}) ${value.slice(2, 6)}-${value.slice(6)}`);
  }
  return [...set].filter(Boolean);
}

async function pedidosDoContato(waId) {
  if (idDoInstagram(waId)) return [];
  const vistos = new Map();
  for (const phone of variantesDoTelefone(waId)) {
    for (const order of await db.getOrdersByPhoneOrName({ phone })) vistos.set(order.id, order);
  }
  return [...vistos.values()]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 10)
    .map((order) => ({
      id: order.id,
      codigo: order.order_code,
      status: order.status,
      statusLabel: whatsapp.STATUS_LABELS[order.status] || order.status,
      total: Number(order.total_value ?? order.total ?? 0),
      quando: order.created_at,
    }));
}

const conversaResumo = (row) => ({
  id: row.id,
  canal: canalDa(row),
  waId: idDoInstagram(row.wa_id) ? null : row.wa_id,
  nome: row.name || null,
  ultimaEm: row.last_message_at,
  ultimaEntradaEm: row.last_inbound_at,
  previa: row.last_preview,
  ultimaDirecao: row.last_direction,
  naoLidas: Number(row.unread || 0),
  anuncio: row.referral_source ? { origem: row.referral_source, adId: row.referral_ad_id, titulo: row.referral_headline } : null,
  agentePausado: Boolean(Number(row.agent_paused || 0)),
  respostasDoAgente: Number(row.agent_auto_count || 0),
});

// Na Vercel, o que roda depois da resposta precisa do waitUntil da plataforma.
// Sem ele (ou nos testes), o agente roda antes da resposta: mais lento para a
// Meta, mas nao se perde. Fora da Vercel, o servidor segue rodando sozinho.
// Mesmo contexto que o getContext() do pacote @vercel/functions le.
function contextoVercel() {
  try {
    return globalThis[Symbol.for('@vercel/request-context')]?.get?.() || {};
  } catch {
    return {};
  }
}
async function depoisDaResposta(tarefa) {
  if (config.isTestRun) return tarefa();
  if (config.isVercel) {
    const ctx = contextoVercel();
    if (typeof ctx.waitUntil !== 'function') return tarefa();
    ctx.waitUntil(Promise.resolve().then(tarefa).catch(() => {}));
    return undefined;
  }
  Promise.resolve().then(tarefa).catch(() => {});
  return undefined;
}

/** Grava os eventos do webhook (ou do simulador). Retorna o resumo. */
async function processarEventos(eventos, req, { env = process.env, baseUrl = '' } = {}) {
  const resumo = { mensagens: 0, duplicadas: 0, status: 0, agente: [] };
  const novas = new Set();
  for (const evento of eventos) {
    if (evento.evento === 'mensagem') {
      const canal = evento.canal === 'instagram' ? 'instagram' : 'whatsapp';
      let nome = evento.nome;
      if (canal === 'instagram' && !nome && !(await db.getConversationByWaId(evento.waId))) {
        nome = await instagram.buscarPerfil(idDoInstagram(evento.waId), { env });
      }
      const result = await db.recordInboundMessage({
        channel: canal,
        waId: evento.waId,
        name: nome,
        waMessageId: evento.idExterno,
        type: evento.tipo,
        body: evento.corpo,
        createdAt: evento.em,
        referral: evento.referral,
      });
      if (result.duplicate) {
        resumo.duplicadas += 1;
      } else {
        resumo.mensagens += 1;
        if (result.conversation?.id) novas.add(result.conversation.id);
        await registrar(req, canal === 'instagram' ? 'INSTAGRAM_RECEBIDA' : 'WHATSAPP_RECEBIDA', {
          entityType: 'conversa',
          entityId: result.conversation?.id,
          summary: canal === 'instagram' ? `${nome || 'Cliente'} (Instagram)` : `${nome || 'Cliente'} (final ${String(evento.waId).slice(-4)})`,
          actorName: canal === 'instagram' ? 'Instagram' : 'WhatsApp',
        });
      }
    } else if (evento.evento === 'status') {
      if (await db.updateMessageStatus(evento.idExterno, evento.status, evento.erro)) resumo.status += 1;
    }
  }
  // Agente de IA: uma vez por conversa que recebeu mensagem nova.
  if (novas.size && agente.configAgente(env).modo === 'automatico') {
    await depoisDaResposta(async () => {
      for (const conversaId of novas) {
        resumo.agente.push(await agente.aoReceberMensagem(conversaId, { env, baseUrl, variantesDoTelefone, esperaMs: config.isTestRun ? 0 : undefined }));
      }
    });
  }
  return resumo;
}

router.get(
  '/atendimento/conversas',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao carregar as conversas.', async (req, res) => {
    const [rows, env] = await Promise.all([db.listConversations({ limit: 200 }), integracoes.ambiente()]);
    const wa = whatsapp.configuracao(env);
    const ig = instagram.configuracao(env);
    const ia = agente.configAgente(env);
    const webhookOk = Boolean(env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_APP_SECRET);
    res.json({
      conversas: rows.map(conversaResumo),
      envio: { modo: wa.modo, pendencias: whatsapp.pendencias(wa) },
      instagram: { ativo: ig.ativo, pendencias: instagram.pendencias(ig) },
      agente: { modo: ia.modo, chave: Boolean(ia.apiKey), canais: ia.canais },
      webhook: {
        url: `${publicBaseUrl(req)}/api/webhooks/whatsapp`,
        urlInstagram: `${publicBaseUrl(req)}/api/webhooks/instagram`,
        configurado: webhookOk,
      },
      simulador: !config.isProduction || wa.modo === 'simulado',
    });
  })
);

router.get(
  '/atendimento/conversas/:id',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao abrir a conversa.', async (req, res) => {
    const id = positiveId(req.params.id);
    const conversa = id && (await db.getConversationById(id));
    if (!conversa) throw notFound('Conversa não encontrada.');
    const [mensagens, pedidos] = await Promise.all([db.listChatMessages(id), pedidosDoContato(conversa.wa_id)]);
    if (Number(conversa.unread)) await db.markConversationRead(id);
    res.json({
      conversa: { ...conversaResumo(conversa), naoLidas: 0, janelaAberta: janelaAberta(conversa.last_inbound_at) },
      mensagens: mensagens.map((m) => ({
        id: m.id,
        direcao: m.direction,
        tipo: m.type,
        texto: m.body,
        status: m.status,
        erro: m.error,
        autor: m.author,
        quando: m.created_at,
      })),
      pedidos,
    });
  })
);

router.post(
  '/atendimento/conversas/:id/mensagens',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao enviar a mensagem.', async (req, res) => {
    const id = positiveId(req.params.id);
    const conversa = id && (await db.getConversationById(id));
    if (!conversa) throw notFound('Conversa não encontrada.');
    const texto = typeof req.body?.texto === 'string' ? req.body.texto.trim().slice(0, 4096) : '';
    if (!texto) throw badRequest('Escreva a mensagem.');

    const env = await integracoes.ambiente();
    const autor = req.user.name || req.user.username;
    const { mensagem, simulado, canal } = await enviarNaConversa(conversa, texto, { autor, env });
    await registrar(req, canal === 'instagram' ? 'INSTAGRAM_ENVIADA' : 'WHATSAPP_ENVIADA', {
      entityType: 'conversa',
      entityId: id,
      summary: `Para ${conversa.name || 'cliente'} (${canal === 'instagram' ? 'Instagram' : `final ${String(conversa.wa_id).slice(-4)}`})${simulado ? ' · simulado' : ''}`,
    });
    // Atendente respondeu: o agente automatico para nesta conversa.
    if (!Number(conversa.agent_paused) && agente.configAgente(env).modo === 'automatico') {
      await db.setConversationAgent(id, { paused: true });
    }
    res.status(201).json({
      mensagem: { id: mensagem.id, direcao: 'saida', texto: mensagem.body, status: mensagem.status, autor, quando: mensagem.created_at },
      simulado,
    });
  })
);

// "Sugerir resposta": o agente escreve, o atendente revisa e envia.
router.post(
  '/atendimento/conversas/:id/sugestao',
  authMiddleware,
  requirePermission('atendimento'),
  limiters.webhooks,
  handle('Erro ao sugerir a resposta.', async (req, res) => {
    const id = positiveId(req.params.id);
    if (!id) throw notFound('Conversa não encontrada.');
    const env = await integracoes.ambiente();
    const execucao = await agente.sugerir(id, { env, baseUrl: publicBaseUrl(req), variantesDoTelefone, req });
    if (execucao.resultado === 'respondeu') return res.json({ texto: execucao.texto });
    if (execucao.resultado === 'transferiu') return res.json({ texto: null, aviso: `O agente acha melhor um atendente responder: ${execucao.motivo}` });
    throw badRequest(execucao.motivo || 'O agente não conseguiu sugerir uma resposta.');
  })
);

// Pausar ou reativar o agente automatico numa conversa.
router.post(
  '/atendimento/conversas/:id/agente',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao mudar o agente da conversa.', async (req, res) => {
    const id = positiveId(req.params.id);
    const conversa = id && (await db.getConversationById(id));
    if (!conversa) throw notFound('Conversa não encontrada.');
    const pausado = req.body?.pausado === true;
    const atualizada = await db.setConversationAgent(id, pausado ? { paused: true } : { paused: false, autoCount: 0 });
    await registrar(req, pausado ? 'AGENTE_PAUSADO' : 'AGENTE_REATIVADO', { entityType: 'conversa', entityId: id, summary: conversa.name || 'Cliente' });
    res.json({ conversa: conversaResumo(atualizada) });
  })
);

// Simulador: cria uma mensagem "recebida" sem a Meta, para testar a central
// e treinar a equipe. Fora de producao, ou com WHATSAPP_PROVIDER=simulado.
router.post(
  '/atendimento/simular',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao simular a mensagem.', async (req, res) => {
    const env = await integracoes.ambiente();
    if (config.isProduction && whatsapp.configuracao(env).modo !== 'simulado') {
      throw notFound('Rota não encontrada.');
    }
    const texto = cleanText(req.body?.texto, 1000);
    const nome = cleanText(req.body?.nome, 80) || null;
    const opcoes = { env, baseUrl: publicBaseUrl(req) };
    if (req.body?.canal === 'instagram') {
      if (!texto) throw badRequest('Escreva o texto.');
      const igsid = String(9000000000000000 + Math.floor(Math.random() * 999999999));
      const conhecido = typeof req.body?.igsid === 'string' && /^\d{5,30}$/.test(req.body.igsid) ? req.body.igsid : igsid;
      const payloadIg = {
        object: 'instagram',
        entry: [{ id: '0', time: Date.now(), messaging: [{ sender: { id: conhecido }, recipient: { id: '0' }, timestamp: Date.now(), message: { mid: `sim-ig-in-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, text: texto } }] }],
      };
      const eventosIg = eventosInstagram(payloadIg).map((e) => ({ ...e, nome: nome || e.nome }));
      const resumoIg = await processarEventos(eventosIg, req, opcoes);
      const conversaIg = await db.getConversationByWaId(`ig:${conhecido}`);
      return res.status(201).json({ ...resumoIg, conversaId: conversaIg?.id || null });
    }
    const waId = whatsapp.numeroWhatsapp(req.body?.telefone);
    if (!waId || !texto) throw badRequest('Informe telefone (com DDD) e texto.');
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: waId, profile: { name: nome || undefined } }],
                messages: [{ from: waId, id: `sim-in-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } }],
              },
            },
          ],
        },
      ],
    };
    const resumo = await processarEventos(eventosWhatsApp(payload), req, opcoes);
    const conversa = await db.getConversationByWaId(waId);
    res.status(201).json({ ...resumo, conversaId: conversa?.id || null });
  })
);

// Webhooks publicos da Meta (WhatsApp e Instagram, mesmo app). GET:
// verificacao ao cadastrar a URL. POST: mensagens recebidas e status das
// respostas do painel. Token e chave secreta vem de Configuracoes > Integracoes
// (ou das variaveis WHATSAPP_VERIFY_TOKEN e WHATSAPP_APP_SECRET).
function verificarWebhook() {
  return handle('Erro ao verificar o webhook.', async (req, res) => {
    const env = await integracoes.ambiente();
    const verifyToken = String(env.WHATSAPP_VERIFY_TOKEN || '');
    if (!verifyToken) return res.status(503).type('text/plain').send('webhook não configurado');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    if (req.query['hub.mode'] === 'subscribe' && comparaSegura(verifyToken, token) && /^[\w-]{1,200}$/.test(challenge)) {
      return res.status(200).type('text/plain').send(challenge);
    }
    return res.status(403).type('text/plain').send('forbidden');
  });
}

function receberWebhook(traduzir) {
  return handle('Erro ao processar o webhook.', async (req, res) => {
    const env = await integracoes.ambiente();
    const appSecret = String(env.WHATSAPP_APP_SECRET || '');
    if (!appSecret) return res.status(503).json({ message: 'Webhook não configurado: cole a chave secreta do app em Configurações.' });
    if (!assinaturaValida(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
      return res.status(401).json({ message: 'Assinatura inválida.' });
    }
    const resumo = await processarEventos(traduzir(req.body, env), null, { env, baseUrl: publicBaseUrl(req) });
    return res.json({ received: true, mensagens: resumo.mensagens, duplicadas: resumo.duplicadas, status: resumo.status, agente: resumo.agente });
  });
}

router.get('/webhooks/whatsapp', limiters.webhooks, verificarWebhook());
router.post('/webhooks/whatsapp', limiters.webhooks, receberWebhook((body) => eventosWhatsApp(body)));

router.get('/webhooks/instagram', limiters.webhooks, verificarWebhook());
router.post(
  '/webhooks/instagram',
  limiters.webhooks,
  receberWebhook((body, env) => {
    const ig = instagram.configuracao(env);
    return ig.ativo ? eventosInstagram(body, { contaPropria: ig.igAccountId }) : [];
  })
);

// ------------------------------------------------------------ Integracoes

router.get(
  '/integracoes',
  authMiddleware,
  requireOwnerArea('config'),
  handle('Erro ao carregar as integrações.', async (req, res) => {
    const resumo = await integracoes.resumoParaTela();
    const base = publicBaseUrl(req);
    res.json({
      ...resumo,
      webhooks: { whatsapp: `${base}/api/webhooks/whatsapp`, instagram: `${base}/api/webhooks/instagram` },
    });
  })
);

router.put(
  '/integracoes/:chave',
  authMiddleware,
  requireOwnerArea('config'),
  handle('Erro ao salvar a integração.', async (req, res) => {
    const chave = String(req.params.chave || '').toUpperCase();
    if (!integracoes.CATALOGO.some((item) => item.chave === chave)) throw notFound('Integração não encontrada.');
    const valores = req.body?.valores && typeof req.body.valores === 'object' && !Array.isArray(req.body.valores) ? req.body.valores : {};
    const limpar = Array.isArray(req.body?.limpar) ? req.body.limpar.map(String).slice(0, 30) : [];
    const { alterados } = await integracoes.salvar(chave, { valores, limpar }, { ator: req.user.name || req.user.username });
    if (alterados.length) {
      const titulo = integracoes.CATALOGO.find((item) => item.chave === chave).titulo;
      // So os nomes dos campos: valor de chave nunca vai para o log.
      await registrar(req, 'INTEGRACAO_SALVA', { entityType: 'integracao', entityId: chave, summary: `${titulo}: ${alterados.join(', ')}`, metadata: { campos: alterados } });
    }
    res.json({ alterados, ...(await integracoes.resumoParaTela()) });
  })
);

// Teste do agente com uma pergunta qualquer, sem conversa: confere a chave e o tom.
router.post(
  '/integracoes/agente/teste',
  authMiddleware,
  requireOwnerArea('config'),
  limiters.webhooks,
  handle('Erro ao testar o agente.', async (req, res) => {
    const pergunta = cleanText(req.body?.pergunta, 500);
    if (!pergunta) throw badRequest('Escreva uma pergunta de cliente para testar.');
    const env = await integracoes.ambiente();
    const execucao = await agente.testar(pergunta, { env, baseUrl: publicBaseUrl(req) });
    res.json({ resultado: execucao.resultado, texto: execucao.texto, motivo: execucao.motivo, ferramentas: execucao.ferramentas.map((f) => f.nome) });
  })
);

// ------------------------------------------------------ Retorno por anuncio

function periodo(query) {
  const dias = [7, 14, 30, 60, 90].includes(Number(query.dias)) ? Number(query.dias) : 30;
  const fim = new Date();
  const inicio = new Date(fim.getTime() - (dias - 1) * 86400000);
  inicio.setUTCHours(0, 0, 0, 0);
  return { dias, inicio, fim, desde: inicio.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) };
}

router.get(
  '/marketing/retorno',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao montar o retorno por anúncio.', async (req, res) => {
    const p = periodo(req.query);
    const [orders, gastos, sincronizacoes] = await Promise.all([
      db.getOrdersBetween(p.inicio, p.fim),
      db.listAdSpend({ since: p.desde, until: p.ate }),
      db.listAuditEvents({ action: 'ANUNCIOS_SINCRONIZADOS', limit: 1 }),
    ]);
    const meta = marketing.configuracaoMeta(await integracoes.ambiente());
    res.json({
      periodo: { dias: p.dias, desde: p.desde, ate: p.ate },
      ...marketing.relatorioRetorno({ orders, gastos }),
      lancamentos: gastos
        .filter((row) => row.source !== 'meta')
        .slice(0, 100)
        .map((row) => ({ id: row.id, dia: row.day, fonte: marketing.FONTES[row.source] || row.source, campanha: row.campaign_name, gasto: Number(row.spend) })),
      meta: {
        configurado: Boolean(meta.token && meta.conta),
        ultimaSincronizacao: sincronizacoes[0]?.created_at || null,
      },
      fontes: Object.entries(marketing.FONTES).map(([chave, label]) => ({ chave, label })),
    });
  })
);

router.post(
  '/marketing/sincronizar',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao sincronizar com a Meta.', async (req, res) => {
    const { desde, ate, linhas } = await marketing.buscarGastosMeta({ dias: 30, env: await integracoes.ambiente() });
    const gravadas = await db.upsertAdSpend(linhas);
    await registrar(req, 'ANUNCIOS_SINCRONIZADOS', { entityType: 'anuncios', summary: `${gravadas} linha(s) de ${desde} a ${ate}` });
    res.json({ gravadas, desde, ate });
  })
);

router.post(
  '/marketing/gastos',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao lançar o gasto.', async (req, res) => {
    const day = marketing.isoDay(req.body?.dia);
    const campanha = cleanText(req.body?.campanha, 200);
    const fonte = Object.keys(marketing.FONTES).includes(req.body?.fonte) && req.body.fonte !== 'meta' ? req.body.fonte : null;
    const gasto = Number(req.body?.gasto);
    if (!day || !campanha || !fonte || !(gasto >= 0) || gasto > 1e7) {
      throw badRequest('Informe dia, campanha, fonte (Google, iFood ou outro) e valor gasto.');
    }
    const campaignKey = marketing.chaveCampanha(campanha);
    if (!campaignKey) throw badRequest('Nome de campanha inválido.');
    await db.upsertAdSpend([{ day, source: fonte, campaignKey, campaignName: campanha, spend: Math.round(gasto * 100) / 100 }]);
    await registrar(req, 'ANUNCIO_GASTO', { entityType: 'anuncios', summary: `${campanha} · ${day} · R$ ${gasto.toFixed(2)}` });
    res.status(201).json({ ok: true });
  })
);

router.delete(
  '/marketing/gastos/:id',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao excluir o gasto.', async (req, res) => {
    const id = positiveId(req.params.id);
    const result = id ? await db.deleteAdSpend(id) : { changes: 0 };
    if (!result.changes) throw notFound('Lançamento não encontrado.');
    res.json({ ok: true });
  })
);

// ------------------------------------------------------------------- SEO

router.get(
  '/seo',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao carregar o SEO.', async (req, res) => {
    const [settings, hours] = await Promise.all([db.getStoreSettings(), db.getStoreHours()]);
    res.json(await seo.estadoDoSeo({ settings, hours, baseUrl: publicBaseUrl(req) }));
  })
);

router.post(
  '/seo/passos',
  authMiddleware,
  requirePermission('marketing'),
  handle('Erro ao marcar o passo.', async (req, res) => {
    const passo = String(req.body?.passo || '');
    if (!seo.PASSO_IDS.includes(passo)) throw badRequest('Passo desconhecido.');
    const feito = req.body?.feito === true;
    const titulo = seo.PASSOS.find((item) => item.id === passo).titulo;
    await registrar(req, feito ? 'SEO_PASSO_FEITO' : 'SEO_PASSO_DESFEITO', { entityType: 'SEO', entityId: passo, summary: titulo, metadata: { passo } });
    res.json({ ok: true });
  })
);

module.exports = router;
module.exports.variantesDoTelefone = variantesDoTelefone;
