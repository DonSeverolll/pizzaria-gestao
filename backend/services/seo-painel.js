// Tela de SEO (trazida do painel do flat): o que o site ja publica para o
// Google, os passos que so o dono faz fora do site (Search Console, Perfil da
// Empresa...) e quando o robo do Google passou em cada pagina.
//
// Sem tabela nova: passos marcados e visitas do robo ficam no log do sistema
// (audit_events), com quem marcou e quando.
const PASSOS = [
  {
    id: 'search_console',
    titulo: 'Site verificado no Google Search Console',
    como: 'search.google.com/search-console › Adicionar propriedade › Prefixo do URL › Tag HTML. Copie só o código do content="..." para GOOGLE_SITE_VERIFICATION na Vercel.',
  },
  {
    id: 'sitemap',
    titulo: 'Sitemap enviado',
    como: 'Search Console › Indexação › Sitemaps › digite sitemap.xml › Enviar.',
  },
  {
    id: 'indexacao',
    titulo: 'Indexação da página inicial solicitada',
    como: 'Search Console › lupa no topo › cole o endereço do site › Solicitar indexação. Se der "cota excedida", tente no dia seguinte.',
  },
  {
    id: 'perfil_empresa',
    titulo: 'Perfil da Empresa no Google (Google Maps)',
    como: 'business.google.com › cadastre como pizzaria, com endereço, horário, fotos, telefone e o link do site. É o que faz a loja aparecer no mapa.',
  },
  {
    id: 'cardapio_google',
    titulo: 'Link de pedido no Perfil da Empresa',
    como: 'No Perfil da Empresa › Editar perfil › Pedidos/Cardápio: coloque o endereço do site. O botão "Pedir online" passa a levar para o seu site.',
  },
  {
    id: 'instagram',
    titulo: 'Link do site no Instagram e no WhatsApp',
    como: 'Coloque o endereço do site na bio do Instagram e na mensagem de saudação do WhatsApp Business.',
  },
  {
    id: 'avaliacoes',
    titulo: 'Pedido de avaliação no Google aos clientes',
    como: 'Depois da entrega, mande o link de avaliação do Perfil da Empresa. Avaliações contam muito para aparecer no mapa.',
  },
  {
    id: 'dominio',
    titulo: 'Domínio próprio (.com.br)',
    como: 'Registre no Registro.br, aponte para a Vercel e defina PUBLIC_BASE_URL com o novo endereço.',
  },
];
const PASSO_IDS = PASSOS.map((passo) => passo.id);

// Robos do Google que interessam (busca, imagens, inspecao do Search Console).
const ROBO_GOOGLE = /(Googlebot(?:-Image|-Video)?|Google-InspectionTool|GoogleOther|Storebot-Google)/i;
function roboDoGoogle(userAgent) {
  const match = String(userAgent || '').match(ROBO_GOOGLE);
  return match ? match[1] : null;
}

// Paginas publicas acompanhadas na tela.
const PAGINAS = [
  { caminho: '/', nome: 'Página inicial (cardápio)' },
  { caminho: '/pedido', nome: 'Acompanhar pedido' },
  { caminho: '/sitemap.xml', nome: 'Sitemap' },
  { caminho: '/robots.txt', nome: 'robots.txt' },
];

// No maximo uma visita registrada por pagina a cada 6 horas: e um termometro,
// nao um contador, e nao pode lotar o log.
const INTERVALO_MS = 6 * 60 * 60 * 1000;
const ultimaVisita = new Map();

/** Chamado nas paginas publicas. Nunca derruba a pagina. */
async function registrarVisitaDoGoogle(caminho, userAgent, agora = Date.now()) {
  try {
    const robo = roboDoGoogle(userAgent);
    const pagina = PAGINAS.find((item) => item.caminho === caminho);
    if (!robo || !pagina) return false;
    if (agora - (ultimaVisita.get(caminho) || 0) < INTERVALO_MS) return false;
    ultimaVisita.set(caminho, agora);

    const db = require('../db');
    const recentes = await db.listAuditEvents({
      entityType: 'SEO',
      action: 'GOOGLE_VISITA',
      since: new Date(agora - INTERVALO_MS),
      limit: 50,
    });
    if (recentes.some((event) => event.metadata?.caminho === caminho)) return false;
    await db.insertAuditEvent({
      action: 'GOOGLE_VISITA',
      entityType: 'SEO',
      entityId: caminho,
      summary: `${robo} em ${caminho}`,
      metadata: { caminho, robo },
    });
    return true;
  } catch (error) {
    console.warn(`[seo] Visita do Google nao registrada: ${String(error.message).replace(/[\r\n]/g, ' ')}`);
    return false;
  }
}

const temTexto = (value) => Boolean(String(value || '').trim());

/** O que o site ja publica, conferido com os dados atuais da loja. */
function publicado({ settings, hours, baseUrl, env = process.env }) {
  const horarios = (hours || []).filter((entry) => Number(entry.enabled));
  const dominioProprio = /^https:\/\//i.test(baseUrl) && !/\.vercel\.app$|localhost|127\.0\.0\.1/i.test(new URL(baseUrl).hostname);
  return [
    { id: 'jsonld', titulo: 'Ficha da pizzaria para o Google (dados estruturados)', ok: true, detalhe: 'Tipo Restaurant com nome, logo e link do cardápio.' },
    { id: 'endereco', titulo: 'Endereço e cidade na ficha', ok: temTexto(settings?.address) && temTexto(settings?.city), detalhe: 'Preencha endereço e "Bairro e cidade" em Configurações.' },
    { id: 'telefone', titulo: 'Telefone na ficha', ok: temTexto(settings?.phone), detalhe: 'Preencha o WhatsApp/telefone em Configurações.' },
    { id: 'horarios', titulo: 'Horário de funcionamento na ficha', ok: horarios.length > 0, detalhe: horarios.length ? `${horarios.length} dia(s) com horário.` : 'Cadastre os horários em Configurações.' },
    { id: 'instagram', titulo: 'Instagram ligado à ficha', ok: /^https:\/\//i.test(String(settings?.instagram_url || '')), detalhe: 'Preencha o Instagram em Configurações.' },
    { id: 'sitemap', titulo: 'sitemap.xml e robots.txt', ok: true, detalhe: `${baseUrl}/sitemap.xml` },
    { id: 'verificacao', titulo: 'Tag de verificação do Google', ok: temTexto(env.GOOGLE_SITE_VERIFICATION), detalhe: 'Defina GOOGLE_SITE_VERIFICATION na Vercel.' },
    { id: 'dominio', titulo: 'Endereço próprio do site', ok: dominioProprio, detalhe: baseUrl },
  ];
}

function estadoDosPassos(eventos, evidencias) {
  // Ultimo evento de cada passo decide o estado (eventos vem do mais novo).
  const marcados = new Map();
  for (const event of eventos) {
    const passo = event.metadata?.passo;
    if (!passo || marcados.has(passo)) continue;
    marcados.set(passo, { feito: event.action === 'SEO_PASSO_FEITO', quando: event.created_at, quem: event.actor_name });
  }
  return PASSOS.map((passo) => {
    const manual = marcados.get(passo.id);
    if (manual) return { ...passo, ...manual, origem: 'manual', detalhe: null };
    const auto =
      passo.id === 'search_console' && evidencias.verificacao
        ? 'A tag de verificação está publicada no site.'
        : passo.id === 'sitemap' && evidencias.sitemapLidoEm
          ? 'O robô do Google já leu o sitemap.'
          : passo.id === 'dominio' && evidencias.dominioProprio
            ? 'PUBLIC_BASE_URL aponta para um domínio próprio.'
            : null;
    return {
      ...passo,
      feito: Boolean(auto),
      origem: auto ? 'automatico' : null,
      quando: passo.id === 'sitemap' ? evidencias.sitemapLidoEm || null : null,
      quem: null,
      detalhe: auto,
    };
  });
}

function visitasPorPagina(eventos, agora = Date.now()) {
  const limite30d = agora - 30 * 24 * 60 * 60 * 1000;
  return PAGINAS.map((pagina) => {
    const daPagina = eventos.filter((event) => event.metadata?.caminho === pagina.caminho);
    const ultima = daPagina[0] || null;
    return {
      ...pagina,
      ultima: ultima ? ultima.created_at : null,
      robo: ultima?.metadata?.robo || null,
      visitas30d: daPagina.filter((event) => new Date(`${String(event.created_at).replace(' ', 'T')}Z`).getTime() >= limite30d).length,
    };
  });
}

async function estadoDoSeo({ settings, hours, baseUrl, env = process.env }) {
  const db = require('../db');
  const eventos = await db.listAuditEvents({ entityType: 'SEO', limit: 1000 });
  const passosEventos = eventos.filter((event) => event.action === 'SEO_PASSO_FEITO' || event.action === 'SEO_PASSO_DESFEITO');
  const visitasEventos = eventos.filter((event) => event.action === 'GOOGLE_VISITA');
  const itens = publicado({ settings, hours, baseUrl, env });
  const visitas = visitasPorPagina(visitasEventos);
  const passos = estadoDosPassos(passosEventos, {
    verificacao: itens.find((item) => item.id === 'verificacao').ok,
    dominioProprio: itens.find((item) => item.id === 'dominio').ok,
    sitemapLidoEm: visitas.find((item) => item.caminho === '/sitemap.xml').ultima,
  });
  return { baseUrl, publicado: itens, passos, visitas };
}

module.exports = {
  PASSOS,
  PASSO_IDS,
  PAGINAS,
  roboDoGoogle,
  registrarVisitaDoGoogle,
  publicado,
  estadoDosPassos,
  visitasPorPagina,
  estadoDoSeo,
  _limparCache: () => ultimaVisita.clear(),
};
