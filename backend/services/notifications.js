// Avisos ao cliente quando o pedido muda de etapa (WhatsApp Cloud API).
// Fica fora das rotas para o painel e o webhook de pagamento usarem igual.
const { getStoreSettings, getOrderById } = require('../db');
const { notificarStatusPedido } = require('../whatsapp');
const { publicBaseUrl } = require('./urls');
const integracoes = require('./integracoes/store');

async function avisarClienteDoStatus(req, orderOrId) {
  try {
    const order = typeof orderOrId === 'object' ? orderOrId : await getOrderById(orderOrId);
    const settings = await getStoreSettings();
    return await notificarStatusPedido(order, {
      loja: settings?.company_name || 'PL Pizza',
      baseUrl: publicBaseUrl(req),
      env: await integracoes.ambiente(),
    });
  } catch (error) {
    console.warn(`[whatsapp] Aviso nao enviado: ${error.message}`);
    return { enviado: false, motivo: 'falha no envio' };
  }
}

module.exports = { avisarClienteDoStatus };
