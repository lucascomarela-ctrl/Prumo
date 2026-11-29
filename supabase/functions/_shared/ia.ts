// Última camada da categorização: pede ao Claude a categoria, a subcategoria e se o gasto é
// essencial nas transações que nenhuma regra resolveu. Também completa a subcategoria e o
// essencial das que já têm categoria (nesse caso a categoria vem fixa e não muda).
// Só roda se ANTHROPIC_API_KEY estiver configurada.

import Anthropic from "npm:@anthropic-ai/sdk@1";
import { CATEGORIAS, NOMES_CATEGORIAS } from "./categorias.ts";

export interface ItemParaIA {
  id: string;
  descricao: string;
  valor: number;
  direcao: "DEBIT" | "CREDIT";
  conta: string;
  categoria?: string | null; // quando vem preenchida, a IA só escolhe subcategoria e essencial
}

export interface SugestaoIA {
  categoria: string;
  subcategoria: string | null;
  essencial: boolean | null;
}

function sistema(subs: Map<string, string[]>, nomes: string[]): string {
  const lista = nomes.map((c) => {
    const s = subs.get(c) ?? [];
    return `- ${c}${s.length ? `: ${s.join(" | ")}` : ""}`;
  }).join("\n");
  return `Você classifica transações financeiras pessoais de um brasileiro em categorias e subcategorias fixas.
Para cada transação, responda a categoria, a subcategoria e se a despesa é essencial.
Regras:
- DEBIT é saída de dinheiro; CREDIT é entrada (em cartão de crédito, CREDIT costuma ser estorno e fica na mesma categoria da compra).
- Quando a linha trouxer "categoria: X", mantenha exatamente essa categoria e escolha só a subcategoria e o essencial.
- A subcategoria tem que ser um dos nomes listados para a categoria escolhida. Se a categoria não tiver subcategorias ou nenhuma servir, responda null.
- essencial: true para gastos necessários (mercado, moradia, contas de casa, saúde, transporte do dia a dia, educação, impostos, seguros); false para supérfluos (lazer, delivery, presentes, compras por impulso). Para receitas e movimentações neutras, null.
- PIX ou TED para pessoa física sem pista clara: "Outros" (saída) ou "Outras receitas" (entrada).
- Use "Outros" ou "Outras receitas" quando não houver pista suficiente; não invente.
Categorias e subcategorias:
${lista}`;
}

export async function categorizarComIA(itens: ItemParaIA[], subs: Map<string, string[]>, tipos: Record<string, string> = CATEGORIAS): Promise<Map<string, SugestaoIA>> {
  const NOMES = Object.keys(tipos).length ? Object.keys(tipos) : NOMES_CATEGORIAS;
  const resultado = new Map<string, SugestaoIA>();
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave || itens.length === 0) return resultado;

  const client = new Anthropic({ apiKey: chave });
  const modelo = Deno.env.get("PRUMO_MODELO_IA") || "claude-opus-5-5";
  const SISTEMA = sistema(subs, NOMES);
  const todasSubs = [...new Set([...subs.values()].flat())];

  // Lotes de 50, até 5 ao mesmo tempo: em sequência, mil transações passavam do tempo da função.
  let parar = false;
  const umLote = async (lote: ItemParaIA[]) => {
    if (parar) return;
    const entrada = lote
      .map((t, n) => `${n}. [${t.direcao}] ${t.conta} | ${t.descricao} | R$ ${t.valor.toFixed(2)}${t.categoria ? ` | categoria: ${t.categoria}` : ""}`)
      .join("\n");

    try {
      const resp = await client.beta.messages.create({
        model: modelo,
        max_tokens: 8192,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: {
          effort: "low",
          format: {
            type: "json_schema",
            schema: {
              type: "object",
              properties: {
                itens: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      indice: { type: "integer" },
                      categoria: { type: "string", enum: NOMES },
                      subcategoria: { anyOf: [{ type: "string", enum: todasSubs.length ? todasSubs : ["-"] }, { type: "null" }] },
                      essencial: { anyOf: [{ type: "boolean" }, { type: "null" }] },
                    },
                    required: ["indice", "categoria", "subcategoria", "essencial"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["itens"],
              additionalProperties: false,
            },
          },
        },
        system: SISTEMA,
        messages: [{ role: "user", content: `Classifique:\n${entrada}` }],
      });

      if (resp.stop_reason === "refusal" || resp.stop_reason === "max_tokens") {
        console.warn("IA não classificou o lote:", resp.stop_reason);
        return;
      }
      // deno-lint-ignore no-explicit-any
      const texto = resp.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      const dados = JSON.parse(texto) as { itens: Array<{ indice: number; categoria: string; subcategoria: string | null; essencial: boolean | null }> };
      for (const r of dados.itens) {
        const t = lote[r.indice];
        if (!t) continue;
        const categoria = t.categoria || r.categoria;
        if (!NOMES.includes(categoria)) continue;
        const sub = r.subcategoria && (subs.get(categoria) ?? []).includes(r.subcategoria) ? r.subcategoria : null;
        const essencial = tipos[categoria] === "despesa" && typeof r.essencial === "boolean" ? r.essencial : null;
        resultado.set(t.id, { categoria, subcategoria: sub, essencial });
      }
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) {
        console.warn("IA com limite de uso; tenta de novo na próxima sincronização.");
        parar = true; return;
      }
      if (e instanceof Anthropic.APIError) {
        console.error("Erro da API do Claude:", e.status, e.message);
        parar = true; return;
      }
      console.error("Falha ao interpretar a resposta da IA:", String(e));
    }
  };
  const lotes: ItemParaIA[][] = [];
  for (let i = 0; i < itens.length; i += 50) lotes.push(itens.slice(i, i + 50));
  for (let i = 0; i < lotes.length && !parar; i += 5) await Promise.all(lotes.slice(i, i + 5).map(umLote));
  return resultado;
}
