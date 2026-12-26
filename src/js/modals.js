import { state } from './state.js';
import { $, showToast, toISODateLocal, formatCurrency, escapeHtml } from './utils.js';
import { formatMonthLabel, cicloAtual, ciclosAPartirDe } from './cycle.js';
import { ui } from './ui-state.js';
import { getCategoriesByType, getCategoryById, getReserveById } from './selectors.js';
import { TIPOS_PROVISAO, getProvisaoById, itensDoCiclo, situacaoDivida, provisionadoPorCiclo } from './provisoes.js';
import { TIPOS_MOV, getProjetoById, movimentosDe, getCategoriasProjeto, calcularKpis, textoDuracao, ehMovProjeto } from './projetos.js';
import { setDropdownOptions, getDropdownValue, close as closeDropdown } from './dropdown.js';
import { renderMesEditList, openProjetoDetalhe } from './render.js';
import { showTab } from './nav.js';
import {
  addEntry,
  addExpense,
  depositToReserve,
  rescueFromReserve,
  updateTransaction,
  deleteTransaction,
  createReserve,
  updateReserve,
  deleteReserve,
  saveGoal,
  addHistoricalAdjustment,
  salvarProjecoesCiclo,
  salvarProjecoesReserva,
  createProvisao,
  updateProvisao,
  deleteProvisao,
  pagarProvisao,
  createProjeto,
  updateProjeto,
  deleteProjeto,
  registrarMovProjeto,
  encerrarProjeto,
} from './actions.js';

const TX_LABEL = {
  ENTRY: 'Entrada',
  EXPENSE: 'Saída',
  ALLOCATION: 'Guardado em reserva',
  RESERVE_RESCUE: 'Resgate de reserva',
  PROJ_APORTE: 'Aporte no projeto',
  PROJ_RETORNO: 'Retorno do projeto',
  PROJ_SAIDA: 'Saída do projeto',
  PROJ_RETIRADA: 'Retirada do projeto',
};

function openModal(id) {
  $(id).classList.add('open');
}

export function closeModal(id) {
  closeDropdown();
  $(id).classList.remove('open');
}

function categoryOptions(type) {
  return getCategoriesByType(type).map(c => ({ value: c.id, label: c.name, color: c.color }));
}

function reserveOptions() {
  return state.reserves.map(r => ({
    value: r.id,
    label: `${r.name} · ${formatCurrency(r.currentBalance)}`,
    color: r.color,
  }));
}

/* ---------- entrada / saída ---------- */

export function openMoneyModal(type) {
  ui.moneyType = type;
  const isEntry = type === 'ENTRY';
  $('modalMoneyTitle').textContent = isEntry ? 'Nova entrada' : 'Nova saída';
  $('moneyConfirm').textContent = isEntry ? 'Registrar entrada' : 'Registrar saída';
  $('moneyAmount').value = '';
  $('moneyDesc').value = '';
  $('moneyDesc').placeholder = isEntry ? 'Ex.: salário, freela' : 'Ex.: mercado, aluguel';
  $('moneyDate').value = toISODateLocal(new Date());
  setDropdownOptions('ddMoneyCategory', categoryOptions(type), '');
  openModal('modalMoney');
}

export function confirmMoney() {
  const amount = parseFloat($('moneyAmount').value);
  const description = $('moneyDesc').value.trim();
  const categoryId = getDropdownValue('ddMoneyCategory');
  const dateStr = $('moneyDate').value;

  const ok = ui.moneyType === 'ENTRY'
    ? addEntry(amount, description, categoryId, dateStr)
    : addExpense(amount, description, categoryId, dateStr);
  if (ok) closeModal('modalMoney');
}

/* ---------- guardar / resgatar ---------- */

export function openMoveModal(direction, reserveId) {
  if (!state.reserves.length) { showToast('Crie uma reserva primeiro.'); return; }

  ui.moveDirection = direction;
  ui.moveReserveLocked = !!reserveId;
  const isSave = direction === 'save';

  $('modalMoveTitle').textContent = isSave ? 'Guardar na reserva' : 'Resgatar da reserva';
  $('modalMoveSub').textContent = isSave
    ? `Disponível na conta: ${formatCurrency(state.account)}`
    : 'O valor volta para a conta.';
  $('moveConfirm').textContent = isSave ? 'Guardar' : 'Resgatar';
  $('moveAmount').value = '';

  setDropdownOptions('ddMoveReserve', reserveOptions(), reserveId || state.reserves[0].id);
  openModal('modalMove');
}

export function confirmMove() {
  const reserveId = getDropdownValue('ddMoveReserve');
  const amount = parseFloat($('moveAmount').value);
  const ok = ui.moveDirection === 'save'
    ? depositToReserve(reserveId, amount)
    : rescueFromReserve(reserveId, amount);
  if (ok) closeModal('modalMove');
}

/* ---------- detalhe / edição de transação ---------- */

export function openTxModal(txId, fromMesModal) {
  const t = state.transactions.find(x => x.id === txId);
  if (!t) return;

  ui.editingTxId = txId;
  const projeto = ehMovProjeto(t) ? getProjetoById(t.projetoId) : null;
  const editable = t.type === 'ENTRY' || t.type === 'EXPENSE' || !!projeto;
  const ladoCat = projeto ? TIPOS_MOV[t.type].lado : t.type;
  const cat = t.categoryId ? getCategoryById(t.categoryId) : null;
  const lugar = projeto && !TIPOS_MOV[t.type].lado
    ? (t.reservaId && getReserveById(t.reservaId)?.name) || 'Conta' : null;

  $('txTitle').textContent = TX_LABEL[t.type] || 'Transação';
  $('txDetail').innerHTML = `
    <div class="row"><span>Valor</span><span>${formatCurrency(t.amount)}</span></div>
    <div class="row"><span>Data</span><span>${new Date(t.date).toLocaleDateString('pt-BR')}</span></div>
    ${cat ? `<div class="row"><span>Categoria</span><span>${escapeHtml(cat.name)}</span></div>` : ''}
    ${projeto ? `<div class="row"><span>Projeto</span><span>${escapeHtml(projeto.nome)}</span></div>` : ''}
    ${lugar ? `<div class="row"><span>${t.type === 'PROJ_APORTE' ? 'Saiu de' : 'Foi para'}</span><span>${escapeHtml(lugar)}</span></div>` : ''}
    ${!projeto && (t.label || t.budgetName) ? `<div class="row"><span>Origem</span><span>${escapeHtml(t.label || t.budgetName)}</span></div>` : ''}
    ${t.historicalAdjustment ? '<div class="row"><span>Tipo</span><span>Ajuste histórico</span></div>' : ''}`;

  $('txEditFields').hidden = !editable;
  $('txConfirm').hidden = !editable;

  if (editable) {
    $('txAmount').value = t.amount;
    $('txDesc').value = t.description || '';
    $('txDate').value = toISODateLocal(t.date);
    // Aporte e retirada não têm categoria; retorno e saída usam as do projeto e as do sistema.
    $('txCatBloco').hidden = !ladoCat;
    if (ladoCat) {
      setDropdownOptions('ddTxCategory', projeto ? categoriaProjetoOptions(ladoCat) : categoryOptions(t.type), t.categoryId || '');
    }
  }

  $('modalTx').classList.toggle('top-modal', !!fromMesModal);
  openModal('modalTx');
}

export function confirmTx() {
  const amount = parseFloat($('txAmount').value);
  const description = $('txDesc').value.trim();
  const categoryId = getDropdownValue('ddTxCategory');
  const dateStr = $('txDate').value;
  if (updateTransaction(ui.editingTxId, amount, description, categoryId, dateStr)) closeTxModal();
}

export function deleteTx() {
  if (!confirm('Excluir esta transação? O saldo será revertido.')) return;
  deleteTransaction(ui.editingTxId);
  closeTxModal();
}

export function closeTxModal() {
  closeModal('modalTx');
  ui.editingTxId = null;
}

/* ---------- reserva ---------- */

export function openReserveModal(reserveId) {
  const r = reserveId ? getReserveById(reserveId) : null;
  ui.editingReserveId = r ? r.id : null;

  $('modalReserveTitle').textContent = r ? 'Editar reserva' : 'Nova reserva';
  $('reserveName').value = r ? r.name : '';
  $('reserveColor').value = r ? r.color : '#7c3aed';
  $('reserveColorHex').textContent = $('reserveColor').value;
  $('reserveDelete').hidden = !r;
  openModal('modalReserve');
}

export function confirmReserve() {
  const name = $('reserveName').value.trim();
  const color = $('reserveColor').value;
  if (!name) { showToast('Nome obrigatório'); return; }
  const ok = ui.editingReserveId
    ? updateReserve(ui.editingReserveId, name, color)
    : createReserve(name, color);
  if (ok) closeModal('modalReserve');
}

export function deleteReserveFromModal() {
  const r = getReserveById(ui.editingReserveId);
  if (!r) return;
  if (!confirm(`Excluir a reserva "${r.name}"? O saldo guardado volta para a conta.`)) return;
  deleteReserve(r.id);
  closeModal('modalReserve');
  ui.currentReserveId = null;
  showTab('tabReserve');
}

/* ---------- meta ---------- */

export function openGoalModal(reserve) {
  ui.editingReserveId = reserve.id;
  const g = reserve.goal || { enabled: false, targetAmount: 0, startCycle: '', endCycle: '' };
  $('editGoalTitle').textContent = 'Meta da reserva';
  $('editGoalSub').textContent = reserve.name;
  $('editGoalEnabled').checked = !!g.enabled;
  $('editGoalTarget').value = g.targetAmount || '';
  $('editGoalStart').value = g.startCycle || '';
  $('editGoalEnd').value = g.endCycle || '';
  $('editGoalFields').style.display = g.enabled ? 'block' : 'none';
  openModal('modalEditGoal');
}

export function confirmGoal() {
  if (!ui.editingReserveId) return;
  const ok = saveGoal(
    ui.editingReserveId,
    $('editGoalEnabled').checked,
    parseFloat($('editGoalTarget').value) || 0,
    $('editGoalStart').value || '',
    $('editGoalEnd').value || '',
  );
  if (ok) closeModal('modalEditGoal');
}

/* ---------- editor do mês ---------- */

export function openEditMesModal(mesKey) {
  if (!mesKey) { showToast('Selecione um mês primeiro.'); return; }
  ui.selectedMonth = mesKey;
  $('editMesTitle').textContent = 'Editar ' + formatMonthLabel(mesKey);
  $('editMesSub').textContent = 'Edite, exclua ou crie ajustes históricos. Nada aqui afeta o saldo da conta.';

  const [y, m] = mesKey.split('-');
  const dia = Math.min(Math.max(15, state.cycleStartDay || 6), 28);
  $('mesAddDate').value = toISODateLocal(new Date(Number(y), Number(m) - 1, dia));
  $('mesAddAmount').value = '';
  $('mesAddDesc').value = '';

  ui.mesAddTipo = 'ENTRY';
  document.querySelectorAll('#mesAddTipoToggle button').forEach(b => {
    b.classList.toggle('active', b.dataset.tipo === 'ENTRY');
  });
  fillMesAddCategories();
  renderMesEditList();
  openModal('modalEditMes');
}

export function fillMesAddCategories() {
  setDropdownOptions('ddMesAddCategory', categoryOptions(ui.mesAddTipo), '');
}

export function addMesAdjustment() {
  const amount = parseFloat($('mesAddAmount').value);
  const dateStr = $('mesAddDate').value;
  const description = $('mesAddDesc').value.trim()
    || (ui.mesAddTipo === 'ENTRY' ? 'Ajuste de entrada' : 'Ajuste de saída');
  const categoryId = getDropdownValue('ddMesAddCategory');

  if (addHistoricalAdjustment(ui.mesAddTipo, amount, dateStr, description, categoryId)) {
    $('mesAddAmount').value = '';
    $('mesAddDesc').value = '';
    setDropdownOptions('ddMesAddCategory', categoryOptions(ui.mesAddTipo), '');
  }
}

/* ---------- projeções ---------- */

let projContexto = null;

const CAMPOS_FLUXO = [
  { chave: 'entradas', rotulo: 'Entradas', tom: 'entrada' },
  { chave: 'saidas', rotulo: 'Saídas', tom: 'saida' },
];
const CAMPOS_RESERVA = [
  { chave: 'guardar', rotulo: 'Guardar', tom: 'entrada' },
  { chave: 'resgatar', rotulo: 'Resgatar', tom: 'saida' },
];

export function abrirProjecaoFluxo() {
  projContexto = { tipo: 'fluxo', campos: CAMPOS_FLUXO };
  montarProjecao(
    'Projeções do fluxo mensal',
    'Planeje quanto espera que entre e saia em cada mês, além do que já está no provisionamento (que entra sozinho no gráfico). Não altera saldo.',
    state.projecoes.ciclos,
  );
}

export function abrirProjecaoReserva(reserveId) {
  const reserva = getReserveById(reserveId);
  if (!reserva) return;
  projContexto = { tipo: 'reserva', reserveId, campos: CAMPOS_RESERVA };
  montarProjecao(
    `Projeções de ${reserva.name}`,
    'Planeje quanto pretende guardar e resgatar em cada mês. A meta da reserva continua no botão Meta.',
    state.projecoes.reservas[reserveId] || {},
  );
}

function montarProjecao(titulo, sub, mapa) {
  const atual = cicloAtual();
  const base = ciclosAPartirDe(atual, 12);
  const fora = Object.keys(mapa).filter(chave => !base.includes(chave));
  const ciclos = [...new Set([...fora, ...base])].sort();

  // No fluxo, mostra o que o provisionamento já soma a cada ciclo, para o
  // valor digitado aqui não ser lançado duas vezes sem querer.
  const provisionado = projContexto.tipo === 'fluxo' ? provisionadoPorCiclo() : {};
  const seloProv = chave => {
    const p = provisionado[chave];
    if (!p) return '';
    const partes = [];
    if (p.entradas) partes.push(`+${formatCurrency(p.entradas)}`);
    if (p.saidas) partes.push(`−${formatCurrency(p.saidas)}`);
    return `<span class="proj-selo">provisionado ${partes.join(' ')}</span>`;
  };

  $('projTitulo').textContent = titulo;
  $('projSub').textContent = sub;
  $('projLista').innerHTML = ciclos.map(chave => {
    const valores = mapa[chave] || {};
    const passado = chave < atual;
    return `
      <div class="proj-linha${passado ? ' passado' : ''}">
        <div class="proj-mes">
          ${formatMonthLabel(chave)}
          ${passado ? '<span class="proj-selo">já passou</span>' : ''}
          ${chave === atual ? '<span class="proj-selo">ciclo atual</span>' : ''}
          ${seloProv(chave)}
        </div>
        <div class="proj-campos">
          ${projContexto.campos.map(campo => `
            <label class="${campo.tom}">${campo.rotulo}
              <input type="number" step="0.01" min="0" inputmode="decimal" placeholder="0,00"
                data-ciclo="${chave}" data-campo="${campo.chave}"
                value="${valores[campo.chave] || ''}">
            </label>`).join('')}
        </div>
      </div>`;
  }).join('');

  openModal('modalProjecao');
}

export function salvarProjecao() {
  const linhas = {};
  $('projLista').querySelectorAll('input[data-ciclo]').forEach(input => {
    const { ciclo, campo } = input.dataset;
    if (!linhas[ciclo]) linhas[ciclo] = { ciclo };
    linhas[ciclo][campo] = input.value;
  });

  const lista = Object.values(linhas);
  const ok = projContexto.tipo === 'fluxo'
    ? salvarProjecoesCiclo(lista)
    : salvarProjecoesReserva(projContexto.reserveId, lista);

  if (ok) {
    closeModal('modalProjecao');
    projContexto = null;
  }
}

/* ---------- provisionamento ---------- */

const ROTULO_VALOR = {
  ENTRADA: 'Valor',
  CONTA: 'Valor',
  PARCELAS: 'Parcela por mês',
  SALDO: 'Quanto paga por mês',
};

const EXEMPLO_NOME = {
  ENTRADA: 'Ex.: salário, aluguel recebido',
  CONTA: 'Ex.: internet, luz, academia',
  DIVIDA: 'Ex.: moto, notebook, cartão',
};

// Mostra só os campos do tipo e do modo escolhidos.
function aplicarFormaProvisao() {
  const tipo = ui.provTipo;
  const modo = ui.provModo;
  document.querySelectorAll('[data-prov-tipo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.provTipo === tipo)));
  document.querySelectorAll('[data-prov-modo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.provModo === modo)));

  const visivel = {
    DIVIDA: tipo === 'DIVIDA',
    PARCELAS: tipo === 'DIVIDA' && modo === 'PARCELAS',
    SALDO: tipo === 'DIVIDA' && modo === 'SALDO',
    RECORRENTE: tipo !== 'DIVIDA',
  };
  document.querySelectorAll('#modalProvisao [data-prov-so]').forEach(el => { el.hidden = !visivel[el.dataset.provSo]; });

  $('provValorRotulo').textContent = ROTULO_VALOR[tipo === 'DIVIDA' ? modo : tipo];
  $('provNome').placeholder = EXEMPLO_NOME[tipo];
  $('provDiaRotulo').textContent = tipo === 'ENTRADA' ? 'Dia previsto' : 'Dia do vencimento';
}

function opcoesCategoriaProvisao(tipo, selecionada) {
  setDropdownOptions('ddProvCategoria', categoryOptions(TIPOS_PROVISAO[tipo].tx), selecionada || '');
}

export function escolherTipoProvisao(tipo) {
  const mudouLado = TIPOS_PROVISAO[tipo].tx !== TIPOS_PROVISAO[ui.provTipo].tx;
  const atual = getDropdownValue('ddProvCategoria');
  ui.provTipo = tipo;
  opcoesCategoriaProvisao(tipo, mudouLado ? '' : atual);
  aplicarFormaProvisao();
}

export function escolherModoProvisao(modo) {
  ui.provModo = modo;
  aplicarFormaProvisao();
}

export function openProvisaoModal(id = null) {
  const p = id ? getProvisaoById(id) : null;
  ui.editingProvisaoId = p ? p.id : null;
  ui.provTipo = p ? p.tipo : 'CONTA';
  ui.provModo = p?.modo || 'PARCELAS';

  $('provModalTitulo').textContent = p ? `Editar ${TIPOS_PROVISAO[p.tipo].rotulo.toLowerCase()}` : 'Nova provisão';
  $('provNome').value = p?.nome || '';
  $('provValor').value = p?.valor || '';
  $('provDia').value = p?.dia || '';
  $('provParcelas').value = p?.parcelas || '';
  $('provPagasAntes').value = p?.pagasAntes ?? '';
  $('provSaldo').value = p?.saldoInicial || '';
  $('provInicio').value = p?.inicio || cicloAtual();
  $('provFim').value = p?.fim || '';
  $('provExcluir').hidden = !p;

  opcoesCategoriaProvisao(ui.provTipo, p?.categoryId);
  aplicarFormaProvisao();
  openModal('modalProvisao');
  $('provNome').focus();
}

export function confirmProvisao() {
  const dados = {
    tipo: ui.provTipo,
    modo: ui.provModo,
    nome: $('provNome').value,
    valor: parseFloat($('provValor').value),
    dia: parseInt($('provDia').value, 10),
    parcelas: parseInt($('provParcelas').value, 10),
    pagasAntes: parseInt($('provPagasAntes').value, 10) || 0,
    saldoInicial: parseFloat($('provSaldo').value),
    categoryId: getDropdownValue('ddProvCategoria'),
    inicio: $('provInicio').value,
    fim: $('provFim').value,
  };
  const ok = ui.editingProvisaoId
    ? updateProvisao(ui.editingProvisaoId, dados)
    : createProvisao(dados);
  if (ok) closeModal('modalProvisao');
}

export function excluirProvisaoDoModal() {
  const p = getProvisaoById(ui.editingProvisaoId);
  if (!p) return;
  if (!confirm(`Excluir "${p.nome}"? O que já foi pago ou recebido continua no histórico.`)) return;
  deleteProvisao(p.id);
  closeModal('modalProvisao');
}

export function openPagarModal(id) {
  const item = itensDoCiclo().find(i => i.provisao.id === id);
  if (!item) return;
  const p = item.provisao;
  const tipo = TIPOS_PROVISAO[p.tipo];
  ui.pagarProvisaoId = p.id;

  const vence = item.vencimento.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  let sub = p.tipo === 'ENTRADA' ? `Previsto para ${vence}.` : `Vence ${vence}.`;
  if (p.tipo === 'DIVIDA') {
    const sit = situacaoDivida(p);
    sub = sit.modo === 'PARCELAS'
      ? `Parcela ${sit.pagas + 1} de ${sit.parcelas}, vence ${vence}.`
      : `Faltam ${formatCurrency(sit.restante)}. Pode pagar mais para amortizar. Vence ${vence}.`;
  }
  if (tipo.tx === 'EXPENSE') sub += ` Na conta: ${formatCurrency(state.account)}.`;

  $('pagarTitulo').textContent = `${tipo.acao}: ${p.nome}`;
  $('pagarSub').textContent = sub;
  $('pagarValor').value = item.valor;
  $('pagarData').value = toISODateLocal(new Date());
  $('pagarConfirmar').textContent = tipo.acao;
  openModal('modalPagar');
}

export function confirmPagar() {
  const ok = pagarProvisao(ui.pagarProvisaoId, parseFloat($('pagarValor').value), $('pagarData').value);
  if (ok) closeModal('modalPagar');
}

/* ---------- projetos ---------- */

function aplicarPrazoProjeto() {
  document.querySelectorAll('[data-proj-prazo]').forEach(b => {
    b.setAttribute('aria-pressed', String((b.dataset.projPrazo === 'sim') === ui.projComPrazo));
  });
  document.querySelector('[data-proj-com-prazo]').hidden = !ui.projComPrazo;
}

export function escolherPrazoProjeto(comPrazo) {
  ui.projComPrazo = comPrazo;
  aplicarPrazoProjeto();
}

export function openProjetoModal(id = null) {
  const p = id ? getProjetoById(id) : null;
  ui.editingProjetoId = p ? p.id : null;
  ui.projComPrazo = p ? !!p.prazo : true;

  $('projModalTitulo').textContent = p ? 'Editar projeto' : 'Novo projeto';
  $('projNome').value = p?.nome || '';
  $('projDescricao').value = p?.descricao || '';
  $('projCor').value = p?.cor || '#15803d';
  $('projCorHex').textContent = $('projCor').value;
  $('projInicio').value = p?.inicio || toISODateLocal(new Date());
  $('projPrazo').value = p?.prazo || '';
  $('projEsperado').value = p?.retornoEsperado || '';
  // Excluir só aparece em projeto sem lançamentos; o resto se cancela.
  $('projModalExcluir').hidden = !p || movimentosDe(p.id).length > 0;

  aplicarPrazoProjeto();
  openModal('modalProjeto');
  $('projNome').focus();
}

export function confirmProjeto() {
  const dados = {
    nome: $('projNome').value,
    descricao: $('projDescricao').value,
    cor: $('projCor').value,
    inicio: $('projInicio').value,
    comPrazo: ui.projComPrazo,
    prazo: $('projPrazo').value,
    retornoEsperado: parseFloat($('projEsperado').value) || 0,
  };
  if (ui.editingProjetoId) {
    if (updateProjeto(ui.editingProjetoId, dados)) closeModal('modalProjeto');
    return;
  }
  const id = createProjeto(dados);
  if (id) {
    closeModal('modalProjeto');
    openProjetoDetalhe(id);
  }
}

export function excluirProjetoDoModal() {
  const p = getProjetoById(ui.editingProjetoId);
  if (!p || !confirm(`Excluir o projeto "${p.nome}"?`)) return;
  if (deleteProjeto(p.id)) {
    closeModal('modalProjeto');
    showTab('tabProjetos');
  }
}

function lugarOptions() {
  return [
    { value: 'conta', label: `Conta · ${formatCurrency(state.account)}` },
    ...state.reserves.map(r => ({ value: r.id, label: `${r.name} · ${formatCurrency(r.currentBalance)}`, color: r.color })),
  ];
}

// Categorias do projeto primeiro, depois as do sistema, em grupos.
function categoriaProjetoOptions(lado) {
  const op = c => ({ value: c.id, label: c.name, color: c.color });
  return [
    ...getCategoriasProjeto(lado).map(c => ({ ...op(c), group: 'Do projeto' })),
    ...getCategoriesByType(lado).map(c => ({ ...op(c), group: 'Do sistema' })),
  ];
}

const EXEMPLO_MOV = {
  PROJ_APORTE: 'Ex.: aporte inicial',
  PROJ_RETORNO: 'Ex.: venda de 20 sacas, rendimento do mês',
  PROJ_SAIDA: 'Ex.: adubo, diária do trator',
  PROJ_RETIRADA: 'Ex.: retirada do lucro',
};

export function openMovModal(tipo, valor) {
  const p = getProjetoById(ui.currentProjetoId);
  if (!p) return;
  const def = TIPOS_MOV[tipo];
  ui.movTipo = tipo;

  $('movTitulo').textContent = def.titulo;
  $('movSub').textContent = `${p.nome}: ${formatCurrency(p.caixa)} no caixa.`;
  $('movValor').value = valor || '';
  $('movDescricao').value = '';
  $('movDescricao').placeholder = EXEMPLO_MOV[tipo];
  $('movData').value = toISODateLocal(new Date());
  $('movConfirmar').textContent = def.acao;
  $('movFalta').hidden = true;

  document.querySelector('[data-mov-cat]').hidden = !def.lado;
  document.querySelector('[data-mov-conta]').hidden = !!def.lado;
  if (def.lado) setDropdownOptions('ddMovCategoria', categoriaProjetoOptions(def.lado), '');
  else {
    $('movContaRotulo').textContent = def.conta;
    setDropdownOptions('ddMovConta', lugarOptions(), 'conta');
  }

  openModal('modalProjMov');
  $('movValor').focus();
}

export function confirmMov() {
  const p = getProjetoById(ui.currentProjetoId);
  if (!p) return;
  const amount = parseFloat($('movValor').value);

  // Saída maior que o caixa: em vez de só recusar, oferece aportar a diferença.
  if (ui.movTipo === 'PROJ_SAIDA' && amount > p.caixa + 0.005) {
    const falta = Math.round((amount - p.caixa) * 100) / 100;
    $('movFaltaTexto').textContent = `O caixa tem ${formatCurrency(p.caixa)}. Faltam ${formatCurrency(falta)}.`;
    $('movFaltaAportar').textContent = `Aportar ${formatCurrency(falta)}`;
    $('movFaltaAportar').dataset.falta = String(falta);
    $('movFalta').hidden = false;
    return;
  }

  const conta = getDropdownValue('ddMovConta');
  const ok = registrarMovProjeto({
    projetoId: p.id,
    type: ui.movTipo,
    amount,
    description: $('movDescricao').value.trim(),
    categoryId: getDropdownValue('ddMovCategoria'),
    dateStr: $('movData').value,
    reservaId: conta && conta !== 'conta' ? conta : undefined,
  });
  if (ok) closeModal('modalProjMov');
}

export function aportarFalta() {
  openMovModal('PROJ_APORTE', Number($('movFaltaAportar').dataset.falta));
}

export function openEncerrarModal(situacao) {
  const p = getProjetoById(ui.currentProjetoId);
  if (!p) return;
  ui.encerrarSituacao = situacao;
  const k = calcularKpis(p);
  const finalizar = situacao === 'FINALIZADO';

  $('encTitulo').textContent = finalizar ? `Finalizar ${p.nome}` : `Cancelar ${p.nome}`;
  $('encSub').textContent = finalizar
    ? 'Confira o resultado. Os indicadores ficam guardados como estão hoje, e dá para reabrir depois.'
    : 'O projeto sai da lista ativa e fica separado dos finalizados. Dá para reabrir depois.';
  const linha = (rotulo, valor) => `<div class="row"><span>${rotulo}</span><span>${valor}</span></div>`;
  const sinal = v => (v < -0.005 ? '− ' : v > 0.005 ? '+ ' : '') + formatCurrency(Math.abs(v));
  $('encResumo').innerHTML = [
    linha('Aportado', formatCurrency(k.aportado)),
    linha('Retornos', formatCurrency(k.retornos)),
    linha('Saídas', formatCurrency(k.saidas)),
    linha('Resultado', sinal(k.resultado) + (k.rentabilidade !== null
      ? ` (${k.rentabilidade < 0 ? '−' : ''}${Math.abs(Math.round(k.rentabilidade * 100))}%)` : '')),
    linha('Duração', textoDuracao(k.duracaoMeses)),
    linha('No caixa agora', formatCurrency(p.caixa)),
  ].join('');

  $('encDestinoBloco').hidden = p.caixa <= 0.005;
  setDropdownOptions('ddEncDestino', lugarOptions(), 'conta');
  $('encConfirmar').textContent = finalizar ? 'Finalizar projeto' : 'Cancelar projeto';
  $('encConfirmar').className = finalizar ? 'primary' : 'danger';
  openModal('modalEncerrar');
}

export function confirmEncerrar() {
  const destino = getDropdownValue('ddEncDestino');
  const ok = encerrarProjeto(ui.currentProjetoId, ui.encerrarSituacao,
    destino && destino !== 'conta' ? destino : undefined);
  if (ok) closeModal('modalEncerrar');
}
