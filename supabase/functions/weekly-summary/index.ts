// Envia o resumo da semana anterior (segunda a domingo) pelo Telegram.
// Chamado às segundas de manhã pelo agendamento do GitHub Actions. Rodar na segunda,
// e não no domingo à noite, dá tempo de a sincronização diária trazer os gastos do fim de semana.
// Exige o cabeçalho X-Prumo-Segredo.

import { hojeBrasilia, montarResumo, semanaDe, somarDias } from "../_shared/resumo.ts";
import { banco, categorizarPendentes, enviarTelegram, json, segredoValido, transacoesParaResumo } from "../_shared/servico.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-prumo-segredo"))) return json({ erro: "não autorizado" }, 401);

  try {
    const sb = banco();
    await categorizarPendentes(sb);
    const { inicio, fim } = semanaDe(somarDias(hojeBrasilia(), -7));
    const txs = await transacoesParaResumo(sb, somarDias(inicio, -28), fim);
    const texto = montarResumo(txs, inicio, fim);
    await enviarTelegram(texto);
    return json({ ok: true, inicio, fim, transacoes: txs.length });
  } catch (e) {
    console.error(String(e));
    return json({ erro: String(e) }, 500);
  }
});
