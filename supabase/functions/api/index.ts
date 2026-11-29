// API do app de celular. Uma rota só, com a ação no corpo:
//
//   POST /functions/v1/api  { "acao": "dados", "meses": 13 }
//   POST /functions/v1/api  { "acao": "categoria", "id": "...", "categoria": "Mercado", "regra": true }
//   POST /functions/v1/api  { "acao": "lancar", "contaId": "manual-ticket", "data": "2026-11-28", ... }
//   POST /functions/v1/api  { "acao": "apagar", "id": "manual-..." }
//   POST /functions/v1/api  { "acao": "importar", "nome": "extrato.ofx", "dica": "c6 cartão", "base64": "..." }
//   POST /functions/v1/api  { "acao": "sincronizar" }
//
// Exige o cabeçalho X-Prumo-Chave igual a PRUMO_CHAVE_APP.

import { CATEGORIAS } from "../_shared/categorias.ts";
import { hojeBrasilia, somarDias } from "../_shared/datas.ts";
import { lerExtrato } from "../_shared/extrato.ts";
import {
  apagarManual,
  banco,
  categorizarPendentes,
  corrigirCategoria,
  dadosDoApp,
  importarExtrato,
  lancarManual,
  segredoValido,
  sincronizarTudo,
} from "../_shared/servico.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Prumo-Chave",
  "Access-Control-Max-Age": "86400",
};

function resposta(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

class ErroDoUsuario extends Error {}
const exigir = (cond: unknown, msg: string) => {
  if (!cond) throw new ErroDoUsuario(msg);
};

function base64ParaBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// deno-lint-ignore no-explicit-any
async function executar(c: any) {
  const sb = banco();
  switch (c?.acao) {
    case "dados": {
      const meses = Math.min(Math.max(Number(c.meses) || 13, 1), 36);
      return await dadosDoApp(sb, somarDias(hojeBrasilia(), -31 * meses));
    }

    case "categoria": {
      exigir(typeof c.id === "string" && c.id, "Transação não informada");
      exigir(CATEGORIAS[c.categoria], "Categoria inválida");
      const sub = typeof c.subcategoria === "string" && c.subcategoria ? c.subcategoria.slice(0, 60) : null;
      const grupo = ["Pessoal", "Compartilhado", "Casamento"].includes(c.grupo) ? c.grupo : null;
      const essencial = typeof c.essencial === "boolean" ? c.essencial : null;
      const r = await corrigirCategoria(sb, c.id, c.categoria, c.regra !== false, { subcategoria: sub, essencial, grupo });
      exigir(r, "Transação não encontrada");
      return r;
    }

    case "lancar": {
      const valor = Number(c.valor);
      exigir(Number.isFinite(valor) && valor > 0 && valor < 10_000_000, "Valor inválido");
      exigir(/^\d{4}-\d{2}-\d{2}$/.test(c.data ?? ""), "Data inválida");
      exigir(c.direcao === "DEBIT" || c.direcao === "CREDIT", "Tipo inválido");
      exigir(CATEGORIAS[c.categoria], "Categoria inválida");
      const { data: conta } = await sb.from("contas").select("id, tipo").eq("id", c.contaId ?? "").maybeSingle();
      exigir(conta?.tipo === "MANUAL", "Só dá para lançar em contas manuais");
      const descricao = String(c.descricao ?? "").trim() || (c.direcao === "CREDIT" ? "Crédito" : "Gasto");
      return await lancarManual(sb, { contaId: conta!.id, data: c.data, descricao, valor, direcao: c.direcao, categoria: c.categoria });
    }

    case "apagar": {
      exigir(typeof c.id === "string", "Transação não informada");
      await apagarManual(sb, c.id);
      return { ok: true };
    }

    case "importar": {
      exigir(typeof c.base64 === "string" && c.base64.length < 7_000_000, "Arquivo ausente ou maior que 5 MB");
      const nome = String(c.nome ?? "extrato");
      exigir(/\.(ofx|csv|txt)$/i.test(nome), "Use um arquivo OFX ou CSV");
      let extrato;
      try {
        extrato = lerExtrato(base64ParaBytes(c.base64), nome, String(c.dica ?? ""));
      } catch (e) {
        throw new ErroDoUsuario(`Não consegui ler o arquivo: ${(e as Error).message}`);
      }
      exigir(extrato.lancamentos.length, "O arquivo não tem lançamentos que eu reconheça");
      exigir(extrato.instituicao, "Não identifiquei o banco. Escolha o banco antes de importar");
      const r = await importarExtrato(sb, extrato);
      const cat = await categorizarPendentes(sb);
      return { ...r, formato: extrato.formato, instituicao: extrato.instituicao, tipoConta: extrato.tipoConta, semCategoria: cat.restantes };
    }

    case "sincronizar":
      return await sincronizarTudo(sb);

    default:
      throw new ErroDoUsuario("Ação desconhecida");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return resposta({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-prumo-chave"), "PRUMO_CHAVE_APP")) return resposta({ erro: "Chave de acesso inválida" }, 401);

  const corpo = await req.json().catch(() => null);
  try {
    return resposta(await executar(corpo));
  } catch (e) {
    if (e instanceof ErroDoUsuario) return resposta({ erro: e.message }, 400);
    console.error(String(e));
    return resposta({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
  }
});
