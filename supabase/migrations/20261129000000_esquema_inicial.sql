-- Prumo: esquema inicial
-- Todas as tabelas ficam com RLS ligado e sem políticas, então só as
-- funções do servidor (chave service_role) conseguem ler e gravar.

create table categorias (
  nome  text primary key,
  tipo  text not null check (tipo in ('despesa', 'receita', 'neutro')),
  ordem int  not null default 100
);

-- Conexões do MeuPluggy (uma por banco)
create table itens (
  id            text primary key,
  instituicao   text,
  status        text,
  atualizado_em timestamptz,
  criado_em     timestamptz not null default now()
);

create table contas (
  id                 text primary key,
  item_id            text references itens(id) on delete cascade,
  tipo               text not null check (tipo in ('BANK', 'CREDIT', 'MANUAL')),
  subtipo            text,
  nome               text not null,
  numero             text,
  instituicao        text,
  documento_titular  text,
  saldo              numeric(14, 2),
  atualizado_em      timestamptz not null default now()
);

create table transacoes (
  id                 text primary key,
  codigo             bigserial unique,
  conta_id           text not null references contas(id) on delete cascade,
  data               date not null,
  descricao          text not null,
  valor              numeric(14, 2) not null check (valor >= 0),
  direcao            text not null check (direcao in ('DEBIT', 'CREDIT')),
  status             text,
  categoria_pluggy   text,
  tipo_operacao      text,
  mcc                int,
  parcela            text,
  doc_pagador        text,
  doc_recebedor      text,
  categoria          text references categorias(nome),
  origem_categoria   text check (origem_categoria in ('sistema', 'regra', 'pluggy', 'mcc', 'palavra', 'ia', 'manual')),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);

create index transacoes_data_idx on transacoes (data);
create index transacoes_sem_categoria_idx on transacoes (criado_em) where categoria is null;

-- Regras do Lucas: "se a descrição contém X, a categoria é Y"
create table regras (
  id         bigserial primary key,
  padrao     text not null unique,
  categoria  text not null references categorias(nome),
  prioridade int  not null default 100,
  criado_em  timestamptz not null default now()
);

create table investimentos (
  id            text primary key,
  item_id       text references itens(id) on delete cascade,
  nome          text not null,
  tipo          text,
  saldo         numeric(14, 2),
  atualizado_em timestamptz not null default now()
);

alter table categorias    enable row level security;
alter table itens         enable row level security;
alter table contas        enable row level security;
alter table transacoes    enable row level security;
alter table regras        enable row level security;
alter table investimentos enable row level security;

insert into categorias (nome, tipo, ordem) values
  ('Mercado',                    'despesa', 10),
  ('Restaurantes e delivery',    'despesa', 20),
  ('Transporte',                 'despesa', 30),
  ('Combustível',                'despesa', 40),
  ('Moradia',                    'despesa', 50),
  ('Contas da casa',             'despesa', 60),
  ('Saúde',                      'despesa', 70),
  ('Educação',                   'despesa', 80),
  ('Lazer',                      'despesa', 90),
  ('Compras',                    'despesa', 100),
  ('Assinaturas e serviços',     'despesa', 110),
  ('Viagem',                     'despesa', 120),
  ('Impostos e taxas',           'despesa', 130),
  ('Pets',                       'despesa', 140),
  ('Presentes e doações',        'despesa', 150),
  ('Outras despesas',            'despesa', 190),
  ('Salário',                    'receita', 200),
  ('Rendimentos',                'receita', 210),
  ('Reembolsos',                 'receita', 220),
  ('Outras receitas',            'receita', 290),
  ('Transferência entre contas', 'neutro',  300),
  ('Pagamento de fatura',        'neutro',  310),
  ('Investimentos',              'neutro',  320),
  ('Benefícios',                 'receita', 230);

-- Conta manual para o Ticket (fora do Open Finance)
insert into contas (id, tipo, nome, instituicao)
values ('manual-ticket', 'MANUAL', 'Ticket', 'Ticket');
