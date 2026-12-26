// Datas do app são do horário de Brasília (ciclo, "hoje", vencimentos). Na Vercel o
// relógio é UTC: sem isto, um lançamento às 22h cairia no dia seguinte.
process.env.TZ = 'America/Sao_Paulo';

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

require('./server/env').loadLocalEnv();

const { limitarPorIp, MIN } = require('./server/limites');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Cabeçalhos de segurança em tudo que sai do Express. Os estáticos servidos pela
// Vercel recebem os mesmos pelo vercel.json.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (process.env.VERCEL) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) res.set('Cache-Control', 'no-store');
  next();
});

// Só a gravação do state precisa de corpo grande; o resto aceita no máximo 64 KB.
app.use('/api/state', express.json({ limit: '4mb' }));
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

// Limite geral por IP em toda a API. O app grava com debounce, então 300 chamadas
// em 5 minutos sobra para uso normal e corta robô ou agente em loop.
app.use(['/api', '/mcp'], limitarPorIp({ prefixo: 'api', max: 300, janelaMs: 5 * MIN }));

// Diagnóstico: só diz se está configurado. Nomes de variáveis e de banco não
// saem daqui, porque são pistas para quem tenta atacar.
app.get('/api/health', (req, res) => {
  res.json({ ok: !!process.env.MONGODB_URI && !!process.env.JWT_SECRET });
});

app.use('/api/auth', require('./server/routes/auth'));
app.use('/api/state', require('./server/routes/state'));
app.use('/api/acessos', require('./server/routes/acessos'));
app.use('/api/v1', require('./server/routes/v1'));

app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));

// MCP para agentes de IA, com os mesmos acessos e operações da API.
app.use('/mcp', require('./server/mcp'));

// Só o que é público do front é servido: o código do cliente e os ícones.
// Nada fora dessa lista sai do servidor, para não expor .env nem server/.
const ARQUIVOS_PUBLICOS = new Set([
  '/index.html',
  '/manifest.webmanifest',
  '/sw.js',
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
]);

app.use('/src', express.static(path.join(__dirname, 'src'), { maxAge: 0 }));

app.get('*', (req, res) => {
  const alvo = ARQUIVOS_PUBLICOS.has(req.path) ? req.path : '/index.html';
  res.sendFile(path.join(__dirname, alvo));
});

app.use((err, req, res, next) => {
  // Erros do próprio cliente (corpo grande demais, JSON inválido) não são falha do servidor.
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ erro: err.status === 413 ? 'Conteúdo grande demais' : 'Requisição inválida' });
  }
  const faltaConfig = /MONGODB_URI|JWT_SECRET/.test(err.message || '');
  console.error('Erro na API:', err);
  res.status(faltaConfig ? 503 : 500).json({
    erro: faltaConfig ? 'Servidor sem configuração: ' + err.message : 'Erro interno',
  });
});

if (require.main === module) {
  const porta = process.env.PORT || 3000;
  app.listen(porta, () => console.log(`MyCoin em http://localhost:${porta}`));
}

module.exports = app;
