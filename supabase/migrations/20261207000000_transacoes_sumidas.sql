-- 07/12/2026: lançamentos que a Pluggy apaga e recria com outro id (pendentes do C6).
-- Antes de sair de transacoes, o lançamento fica guardado aqui com as marcas do Lucas
-- (categoria, dono, revisão), para passar ao lançamento novo equivalente e para poder
-- ser devolvido se algum dia for preciso. Some sozinho depois de 90 dias.
create table if not exists transacoes_sumidas (
  id            text primary key,
  conta_id      text not null,
  data          date not null,
  valor         numeric(14, 2) not null,
  direcao       text not null,
  descricao     text not null,
  status        text,
  marcas        jsonb not null default '{}'::jsonb,
  linha         jsonb not null default '{}'::jsonb,
  motivo        text not null,
  sumiu_em      timestamptz not null default now(),
  passou_para   text,
  passou_em     timestamptz
);
create index if not exists transacoes_sumidas_conta on transacoes_sumidas (conta_id, data) where passou_para is null;
alter table transacoes_sumidas enable row level security;
