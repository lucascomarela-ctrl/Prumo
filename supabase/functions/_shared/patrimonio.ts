// Patrimônio que não chega pelos bancos (FGTS e previdência privada), lido dos extratos do Lucas.
// Fica em `config` (chave "patrimonio"). O app projeta os depósitos do FGTS a partir do último extrato.

export interface ItemPatrimonio {
  id: string;
  grupo: "fgts" | "previdencia";
  nome: string;
  instituicao: string;
  saldo: number;
  data: string; // data do extrato
  jam?: number; // FGTS: juros e atualização por mês (0,004 = 0,4%)
  bruto?: number; // salário bruto que gera os depósitos (só no item que os recebe)
  aliquota?: number; // previdência: parte do bruto depositada por mês (0,1 = 10%); o FGTS é sempre 8%
  nota?: string;
}

const texto = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** Confere e limpa um item. Devolve a mensagem de erro quando algo não serve. */
// deno-lint-ignore no-explicit-any
export function lerItemPatrimonio(x: any): ItemPatrimonio | string {
  const id = texto(x?.id, 60), nome = texto(x?.nome, 60), instituicao = texto(x?.instituicao, 40);
  if (!/^[a-z0-9-]{3,60}$/.test(id)) return "Id inválido";
  if (x.grupo !== "fgts" && x.grupo !== "previdencia") return "Grupo inválido";
  if (!nome || !instituicao) return "Nome ou instituição vazios";
  if (typeof x.saldo !== "number" || !Number.isFinite(x.saldo) || x.saldo < 0 || x.saldo >= 1e10) return "Saldo inválido";
  const dia = String(x.data ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(Date.parse(dia)) || new Date(dia).toISOString().slice(0, 10) !== dia) return "Data inválida";
  const item: ItemPatrimonio = { id, grupo: x.grupo, nome, instituicao, saldo: Math.round(x.saldo * 100) / 100, data: dia };
  if (x.jam != null) {
    if (x.grupo !== "fgts" || typeof x.jam !== "number" || !(x.jam >= 0 && x.jam < 0.02)) return "Juros do FGTS inválidos";
    item.jam = x.jam;
  }
  if (x.bruto != null) {
    if (typeof x.bruto !== "number" || !(x.bruto > 0 && x.bruto < 1e6)) return "Salário bruto inválido";
    item.bruto = x.bruto;
  }
  if (x.grupo === "previdencia" && (x.bruto != null || x.aliquota != null)) {
    if (x.bruto == null || typeof x.aliquota !== "number" || !(x.aliquota > 0 && x.aliquota <= 0.5)) return "Contribuição da previdência inválida";
    item.aliquota = x.aliquota;
  }
  const nota = texto(x.nota, 200);
  if (nota) item.nota = nota;
  return item;
}

/** Junta os itens novos aos gravados (mesmo id troca) e tira os removidos. */
export function juntarPatrimonio(atuais: ItemPatrimonio[], novos: ItemPatrimonio[], remover: string[] = []): ItemPatrimonio[] {
  const m = new Map(atuais.map((i) => [i.id, i]));
  for (const id of remover) m.delete(id);
  for (const i of novos) m.set(i.id, i);
  return [...m.values()];
}
