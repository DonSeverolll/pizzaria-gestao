// Cifra dos segredos de integracao (AES-256-GCM), igual a do flat.
//
// Formato: `v1.<iv>.<tag>.<cifrado>` em base64url. O "v1" permite trocar de
// algoritmo depois sem adivinhar o que esta gravado.
//
// Chave: INTEGRATIONS_ENCRYPTION_KEY (32+ caracteres, `openssl rand -base64 32`).
// Sem ela, a chave e derivada do JWT_SECRET (que ja existe em producao), com
// um rotulo proprio, para o dono conseguir colar as chaves no painel sem abrir
// a Vercel. Trocar a chave (ou o JWT_SECRET, sem a variavel propria) invalida
// o que foi gravado: os segredos precisam ser colados de novo no painel.
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('node:crypto');

const PREFIXO = 'v1';
const ROTULO_DERIVADO = 'pl-pizza/integracoes/v1:';

function origemDaChave(env = process.env) {
  const propria = String(env.INTEGRATIONS_ENCRYPTION_KEY || '');
  if (propria.length >= 32) return 'INTEGRATIONS_ENCRYPTION_KEY';
  const jwt = String(env.JWT_SECRET || '');
  if (jwt.length >= 32) return 'JWT_SECRET';
  return null;
}

function chaveDeCifra(env = process.env) {
  const origem = origemDaChave(env);
  if (!origem) {
    const error = new Error(
      'Para guardar chaves no painel, defina INTEGRATIONS_ENCRYPTION_KEY (ou JWT_SECRET) com 32+ caracteres na Vercel.'
    );
    error.statusCode = 503;
    error.expose = true;
    throw error;
  }
  const bruta = origem === 'JWT_SECRET' ? `${ROTULO_DERIVADO}${env.JWT_SECRET}` : env.INTEGRATIONS_ENCRYPTION_KEY;
  return createHash('sha256').update(String(bruta), 'utf8').digest();
}

function cifraDisponivel(env = process.env) {
  return Boolean(origemDaChave(env));
}

/** @param contexto amarra o texto cifrado ao campo (dado autenticado). */
function cifrar(texto, contexto, chave = chaveDeCifra()) {
  const iv = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chave, iv);
  cifra.setAAD(Buffer.from(contexto, 'utf8'));
  const cifrado = Buffer.concat([cifra.update(String(texto), 'utf8'), cifra.final()]);
  return [PREFIXO, iv.toString('base64url'), cifra.getAuthTag().toString('base64url'), cifrado.toString('base64url')].join('.');
}

function decifrar(pacote, contexto, chave = chaveDeCifra()) {
  const [versao, iv, tag, cifrado] = String(pacote || '').split('.');
  if (versao !== PREFIXO || !iv || !tag || cifrado === undefined) {
    throw new Error('Formato de segredo desconhecido');
  }
  const decifra = createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64url'));
  decifra.setAAD(Buffer.from(contexto, 'utf8'));
  decifra.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decifra.update(Buffer.from(cifrado, 'base64url')), decifra.final()]).toString('utf8');
}

/** "…a1b2" para a tela reconhecer o segredo sem ve-lo. */
function finalDoSegredo(valor) {
  const texto = String(valor || '');
  return texto.length <= 8 ? '…' : `…${texto.slice(-4)}`;
}

module.exports = { origemDaChave, chaveDeCifra, cifraDisponivel, cifrar, decifrar, finalDoSegredo };
