-- 01/12/2026: essencial por categoria, detalhes e histórico dos investimentos,
-- alerta diário (Web Push) e registro dos fechamentos.

-- Essencial definido pelo Lucas na categoria (ou na subcategoria, quando "depende").
-- Nulo = ainda não definido (vale o que veio da transação).
alter table categorias    add column if not exists essencial boolean;
alter table subcategorias add column if not exists essencial boolean;

-- Objeto completo da Pluggy (rentabilidade, valor aplicado, vencimento, taxa, emissor...).
alter table investimentos add column if not exists dados jsonb;

-- Uma foto do saldo de cada investimento por dia (data de Brasília), para a evolução do patrimônio.
create table if not exists investimentos_historico (
  investimento_id text not null,
  dia             date not null,
  saldo           numeric(14, 2),
  primary key (investimento_id, dia)
);

-- Aparelhos inscritos para receber o alerta diário.
create table if not exists push_inscricoes (
  endpoint     text primary key,
  chaves       jsonb not null,
  criado_em    timestamptz not null default now(),
  ultimo_envio timestamptz,
  falhas       int not null default 0
);

-- Configurações geradas pelo próprio servidor (ex.: chaves VAPID do Web Push).
create table if not exists config (
  chave         text primary key,
  valor         jsonb not null,
  atualizado_em timestamptz not null default now()
);

-- Um fechamento por dia: quando foi enviado e o que tinha.
create table if not exists fechamentos (
  dia       date primary key,
  enviado_em timestamptz not null default now(),
  total     int not null default 0,
  resumo    jsonb
);

alter table investimentos_historico enable row level security;
alter table push_inscricoes         enable row level security;
alter table config                  enable row level security;
alter table fechamentos             enable row level security;

create index if not exists transacoes_criado_em_idx on transacoes (criado_em);
