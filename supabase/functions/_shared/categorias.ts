// Lista fixa de categorias do Prumo (as mesmas da planilha de contas de casa).
// Precisa bater com a migração do banco.

export type TipoCategoria = "despesa" | "receita" | "neutro";

export const CATEGORIAS: Record<string, TipoCategoria> = {
  "Supermercado": "despesa",
  "Alimentação": "despesa",
  "Transporte": "despesa",
  "Moradia": "despesa",
  "Contas de Casa": "despesa",
  "Saúde": "despesa",
  "Educação": "despesa",
  "Diversão": "despesa",
  "Coisas para casa": "despesa",
  "Vestuário": "despesa",
  "Presentes": "despesa",
  "Seguro": "despesa",
  "Impostos": "despesa",
  "Gatos": "despesa",
  "Barbearia": "despesa",
  "Academia e Suplemento": "despesa",
  "Chá": "despesa",
  "Casamento": "despesa",
  "Outros": "despesa",
  "Salário": "receita",
  "Rendimentos": "receita",
  "Reembolso": "receita",
  "Benefícios": "receita",
  "Transferência Lorena": "receita",
  "Rachar conta": "receita",
  "Estorno": "receita",
  "Outras receitas": "receita",
  "Transferência entre contas": "neutro",
  "Pagamento de fatura": "neutro",
  "Investimentos": "neutro",
};

export const NOMES_CATEGORIAS = Object.keys(CATEGORIAS);

export function tipoDaCategoria(nome: string | null | undefined): TipoCategoria | null {
  if (!nome) return null;
  return CATEGORIAS[nome] ?? null;
}

// Remove acentos, deixa minúsculo e junta espaços, para comparar descrições.
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Categorias de verdade vêm do banco (o Lucas pode criar novas pelo app). A lista fixa acima
// serve de base e de reserva se o banco não responder.
export function mesclarCategorias(doBanco: Array<{ nome: string; tipo: string }> | null | undefined): Record<string, TipoCategoria> {
  const out: Record<string, TipoCategoria> = { ...CATEGORIAS };
  for (const c of doBanco ?? []) if (c.tipo === "despesa" || c.tipo === "receita" || c.tipo === "neutro") out[c.nome] = c.tipo;
  return out;
}
