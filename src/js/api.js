async function pedir(metodo, url, corpo) {
  let resposta;
  try {
    resposta = await fetch(url, {
      method: metodo,
      headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      credentials: 'same-origin',
    });
  } catch (e) {
    const erro = new Error('Sem conexão com o servidor');
    erro.offline = true;
    throw erro;
  }

  let dados = null;
  try { dados = await resposta.json(); } catch (e) { /* resposta sem corpo */ }

  if (!resposta.ok) {
    const erro = new Error(dados?.erro || `Erro ${resposta.status}`);
    erro.status = resposta.status;
    erro.dados = dados;
    throw erro;
  }
  return dados;
}

export const api = {
  status: () => pedir('GET', '/api/auth/status'),
  registrar: (username, password, codigo) => pedir('POST', '/api/auth/register', { username, password, codigo }),
  login: (username, password) => pedir('POST', '/api/auth/login', { username, password }),
  logout: () => pedir('POST', '/api/auth/logout'),
  trocarSenha: (currentPassword, newPassword) => pedir('POST', '/api/auth/password', { currentPassword, newPassword }),
  lerState: () => pedir('GET', '/api/state'),
  gravarState: (data, version) => pedir('PUT', '/api/state', { data, version }),
};

// Acessos de API (aba API). Só funcionam com a sessão do navegador.
export const acessosApi = {
  listar: () => pedir('GET', '/api/acessos'),
  criar: dados => pedir('POST', '/api/acessos', dados),
  editar: (id, dados) => pedir('PATCH', `/api/acessos/${encodeURIComponent(id)}`, dados),
  revogar: id => pedir('DELETE', `/api/acessos/${encodeURIComponent(id)}`),
  usos: id => pedir('GET', `/api/acessos/${encodeURIComponent(id)}/usos`),
};
