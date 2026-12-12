// Chaves das integracoes salvas pelo dono em Configuracoes.
//
// O banco guarda um registro por integracao (integration_settings). Campos de
// segredo sao gravados cifrados (cripto.js) com o nome do campo como dado
// autenticado; a tela so recebe "definido" e o final (…abcd), nunca o valor.
//
// O resto do sistema le tudo por `ambiente()`: um objeto no formato do
// process.env em que o que foi salvo no painel substitui a variavel de mesmo
// nome. Quem ja usava variaveis na Vercel continua funcionando.
const db = require('../../db');
const { CATALOGO, integracao } = require('./catalogo');
const { cifrar, decifrar, finalDoSegredo, cifraDisponivel, origemDaChave, chaveDeCifra } = require('./cripto');

const CACHE_MS = 30_000;
let cache = null;

function limparCache() {
  cache = null;
}

const contextoDo = (chave, campo) => `${chave}.${campo}`;

async function registrosSalvos() {
  if (cache && Date.now() - cache.em < CACHE_MS) return cache.registros;
  const linhas = await db.listIntegrationSettings();
  const registros = new Map(linhas.map((linha) => [linha.key, linha]));
  cache = { em: Date.now(), registros };
  return registros;
}

/** Valores salvos no painel, ja decifrados: Map chave -> { campo: valor } e falhas de leitura. */
async function valoresSalvos(env = process.env) {
  const registros = await registrosSalvos();
  const valores = new Map();
  const ilegiveis = new Set();
  for (const item of CATALOGO) {
    const dados = registros.get(item.chave)?.data || {};
    const lidos = {};
    for (const campo of item.campos) {
      const bruto = dados[campo.nome];
      if (bruto === undefined || bruto === null || bruto === '') continue;
      if (campo.tipo === 'segredo') {
        try {
          lidos[campo.nome] = decifrar(bruto, contextoDo(item.chave, campo.nome), chaveDeCifra(env));
        } catch {
          ilegiveis.add(contextoDo(item.chave, campo.nome));
        }
      } else {
        lidos[campo.nome] = String(bruto);
      }
    }
    valores.set(item.chave, lidos);
  }
  return { valores, ilegiveis, registros };
}

/**
 * process.env com o que foi salvo no painel por cima. Nunca lanca erro: se o
 * banco falhar, valem as variaveis de ambiente.
 */
async function ambiente(env = process.env) {
  try {
    const { valores } = await valoresSalvos(env);
    const resultado = { ...env };
    for (const item of CATALOGO) {
      const lidos = valores.get(item.chave) || {};
      for (const campo of item.campos) {
        if (lidos[campo.nome] !== undefined) resultado[campo.env] = lidos[campo.nome];
      }
    }
    return resultado;
  } catch (error) {
    console.warn(`[integracoes] Sem acesso as chaves salvas, usando variaveis de ambiente: ${String(error.message).replace(/[\r\n]/g, ' ')}`);
    return { ...env };
  }
}

/** { campo: valor } de uma integracao (painel > variavel de ambiente > padrao). */
function valoresDe(chave, env) {
  const item = integracao(chave);
  const saida = {};
  for (const campo of item.campos) {
    const valor = String(env[campo.env] ?? '').trim();
    saida[campo.nome] = valor || campo.padrao || '';
  }
  return saida;
}

/** Visao da tela: sem o valor de nenhum segredo. */
async function resumoParaTela(env = process.env) {
  const { valores, ilegiveis, registros } = await valoresSalvos(env);
  return {
    cifra: { disponivel: cifraDisponivel(env), origem: origemDaChave(env) },
    integracoes: CATALOGO.map((item) => {
      const lidos = valores.get(item.chave) || {};
      const registro = registros.get(item.chave);
      return {
        chave: item.chave,
        titulo: item.titulo,
        resumo: item.resumo,
        passos: item.passos,
        docs: item.docs || null,
        atualizadoEm: registro?.updated_at || null,
        atualizadoPor: registro?.updated_by || null,
        campos: item.campos.map((campo) => {
          const salvo = lidos[campo.nome];
          const doAmbiente = String(env[campo.env] ?? '').trim();
          const origem = salvo !== undefined ? 'painel' : doAmbiente ? 'ambiente' : campo.padrao ? 'padrao' : null;
          const base = {
            nome: campo.nome,
            rotulo: campo.rotulo,
            tipo: campo.tipo,
            env: campo.env,
            ajuda: campo.ajuda || null,
            opcoes: campo.opcoes || null,
            gerar: Boolean(campo.gerar),
            max: campo.max || null,
            origem,
            ilegivel: ilegiveis.has(contextoDo(item.chave, campo.nome)),
          };
          if (campo.tipo === 'segredo') {
            const atual = salvo !== undefined ? salvo : doAmbiente;
            return { ...base, definido: Boolean(atual), final: atual ? finalDoSegredo(atual) : null };
          }
          return { ...base, valor: salvo !== undefined ? salvo : doAmbiente || campo.padrao || '' };
        }),
      };
    }),
  };
}

function erroDeValidacao(mensagem) {
  const error = new Error(mensagem);
  error.statusCode = 400;
  error.expose = true;
  return error;
}

/** Valida e normaliza um valor digitado. Retorna string ('' = remover). */
function normalizar(campo, bruto) {
  if (bruto === null || bruto === undefined) return '';
  let valor = campo.tipo === 'booleano' ? String(bruto === true || bruto === 'true') : String(bruto);
  valor = campo.tipo === 'textarea' ? valor.replace(/\r\n/g, '\n').trim() : valor.trim();
  if (!valor) return '';
  const max = campo.max || (campo.tipo === 'textarea' ? 8000 : 1024);
  if (valor.length > max) throw erroDeValidacao(`"${campo.rotulo}" passou de ${max} caracteres.`);
  if (campo.tipo === 'select' && !campo.opcoes.some((opcao) => opcao.valor === valor)) {
    throw erroDeValidacao(`Opção inválida em "${campo.rotulo}".`);
  }
  if (campo.padraoRegex && !new RegExp(campo.padraoRegex).test(valor)) {
    throw erroDeValidacao(`"${campo.rotulo}" não está no formato esperado.`);
  }
  return valor;
}

/**
 * Grava uma integracao. `valores` traz so os campos que mudaram:
 *  - segredo vazio/ausente = mantem o que esta salvo; use `limpar` para apagar;
 *  - outros campos: '' volta para a variavel de ambiente ou o padrao.
 * Retorna os nomes (rotulos) dos campos alterados, sem valores, para o log.
 */
async function salvar(chave, { valores = {}, limpar = [] } = {}, { ator = null, env = process.env } = {}) {
  const item = integracao(chave);
  if (!item) throw erroDeValidacao('Integração desconhecida.');
  const registros = await registrosSalvos();
  const atual = { ...(registros.get(chave)?.data || {}) };
  const alterados = [];

  for (const campo of item.campos) {
    const contexto = contextoDo(chave, campo.nome);
    if (Array.isArray(limpar) && limpar.includes(campo.nome)) {
      if (atual[campo.nome] !== undefined) {
        delete atual[campo.nome];
        alterados.push(campo.rotulo);
      }
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(valores, campo.nome)) continue;
    const valor = normalizar(campo, valores[campo.nome]);
    if (campo.tipo === 'segredo') {
      if (!valor) continue;
      if (!cifraDisponivel(env)) {
        throw erroDeValidacao('Defina INTEGRATIONS_ENCRYPTION_KEY (ou JWT_SECRET) com 32+ caracteres na Vercel para guardar chaves no painel.');
      }
      atual[campo.nome] = cifrar(valor, contexto, chaveDeCifra(env));
      alterados.push(campo.rotulo);
    } else if (!valor) {
      if (atual[campo.nome] !== undefined) {
        delete atual[campo.nome];
        alterados.push(campo.rotulo);
      }
    } else if (atual[campo.nome] !== valor) {
      atual[campo.nome] = valor;
      alterados.push(campo.rotulo);
    }
  }

  if (alterados.length) {
    await db.saveIntegrationSetting(chave, atual, ator);
    limparCache();
  }
  return { alterados };
}

module.exports = { ambiente, valoresDe, resumoParaTela, salvar, limparCache, CATALOGO };
