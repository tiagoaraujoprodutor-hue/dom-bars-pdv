# dom-bars-pdv
siatema pdv para bares e eventos

## rifa/
Talão do rifeiro: controle de rifa para vários rifeiros. O administrador cadastra cada rifeiro; cada um entra com usuário e senha e só vê as próprias rifas, clientes, Pix e marca.

- `index.html`: o aplicativo inteiro, sem build. Hospedado, fala com `server.js`. Dentro do Claude (artifact), funciona como prévia, sem login.
- Duas entradas: rifeiros em `/`, administrador em `/admin`. Uma conta não entra pela porta da outra.
- `server.js`: Node 22.13+ e SQLite, sem dependências. Dados em `DADOS` (padrão `rifa/dados`), com cópia diária dos últimos 7 dias em `DADOS/copias`.

Rodar: `cd rifa && ADMIN_LOGIN=seu-usuario ADMIN_SENHA=sua-senha npm start` e abrir http://localhost:3000 (rifeiros) ou http://localhost:3000/admin (administrador). Sem `ADMIN_SENHA`, a senha provisória aparece no terminal na primeira vez.

Testar: `cd rifa && npm test`

Hospedar: no Render, New > Blueprint e este repositório (`render.yaml`), ou em qualquer lugar que rode o `rifa/Dockerfile` com um disco permanente em `/dados` e HTTPS na frente. Rode uma instância só, porque o banco é um arquivo.
