// Ferramentas trazidas do painel do flat:
//   /api/log                      Log do sistema (dono)
//   /api/atendimento/...          Central de Atendimento do WhatsApp
//   /api/webhooks/whatsapp        Webhook publico da WhatsApp Cloud API
//   /api/marketing/...            Retorno por anuncio
//   /api/seo                      Tela de SEO e Google
const express = require('express');

const db = require('../db');
const config = require('../config');
const whatsapp = require('../whatsapp');
const { authMiddleware, requirePermission, requireOwnerArea } = require('../auth');
const { handle, badRequest, notFound } = require('../http/errors');
const { cleanText, positiveId } = require('../http/validation');
const { limiters } = require('../http/security');
const { publicBaseUrl } = require('../services/urls');
const { ACTIONS, registrar, labelOf } = require('../services/audit');
const { eventosWhatsApp, assinaturaValida, comparaSegura, janelaAberta } = require('../services/atendimento');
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
        quem: row.actor_name || (row.action === 'GOOGLE_VISITA' || row.action.startsWith('WHATSAPP') || row.action === 'PEDIDO_CRIADO' ? 'Sistema' : '—'),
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
  waId: row.wa_id,
  nome: row.name || null,
  ultimaEm: row.last_message_at,
  ultimaEntradaEm: row.last_inbound_at,
  previa: row.last_preview,
  ultimaDirecao: row.last_direction,
  naoLidas: Number(row.unread || 0),
  anuncio: row.referral_source ? { origem: row.referral_source, adId: row.referral_ad_id, titulo: row.referral_headline } : null,
});

/** Grava os eventos do webhook (ou do simulador). Retorna o resumo. */
async function processarEventos(eventos, req) {
  const resumo = { mensagens: 0, duplicadas: 0, status: 0 };
  for (const evento of eventos) {
    if (evento.evento === 'mensagem') {
      const result = await db.recordInboundMessage({
        waId: evento.waId,
        name: evento.nome,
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
        await registrar(req, 'WHATSAPP_RECEBIDA', {
          entityType: 'conversa',
          entityId: result.conversation?.id,
          summary: `${evento.nome || 'Cliente'} (final ${String(evento.waId).slice(-4)})`,
          actorName: 'WhatsApp',
        });
      }
    } else if (evento.evento === 'status') {
      if (await db.updateMessageStatus(evento.idExterno, evento.status, evento.erro)) resumo.status += 1;
    }
  }
  return resumo;
}

router.get(
  '/atendimento/conversas',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao carregar as conversas.', async (req, res) => {
    const rows = await db.listConversations({ limit: 200 });
    const wa = whatsapp.configuracao();
    res.json({
      conversas: rows.map(conversaResumo),
      envio: { modo: wa.modo, pendencias: whatsapp.pendencias(wa) },
      webhook: {
        url: `${publicBaseUrl(req)}/api/webhooks/whatsapp`,
        configurado: Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET),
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

    const wa = whatsapp.configuracao();
    if (wa.modo === 'meta' && !janelaAberta(conversa.last_inbound_at)) {
      throw badRequest('Passaram 24 horas desde a última mensagem do cliente: o WhatsApp só entrega texto livre dentro dessa janela. Peça para o cliente mandar uma mensagem ou use um modelo aprovado.');
    }

    const autor = req.user.name || req.user.username;
    let enviado;
    try {
      enviado = await whatsapp.enviarTexto(conversa.wa_id, texto);
    } catch (error) {
      await db.recordOutboundMessage({ conversationId: id, body: texto, status: 'falhou', error: String(error.message).slice(0, 300), author: autor });
      throw badRequest(`Mensagem não enviada: ${String(error.message).slice(0, 300)}`);
    }
    const mensagem = await db.recordOutboundMessage({
      conversationId: id,
      waMessageId: enviado.id,
      body: texto,
      status: enviado.simulado ? 'entregue' : 'enviada',
      author: autor,
    });
    await registrar(req, 'WHATSAPP_ENVIADA', {
      entityType: 'conversa',
      entityId: id,
      summary: `Para ${conversa.name || 'cliente'} (final ${String(conversa.wa_id).slice(-4)})${enviado.simulado ? ' · simulado' : ''}`,
    });
    res.status(201).json({
      mensagem: { id: mensagem.id, direcao: 'saida', texto, status: mensagem.status, autor, quando: mensagem.created_at },
      simulado: enviado.simulado,
    });
  })
);

// Simulador: cria uma mensagem "recebida" sem a Meta, para testar a central
// e treinar a equipe. Fora de producao, ou com WHATSAPP_PROVIDER=simulado.
router.post(
  '/atendimento/simular',
  authMiddleware,
  requirePermission('atendimento'),
  handle('Erro ao simular a mensagem.', async (req, res) => {
    if (config.isProduction && whatsapp.configuracao().modo !== 'simulado') {
      throw notFound('Rota não encontrada.');
    }
    const waId = whatsapp.numeroWhatsapp(req.body?.telefone);
    const texto = cleanText(req.body?.texto, 1000);
    if (!waId || !texto) throw badRequest('Informe telefone (com DDD) e texto.');
    const nome = cleanText(req.body?.nome, 80) || null;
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
    const resumo = await processarEventos(eventosWhatsApp(payload), req);
    const conversa = await db.getConversationByWaId(waId);
    res.status(201).json({ ...resumo, conversaId: conversa?.id || null });
  })
);

// Webhook publico da Meta. GET: verificacao ao cadastrar a URL. POST: mensagens
// recebidas e status (enviada, entregue, lida, falhou) das respostas do painel.
router.get('/webhooks/whatsapp', limiters.webhooks, (req, res) => {
  const verifyToken = String(process.env.WHATSAPP_VERIFY_TOKEN || '');
  if (!verifyToken) return res.status(503).type('text/plain').send('webhook não configurado');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  if (req.query['hub.mode'] === 'subscribe' && comparaSegura(verifyToken, token) && /^[\w-]{1,200}$/.test(challenge)) {
    return res.status(200).type('text/plain').send(challenge);
  }
  return res.status(403).type('text/plain').send('forbidden');
});

router.post(
  '/webhooks/whatsapp',
  limiters.webhooks,
  handle('Erro ao processar o webhook.', async (req, res) => {
    const appSecret = String(process.env.WHATSAPP_APP_SECRET || '');
    if (!appSecret) return res.status(503).json({ message: 'Webhook não configurado (WHATSAPP_APP_SECRET).' });
    if (!assinaturaValida(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
      return res.status(401).json({ message: 'Assinatura inválida.' });
    }
    const resumo = await processarEventos(eventosWhatsApp(req.body), null);
    return res.json({ received: true, ...resumo });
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
    const meta = marketing.configuracaoMeta();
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
    const { desde, ate, linhas } = await marketing.buscarGastosMeta({ dias: 30 });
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
