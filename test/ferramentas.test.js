// Testes de unidade das ferramentas trazidas do projeto do flat: regras puras,
// sem banco nem rede.
const test = require('node:test');
const assert = require('node:assert/strict');

const wa = require('../backend/whatsapp');
const { atribuicaoDoPedido, canalDoToque, hostDoReferrer } = require('../backend/services/attribution');
const { buildDashboard, localParts, parseTimestamp } = require('../backend/services/dashboard');
const { buildJsonLd, jsonLdScript, injectSeo } = require('../backend/services/seo');
const { diagnosticar } = require('../backend/services/diagnostico');
const { textosDaVitrine, renderVitrine, cidadeCurta } = require('../backend/services/vitrine');

test('whatsapp: numero no formato wa.me', () => {
  assert.equal(wa.numeroWhatsapp('(81) 99999-0000'), '5581999990000');
  assert.equal(wa.numeroWhatsapp('8133334444'), '558133334444');
  assert.equal(wa.numeroWhatsapp('+55 81 99999-0000'), '5581999990000');
  assert.equal(wa.numeroWhatsapp('123'), null);
  assert.equal(wa.numeroWhatsapp(null), null);
  assert.equal(wa.linkWhatsapp('', 'oi'), null);
  assert.equal(wa.linkWhatsapp('81999990000', 'oi tudo'), 'https://wa.me/5581999990000?text=oi%20tudo');
});

test('whatsapp: mensagem de cada etapa do pedido', () => {
  const order = { id: 7, order_code: 'PL-ABC123', customer_name: 'Maria Souza', status: 'em-entrega' };
  const texto = wa.mensagemStatus(order, { loja: 'Pizzaria X', baseUrl: 'https://x.com/' });
  assert.match(texto, /Maria/);
  assert.doesNotMatch(texto, /Souza/);
  assert.match(texto, /PL-ABC123/);
  assert.match(texto, /https:\/\/x\.com\/pedido\?codigo=PL-ABC123/);
  const entregue = wa.mensagemStatus({ ...order, status: 'entregue' }, { loja: 'Pizzaria X', baseUrl: 'https://x.com' });
  assert.doesNotMatch(entregue, /Acompanhe/);
  assert.equal(wa.mensagemStatus({ ...order, status: 'inexistente' }), null);
});

test('whatsapp: corpo da Cloud API com texto e com template', () => {
  const order = { id: 1, order_code: 'PL-1', customer_name: 'Ana', status: 'pronto' };
  const texto = wa.corpoMensagem({ para: '5581', texto: 'oi', order, config: wa.configuracao({}) });
  assert.deepEqual(texto.text, { body: 'oi', preview_url: true });
  const template = wa.corpoMensagem({
    para: '5581',
    texto: 'oi',
    order,
    config: wa.configuracao({ WHATSAPP_TEMPLATE_NAME: 'status_pedido' }),
  });
  assert.equal(template.type, 'template');
  assert.equal(template.template.language.code, 'pt_BR');
  assert.deepEqual(
    template.template.components[0].parameters.map((p) => p.text),
    ['Ana', 'PL-1', 'Pronto']
  );
});

test('whatsapp: envio automatico nunca lanca e respeita a configuracao', async () => {
  const order = { id: 1, order_code: 'PL-1', customer_name: 'Ana', customer_phone: '81999990000', status: 'pronto' };

  assert.deepEqual(await wa.notificarStatusPedido(order, { env: {} }), { enviado: false, motivo: 'desligado' });
  assert.equal((await wa.notificarStatusPedido({ ...order, customer_phone: '' }, { env: { WHATSAPP_PROVIDER: 'meta' } })).motivo, 'pedido sem telefone');
  assert.match(
    (await wa.notificarStatusPedido(order, { env: { WHATSAPP_PROVIDER: 'meta' } })).motivo,
    /WHATSAPP_PHONE_NUMBER_ID/
  );

  const env = { WHATSAPP_PROVIDER: 'meta', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'tok' };
  let chamada;
  const ok = await wa.notificarStatusPedido(order, {
    env,
    fetchImpl: async (url, init) => {
      chamada = { url, init };
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
    },
  });
  assert.deepEqual(ok, { enviado: true, simulado: false, id: 'wamid.1' });
  assert.equal(chamada.url, 'https://graph.facebook.com/v26.0/123/messages');
  assert.equal(chamada.init.headers.Authorization, 'Bearer tok');
  assert.equal(JSON.parse(chamada.init.body).to, '5581999990000');

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const falha = await wa.notificarStatusPedido(order, {
      env,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'token expirado' } }), { status: 401 }),
    });
    assert.deepEqual(falha, { enviado: false, motivo: 'falha no envio' });
  } finally {
    console.warn = originalWarn;
  }
});

test('origem: canal decidido pelos parametros e pelo referrer', () => {
  assert.equal(canalDoToque({ gclid: 'abc12345678', utm_source: 'instagram' }), 'GOOGLE_ADS');
  assert.equal(canalDoToque({ utm_source: 'ig', utm_medium: 'cpc' }), 'META_ADS');
  assert.equal(canalDoToque({ utm_source: 'instagram' }), 'INSTAGRAM');
  assert.equal(canalDoToque({ utm_source: 'ifood' }), 'IFOOD');
  assert.equal(canalDoToque({}, 'www.google.com.br'), 'GOOGLE');
  assert.equal(canalDoToque({}, 'l.instagram.com'), 'INSTAGRAM');
  assert.equal(canalDoToque({}, 'eviinstagram.com'), 'SITE');
  assert.equal(canalDoToque({}, 'www.google.com.evil.io'), 'SITE');
  assert.equal(canalDoToque({}, 'l.wl.co'), 'WHATSAPP');
  assert.equal(canalDoToque({ utm_source: 'panfleto' }), 'OUTRO');
  assert.equal(canalDoToque({}), 'SITE');

  assert.equal(hostDoReferrer('https://www.google.com/search?q=pizza', 'loja.com'), 'www.google.com');
  assert.equal(hostDoReferrer('https://loja.com/x', 'loja.com'), null);
  assert.equal(hostDoReferrer('lixo', 'loja.com'), null);

  // Placeholder de anuncio nao resolvido nao vira campanha.
  assert.deepEqual(atribuicaoDoPedido({ utm_source: 'facebook', utm_campaign: '{{campaign.name}}' }, 'loja.com'), {
    marketingSource: 'FACEBOOK',
    marketingCampaign: null,
  });
  assert.deepEqual(atribuicaoDoPedido(undefined, 'loja.com'), { marketingSource: 'SITE', marketingCampaign: null });
});

test('dashboard: dia e hora no fuso da loja', () => {
  // 01:30 UTC de 11/12 ainda e 22:30 do dia 10 em Sao Paulo.
  assert.deepEqual(localParts(Date.parse('2026-12-11T01:30:00Z'), 'America/Sao_Paulo'), { day: '2026-12-10', hour: 22 });
  assert.equal(parseTimestamp('2026-12-11 01:30:00'), Date.parse('2026-12-11T01:30:00Z'));
  assert.equal(parseTimestamp('2026-12-11 01:30:00+00'), Date.parse('2026-12-11T01:30:00Z'));
});

test('dashboard: totais, comparacao com ontem, origem e fila', () => {
  const now = new Date('2026-12-11T23:00:00Z'); // 20h em Sao Paulo
  const orders = [
    { created_at: '2026-12-11 22:00:00', status: 'em-preparo', total_value: 50, payment_method: 'pix', origin: 'site', marketing_source: 'INSTAGRAM', items: [{ product_name: 'Calabresa', quantity: 1, item_total: 50 }] },
    { created_at: '2026-12-11 21:00:00', status: 'entregue', total_value: 30, payment_method: 'dinheiro', origin: 'balcao', items: [{ product_name: 'Calabresa', quantity: 1, item_total: 30 }] },
    { created_at: '2026-12-11 21:30:00', status: 'cancelado', total_value: 99, payment_method: 'pix', origin: 'site', items: [] },
    // 10/12 22:30 local: conta como ontem, nao hoje.
    { created_at: '2026-12-11 01:30:00', status: 'entregue', total_value: 40, payment_method: 'cartao', origin: 'site', items: [{ product_name: 'Marguerita', quantity: 2, item_total: 40 }] },
  ];

  const data = buildDashboard(orders, { days: 7, now, timeZone: 'America/Sao_Paulo' });
  assert.equal(data.today.orders, 2);
  assert.equal(data.today.revenue, 80);
  assert.equal(data.today.cancelled, 1);
  assert.equal(data.today.avgTicket, 40);
  assert.equal(data.today.revenueVsYesterday, 100);
  assert.equal(data.period.orders, 3);
  assert.equal(data.period.revenue, 120);
  assert.equal(data.series.length, 7);
  assert.equal(data.series.at(-1).day, '2026-12-11');
  assert.equal(data.series.at(-1).revenue, 80);
  assert.equal(data.series.at(-2).revenue, 40);
  assert.equal(data.queue['em-preparo'], 1);
  assert.equal(data.peakHour !== null, true);
  assert.deepEqual(
    data.sources.map((source) => source.key).sort(),
    ['BALCAO', 'INSTAGRAM', 'SITE']
  );
  assert.equal(data.topProducts[0].name, 'Calabresa');

  const semValores = buildDashboard(orders, { days: 7, now, timeZone: 'America/Sao_Paulo', includeRevenue: false });
  assert.equal(semValores.today.revenue, undefined);
  assert.equal(semValores.period.revenue, undefined);
  assert.ok(semValores.series.every((entry) => entry.revenue === undefined));
});

test('seo: JSON-LD do restaurante a partir do cadastro', () => {
  const data = buildJsonLd({
    settings: { company_name: 'Pizzaria </script> X', phone: '81 3333-4444', address: 'Rua A, 1', logo_url: '/logo.png' },
    hours: [
      { day_of_week: 5, open_time: '18:00', close_time: '23:30', enabled: 1 },
      { day_of_week: 1, open_time: '18:00', close_time: '23:00', enabled: 0 },
    ],
    baseUrl: 'https://loja.com',
  });
  assert.equal(data['@type'], 'Restaurant');
  assert.equal(data.logo, 'https://loja.com/logo.png');
  assert.equal(data.openingHoursSpecification.length, 1);
  assert.equal(data.openingHoursSpecification[0].dayOfWeek, 'https://schema.org/Friday');

  const script = jsonLdScript(data);
  assert.equal(script.match(/<\/script>/g).length, 1, 'nome da loja nao fecha a tag');
  const html = injectSeo('<html><head><title>x</title></head><body></body></html>', {
    settings: { company_name: 'A "B"' },
    hours: [],
    baseUrl: 'https://loja.com',
  });
  assert.match(html, /content="A &quot;B&quot;"/);
});

test('diagnostico: aponta o que falta sem expor segredos', () => {
  const vazio = diagnosticar({ provider: 'sqlite', settings: {}, env: {}, isProduction: true });
  assert.equal(vazio.pronto, false);
  const porChave = Object.fromEntries(vazio.checks.map((item) => [item.key, item.status]));
  assert.equal(porChave.jwt, 'pendente');
  assert.equal(porChave.banco, 'pendente');
  assert.equal(porChave.whatsapp, 'pendente');

  const segredo = 'x'.repeat(40);
  const completo = diagnosticar({
    provider: 'firestore',
    settings: { pix_key: 'a', pix_owner_name: 'b', pix_city: 'c', phone: '81999990000', address: 'Rua A, 1', city: 'Centro, Recife' },
    env: {
      JWT_SECRET: segredo,
      PUBLIC_BASE_URL: 'https://loja.com',
      MERCADOPAGO_ACCESS_TOKEN: 'mp',
      MERCADOPAGO_WEBHOOK_SECRET: 'wh',
      FIREBASE_STORAGE_BUCKET: 'b',
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_PHONE_NUMBER_ID: '1',
      WHATSAPP_ACCESS_TOKEN: 'tok-secreto',
      WHATSAPP_TEMPLATE_NAME: 'status_pedido',
      WHATSAPP_VERIFY_TOKEN: 'v',
      WHATSAPP_APP_SECRET: 'app-secreto',
      META_ADS_ACCESS_TOKEN: 'ads-secreto',
      META_AD_ACCOUNT_ID: '123456',
    },
    isProduction: true,
  });
  assert.equal(completo.pronto, true);
  assert.ok(completo.checks.every((item) => item.status === 'ok'));
  assert.ok(!JSON.stringify(completo).includes(segredo));
  assert.ok(!JSON.stringify(completo).includes('tok-secreto'));
  assert.ok(!JSON.stringify(completo).includes('app-secreto'));
  assert.ok(!JSON.stringify(completo).includes('ads-secreto'));
});

test('vitrine: textos padrao, cidade e escape', () => {
  assert.equal(cidadeCurta('Santo Amaro, Recife'), 'Recife');
  assert.equal(cidadeCurta(''), '');

  const vazio = textosDaVitrine(null);
  assert.equal(vazio.nome, 'PL Pizza');
  assert.equal(vazio.titulo, 'PL Pizza | Pizza artesanal');
  assert.equal(vazio.mapa, '#local');
  assert.doesNotMatch(vazio.chamada, / em /);

  const loja = textosDaVitrine({ company_name: 'Bella', city: 'Centro, Olinda', address: 'Rua A, 1', maps_url: 'javascript:x' });
  assert.equal(loja.titulo, 'Bella | Pizza artesanal em Olinda');
  assert.match(loja.mapa, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Bella%2C%20Rua%20A%2C%201$/);

  const html = renderVitrine('<title>{{titulo}}</title>{{instagram_link}}{{desconhecido}}', {
    company_name: '<script>',
    instagram_url: 'https://instagram.com/x" onmouseover="y',
  });
  assert.equal(html, '<title>&lt;script&gt; | Pizza artesanal</title>{{desconhecido}}');
});

// ---------------------------------------------- Atendimento, anuncios, SEO

const atendimento = require('../backend/services/atendimento');
const marketing = require('../backend/services/marketing');
const seoPainel = require('../backend/services/seo-painel');
const { variantesDoTelefone } = require('../backend/routes/tools');

test('atendimento: traduz o webhook e descarta item malformado', () => {
  const eventos = atendimento.eventosWhatsApp({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              contacts: [{ wa_id: '5581999990000', profile: { name: 'Ana' } }],
              messages: [
                { from: '5581999990000', id: 'wamid.1', timestamp: '1700000000', type: 'text', text: { body: 'Oi' } },
                { from: 'abc', id: 'wamid.2', type: 'text', text: { body: 'ruim' } },
                { from: '5581999990000', id: 'wamid.3', type: 'image', image: { caption: 'cardápio?' } },
                { from: '5581999990000', id: 'wamid.4', type: 'location', location: { latitude: -8.1, longitude: -34.9, name: 'Casa' } },
              ],
              statuses: [{ id: 'wamid.9', status: 'failed', errors: [{ title: 'Fora da janela' }] }, { id: 'x', status: 'estranho' }],
            },
          },
        ],
      },
    ],
  });
  assert.equal(eventos.length, 4);
  assert.deepEqual(
    eventos.map((e) => [e.evento, e.tipo || e.status, e.corpo || e.erro]),
    [
      ['mensagem', 'texto', 'Oi'],
      ['mensagem', 'imagem', 'cardápio?'],
      ['mensagem', 'localizacao', '📍 Casa — -8.1, -34.9'],
      ['status', 'falhou', 'Fora da janela'],
    ]
  );
  assert.equal(eventos[0].nome, 'Ana');
  assert.equal(eventos[0].em.getTime(), 1700000000 * 1000);
  assert.deepEqual(atendimento.eventosWhatsApp({ object: 'page' }), []);
  assert.deepEqual(atendimento.eventosWhatsApp(null), []);
});

test('atendimento: status so avanca e assinatura confere o corpo cru', () => {
  assert.equal(atendimento.proximoStatus('enviada', 'lida'), 'lida');
  assert.equal(atendimento.proximoStatus('lida', 'entregue'), 'lida');
  assert.equal(atendimento.proximoStatus('enviada', 'falhou'), 'falhou');
  assert.equal(atendimento.proximoStatus('entregue', 'falhou'), 'entregue');
  assert.equal(atendimento.proximoStatus('falhou', 'entregue'), 'entregue');

  const crypto = require('node:crypto');
  const corpo = '{"a": "ção"}';
  const header = `sha256=${crypto.createHmac('sha256', 's3gredo').update(corpo).digest('hex')}`;
  assert.equal(atendimento.assinaturaValida(corpo, header, 's3gredo'), true);
  assert.equal(atendimento.assinaturaValida('{"a":"ção"}', header, 's3gredo'), false);
  assert.equal(atendimento.assinaturaValida(corpo, header, ''), false);
  assert.equal(atendimento.assinaturaValida(corpo, 'md5=1', 's3gredo'), false);

  const agora = Date.parse('2026-12-11T12:00:00Z');
  assert.equal(atendimento.janelaAberta('2026-12-11 01:00:00', agora), true);
  assert.equal(atendimento.janelaAberta('2026-12-10 11:00:00', agora), false);
  assert.equal(atendimento.janelaAberta(null, agora), false);
});

test('atendimento: telefone do WhatsApp acha o pedido digitado de outro jeito', () => {
  const variantes = variantesDoTelefone('5581977771234');
  for (const esperado of ['5581977771234', '81977771234', '(81) 97777-1234', '8177771234']) {
    assert.ok(variantes.includes(esperado), esperado);
  }
  // WhatsApp sem o 9 tambem acha o cadastro com o 9.
  assert.ok(variantesDoTelefone('558177771234').includes('81977771234'));
});

test('anuncios: chave da campanha, insights da Meta e retorno', () => {
  assert.equal(marketing.chaveCampanha('Promo Sexta!'), 'promo-sexta');
  assert.equal(marketing.chaveCampanha('  Pizza em Recife — Ação '), 'pizza-em-recife-acao');
  assert.equal(marketing.chaveCampanha(''), '');

  assert.deepEqual(
    marketing.normalizarInsight({ date_start: '2026-12-01', campaign_name: 'Promo Sexta', spend: '12.345', impressions: '1000', clicks: '40', inline_link_clicks: '25' }),
    { day: '2026-12-01', source: 'meta', campaignKey: 'promo-sexta', campaignName: 'Promo Sexta', spend: 12.35, impressions: 1000, clicks: 25 }
  );
  assert.equal(marketing.normalizarInsight({ date_start: 'ontem', campaign_name: 'x' }), null);

  const relatorio = marketing.relatorioRetorno({
    gastos: [
      { campaign_key: 'promo-sexta', campaign_name: 'Promo Sexta', source: 'meta', spend: 30, clicks: 10, impressions: 500 },
      { campaign_key: 'promo-sexta', campaign_name: 'Promo Sexta', source: 'meta', spend: 20, clicks: 5, impressions: 300 },
      { campaign_key: 'sem-venda', campaign_name: 'Sem venda', source: 'google', spend: 15 },
    ],
    orders: [
      { marketing_campaign: 'promo-sexta', marketing_source: 'META_ADS', total_value: 80, status: 'entregue' },
      { marketing_campaign: 'Promo Sexta', marketing_source: 'META_ADS', total_value: 70, status: 'pronto' },
      { marketing_campaign: 'promo-sexta', total_value: 999, status: 'cancelado' },
      { marketing_campaign: null, total_value: 40, status: 'entregue' },
    ],
  });
  const promo = relatorio.campanhas.find((c) => c.chave === 'promo-sexta');
  assert.equal(promo.gasto, 50);
  assert.equal(promo.pedidos, 2);
  assert.equal(promo.faturamento, 150);
  assert.equal(promo.retorno, 3);
  assert.equal(promo.custoPorPedido, 25);
  assert.equal(relatorio.campanhas.find((c) => c.chave === 'sem-venda').retorno, 0);
  assert.equal(relatorio.totais.gasto, 65);
  assert.equal(relatorio.totais.pedidosSemCampanha, 1);
});

test('anuncios: sincronizacao com a Meta pagina so dentro da Graph API', async () => {
  const chamadas = [];
  const fetchImpl = async (url, options) => {
    chamadas.push({ url, auth: options.headers.Authorization });
    if (chamadas.length === 1) {
      return { ok: true, json: async () => ({ data: [{ date_start: '2026-12-01', campaign_name: 'A', spend: '5' }], paging: { next: 'https://graph.facebook.com/v26.0/next?after=1' } }) };
    }
    return { ok: true, json: async () => ({ data: [{ date_start: '2026-12-02', campaign_name: 'A', spend: '7' }], paging: { next: 'https://evil.example/roubar' } }) };
  };
  const result = await marketing.buscarGastosMeta({
    env: { META_ADS_ACCESS_TOKEN: 'tok', META_AD_ACCOUNT_ID: 'act_123456789' },
    fetchImpl,
    hoje: new Date('2026-12-10T12:00:00Z'),
  });
  assert.equal(result.linhas.length, 2);
  assert.equal(chamadas.length, 2, 'nao segue paginacao para outro host');
  assert.ok(chamadas.every((c) => c.auth === 'Bearer tok' && !c.url.includes('tok')));
  assert.match(chamadas[0].url, /act_123456789\/insights/);
  await assert.rejects(() => marketing.buscarGastosMeta({ env: {} }), /META_ADS_ACCESS_TOKEN/);
});

test('seo: robo do Google, passos manuais e automaticos', async () => {
  assert.equal(seoPainel.roboDoGoogle('Mozilla/5.0 (compatible; Googlebot/2.1)'), 'Googlebot');
  assert.equal(seoPainel.roboDoGoogle('Mozilla/5.0 Chrome'), null);

  const passos = seoPainel.estadoDosPassos(
    [
      { action: 'SEO_PASSO_DESFEITO', metadata: { passo: 'perfil_empresa' }, created_at: '2026-12-02 10:00:00', actor_name: 'Ana' },
      { action: 'SEO_PASSO_FEITO', metadata: { passo: 'perfil_empresa' }, created_at: '2026-12-01 10:00:00', actor_name: 'Ana' },
      { action: 'SEO_PASSO_FEITO', metadata: { passo: 'instagram' }, created_at: '2026-12-01 10:00:00', actor_name: 'Bia' },
    ],
    { verificacao: true, dominioProprio: false, sitemapLidoEm: null }
  );
  const porId = Object.fromEntries(passos.map((p) => [p.id, p]));
  assert.equal(porId.perfil_empresa.feito, false, 'o evento mais novo vale');
  assert.equal(porId.instagram.quem, 'Bia');
  assert.equal(porId.search_console.origem, 'automatico');
  assert.equal(porId.sitemap.feito, false);

  const itens = seoPainel.publicado({ settings: { address: 'Rua A', city: 'Recife', phone: '81' }, hours: [{ enabled: 1 }], baseUrl: 'https://plpizza.com.br', env: {} });
  assert.equal(itens.find((i) => i.id === 'dominio').ok, true);
  assert.equal(itens.find((i) => i.id === 'verificacao').ok, false);
  assert.equal(seoPainel.publicado({ settings: {}, hours: [], baseUrl: 'https://x.vercel.app', env: {} }).find((i) => i.id === 'dominio').ok, false);
});
