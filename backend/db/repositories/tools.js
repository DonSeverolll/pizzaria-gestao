// Ferramentas trazidas do painel do flat: log do sistema (audit_events),
// Central de Atendimento (conversations, chat_messages) e gasto em anuncios
// (ad_spend). Mesmas funcoes em backend/db/firestore/repositories/tools.js.
const { run, get, all } = require('../connection');
const { createDb } = require('../lifecycle');
const { proximoStatus } = require('../../services/atendimento');

// Mesmo formato do CURRENT_TIMESTAMP do SQLite (UTC), igual nos dois bancos.
const stamp = (date = new Date()) => new Date(date).toISOString().slice(0, 19).replace('T', ' ');

function parseJson(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const auditRow = (row) => (row ? { ...row, metadata: parseJson(row.metadata) } : row);

// ------------------------------------------------------------------- Log

async function insertAuditEvent({ actorId = null, actorName = null, action, entityType = null, entityId = null, summary = null, metadata = null, createdAt }) {
  await createDb();
  const result = await run(
    `INSERT INTO audit_events (created_at, actor_id, actor_name, action, entity_type, entity_id, summary, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      stamp(createdAt),
      actorId,
      actorName,
      action,
      entityType,
      entityId === null || entityId === undefined ? null : String(entityId),
      summary,
      metadata ? JSON.stringify(metadata) : null,
    ]
  );
  return result.id;
}

/** Mais novos primeiro. Filtros opcionais: action, actions[], entityType, actorName, since, beforeId. */
async function listAuditEvents({ limit = 100, action, actions, entityType, actorName, since, beforeId } = {}) {
  await createDb();
  const where = [];
  const params = [];
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  if (Array.isArray(actions) && actions.length) {
    where.push(`action IN (${actions.map(() => '?').join(', ')})`);
    params.push(...actions);
  }
  if (entityType) {
    where.push('entity_type = ?');
    params.push(entityType);
  }
  if (actorName) {
    where.push('actor_name = ?');
    params.push(actorName);
  }
  if (since) {
    where.push('created_at >= ?');
    params.push(stamp(since));
  }
  if (beforeId) {
    where.push('id < ?');
    params.push(Number(beforeId));
  }
  const sql = `SELECT * FROM audit_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  params.push(Math.min(Math.max(Number(limit) || 100, 1), 1000));
  return (await all(sql, params)).map(auditRow);
}

// ----------------------------------------------------------- Atendimento

async function getConversationById(id) {
  await createDb();
  return (await get('SELECT * FROM conversations WHERE id = ?', [Number(id)])) || null;
}

async function getConversationByWaId(waId) {
  await createDb();
  return (await get('SELECT * FROM conversations WHERE wa_id = ?', [String(waId)])) || null;
}

async function listConversations({ limit = 100 } = {}) {
  await createDb();
  return all('SELECT * FROM conversations ORDER BY last_message_at DESC, id DESC LIMIT ?', [
    Math.min(Math.max(Number(limit) || 100, 1), 500),
  ]);
}

async function listChatMessages(conversationId, { limit = 300 } = {}) {
  await createDb();
  const rows = await all('SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT ?', [
    Number(conversationId),
    Math.min(Math.max(Number(limit) || 300, 1), 1000),
  ]);
  return rows.reverse();
}

const preview = (text) => String(text || '').replace(/\s+/g, ' ').slice(0, 140);

/**
 * Mensagem recebida do cliente. Cria a conversa na primeira mensagem.
 * Idempotente pelo id da Meta: o reenvio do mesmo webhook nao duplica nada.
 */
async function recordInboundMessage({ waId, name, waMessageId, type = 'texto', body = '', createdAt, referral = null, channel = 'whatsapp' }) {
  await createDb();
  const when = stamp(createdAt);
  if (await get('SELECT id FROM chat_messages WHERE wa_message_id = ?', [waMessageId])) {
    return { duplicate: true, conversation: await getConversationByWaId(waId) };
  }

  let conversation = await getConversationByWaId(waId);
  if (!conversation) {
    await run(
      `INSERT INTO conversations (wa_id, channel, name, created_at, referral_source, referral_ad_id, referral_headline) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (wa_id) DO NOTHING`,
      [String(waId), channel === 'instagram' ? 'instagram' : 'whatsapp', name || null, when, referral?.source || null, referral?.adId || null, referral?.headline || null]
    );
    conversation = await getConversationByWaId(waId);
  }

  await run(
    `INSERT INTO chat_messages (conversation_id, wa_message_id, direction, type, body, status, created_at) VALUES (?, ?, 'entrada', ?, ?, 'recebida', ?) ON CONFLICT (wa_message_id) DO NOTHING`,
    [conversation.id, waMessageId, type, body, when]
  );
  await run(
    `UPDATE conversations SET name = COALESCE(?, name), last_message_at = ?, last_inbound_at = ?, last_preview = ?, last_direction = 'entrada', unread = unread + 1 WHERE id = ?`,
    [name || null, when, when, preview(body), conversation.id]
  );
  return { duplicate: false, conversation: await getConversationById(conversation.id) };
}

/** Resposta enviada pelo painel (ou registrada como falha). */
async function recordOutboundMessage({ conversationId, waMessageId = null, body, status = 'enviada', error = null, author = null, createdAt }) {
  await createDb();
  const when = stamp(createdAt);
  const result = await run(
    `INSERT INTO chat_messages (conversation_id, wa_message_id, direction, type, body, status, error, author, created_at) VALUES (?, ?, 'saida', 'texto', ?, ?, ?, ?, ?)`,
    [Number(conversationId), waMessageId, body, status, error, author, when]
  );
  await run(`UPDATE conversations SET last_message_at = ?, last_preview = ?, last_direction = 'saida' WHERE id = ?`, [
    when,
    preview(body),
    Number(conversationId),
  ]);
  return get('SELECT * FROM chat_messages WHERE id = ?', [result.id]);
}

async function updateMessageStatus(waMessageId, status, error = null) {
  await createDb();
  const current = await get('SELECT id, status FROM chat_messages WHERE wa_message_id = ?', [waMessageId]);
  if (!current) return false;
  const next = proximoStatus(current.status, status);
  if (next === current.status) return false;
  await run('UPDATE chat_messages SET status = ?, error = ? WHERE id = ?', [next, next === 'falhou' ? error : null, current.id]);
  return true;
}

async function markConversationRead(id) {
  await createDb();
  await run('UPDATE conversations SET unread = 0 WHERE id = ?', [Number(id)]);
}

/** Estado do agente de IA na conversa: pausado e respostas automaticas ja dadas. */
async function setConversationAgent(id, { paused, autoCount } = {}) {
  await createDb();
  const sets = [];
  const params = [];
  if (paused !== undefined) {
    sets.push('agent_paused = ?');
    params.push(paused ? 1 : 0);
  }
  if (autoCount !== undefined) {
    sets.push('agent_auto_count = ?');
    params.push(Math.max(0, Math.trunc(Number(autoCount) || 0)));
  }
  if (!sets.length) return getConversationById(id);
  params.push(Number(id));
  await run(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, params);
  return getConversationById(id);
}

// ----------------------------------------------------------- Integracoes

/** Linhas cruas: { key, data (objeto), updated_at, updated_by }. Segredos continuam cifrados. */
async function listIntegrationSettings() {
  await createDb();
  const rows = await all('SELECT * FROM integration_settings ORDER BY key');
  return rows.map((row) => ({ ...row, data: parseJson(row.data) || {} }));
}

async function saveIntegrationSetting(key, data, updatedBy = null) {
  await createDb();
  await run(
    `INSERT INTO integration_settings (key, data, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by RETURNING key`,
    [String(key), JSON.stringify(data || {}), stamp(), updatedBy]
  );
}

// -------------------------------------------------------------- Anuncios

async function upsertAdSpend(rows) {
  await createDb();
  const updatedAt = stamp();
  let count = 0;
  for (const row of rows || []) {
    await run(
      `INSERT INTO ad_spend (day, source, campaign_key, campaign_name, spend, impressions, clicks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (day, source, campaign_key) DO UPDATE SET campaign_name = excluded.campaign_name, spend = excluded.spend,
       impressions = excluded.impressions, clicks = excluded.clicks, updated_at = excluded.updated_at`,
      [
        row.day,
        row.source,
        row.campaignKey,
        row.campaignName || row.campaignKey,
        Number(row.spend || 0),
        Math.trunc(Number(row.impressions || 0)),
        Math.trunc(Number(row.clicks || 0)),
        updatedAt,
      ]
    );
    count += 1;
  }
  return count;
}

/** Dias no formato AAAA-MM-DD, inclusive. */
async function listAdSpend({ since, until } = {}) {
  await createDb();
  return all('SELECT * FROM ad_spend WHERE day >= ? AND day <= ? ORDER BY day DESC, id DESC', [since || '0000-00-00', until || '9999-12-31']);
}

async function deleteAdSpend(id) {
  await createDb();
  const result = await run('DELETE FROM ad_spend WHERE id = ?', [Number(id)]);
  return { changes: result.changes };
}

module.exports = {
  insertAuditEvent,
  listAuditEvents,
  getConversationById,
  getConversationByWaId,
  listConversations,
  listChatMessages,
  recordInboundMessage,
  recordOutboundMessage,
  updateMessageStatus,
  markConversationRead,
  setConversationAgent,
  listIntegrationSettings,
  saveIntegrationSetting,
  upsertAdSpend,
  listAdSpend,
  deleteAdSpend,
};
