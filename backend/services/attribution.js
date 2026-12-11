// Origem do pedido (de onde veio o cliente): regras trazidas do projeto do
// flat. O navegador guarda os parametros de campanha da primeira visita
// (utm_*, gclid, fbclid) e o site de onde veio, e manda junto com o pedido.
// Aqui o servidor limpa tudo e decide o canal: nada vindo do navegador e
// gravado sem passar por estas regras.

const CANAIS = {
  META_ADS: 'Anúncio Meta (Instagram/Facebook)',
  GOOGLE_ADS: 'Anúncio Google',
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  WHATSAPP: 'WhatsApp',
  GOOGLE: 'Google (busca orgânica)',
  IFOOD: 'iFood / apps de entrega',
  INDICACAO: 'Indicação',
  OUTRO: 'Outra campanha',
  SITE: 'Direto no site',
  BALCAO: 'Balcão (PDV)',
};

const FONTES_META = new Set(['facebook', 'fb', 'meta', 'instagram', 'ig', 'an', 'msg']);
const MEIOS_PAGOS = new Set(['cpc', 'cpm', 'ppc', 'paid', 'paid_social', 'paidsocial', 'ads', 'ad', 'social_paid']);

// Texto livre de UTM: aparado, sem placeholder "{{...}}" nao resolvido.
function utm(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, 100);
  if (!text || /\{\{.*\}\}/.test(text)) return null;
  return text;
}

function clickId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{8,500}$/.test(value.trim()) ? value.trim() : null;
}

// So o host do referrer: o caminho pode carregar dado pessoal.
function hostDoReferrer(referrer, hostProprio) {
  if (typeof referrer !== 'string' || !referrer) return null;
  try {
    const host = new URL(referrer).host.toLowerCase().slice(0, 255);
    if (!host || (hostProprio && host === String(hostProprio).toLowerCase())) return null;
    return host;
  } catch {
    return null;
  }
}

function limparToque(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    utm_source: utm(input.utm_source),
    utm_medium: utm(input.utm_medium),
    utm_campaign: utm(input.utm_campaign),
    gclid: clickId(input.gclid),
    fbclid: clickId(input.fbclid),
    referrer: typeof input.referrer === 'string' ? input.referrer.slice(0, 2000) : null,
  };
}

// O host e o dominio ou um subdominio dele ("evilinstagram.com" nao conta).
function isDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

// A ordem importa: clique pago vence o utm_source digitado a mao.
function canalDoToque(toque, referrerHost) {
  const fonte = (toque.utm_source || '').toLowerCase();
  const meio = (toque.utm_medium || '').toLowerCase();

  if (toque.gclid) return 'GOOGLE_ADS';
  if (FONTES_META.has(fonte) && MEIOS_PAGOS.has(meio)) return 'META_ADS';
  if (toque.fbclid && MEIOS_PAGOS.has(meio)) return 'META_ADS';
  if (fonte === 'instagram' || fonte === 'ig') return 'INSTAGRAM';
  if (fonte === 'facebook' || fonte === 'fb' || toque.fbclid) return 'FACEBOOK';
  if (fonte === 'whatsapp' || fonte === 'wa') return 'WHATSAPP';
  if (fonte === 'google') return MEIOS_PAGOS.has(meio) ? 'GOOGLE_ADS' : 'GOOGLE';
  if (fonte === 'ifood') return 'IFOOD';
  if (fonte === 'indicacao' || meio === 'referral') return 'INDICACAO';

  const host = (referrerHost || '').toLowerCase();
  if (isDomain(host, 'instagram.com')) return 'INSTAGRAM';
  if (isDomain(host, 'facebook.com')) return 'FACEBOOK';
  if (isDomain(host, 'whatsapp.com') || isDomain(host, 'wa.me') || isDomain(host, 'l.wl.co')) return 'WHATSAPP';
  if (/(^|\.)google\.(com|com\.br|[a-z]{2})$/.test(host)) return 'GOOGLE';

  return fonte ? 'OUTRO' : 'SITE';
}

/**
 * { marketingSource, marketingCampaign } prontos para gravar no pedido.
 * marketingSource e sempre uma das chaves de CANAIS.
 */
function atribuicaoDoPedido(raw, hostProprio) {
  const toque = limparToque(raw);
  const canal = canalDoToque(toque, hostDoReferrer(toque.referrer, hostProprio));
  return { marketingSource: canal, marketingCampaign: toque.utm_campaign };
}

module.exports = { CANAIS, limparToque, canalDoToque, hostDoReferrer, atribuicaoDoPedido };
