-- Uso do app (telas, filtros, reclassificações), só para o Prumi sugerir melhorias.
-- Fica só neste banco; nada vai para o repositório.
create table if not exists uso (
  id      bigint generated always as identity primary key,
  em      timestamptz not null default now(),
  evento  text not null,
  detalhe jsonb
);
create index if not exists uso_em on uso (em desc);
alter table uso enable row level security;
grant select, insert, delete on uso to service_role;
grant usage, select on sequence uso_id_seq to service_role;
