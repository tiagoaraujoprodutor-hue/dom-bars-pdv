const { test, before, after } = require('node:test'), A = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'talao-')); process.env.ADMIN_LOGIN = 'chefe'; process.env.ADMIN_SENHA = 'chefe-teste';
let s, base;
before(async () => { s = await require('./server.js').inicia(0); base = `http://127.0.0.1:${s.address().port}`; });
after(() => { s.closeAllConnections(); s.close(); });
const cli = (area = '') => { let ck = ''; return async (m, u, b, h = {}) => { const r = await fetch(base + area + '/api/' + u, { method: m, headers: { ...(b ? { 'content-type': 'application/json' } : {}), cookie: ck, ...h }, body: b && JSON.stringify(b) }); const c = r.headers.get('set-cookie'); if (c) ck = c.split(';')[0]; return { s: r.status, j: await r.json() }; }; };
const rifa = (id, vendas = {}) => ({ id, nome: 'Cesta', preco: 1000, total: 100, ini: 0, vendas });
async function novo(adm, login, extra) { const r = await adm('POST', 'rifeiros', { nome: login, login, ...extra }); const c = cli(); A.equal((await c('POST', 'entrar', { login, senha: r.j.senha })).s, extra?.vence ? 403 : 200); return { id: r.j.id, senha: r.j.senha, c }; }
const chefe = async () => { const a = cli('/admin'); A.equal((await a('POST', 'entrar', { login: 'Chefe ', senha: 'chefe-teste' })).s, 200); return a; };

test('sem login não passa', async () => { for (const u of ['docs', 'rifeiros', 'eu']) A.equal((await cli()('GET', u)).s, 401); });
test('cada rifeiro só vê e só muda o que é dele', async () => {
  const adm = await chefe(), z = await novo(adm, 'zeca'), m = await novo(adm, 'maria');
  A.equal((await z.c('GET', 'docs')).s, 403, 'troca de senha obrigatória');
  for (const r of [z, m]) A.equal((await r.c('POST', 'senha', { atual: r.senha, nova: 'nova-senha' })).s, 200);
  A.equal((await z.c('PUT', 'docs/r1', { dados: rifa('r1', { a: { nome: 'Ana', nums: [7], pago: false } }), ver: 0 })).s, 200);
  A.deepEqual((await m.c('GET', 'docs')).j.docs, []);
  A.equal((await m.c('PUT', 'docs/r1', { dados: rifa('r1'), ver: 0 })).s, 200, 'mesmo id em outra conta não colide');
  await m.c('DELETE', 'docs/r1');
  A.equal((await z.c('GET', 'docs')).j.docs[0].dados.vendas.a.nome, 'Ana');
  A.equal((await z.c('GET', 'rifeiros')).s, 404); A.equal((await z.c('POST', 'rifeiros', { nome: 'x', login: 'xxx' })).s, 404); A.equal((await z.c('DELETE', 'rifeiros/' + m.id)).s, 404);
  A.equal((await adm('GET', 'docs')).s, 404, 'administrador não lê clientes');
  const l = (await adm('GET', 'rifeiros')).j; A.equal(l.find(x => x.login === 'zeca').vendidos, 1); A.ok(!JSON.stringify(l).includes('Ana') && !('senha' in l[0]));
});
test('dois aparelhos não sobrescrevem e número não repete', async () => {
  const adm = await chefe(), r = await novo(adm, 'duplo'); await r.c('POST', 'senha', { atual: r.senha, nova: 'abcdef1' });
  const put = (d, ver) => r.c('PUT', 'docs/r1', { dados: d, ver });
  A.equal((await put(rifa('r1'), 0)).j.ver, 1); A.equal((await put(rifa('r1'), 1)).j.ver, 2); A.equal((await put(rifa('r1'), 1)).s, 409);
  A.equal((await put(rifa('r1', { a: { nome: 'A', nums: [1] }, b: { nome: 'B', nums: [1] } }), 2)).s, 400); A.equal((await put(rifa('r1', { a: { nome: 'A', nums: [100] } }), 2)).s, 400);
});
test('pausar, vencer, nova senha e apagar cortam o acesso na hora', async () => {
  const adm = await chefe(), r = await novo(adm, 'corte'); await r.c('POST', 'senha', { atual: r.senha, nova: 'abcdef1' });
  const e = o => adm('PUT', 'rifeiros/' + r.id, { nome: 'corte', login: 'corte', ...o });
  await e({ ativo: false }); A.equal((await r.c('GET', 'docs')).s, 403); await e({ vence: '2020-01-01' }); A.equal((await r.c('GET', 'docs')).s, 403);
  await e({ vence: '2099-01-01' }); A.equal((await r.c('GET', 'docs')).s, 200);
  const n = await adm('POST', `rifeiros/${r.id}/senha`, {}); A.equal((await r.c('GET', 'docs')).s, 401); A.equal((await cli()('POST', 'entrar', { login: 'corte', senha: 'abcdef1' })).s, 401);
  A.equal((await r.c('POST', 'entrar', { login: 'corte', senha: n.j.senha })).s, 200);
  await adm('DELETE', 'rifeiros/' + r.id); A.equal((await r.c('GET', 'eu')).s, 401);
  await novo(adm, 'vencido', { vence: '2020-01-01' });
});
test('usuário repetido, origem estranha e força bruta são recusados', async () => {
  const adm = await chefe(); await novo(adm, 'unico'); A.equal((await adm('POST', 'rifeiros', { nome: 'x', login: 'UNICO' })).s, 409); A.equal((await adm('POST', 'rifeiros', { nome: 'x', login: 'com espaço' })).s, 400);
  A.equal((await adm('POST', 'rifeiros', { nome: 'x', login: 'xis' }, { origin: 'https://mal.example' })).s, 403);
  let u; for (let i = 0; i < 11; i++) u = await cli()('POST', 'entrar', { login: 'unico', senha: 'errada' }); A.equal(u.s, 429);
});
test('entrada do administrador e do rifeiro são separadas', async () => {
  const adm = await chefe(), r = await novo(adm, 'porta');
  A.equal((await cli()('POST', 'entrar', { login: 'chefe', senha: 'chefe-teste' })).s, 401); A.equal((await cli('/admin')('POST', 'entrar', { login: 'porta', senha: r.senha })).s, 401);
  const ck = (await fetch(base + '/api/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'porta', senha: r.senha }) })).headers.get('set-cookie').split(';')[0];
  for (const c of [ck, ck.replace('sessao=', 'sessao_adm=')]) A.equal((await fetch(base + '/admin/api/rifeiros', { headers: { cookie: c } })).status, 401);
  for (const u of ['/', '/admin/']) A.equal((await fetch(base + u)).status, 200); A.equal((await fetch(base + '/admin', { redirect: 'manual' })).status, 302);
});
test('foto do prêmio: guarda, valida e não reenvia', async () => {
  const adm = await chefe(), r = await novo(adm, 'foto'); await r.c('POST', 'senha', { atual: r.senha, nova: 'abcdef1' });
  A.equal((await r.c('PUT', 'docs/f-r1', { dados: { foto: 'javascript:1' }, ver: 0 })).s, 400); A.equal((await r.c('PUT', 'docs/f-r1', { dados: { foto: 'data:image/jpeg;base64,AAAA' }, ver: 0 })).s, 200);
  A.equal((await r.c('GET', 'docs')).j.docs[0].dados.foto.length, 27); A.ok(!('dados' in (await r.c('GET', 'docs?tem=f-r1:1')).j.docs[0])); A.equal((await adm('GET', 'rifeiros')).j.find(x => x.login === 'foto').rifas, 0);
});
