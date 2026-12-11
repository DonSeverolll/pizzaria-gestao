// Funcionarios do painel (tabela users).
const bcrypt = require('bcryptjs');

const { run, get, all } = require('../connection');
const { createDb } = require('../lifecycle');
const { BCRYPT_COST } = require('../seed');

const PUBLIC_COLUMNS = 'id, username, name, role, created_at, is_dev, blocked_areas';

// Inclui password_hash: uso exclusivo do login.
async function getUserByUsername(username) {
  await createDb();
  return get('SELECT * FROM users WHERE username = ?', [username]);
}

async function getUserById(id) {
  await createDb();
  return get(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`, [id]);
}

async function listUsers() {
  await createDb();
  return all(`SELECT ${PUBLIC_COLUMNS} FROM users ORDER BY id ASC`);
}

async function countOwners() {
  await createDb();
  // A conta Dev nao conta: a loja precisa de um dono de verdade.
  const row = await get(`SELECT COUNT(*) as total FROM users WHERE role IN ('dono', 'admin') AND COALESCE(is_dev, 0) = 0`);
  return Number(row?.total || 0);
}

async function createStaffUser({ username, password, name, role }) {
  await createDb();
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const result = await run(`INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)`, [
    username,
    passwordHash,
    name || username,
    role,
  ]);
  return getUserById(result.id);
}

async function updateStaffUser(id, { name, role, password }) {
  await createDb();
  const current = await get('SELECT * FROM users WHERE id = ?', [id]);
  if (!current) {
    return null;
  }

  const passwordHash = password ? await bcrypt.hash(password, BCRYPT_COST) : current.password_hash;

  await run(`UPDATE users SET name = ?, role = ?, password_hash = ? WHERE id = ?`, [
    name ?? current.name,
    role ?? current.role,
    passwordHash,
    id,
  ]);

  return getUserById(id);
}

async function deleteStaffUser(id) {
  await createDb();
  return run('DELETE FROM users WHERE id = ?', [id]);
}

// Modo Dev: areas bloqueadas de uma conta (lista de chaves de PANEL_AREAS).
async function setUserBlockedAreas(id, areas) {
  await createDb();
  await run('UPDATE users SET blocked_areas = ? WHERE id = ?', [areas.length ? JSON.stringify(areas) : null, id]);
  return getUserById(id);
}

// Define a unica conta Dev: cria (como dono) ou atualiza a conta pelo usuario,
// troca a senha e tira o modo Dev de qualquer outra conta.
async function setDevAccount({ username, name, password }) {
  await createDb();
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const current = await getUserByUsername(username);
  let id = current?.id;
  if (current) {
    await run(`UPDATE users SET password_hash = ?, role = 'dono', name = ?, blocked_areas = NULL WHERE id = ?`, [
      passwordHash,
      name || current.name || username,
      id,
    ]);
  } else {
    const result = await run(`INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, 'dono')`, [
      username,
      passwordHash,
      name || username,
    ]);
    id = result.id;
  }
  const removed = await all('SELECT id, username FROM users WHERE is_dev = 1 AND id <> ?', [id]);
  await run('UPDATE users SET is_dev = 0 WHERE id <> ?', [id]);
  await run('UPDATE users SET is_dev = 1 WHERE id = ?', [id]);
  return { user: await getUserById(id), created: !current, removed: removed.map((row) => row.username) };
}

module.exports = {
  setUserBlockedAreas,
  setDevAccount,
  getUserByUsername,
  getUserById,
  listUsers,
  countOwners,
  createStaffUser,
  updateStaffUser,
  deleteStaffUser,
};
