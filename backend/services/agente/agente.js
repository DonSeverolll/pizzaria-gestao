// Agente de IA da Central de Atendimento (trazido do flat e adaptado para a
// pizzaria). Usa o Claude pela SDK oficial (@anthropic-ai/sdk).
//
// Quatro ferramentas, de proposito poucas: ver o cardapio, ver os pedidos do
// cliente, ver se a loja esta aberta e transferir para um atendente. Ele nao
// fecha pedido, nao cancela e nao mexe em pagamento: o cliente pede pelo site
// e a equipe cuida do resto.
//
// Modos (Configuracoes > Integracoes > Agente de atendimento):
//   desligado  - nada acontece;
//   sugerir    - o botao "Sugerir resposta" preenche a caixa do atendente;
//   automatico - responde sozinho, ate o limite por conversa. Para numa
//                conversa quando um atendente responde ou quando transfere.
const Anthropic = require('@anthropic-ai/sdk');

const db = require('../../db');
const whatsapp = require('../../whatsapp');
const { valoresDe } = require('../integracoes/store');
const { INSTRUCOES_PADRAO_AGENTE } = require('../integracoes/catalogo');
const { registrar } = require('../audit');
const { enviarNaConversa, canalDa } = require('../canais');
const { dentroDoHorario, pedeHumano, listaDePalavras, montarMensagens, montarSistema, FUSO } = require('./regras');

const AUTOR = 'Agente IA';
const MAX_VOLTAS = 4;
/** Espera antes de responder sozinho: o cliente costuma mandar 2 ou 3 mensagens seguidas. */
const ESPERA_MS = 4000;
const MENSAGEM_DE_TRANSFERENCIA =
  'Obrigado pela mensagem! Vou passar sua conversa para alguém da nossa equipe, que já te responde por aqui. 🙂';
const MODELOS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const ESFORCOS = ['low', 'medium', 'high'];

const ligado = (valor) => String(valor).trim().toLowerCase() === 'true';

/** Configuracao do agente: painel > variavel de ambiente > padrao. */
function configAgente(env = process.env) {
  const v = valoresDe('AGENTE_IA', env);
  const modo = ['desligado', 'sugerir', 'automatico'].includes(v.modo) ? v.modo : 'desligado';
  return {
    modo,
    canais: { whatsapp: ligado(v.whatsapp), instagram: ligado(v.instagram) },
    apiKey: v.apiKey || null,
    modelo: MODELOS.includes(v.modelo) ? v.modelo : 'claude-opus-5-5',
    esforco: ESFORCOS.includes(v.esforco) ? v.esforco : 'low',
    instrucoes: v.instrucoes || INSTRUCOES_PADRAO_AGENTE,
    limite: Math.min(Math.max(Number(v.limiteAutomatico) || 6, 1), 50),
    palavras: listaDePalavras(v.palavrasHumano),
    somenteForaDoHorario: ligado(v.somenteForaDoHorario),
    horarioInicio: v.horarioInicio || '18:00',
    horarioFim: v.horarioFim || '23:30',
  };
}

// ------------------------------------------------------------ Ferramentas

const FERRAMENTAS = [
  {
    name: 'ver_cardapio',
    description:
      'Lista os produtos ativos do cardápio com preço, tamanhos e descrição, e os adicionais. ' +
      'Use sempre que o cliente perguntar por sabor, preço, tamanho, bebida ou adicional.',
    input_schema: {
      type: 'object',
      properties: {
        categoria: { type: 'string', description: 'Categoria (ex.: "Pizza", "Bebidas") ou "todas".' },
      },
      required: ['categoria'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'status_do_pedido',
    description:
      'Mostra a situação de um pedido. Com o código (ex.: PL-AB12CD) busca esse pedido; com código vazio, ' +
      'busca os últimos pedidos feitos com o telefone deste WhatsApp.',
    input_schema: {
      type: 'object',
      properties: { codigo: { type: 'string', description: 'Código do pedido, ou "" se o cliente não informou.' } },
      required: ['codigo'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'loja_aberta_agora',
    description: 'Diz se a loja está recebendo pedidos neste momento (o dono pode fechar fora do horário).',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    strict: true,
  },
  {
    name: 'transferir_para_humano',
    description:
      'Passa a conversa para um atendente da equipe. Use para reclamação, pedido atrasado ou errado, troca, reembolso, ' +
      'cancelamento, negociação de preço ou quando você não tiver a informação. Depois de chamar, não escreva mais nada.',
    input_schema: {
      type: 'object',
      properties: { motivo: { type: 'string', description: 'Motivo em uma frase, para o atendente.' } },
      required: ['motivo'],
      additionalProperties: false,
    },
    strict: true,
  },
];

function lerJson(valor) {
  if (!valor) return null;
  if (typeof valor === 'object') return valor;
  try {
    return JSON.parse(valor);
  } catch {
    return null;
  }
}

async function verCardapio(entrada) {
  const categoria = String(entrada?.categoria || '').trim();
  const [itens, adicionais] = await Promise.all([db.getMenuItems(), db.getExtras({ activeOnly: true })]);
  const filtro = categoria && categoria.toLowerCase() !== 'todas' ? categoria.toLowerCase() : null;
  const escolhidos = itens.filter((item) => !filtro || String(item.category).toLowerCase().includes(filtro.replace(/s$/, '')));
  return {
    categorias: [...new Set(itens.map((item) => item.category))],
    produtos: (escolhidos.length ? escolhidos : itens).slice(0, 80).map((item) => {
      const tamanhos = lerJson(item.size_prices);
      return {
        nome: item.name,
        categoria: item.category,
        preco: Number(item.price),
        ...(tamanhos && typeof tamanhos === 'object' && Object.keys(tamanhos).length ? { precoPorTamanho: tamanhos } : {}),
        descricao: item.description ? String(item.description).slice(0, 300) : null,
        aceitaAdicionais: Number(item.allow_extras ?? 1) !== 0,
      };
    }),
    adicionais: adicionais.slice(0, 40).map((extra) => ({ nome: extra.name, preco: Number(extra.price), categoria: extra.category || null })),
    observacao: 'Preços em reais. O valor final (com entrega) aparece no site ao fechar o pedido.',
  };
}

const resumoDoPedido = (order) => ({
  codigo: order.order_code,
  situacao: whatsapp.STATUS_LABELS[order.status] || order.status,
  total: Number(order.total_value ?? order.total ?? 0),
  feitoEm: order.created_at,
  entrega: order.delivery_mode || null,
});

async function statusDoPedido(entrada, { conversa, variantesDoTelefone }) {
  const codigo = String(entrada?.codigo || '').trim().toUpperCase();
  if (codigo) {
    if (!/^[A-Z]{1,5}-[A-Z0-9]{4,10}$/.test(codigo)) return { erro: 'Código em formato inválido. Ele aparece na tela do pedido, como PL-AB12CD.' };
    const order = await db.getOrderByCode(codigo);
    return order ? { pedido: resumoDoPedido(order) } : { erro: `Nenhum pedido com o código ${codigo}.` };
  }
  if (canalDa(conversa) !== 'whatsapp') return { erro: 'No Instagram não há telefone: peça o código do pedido.' };
  const vistos = new Map();
  for (const phone of variantesDoTelefone(conversa.wa_id)) {
    for (const order of await db.getOrdersByPhoneOrName({ phone })) vistos.set(order.id, order);
  }
  const pedidos = [...vistos.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3);
  return pedidos.length ? { pedidos: pedidos.map(resumoDoPedido) } : { erro: 'Nenhum pedido com o telefone deste WhatsApp. Peça o código do pedido.' };
}

async function lojaAbertaAgora() {
  const settings = await db.getStoreSettings();
  return { aberta: settings ? Boolean(Number(settings.is_open)) : true };
}

async function executarFerramenta(nome, entrada, ctx) {
  if (nome === 'ver_cardapio') return verCardapio(entrada);
  if (nome === 'status_do_pedido') return statusDoPedido(entrada, ctx);
  if (nome === 'loja_aberta_agora') return lojaAbertaAgora();
  return { erro: `Ferramenta desconhecida: ${nome}` };
}

// -------------------------------------------------------------- Contexto

async function dadosDaLoja(baseUrl) {
  const [settings, horarios] = await Promise.all([db.getStoreSettings(), db.getStoreHours()]);
  return {
    nome: settings?.company_name || 'PL Pizza',
    endereco: settings?.address || null,
    cidade: settings?.city || null,
    site: baseUrl || null,
    deliveryFee: settings?.delivery_fee,
    deliveryRule: settings?.delivery_rule,
    freeDeliveryMin: settings?.free_delivery_min,
    horarios,
  };
}

// Fatos do sistema (hora e canal) vao no prompt de sistema; o nome do
// cliente vem do perfil dele no WhatsApp/Instagram, entao fica fora do
// sistema: entra na conversa, marcado como dado (contextoDoCliente).
function contextoDaConversa(conversa, agora = new Date()) {
  const dia = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: FUSO }).format(agora);
  return [`Agora: ${dia} (horário de Recife).`, `Canal: ${canalDa(conversa) === 'instagram' ? 'Instagram Direct' : 'WhatsApp'}.`].join('\n');
}

/** Junta o nome do perfil do cliente (dado, nao instrucao) a primeira mensagem dele. */
function comContextoDoCliente(mensagens, conversa) {
  const nome = String(conversa?.name || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 80);
  if (!nome || !mensagens.length || mensagens[0].role !== 'user') return mensagens;
  const [primeira, ...resto] = mensagens;
  const conteudo = typeof primeira.content === 'string' ? [{ type: 'text', text: primeira.content }] : primeira.content;
  return [{ role: 'user', content: [{ type: 'text', text: `<perfil_do_cliente>Nome no perfil: ${nome}</perfil_do_cliente>` }, ...conteudo] }, ...resto];
}

// ------------------------------------------------------- Chamada ao modelo

function erroClaro(mensagem, statusCode = 502) {
  const error = new Error(mensagem);
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

function traduzirErro(error) {
  if (error?.expose) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return erroClaro('A chave da Anthropic foi recusada. Confira em Configurações > Agente de atendimento.');
  }
  if (error instanceof Anthropic.RateLimitError) return erroClaro('Limite de uso da Anthropic atingido. Tente de novo em instantes.', 429);
  if (error instanceof Anthropic.BadRequestError) return erroClaro(`A Anthropic recusou o pedido: ${String(error.message).slice(0, 200)}`);
  if (error instanceof Anthropic.APIConnectionError) return erroClaro('Sem conexão com a Anthropic.');
  if (error instanceof Anthropic.APIError) return erroClaro(`A Anthropic respondeu ${error.status || 'com erro'}.`);
  return erroClaro('O agente não conseguiu responder.', 500);
}

// Os testes de ponta a ponta trocam a Anthropic por um cliente falso.
let clienteDeTeste = null;
function usarClienteDeTeste(cliente) {
  if (!require('../../config').isTestRun) throw new Error('So nos testes.');
  clienteDeTeste = cliente;
}

function clienteAnthropic(cfg) {
  if (clienteDeTeste) return clienteDeTeste;
  if (!cfg.apiKey) throw erroClaro('Cole a chave da Anthropic em Configurações > Agente de atendimento.', 503);
  return new Anthropic({ apiKey: cfg.apiKey, maxRetries: 2, timeout: 60_000 });
}

/**
 * Loop de ferramentas. A resposta do modelo volta inteira para o historico
 * (inclusive blocos de raciocinio), como a API exige entre voltas.
 * Retorna { resultado: 'respondeu'|'transferiu'|'recusou'|'erro', texto, motivo, ferramentas, tokens }.
 */
async function executar({ cfg, mensagens, loja, conversa, client, variantesDoTelefone, agora }) {
  const cliente = client || clienteAnthropic(cfg);
  const sistema = [
    // Parte estavel (instrucoes + dados da loja) primeiro, com cache; o que
    // muda por conversa (hora, canal, cliente) depois do ponto de cache.
    { type: 'text', text: montarSistema(cfg.instrucoes, loja), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: contextoDaConversa(conversa, agora) },
  ];
  const historico = comContextoDoCliente([...mensagens], conversa);
  const execucao = { resultado: 'erro', texto: null, motivo: null, ferramentas: [], tokens: { entrada: 0, saida: 0 } };
  // O Haiku nao tem fallback no servidor; nos demais, uma recusa por engano
  // dos classificadores e refeita por outro modelo dentro da mesma chamada.
  const comFallback = !cfg.modelo.startsWith('claude-haiku');

  for (let volta = 0; volta < MAX_VOLTAS; volta += 1) {
    let resposta;
    try {
      resposta = await cliente.beta.messages.create({
        model: cfg.modelo,
        max_tokens: 16000,
        system: sistema,
        tools: FERRAMENTAS,
        messages: historico,
        output_config: { effort: cfg.esforco },
        ...(comFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      });
    } catch (error) {
      throw traduzirErro(error);
    }
    execucao.tokens.entrada += Number(resposta.usage?.input_tokens || 0);
    execucao.tokens.saida += Number(resposta.usage?.output_tokens || 0);

    if (resposta.stop_reason === 'refusal') return { ...execucao, resultado: 'recusou', motivo: 'O modelo recusou responder.' };
    if (resposta.stop_reason === 'max_tokens') return { ...execucao, resultado: 'erro', motivo: 'Resposta cortada por tamanho.' };

    historico.push({ role: 'assistant', content: resposta.content });
    if (resposta.stop_reason === 'pause_turn') continue;

    const chamadas = (resposta.content || []).filter((bloco) => bloco.type === 'tool_use');
    if (resposta.stop_reason !== 'tool_use' || !chamadas.length) {
      const texto = (resposta.content || [])
        .filter((bloco) => bloco.type === 'text')
        .map((bloco) => bloco.text)
        .join('\n')
        .trim();
      return texto ? { ...execucao, resultado: 'respondeu', texto } : { ...execucao, resultado: 'erro', motivo: 'O modelo não devolveu texto.' };
    }

    const transferencia = chamadas.find((chamada) => chamada.name === 'transferir_para_humano');
    if (transferencia) {
      const motivo = String(transferencia.input?.motivo || 'sem motivo').slice(0, 300);
      execucao.ferramentas.push({ nome: transferencia.name, entrada: transferencia.input, saida: null });
      return { ...execucao, resultado: 'transferiu', motivo };
    }

    // Todos os resultados numa mensagem so, na ordem das chamadas.
    const resultados = [];
    for (const chamada of chamadas) {
      let saida;
      let erro = false;
      try {
        saida = await executarFerramenta(chamada.name, chamada.input, { conversa, variantesDoTelefone });
      } catch (error) {
        erro = true;
        saida = { erro: `Falha ao consultar: ${String(error.message).slice(0, 200)}` };
      }
      execucao.ferramentas.push({ nome: chamada.name, entrada: chamada.input, saida });
      resultados.push({ type: 'tool_result', tool_use_id: chamada.id, content: JSON.stringify(saida), ...(erro ? { is_error: true } : {}) });
    }
    historico.push({ role: 'user', content: resultados });
  }
  return { ...execucao, resultado: 'erro', motivo: 'O agente usou ferramentas demais sem responder.' };
}

// ------------------------------------------------------------- Uso no painel

async function prepararConversa(conversaId) {
  const conversa = await db.getConversationById(conversaId);
  if (!conversa) throw erroClaro('Conversa não encontrada.', 404);
  const historico = await db.listChatMessages(conversaId, { limit: 80 });
  return { conversa, historico, mensagens: montarMensagens(historico) };
}

/** Botao "Sugerir resposta": devolve o texto para o atendente revisar. Nada e enviado. */
async function sugerir(conversaId, { env = process.env, baseUrl = '', client, variantesDoTelefone, req = null } = {}) {
  const cfg = configAgente(env);
  if (cfg.modo === 'desligado') throw erroClaro('Ligue o agente em Configurações > Agente de atendimento (modo "Sugerir respostas").', 400);
  const { conversa, mensagens } = await prepararConversa(conversaId);
  if (!mensagens.length) throw erroClaro('Ainda não há mensagem do cliente para responder.', 400);
  const loja = await dadosDaLoja(baseUrl);
  const execucao = await executar({ cfg, mensagens, loja, conversa, client, variantesDoTelefone });
  await registrar(req, execucao.resultado === 'erro' ? 'AGENTE_ERRO' : 'AGENTE_SUGERIU', {
    entityType: 'conversa',
    entityId: conversa.id,
    summary: execucao.resultado === 'transferiu' ? `Sugere passar para um atendente: ${execucao.motivo}` : execucao.motivo || `Sugestão para ${conversa.name || 'cliente'}`,
    metadata: { modelo: cfg.modelo, tokens: execucao.tokens, ferramentas: execucao.ferramentas.map((f) => f.nome) },
  });
  return execucao;
}

/**
 * Chamado depois que uma mensagem do cliente e gravada. Decide se responde
 * sozinho e responde. Nunca lanca erro (roda depois do 200 do webhook).
 * Retorna o que aconteceu, para os testes e o log.
 */
async function aoReceberMensagem(conversaId, { env = process.env, baseUrl = '', client, variantesDoTelefone, esperaMs = ESPERA_MS, agora } = {}) {
  try {
    const cfg = configAgente(env);
    if (cfg.modo !== 'automatico') return { acao: 'ignorou', motivo: 'modo' };
    if (esperaMs > 0) await new Promise((resolve) => setTimeout(resolve, esperaMs));

    const { conversa, historico, mensagens } = await prepararConversa(conversaId);
    const canal = canalDa(conversa);
    if (!cfg.canais[canal]) return { acao: 'ignorou', motivo: 'canal' };
    if (Number(conversa.agent_paused)) return { acao: 'ignorou', motivo: 'pausado' };
    if (Number(conversa.agent_auto_count || 0) >= cfg.limite) return { acao: 'ignorou', motivo: 'limite' };
    if (cfg.somenteForaDoHorario && dentroDoHorario(agora || new Date(), cfg.horarioInicio, cfg.horarioFim)) {
      return { acao: 'ignorou', motivo: 'horario' };
    }
    const ultima = historico[historico.length - 1];
    if (!ultima || ultima.direction !== 'entrada') return { acao: 'ignorou', motivo: 'ja respondida' };
    if (!cfg.apiKey) return { acao: 'ignorou', motivo: 'sem chave' };

    // Palavra de transferencia: nem chama o modelo.
    const palavra = pedeHumano(ultima.body, cfg.palavras);
    let execucao;
    if (palavra) {
      execucao = { resultado: 'transferiu', motivo: `Cliente escreveu "${palavra}".`, tokens: { entrada: 0, saida: 0 }, ferramentas: [] };
    } else {
      const loja = await dadosDaLoja(baseUrl);
      execucao = await executar({ cfg, mensagens, loja, conversa, client, variantesDoTelefone, agora });
    }

    const resumoBase = `${conversa.name || 'Cliente'} (${canal === 'instagram' ? 'Instagram' : `final ${String(conversa.wa_id).slice(-4)}`})`;
    const metadata = { modelo: cfg.modelo, tokens: execucao.tokens, ferramentas: execucao.ferramentas.map((f) => f.nome) };

    if (execucao.resultado === 'respondeu') {
      await enviarNaConversa(conversa, execucao.texto, { autor: AUTOR, env });
      await db.setConversationAgent(conversa.id, { autoCount: Number(conversa.agent_auto_count || 0) + 1 });
      await registrar(null, 'AGENTE_RESPONDEU', { entityType: 'conversa', entityId: conversa.id, summary: resumoBase, metadata, actorName: AUTOR });
      return { acao: 'respondeu', texto: execucao.texto };
    }
    if (execucao.resultado === 'transferiu') {
      await db.setConversationAgent(conversa.id, { paused: true });
      try {
        await enviarNaConversa(conversa, MENSAGEM_DE_TRANSFERENCIA, { autor: AUTOR, env });
      } catch {
        // A transferencia vale mesmo que o aviso ao cliente falhe.
      }
      await registrar(null, 'AGENTE_TRANSFERIU', { entityType: 'conversa', entityId: conversa.id, summary: `${resumoBase}: ${execucao.motivo}`, metadata, actorName: AUTOR });
      return { acao: 'transferiu', motivo: execucao.motivo };
    }
    await registrar(null, 'AGENTE_ERRO', { entityType: 'conversa', entityId: conversa.id, summary: `${resumoBase}: ${execucao.motivo}`, metadata, actorName: AUTOR });
    return { acao: 'erro', motivo: execucao.motivo };
  } catch (error) {
    const motivo = String(error.message || error).replace(/[\r\n]/g, ' ').slice(0, 300);
    await registrar(null, 'AGENTE_ERRO', { entityType: 'conversa', entityId: conversaId, summary: motivo, actorName: AUTOR });
    return { acao: 'erro', motivo };
  }
}

/** Teste em Configuracoes: uma pergunta solta, sem conversa e sem enviar nada. */
async function testar(pergunta, { env = process.env, baseUrl = '', client } = {}) {
  const cfg = configAgente(env);
  const loja = await dadosDaLoja(baseUrl);
  const conversa = { id: 0, wa_id: '', channel: 'whatsapp', name: 'Cliente de teste' };
  return executar({ cfg, mensagens: [{ role: 'user', content: String(pergunta) }], loja, conversa, client, variantesDoTelefone: () => [] });
}

module.exports = {
  AUTOR,
  testar,
  usarClienteDeTeste,
  FERRAMENTAS,
  MENSAGEM_DE_TRANSFERENCIA,
  configAgente,
  executar,
  executarFerramenta,
  sugerir,
  aoReceberMensagem,
};
