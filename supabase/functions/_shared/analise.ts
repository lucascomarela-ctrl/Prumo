// Análise gerencial dos gastos feita pelo Claude a partir de um resumo já agregado
// pelo app (totais por mês, categorias, recorrentes). Só roda com ANTHROPIC_API_KEY.

import Anthropic from "npm:@anthropic-ai/sdk@1";

const SISTEMA = `Você é um consultor financeiro pessoal direto e prático, escrevendo em português do Brasil para o Lucas.
Recebe um resumo em JSON das finanças dele (valores em reais) e devolve uma análise gerencial curta e acionável.
Regras:
- Baseie cada afirmação nos números do resumo. Não invente dados.
- Foque em onde ele pode gastar menos e economizar mais: cite a categoria ou o estabelecimento e o valor por mês que dá para poupar.
- Não recomende produtos financeiros, investimentos específicos nem bancos.
- Não use travessões. Frases curtas.`;

export interface Analise {
  diagnostico: string;
  acoes: Array<{ titulo: string; detalhe: string; economia_mensal: number }>;
  alerta: string;
}

export async function analisarComIA(resumo: unknown): Promise<Analise | null> {
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return null;
  const client = new Anthropic({ apiKey: chave });
  const modelo = Deno.env.get("PRUMO_MODELO_IA") || "claude-opus-5-5";
  const resp = await client.beta.messages.create({
    model: modelo,
    max_tokens: 3000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: {
            diagnostico: { type: "string" },
            acoes: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  titulo: { type: "string" },
                  detalhe: { type: "string" },
                  economia_mensal: { type: "number" },
                },
                required: ["titulo", "detalhe", "economia_mensal"],
                additionalProperties: false,
              },
            },
            alerta: { type: "string" },
          },
          required: ["diagnostico", "acoes", "alerta"],
          additionalProperties: false,
        },
      },
    },
    system: SISTEMA,
    messages: [{
      role: "user",
      content: `Resumo das finanças:\n${JSON.stringify(resumo)}\n\nDevolva: diagnostico (3 a 4 frases), acoes (3 a 5 ações concretas com economia mensal estimada em reais) e alerta (1 frase sobre o maior risco, ou vazio).`,
    }],
  });
  if (resp.stop_reason === "refusal" || resp.stop_reason === "max_tokens") return null;
  const texto = resp.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return JSON.parse(texto) as Analise;
}
