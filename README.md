# dom-bars-pdv
siatema pdv para bares e eventos

## rifa/
Talão do rifeiro: aplicativo para quem organiza rifa controlar números, clientes, pagamentos, cobrança por WhatsApp com Pix e a foto dos disponíveis. É uma página só (`rifa/index.html`), sem build.

- Hospedada em HTTPS (qualquer site estático), instala no celular e funciona sem internet. Os dados ficam no aparelho (`localStorage`); a aba Rifa salva e abre cópias.
- Como artifact do Claude, os dados ficam no banco `db`, no espaço privado de cada pessoa.
