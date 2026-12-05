// Sugestões de melhoria do app feitas pelo Claude a partir do uso agregado (contagens de telas,
// filtros, reclassificações). Só roda com ANTHROPIC_API_KEY.

import Anthropic from "npm:@anthropic-ai/sdk@1";

const SISTEMA = `Você ajuda a melhorar um app pessoal de controle de gastos chamado Próspero (antes Prumo), usado só pelo Lucas no celular.
Recebe em JSON um resumo de como ele usou o app nos últimos dias: telas abertas, filtros mais usados, reclassificações (inclusive quando corrigiu a IA), confirmações e tempo de revisão.
Proponha melhorias concretas no app que economizem toques e tempo dele, baseadas no padrão de uso.
Regras:
- Cada sugestão precisa citar o dado de uso que a motivou.
- Pense em atalhos, filtros salvos, regras automáticas, telas que ele não usa, correções frequentes da IA.
- Português do Brasil, frases curtas, sem travessões. Não invente números.`;

export interface Sugestoes {
  resumo: string;
  sugestoes: Array<{ titulo: string; motivo: string }>;
}

export async function sugerirMelhorias(uso: unknown): Promise<Sugestoes | null> {
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return null;
  const client = new Anthropic({ apiKey: chave });
  const modelo = Deno.env.get("PRUMO_MODELO_IA") || "claude-opus-5-5";
  const resp = await client.beta.messages.create({
    model: modelo,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: {
            resumo: { type: "string" },
            sugestoes: {
              type: "array",
              items: {
                type: "object",
                properties: { titulo: { type: "string" }, motivo: { type: "string" } },
                required: ["titulo", "motivo"],
                additionalProperties: false,
              },
            },
          },
          required: ["resumo", "sugestoes"],
          additionalProperties: false,
        },
      },
    },
    system: SISTEMA,
    messages: [{ role: "user", content: `Uso do app:\n${JSON.stringify(uso)}\n\nDevolva: resumo (2 frases sobre como ele usa o app) e sugestoes (3 a 5).` }],
  });
  if (resp.stop_reason === "refusal" || resp.stop_reason === "max_tokens") return null;
  // deno-lint-ignore no-explicit-any
  const texto = resp.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return JSON.parse(texto) as Sugestoes;
}
