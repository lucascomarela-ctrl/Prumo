// Última camada da categorização: pede ao Claude a categoria das transações
// que nenhuma regra resolveu. Só roda se ANTHROPIC_API_KEY estiver configurada.

import Anthropic from "npm:@anthropic-ai/sdk@1";
import { NOMES_CATEGORIAS } from "./categorias.ts";

export interface ItemParaIA {
  id: string;
  descricao: string;
  valor: number;
  direcao: "DEBIT" | "CREDIT";
  conta: string;
}

const SISTEMA = `Você classifica transações financeiras pessoais de um brasileiro em categorias fixas.
Responda apenas com a categoria mais provável para cada transação, usando exatamente um dos nomes da lista.
Regras:
- DEBIT é saída de dinheiro; CREDIT é entrada (em cartão de crédito, CREDIT costuma ser estorno e fica na mesma categoria da compra).
- PIX ou TED para pessoa física sem pista clara: "Outras despesas" (saída) ou "Outras receitas" (entrada).
- Use "Outras despesas" ou "Outras receitas" quando não houver pista suficiente; não invente.
Categorias: ${NOMES_CATEGORIAS.join(" | ")}`;

export async function categorizarComIA(itens: ItemParaIA[]): Promise<Map<string, string>> {
  const resultado = new Map<string, string>();
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave || itens.length === 0) return resultado;

  const client = new Anthropic({ apiKey: chave });
  const modelo = Deno.env.get("PRUMO_MODELO_IA") || "claude-opus-5-5";

  // Lotes de 50, até 5 ao mesmo tempo: em sequência, mil transações passavam do tempo da função.
  let parar = false;
  const umLote = async (lote: ItemParaIA[]) => {
    if (parar) return;
    const entrada = lote
      .map((t, n) => `${n}. [${t.direcao}] ${t.conta} | ${t.descricao} | R$ ${t.valor.toFixed(2)}`)
      .join("\n");

    try {
      const resp = await client.beta.messages.create({
        model: modelo,
        max_tokens: 4096,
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
                      categoria: { type: "string", enum: NOMES_CATEGORIAS },
                    },
                    required: ["indice", "categoria"],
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
      const texto = resp.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      const dados = JSON.parse(texto) as { itens: Array<{ indice: number; categoria: string }> };
      for (const r of dados.itens) {
        const t = lote[r.indice];
        if (t && NOMES_CATEGORIAS.includes(r.categoria)) resultado.set(t.id, r.categoria);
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
