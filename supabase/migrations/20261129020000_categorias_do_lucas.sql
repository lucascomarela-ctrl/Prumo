-- Categorias do Lucas (mesmas da planilha de contas de casa), subcategorias e
-- nome real do banco nas contas. Nenhum dado pessoal entra aqui: as regras de
-- estabelecimento são gravadas direto no banco, fora do repositório.

-- 1. Novas colunas
alter table transacoes add column subcategoria text;
alter table transacoes add column essencial boolean;
alter table transacoes add column grupo text check (grupo in ('Pessoal', 'Compartilhado', 'Casamento'));

alter table regras add column subcategoria text;
alter table regras add column essencial boolean;
alter table regras add column grupo text check (grupo in ('Pessoal', 'Compartilhado', 'Casamento'));

-- 2. Categorias novas (as que já existem só mudam de ordem)
insert into categorias (nome, tipo, ordem) values
  ('Supermercado',          'despesa', 10),
  ('Alimentação',           'despesa', 20),
  ('Contas de Casa',        'despesa', 50),
  ('Diversão',              'despesa', 80),
  ('Coisas para casa',      'despesa', 90),
  ('Vestuário',             'despesa', 100),
  ('Presentes',             'despesa', 110),
  ('Seguro',                'despesa', 120),
  ('Impostos',              'despesa', 130),
  ('Gatos',                 'despesa', 140),
  ('Barbearia',             'despesa', 150),
  ('Academia e Suplemento', 'despesa', 160),
  ('Chá',                   'despesa', 170),
  ('Casamento',             'despesa', 180),
  ('Outros',                'despesa', 190),
  ('Reembolso',             'receita', 220),
  ('Transferência Lorena',  'receita', 240),
  ('Rachar conta',          'receita', 250),
  ('Estorno',               'receita', 260)
on conflict (nome) do nothing;

update categorias set ordem = 30 where nome = 'Transporte';
update categorias set ordem = 40 where nome = 'Moradia';
update categorias set ordem = 60 where nome = 'Saúde';
update categorias set ordem = 70 where nome = 'Educação';

-- 3. Subcategorias
create table subcategorias (
  categoria text not null references categorias(nome) on update cascade on delete cascade,
  nome      text not null,
  primary key (categoria, nome)
);
alter table subcategorias enable row level security;
grant select, insert, update, delete on subcategorias to service_role;

insert into subcategorias (categoria, nome) values
  ('Academia e Suplemento', 'Consultoria'), ('Academia e Suplemento', 'Suplemento'),
  ('Alimentação', 'Alimentação'), ('Alimentação', 'Almoço'), ('Alimentação', 'Ifood'),
  ('Alimentação', 'Sorvete'), ('Alimentação', 'Viagens'),
  ('Barbearia', 'Barbearia'),
  ('Casamento', 'Assessoria'), ('Casamento', 'Bandas'), ('Casamento', 'Cerimonial + Buffet'),
  ('Casamento', 'Despedida'), ('Casamento', 'Filme'), ('Casamento', 'Fotografia'),
  ('Casamento', 'Outros'), ('Casamento', 'Presentes recebidos'),
  ('Chá', 'Chá e outros'),
  ('Coisas para casa', 'Celular'), ('Coisas para casa', 'Coisas para casa'),
  ('Coisas para casa', 'Eletrodomésticos'), ('Coisas para casa', 'Outros'),
  ('Coisas para casa', 'Plantas'), ('Coisas para casa', 'Reforma'),
  ('Contas de Casa', 'Assinaturas'), ('Contas de Casa', 'Disney'), ('Contas de Casa', 'Energia'),
  ('Contas de Casa', 'Faxina'), ('Contas de Casa', 'Gás'), ('Contas de Casa', 'Internet'),
  ('Contas de Casa', 'Mudança'), ('Contas de Casa', 'Netflix'), ('Contas de Casa', 'Outros'),
  ('Contas de Casa', 'Spotify'), ('Contas de Casa', 'Telefone'), ('Contas de Casa', 'Youtube'),
  ('Diversão', 'Bebidas'), ('Diversão', 'Carnaval'), ('Diversão', 'Churrasco'),
  ('Diversão', 'Digão'), ('Diversão', 'Festas'), ('Diversão', 'Férias'),
  ('Diversão', 'Ilha Grande'), ('Diversão', 'Lua de Mel'), ('Diversão', 'Outros'),
  ('Diversão', 'Praia'), ('Diversão', 'Restaurantes'), ('Diversão', 'Sorvete'),
  ('Diversão', 'Tattoo'), ('Diversão', 'Viagens'),
  ('Educação', 'Pós'),
  ('Gatos', 'Babá'), ('Gatos', 'Ração'), ('Gatos', 'Veterinário'),
  ('Impostos', 'Darf'),
  ('Moradia', 'Aluguel e Condomínio'),
  ('Outros', 'Detran'), ('Outros', 'Mega-Sena'), ('Outros', 'Outros'), ('Outros', 'Rewards'),
  ('Presentes', 'Aniversário'), ('Presentes', 'Chá de fraldas'), ('Presentes', 'Natal'),
  ('Presentes', 'Presentes'), ('Presentes', 'Páscoa'),
  ('Saúde', 'Farmácia'), ('Saúde', 'Médico'), ('Saúde', 'Plano de Saúde'), ('Saúde', 'Saúde'),
  ('Seguro', 'Bike'), ('Seguro', 'Cartão'),
  ('Supermercado', 'Lojinha'), ('Supermercado', 'Supermercado'),
  ('Transporte', 'Passagens'), ('Transporte', 'Uber e 99'),
  ('Vestuário', 'Roupas'),
  ('Reembolso', 'Reembolso'), ('Estorno', 'Estorno'), ('Rachar conta', 'Rachar conta'),
  ('Transferência Lorena', 'Transferência Lorena');

-- 4. Remapeia o que a IA e as regras já gravaram com as categorias antigas
create temporary table mapa_categorias (antiga text primary key, nova text not null, sub text);
insert into mapa_categorias (antiga, nova, sub) values
  ('Mercado',                 'Supermercado',   'Supermercado'),
  ('Restaurantes e delivery', 'Alimentação',    'Alimentação'),
  ('Combustível',             'Transporte',     null),
  ('Contas da casa',          'Contas de Casa', null),
  ('Lazer',                   'Diversão',       null),
  ('Compras',                 'Outros',         null),
  ('Assinaturas e serviços',  'Contas de Casa', 'Assinaturas'),
  ('Viagem',                  'Diversão',       'Viagens'),
  ('Impostos e taxas',        'Impostos',       null),
  ('Pets',                    'Gatos',          null),
  ('Presentes e doações',     'Presentes',      'Presentes'),
  ('Outras despesas',         'Outros',         null),
  ('Reembolsos',              'Reembolso',      'Reembolso');

update transacoes t
   set categoria = m.nova, subcategoria = coalesce(t.subcategoria, m.sub)
  from mapa_categorias m
 where t.categoria = m.antiga;

update regras r
   set categoria = m.nova, subcategoria = coalesce(r.subcategoria, m.sub)
  from mapa_categorias m
 where r.categoria = m.antiga;

delete from categorias where nome in (select antiga from mapa_categorias);

-- 5. Nome real do banco (o conector da Pluggy aparece como "MeuPluggy")
update contas
   set instituicao = case
     when nome ~* 'btg'                          then 'BTG'
     when nome ~* 'ita[uú]'                      then 'Itaú'
     when nome ~* 'nubank|^nu( |$)|nu pagamentos' then 'Nubank'
     when nome ~* 'c6'                           then 'C6 Bank'
     else instituicao
   end
 where instituicao is null or instituicao ilike '%pluggy%';

update itens i
   set instituicao = coalesce(
     (select min(c.instituicao) from contas c where c.item_id = i.id and c.instituicao not ilike '%pluggy%'),
     i.instituicao)
 where i.instituicao ilike '%pluggy%';
