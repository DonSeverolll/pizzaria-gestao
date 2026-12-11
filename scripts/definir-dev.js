// Define a conta Dev do painel (modo Dev) e a senha dela.
//
//   1. Preencha no .env: DEV_USERNAME, DEV_PASSWORD (12+ caracteres) e,
//      se quiser, DEV_NAME. Mais o banco de producao (DB_PROVIDER=firestore
//      com as variaveis FIREBASE_*).
//   2. Rode: npm run dev:definir
//   3. Apague DEV_PASSWORD do .env.
//
// A conta e criada como dono se ainda nao existir; se existir, vira dono e
// tem a senha trocada. Qualquer outra conta perde o modo Dev. A senha so e
// gravada como hash (bcrypt), nunca em texto.
require('../backend/config'); // carrega o .env antes de escolher o banco

const MIN_PASSWORD = 12;

const username = String(process.env.DEV_USERNAME || '').trim();
const password = String(process.env.DEV_PASSWORD || '');
// Sem DEV_NAME, uma conta existente mantem o nome que ja tem.
const name = String(process.env.DEV_NAME || '').trim() || undefined;

if (!username) {
  console.error('Defina DEV_USERNAME (o login da conta Dev) no .env.');
  process.exit(1);
}
if (password.length < MIN_PASSWORD) {
  console.error(`Defina DEV_PASSWORD com pelo menos ${MIN_PASSWORD} caracteres no .env.`);
  process.exit(1);
}

const db = require('../backend/db');

(async () => {
  await db.createDb();
  if (db.currentProvider() === 'sqlite') {
    console.warn('Aviso: gravando no SQLite local. Para producao, configure DB_PROVIDER=firestore no .env.');
  }
  const { user, created, removed } = await db.setDevAccount({ username, name, password });
  console.log(`${created ? 'Criada' : 'Atualizada'} a conta Dev "${user.username}" no banco ${db.currentProvider()}.`);
  for (const other of removed) console.log(`Modo Dev removido de: ${other}`);
  console.log('Pronto. Apague DEV_PASSWORD do .env.');
  await db.closeDb();
})().catch(async (error) => {
  console.error(`Falhou: ${error.message}`);
  await db.closeDb().catch(() => {});
  process.exit(1);
});
