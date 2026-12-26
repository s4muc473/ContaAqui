// Tema claro/escuro. É preferência do aparelho (localStorage), não da conta: cada
// tela tem sua luz, e o tema precisa valer antes do login. O <head> do index.html
// aplica a mesma regra antes do primeiro desenho, para a tela não piscar clara.
const CHAVE = 'mycoin_tema';
const ESCURO_NO_SISTEMA = matchMedia('(prefers-color-scheme: dark)');
const OPCOES = ['claro', 'escuro', 'auto'];

export function temaEscolhido() {
  const salvo = localStorage.getItem(CHAVE);
  return OPCOES.includes(salvo) ? salvo : 'auto';
}

export function temaEfetivo() {
  const escolhido = temaEscolhido();
  if (escolhido !== 'auto') return escolhido;
  return ESCURO_NO_SISTEMA.matches ? 'escuro' : 'claro';
}

function aplicar() {
  const efetivo = temaEfetivo();
  document.documentElement.dataset.tema = efetivo;

  const escolhido = temaEscolhido();
  document.querySelectorAll('[data-tema-opcao]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.temaOpcao === escolhido));
  });
  const atalho = document.getElementById('temaBtn');
  if (atalho) {
    const vaiPara = efetivo === 'escuro' ? 'claro' : 'escuro';
    atalho.setAttribute('aria-label', `Mudar para o tema ${vaiPara}`);
    atalho.title = `Tema ${vaiPara}`;
    atalho.innerHTML = `<i class="fas fa-${efetivo === 'escuro' ? 'sun' : 'moon'}" aria-hidden="true"></i>`;
  }
  // Os gráficos leem as cores ao serem criados: quem desenha escuta e redesenha.
  window.dispatchEvent(new CustomEvent('mycoin:tema', { detail: efetivo }));
}

export function definirTema(tema) {
  if (!OPCOES.includes(tema)) return;
  try { localStorage.setItem(CHAVE, tema); } catch (e) { /* modo privado: vale só nesta visita */ }
  aplicar();
}

export function alternarTema() {
  definirTema(temaEfetivo() === 'escuro' ? 'claro' : 'escuro');
}

export function iniciarTema() {
  ESCURO_NO_SISTEMA.addEventListener('change', () => {
    if (temaEscolhido() === 'auto') aplicar();
  });
  aplicar();
}
