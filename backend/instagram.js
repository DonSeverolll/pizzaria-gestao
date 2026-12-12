// Instagram Direct da loja (Messenger Platform da Meta, login pelo Facebook).
//
// Recebe pelo webhook /api/webhooks/instagram (mesmo app da Meta do WhatsApp,
// mesma chave secreta e token de verificacao) e responde por
// POST /{id-da-pagina}/messages com o token da Pagina.
//
// Com o WhatsApp em modo "simulado", o Instagram tambem simula o envio, para
// testar a Central de Atendimento sem a Meta.
const DEFAULT_GRAPH_VERSION = 'v26.0';
const SEND_TIMEOUT_MS = 8000;
const LIMITE_TEXTO = 1000;

const ligado = (valor) => ['1', 'true', 'sim', 'on'].includes(String(valor || '').trim().toLowerCase());

function configuracao(env = process.env) {
  return {
    ativo: ligado(env.INSTAGRAM_ENABLED),
    pageId: String(env.INSTAGRAM_PAGE_ID || '').trim() || null,
    igAccountId: String(env.INSTAGRAM_ACCOUNT_ID || '').trim() || null,
    pageToken: String(env.INSTAGRAM_PAGE_TOKEN || '').trim() || null,
    graphVersion: String(env.WHATSAPP_GRAPH_VERSION || '').trim() || DEFAULT_GRAPH_VERSION,
    simulado: String(env.WHATSAPP_PROVIDER || '').trim().toLowerCase() === 'simulado',
  };
}

function pendencias(config = configuracao()) {
  if (!config.ativo) return ['INSTAGRAM_ENABLED'];
  if (config.simulado) return [];
  const faltando = [];
  if (!config.pageId) faltando.push('INSTAGRAM_PAGE_ID');
  if (!config.pageToken) faltando.push('INSTAGRAM_PAGE_TOKEN');
  return faltando;
}

/** Resposta no Direct. Lanca erro com mensagem clara. Retorna { id, simulado }. */
async function enviarTexto(igsid, texto, { env = process.env, fetchImpl = fetch } = {}) {
  const config = configuracao(env);
  if (!config.ativo) throw new Error('Instagram desligado: ligue em Configurações > Integrações.');
  const corpoTexto = String(texto || '').slice(0, LIMITE_TEXTO);
  if (config.simulado) {
    return { id: `sim-ig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, simulado: true };
  }
  const faltando = pendencias(config);
  if (faltando.length) throw new Error(`Falta configurar ${faltando.join(', ')}.`);
  const url = `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(config.pageId)}/messages`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.pageToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: String(igsid) }, messaging_type: 'RESPONSE', message: { text: corpoTexto } }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `Meta respondeu ${response.status}`);
  if (!data?.message_id) throw new Error('Meta respondeu sem id de mensagem');
  return { id: data.message_id, simulado: false };
}

/** Nome ou @ do cliente, para a lista de conversas. Nunca lanca erro. */
async function buscarPerfil(igsid, { env = process.env, fetchImpl = fetch } = {}) {
  try {
    const config = configuracao(env);
    if (!config.pageToken || !/^\d{5,30}$/.test(String(igsid))) return null;
    const url = `https://graph.facebook.com/${config.graphVersion}/${igsid}?fields=name,username`;
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${config.pageToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => ({}));
    const nome = String(data?.name || '').trim();
    const usuario = String(data?.username || '').trim();
    return (nome || (usuario ? `@${usuario}` : '')).slice(0, 120) || null;
  } catch {
    return null;
  }
}

module.exports = { configuracao, pendencias, enviarTexto, buscarPerfil, LIMITE_TEXTO };
