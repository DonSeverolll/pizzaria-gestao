// Adicionais desligados em todo o cardapio: o dono pediu que nenhum produto
// mostre a secao "Adicionais". Produtos novos ja nascem sem adicionais
// (repositorio de produtos); quem quiser liga produto a produto em Produtos.
async function up(ctx) {
  await ctx.exec('UPDATE menu_items SET allow_extras = 0');
}

module.exports = { up };
