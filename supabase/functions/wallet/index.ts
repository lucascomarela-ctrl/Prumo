// Recebe o gasto do Apple Wallet na hora, enviado pela automação "Transação" do app Atalhos do iPhone.
//
// POST /functions/v1/wallet
//   Cabeçalho  X-Prumo-Wallet: <token mostrado no Perfil do app>
//   Corpo JSON { "cartao": "C6 Carbon", "comerciante": "Padaria X", "valor": "R$ 45,90" }
//
// Grava o gasto como pendente (selo "Wallet" no app), já com categoria pelas regras e pelo histórico.
// Quando o mesmo gasto chega pelo Open Finance, a sincronização concilia e tira a duplicata.

import { anotarTentativaWallet, banco, categorizarPendentes, json, registrarWallet, tokenWalletValido } from "../_shared/servico.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  const sb = banco();
  if (!(await tokenWalletValido(sb, req.headers.get("x-prumo-wallet")))) { await anotarTentativaWallet(sb, "token recusado"); return json({ erro: "não autorizado" }, 401); }

  let c: Record<string, unknown> = {};
  const tipo = req.headers.get("content-type") ?? "";
  try {
    if (tipo.includes("application/json")) c = await req.json();
    else if (tipo.includes("form")) c = Object.fromEntries((await req.formData()).entries());
    else c = JSON.parse(await req.text());
  } catch {
    await anotarTentativaWallet(sb, "corpo inválido");
    return json({ erro: "corpo inválido" }, 400);
  }

  try {
    const r = await registrarWallet(sb, c);
    if ("erro" in r) { await anotarTentativaWallet(sb, r.erro ?? "erro", c); return json(r, 422); }
    await anotarTentativaWallet(sb, "repetido" in r ? "repetido" : "gravado", c);
    // Categoria pelas regras e pelo histórico logo depois de responder, sem segurar o atalho.
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    const tarefa = categorizarPendentes(sb).catch((e) => console.error("categorizar wallet", String(e)));
    if (rt?.waitUntil) rt.waitUntil(tarefa);
    else await tarefa;
    return json(r);
  } catch (e) {
    console.error(String(e));
    return json({ erro: "erro no servidor" }, 500);
  }
});
