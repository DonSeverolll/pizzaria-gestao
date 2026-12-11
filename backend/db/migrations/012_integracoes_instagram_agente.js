// Integracoes no painel, Instagram Direct e agente de IA:
//  - integration_settings: chaves das integracoes (WhatsApp, Instagram, Meta,
//    agente de IA) coladas pelo dono em Configuracoes. Segredos ficam cifrados
//    (AES-256-GCM, backend/services/integracoes/cripto.js), nunca em texto puro;
//  - conversations.channel: "whatsapp" ou "instagram" (no Instagram o wa_id e
//    "ig:<id do cliente no Instagram>");
//  - conversations.agent_paused / agent_auto_count: o agente para numa
//    conversa quando um atendente responde ou quando ele transfere, e tem um
//    limite de respostas automaticas por conversa.
async function up(ctx) {
  await ctx.exec(`
    CREATE TABLE IF NOT EXISTS integration_settings (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    )
  `);
  await ctx.addColumn('conversations', 'channel', "TEXT NOT NULL DEFAULT 'whatsapp'");
  await ctx.addColumn('conversations', 'agent_paused', 'INTEGER NOT NULL DEFAULT 0');
  await ctx.addColumn('conversations', 'agent_auto_count', 'INTEGER NOT NULL DEFAULT 0');

  if (ctx.dialect === 'postgres') {
    await ctx.exec('ALTER TABLE public.integration_settings ENABLE ROW LEVEL SECURITY');
  }
}

module.exports = { up };
