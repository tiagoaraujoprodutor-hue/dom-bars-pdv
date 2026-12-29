// Servidor do Talão do rifeiro: contas separadas por rifeiro. Sem dependências (Node 22.13+).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), C = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const scrypt = promisify(C.scrypt);

const DADOS = process.env.DADOS || path.join(__dirname, 'dados');
fs.mkdirSync(DADOS, { recursive: true });
const db = new DatabaseSync(path.join(DADOS, 'talao.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS contas(id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, nome TEXT NOT NULL, fone TEXT NOT NULL DEFAULT '', senha TEXT NOT NULL,
  papel TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1, vence TEXT NOT NULL DEFAULT '', trocar INTEGER NOT NULL DEFAULT 1, criado INTEGER NOT NULL, acesso INTEGER, rev INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessoes(token TEXT PRIMARY KEY, conta TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE, expira INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS docs(conta TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE, id TEXT NOT NULL, ver INTEGER NOT NULL, dados TEXT NOT NULL, PRIMARY KEY(conta,id));`);
const q = Object.fromEntries(Object.entries({
  porLogin: 'SELECT * FROM contas WHERE login=?', porId: "SELECT * FROM contas WHERE id=? AND papel='rifeiro'",
  sessao: 'SELECT c.*, s.token FROM sessoes s JOIN contas c ON c.id=s.conta WHERE s.token=? AND s.expira>?',
  novaSessao: 'INSERT INTO sessoes VALUES(?,?,?)', sai: 'DELETE FROM sessoes WHERE token=?', saiTodas: 'DELETE FROM sessoes WHERE conta=? AND token<>?', limpa: 'DELETE FROM sessoes WHERE expira<?',
  acesso: 'UPDATE contas SET acesso=? WHERE id=?', senha: 'UPDATE contas SET senha=?, trocar=? WHERE id=?',
  cria: 'INSERT INTO contas(id,login,nome,fone,senha,papel,vence,trocar,criado) VALUES(?,?,?,?,?,?,?,?,?)',
  edita: 'UPDATE contas SET login=?, nome=?, fone=?, vence=?, ativo=? WHERE id=?', apaga: "DELETE FROM contas WHERE id=? AND papel='rifeiro'",
  lista: "SELECT id,login,nome,fone,ativo,vence,criado,acesso FROM contas WHERE papel='rifeiro' ORDER BY nome COLLATE NOCASE",
  docs: 'SELECT id,ver,dados FROM docs WHERE conta=?', doc: 'SELECT ver FROM docs WHERE conta=? AND id=?', qtd: 'SELECT count(*) n FROM docs WHERE conta=?',
  poe: 'INSERT INTO docs VALUES(?,?,?,?) ON CONFLICT(conta,id) DO UPDATE SET ver=excluded.ver, dados=excluded.dados', tira: 'DELETE FROM docs WHERE conta=? AND id=?',
  rev: 'UPDATE contas SET rev=rev+1 WHERE id=? RETURNING rev'
}).map(([k, s]) => [k, db.prepare(s)]));

const erro = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
const sha = s => C.createHash('sha256').update(s).digest('hex');
const hash = async s => { const sal = C.randomBytes(16); return sal.toString('hex') + ':' + (await scrypt(s, sal, 32)).toString('hex'); };
const confere = async (s, h) => { const [sal, k] = h.split(':'); return C.timingSafeEqual(await scrypt(s, Buffer.from(sal, 'hex'), 32), Buffer.from(k, 'hex')); };
const gera = (n = 8) => Array.from({ length: n }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[C.randomInt(31)]).join('');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const txt = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const bloqueio = c => c.papel === 'admin' ? '' : !c.ativo ? 'Seu acesso está pausado. Fale com quem te cadastrou.' : c.vence && c.vence < hoje() ? 'Seu acesso venceu. Fale com quem te cadastrou para renovar.' : '';
const publico = c => ({ id: c.id, nome: c.nome, login: c.login, papel: c.papel, trocar: !!c.trocar, vence: c.vence });
const FALSO = hash('conta inexistente');

/* limite de tentativas de senha */
const falhas = new Map(), JANELA = 15 * 60e3;
const travado = (k, max) => { const f = falhas.get(k); if (f && f.ate < Date.now()) falhas.delete(k); return (falhas.get(k)?.n || 0) >= max; };
const falhou = k => { const f = falhas.get(k) || { n: 0, ate: Date.now() + JANELA }; f.n++; falhas.set(k, f); };
setInterval(() => { for (const [k, f] of falhas) if (f.ate < Date.now()) falhas.delete(k); q.limpa.run(Date.now()); }, JANELA).unref();

function validaConta(b) {
  const login = txt(b.login, 60).toLowerCase(), nome = txt(b.nome, 60), fone = txt(b.fone, 30), vence = txt(b.vence, 10);
  if (!nome) throw erro(400, 'Escreva o nome do rifeiro.');
  if (!/^[a-z0-9._@+-]{3,60}$/.test(login)) throw erro(400, 'O usuário precisa de 3 letras ou números, sem espaço nem acento.');
  if (vence && !/^\d{4}-\d\d-\d\d$/.test(vence)) throw erro(400, 'Data de vencimento inválida.');
  return { login, nome, fone, vence };
}
function validaDoc(id, d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw erro(400, 'Dados inválidos.');
  if (id === 'cfg') return;
  if (id.startsWith('f-')) { if (typeof d.foto !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d.foto)) throw erro(400, 'Foto inválida.'); return; }
  if (d.id !== id || typeof d.nome !== 'string' || !d.nome || !Number.isInteger(d.preco) || d.preco <= 0 || !Number.isInteger(d.total) || d.total < 1 || d.total > 1000 || ![0, 1].includes(d.ini) || !d.vendas || typeof d.vendas !== 'object') throw erro(400, 'Rifa inválida.');
  const vistos = new Set();
  for (const v of Object.values(d.vendas)) {
    if (!v || typeof v.nome !== 'string' || !Array.isArray(v.nums) || !v.nums.length) throw erro(400, 'Anotação inválida.');
    for (const n of v.nums) {
      if (!Number.isInteger(n) || n < d.ini || n > d.ini + d.total - 1) throw erro(400, 'Número fora da rifa.');
      if (vistos.has(n)) throw erro(400, 'O número ' + n + ' está em duas anotações.');
      vistos.add(n);
    }
  }
}
function resumo(id) {
  let rifas = 0, vendidos = 0;
  for (const l of q.docs.all(id)) if (l.id !== 'cfg' && !l.id.startsWith('f-')) { rifas++; for (const v of Object.values(JSON.parse(l.dados).vendas)) vendidos += v.nums.length; }
  return { rifas, vendidos };
}
const loginLivre = (login, id) => { const c = q.porLogin.get(login); if (c && c.id !== id) throw erro(409, 'Já existe alguém com esse usuário.'); };

const COOKIE = { rifeiro: 'sessao', admin: 'sessao_adm' };
const publicas = {
  'POST entrar': async ({ b, ip, res, seguro, area }) => {
    const login = txt(b.login, 60).toLowerCase(), senha = typeof b.senha === 'string' ? b.senha.slice(0, 200) : '';
    if (travado('l:' + login, 10) || travado('i:' + ip, 40)) throw erro(429, 'Muitas tentativas. Espere 15 minutos e tente de novo.');
    const c = q.porLogin.get(login), ok = await confere(senha, c ? c.senha : await FALSO);
    if (!c || !ok || c.papel !== area) { // cada entrada só aceita o seu tipo de conta
      falhou('l:' + login); falhou('i:' + ip); throw erro(401, 'Usuário ou senha errados.'); }
    falhas.delete('l:' + login);
    const m = bloqueio(c); if (m) throw erro(403, m);
    const t = C.randomBytes(32).toString('hex'), dias = 60;
    q.novaSessao.run(sha(t), c.id, Date.now() + dias * 864e5); q.acesso.run(Date.now(), c.id);
    res.setHeader('set-cookie', `${COOKIE[area]}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${dias * 86400}${seguro ? '; Secure' : ''}`);
    return publico(c);
  }
};
const logado = {
  'GET eu': ({ c }) => publico(c),
  'POST sair': ({ c, res, area }) => { q.sai.run(c.token); res.setHeader('set-cookie', COOKIE[area] + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); return {}; },
  'POST senha': async ({ c, b }) => {
    if (travado('s:' + c.id, 10)) throw erro(429, 'Muitas tentativas. Espere 15 minutos e tente de novo.');
    if (typeof b.atual !== 'string' || !await confere(b.atual.slice(0, 200), c.senha)) { falhou('s:' + c.id); throw erro(400, 'A senha atual não confere.'); }
    if (typeof b.nova !== 'string' || b.nova.length < 6 || b.nova.length > 200) throw erro(400, 'A senha nova precisa de pelo menos 6 caracteres.');
    if (b.nova === b.atual) throw erro(400, 'Escolha uma senha diferente da atual.');
    q.senha.run(await hash(b.nova), 0, c.id); q.saiTodas.run(c.id, c.token); return publico({ ...c, trocar: 0 });
  }
};
const rifeiro = {
  'GET docs': ({ c, url }) => url.searchParams.get('rev') === String(c.rev) ? { rev: c.rev, igual: true } : { rev: c.rev, docs: q.docs.all(c.id).map(d => url.searchParams.getAll('tem').includes(d.id + ':' + d.ver) ? { id: d.id, ver: d.ver } : { id: d.id, ver: d.ver, dados: JSON.parse(d.dados) }) },
  'PUT docs/:id': ({ c, id, b }) => {
    validaDoc(id, b.dados);
    const at = q.doc.get(c.id, id)?.ver || 0;
    if (at !== (b.ver || 0)) throw erro(409, 'Outro aparelho mudou esta rifa.');
    if (!at && q.qtd.get(c.id).n >= 600) throw erro(400, 'Limite de 300 rifas. Apague as antigas.');
    q.poe.run(c.id, id, at + 1, JSON.stringify(b.dados)); return { ver: at + 1, rev: q.rev.get(c.id).rev };
  },
  'DELETE docs/:id': ({ c, id }) => { q.tira.run(c.id, id); return { rev: q.rev.get(c.id).rev }; }
};
const admin = {
  'GET rifeiros': () => q.lista.all().map(r => ({ ...r, ativo: !!r.ativo, ...resumo(r.id) })),
  'POST rifeiros': async ({ b }) => {
    const d = validaConta(b); loginLivre(d.login);
    const id = C.randomUUID(), senha = gera(), h = await hash(senha); loginLivre(d.login);
    q.cria.run(id, d.login, d.nome, d.fone, h, 'rifeiro', d.vence, 1, Date.now()); return { id, senha };
  },
  'PUT rifeiros/:id': ({ id, b }) => {
    if (!q.porId.get(id)) throw erro(404, 'Rifeiro não encontrado.');
    const d = validaConta(b); loginLivre(d.login, id); q.edita.run(d.login, d.nome, d.fone, d.vence, b.ativo === false ? 0 : 1, id); return {};
  },
  'POST rifeiros/:id/senha': async ({ id }) => {
    if (!q.porId.get(id)) throw erro(404, 'Rifeiro não encontrado.');
    const senha = gera(); q.senha.run(await hash(senha), 1, id); q.saiTodas.run(id, ''); return { senha };
  },
  'DELETE rifeiros/:id': ({ id }) => { if (!q.apaga.run(id).changes) throw erro(404, 'Rifeiro não encontrado.'); return {}; }
};

const LIM = 400 * 1024;
const corpo = req => new Promise((ok, no) => {
  let n = 0; const p = [];
  req.on('data', d => { n += d.length; if (n <= LIM) p.push(d); });
  req.on('end', () => { if (n > LIM) return no(erro(413, 'Dados grandes demais.')); try { const j = n ? JSON.parse(Buffer.concat(p)) : {}; ok(j && typeof j === 'object' ? j : {}); } catch { no(erro(400, 'Dados inválidos.')); } });
  req.on('error', no);
});
async function api(req, res, url) {
  const area = url.pathname.startsWith('/admin/') ? 'admin' : 'rifeiro';
  const m = url.pathname.slice(area === 'admin' ? 11 : 5).match(/^([a-z]+)(?:\/([A-Za-z0-9-]{1,64}))?(?:\/([a-z]+))?$/); if (!m) throw erro(404, 'Não encontrado.');
  const rota = `${req.method} ${m[1]}${m[2] ? '/:id' : ''}${m[3] ? '/' + m[3] : ''}`;
  if (req.method !== 'GET') {
    const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) throw erro(403, 'Origem não permitida.');
    if (req.method !== 'DELETE' && !/^application\/json/.test(req.headers['content-type'] || '')) throw erro(415, 'Envie JSON.');
  }
  const x = { res, url, area, id: m[2], b: req.method === 'GET' ? {} : await corpo(req), seguro: req.headers['x-forwarded-proto'] === 'https', ip: (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress };
  if (publicas[rota]) return publicas[rota](x);
  const t = new RegExp(`(?:^|;\\s*)${COOKIE[area]}=([a-f0-9]{64})`).exec(req.headers.cookie || '')?.[1];
  const c = x.c = t && q.sessao.get(sha(t), Date.now()); if (!c || c.papel !== area) throw erro(401, 'Entre de novo.', { sair: true });
  const bl = bloqueio(c); if (bl && rota !== 'POST sair') throw erro(403, bl, { sair: true });
  if (logado[rota]) return logado[rota](x);
  if (c.trocar) throw erro(403, 'Troque a senha antes de continuar.');
  const mapa = area === 'admin' ? admin : rifeiro;
  if (!mapa[rota]) throw erro(404, 'Não encontrado.');
  return mapa[rota](x);
}

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${C.createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
const CSP = `default-src 'none'; script-src 'self' ${hashes}; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const arquivos = { '/': [Buffer.from(html), 'text/html; charset=utf-8'] }; arquivos['/admin/'] = arquivos['/'];
for (const [f, t] of [['sw.js', 'text/javascript'], ['manifest.webmanifest', 'application/manifest+json'], ['icon-192.png', 'image/png'], ['icon-512.png', 'image/png']]) arquivos['/' + f] = [fs.readFileSync(path.join(__dirname, f)), t];

const servidor = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('cache-control', 'no-cache');
  if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('strict-transport-security', 'max-age=31536000');
  const manda = (s, o) => { res.writeHead(s, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/saude') return manda(200, { ok: true });
    if (url.pathname === '/admin') { res.writeHead(302, { location: '/admin/' }); return res.end(); }
    if (/^\/(admin\/)?api\//.test(url.pathname)) return manda(200, await api(req, res, url));
    const a = arquivos[url.pathname]; if (!a || !['GET', 'HEAD'].includes(req.method)) return manda(404, { erro: 'Não encontrado.' });
    res.writeHead(200, { 'content-type': a[1], 'content-security-policy': CSP }); res.end(a[0]);
  } catch (e) { if (!e.status) console.error(e); if (!res.headersSent) manda(e.status || 500, { erro: e.status ? e.message : 'Erro no servidor. Tente de novo.', ...e.extra }); }
});

/* cópia diária do banco, guarda as 7 últimas */
function copia() {
  const dir = path.join(DADOS, 'copias'), alvo = path.join(dir, `talao-${hoje()}.db`); fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(alvo)) db.prepare('VACUUM INTO ?').run(alvo);
  for (const f of fs.readdirSync(dir).sort().slice(0, -7)) fs.unlinkSync(path.join(dir, f));
}
async function inicia(porta = process.env.PORT || 3000) {
  if (!db.prepare("SELECT 1 FROM contas WHERE papel='admin'").get()) {
    const login = (process.env.ADMIN_LOGIN || 'admin').trim().toLowerCase(), dada = process.env.ADMIN_SENHA, senha = dada || gera(12);
    q.cria.run(C.randomUUID(), login, 'Administrador', '', await hash(senha), 'admin', '', dada ? 0 : 1, Date.now());
    console.log(`Administrador criado. Usuário: ${login}${dada ? '' : `  Senha provisória: ${senha}`}`);
  }
  const tenta = () => { try { copia(); } catch (e) { console.error('Cópia diária falhou:', e.message); } }; tenta(); setInterval(tenta, 36e5).unref();
  await new Promise(r => servidor.listen(porta, r)); console.log(`Talão no ar na porta ${servidor.address().port}. Rifeiros: /  Administrador: /admin`); return servidor;
}
module.exports = { inicia };
if (require.main === module) inicia();
