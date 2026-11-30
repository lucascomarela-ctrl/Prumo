-- Gasto expurgado das análises (reembolso pela empresa ou outra situação fora do comum).
-- Marcado só pelo app; a sincronização nunca grava esta coluna.
alter table transacoes add column if not exists expurgado boolean not null default false;
