// Textos da vitrine que antes eram fixos no index.html ("Santo Amaro, Recife",
// link do Google Maps, Instagram). Agora vem do cadastro da loja, entao o site
// pode ser vendido para outra pizzaria sem mexer no codigo.
async function up(ctx) {
  await ctx.addColumn('store_settings', 'city', 'TEXT');
  await ctx.addColumn('store_settings', 'tagline', 'TEXT');
  await ctx.addColumn('store_settings', 'maps_url', 'TEXT');
  await ctx.addColumn('store_settings', 'instagram_url', 'TEXT');
}

module.exports = { up };
