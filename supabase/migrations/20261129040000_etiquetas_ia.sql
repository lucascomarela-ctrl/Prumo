-- Marca as transações que já passaram pelo preenchimento de subcategoria e essencial,
-- para a IA não ser chamada de novo quando nenhuma subcategoria servir.
alter table transacoes add column if not exists etiquetado_em timestamptz;
