// Monta o app Express: seguranca, API e arquivos do site.
//
// Para criar uma nova area da API, crie um arquivo em backend/routes/ e
// registre-o abaixo com app.use('/api', ...).
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const config = require('./config');
const { securityHeaders, limiters } = require('./http/security');
const { errorHandler } = require('./http/errors');
const { injectSeo, robotsTxt, sitemapXml } = require('./services/seo');
const { renderVitrine } = require('./services/vitrine');
const { roboDoGoogle, registrarVisitaDoGoogle, PAGINAS: SEO_PAGES } = require('./services/seo-painel');
const { publicBaseUrl } = require('./services/urls');

// Paginas do painel servidas tambem sem a extensao .html.
const ADMIN_PAGES = [
  'admin',
  'admin-mesas',
  'admin-produtos',
  'admin-pedidos',
  'admin-estoque',
  'admin-lucro',
  'admin-config',
  'admin-crm',
  'admin-pdv',
  'admin-funcionarios',
  'admin-dev',
  'admin-atendimento',
  'admin-marketing',
  'admin-seo',
  'admin-log',
];

// Paginas publicas alem da loja.
const PUBLIC_PAGES = ['pedido'];
const SERVED_PAGES = new Map([...ADMIN_PAGES, ...PUBLIC_PAGES].map((page) => [page, `${page}.html`]));

// index.html lido uma vez; o SEO e montado a cada requisicao com os dados
// atuais da loja (nome, telefone, endereco, horarios).
let indexHtmlCache = null;
function indexHtml() {
  if (!indexHtmlCache) {
    indexHtmlCache = fs.readFileSync(path.join(config.publicDir, 'index.html'), 'utf8');
  }
  return indexHtmlCache;
}

async function renderStorefront(req, res) {
  const html = indexHtml();
  try {
    const db = require('./db');
    const [settings, hours] = await Promise.all([db.getStoreSettings(), db.getStoreHours()]);
    res.type('html').send(injectSeo(renderVitrine(html, settings), { settings, hours, baseUrl: publicBaseUrl(req) }));
  } catch (error) {
    // Sem banco a loja ainda abre, com os textos padrao e sem dados estruturados.
    console.warn(`[seo] Pagina sem dados estruturados: ${error.message}`);
    res.type('html').send(renderVitrine(html, null));
  }
}

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Atras do proxy da Vercel: req.ip e req.protocol passam a refletir o
  // cliente real (necessario para o limite de requisicoes e para HTTPS).
  if (config.isVercel || process.env.TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }

  app.use(securityHeaders);
  app.use(
    express.json({
      limit: '1mb',
      // O webhook do WhatsApp confere a assinatura da Meta sobre o corpo CRU.
      verify: (req, res, buf) => {
        if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = buf.toString('utf8');
      },
    })
  );
  // Express 5 deixa req.body indefinido quando nao ha corpo; as rotas
  // esperam um objeto.
  app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    next();
  });

  // Respostas da API nunca vao para cache (navegador, proxy ou CDN da Vercel):
  // pedidos, caixa e dados de clientes nao podem ser servidos a outra pessoa.
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', require('./routes/public'));
  app.use('/api', require('./routes/auth'));
  app.use('/api', require('./routes/orders'));
  app.use('/api', require('./routes/payments'));
  app.use('/api', require('./routes/catalog'));
  app.use('/api', require('./routes/admin'));
  app.use('/api', require('./routes/dev'));
  app.use('/api', require('./routes/tools'));

  // Rota de API inexistente responde JSON, nunca o HTML do site.
  app.use('/api', (req, res) => {
    res.status(404).json({ message: 'Rota não encontrada.' });
  });

  // Visitas do robo do Google as paginas publicas (tela de SEO). So quem se
  // apresenta como Googlebot passa pela gravacao; o resto segue direto.
  const trackedPaths = new Set(SEO_PAGES.map((page) => page.caminho));
  app.use(async (req, res, next) => {
    if (req.method === 'GET' && trackedPaths.has(req.path) && roboDoGoogle(req.get('user-agent'))) {
      await registrarVisitaDoGoogle(req.path, req.get('user-agent'));
    }
    next();
  });

  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(robotsTxt(publicBaseUrl(req)));
  });
  app.get('/sitemap.xml', (req, res) => {
    res.type('application/xml').send(sitemapXml(publicBaseUrl(req)));
  });
  app.get(['/', '/index.html'], limiters.pages, renderStorefront);

  app.use(express.static(config.publicDir, { index: false, extensions: ['html'] }));

  app.get('/{*caminho}', limiters.pages, (req, res) => {
    const page = req.path.replace(/^\/+/, '').replace(/\.html$/, '');
    // O nome do arquivo vem da lista fixa, nunca do caminho pedido.
    const file = SERVED_PAGES.get(page);
    if (file) {
      return res.sendFile(file, { root: config.publicDir });
    }
    return renderStorefront(req, res);
  });

  app.use(errorHandler);

  return app;
}

module.exports = { createApp, ADMIN_PAGES, PUBLIC_PAGES };
