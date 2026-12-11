// Log do sistema, Central de Atendimento e gasto em anuncios no Firestore.
// Mesmas funcoes e formatos de backend/db/repositories/tools.js.
//
// Consultas com filtro usam so igualdade num campo (sem orderBy junto) e
// ordenam em memoria: assim nenhuma delas pede indice composto no Firebase.
const { Timestamp } = require('firebase-admin/firestore');

const { getDb, toRow, rowsOf, reserveId, docId, keyOf } = require('../client');
const { createDb } = require('../lifecycle');
const { proximoStatus } = require('../../../services/atendimento');

const db = () => getDb();
const stamp = (date = new Date()) => new Date(date).toISOString().slice(0, 19).replace('T', ' ');
const tsOf = (date) => Timestamp.fromDate(new Date(date || Date.now()));
const clamp = (value, fallback, max) => Math.min(Math.max(Number(value) || fallback, 1), max);
const byIdDesc = (a, b) => Number(b.id) - Number(a.id);

// ------------------------------------------------------------------- Log

async function insertAuditEvent({ actorId = null, actorName = null, action, entityType = null, entityId = null, summary = null, metadata = null, createdAt }) {
  await createDb();
  return db().runTransaction(async (tx) => {
    const reserved = await reserveId(tx, 'auditEvents');
    tx.set(db().collection('auditEvents').doc(docId(reserved.id)), {
      id: reserved.id,
      created_at: tsOf(createdAt),
      actor_id: actorId,
      actor_name: actorName,
      action,
      entity_type: entityType,
      entity_id: entityId === null || entityId === undefined ? null : String(entityId),
      summary,
      metadata: metadata || null,
    });
    reserved.commit();
    return reserved.id;
  });
}

async function listAuditEvents({ limit = 100, action, actions, entityType, actorName, since, beforeId } = {}) {
  await createDb();
  const max = clamp(limit, 100, 1000);
  const collection = db().collection('auditEvents');
  let rows;
  if (entityType || action) {
    // Igualdade num campo so; o resto e filtrado aqui.
    const snapshot = entityType
      ? await collection.where('entity_type', '==', entityType).get()
      : await collection.where('action', '==', action).get();
    rows = rowsOf(snapshot);
  } else {
    let query = collection.orderBy('id', 'desc');
    if (beforeId) query = query.where('id', '<', Number(beforeId));
    rows = rowsOf(await query.limit(Math.min(max * 5, 2000)).get());
  }
  const sinceText = since ? stamp(since) : null;
  return rows
    .filter((row) => !action || row.action === action)
    .filter((row) => !Array.isArray(actions) || !actions.length || actions.includes(row.action))
    .filter((row) => !actorName || row.actor_name === actorName)
    .filter((row) => !sinceText || String(row.created_at) >= sinceText)
    .filter((row) => !beforeId || Number(row.id) < Number(beforeId))
    .sort(byIdDesc)
    .slice(0, max);
}

// ----------------------------------------------------------- Atendimento

async function getConversationById(id) {
  await createDb();
  return toRow(await db().collection('conversations').doc(docId(id)).get());
}

async function getConversationByWaId(waId) {
  await createDb();
  const snapshot = await db().collection('conversations').where('wa_id', '==', String(waId)).limit(1).get();
  return snapshot.empty ? null : rowsOf(snapshot)[0];
}

async function listConversations({ limit = 100 } = {}) {
  await createDb();
  const rows = rowsOf(await db().collection('conversations').orderBy('last_message_at', 'desc').limit(clamp(limit, 100, 500)).get());
  return rows;
}

async function listChatMessages(conversationId, { limit = 300 } = {}) {
  await createDb();
  const rows = rowsOf(await db().collection('chatMessages').where('conversation_id', '==', Number(conversationId)).get());
  rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || Number(a.id) - Number(b.id));
  return rows.slice(-clamp(limit, 300, 1000));
}

const preview = (text) => String(text || '').replace(/\s+/g, ' ').slice(0, 140);
const messageRef = (waMessageId) => db().collection('chatMessages').doc(`wa-${keyOf(waMessageId)}`);

async function recordInboundMessage({ waId, name, waMessageId, type = 'texto', body = '', createdAt, referral = null, channel = 'whatsapp' }) {
  await createDb();
  const when = stamp(createdAt);
  const conversationsQuery = db().collection('conversations').where('wa_id', '==', String(waId)).limit(1);

  const result = await db().runTransaction(async (tx) => {
    const ref = messageRef(waMessageId);
    const [existing, found] = await Promise.all([tx.get(ref), tx.get(conversationsQuery)]);
    if (existing.exists) {
      return { duplicate: true, conversationId: found.empty ? null : found.docs[0].data().id };
    }

    let conversation = found.empty ? null : found.docs[0].data();
    let conversationCounter = null;
    let messageCounter;
    if (!conversation) {
      conversationCounter = await reserveId(tx, 'conversations');
    }
    messageCounter = await reserveId(tx, 'chatMessages');

    if (!conversation) {
      conversation = {
        id: conversationCounter.id,
        wa_id: String(waId),
        channel: channel === 'instagram' ? 'instagram' : 'whatsapp',
        name: name || null,
        created_at: when,
        unread: 0,
        agent_paused: 0,
        agent_auto_count: 0,
        referral_source: referral?.source || null,
        referral_ad_id: referral?.adId || null,
        referral_headline: referral?.headline || null,
      };
    }

    tx.set(db().collection('conversations').doc(docId(conversation.id)), {
      ...conversation,
      name: name || conversation.name || null,
      last_message_at: when,
      last_inbound_at: when,
      last_preview: preview(body),
      last_direction: 'entrada',
      unread: Number(conversation.unread || 0) + 1,
    });
    tx.set(ref, {
      id: messageCounter.id,
      conversation_id: conversation.id,
      wa_message_id: waMessageId,
      direction: 'entrada',
      type,
      body,
      status: 'recebida',
      error: null,
      author: null,
      created_at: when,
    });
    if (conversationCounter) conversationCounter.commit();
    messageCounter.commit();
    return { duplicate: false, conversationId: conversation.id };
  });

  return {
    duplicate: result.duplicate,
    conversation: result.conversationId ? await getConversationById(result.conversationId) : null,
  };
}

async function recordOutboundMessage({ conversationId, waMessageId = null, body, status = 'enviada', error = null, author = null, createdAt }) {
  await createDb();
  const when = stamp(createdAt);
  const message = await db().runTransaction(async (tx) => {
    const counter = await reserveId(tx, 'chatMessages');
    const ref = waMessageId ? messageRef(waMessageId) : db().collection('chatMessages').doc(`local-${counter.id}`);
    const row = {
      id: counter.id,
      conversation_id: Number(conversationId),
      wa_message_id: waMessageId,
      direction: 'saida',
      type: 'texto',
      body,
      status,
      error,
      author,
      created_at: when,
    };
    tx.set(ref, row);
    tx.set(
      db().collection('conversations').doc(docId(conversationId)),
      { last_message_at: when, last_preview: preview(body), last_direction: 'saida' },
      { merge: true }
    );
    counter.commit();
    return row;
  });
  return message;
}

async function updateMessageStatus(waMessageId, status, error = null) {
  await createDb();
  const ref = messageRef(waMessageId);
  return db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;
    const current = snapshot.data().status;
    const next = proximoStatus(current, status);
    if (next === current) return false;
    tx.update(ref, { status: next, error: next === 'falhou' ? error : null });
    return true;
  });
}

async function markConversationRead(id) {
  await createDb();
  const ref = db().collection('conversations').doc(docId(id));
  if ((await ref.get()).exists) await ref.update({ unread: 0 });
}

async function setConversationAgent(id, { paused, autoCount } = {}) {
  await createDb();
  const patch = {};
  if (paused !== undefined) patch.agent_paused = paused ? 1 : 0;
  if (autoCount !== undefined) patch.agent_auto_count = Math.max(0, Math.trunc(Number(autoCount) || 0));
  const ref = db().collection('conversations').doc(docId(id));
  if (Object.keys(patch).length && (await ref.get()).exists) await ref.update(patch);
  return getConversationById(id);
}

// ----------------------------------------------------------- Integracoes

// Um documento por integracao em integrationSettings/<chave>. Segredos ja
// chegam cifrados do servico (backend/services/integracoes/store.js).
async function listIntegrationSettings() {
  await createDb();
  const snapshot = await db().collection('integrationSettings').get();
  return snapshot.docs
    .map((doc) => {
      const row = doc.data();
      return { key: row.key || doc.id, data: row.data || {}, updated_at: row.updated_at || null, updated_by: row.updated_by || null };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

async function saveIntegrationSetting(key, data, updatedBy = null) {
  await createDb();
  await db()
    .collection('integrationSettings')
    .doc(String(key).replace(/[^A-Z0-9_]/gi, '_'))
    .set({ key: String(key), data: data || {}, updated_at: stamp(), updated_by: updatedBy });
}

// -------------------------------------------------------------- Anuncios

const spendDocId = (row) => `${row.day}_${keyOf(row.source)}_${keyOf(row.campaignKey)}`.slice(0, 1400);

async function upsertAdSpend(rows) {
  await createDb();
  const list = rows || [];
  const updatedAt = stamp();
  for (const row of list) {
    const ref = db().collection('adSpend').doc(spendDocId(row));
    await db().runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      let id = snapshot.exists ? snapshot.data().id : null;
      let counter = null;
      if (!id) {
        counter = await reserveId(tx, 'adSpend');
        id = counter.id;
      }
      tx.set(ref, {
        id,
        day: row.day,
        source: row.source,
        campaign_key: row.campaignKey,
        campaign_name: row.campaignName || row.campaignKey,
        spend: Number(row.spend || 0),
        impressions: Math.trunc(Number(row.impressions || 0)),
        clicks: Math.trunc(Number(row.clicks || 0)),
        updated_at: updatedAt,
      });
      if (counter) counter.commit();
    });
  }
  return list.length;
}

async function listAdSpend({ since, until } = {}) {
  await createDb();
  const rows = rowsOf(
    await db()
      .collection('adSpend')
      .where('day', '>=', since || '0000-00-00')
      .where('day', '<=', until || '9999-12-31')
      .get()
  );
  return rows.sort((a, b) => String(b.day).localeCompare(String(a.day)) || Number(b.id) - Number(a.id));
}

async function deleteAdSpend(id) {
  await createDb();
  const snapshot = await db().collection('adSpend').where('id', '==', Number(id)).limit(1).get();
  if (snapshot.empty) return { changes: 0 };
  await snapshot.docs[0].ref.delete();
  return { changes: 1 };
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
