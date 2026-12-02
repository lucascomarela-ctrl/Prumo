-- 02/12/2026: gastos do Apple Wallet na hora (atalho do iPhone -> função wallet).
-- O token do atalho nasce no banco (nunca vai para o repositório) e aparece no Perfil do app.
insert into config (chave, valor)
values ('wallet', jsonb_build_object('token', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')))
on conflict (chave) do nothing;

-- Conta usada quando o nome do cartão do Wallet não revela o banco.
insert into contas (id, tipo, nome, instituicao)
values ('manual-wallet', 'MANUAL', 'Apple Wallet', 'Apple Wallet')
on conflict (id) do nothing;
