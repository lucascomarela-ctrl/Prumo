-- Dono das compras do cartão (titular), acertos, metas e o diário do jogo.
-- Nenhum nome de pessoa entra aqui além do que já existe no app: as pessoas
-- são cadastradas pelo próprio app e ficam só no banco.

-- 1. Titulares: quem é dono de cada compra do cartão
create table titulares (
  nome   text primary key,
  tipo   text not null check (tipo in ('proprio', 'pessoa', 'empresa')),
  ordem  int  not null default 100
);
alter table titulares enable row level security;
grant select, insert, update, delete on titulares to service_role;

insert into titulares (nome, tipo, ordem) values
  ('Lucas',   'proprio', 0),
  ('Empresa', 'empresa', 90)
on conflict (nome) do nothing;

-- 2. Novas colunas nas transações. A sincronização só grava final_cartao;
--    titular, acerto e revisão são do Lucas e nunca são sobrescritos.
alter table transacoes add column final_cartao   text;
alter table transacoes add column titular        text references titulares(nome) on update cascade on delete set null;
alter table transacoes add column origem_titular text check (origem_titular in ('cartao', 'regra', 'manual'));
alter table transacoes add column acertado_em    timestamptz;
alter table transacoes add column revisado_em    timestamptz;

create index transacoes_titular_idx on transacoes (titular) where titular is not null;

-- 3. Regras de titular: por final do cartão ou por trecho da descrição
create table regras_titular (
  id        bigserial primary key,
  tipo      text not null check (tipo in ('cartao', 'padrao')),
  valor     text not null,
  titular   text not null references titulares(nome) on update cascade on delete cascade,
  criado_em timestamptz not null default now(),
  unique (tipo, valor)
);
alter table regras_titular enable row level security;
grant select, insert, update, delete on regras_titular to service_role;
grant usage, select on sequence regras_titular_id_seq to service_role;

-- 4. Metas: teto mensal por categoria
create table metas (
  categoria text primary key references categorias(nome) on update cascade on delete cascade,
  teto      numeric(14, 2) not null check (teto > 0)
);
alter table metas enable row level security;
grant select, insert, update, delete on metas to service_role;

-- 5. Diário do jogo: um registro por dia em que o app foi aberto e se a fila zerou
create table diario (
  dia   date primary key,
  zerou boolean not null default false
);
alter table diario enable row level security;
grant select, insert, update, delete on diario to service_role;
