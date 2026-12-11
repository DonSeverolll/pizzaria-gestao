// Modo Dev (trazido do projeto do flat): uma conta Dev unica, que ve tudo e
// e a unica que libera ou bloqueia areas do painel para as outras contas.
// Quem vira Dev nao esta aqui: e definido por `npm run dev:definir`, com a
// senha vinda do ambiente (nenhum login ou senha versionado).
async function up(ctx) {
  await ctx.addColumn('users', 'is_dev', 'INTEGER NOT NULL DEFAULT 0');
  // Lista JSON das areas bloqueadas pelo Dev; vazio = o perfil inteiro.
  await ctx.addColumn('users', 'blocked_areas', 'TEXT');
}

module.exports = { up };
