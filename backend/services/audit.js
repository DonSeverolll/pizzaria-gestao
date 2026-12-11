// Log do sistema (trazido do painel do flat): cada linha responde quando,
// quem, o que e sobre qual registro. Gravar o log nunca derruba a acao que
// ele descreve: qualquer erro aqui vira so um aviso no console.
const ACTIONS = {
  LOGIN: 'Entrou no painel',
  LOGIN_FALHOU: 'Tentativa de login recusada',
  PEDIDO_CRIADO: 'Pedido recebido',
  PEDIDO_STATUS: 'Status do pedido alterado',
  PEDIDO_PAGO: 'Pagamento confirmado',
  VENDA_PDV: 'Venda no balcão',
  PRODUTO_CRIADO: 'Produto criado',
  PRODUTO_EDITADO: 'Produto editado',
  PRODUTO_EXCLUIDO: 'Produto excluído',
  ADICIONAL_SALVO: 'Adicional salvo',
  ADICIONAL_EXCLUIDO: 'Adicional excluído',
  LOJA_CONFIG: 'Configurações da loja salvas',
  LOJA_HORARIOS: 'Horários salvos',
  FUNCIONARIO_CRIADO: 'Funcionário criado',
  FUNCIONARIO_EDITADO: 'Funcionário editado',
  FUNCIONARIO_EXCLUIDO: 'Funcionário excluído',
  DEV_AREAS: 'Áreas de uma conta alteradas',
  CAIXA_ABERTO: 'Caixa aberto',
  CAIXA_MOVIMENTO: 'Movimento de caixa',
  CAIXA_FECHADO: 'Caixa fechado',
  ESTOQUE_MOVIMENTO: 'Movimento de estoque',
  MESA_STATUS: 'Status da mesa alterado',
  WHATSAPP_RECEBIDA: 'Mensagem recebida no WhatsApp',
  WHATSAPP_ENVIADA: 'Mensagem enviada pelo painel',
  INSTAGRAM_RECEBIDA: 'Mensagem recebida no Instagram',
  INSTAGRAM_ENVIADA: 'Mensagem enviada no Instagram pelo painel',
  INTEGRACAO_SALVA: 'Chaves de integração salvas',
  AGENTE_RESPONDEU: 'Agente de IA respondeu',
  AGENTE_SUGERIU: 'Agente de IA sugeriu resposta',
  AGENTE_TRANSFERIU: 'Agente de IA passou para um atendente',
  AGENTE_ERRO: 'Agente de IA não conseguiu responder',
  AGENTE_PAUSADO: 'Agente de IA pausado na conversa',
  AGENTE_REATIVADO: 'Agente de IA reativado na conversa',
  ANUNCIOS_SINCRONIZADOS: 'Gastos da Meta sincronizados',
  ANUNCIO_GASTO: 'Gasto de anúncio lançado',
  SEO_PASSO_FEITO: 'Passo de SEO marcado',
  SEO_PASSO_DESFEITO: 'Passo de SEO desmarcado',
  GOOGLE_VISITA: 'Robô do Google visitou o site',
};

const clean = (value, max = 300) =>
  value === null || value === undefined ? null : String(value).replace(/[\r\n\t]+/g, ' ').slice(0, max);

function actorOf(req) {
  const user = req?.user;
  if (!user) return { actorId: null, actorName: null, porDev: false };
  return {
    actorId: Number(user.id) || null,
    actorName: clean(user.name || user.username, 80),
    porDev: Boolean(user.isDev),
  };
}

/**
 * registrar(req, 'PEDIDO_STATUS', { entityType: 'pedido', entityId: 12, summary: 'PL-AB12CD: Pronto' })
 * Nunca lanca erro e nunca bloqueia a resposta por muito tempo.
 */
async function registrar(req, action, { entityType = null, entityId = null, summary = null, metadata = null, actorName } = {}) {
  try {
    const db = require('../db');
    const actor = actorOf(req);
    const meta = { ...(metadata || {}) };
    // Acoes da conta Dev nao aparecem para as outras contas.
    if (actor.porDev) meta.porDev = true;
    await db.insertAuditEvent({
      actorId: actor.actorId,
      actorName: actorName !== undefined ? clean(actorName, 80) : actor.actorName,
      action,
      entityType,
      entityId,
      summary: clean(summary),
      metadata: Object.keys(meta).length ? meta : null,
    });
  } catch (error) {
    console.warn(`[log] Evento ${String(action).replace(/[^A-Z_]/g, '')} nao gravado: ${String(error.message).replace(/[\r\n]/g, ' ')}`);
  }
}

function labelOf(action) {
  return ACTIONS[action] || action;
}

module.exports = { ACTIONS, registrar, labelOf };
