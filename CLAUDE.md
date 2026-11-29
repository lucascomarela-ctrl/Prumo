# Contexto do Prumo

App pessoal de controle de gastos do Lucas, só para uso próprio.

## Objetivo
Categorizar automaticamente as transações das contas e cartões e mandar um resumo semanal de entradas e despesas, para dar mais controle dos gastos.

## Decisões
- Fonte dos dados: MeuPluggy + aplicação de desenvolvedor da Pluggy (gratuito, até 5 conexões). Pessoa física não acessa o Open Finance direto.
- Contas: C6 (conta e cartões), Itaú, BTG (conta e investimentos), Nubank. Ticket fica fora do Open Finance e é lançado pelo bot (`/ticket`).
- Plano B (29/11/2026): Lucas não conseguiu conectar bancos no MeuPluggy. O bot importa extratos OFX/CSV enviados como arquivo (ids estáveis, sem duplicar). Pluggy virou opcional. Não misturar MeuPluggy e arquivo no mesmo banco.
- MeuPluggy atualiza 1 vez por dia. Itens "proxy" não podem ser atualizados pela API, mas mandam webhooks. `GET /v2/items` não funciona para MeuPluggy, por isso os itemIds ficam em `PLUGGY_ITEM_IDS`.
- A categoria da Pluggy exige plano Pro, então provavelmente vem vazia. A categorização usa: sistema, regras do Lucas, Pluggy, MCC, palavras-chave e IA (Claude) por último.
- Infra: Supabase (Postgres + Edge Functions em Deno), GitHub Actions para publicar e para os agendamentos, Telegram para resumo e comandos.
- Resumo semanal: segunda 8 h (Brasília) sobre a semana anterior (segunda a domingo).
- Segurança: RLS ligado sem políticas (só service_role acessa). Funções conferem `PRUMO_SEGREDO`. Nunca pedir senhas bancárias.

## Convenções
- Textos, comentários e mensagens em PT-BR, sem travessões.
- Lógica pura em `supabase/functions/_shared/` sem dependências externas, para testar com `node --test`.
- Valores sempre positivos em `transacoes.valor`; o sentido fica em `direcao` (DEBIT saída, CREDIT entrada), já normalizado pela Pluggy inclusive para cartão.
- Sincronização nunca grava colunas de categoria, para não apagar correções manuais.
