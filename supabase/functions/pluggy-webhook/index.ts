// Recebe os avisos (webhooks) da Pluggy.
// A Pluggy envia o cabeçalho X-Prumo-Segredo, configurado na criação do webhook (ação "configurar" da função sync).

import { PluggyTransacao } from "../_shared/pluggy.ts";
import {
  atualizarItem,
  banco,
  categorizarPendentes,
  conciliarWallet,
  gravarTransacoes,
  guardarSumidasPorId,
  json,
  pluggy,
  reaproveitarMarcas,
  segredoValido,
} from "../_shared/servico.ts";

interface Evento {
  event: string;
  eventId?: string;
  itemId?: string;
  accountId?: string;
  transactionIds?: string[];
  createdTransactionsLink?: string;
  createdTransactionsLinkV2?: string;
}

async function processar(ev: Evento) {
  const sb = banco();
  const p = pluggy();

  switch (ev.event) {
    case "item/created":
    case "item/updated":
    case "item/login_succeeded":
      if (ev.itemId) await atualizarItem(sb, p, ev.itemId);
      break;

    case "item/error":
    case "item/waiting_user_action":
      if (ev.itemId) {
        await sb.from("itens").update({ status: ev.event }).eq("id", ev.itemId);
      }
      break;

    case "item/deleted":
      if (ev.itemId) await sb.from("itens").delete().eq("id", ev.itemId);
      break;

    case "transactions/created": {
      const link = ev.createdTransactionsLinkV2 || ev.createdTransactionsLink;
      if (link && ev.itemId) {
        // Garante que a conta existe antes de gravar as transações.
        await atualizarItem(sb, p, ev.itemId);
        const txs = await p.paginar(link);
        const n = await gravarTransacoes(sb, txs);
        console.log(`transactions/created: ${n} transações gravadas`);
        // Pendente recriada com outro id: o novo herda a categoria, o dono e a revisão do antigo.
        await reaproveitarMarcas(sb, [...new Set(txs.map((t: PluggyTransacao) => t.accountId))]).catch((e) => console.error("reaproveitar marcas", String(e)));
        await conciliarWallet(sb).catch((e) => console.error("conciliar wallet", String(e)));
        await categorizarPendentes(sb);
      }
      break;
    }

    case "transactions/updated": {
      if (ev.accountId && ev.transactionIds?.length) {
        const txs: PluggyTransacao[] = await p.transacoesPorIds(ev.accountId, ev.transactionIds);
        await gravarTransacoes(sb, txs);
      }
      break;
    }

    case "transactions/deleted": {
      if (ev.transactionIds?.length) {
        // Guarda com as marcas antes de tirar, para passar ao lançamento que a Pluggy criar no lugar.
        await guardarSumidasPorId(sb, ev.transactionIds, "apagada na Pluggy");
      }
      break;
    }

    default:
      console.log("Evento ignorado:", ev.event);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-prumo-segredo"))) return json({ erro: "não autorizado" }, 401);

  let ev: Evento;
  try {
    ev = await req.json();
  } catch {
    return json({ erro: "corpo inválido" }, 400);
  }

  // Responde logo para a Pluggy e processa em segundo plano.
  const tarefa = processar(ev).catch((e) => console.error("Falha ao processar", ev.event, String(e)));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(tarefa);
  else await tarefa;

  return json({ ok: true });
});
