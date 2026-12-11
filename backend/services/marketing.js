// Retorno por anuncio (trazido do painel do flat). A Meta sabe quanto custou
// cada campanha; quem sabe se o clique virou pedido e o nosso banco. O
// relatorio junta os dois pelo nome da campanha: o link do anuncio leva
// utm_campaign com o nome da campanha (na Meta: utm_campaign={{campaign.name}}),
// que fica gravado no pedido (orders.marketing_campaign).
const DEFAULT_GRAPH_VERSION = 'v26.0';
const TIMEOUT_MS = 15000;

const FONTES = { meta: 'Meta (Instagram/Facebook)', google: 'Google Ads', ifood: 'iFood', outro: 'Outro' };

/** "Promo Sexta!" e "promo-sexta" viram a mesma chave. */
function chaveCampanha(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

const numero = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const centavos = (value) => Math.round(numero(value) * 100) / 100;
const isoDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);

function configuracaoMeta(env = process.env) {
  const conta = String(env.META_AD_ACCOUNT_ID || '').trim().replace(/^act_/, '');
  return {
    token: String(env.META_ADS_ACCESS_TOKEN || '').trim() || null,
    conta: /^\d{5,25}$/.test(conta) ? `act_${conta}` : null,
    versao: String(env.META_GRAPH_VERSION || env.WHATSAPP_GRAPH_VERSION || '').trim() || DEFAULT_GRAPH_VERSION,
  };
}

/** Linha de insights da Meta (level=campaign, um dia) -> linha de ad_spend. */
function normalizarInsight(linha) {
  const day = isoDay(linha?.date_start);
  const nome = String(linha?.campaign_name || '').slice(0, 200);
  const chave = chaveCampanha(nome);
  if (!day || !chave) return null;
  return {
    day,
    source: 'meta',
    campaignKey: chave,
    campaignName: nome,
    spend: centavos(linha.spend),
    impressions: Math.trunc(numero(linha.impressions)),
    clicks: Math.trunc(numero(linha.inline_link_clicks ?? linha.clicks)),
  };
}

/**
 * Puxa o gasto diario por campanha dos ultimos `dias`. A Meta reprocessa a
 * atribuicao por ate 28 dias, entao reler a janela inteira e sobrescrever e o
 * correto. O token so vai no cabecalho, nunca na URL nem no log.
 */
async function buscarGastosMeta({ dias = 30, env = process.env, fetchImpl = fetch, hoje = new Date() } = {}) {
  const config = configuracaoMeta(env);
  if (!config.token || !config.conta) {
    const error = new Error('Configure META_ADS_ACCESS_TOKEN e META_AD_ACCOUNT_ID para sincronizar com a Meta.');
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }
  const ate = hoje.toISOString().slice(0, 10);
  const desde = new Date(hoje.getTime() - (Math.min(Math.max(dias, 1), 90) - 1) * 86400000).toISOString().slice(0, 10);
  const params = new URLSearchParams({
    level: 'campaign',
    fields: 'campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks',
    time_increment: '1',
    time_range: JSON.stringify({ since: desde, until: ate }),
    limit: '500',
  });
  let url = `https://graph.facebook.com/${config.versao}/${config.conta}/insights?${params}`;
  const linhas = [];
  for (let pagina = 0; url && pagina < 20; pagina += 1) {
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) {
      const error = new Error(`A Meta recusou a consulta: ${String(data?.error?.message || `HTTP ${response.status}`).slice(0, 200)}`);
      error.statusCode = 502;
      error.expose = true;
      throw error;
    }
    linhas.push(...(Array.isArray(data.data) ? data.data : []));
    const proxima = data?.paging?.next;
    // A proxima pagina so pode ser da propria Graph API (o token vai junto).
    url = typeof proxima === 'string' && proxima.startsWith('https://graph.facebook.com/') ? proxima : null;
  }
  return { desde, ate, linhas: linhas.map(normalizarInsight).filter(Boolean) };
}

const PAID_STATUSES_EXCLUDED = ['cancelado'];
const LABELS_ORIGEM = {
  META_ADS: 'Anúncio Meta',
  GOOGLE_ADS: 'Anúncio Google',
};

/**
 * Cruza gasto e pedidos por campanha.
 * orders: pedidos do periodo; gastos: linhas de ad_spend do mesmo periodo.
 */
function relatorioRetorno({ orders, gastos }) {
  const campanhas = new Map();
  const linha = (chave, nome) => {
    if (!campanhas.has(chave)) {
      campanhas.set(chave, { chave, nome, fontes: new Set(), gasto: 0, cliques: 0, impressoes: 0, pedidos: 0, faturamento: 0 });
    }
    return campanhas.get(chave);
  };

  for (const gasto of gastos || []) {
    const item = linha(gasto.campaign_key, gasto.campaign_name || gasto.campaign_key);
    item.fontes.add(gasto.source);
    item.gasto += numero(gasto.spend);
    item.cliques += numero(gasto.clicks);
    item.impressoes += numero(gasto.impressions);
  }

  let pedidosSemCampanha = 0;
  let faturamentoSemCampanha = 0;
  for (const order of orders || []) {
    if (PAID_STATUSES_EXCLUDED.includes(order.status)) continue;
    const total = numero(order.total_value ?? order.total);
    const chave = chaveCampanha(order.marketing_campaign);
    if (!chave) {
      pedidosSemCampanha += 1;
      faturamentoSemCampanha += total;
      continue;
    }
    const item = linha(chave, order.marketing_campaign);
    if (order.marketing_source && LABELS_ORIGEM[order.marketing_source]) item.origem = LABELS_ORIGEM[order.marketing_source];
    item.pedidos += 1;
    item.faturamento += total;
  }

  const lista = [...campanhas.values()]
    .map((item) => ({
      chave: item.chave,
      nome: item.nome,
      fontes: [...item.fontes].map((fonte) => FONTES[fonte] || fonte),
      origem: item.origem || null,
      gasto: centavos(item.gasto),
      cliques: item.cliques,
      impressoes: item.impressoes,
      pedidos: item.pedidos,
      faturamento: centavos(item.faturamento),
      // Retorno sobre o gasto (ROAS): R$ vendidos para cada R$ 1 investido.
      retorno: item.gasto > 0 ? Math.round((item.faturamento / item.gasto) * 100) / 100 : null,
      custoPorPedido: item.gasto > 0 && item.pedidos > 0 ? centavos(item.gasto / item.pedidos) : null,
    }))
    .sort((a, b) => b.gasto - a.gasto || b.faturamento - a.faturamento);

  const gastoTotal = centavos(lista.reduce((sum, item) => sum + item.gasto, 0));
  const faturamentoAnuncios = centavos(lista.reduce((sum, item) => sum + item.faturamento, 0));
  const pedidosAnuncios = lista.reduce((sum, item) => sum + item.pedidos, 0);
  return {
    campanhas: lista,
    totais: {
      gasto: gastoTotal,
      pedidos: pedidosAnuncios,
      faturamento: faturamentoAnuncios,
      retorno: gastoTotal > 0 ? Math.round((faturamentoAnuncios / gastoTotal) * 100) / 100 : null,
      custoPorPedido: gastoTotal > 0 && pedidosAnuncios > 0 ? centavos(gastoTotal / pedidosAnuncios) : null,
      pedidosSemCampanha,
      faturamentoSemCampanha: centavos(faturamentoSemCampanha),
    },
  };
}

module.exports = { FONTES, chaveCampanha, configuracaoMeta, normalizarInsight, buscarGastosMeta, relatorioRetorno, isoDay };
