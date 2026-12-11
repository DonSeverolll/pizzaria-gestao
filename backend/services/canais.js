// Envio de mensagem numa conversa da Central de Atendimento, qualquer que seja
// o canal (WhatsApp ou Instagram Direct). Usado pelo atendente no painel e
// pelo agente de IA. Grava a mensagem (inclusive a que falhou) na conversa.
const db = require('../db');
const whatsapp = require('../whatsapp');
const instagram = require('../instagram');
const { janelaAberta, idDoInstagram } = require('./atendimento');

const canalDa = (conversa) => (conversa?.channel === 'instagram' || idDoInstagram(conversa?.wa_id) ? 'instagram' : 'whatsapp');

function erroClaro(mensagem, statusCode = 400) {
  const error = new Error(mensagem);
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

/** Janela de 24h: o WhatsApp e o Instagram so entregam texto livre dentro dela. */
function confereJanela(conversa, env) {
  const canal = canalDa(conversa);
  const real = canal === 'instagram' ? !instagram.configuracao(env).simulado : whatsapp.configuracao(env).modo === 'meta';
  if (real && !janelaAberta(conversa.last_inbound_at)) {
    throw erroClaro(
      canal === 'instagram'
        ? 'Passaram 24 horas desde a última mensagem do cliente: o Instagram só entrega resposta dentro dessa janela.'
        : 'Passaram 24 horas desde a última mensagem do cliente: o WhatsApp só entrega texto livre dentro dessa janela. Peça para o cliente mandar uma mensagem ou use um modelo aprovado.'
    );
  }
}

/**
 * Envia e grava. Retorna { mensagem, simulado, canal }. Se a Meta recusar,
 * grava a tentativa como "falhou" e lanca erro com o motivo.
 */
async function enviarNaConversa(conversa, texto, { autor = null, env = process.env, fetchImpl } = {}) {
  const canal = canalDa(conversa);
  confereJanela(conversa, env);
  let enviado;
  try {
    enviado =
      canal === 'instagram'
        ? await instagram.enviarTexto(idDoInstagram(conversa.wa_id), texto, { env, ...(fetchImpl ? { fetchImpl } : {}) })
        : await whatsapp.enviarTexto(conversa.wa_id, texto, { env, ...(fetchImpl ? { fetchImpl } : {}) });
  } catch (error) {
    const motivo = String(error.message).slice(0, 300);
    await db.recordOutboundMessage({ conversationId: conversa.id, body: texto, status: 'falhou', error: motivo, author: autor });
    throw erroClaro(`Mensagem não enviada: ${motivo}`);
  }
  const mensagem = await db.recordOutboundMessage({
    conversationId: conversa.id,
    waMessageId: enviado.id,
    body: canal === 'instagram' ? String(texto).slice(0, instagram.LIMITE_TEXTO) : texto,
    status: enviado.simulado ? 'entregue' : 'enviada',
    author: autor,
  });
  return { mensagem, simulado: enviado.simulado, canal };
}

module.exports = { canalDa, enviarNaConversa, confereJanela };
