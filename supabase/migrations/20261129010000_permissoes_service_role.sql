-- Este projeto do Supabase não concede acesso automático às tabelas novas,
-- então as funções do servidor (service_role) recebiam "permission denied".
-- Concede só ao service_role. Os papéis anon e authenticated continuam sem acesso.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Vale também para tabelas criadas no futuro.
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
