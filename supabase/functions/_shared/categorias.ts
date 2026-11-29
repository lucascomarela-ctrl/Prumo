// Lista fixa de categorias do Prumo. Precisa bater com a migração do banco.

export type TipoCategoria = "despesa" | "receita" | "neutro";

export const CATEGORIAS: Record<string, TipoCategoria> = {
  "Mercado": "despesa",
  "Restaurantes e delivery": "despesa",
  "Transporte": "despesa",
  "Combustível": "despesa",
  "Moradia": "despesa",
  "Contas da casa": "despesa",
  "Saúde": "despesa",
  "Educação": "despesa",
  "Lazer": "despesa",
  "Compras": "despesa",
  "Assinaturas e serviços": "despesa",
  "Viagem": "despesa",
  "Impostos e taxas": "despesa",
  "Pets": "despesa",
  "Presentes e doações": "despesa",
  "Outras despesas": "despesa",
  "Salário": "receita",
  "Rendimentos": "receita",
  "Reembolsos": "receita",
  "Benefícios": "receita",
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
