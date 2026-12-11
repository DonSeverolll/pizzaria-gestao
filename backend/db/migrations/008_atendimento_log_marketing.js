// Ferramentas trazidas do painel do flat:
//  - audit_events: log de tudo que acontece no sistema (quem, o que, quando),
//    usado tambem pela tela de SEO (passos marcados e visitas do Google);
//  - conversations / chat_messages: Central de Atendimento do WhatsApp;
//  - ad_spend: gasto em anuncios por dia e campanha (Meta ou lancado a mao),
//    cruzado com os pedidos no "Retorno por anuncio".
async function up(ctx) {
  const id = ctx.idColumn;

  await ctx.exec(`
    CREATE TABLE IF NOT EXISTS audit_events (
      id ${id},
      created_at TEXT NOT NULL,
      actor_id INTEGER,
      actor_name TEXT,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      summary TEXT,
      metadata TEXT
    )
  `);
  await ctx.exec('CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events (created_at)');
  await ctx.exec('CREATE INDEX IF NOT EXISTS idx_audit_entity_action ON audit_events (entity_type, action)');

  await ctx.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id ${id},
      wa_id TEXT UNIQUE NOT NULL,
      name TEXT,
      last_message_at TEXT,
      last_preview TEXT,
      last_direction TEXT,
      last_inbound_at TEXT,
      unread INTEGER NOT NULL DEFAULT 0,
      referral_source TEXT,
      referral_ad_id TEXT,
      referral_headline TEXT,
      created_at TEXT NOT NULL
    )
  `);
  await ctx.exec('CREATE INDEX IF NOT EXISTS idx_conversations_last ON conversations (last_message_at)');

  await ctx.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id ${id},
      conversation_id INTEGER NOT NULL,
      wa_message_id TEXT UNIQUE,
      direction TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'texto',
      body TEXT,
      status TEXT,
      error TEXT,
      author TEXT,
      created_at TEXT NOT NULL
    )
  `);
  await ctx.exec('CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages (conversation_id, created_at)');

  await ctx.exec(`
    CREATE TABLE IF NOT EXISTS ad_spend (
      id ${id},
      day TEXT NOT NULL,
      source TEXT NOT NULL,
      campaign_key TEXT NOT NULL,
      campaign_name TEXT,
      spend REAL NOT NULL DEFAULT 0,
      impressions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE (day, source, campaign_key)
    )
  `);

  // Mesmo cuidado da migracao 003: no Supabase a API publica nao enxerga as
  // tabelas novas.
  if (ctx.dialect === 'postgres') {
    for (const table of ['audit_events', 'conversations', 'chat_messages', 'ad_spend']) {
      await ctx.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
    }
  }
}

module.exports = { up };
