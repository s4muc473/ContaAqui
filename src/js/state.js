import { api } from './api.js';

export const SCHEMA_VERSION = 6;
// No servidor (Node) não há location: lá nunca é o modo de exemplo.
export const IS_DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

const STORAGE_KEY = IS_DEMO ? 'financeiro_data_demo' : 'financeiro_data';
const RESERVE_COLORS = ['#7c3aed', '#0d9488', '#ea580c', '#0369a1', '#db2777'];

export let state = {
  schemaVersion: SCHEMA_VERSION,
  profile: { name: '', color: '#16a34a' },
  account: 0,
  transactions: [],
  reserves: [],
  categories: [],
  cycleStartDay: 6,
};

export function setState(next) {
  state = next;
}

export function projecoesVazias() {
  return { ciclos: {}, reservas: {} };
}

export function newGoal() {
  return { enabled: false, targetAmount: 0, startCycle: '', endCycle: '' };
}

export function defaultProfile() {
  return { name: '', color: '#16a34a' };
}

export function defaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: defaultProfile(),
    account: 0,
    transactions: [],
    reserves: [
      { id: 'reserve-emergency', name: 'Reserva de Emergência', currentBalance: 0, color: '#7c3aed', goal: newGoal() },
    ],
    categories: [
      { id: 'cat-salario', name: 'Salário', type: 'ENTRY', color: '#15803d' },
      { id: 'cat-extra', name: 'Renda Extra', type: 'ENTRY', color: '#16a34a' },
      { id: 'cat-moradia', name: 'Moradia', type: 'EXPENSE', color: '#dc2626' },
      { id: 'cat-mercado', name: 'Mercado', type: 'EXPENSE', color: '#ea580c' },
      { id: 'cat-transporte', name: 'Transporte', type: 'EXPENSE', color: '#b45309' },
      { id: 'cat-lazer', name: 'Lazer', type: 'EXPENSE', color: '#db2777' },
    ],
    cycleStartDay: 6,
    projecoes: projecoesVazias(),
    provisoes: [],
    projetos: [],
  };
}

function migrateToV2(parsed) {
  parsed.categories = parsed.categories || [];
  parsed.budgets = (parsed.budgets || []).map(b => ({
    color: '#16a34a',
    targetAmount: 0,
    ...b,
    goal: b.goal || newGoal(),
  }));
  parsed.reserves = (parsed.reserves || []).map((r, i) => ({
    color: RESERVE_COLORS[i % RESERVE_COLORS.length],
    ...r,
    goal: r.goal || newGoal(),
  }));
  parsed.transactions = parsed.transactions || [];
  parsed.entryPool = parsed.entryPool || 0;
  parsed.cycleStartDay = parsed.cycleStartDay || 6;
}

// v3 acaba com os orçamentos: o dinheiro de todos eles vira uma conta só, e as
// alocações entre orçamentos deixam de existir porque não movem mais nada.
function migrateToV3(parsed) {
  const budgets = parsed.budgets || [];
  const reserveIds = new Set((parsed.reserves || []).map(r => r.id));

  parsed.account = (parsed.entryPool || 0) + budgets.reduce((a, b) => a + (b.currentBalance || 0), 0);
  parsed.transactions = (parsed.transactions || []).filter(t => {
    if (t.type !== 'ALLOCATION') return true;
    return reserveIds.has(t.toId);
  });
  parsed.profile = parsed.profile || defaultProfile();

  delete parsed.entryPool;
  delete parsed.budgets;
}

// v4 só acrescenta as projeções: nada existente muda de forma.
function migrateToV4(parsed) {
  parsed.projecoes = projecoesVazias();
}

// v5: provisionamento (entradas previstas, contas fixas e dívidas). Só acrescenta a
// lista; nenhum saldo muda.
function migrateToV5(parsed) {
  parsed.provisoes = [];
}

// v6: projetos (investimentos simples com caixa próprio). Só acrescenta a lista;
// nenhum saldo muda.
function migrateToV6(parsed) {
  parsed.projetos = [];
}

export function migrateState(parsed) {
  const v = parsed.schemaVersion || 1;
  if (v < 2) migrateToV2(parsed);
  if (v < 3) migrateToV3(parsed);
  if (v < 4) migrateToV4(parsed);
  if (v < 5) migrateToV5(parsed);
  if (v < 6) migrateToV6(parsed);

  const profile = parsed.profile || {};
  parsed.profile = {
    name: typeof profile.name === 'string' ? profile.name : '',
    color: profile.color || '#16a34a',
  };
  parsed.reserves = (parsed.reserves || []).map((r, i) => ({
    color: RESERVE_COLORS[i % RESERVE_COLORS.length],
    ...r,
    goal: r.goal || newGoal(),
  }));
  parsed.categories = parsed.categories || [];
  const proj = parsed.projecoes || {};
  parsed.projecoes = { ciclos: proj.ciclos || {}, reservas: proj.reservas || {} };
  parsed.provisoes = Array.isArray(parsed.provisoes) ? parsed.provisoes : [];
  parsed.projetos = Array.isArray(parsed.projetos) ? parsed.projetos : [];
  parsed.account = Number(parsed.account) || 0;
  parsed.cycleStartDay = parsed.cycleStartDay || 6;
  parsed.schemaVersion = SCHEMA_VERSION;
  return parsed;
}

export function isValidState(data) {
  return data && typeof data === 'object'
    && Array.isArray(data.transactions)
    && Array.isArray(data.reserves)
    && (data.categories === undefined || Array.isArray(data.categories));
}

/* ---------------- persistência ---------------- */

// Ligado quando havia dados salvos que não puderam ser lidos. Enquanto estiver
// ligado nada é gravado, para não substituir os dados do usuário por um estado vazio.
let readOnly = false;
let versaoServidor = 0;
let timer = null;
let gravando = false;
let mudouEnquantoGravava = false;
let aoMudarSync = null;

export function isReadOnly() {
  return readOnly;
}

export function onSync(callback) {
  aoMudarSync = callback;
}

function avisar(situacao, detalhe) {
  aoMudarSync?.(situacao, detalhe);
}

// Limpa o que o app guardou neste navegador, para não deixar resíduo de uma
// conta visível para a próxima que entrar no mesmo aparelho.
export function limparDadosLocais() {
  Object.keys(localStorage)
    .filter(chave => chave.startsWith('financeiro_data') && !chave.includes('_demo'))
    .forEach(chave => localStorage.removeItem(chave));
}

function gravarLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch (e) { console.warn('Erro ao salvar', e); }
}

export function saveState() {
  if (readOnly) return;
  if (IS_DEMO) { gravarLocal(); return; }
  clearTimeout(timer);
  timer = setTimeout(gravarNoServidor, 700);
}

export async function gravarNoServidor() {
  if (IS_DEMO || readOnly) return;
  if (gravando) { mudouEnquantoGravava = true; return; }

  gravando = true;
  avisar('salvando');
  try {
    const resposta = await api.gravarState(state, versaoServidor);
    versaoServidor = resposta.version;
    avisar('ok');
  } catch (e) {
    if (e.status === 409) {
      avisar('conflito');
    } else if (e.status === 401) {
      avisar('deslogado');
    } else {
      avisar('erro', e.message);
      clearTimeout(timer);
      timer = setTimeout(gravarNoServidor, 5000);
    }
  } finally {
    gravando = false;
    if (mudouEnquantoGravava) {
      mudouEnquantoGravava = false;
      saveState();
    }
  }
}

// A migração sobrescreve o localStorage, então guarda o JSON original uma vez
// por versão de origem: é a única forma de voltar atrás no aparelho do usuário.
function guardarBackupDaMigracao(bruto, versaoOrigem) {
  if (versaoOrigem >= SCHEMA_VERSION) return;
  const chave = `${STORAGE_KEY}_backup_v${versaoOrigem}`;
  try {
    if (!localStorage.getItem(chave)) localStorage.setItem(chave, bruto);
  } catch (e) { console.warn('Não foi possível guardar o backup da migração', e); }
}

function carregarLocal() {
  const salvo = localStorage.getItem(STORAGE_KEY);
  if (!salvo) return false;
  try {
    const parsed = JSON.parse(salvo);
    guardarBackupDaMigracao(salvo, parsed.schemaVersion || 1);
    state = migrateState(parsed);
    return true;
  } catch (e) {
    console.error('Não foi possível ler os dados salvos; eles foram preservados.', e);
    readOnly = true;
    return true;
  }
}

export async function loadState() {
  if (IS_DEMO) return carregarLocal();

  const resposta = await api.lerState();
  versaoServidor = resposta.version || 0;

  if (resposta.data) {
    state = migrateState(resposta.data);
    return true;
  }

  // Servidor vazio significa conta nova: começa zerada, e pronto.
  // Não aproveitamos o localStorage daqui — num app multiusuário o aparelho
  // pode ter sobra de outra conta, e isso jogaria os dados de um no outro.
  // Para trazer dados antigos existe a importação de arquivo, na aba Dados.
  return false;
}

export async function recarregarDoServidor() {
  const resposta = await api.lerState();
  versaoServidor = resposta.version || 0;
  if (resposta.data) state = migrateState(resposta.data);
  return !!resposta.data;
}
