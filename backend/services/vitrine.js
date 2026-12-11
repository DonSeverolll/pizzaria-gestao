// Textos da vitrine (index.html) montados no servidor a partir do cadastro da
// loja. O index.html tem marcadores como {{nome}} e {{selo}}; aqui cada um vira
// texto ja escapado. Assim o site pode ser vendido para outra pizzaria so
// preenchendo Configuracoes, sem editar HTML.
const NOME_PADRAO = 'PL Pizza';

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const limpo = (value) => String(value ?? '').trim();
const linkSeguro = (value) => (/^https:\/\/[^\s"'<>]+$/i.test(limpo(value)) ? limpo(value) : '');

// "Santo Amaro, Recife" -> "Recife" (a cidade e o ultimo trecho).
function cidadeCurta(cidade) {
  const partes = limpo(cidade).split(',').map((parte) => parte.trim()).filter(Boolean);
  return partes.length ? partes[partes.length - 1] : '';
}

function linkDoMapa(settings, nome) {
  const proprio = linkSeguro(settings?.maps_url);
  if (proprio) return proprio;
  const endereco = limpo(settings?.address) || limpo(settings?.city);
  if (!endereco) return '#local';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${nome}, ${endereco}`)}`;
}

/** Valores (texto puro) de cada marcador da vitrine. */
function textosDaVitrine(settings) {
  const nome = limpo(settings?.company_name) || NOME_PADRAO;
  const cidade = limpo(settings?.city);
  const curta = cidadeCurta(cidade);
  const frase = limpo(settings?.tagline);
  const instagram = linkSeguro(settings?.instagram_url);

  return {
    nome,
    titulo: curta ? `${nome} | Pizza artesanal em ${curta}` : `${nome} | Pizza artesanal`,
    descricao:
      frase ||
      `${nome}: pizzas artesanais${cidade ? ` em ${cidade}` : ''}. Peça pelo site com delivery, retirada ou para comer no local.`,
    selo: cidade ? `Massa artesanal · ${cidade}` : 'Massa artesanal · feita na hora',
    chamada:
      frase ||
      `Massa artesanal, ingredientes selecionados e sabor que encanta. Peça agora e aproveite o melhor da pizza${curta ? ` em ${curta}` : ''}.`,
    endereco: limpo(settings?.address) || cidade,
    mapa: linkDoMapa(settings, nome),
    rodape: `Pizza artesanal${cidade ? ` em ${cidade}` : ''}.`,
    instagram,
  };
}

/** Troca os marcadores {{...}} do index.html. Marcador desconhecido fica como esta. */
function renderVitrine(html, settings) {
  const textos = textosDaVitrine(settings);
  const blocos = {
    ...Object.fromEntries(Object.entries(textos).map(([chave, valor]) => [chave, escapeHtml(valor)])),
    // Link do Instagram no rodape: so aparece quando a loja cadastrou.
    instagram_link: textos.instagram
      ? `<a href="${escapeHtml(textos.instagram)}" target="_blank" rel="noreferrer">Instagram</a>`
      : '',
  };
  return html.replace(/\{\{([a-z_]+)\}\}/g, (marcador, chave) =>
    Object.prototype.hasOwnProperty.call(blocos, chave) ? blocos[chave] : marcador
  );
}

module.exports = { textosDaVitrine, renderVitrine, cidadeCurta };
