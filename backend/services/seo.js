// SEO da loja (trazido do flat): dados estruturados schema.org para o Google
// mostrar a pizzaria com endereco, telefone, horario e cardapio; robots.txt e
// sitemap.xml. Tudo vem do cadastro da loja, entao cada cliente que compra o
// site ganha o proprio SEO so preenchendo Configuracoes.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const PUBLIC_PATHS = ['/', '/pedido'];

function absoluteUrl(baseUrl, value) {
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  return `${baseUrl}${value.startsWith('/') ? '' : '/'}${value}`;
}

function buildJsonLd({ settings, hours, baseUrl }) {
  const name = settings?.company_name || 'PL Pizza';
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name,
    url: `${baseUrl}/`,
    servesCuisine: ['Pizza', 'Italiana'],
    acceptsReservations: false,
    hasMenu: `${baseUrl}/#cardapio`,
    paymentAccepted: 'Pix, Cartão, Dinheiro',
    currenciesAccepted: 'BRL',
  };

  const logo = absoluteUrl(baseUrl, settings?.logo_url || '/logo-pl-real.png');
  if (logo) {
    data.image = logo;
    data.logo = logo;
  }
  if (settings?.phone) data.telephone = String(settings.phone);
  if (settings?.address || settings?.city) {
    data.address = { '@type': 'PostalAddress', addressCountry: 'BR' };
    if (settings.address) data.address.streetAddress = String(settings.address);
    if (settings.city) data.address.addressLocality = String(settings.city);
  }
  if (/^https:\/\//i.test(String(settings?.instagram_url || ''))) data.sameAs = [String(settings.instagram_url)];

  const opening = (hours || [])
    .filter((entry) => Number(entry.enabled) && DAYS[Number(entry.day_of_week)] && entry.open_time && entry.close_time)
    .map((entry) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${DAYS[Number(entry.day_of_week)]}`,
      opens: entry.open_time,
      closes: entry.close_time,
    }));
  if (opening.length) data.openingHoursSpecification = opening;

  data.potentialAction = {
    '@type': 'OrderAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${baseUrl}/#cardapio`, actionPlatform: ['http://schema.org/DesktopWebPlatform', 'http://schema.org/MobileWebPlatform'] },
    deliveryMethod: ['http://purl.org/goodrelations/v1#DeliveryModeOwnFleet', 'http://purl.org/goodrelations/v1#DeliveryModePickUp'],
  };

  return data;
}

// JSON dentro de <script>: "<" escapado para o texto nunca fechar a tag.
function jsonLdScript(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

const escapeAttr = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function openGraphTags({ settings, baseUrl, env = process.env }) {
  const name = settings?.company_name || 'PL Pizza';
  const image = absoluteUrl(baseUrl, settings?.logo_url || '/logo-pl-real.png');
  // Codigo da Tag HTML do Google Search Console (so o content="...").
  const verification = String(env.GOOGLE_SITE_VERIFICATION || '').trim();
  return [
    /^[\w-]{10,100}$/.test(verification) ? `<meta name="google-site-verification" content="${escapeAttr(verification)}" />` : '',
    `<link rel="canonical" href="${escapeAttr(`${baseUrl}/`)}" />`,
    '<meta property="og:type" content="restaurant" />',
    `<meta property="og:site_name" content="${escapeAttr(name)}" />`,
    `<meta property="og:title" content="${escapeAttr(`${name} | Peça online`)}" />`,
    `<meta property="og:url" content="${escapeAttr(`${baseUrl}/`)}" />`,
    image ? `<meta property="og:image" content="${escapeAttr(image)}" />` : '',
    '<meta property="og:locale" content="pt_BR" />',
    '<meta name="twitter:card" content="summary" />',
  ]
    .filter(Boolean)
    .join('\n    ');
}

// Insere SEO no <head> do index.html, sem mexer no resto da pagina.
function injectSeo(html, context) {
  const block = `${openGraphTags(context)}\n    ${jsonLdScript(buildJsonLd(context))}\n  </head>`;
  return html.replace('</head>', block);
}

function robotsTxt(baseUrl) {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin-',
    'Disallow: /api/',
    '',
    `Sitemap: ${baseUrl}/sitemap.xml`,
    '',
  ].join('\n');
}

function sitemapXml(baseUrl, lastmod = new Date()) {
  const day = lastmod.toISOString().slice(0, 10);
  const urls = PUBLIC_PATHS.map(
    (path) => `  <url><loc>${baseUrl}${path}</loc><lastmod>${day}</lastmod><changefreq>${path === '/' ? 'daily' : 'monthly'}</changefreq></url>`
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

module.exports = { buildJsonLd, jsonLdScript, injectSeo, robotsTxt, sitemapXml };
