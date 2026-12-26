// Catálogo único das operações da API. Cada operação vira uma rota REST
// (routes/v1.js) e uma ferramenta do MCP (mcp.js), com o mesmo nome, a mesma
// descrição, os mesmos campos e a mesma permissão. Mudou aqui, mudou nos dois.
//
// Campos de cada operação:
//   nome       nome da ferramenta no MCP (snake_case)
//   metodo     GET | POST | PATCH | PUT | DELETE
//   caminho    rota REST, relativa a /api/v1 (":id" vem do caminho)
//   permissao  'ler' | 'escrever' | 'excluir'
//   modulo     módulo da permissão de exclusão
//   campos     esquema (JSON Schema simples) do que a operação aceita
//   ler(m, st, a)        leitura: devolve o resultado
//   escrever(m, st, a)   escrita: roda a regra (síncrona, sem await)
//   resposta(r, a)       escrita: monta a resposta depois de gravar

const { ErroRegra, consultar, executar, carregar } = require('./nucleo');
const { publico, registrarUso } = require('./tokens');

const ROTULO_MODULO = {
  lancamentos: 'Lançamentos', reservas: 'Reservas', provisoes: 'Provisionamento',
  projetos: 'Projetos', categorias: 'Categorias',
};

/* ---------- esquemas ---------- */
const valor = { type: 'number', exclusiveMinimum: 0, maximum: 1e9, description: 'Valor em reais, ex.: 150.5' };
const data = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Data AAAA-MM-DD (vazio = hoje)' };
const ciclo = { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'Ciclo financeiro AAAA-MM' };
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' };
const cor = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Cor em hex, ex.: #15803d' };
const texto = (max, description) => ({ type: 'string', maxLength: max, ...(description ? { description } : {}) });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const comId = (properties = {}, required = []) => obj({ id, ...properties }, ['id', ...required]);

/* ---------- conferências ---------- */
const recusar = (msg, status = 400) => { throw new ErroRegra(msg, status); };
const achar = (lista, valorId, rotulo) => (lista || []).find(x => x.id === valorId) || recusar(`${rotulo} não encontrado(a).`, 404);
const centavos = v => Math.round(v * 100) / 100;
// Data local (fuso do servidor = Brasília) no formato que as regras esperam.
const diaLocal = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function categoriaValida(st, categoriaId, tipo, { deProjeto = false } = {}) {
  if (!categoriaId) return undefined;
  const c = achar(st.categories, categoriaId, 'Categoria');
  if (c.type !== tipo) recusar(`A categoria "${c.name}" é de ${c.type === 'ENTRY' ? 'entrada' : 'saída'}.`);
  if (c.escopo === 'PROJETO' && !deProjeto) recusar(`"${c.name}" é uma categoria de projeto.`);
  return c.id;
}

/* ---------- saídas ---------- */
const NOME_TIPO = {
  ENTRY: 'entrada', EXPENSE: 'saida', ALLOCATION: 'guardar', RESERVE_RESCUE: 'resgate',
  PROJ_APORTE: 'aporte_projeto', PROJ_RETORNO: 'retorno_projeto', PROJ_SAIDA: 'saida_projeto', PROJ_RETIRADA: 'retirada_projeto',
};

function lancamento(t, st) {
  const cat = t.categoryId && st.categories.find(c => c.id === t.categoryId);
  return {
    id: t.id, tipo: NOME_TIPO[t.type] || t.type, valor: t.amount, data: t.date,
    descricao: t.description || '',
    ...(cat ? { categoriaId: cat.id, categoria: cat.name } : {}),
    ...(t.toId || t.fromId || t.reservaId ? { reservaId: t.toId || t.fromId || t.reservaId } : {}),
    ...(t.projetoId ? { projetoId: t.projetoId } : {}),
    ...(t.provisaoId ? { provisaoId: t.provisaoId, provisaoCiclo: t.provisaoCiclo } : {}),
    ...(t.historicalAdjustment ? { ajusteHistorico: true } : {}),
  };
}

function reserva(m, r) {
  const g = r.goal?.enabled ? r.goal : null;
  const prog = m.selectors.computeGoalProgress(r);
  return {
    id: r.id, nome: r.name, cor: r.color, saldo: r.currentBalance || 0,
    meta: g ? { valor: g.targetAmount, cicloInicio: g.startCycle, cicloFim: g.endCycle || null, progresso: prog?.pct ?? 0, falta: prog?.remaining ?? 0 } : null,
  };
}

function provisao(m, p) {
  const base = {
    id: p.id, tipo: p.tipo, nome: p.nome, valor: p.valor, dia: p.dia,
    categoriaId: p.categoryId || null, inicio: p.inicio, fim: p.fim || null,
  };
  if (p.tipo !== 'DIVIDA') return base;
  const sit = m.provisoes.situacaoDivida(p);
  return {
    ...base, modo: p.modo,
    ...(p.modo === 'PARCELAS' ? { parcelas: p.parcelas, pagas: sit.pagas } : { saldoInicial: p.saldoInicial, pago: sit.totalPago }),
    falta: sit.restante, quitada: sit.quitada, quitacaoPrevista: m.provisoes.quitacaoPrevista(p) || null,
  };
}

function projeto(m, p) {
  const { custos, ...kpis } = m.projetos.kpisDe(p);
  return {
    id: p.id, nome: p.nome, cor: p.cor, descricao: p.descricao || '', inicio: p.inicio,
    prazo: p.prazo || null, retornoEsperado: p.retornoEsperado || 0, situacao: p.situacao,
    caixa: centavos(p.caixa), encerradoEm: p.encerradoEm, kpis,
  };
}

// Dados completos de um projeto para criar/editar: a regra exige o cadastro inteiro.
function dadosProjeto(a, atual = {}) {
  const prazo = a.prazo !== undefined ? a.prazo : atual.prazo;
  return {
    nome: a.nome ?? atual.nome, cor: a.cor ?? atual.cor, descricao: a.descricao ?? atual.descricao,
    inicio: a.inicio ?? atual.inicio, comPrazo: !!prazo, prazo: prazo || '',
    retornoEsperado: a.retornoEsperado ?? atual.retornoEsperado ?? 0,
  };
}

function dadosProvisao(st, a, atual = {}) {
  const d = {
    tipo: a.tipo ?? atual.tipo, nome: a.nome ?? atual.nome, valor: a.valor ?? atual.valor, dia: a.dia ?? atual.dia,
    categoryId: a.categoriaId !== undefined ? a.categoriaId : atual.categoryId,
    inicio: a.inicio ?? atual.inicio, fim: a.fim !== undefined ? a.fim : atual.fim,
    modo: a.modo ?? atual.modo, parcelas: a.parcelas ?? atual.parcelas,
    pagasAntes: a.pagasAntes ?? atual.pagasAntes, saldoInicial: a.saldoInicial ?? atual.saldoInicial,
  };
  const tipoTx = d.tipo === 'ENTRADA' ? 'ENTRY' : 'EXPENSE';
  d.categoryId = categoriaValida(st, d.categoryId, tipoTx);
  return d;
}

const ok = (r, extra = {}) => ({ ok: true, mensagem: r.mensagem, ...extra });

/* ---------- catálogo ---------- */
const OPERACOES = [
  // Acesso e visão geral
  {
    nome: 'ver_acesso', metodo: 'GET', caminho: '/acesso', permissao: 'ler',
    descricao: 'Mostra o que este acesso pode fazer: só leitura ou escrita, e em quais módulos pode excluir. Consulte antes de tentar excluir algo.',
    campos: obj({}),
  },
  {
    nome: 'ver_resumo', metodo: 'GET', caminho: '/resumo', permissao: 'ler',
    descricao: 'Saldo da conta, total guardado nas reservas, caixa dos projetos e o fluxo (entradas e saídas) do ciclo atual e dos anteriores.',
    campos: obj({}),
    ler: (m, st) => {
      const atual = m.cycle.cicloAtual();
      const meses = m.selectors.buildMonthlyData();
      return {
        conta: centavos(st.account),
        guardado: centavos(m.selectors.totalReserves()),
        caixaProjetos: centavos((st.projetos || []).filter(p => p.situacao === 'ANDAMENTO').reduce((s, p) => s + p.caixa, 0)),
        cicloAtual: atual,
        diaInicioCiclo: st.cycleStartDay,
        provisionamentoDoCiclo: m.provisoes.resumoDoCiclo(),
        ciclos: meses.slice(-12),
      };
    },
  },

  // Categorias
  {
    nome: 'listar_categorias', metodo: 'GET', caminho: '/categorias', permissao: 'ler',
    descricao: 'Lista as categorias. tipo ENTRY é de entrada e EXPENSE de saída; escopo PROJETO só vale dentro dos projetos.',
    campos: obj({}),
    ler: (m, st) => st.categories.map(c => ({ id: c.id, nome: c.name, tipo: c.type, escopo: c.escopo || 'SISTEMA', cor: c.color })),
  },
  {
    nome: 'criar_categoria', metodo: 'POST', caminho: '/categorias', permissao: 'escrever',
    descricao: 'Cria uma categoria de entrada (ENTRY) ou saída (EXPENSE). escopo PROJETO cria uma categoria só dos projetos.',
    campos: obj({ nome: texto(30), tipo: { type: 'string', enum: ['ENTRY', 'EXPENSE'] }, escopo: { type: 'string', enum: ['SISTEMA', 'PROJETO'] } }, ['nome', 'tipo']),
    escrever: (m, st, a) => m.regras.createCategory(a.nome.trim(), a.tipo, a.escopo === 'PROJETO' ? 'PROJETO' : undefined),
    resposta: (r, a) => ok(r, { categoria: r.state.categories.filter(c => c.name === a.nome.trim() && c.type === a.tipo).map(c => ({ id: c.id, nome: c.name }))[0] }),
  },
  {
    nome: 'renomear_categoria', metodo: 'PATCH', caminho: '/categorias/:id', permissao: 'escrever',
    descricao: 'Renomeia uma categoria. Os lançamentos continuam nela.',
    campos: comId({ nome: texto(30) }, ['nome']),
    escrever: (m, st, a) => { achar(st.categories, a.id, 'Categoria'); return m.regras.renameCategory(a.id, a.nome); },
    resposta: r => ok(r),
  },
  {
    nome: 'excluir_categoria', metodo: 'DELETE', caminho: '/categorias/:id', permissao: 'excluir', modulo: 'categorias',
    descricao: 'Exclui uma categoria. Os lançamentos dela ficam sem categoria.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.categories, a.id, 'Categoria'); m.regras.deleteCategory(a.id); },
    resposta: r => ok(r),
  },

  // Lançamentos
  {
    nome: 'listar_lancamentos', metodo: 'GET', caminho: '/lancamentos', permissao: 'ler',
    descricao: 'Lista os lançamentos do mais novo para o mais antigo, com filtros opcionais por ciclo (AAAA-MM), tipo, categoria e texto.',
    campos: obj({
      ciclo,
      tipo: { type: 'string', enum: Object.values(NOME_TIPO) },
      categoriaId: id,
      busca: texto(60, 'Texto na descrição'),
      limite: { type: 'integer', minimum: 1, maximum: 500, description: 'Padrão 50' },
    }),
    ler: (m, st, a) => {
      const busca = a.busca?.toLowerCase();
      return st.transactions
        .filter(t => !a.ciclo || m.cycle.getFinancialCycle(new Date(t.date)) === a.ciclo)
        .filter(t => !a.tipo || NOME_TIPO[t.type] === a.tipo)
        .filter(t => !a.categoriaId || t.categoryId === a.categoriaId)
        .filter(t => !busca || (t.description || '').toLowerCase().includes(busca))
        .sort((x, y) => new Date(y.date) - new Date(x.date))
        .slice(0, a.limite || 50)
        .map(t => lancamento(t, st));
    },
  },
  {
    nome: 'registrar_entrada', metodo: 'POST', caminho: '/lancamentos/entradas', permissao: 'escrever',
    descricao: 'Registra dinheiro que entrou na conta (salário, venda, reembolso).',
    campos: obj({ valor, descricao: texto(80), categoriaId: id, data }, ['valor']),
    escrever: (m, st, a) => m.regras.addEntry(centavos(a.valor), a.descricao, categoriaValida(st, a.categoriaId, 'ENTRY'), a.data || ''),
    resposta: r => ok(r, { lancamento: lancamento(r.state.transactions.at(-1), r.state), conta: centavos(r.state.account) }),
  },
  {
    nome: 'registrar_saida', metodo: 'POST', caminho: '/lancamentos/saidas', permissao: 'escrever',
    descricao: 'Registra um gasto que saiu da conta. Recusa se a conta não tiver saldo.',
    campos: obj({ valor, descricao: texto(80), categoriaId: id, data }, ['valor']),
    escrever: (m, st, a) => m.regras.addExpense(centavos(a.valor), a.descricao, categoriaValida(st, a.categoriaId, 'EXPENSE'), a.data || ''),
    resposta: r => ok(r, { lancamento: lancamento(r.state.transactions.at(-1), r.state), conta: centavos(r.state.account) }),
  },
  {
    nome: 'editar_lancamento', metodo: 'PATCH', caminho: '/lancamentos/:id', permissao: 'escrever',
    descricao: 'Muda valor, descrição, categoria ou data de um lançamento. O saldo é ajustado pela diferença.',
    campos: comId({ valor, descricao: texto(80), categoriaId: { ...id, description: 'Vazio tira a categoria' }, data }),
    escrever: (m, st, a) => {
      const t = achar(st.transactions, a.id, 'Lançamento');
      const lado = t.type === 'ENTRY' || t.type === 'PROJ_RETORNO' ? 'ENTRY' : 'EXPENSE';
      const cat = a.categoriaId !== undefined
        ? categoriaValida(st, a.categoriaId, lado, { deProjeto: !!t.projetoId })
        : t.categoryId;
      return m.regras.updateTransaction(
        t.id, a.valor !== undefined ? centavos(a.valor) : t.amount, a.descricao ?? t.description, cat,
        a.data || diaLocal(t.date),
      );
    },
    resposta: (r, a) => ok(r, { lancamento: lancamento(r.state.transactions.find(t => t.id === a.id), r.state) }),
  },
  {
    nome: 'excluir_lancamento', metodo: 'DELETE', caminho: '/lancamentos/:id', permissao: 'excluir',
    // Guardar/resgatar conta como reservas; movimento de projeto, como projetos.
    modulo: (st, a) => {
      const t = st.transactions.find(x => x.id === a.id);
      if (t?.projetoId) return 'projetos';
      if (t?.type === 'ALLOCATION' || t?.type === 'RESERVE_RESCUE') return 'reservas';
      return 'lancamentos';
    },
    descricao: 'Exclui um lançamento e desfaz o efeito no saldo. Guardar/resgatar exige exclusão em reservas; movimento de projeto, em projetos.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.transactions, a.id, 'Lançamento'); m.regras.deleteTransaction(a.id); },
    resposta: r => ok(r, { conta: centavos(r.state.account) }),
  },

  // Reservas
  {
    nome: 'listar_reservas', metodo: 'GET', caminho: '/reservas', permissao: 'ler',
    descricao: 'Lista as reservas (dinheiro guardado fora da conta) com saldo e meta.',
    campos: obj({}),
    ler: (m, st) => st.reserves.map(r => reserva(m, r)),
  },
  {
    nome: 'criar_reserva', metodo: 'POST', caminho: '/reservas', permissao: 'escrever',
    descricao: 'Cria uma reserva vazia.',
    campos: obj({ nome: texto(40), cor }, ['nome']),
    escrever: (m, st, a) => m.regras.createReserve(a.nome.trim(), a.cor),
    resposta: (r, a, m) => ok(r, { reserva: reserva(m, r.state.reserves.at(-1)) }),
  },
  {
    nome: 'editar_reserva', metodo: 'PATCH', caminho: '/reservas/:id', permissao: 'escrever',
    descricao: 'Muda o nome ou a cor de uma reserva.',
    campos: comId({ nome: texto(40), cor }),
    escrever: (m, st, a) => { achar(st.reserves, a.id, 'Reserva'); return m.regras.updateReserve(a.id, a.nome?.trim(), a.cor); },
    resposta: r => ok(r),
  },
  {
    nome: 'definir_meta_reserva', metodo: 'PUT', caminho: '/reservas/:id/meta', permissao: 'escrever',
    descricao: 'Liga, muda ou desliga a meta de uma reserva (valor alvo entre dois ciclos).',
    campos: comId({ ativa: { type: 'boolean' }, valor, cicloInicio: ciclo, cicloFim: ciclo }, ['ativa']),
    escrever: (m, st, a) => {
      achar(st.reserves, a.id, 'Reserva');
      return m.regras.saveGoal(a.id, a.ativa, a.ativa ? centavos(a.valor || 0) : 0, a.cicloInicio || '', a.cicloFim || '');
    },
    resposta: r => ok(r),
  },
  {
    nome: 'guardar_na_reserva', metodo: 'POST', caminho: '/reservas/:id/guardar', permissao: 'escrever',
    descricao: 'Tira dinheiro da conta e guarda na reserva.',
    campos: comId({ valor }, ['valor']),
    escrever: (m, st, a) => { achar(st.reserves, a.id, 'Reserva'); return m.regras.depositToReserve(a.id, centavos(a.valor)); },
    resposta: (r, a) => ok(r, { conta: centavos(r.state.account), saldoReserva: r.state.reserves.find(x => x.id === a.id).currentBalance }),
  },
  {
    nome: 'resgatar_da_reserva', metodo: 'POST', caminho: '/reservas/:id/resgatar', permissao: 'escrever',
    descricao: 'Tira dinheiro da reserva e devolve para a conta.',
    campos: comId({ valor }, ['valor']),
    escrever: (m, st, a) => { achar(st.reserves, a.id, 'Reserva'); return m.regras.rescueFromReserve(a.id, centavos(a.valor)); },
    resposta: (r, a) => ok(r, { conta: centavos(r.state.account), saldoReserva: r.state.reserves.find(x => x.id === a.id).currentBalance }),
  },
  {
    nome: 'excluir_reserva', metodo: 'DELETE', caminho: '/reservas/:id', permissao: 'excluir', modulo: 'reservas',
    descricao: 'Exclui a reserva. O saldo dela volta para a conta e os lançamentos de guardar/resgatar dela são apagados.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.reserves, a.id, 'Reserva'); m.regras.deleteReserve(a.id); },
    resposta: r => ok(r, { conta: centavos(r.state.account) }),
  },

  // Provisionamento
  {
    nome: 'listar_provisoes', metodo: 'GET', caminho: '/provisoes', permissao: 'ler',
    descricao: 'Lista entradas previstas, contas fixas e dívidas, e os vencimentos do ciclo atual com a situação de cada um (aberto, atrasado, feito).',
    campos: obj({}),
    ler: (m, st) => ({
      provisoes: (st.provisoes || []).map(p => provisao(m, p)),
      cicloAtual: m.provisoes.itensDoCiclo().map(i => ({
        provisaoId: i.provisao.id, nome: i.provisao.nome, valor: i.valor, situacao: i.situacao,
        vencimento: i.vencimento.toISOString().slice(0, 10), ...(i.pagamento ? { lancamentoId: i.pagamento.id } : {}),
      })),
      resumo: m.provisoes.resumoDoCiclo(),
    }),
  },
  {
    nome: 'criar_provisao', metodo: 'POST', caminho: '/provisoes', permissao: 'escrever',
    descricao: 'Cria uma provisão (não mexe em saldo). tipo ENTRADA, CONTA ou DIVIDA. Dívida: modo PARCELAS (parcelas, pagasAntes) ou SALDO (saldoInicial, para cartão).',
    campos: obj({
      tipo: { type: 'string', enum: ['ENTRADA', 'CONTA', 'DIVIDA'] }, nome: texto(40), valor, dia: { type: 'integer', minimum: 1, maximum: 31 },
      categoriaId: id, inicio: ciclo, fim: { ...ciclo, description: 'Último ciclo (só entrada e conta fixa)' },
      modo: { type: 'string', enum: ['PARCELAS', 'SALDO'] }, parcelas: { type: 'integer', minimum: 1, maximum: 600 },
      pagasAntes: { type: 'integer', minimum: 0, maximum: 600 }, saldoInicial: valor,
    }, ['tipo', 'nome', 'valor', 'dia']),
    escrever: (m, st, a) => m.regras.createProvisao(dadosProvisao(st, a)),
    resposta: r => ok(r, { provisaoId: r.state.provisoes.at(-1).id }),
  },
  {
    nome: 'editar_provisao', metodo: 'PATCH', caminho: '/provisoes/:id', permissao: 'escrever',
    descricao: 'Muda os dados de uma provisão. Os pagamentos já feitos continuam no histórico.',
    campos: comId({
      tipo: { type: 'string', enum: ['ENTRADA', 'CONTA', 'DIVIDA'] }, nome: texto(40), valor, dia: { type: 'integer', minimum: 1, maximum: 31 },
      categoriaId: id, inicio: ciclo, fim: ciclo, modo: { type: 'string', enum: ['PARCELAS', 'SALDO'] },
      parcelas: { type: 'integer', minimum: 1, maximum: 600 }, pagasAntes: { type: 'integer', minimum: 0, maximum: 600 }, saldoInicial: valor,
    }),
    escrever: (m, st, a) => {
      const atual = achar(st.provisoes, a.id, 'Provisão');
      return m.regras.updateProvisao(a.id, dadosProvisao(st, a, atual));
    },
    resposta: r => ok(r),
  },
  {
    nome: 'pagar_provisao', metodo: 'POST', caminho: '/provisoes/:id/pagar', permissao: 'escrever',
    descricao: 'Paga (ou recebe, se for entrada prevista) a provisão no ciclo atual: lança a saída ou entrada na conta. Sem valor, usa o valor previsto.',
    campos: comId({ valor, data }),
    escrever: (m, st, a) => {
      const p = achar(st.provisoes, a.id, 'Provisão');
      const previsto = m.provisoes.agendaDe(p, 1)[m.cycle.cicloAtual()];
      return m.regras.pagarProvisao(p.id, centavos(a.valor ?? previsto ?? p.valor), a.data || '');
    },
    resposta: r => ok(r, { lancamento: lancamento(r.state.transactions.at(-1), r.state), conta: centavos(r.state.account) }),
  },
  {
    nome: 'excluir_provisao', metodo: 'DELETE', caminho: '/provisoes/:id', permissao: 'excluir', modulo: 'provisoes',
    descricao: 'Exclui a provisão. O que já foi pago continua no histórico.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.provisoes, a.id, 'Provisão'); m.regras.deleteProvisao(a.id); },
    resposta: r => ok(r),
  },

  // Projetos
  {
    nome: 'listar_projetos', metodo: 'GET', caminho: '/projetos', permissao: 'ler',
    descricao: 'Lista os projetos (investimentos com caixa próprio) com caixa e indicadores. Filtro opcional por situação.',
    campos: obj({ situacao: { type: 'string', enum: ['ANDAMENTO', 'FINALIZADO', 'CANCELADO'] } }),
    ler: (m, st, a) => (st.projetos || []).filter(p => !a.situacao || p.situacao === a.situacao).map(p => projeto(m, p)),
  },
  {
    nome: 'ver_projeto', metodo: 'GET', caminho: '/projetos/:id', permissao: 'ler',
    descricao: 'Detalhe de um projeto: indicadores, saídas por categoria e todos os movimentos.',
    campos: comId(),
    ler: (m, st, a) => {
      const p = achar(st.projetos, a.id, 'Projeto');
      return {
        ...projeto(m, p),
        custosPorCategoria: m.projetos.kpisDe(p).custos,
        movimentos: m.projetos.movimentosDe(p.id).map(t => lancamento(t, st)),
      };
    },
  },
  {
    nome: 'criar_projeto', metodo: 'POST', caminho: '/projetos', permissao: 'escrever',
    descricao: 'Cria um projeto com caixa zerado. prazo (AAAA-MM) é opcional; sem prazo, retornoEsperado não vale.',
    campos: obj({ nome: texto(40), cor, descricao: texto(120), inicio: { ...data, description: 'Data de início AAAA-MM-DD' }, prazo: ciclo, retornoEsperado: { type: 'number', minimum: 0, maximum: 1e9 } }, ['nome', 'inicio']),
    escrever: (m, st, a) => m.regras.createProjeto(dadosProjeto(a)),
    resposta: r => ok(r, { projetoId: r.retorno }),
  },
  {
    nome: 'editar_projeto', metodo: 'PATCH', caminho: '/projetos/:id', permissao: 'escrever',
    descricao: 'Muda nome, cor, descrição, início, prazo ou retorno esperado. prazo vazio ("") tira o prazo.',
    campos: comId({ nome: texto(40), cor, descricao: texto(120), inicio: data, prazo: { type: 'string', pattern: '^(\\d{4}-\\d{2})?$' }, retornoEsperado: { type: 'number', minimum: 0, maximum: 1e9 } }),
    escrever: (m, st, a) => m.regras.updateProjeto(a.id, dadosProjeto(a, achar(st.projetos, a.id, 'Projeto'))),
    resposta: r => ok(r),
  },
  {
    nome: 'registrar_movimento_projeto', metodo: 'POST', caminho: '/projetos/:id/movimentos', permissao: 'escrever',
    descricao: 'Movimento no caixa do projeto. aporte: da conta (ou reservaId) para o caixa. retorno: o projeto gerou dinheiro. saida: gasto do projeto. retirada: do caixa para a conta (ou reservaId).',
    campos: comId({
      tipo: { type: 'string', enum: ['aporte', 'retorno', 'saida', 'retirada'] }, valor, descricao: texto(80),
      categoriaId: { ...id, description: 'Só em retorno e saída' }, data, reservaId: { ...id, description: 'Só em aporte e retirada' },
    }, ['tipo', 'valor']),
    escrever: (m, st, a) => {
      achar(st.projetos, a.id, 'Projeto');
      const type = { aporte: 'PROJ_APORTE', retorno: 'PROJ_RETORNO', saida: 'PROJ_SAIDA', retirada: 'PROJ_RETIRADA' }[a.tipo];
      const lado = m.projetos.TIPOS_MOV[type].lado;
      if (a.reservaId) { if (lado) recusar('reservaId só vale em aporte e retirada.'); achar(st.reserves, a.reservaId, 'Reserva'); }
      if (a.categoriaId && !lado) recusar('categoriaId só vale em retorno e saída.');
      return m.regras.registrarMovProjeto({
        projetoId: a.id, type, amount: centavos(a.valor), description: a.descricao,
        categoryId: lado ? categoriaValida(st, a.categoriaId, lado, { deProjeto: true }) : undefined,
        dateStr: a.data || '', reservaId: a.reservaId,
      });
    },
    resposta: (r, a) => ok(r, { caixa: centavos(r.state.projetos.find(p => p.id === a.id).caixa), conta: centavos(r.state.account) }),
  },
  ...['finalizar', 'cancelar'].map(acao => ({
    nome: `${acao}_projeto`, metodo: 'POST', caminho: `/projetos/:id/${acao}`, permissao: 'escrever',
    descricao: `${acao === 'finalizar' ? 'Finaliza' : 'Cancela'} o projeto: o que sobrou no caixa vai para a conta (ou destinoReservaId) e os indicadores ficam congelados.`,
    campos: comId({ destinoReservaId: id }),
    escrever: (m, st, a) => {
      achar(st.projetos, a.id, 'Projeto');
      if (a.destinoReservaId) achar(st.reserves, a.destinoReservaId, 'Reserva');
      return m.regras.encerrarProjeto(a.id, acao === 'finalizar' ? 'FINALIZADO' : 'CANCELADO', a.destinoReservaId);
    },
    resposta: (r, a) => ok(r, { kpisFinais: r.state.projetos.find(p => p.id === a.id).kpisFinais }),
  })),
  {
    nome: 'reabrir_projeto', metodo: 'POST', caminho: '/projetos/:id/reabrir', permissao: 'escrever',
    descricao: 'Reabre um projeto finalizado ou cancelado.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.projetos, a.id, 'Projeto'); return m.regras.reabrirProjeto(a.id); },
    resposta: r => ok(r),
  },
  {
    nome: 'excluir_projeto', metodo: 'DELETE', caminho: '/projetos/:id', permissao: 'excluir', modulo: 'projetos',
    descricao: 'Exclui um projeto sem lançamentos. Projeto com lançamentos se cancela.',
    campos: comId(),
    escrever: (m, st, a) => { achar(st.projetos, a.id, 'Projeto'); return m.regras.deleteProjeto(a.id); },
    resposta: r => ok(r),
  },

  // Projeções (planejamento: não mexe em saldo)
  {
    nome: 'ver_projecoes', metodo: 'GET', caminho: '/projecoes', permissao: 'ler',
    descricao: 'Planejamento por ciclo: quanto se espera que entre e saia, e quanto guardar/resgatar por reserva. Não é saldo.',
    campos: obj({}),
    ler: (m, st) => ({ fluxo: st.projecoes?.ciclos || {}, reservas: st.projecoes?.reservas || {}, provisionado: m.provisoes.provisionadoPorCiclo() }),
  },
  {
    nome: 'salvar_projecoes_fluxo', metodo: 'PUT', caminho: '/projecoes/fluxo', permissao: 'escrever',
    descricao: 'Grava a projeção de entradas e saídas de um ou mais ciclos. Linha com tudo zero apaga a projeção do ciclo.',
    campos: obj({ linhas: { type: 'array', maxItems: 36, items: obj({ ciclo, entradas: { type: 'number', minimum: 0, maximum: 1e9 }, saidas: { type: 'number', minimum: 0, maximum: 1e9 } }, ['ciclo']) } }, ['linhas']),
    escrever: (m, st, a) => m.regras.salvarProjecoesCiclo(a.linhas.map(l => ({ ciclo: l.ciclo, entradas: l.entradas || 0, saidas: l.saidas || 0 }))),
    resposta: r => ok(r),
  },
  {
    nome: 'salvar_projecoes_reserva', metodo: 'PUT', caminho: '/projecoes/reservas/:id', permissao: 'escrever',
    descricao: 'Grava quanto se pretende guardar e resgatar numa reserva em cada ciclo.',
    campos: comId({ linhas: { type: 'array', maxItems: 36, items: obj({ ciclo, guardar: { type: 'number', minimum: 0, maximum: 1e9 }, resgatar: { type: 'number', minimum: 0, maximum: 1e9 } }, ['ciclo']) } }, ['linhas']),
    escrever: (m, st, a) => {
      achar(st.reserves, a.id, 'Reserva');
      return m.regras.salvarProjecoesReserva(a.id, a.linhas.map(l => ({ ciclo: l.ciclo, guardar: l.guardar || 0, resgatar: l.resgatar || 0 })));
    },
    resposta: r => ok(r),
  },
];

/* ---------- validação pelos esquemas ---------- */
// Valida e já converte: números chegam como texto na query string.
function validar(esquema, entrada, caminho = '') {
  const erro = msg => recusar(`${caminho || 'corpo'}: ${msg}`);
  if (esquema.type === 'object') {
    if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) erro('precisa ser um objeto');
    const saida = {};
    for (const chave of Object.keys(entrada)) {
      if (!esquema.properties[chave]) erro(`campo "${chave}" não existe`);
    }
    for (const req of esquema.required || []) {
      if (entrada[req] === undefined || entrada[req] === '') erro(`"${req}" é obrigatório`);
    }
    for (const [chave, sub] of Object.entries(esquema.properties)) {
      if (entrada[chave] !== undefined) saida[chave] = validar(sub, entrada[chave], chave);
    }
    return saida;
  }
  if (esquema.type === 'array') {
    if (!Array.isArray(entrada)) erro('precisa ser uma lista');
    if (entrada.length > esquema.maxItems) erro(`no máximo ${esquema.maxItems} itens`);
    return entrada.map((x, i) => validar(esquema.items, x, `${caminho}[${i}]`));
  }
  if (esquema.type === 'number' || esquema.type === 'integer') {
    const n = typeof entrada === 'string' && entrada.trim() !== '' ? Number(entrada) : entrada;
    if (typeof n !== 'number' || !Number.isFinite(n)) erro('precisa ser um número');
    if (esquema.type === 'integer' && !Number.isInteger(n)) erro('precisa ser um número inteiro');
    if (esquema.exclusiveMinimum !== undefined && !(n > esquema.exclusiveMinimum)) erro(`precisa ser maior que ${esquema.exclusiveMinimum}`);
    if (esquema.minimum !== undefined && n < esquema.minimum) erro(`no mínimo ${esquema.minimum}`);
    if (esquema.maximum !== undefined && n > esquema.maximum) erro(`no máximo ${esquema.maximum}`);
    return n;
  }
  if (esquema.type === 'boolean') {
    if (entrada === 'true' || entrada === true) return true;
    if (entrada === 'false' || entrada === false) return false;
    erro('precisa ser true ou false');
  }
  if (typeof entrada !== 'string') erro('precisa ser texto');
  if (esquema.maxLength && entrada.length > esquema.maxLength) erro(`no máximo ${esquema.maxLength} caracteres`);
  if (esquema.enum && !esquema.enum.includes(entrada)) erro(`use um de: ${esquema.enum.join(', ')}`);
  if (esquema.pattern && entrada !== '' && !new RegExp(esquema.pattern).test(entrada)) erro('formato inválido');
  return entrada;
}

// O que um acesso pode fazer, para a rota /acesso e para filtrar o MCP.
function podeUsar(acesso, op) {
  if (op.permissao === 'ler') return true;
  if (!acesso.escrita) return false;
  if (op.permissao === 'escrever') return true;
  // Exclusão com módulo fixo; a de lançamento decide pelo tipo na hora.
  if (typeof op.modulo === 'string') return !!acesso.excluir?.[op.modulo];
  return Object.values(acesso.excluir || {}).some(Boolean);
}

// Roda uma operação para um acesso: valida os campos, confere a permissão, executa
// e registra o uso das escritas. Usado igual pela REST e pelo MCP.
async function rodar(op, acesso, req, entrada) {
  if (!podeUsar(acesso, op)) {
    recusar(op.permissao === 'excluir'
      ? 'Este acesso não pode excluir nada neste módulo.'
      : 'Este acesso é só de leitura.', 403);
  }
  const a = validar(op.campos, entrada || {});
  if (op.nome === 'ver_acesso') return { acesso: publico(acesso), modulos: ROTULO_MODULO };
  if (op.ler) return consultar(acesso.userId, (m, st) => op.ler(m, st, a));

  const detalhe = a.id ? `id ${a.id}` : a.nome || (a.valor !== undefined ? `valor ${a.valor}` : '');
  try {
    const r = await executar(acesso.userId, (m, st) => {
      if (op.permissao === 'excluir') {
        const modulo = typeof op.modulo === 'function' ? op.modulo(st, a) : op.modulo;
        if (!acesso.excluir?.[modulo]) recusar(`Este acesso não pode excluir em ${ROTULO_MODULO[modulo]}.`, 403);
      }
      return op.escrever(m, st, a);
    });
    registrarUso(req, op.nome, 'ok', detalhe);
    return op.resposta(r, a, await carregar());
  } catch (e) {
    registrarUso(req, op.nome, 'recusado', `${detalhe} · ${e.message}`);
    throw e;
  }
}

module.exports = { OPERACOES, ROTULO_MODULO, validar, podeUsar, rodar };
