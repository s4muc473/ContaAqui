// Aba API: acessos que agentes de IA e programas usam no lugar do login.
// Fala só com /api/acessos (sessão do navegador). O token em claro aparece uma
// única vez, logo depois de criado, e nunca fica guardado no app.
import { $, escapeHtml, showToast } from './utils.js';
import { acessosApi } from './api.js';
import { IS_DEMO } from './state.js';
import { closeModal } from './modals.js';

const ROTULO_MODULO = {
  lancamentos: 'Lançamentos', reservas: 'Reservas', provisoes: 'Provisionamento',
  projetos: 'Projetos', categorias: 'Categorias',
};

const tela = { acessos: [], modulos: Object.keys(ROTULO_MODULO), editando: null, permissao: 'leitura', excluir: {} };

const origem = () => location.origin;
const dataCurta = iso => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
const isoDia = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const emDias = n => isoDia(new Date(Date.now() + n * 864e5));

function quandoUsou(iso) {
  if (!iso) return 'nunca usado';
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 2) return 'usado agora';
  if (min < 60) return `usado há ${min} min`;
  if (min < 48 * 60) return `usado há ${Math.round(min / 60)} h`;
  return `usado em ${dataCurta(iso)}`;
}

function linhaHtml(a) {
  const escrita = a.permissao === 'escrita';
  const dias = Math.ceil((new Date(a.expiraEm) - Date.now()) / 864e5);
  return `
    <button class="linha" data-acesso="${escapeHtml(a.id)}">
      <span class="history-icon ${escrita ? 'out' : 'in'}"><i class="fas fa-${escrita ? 'pen' : 'eye'}" aria-hidden="true"></i></span>
      <span class="prov-corpo">
        <span class="prov-l1">
          <span class="desc">${escapeHtml(a.nome)}</span>
          <span class="prov-selo${escrita ? '' : ' feito'}">${escrita ? 'escrita' : 'leitura'}</span>
        </span>
        <span class="prov-l2">
          <span class="history-date">${escapeHtml(a.inicio)}… · ${dias <= 7 ? `<span class="atraso">vence em ${dias} ${dias === 1 ? 'dia' : 'dias'}</span>` : `até ${dataCurta(a.expiraEm)}`} · ${quandoUsou(a.ultimoUso)}</span>
        </span>
      </span>
      <i class="fas fa-chevron-right chev" aria-hidden="true"></i>
    </button>`;
}

function desenhar() {
  const lista = $('apiLista');
  const escrita = tela.acessos.filter(a => a.permissao === 'escrita').length;
  $('apiQtd').textContent = String(tela.acessos.length);
  $('apiQtdEscrita').textContent = String(escrita);
  $('apiQtdLeitura').textContent = String(tela.acessos.length - escrita);

  if (IS_DEMO) {
    $('novoAcessoBtn').hidden = true;
    lista.innerHTML = '<div class="empty-state"><i class="fas fa-plug" aria-hidden="true"></i><p>Acessos de API não existem no modo de exemplo. Entre na sua conta para criar.</p></div>';
    return;
  }
  lista.innerHTML = tela.acessos.length
    ? tela.acessos.map(linhaHtml).join('')
    : `<div class="empty-state"><i class="fas fa-plug" aria-hidden="true"></i>
        <p>Nenhum acesso ainda. Crie um para o Claude Code ou outro agente usar o MyCoin com o seu token.</p>
        <button class="mk-btn pri" data-vazio-acao="novoAcessoBtn"><i class="fas fa-plus" aria-hidden="true"></i> Criar acesso</button></div>`;
  lista.querySelectorAll('[data-acesso]').forEach(btn => btn.addEventListener('click', () => abrirAcesso(btn.dataset.acesso)));
  lista.querySelector('[data-vazio-acao]')?.addEventListener('click', () => abrirAcesso(null));
}

export async function renderApi() {
  if (IS_DEMO) { desenhar(); return; }
  try {
    const r = await acessosApi.listar();
    tela.acessos = r.acessos;
    tela.modulos = r.modulos;
  } catch (e) {
    showToast(e.message);
  }
  desenhar();
}

/* ---------- modal de acesso ---------- */
function escolherPermissao(valor) {
  tela.permissao = valor;
  document.querySelectorAll('[data-acesso-perm]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.acessoPerm === valor)));
  $('acessoExcluir').hidden = valor !== 'escrita';
}

function desenharModulos() {
  $('acessoModulos').innerHTML = tela.modulos.map(m => `
    <div class="modulo-linha">
      <span class="modulo-nome" id="mod-${m}">${ROTULO_MODULO[m] || m}</span>
      <div class="tema-toggle sim-nao" role="group" aria-labelledby="mod-${m}">
        <button type="button" data-mod="${m}" data-valor="nao" aria-pressed="${!tela.excluir[m]}">Não</button>
        <button type="button" data-mod="${m}" data-valor="sim" aria-pressed="${!!tela.excluir[m]}">Sim</button>
      </div>
    </div>`).join('');
  $('acessoModulos').querySelectorAll('[data-mod]').forEach(b => b.addEventListener('click', () => {
    tela.excluir[b.dataset.mod] = b.dataset.valor === 'sim';
    desenharModulos();
  }));
}

async function abrirAcesso(id) {
  const a = id ? tela.acessos.find(x => x.id === id) : null;
  tela.editando = a?.id || null;
  tela.excluir = { ...(a?.excluir || {}) };
  $('acessoTitulo').textContent = a ? 'Editar acesso' : 'Novo acesso';
  $('acessoNome').value = a?.nome || '';
  $('acessoValidade').min = emDias(1);
  $('acessoValidade').max = emDias(365);
  $('acessoValidade').value = a ? isoDia(new Date(a.expiraEm)) : emDias(90);
  $('acessoSalvar').textContent = a ? 'Salvar' : 'Criar acesso';
  $('acessoRevogar').hidden = !a;
  escolherPermissao(a?.permissao || 'leitura');
  desenharModulos();
  $('acessoUsosBloco').hidden = !a;
  $('acessoUsos').innerHTML = '';
  $('modalAcesso').classList.add('open');
  if (!a) { $('acessoNome').focus(); return; }

  try {
    const { usos } = await acessosApi.usos(a.id);
    $('acessoUsos').innerHTML = usos.length
      ? usos.slice(0, 8).map(u => `
        <div class="uso-linha">
          <span class="desc">${escapeHtml(u.acao.replace(/_/g, ' '))}</span>
          <span class="history-date${u.resultado === 'ok' ? '' : ' atraso'}">${u.resultado === 'ok' ? '' : 'recusado · '}${new Date(u.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
        </div>`).join('')
      : '<p class="modal-sub">Nenhuma alteração feita por este acesso ainda.</p>';
  } catch (e) { /* lista de usos é só informativa */ }
}

async function salvarAcesso() {
  const dados = {
    nome: $('acessoNome').value.trim(),
    permissao: tela.permissao,
    excluir: tela.excluir,
    expiraEm: $('acessoValidade').value,
  };
  if (!dados.nome) { showToast('Dê um nome ao acesso.'); return; }
  const botao = $('acessoSalvar');
  botao.disabled = true;
  try {
    if (tela.editando) {
      await acessosApi.editar(tela.editando, dados);
      closeModal('modalAcesso');
      showToast('Acesso atualizado. Vale na próxima chamada do agente.');
    } else {
      const { token } = await acessosApi.criar(dados);
      closeModal('modalAcesso');
      mostrarToken(token);
    }
    await renderApi();
  } catch (e) {
    showToast(e.message);
  } finally {
    botao.disabled = false;
  }
}

async function revogarAcesso() {
  const a = tela.acessos.find(x => x.id === tela.editando);
  if (!a || !confirm(`Revogar "${a.nome}"? O agente perde o acesso na hora.`)) return;
  try {
    await acessosApi.revogar(a.id);
    closeModal('modalAcesso');
    showToast('Acesso revogado.');
    await renderApi();
  } catch (e) { showToast(e.message); }
}

/* ---------- token e guia ---------- */
function mostrarToken(token) {
  $('tokenValor').textContent = token;
  $('tokenComando').textContent = `claude mcp add --transport http mycoin ${origem()}/mcp --header "Authorization: Bearer ${token}"`;
  $('tokenMcpUrl').textContent = `${origem()}/mcp`;
  $('tokenCabecalho').textContent = `Bearer ${token}`;
  $('modalToken').classList.add('open');
}

// Ao fechar, o token sai da página: não fica no DOM depois de copiado.
function limparToken() {
  for (const id of ['tokenValor', 'tokenComando', 'tokenCabecalho']) $(id).textContent = '';
}

function fecharToken() {
  limparToken();
  closeModal('modalToken');
}

async function copiar(idElemento) {
  const texto = $(idElemento).textContent;
  try {
    await navigator.clipboard.writeText(texto);
    showToast('Copiado.');
  } catch (e) {
    const sel = window.getSelection();
    const faixa = document.createRange();
    faixa.selectNodeContents($(idElemento));
    sel.removeAllRanges();
    sel.addRange(faixa);
    showToast('Selecionado: copie com Ctrl+C.');
  }
}

export function wireApi() {
  $('novoAcessoBtn').addEventListener('click', () => abrirAcesso(null));
  $('apiGuiaBtn').addEventListener('click', () => {
    $('guiaMcp').textContent = `${origem()}/mcp`;
    $('guiaApi').textContent = `${origem()}/api/v1`;
    $('modalApiGuia').classList.add('open');
  });
  $('guiaFechar').addEventListener('click', () => closeModal('modalApiGuia'));
  document.querySelectorAll('[data-acesso-perm]').forEach(b => b.addEventListener('click', () => escolherPermissao(b.dataset.acessoPerm)));
  $('acessoCancelar').addEventListener('click', () => closeModal('modalAcesso'));
  $('acessoSalvar').addEventListener('click', salvarAcesso);
  $('acessoRevogar').addEventListener('click', revogarAcesso);
  $('tokenPronto').addEventListener('click', fecharToken);
  document.querySelectorAll('[data-copiar]').forEach(b => b.addEventListener('click', () => copiar(b.dataset.copiar)));
  // Fechou por Esc ou clique fora: o token sai da página do mesmo jeito.
  new MutationObserver(() => {
    if (!$('modalToken').classList.contains('open')) limparToken();
  }).observe($('modalToken'), { attributes: true, attributeFilter: ['class'] });
}
