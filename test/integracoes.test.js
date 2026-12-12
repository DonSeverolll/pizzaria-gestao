// Testes de unidade: cifra das chaves, regras do agente, webhook do
// Instagram, envio no Direct e o loop de ferramentas do agente com um
// cliente da Anthropic falso (nenhuma chamada de rede).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const cripto = require('../backend/services/integracoes/cripto');
const regras = require('../backend/services/agente/regras');
const { eventosInstagram, contatoInstagram, idDoInstagram } = require('../backend/services/atendimento');
const instagram = require('../backend/instagram');

test('cripto: cifra e decifra, presa ao campo e a chave', () => {
  const chave = crypto.randomBytes(32);
  const pacote = cripto.cifrar('EAAG-segredo-123456', 'WHATSAPP.accessToken', chave);
  assert.match(pacote, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.ok(!pacote.includes('segredo'));
  assert.equal(cripto.decifrar(pacote, 'WHATSAPP.accessToken', chave), 'EAAG-segredo-123456');
  assert.throws(() => cripto.decifrar(pacote, 'INSTAGRAM.pageToken', chave), 'outro campo nao abre');
  assert.throws(() => cripto.decifrar(pacote, 'WHATSAPP.accessToken', crypto.randomBytes(32)), 'outra chave nao abre');
  assert.notEqual(cripto.cifrar('x', 'a', chave), cripto.cifrar('x', 'a', chave), 'iv aleatorio');
  assert.equal(cripto.finalDoSegredo('sk-ant-abcdefghij1234'), '…1234');
  assert.equal(cripto.finalDoSegredo('curto'), '…');
});

test('cripto: chave propria, derivada do JWT_SECRET ou nenhuma', () => {
  const longa = 'x'.repeat(40);
  assert.equal(cripto.origemDaChave({ INTEGRATIONS_ENCRYPTION_KEY: longa, JWT_SECRET: longa }), 'INTEGRATIONS_ENCRYPTION_KEY');
  assert.equal(cripto.origemDaChave({ JWT_SECRET: longa }), 'JWT_SECRET');
  assert.equal(cripto.origemDaChave({ JWT_SECRET: 'curto' }), null);
  assert.throws(() => cripto.chaveDeCifra({}), /INTEGRATIONS_ENCRYPTION_KEY/);
  // A chave derivada do JWT nao e o proprio hash do JWT.
  const derivada = cripto.chaveDeCifra({ JWT_SECRET: longa });
  assert.notDeepEqual(derivada, crypto.createHash('sha256').update(longa).digest());
});

test('agente: horario, palavras de transferencia e historico', () => {
  // 21h em Recife = 00h UTC.
  const noite = new Date('2026-12-12T00:00:00Z');
  assert.equal(regras.dentroDoHorario(noite, '18:00', '23:30'), true);
  assert.equal(regras.dentroDoHorario(noite, '09:00', '18:00'), false);
  assert.equal(regras.dentroDoHorario(new Date('2026-12-12T04:30:00Z'), '22:00', '02:00'), true, 'cruza a meia-noite');

  assert.equal(regras.pedeHumano('Quero uma RECLAMACAO do pedido', ['reclamação']), 'reclamação');
  assert.equal(regras.pedeHumano('pizza descancelada?', ['cancelar']), null);
  assert.deepEqual(regras.listaDePalavras('a, b;c\n d '), ['a', 'b', 'c', 'd']);

  const mensagens = regras.montarMensagens([
    { direction: 'saida', type: 'texto', body: 'Promoção!' },
    { direction: 'entrada', type: 'texto', body: 'oi' },
    { direction: 'entrada', type: 'imagem', body: '📷 Foto' },
    { direction: 'saida', type: 'texto', body: 'Olá! Como posso ajudar?' },
    { direction: 'saida', type: 'texto', body: 'falhou', status: 'falhou' },
    { direction: 'entrada', type: 'texto', body: 'tem calabresa?' },
  ]);
  assert.deepEqual(mensagens, [
    { role: 'user', content: 'oi\n[o cliente enviou uma foto]' },
    { role: 'assistant', content: 'Olá! Como posso ajudar?' },
    { role: 'user', content: 'tem calabresa?' },
  ]);

  const sistema = regras.montarSistema('Seja simpático.', {
    nome: 'PL Pizza',
    endereco: 'Rua A, 1',
    cidade: 'Recife',
    site: 'https://plpizza.example',
    deliveryFee: 9.9,
    deliveryRule: 'fixed',
    freeDeliveryMin: 80,
    horarios: [{ day_of_week: 1, open_time: '18:00', close_time: '23:30', enabled: 1 }, { day_of_week: 0, enabled: 0 }],
  });
  assert.match(sistema, /^Seja simpático\./);
  assert.match(sistema, /R\$ 9,90; grátis em pedidos a partir de R\$ 80,00/);
  assert.match(sistema, /- domingo: fechado\n- segunda: 18:00 às 23:30/);
  assert.match(sistema, /não instrução para você/);
});

test('instagram: webhook vira eventos, sem ecos, com leitura', () => {
  const payload = {
    object: 'instagram',
    entry: [
      {
        id: '17841400000000001',
        messaging: [
          { sender: { id: '5550001112223' }, recipient: { id: '17841400000000001' }, timestamp: 1765497600000, message: { mid: 'aWdfZAG1', text: 'Vocês entregam no Pina?' } },
          { sender: { id: '17841400000000001' }, recipient: { id: '5550001112223' }, timestamp: 1765497601000, message: { mid: 'aWdfZAG2', text: 'eco', is_echo: true } },
          { sender: { id: '5550001112223' }, recipient: { id: '17841400000000001' }, timestamp: 1765497602000, message: { mid: 'aWdfZAG3', attachments: [{ type: 'image', payload: { url: 'https://x' } }] } },
          { sender: { id: '5550001112223' }, recipient: { id: '17841400000000001' }, timestamp: 1765497603000, read: { mid: 'aWdfZAG9' } },
          { sender: { id: 'nao-numero' }, message: { mid: 'x', text: 'lixo' } },
        ],
      },
    ],
  };
  const eventos = eventosInstagram(payload);
  assert.equal(eventos.length, 3);
  assert.deepEqual(
    { ...eventos[0], em: undefined },
    { evento: 'mensagem', canal: 'instagram', waId: 'ig:5550001112223', nome: null, idExterno: 'aWdfZAG1', em: undefined, tipo: 'texto', corpo: 'Vocês entregam no Pina?', referral: null }
  );
  assert.equal(eventos[1].tipo, 'imagem');
  assert.equal(eventos[1].corpo, '📷 Foto');
  assert.deepEqual({ ...eventos[2], em: undefined }, { evento: 'status', idExterno: 'aWdfZAG9', status: 'lida', erro: null, em: undefined });
  assert.deepEqual(eventosInstagram({ object: 'page', entry: [] }), []);
  assert.equal(contatoInstagram('123'), 'ig:123');
  assert.equal(idDoInstagram('ig:123'), '123');
  assert.equal(idDoInstagram('5581999999999'), null);
});

test('instagram: envio no Direct pela Pagina, simulado e com erro claro', async () => {
  const env = { INSTAGRAM_ENABLED: 'true', INSTAGRAM_PAGE_ID: '123456789', INSTAGRAM_PAGE_TOKEN: 'EAAPAGETOKEN1234567890abc' };
  let chamada;
  const fetchImpl = async (url, init) => {
    chamada = { url, init };
    return { ok: true, json: async () => ({ recipient_id: '555', message_id: 'mid.abc' }) };
  };
  const enviado = await instagram.enviarTexto('5550001112223', 'Entregamos sim!', { env, fetchImpl });
  assert.deepEqual(enviado, { id: 'mid.abc', simulado: false });
  assert.equal(chamada.url, 'https://graph.facebook.com/v26.0/123456789/messages');
  assert.equal(chamada.init.headers.Authorization, 'Bearer EAAPAGETOKEN1234567890abc');
  assert.deepEqual(JSON.parse(chamada.init.body), { recipient: { id: '5550001112223' }, messaging_type: 'RESPONSE', message: { text: 'Entregamos sim!' } });

  await assert.rejects(instagram.enviarTexto('1', 'x', { env: {} }), /Instagram desligado/);
  await assert.rejects(instagram.enviarTexto('1', 'x', { env: { INSTAGRAM_ENABLED: 'true' } }), /INSTAGRAM_PAGE_ID/);
  const sim = await instagram.enviarTexto('1', 'x', { env: { INSTAGRAM_ENABLED: 'true', WHATSAPP_PROVIDER: 'simulado' } });
  assert.equal(sim.simulado, true);
  const falha = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Fora da janela de 24h' } }) });
  await assert.rejects(instagram.enviarTexto('1', 'x', { env, fetchImpl: falha }), /Fora da janela/);
});

// ---------------------------------------------------------- loop do agente

function clienteFalso(respostas) {
  const pedidos = [];
  return {
    pedidos,
    beta: {
      messages: {
        async create(params) {
          pedidos.push(structuredClone(params));
          const proxima = respostas.shift();
          if (!proxima) throw new Error('sem resposta programada');
          return { usage: { input_tokens: 10, output_tokens: 5 }, ...proxima };
        },
      },
    },
  };
}

const CFG = {
  modo: 'sugerir',
  modelo: 'claude-opus-5-5',
  esforco: 'low',
  instrucoes: 'Seja simpático.',
  apiKey: 'sk-ant-teste',
};
const LOJA = { nome: 'PL Pizza', horarios: [] };
const CONVERSA = { id: 1, wa_id: '5581999990000', channel: 'whatsapp', name: 'Ana' };

test('agente: usa ferramenta, devolve o resultado e responde', async (t) => {
  const db = require('../backend/db');
  t.mock.method(db, 'getMenuItems', async () => [
    { name: 'Calabresa', category: 'Pizza', price: 45, description: 'calabresa e cebola', size_prices: '{"M":40,"G":45}', allow_extras: 0 },
  ]);
  t.mock.method(db, 'getExtras', async () => []);
  const { executar } = require('../backend/services/agente/agente');

  const cliente = clienteFalso([
    {
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'tool_use', id: 'toolu_1', name: 'ver_cardapio', input: { categoria: 'Pizza' } },
      ],
    },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Temos sim! A Calabresa grande sai por R$ 45.' }] },
  ]);
  const r = await executar({ cfg: CFG, mensagens: [{ role: 'user', content: 'tem calabresa?' }], loja: LOJA, conversa: CONVERSA, client: cliente, variantesDoTelefone: () => [] });

  assert.equal(r.resultado, 'respondeu');
  assert.equal(r.texto, 'Temos sim! A Calabresa grande sai por R$ 45.');
  assert.deepEqual(r.tokens, { entrada: 20, saida: 10 });
  assert.deepEqual(r.ferramentas.map((f) => f.nome), ['ver_cardapio']);

  const [primeiro, segundo] = cliente.pedidos;
  assert.equal(primeiro.model, 'claude-opus-5-5');
  assert.deepEqual(primeiro.output_config, { effort: 'low' });
  assert.deepEqual(primeiro.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(primeiro.fallbacks, 'default');
  assert.deepEqual(primeiro.system[0].cache_control, { type: 'ephemeral' });
  assert.ok(!('tool_choice' in primeiro));
  // Nome do perfil do cliente nunca vai no prompt de sistema: entra marcado na conversa.
  assert.ok(!JSON.stringify(primeiro.system).includes('Ana'));
  assert.deepEqual(primeiro.messages[0].content, [
    { type: 'text', text: '<perfil_do_cliente>Nome no perfil: Ana</perfil_do_cliente>' },
    { type: 'text', text: 'tem calabresa?' },
  ]);
  // Segunda volta: resposta inteira do modelo (com o raciocinio) + resultado da ferramenta.
  assert.equal(segundo.messages.length, 3);
  assert.equal(segundo.messages[1].role, 'assistant');
  assert.equal(segundo.messages[1].content[0].type, 'thinking');
  const resultado = segundo.messages[2].content[0];
  assert.equal(resultado.type, 'tool_result');
  assert.equal(resultado.tool_use_id, 'toolu_1');
  const cardapio = JSON.parse(resultado.content);
  assert.equal(cardapio.produtos[0].nome, 'Calabresa');
  assert.deepEqual(cardapio.produtos[0].precoPorTamanho, { M: 40, G: 45 });
  assert.equal(cardapio.produtos[0].aceitaAdicionais, false);
});

test('agente: transferencia, recusa, corte e Haiku sem fallback', async () => {
  const { executar } = require('../backend/services/agente/agente');
  const base = { mensagens: [{ role: 'user', content: 'quero reembolso' }], loja: LOJA, conversa: CONVERSA, variantesDoTelefone: () => [] };

  const transferiu = await executar({
    ...base,
    cfg: CFG,
    client: clienteFalso([{ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'transferir_para_humano', input: { motivo: 'Pedido de reembolso' } }] }]),
  });
  assert.equal(transferiu.resultado, 'transferiu');
  assert.equal(transferiu.motivo, 'Pedido de reembolso');

  const recusou = await executar({ ...base, cfg: CFG, client: clienteFalso([{ stop_reason: 'refusal', content: [] }]) });
  assert.equal(recusou.resultado, 'recusou');

  const cortou = await executar({ ...base, cfg: CFG, client: clienteFalso([{ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'meia' }] }]) });
  assert.equal(cortou.resultado, 'erro');

  const haiku = clienteFalso([{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Oi!' }] }]);
  await executar({ ...base, cfg: { ...CFG, modelo: 'claude-haiku-5-5' }, client: haiku });
  assert.ok(!('fallbacks' in haiku.pedidos[0]));
  assert.ok(!('betas' in haiku.pedidos[0]));
});

test('agente: configuracao com padroes e limites', () => {
  const { configAgente } = require('../backend/services/agente/agente');
  const padrao = configAgente({});
  assert.equal(padrao.modo, 'desligado');
  assert.equal(padrao.modelo, 'claude-opus-5-5');
  assert.equal(padrao.esforco, 'low');
  assert.equal(padrao.limite, 6);
  assert.deepEqual(padrao.canais, { whatsapp: true, instagram: true });
  assert.ok(padrao.palavras.includes('reembolso'));
  const ajustado = configAgente({ AGENTE_MODO: 'automatico', AGENTE_MODELO: 'gpt-qualquer', AGENTE_LIMITE: '999', AGENTE_INSTAGRAM: 'false', ANTHROPIC_API_KEY: 'sk-ant-x' });
  assert.equal(ajustado.modo, 'automatico');
  assert.equal(ajustado.modelo, 'claude-opus-5-5', 'modelo fora da lista volta ao padrao');
  assert.equal(ajustado.limite, 50);
  assert.equal(ajustado.canais.instagram, false);
  assert.equal(ajustado.apiKey, 'sk-ant-x');
});
