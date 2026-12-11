// WhatsApp da loja (trazido do projeto do flat e adaptado para pedidos).
//
// Dois niveis, os dois opcionais:
//
// 1. Links wa.me (sem credencial nenhuma): botao "Fale conosco" na loja,
//    "enviar meu pedido no WhatsApp" depois do checkout e "avisar cliente"
//    no painel de pedidos. Abrem a conversa no app de quem clica.
//
// 2. WhatsApp Cloud API da Meta (WHATSAPP_PROVIDER=meta): aviso automatico ao
//    cliente quando o status do pedido muda. Sem credenciais o envio fica
//    desligado; WHATSAPP_PROVIDER=simulado registra no log sem enviar, para
//    demonstrar e testar.
//
// O envio nunca derruba a mudanca de status: qualquer falha vira um aviso no
// log e um resultado { enviado: false, motivo } para o painel.

const STATUS_LABELS = {
  'aguardando-pagamento': 'Aguardando pagamento',
  'em-preparo': 'Em preparo',
  pronto: 'Pronto',
  'em-entrega': 'Saiu para entrega',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

// Mensagem que o cliente recebe em cada etapa. {nome}, {codigo}, {loja} e
// {link} sao trocados por mensagemStatus().
const STATUS_MESSAGES = {
  'aguardando-pagamento':
    'Olá, {nome}! Recebemos o pedido {codigo} na {loja}. Assim que o pagamento for confirmado, ele vai para o forno.',
  'em-preparo': 'Olá, {nome}! Seu pedido {codigo} está em preparo na {loja}. 🍕',
  pronto: 'Olá, {nome}! Seu pedido {codigo} está pronto.',
  'em-entrega': 'Olá, {nome}! Seu pedido {codigo} saiu para entrega e logo chega aí. 🛵',
  entregue: 'Pedido {codigo} entregue. Obrigado por pedir na {loja}, {nome}! Bom apetite.',
  cancelado: 'Olá, {nome}. O pedido {codigo} foi cancelado. Qualquer dúvida, é só responder esta mensagem.',
};

// Etapas que geram aviso automatico. "Aguardando pagamento" e o proprio
// checkout: o cliente acabou de ver a tela, nao precisa de mensagem.
const NOTIFY_STATUSES = ['em-preparo', 'pronto', 'em-entrega', 'entregue', 'cancelado'];

const DEFAULT_GRAPH_VERSION = 'v26.0';
const SEND_TIMEOUT_MS = 8000;

/**
 * Numero no formato do link wa.me: so digitos, com DDI.
 * "(81) 99999-9999" -> "5581999999999"; numero ja com DDI fica como esta.
 */
function numeroWhatsapp(bruto) {
  const digitos = String(bruto ?? '').replace(/\D/g, '');
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if (digitos.length >= 12 && digitos.length <= 15) return digitos;
  return null;
}

function linkWhatsapp(numero, texto) {
  const destino = numeroWhatsapp(numero);
  if (!destino) return null;
  return `https://wa.me/${destino}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}

function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || 'cliente';
}

function linkAcompanhamento(baseUrl, codigo) {
  if (!baseUrl || !codigo) return '';
  return `${String(baseUrl).replace(/\/+$/, '')}/pedido?codigo=${encodeURIComponent(codigo)}`;
}

function mensagemStatus(order, { loja = 'PL Pizza', baseUrl = '' } = {}) {
  const modelo = STATUS_MESSAGES[order?.status];
  if (!modelo) return null;
  const codigo = order.order_code || `#${order.id}`;
  const link = linkAcompanhamento(baseUrl, order.order_code);
  const texto = modelo
    .replaceAll('{nome}', primeiroNome(order.customer_name))
    .replaceAll('{codigo}', codigo)
    .replaceAll('{loja}', loja);
  return link && order.status !== 'entregue' && order.status !== 'cancelado'
    ? `${texto}\nAcompanhe: ${link}`
    : texto;
}

// ------------------------------------------------------------ Cloud API

function configuracao(env = process.env) {
  const provider = String(env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  const modo = provider === 'meta' || provider === 'simulado' ? provider : null;
  return {
    modo,
    phoneNumberId: String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim() || null,
    accessToken: String(env.WHATSAPP_ACCESS_TOKEN || '').trim() || null,
    graphVersion: String(env.WHATSAPP_GRAPH_VERSION || '').trim() || DEFAULT_GRAPH_VERSION,
    templateName: String(env.WHATSAPP_TEMPLATE_NAME || '').trim() || null,
    templateLanguage: String(env.WHATSAPP_TEMPLATE_LANG || '').trim() || 'pt_BR',
  };
}

// O que falta para o envio automatico funcionar (usado no diagnostico).
function pendencias(config = configuracao()) {
  if (!config.modo) return ['WHATSAPP_PROVIDER'];
  if (config.modo === 'simulado') return [];
  const faltando = [];
  if (!config.phoneNumberId) faltando.push('WHATSAPP_PHONE_NUMBER_ID');
  if (!config.accessToken) faltando.push('WHATSAPP_ACCESS_TOKEN');
  return faltando;
}

/**
 * Corpo da chamada POST /{phone-number-id}/messages.
 *
 * Mensagem de texto livre so e entregue dentro da janela de 24h desde a
 * ultima mensagem do cliente. Quem pede pelo site normalmente nunca escreveu
 * para a loja, entao em producao o aviso deve usar um template aprovado na
 * Meta (WHATSAPP_TEMPLATE_NAME), com 3 variaveis no corpo:
 * {{1}} primeiro nome, {{2}} codigo do pedido, {{3}} status.
 */
function corpoMensagem({ para, texto, order, config }) {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: para };
  if (config.templateName) {
    return {
      ...base,
      type: 'template',
      template: {
        name: config.templateName,
        language: { code: config.templateLanguage },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: primeiroNome(order.customer_name) },
              { type: 'text', text: String(order.order_code || order.id) },
              { type: 'text', text: STATUS_LABELS[order.status] || order.status },
            ],
          },
        ],
      },
    };
  }
  return { ...base, type: 'text', text: { body: texto, preview_url: true } };
}

async function enviarCloudApi(corpo, config, fetchImpl = fetch) {
  const url = `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(config.phoneNumberId)}/messages`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Meta respondeu ${response.status}`);
  }
  const id = data?.messages?.[0]?.id;
  if (!id) throw new Error('Meta respondeu sem id de mensagem');
  return id;
}

/**
 * Avisa o cliente da nova etapa do pedido. Nunca lanca erro.
 * Retorna { enviado, simulado?, id?, motivo? }.
 */
async function notificarStatusPedido(order, { loja, baseUrl, env = process.env, fetchImpl = fetch } = {}) {
  try {
    const config = configuracao(env);
    if (!config.modo) return { enviado: false, motivo: 'desligado' };
    if (!order || !NOTIFY_STATUSES.includes(order.status)) return { enviado: false, motivo: 'etapa sem aviso' };

    const para = numeroWhatsapp(order.customer_phone);
    if (!para) return { enviado: false, motivo: 'pedido sem telefone' };

    const texto = mensagemStatus(order, { loja, baseUrl });
    const corpo = corpoMensagem({ para, texto, order, config });

    if (config.modo === 'simulado') {
      // So dados fixos no log: nome e texto do cliente ficam de fora.
      console.info(`[whatsapp:simulado] aviso "${STATUS_LABELS[order.status]}" para final ${para.slice(-4).replace(/\D/g, '')}`);
      return { enviado: true, simulado: true };
    }

    const faltando = pendencias(config);
    if (faltando.length) return { enviado: false, motivo: `falta configurar ${faltando.join(', ')}` };

    const id = await enviarCloudApi(corpo, config, fetchImpl);
    return { enviado: true, simulado: false, id };
  } catch (error) {
    console.warn(`[whatsapp] Aviso do pedido ${String(order?.order_code || order?.id).replace(/[\r\n]/g, ' ')} nao enviado: ${String(error.message).replace(/[\r\n]/g, ' ')}`);
    return { enviado: false, motivo: 'falha no envio' };
  }
}

/**
 * Resposta livre da Central de Atendimento. Lanca erro com mensagem clara
 * (a tela mostra). Retorna { id, simulado }.
 */
async function enviarTexto(para, texto, { env = process.env, fetchImpl = fetch } = {}) {
  const config = configuracao(env);
  if (!config.modo) {
    throw new Error('Envio desligado: defina WHATSAPP_PROVIDER=meta (ou simulado para testar).');
  }
  if (config.modo === 'simulado') {
    return { id: `sim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, simulado: true };
  }
  const faltando = pendencias(config);
  if (faltando.length) throw new Error(`Falta configurar ${faltando.join(', ')}.`);
  const corpo = { messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'text', text: { body: texto, preview_url: true } };
  return { id: await enviarCloudApi(corpo, config, fetchImpl), simulado: false };
}

module.exports = {
  enviarTexto,
  STATUS_LABELS,
  STATUS_MESSAGES,
  NOTIFY_STATUSES,
  numeroWhatsapp,
  linkWhatsapp,
  linkAcompanhamento,
  mensagemStatus,
  configuracao,
  pendencias,
  corpoMensagem,
  notificarStatusPedido,
};
