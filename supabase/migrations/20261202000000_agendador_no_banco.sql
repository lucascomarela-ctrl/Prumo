-- 02/12/2026: o agendamento do GitHub Actions atrasa ou pula horários (em 01/12 o das 19h30 não rodou).
-- O próprio banco passa a chamar a função sync nos horários certos (pg_cron + pg_net).
-- O GitHub continua como reserva: o fechamento só sai uma vez por dia.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Token só do banco para o agendador se identificar na função (nunca vai para o repositório).
insert into config (chave, valor)
values ('cron', jsonb_build_object('token', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')))
on conflict (chave) do nothing;

-- Chama a função sync com a ação pedida. O endereço é gravado pela própria função (config "funcoes").
create or replace function prumo_chamar(corpo jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  u text;
  t text;
begin
  select valor->>'url' into u from config where chave = 'funcoes';
  select valor->>'token' into t from config where chave = 'cron';
  if u is null or t is null then
    raise notice 'Prumo: endereço das funções ainda não gravado';
    return null;
  end if;
  return net.http_post(
    url := u || '/functions/v1/sync',
    body := corpo,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Prumo-Cron', t),
    timeout_milliseconds := 150000
  );
end $$;
revoke execute on function prumo_chamar(jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function prumo_chamar(jsonb) from anon, authenticated'; end if;
end $$;

-- Horários em UTC (Brasília = UTC-3).
-- A cada 3 horas: pede dados novos aos bancos e, 20 minutos depois, busca e categoriza.
select cron.schedule('prumo-pedir-bancos', '0 */3 * * *', $$select prumo_chamar('{"acao":"atualizar_bancos"}')$$);
select cron.schedule('prumo-sincronizar', '20 */3 * * *', $$select prumo_chamar('{}')$$);
-- Fechamento do dia: pede às 18h40, busca às 19h10, categoriza o que sobrar e avisa às 19h30.
select cron.schedule('prumo-fech-pedir', '40 21 * * *', $$select prumo_chamar('{"acao":"atualizar_bancos"}')$$);
select cron.schedule('prumo-fech-sincronizar', '10 22 * * *', $$select prumo_chamar('{}')$$);
select cron.schedule('prumo-fech-categorizar', '20 22 * * *', $$select prumo_chamar('{"acao":"categorizar"}')$$);
select cron.schedule('prumo-fechamento', '30 22 * * *', $$select prumo_chamar('{"acao":"fechamento"}')$$);
