// Central de Atendimento (trazida do painel do flat): regras puras, sem banco
// nem rede. Traduz o webhook da WhatsApp Cloud API em eventos internos,
// confere a assinatura da Meta e decide como o status de uma mensagem avanca.
//
// Um lote da Meta pode trazer varios itens. Item malformado e descartado
// sozinho, em vez de recusar o lote: devolver erro faria a Meta reenviar
// tudo, e o item ruim continuaria ruim.
const crypto = require('node:crypto');

const ORDEM_STATUS = { pendente: 0, falhou: 0, recebida: 0, enviada: 1, entregue: 2, lida: 3 };
const STATUS_WA = { sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou' };

// Webhooks chegam fora de ordem: "lida" pode chegar antes de "entregue". O
// status so avanca. "Falhou" so vale enquanto a mensagem nao foi entregue.
function proximoStatus(atual, novo) {
  const a = ORDEM_STATUS[atual] === undefined ? 0 : ORDEM_STATUS[atual];
  if (novo === 'falhou') return a >= 2 ? atual : 'falhou';
  if (atual === 'falhou' || !atual) return novo;
  return (ORDEM_STATUS[novo] || 0) > a ? novo : atual;
}

const texto = (valor, max = 4096) => (typeof valor === 'string' && valor.trim() ? valor.slice(0, max) : null);

function quando(segundos) {
  const n = Number(segundos);
  if (!Number.isFinite(n) || n <= 0) return new Date();
  return new Date(n < 1e12 ? n * 1000 : n);
}

function conteudo(m) {
  switch (m.type) {
    case 'text':
      return { tipo: 'texto', corpo: texto(m.text?.body) || '' };
    case 'image':
    case 'sticker':
      return { tipo: 'imagem', corpo: texto(m[m.type]?.caption) || '📷 Foto' };
    case 'audio':
      return { tipo: 'audio', corpo: '🎤 Áudio' };
    case 'video':
      return { tipo: 'video', corpo: texto(m.video?.caption) || '🎬 Vídeo' };
    case 'document':
      return { tipo: 'documento', corpo: `📎 ${texto(m.document?.filename, 200) || 'Documento'}` };
    case 'button':
      return { tipo: 'texto', corpo: texto(m.button?.text) || '[botão]' };
    case 'interactive':
      return {
        tipo: 'texto',
        corpo: texto(m.interactive?.button_reply?.title) || texto(m.interactive?.list_reply?.title) || '[resposta]',
      };
    case 'location': {
      const l = m.location || {};
      const coords = l.latitude !== undefined ? `${l.latitude}, ${l.longitude}` : '';
      return { tipo: 'localizacao', corpo: `📍 ${[texto(l.name, 200), coords].filter(Boolean).join(' — ') || 'Localização'}` };
    }
    default:
      return { tipo: 'outro', corpo: `[${String(m.type || 'mensagem').slice(0, 30)} não suportado no painel]` };
  }
}

// Anuncio click-to-WhatsApp que originou a conversa.
function referral(ref) {
  if (!ref || typeof ref !== 'object') return null;
  return {
    source: texto(ref.source_type, 40),
    adId: ref.source_type === 'ad' && /^\d{5,25}$/.test(String(ref.source_id || '')) ? String(ref.source_id) : null,
    headline: texto(ref.headline, 200),
  };
}

/** Payload do webhook -> [{evento:'mensagem'|'status', ...}]. */
function eventosWhatsApp(payload) {
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return [];
  const eventos = [];
  for (const entrada of payload.entry) {
    for (const mudanca of Array.isArray(entrada?.changes) ? entrada.changes : []) {
      const value = mudanca?.value;
      if (mudanca?.field !== 'messages' || !value || typeof value !== 'object') continue;
      const nomes = new Map(
        (Array.isArray(value.contacts) ? value.contacts : [])
          .filter((c) => c && typeof c.wa_id === 'string')
          .map((c) => [c.wa_id, texto(c.profile?.name, 120)])
      );
      for (const m of Array.isArray(value.messages) ? value.messages : []) {
        if (!m || !/^\d{6,20}$/.test(String(m.from || '')) || !texto(m.id, 200) || typeof m.type !== 'string') continue;
        eventos.push({
          evento: 'mensagem',
          waId: m.from,
          nome: nomes.get(m.from) || null,
          idExterno: m.id,
          em: quando(m.timestamp),
          ...conteudo(m),
          referral: referral(m.referral),
        });
      }
      for (const s of Array.isArray(value.statuses) ? value.statuses : []) {
        const status = STATUS_WA[s?.status];
        if (!status || !texto(s.id, 200)) continue;
        const erro = Array.isArray(s.errors) && s.errors[0] ? texto(s.errors[0].title || s.errors[0].message, 300) : null;
        eventos.push({ evento: 'status', idExterno: s.id, status, erro, em: quando(s.timestamp) });
      }
    }
  }
  return eventos;
}

// --------------------------------------------------------------- Instagram

const TIPO_ANEXO_IG = { image: 'imagem', video: 'video', audio: 'audio', file: 'documento', share: 'outro', story_mention: 'outro', reel: 'video', ig_reel: 'video' };
const ROTULO_ANEXO_IG = { imagem: '📷 Foto', video: '🎬 Vídeo', audio: '🎤 Áudio', documento: '📎 Arquivo' };

/** Prefixo do contato do Instagram na coluna wa_id (o WhatsApp usa o telefone). */
const PREFIXO_IG = 'ig:';
const contatoInstagram = (igsid) => `${PREFIXO_IG}${igsid}`;
const idDoInstagram = (waId) => (String(waId || '').startsWith(PREFIXO_IG) ? String(waId).slice(PREFIXO_IG.length) : null);

/**
 * Webhook do Instagram (object "instagram", entry[].messaging[]) -> eventos.
 * Ecos (mensagens que a propria loja mandou) ficam de fora: as respostas do
 * painel ja estao gravadas. "read" vira status "lida" da mensagem.
 */
function eventosInstagram(payload, { contaPropria = null } = {}) {
  if (!payload || payload.object !== 'instagram' || !Array.isArray(payload.entry)) return [];
  const eventos = [];
  for (const entrada of payload.entry) {
    const propria = contaPropria || (typeof entrada?.id === 'string' ? entrada.id : null);
    for (const item of Array.isArray(entrada?.messaging) ? entrada.messaging : []) {
      const remetente = String(item?.sender?.id || '');
      if (!/^\d{5,30}$/.test(remetente)) continue;
      if (item.read?.mid) {
        if (texto(item.read.mid, 300)) eventos.push({ evento: 'status', idExterno: item.read.mid, status: 'lida', erro: null, em: quando(item.timestamp) });
        continue;
      }
      const m = item.message;
      if (!m || typeof m !== 'object' || m.is_echo || m.is_deleted || remetente === propria || !texto(m.mid, 300)) continue;
      const anexo = Array.isArray(m.attachments) ? m.attachments[0] : null;
      const tipo = anexo ? TIPO_ANEXO_IG[anexo.type] || 'outro' : m.is_unsupported ? 'outro' : 'texto';
      const corpo = texto(m.text) || ROTULO_ANEXO_IG[tipo] || (anexo ? `[${String(anexo.type || 'conteúdo').slice(0, 30)} do Instagram]` : '[mensagem vazia]');
      const ref = m.referral || item.referral;
      eventos.push({
        evento: 'mensagem',
        canal: 'instagram',
        waId: contatoInstagram(remetente),
        nome: null,
        idExterno: m.mid,
        em: quando(item.timestamp),
        tipo,
        corpo,
        referral: ref && typeof ref === 'object'
          ? { source: texto(ref.source, 40) || 'instagram', adId: /^\d{5,25}$/.test(String(ref.ad_id || '')) ? String(ref.ad_id) : null, headline: texto(ref.ads_context_data?.ad_title, 200) }
          : null,
      });
    }
  }
  return eventos;
}

function comparaSegura(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Confere X-Hub-Signature-256 contra o corpo CRU. Tem de ser o texto exato
 * recebido: re-serializar o JSON muda espacos e acentos e a assinatura nunca bate.
 */
function assinaturaValida(corpoCru, cabecalho, appSecret) {
  if (!appSecret || !corpoCru || typeof cabecalho !== 'string' || !cabecalho.startsWith('sha256=')) return false;
  const esperado = crypto.createHmac('sha256', appSecret).update(corpoCru).digest('hex');
  return comparaSegura(esperado, cabecalho.slice('sha256='.length));
}

// Texto livre so chega ao cliente ate 24h depois da ultima mensagem dele.
const JANELA_MS = 24 * 60 * 60 * 1000;
function janelaAberta(ultimaEntrada, agora = Date.now()) {
  if (!ultimaEntrada) return false;
  const ms = new Date(String(ultimaEntrada).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(ultimaEntrada) ? '' : 'Z')).getTime();
  return Number.isFinite(ms) && agora - ms < JANELA_MS;
}

module.exports = { proximoStatus, eventosWhatsApp, eventosInstagram, contatoInstagram, idDoInstagram, PREFIXO_IG, assinaturaValida, comparaSegura, janelaAberta, JANELA_MS };
