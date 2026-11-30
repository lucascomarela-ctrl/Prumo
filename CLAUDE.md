# Contexto do Prumo

App pessoal de controle de gastos do Lucas, só para uso próprio.

## Objetivo
Categorizar automaticamente as transações das contas e cartões e mandar um resumo semanal de entradas e despesas, para dar mais controle dos gastos.

## Decisões
- Fonte dos dados: MeuPluggy + aplicação de desenvolvedor da Pluggy (gratuito, até 5 conexões). Pessoa física não acessa o Open Finance direto.
- Contas: C6 (conta e cartões), Itaú, BTG (conta e investimentos), Nubank. Ticket fica fora do Open Finance.
- O app é só para analisar, conferir e ajustar (29/11/2026): sem lançamento manual, sem importar e sem apagar pelo app. A ação `importar` continua no servidor como plano B.
- Interface (29/11/2026): Lucas não quer Telegram. O app é um PWA de arquivo único em `docs/index.html`, no estilo do app Treino dele (visual "Brasa", fonte Barlow Semi Condensed), publicado no GitHub Pages e instalado na tela inicial. Ele pede novas visões no chat e Claude altera o app. Os painéis são calculados no aparelho a partir de `api` acao "dados".
- Acesso do app: cabeçalho `X-Prumo-Chave` = segredo `PRUMO_CHAVE_APP`, guardado no localStorage do aparelho.
- MeuPluggy atualiza 1 vez por dia. Itens "proxy" não podem ser atualizados pela API, mas mandam webhooks. `GET /v2/items` não funciona para MeuPluggy, por isso os itemIds ficam em `PLUGGY_ITEM_IDS`.
- A categoria da Pluggy exige plano Pro, então provavelmente vem vazia. A categorização usa: sistema, regras do Lucas, Pluggy, MCC, palavras-chave e IA (Claude) por último.
- Infra: Supabase (Postgres + Edge Functions em Deno), GitHub Actions para publicar e para a sincronização a cada 6 h, GitHub Pages para o app.
- Segurança: RLS ligado sem políticas (só service_role acessa). Funções conferem `PRUMO_SEGREDO`. Nunca pedir senhas bancárias.
- Dono das compras (29/11/2026): cada compra dos cartões do C6 tem `titular` (tabela `titulares`: proprio, pessoa, empresa). Sugestão por final do cartão (`final_cartao`, vindo de `creditCardMetadata.cardNumber`), depois regra de estabelecimento (`regras_titular`), depois histórico no app. Despesas do Início contam só o que é do próprio. A aba Acertos mostra quanto cada um deve e casa entradas ("Reembolso" para a empresa, "Transferência <nome>" para pessoa) com as compras em aberto. Nomes e finais de cartão ficam só no banco.
- Jogo: mascote Prumi (prumo de obra), abertura ao abrir, XP calculado no aparelho a partir de `revisado_em`, `acertado_em` e da tabela `diario` (dia com fila zerada). Metas de teto por categoria na tabela `metas`.

- Análise (29/11/2026): Início tem Mês, Semana e Histórico (13 meses, por ano, por categoria; app pede 25 meses). Aba Relatório calcula no aparelho poupança, plano de economia, gastos fixos, hábitos e parcelas; a "Análise do Prumi" manda só um resumo agregado para a ação `analise` (Claude). Ao categorizar, idênticas viram regra no servidor e as parecidas (mesmo nome principal ou palavras em comum) são perguntadas no app e gravadas pela ação `aplicar`, sem criar regra. Parecidas só com o nome próprio praticamente igual: ignoram cidade, UF, país, maquininha, palavras de ramo (restaurante, eventos, bar...) e palavras comuns; 80% das palavras próprias da descrição menor precisam bater; já marcadas só com 66% ou mais; nunca trazem as já conferidas. Descrições com entidades HTML são decodificadas ao carregar.

## Convenções
- Textos, comentários e mensagens em PT-BR, sem travessões.
- Lógica pura em `supabase/functions/_shared/` sem dependências externas, para testar com `node --test`.
- Valores sempre positivos em `transacoes.valor`; o sentido fica em `direcao` (DEBIT saída, CREDIT entrada), já normalizado pela Pluggy inclusive para cartão.
- Sincronização nunca grava colunas de categoria nem de titular, acerto e revisão, para não apagar correções manuais.
- App: sem dependências externas além da fonte do Google. Textos de bancos sempre passam por `esc()`; valores dinâmicos em `onclick` vão por `data-*`.
- Ao mudar o app, testar com Playwright no modo exemplo (Perfil, "Ver com dados de exemplo", ou a tela de conexão) e simulando o servidor com `page.route`.
- Ao mudar o app, subir `const VERSAO` em `docs/index.html`: o app instalado compara com a versão publicada e recarrega sozinho.
- Revisão no app é otimista: muda a tela na hora (inclusive nas idênticas) e grava pela fila `enviar()`, em ordem; se falhar, avisa e recarrega do servidor. Novas gravações do app devem usar `enviar()`.
- Três abas (29/11/2026, pedido do Lucas): Painel (Mês, Semana, Histórico, Análise, com filtro de origem; Acertos abre pelo cartão "A receber"), Detalhamento (filtros por situação, período, origem, dono, tipo, categoria e subcategoria; caixinhas para marcar e confirmar ou reclassificar em pacote; "A revisar" substitui a antiga aba Revisar) e Perfil. Na escolha de categoria, "Mais prováveis" vem antes. Detalhamento ordena por data, maior ou menor valor e soma saídas e entradas sem os neutros.
- Lorena (29/11/2026): o que ela manda ("Transferência Lorena") paga primeiro o cartão dela (final dela); o que sobra é ajuda na casa, mostrada no Painel (cartão "Ajuda na casa") e em Acertos. Só exibição, não muda os totais.
- Etiquetas pela IA (29/11/2026): a IA devolve categoria, subcategoria (só da lista da categoria) e essencial. `completarEtiquetas` preenche subcategoria e essencial das já categorizadas (memória do estabelecimento, depois IA), sem mudar a categoria nem sobrescrever; `etiquetado_em` evita reenviar. A tarefa "categorizar" do workflow roda em rodadas até zerar. Correção manual de categoria zera `etiquetado_em`, para a próxima sincronização completar o que ficou vazio. No app, ao escolher a categoria, a subcategoria e o essencial mais prováveis já vêm marcados.
- Curva ABC (29/11/2026): por transação, nas saídas de custo do conjunto filtrado. A até 80% do valor, B até 95%, C o resto. Filtro "Curva ABC" no Detalhamento (calculada sem a situação "A revisar", para priorizar pendentes que pesam) e cartão no Painel (Mês).
- Filtros em cascata (29/11/2026): cada lista do Detalhamento mostra só as opções que existem com os outros filtros marcados, com contagem.
- Nomes das contas (29/11/2026): sempre "banco + tipo" curto (Itaú conta, C6 cartão, Nubank cartão), nunca o nome técnico da Pluggy. Origem agrupada por banco, com opção do banco inteiro (valor "b:<banco>").
- Filtros (29/11/2026): pílulas roláveis no topo (Painel e Detalhamento); tocar abre a folha de opções com ícone, contagem à direita e check. Tocar no total de saídas abre a composição por categoria. Nomes na lista em até duas linhas, limpos de "Transferência Recebida|", cidade e "BRA" (`nomeLimpo`); a edição mostra o original.
- Uso do app (29/11/2026): o app registra telas, filtros, confirmações e reclassificações (`registrarUso`, em lotes, ação `uso`) na tabela `uso` (180 dias). No Perfil, "Sugestões do Prumi" chama a ação `sugestoes`, que resume 30 dias de uso e pede melhorias ao Claude; refaz sozinho a cada 7 dias.
- Novas categorias (29/11/2026): na edição (uma ou em pacote), "＋ Nova categoria" pede nome, tipo e ícone; "＋ Nova" na subcategoria cria dentro da categoria escolhida. Grava pela ação `nova_categoria` só no banco (`categorias.icone`). O servidor valida categorias por `tiposDeCategoria` (fixas do código + banco) e a IA também recebe as novas. Grupo sem categoria não aparece na escolha.
- Linha da lista (29/11/2026): nome na largura toda, até 2 linhas, em caixa normal (`caixaNormal`), com o valor ao lado. Embaixo, uma linha de metadados que quebra se precisar: pontinho do dono (cor do filtro Dono, "?" se não confirmado), ícone + categoria › subcategoria, origem · data · parcela · pendente e selo ABC (juntos, sem quebrar entre si).
- Abertura (29/11/2026): a tela de boas-vindas aparece só na primeira abertura do dia (localStorage "prumo_abertura_dia").
- Folha de edição (29/11/2026): título limpo em caixa normal (original pequeno embaixo); "Sugestões" (até 4, a escolhida primeiro; sem categoria, a principal já vem marcada quando há histórico do estabelecimento); logo abaixo, subcategoria e essencial da escolhida; "Outras categorias" com busca e só o grupo do sentido da transação (saída: despesas, entrada: receitas); "Não entram no resumo" abre direto só se parecer transferência, fatura ou investimento (`PARECE_NEUTRO`), senão fica em "Mais opções". Salvar e Fechar fixos no rodapé.
- Rolagem por aba (30/11/2026): ao trocar pela barra de baixo, cada aba (e cada visão do Painel) volta para onde estava (`ROL_ABA`, só na memória). Atalhos que mudam filtros (ver categoria, curva) abrem no topo.
- % do salário (30/11/2026): "Por categoria" (Mês e Semana) mostra quanto cada categoria representa do salário líquido do mês (soma da categoria "Salário" em todas as contas; se ainda não entrou, média dos 3 meses anteriores) (`salarioRef`).
