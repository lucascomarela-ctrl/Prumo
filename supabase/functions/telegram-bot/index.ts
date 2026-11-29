// Bot do Telegram: lançamentos do Ticket, correção de categorias e resumos sob demanda.
// O Telegram envia o cabeçalho X-Telegram-Bot-Api-Secret-Token (definido na ação "configurar").
// Só responde ao chat do Lucas (TELEGRAM_CHAT_ID).

import { categorizar } from "../_shared/categorizar.ts";
import { CATEGORIAS } from "../_shared/categorias.ts";
import { AJUDA, interpretar } from "../_shared/comandos.ts";
import { brl, hojeBrasilia, montarResumo, semanaDe, somarDias } from "../_shared/resumo.ts";
import { lerExtrato } from "../_shared/extrato.ts";
import {
  banco,
  categorizarPendentes,
  corrigirCategoria,
  importarExtrato,
  enviarTelegram,
  env,
  json,
  segredoValido,
  transacoesParaResumo,
} from "../_shared/servico.ts";

async function responder(texto: string): Promise<string> {
  const sb = banco();
  const hoje = hojeBrasilia();
  const cmd = interpretar(texto, hoje);

  switch (cmd.tipo) {
    case "ajuda":
      return AJUDA;

    case "erro":
      return cmd.mensagem;

    case "categorias": {
      const grupos: Record<string, string[]> = { despesa: [], receita: [], neutro: [] };
      for (const [nome, tipo] of Object.entries(CATEGORIAS)) grupos[tipo].push(nome);
      return [
        "<b>Despesas:</b> " + grupos.despesa.join(", "),
        "<b>Receitas:</b> " + grupos.receita.join(", "),
        "<b>Não contam no resumo:</b> " + grupos.neutro.join(", "),
      ].join("\n\n");
    }

    case "semana": {
      const ref = cmd.anterior ? somarDias(hoje, -7) : hoje;
      const { inicio, fim } = semanaDe(ref);
      const txs = await transacoesParaResumo(sb, somarDias(inicio, -28), fim);
      return montarResumo(txs, inicio, fim);
    }

    case "cat": {
      const r = await corrigirCategoria(sb, cmd.codigo, cmd.categoria);
      if (!r) return `Não encontrei a transação #${cmd.codigo}.`;
      const extra = r.afetadas ? ` Apliquei também em ${r.afetadas} transação(ões) parecida(s).` : "";
      const regra = r.padrao.length >= 3 ? ` Daqui para frente, "${r.padrao}" vira ${cmd.categoria}.` : "";
      return `#${cmd.codigo} (${r.descricao}) agora é <b>${cmd.categoria}</b>.${regra}${extra}`;
    }

    case "ticket": {
      const regras = (await sb.from("regras").select("padrao, categoria, prioridade")).data ?? [];
      let categoria: string;
      if (cmd.direcao === "CREDIT") {
        categoria = "Benefícios";
      } else {
        const r = categorizar({ descricao: cmd.descricao, direcao: "DEBIT", tipoConta: "MANUAL" }, regras);
        categoria = r && CATEGORIAS[r.categoria] === "despesa" ? r.categoria : "Restaurantes e delivery";
      }
      const data = cmd.data ?? hoje;
      const { data: linha, error } = await sb
        .from("transacoes")
        .insert({
          id: `ticket-${crypto.randomUUID()}`,
          conta_id: "manual-ticket",
          data,
          descricao: cmd.descricao,
          valor: cmd.valor,
          direcao: cmd.direcao,
          status: "POSTED",
          categoria,
          origem_categoria: "manual",
        })
        .select("codigo")
        .single();
      if (error) throw new Error(error.message);
      const tipo = cmd.direcao === "CREDIT" ? "Recarga" : "Gasto";
      return `${tipo} no Ticket registrado: ${brl(cmd.valor)} em ${data.split("-").reverse().join("/")}, ${cmd.descricao} (<b>${categoria}</b>, #${linha.codigo}).\nSe a categoria estiver errada: <code>/cat ${linha.codigo} Mercado</code>`;
    }
  }
}

// Extrato enviado como arquivo (OFX ou CSV). A legenda ajuda a identificar o banco e se é cartão.
async function importar(doc: { file_id: string; file_name?: string; file_size?: number }, legenda: string): Promise<string> {
  const nome = doc.file_name ?? "extrato";
  if (!/\.(ofx|csv|txt)$/i.test(nome)) {
    return "Mande o extrato em OFX ou CSV. Se quiser, escreva na legenda o banco e se é cartão, por exemplo: <code>c6 cartão</code>";
  }
  if ((doc.file_size ?? 0) > 5 * 1024 * 1024) return "Arquivo grande demais (limite de 5 MB).";

  const token = env("TELEGRAM_BOT_TOKEN");
  const info = await (await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(doc.file_id)}`)).json();
  if (!info?.ok) return "Não consegui baixar o arquivo do Telegram.";
  const bytes = new Uint8Array(await (await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`)).arrayBuffer());

  let extrato;
  try {
    extrato = lerExtrato(bytes, nome, legenda);
  } catch (e) {
    return `Não consegui ler o arquivo: ${String((e as Error).message ?? e)}`;
  }
  if (!extrato.lancamentos.length) return "O arquivo não tem lançamentos que eu reconheça.";
  if (!extrato.instituicao) {
    return "Não identifiquei o banco. Mande o arquivo de novo com a legenda, por exemplo: <code>itau conta</code> ou <code>c6 cartão</code>";
  }

  const sb = banco();
  const r = await importarExtrato(sb, extrato);
  const cat = await categorizarPendentes(sb);
  const periodo = r.de && r.ate ? ` de ${r.de.split("-").reverse().join("/")} a ${r.ate.split("-").reverse().join("/")}` : "";
  const tipo = extrato.tipoConta === "CREDIT" ? "cartão" : "conta";
  return [
    `Extrato ${extrato.formato} de ${extrato.instituicao} (${tipo})${periodo}.`,
    `Novas: <b>${r.novas}</b>. Já existiam: ${r.repetidas}.`,
    cat.restantes ? `Ficaram ${cat.restantes} sem categoria; elas aparecem no resumo com o número para corrigir.` : "Todas categorizadas.",
  ].join("\n");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-telegram-bot-api-secret-token"))) return json({ erro: "não autorizado" }, 401);

  const update = await req.json().catch(() => null);
  const msg = update?.message;
  const chatId = String(msg?.chat?.id ?? "");
  if ((!msg?.text && !msg?.document) || chatId !== env("TELEGRAM_CHAT_ID")) {
    // Ignora mensagens de outras pessoas sem dar pistas.
    return json({ ok: true });
  }

  try {
    const resposta = msg.document ? await importar(msg.document, msg.caption ?? "") : await responder(msg.text);
    await enviarTelegram(resposta, chatId);
  } catch (e) {
    console.error(String(e));
    await enviarTelegram("Algo deu errado ao processar o comando. Tente de novo em instantes.", chatId);
  }
  return json({ ok: true });
});
