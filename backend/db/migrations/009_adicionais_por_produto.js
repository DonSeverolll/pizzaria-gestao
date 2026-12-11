// Adicionais por produto: cada produto escolhe se aceita os adicionais
// (bacon, bordas, queijo extra...). Uma pizza doce, por exemplo, pode ficar
// so com a descricao. Padrao 1 = aceita, como antes.
async function up(ctx) {
  await ctx.addColumn('menu_items', 'allow_extras', 'INTEGER NOT NULL DEFAULT 1');
}

module.exports = { up };
