// Origem de marketing do pedido (Instagram, Google, anuncio, direto...),
// usada no dashboard. Ver backend/services/attribution.js.
async function up(ctx) {
  await ctx.addColumn('orders', 'marketing_source', 'TEXT');
  await ctx.addColumn('orders', 'marketing_campaign', 'TEXT');
}

module.exports = { up };
