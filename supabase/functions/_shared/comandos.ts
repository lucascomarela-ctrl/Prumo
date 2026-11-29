// Interpretação dos comandos do bot do Telegram. Sem dependências externas.

import { NOMES_CATEGORIAS, normalizar } from "./categorias.ts";

export type Comando =
  | { tipo: "ticket"; valor: number; descricao: string; direcao: "DEBIT" | "CREDIT"; data: string | null }
  | { tipo: "cat"; codigo: number; categoria: string }
  | { tipo: "semana"; anterior: boolean }
  | { tipo: "categorias" }
  | { tipo: "ajuda" }
  | { tipo: "erro"; mensagem: string };

export const AJUDA = [
  "<b>Comandos do Prumo</b>",
  "",
  "<code>/ticket 32,50 almoço restaurante</code>: lança um gasto no Ticket",
  "<code>/ticket 32,50 almoço 27/11</code>: com data",
  "<code>/ticket recarga 1200</code>: registra o crédito mensal do Ticket",
  "<code>/cat 123 Mercado</code>: corrige a categoria da transação #123 e cria uma regra",
  "<code>/semana</code>: resumo da semana atual até agora",
  "<code>/semana passada</code>: resumo da semana anterior",
  "<code>/categorias</code>: lista as categorias",
  "",
  "Para importar um extrato, mande o arquivo OFX ou CSV aqui. Na legenda, diga o banco e se é cartão, por exemplo: <code>c6 cartão</code>",
].join("\n");

// "1.234,56" | "1234,56" | "1234.56" | "32" -> número
export function lerValor(texto: string): number | null {
  let s = texto.replace(/^r\$/i, "").trim();
  if (!/^\d[\d.,]*$/.test(s)) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const v = Number(s);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

export function acharCategoria(texto: string): string | null {
  const alvo = normalizar(texto);
  if (!alvo) return null;
  const exata = NOMES_CATEGORIAS.find((c) => normalizar(c) === alvo);
  if (exata) return exata;
  const comeca = NOMES_CATEGORIAS.filter((c) => normalizar(c).startsWith(alvo));
  if (comeca.length === 1) return comeca[0];
  const contem = NOMES_CATEGORIAS.filter((c) => normalizar(c).includes(alvo));
  return contem.length === 1 ? contem[0] : null;
}

// dd/mm ou dd/mm/aaaa -> yyyy-mm-dd (usa o ano de "hoje" quando não informado)
function lerData(token: string, hoje: string): string | null {
  const m = token.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!m) return null;
  const dia = m[1].padStart(2, "0");
  const mes = m[2].padStart(2, "0");
  let ano = m[3] ?? hoje.slice(0, 4);
  if (ano.length === 2) ano = "20" + ano;
  const iso = `${ano}-${mes}-${dia}`;
  const d = new Date(iso + "T12:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  // Sem ano e data no futuro: é do ano passado.
  if (!m[3] && iso > hoje) return `${Number(ano) - 1}-${mes}-${dia}`;
  return iso;
}

export function interpretar(texto: string, hoje: string): Comando {
  const partes = texto.trim().split(/\s+/);
  const cmd = (partes.shift() ?? "").toLowerCase().replace(/@.*$/, "");

  switch (cmd) {
    case "/start":
    case "/ajuda":
    case "/help":
      return { tipo: "ajuda" };

    case "/categorias":
      return { tipo: "categorias" };

    case "/semana":
      return { tipo: "semana", anterior: normalizar(partes.join(" ")).startsWith("passada") };

    case "/cat": {
      const codigo = Number((partes.shift() ?? "").replace("#", ""));
      const categoria = acharCategoria(partes.join(" "));
      if (!Number.isInteger(codigo) || codigo <= 0) return { tipo: "erro", mensagem: "Informe o número da transação. Exemplo: /cat 123 Mercado" };
      if (!categoria) return { tipo: "erro", mensagem: "Não reconheci a categoria. Veja a lista com /categorias" };
      return { tipo: "cat", codigo, categoria };
    }

    case "/ticket": {
      let direcao: "DEBIT" | "CREDIT" = "DEBIT";
      if (partes[0] && normalizar(partes[0]) === "recarga") {
        direcao = "CREDIT";
        partes.shift();
      }
      const valor = lerValor(partes.shift() ?? "");
      if (valor === null) return { tipo: "erro", mensagem: "Informe o valor. Exemplo: /ticket 32,50 almoço" };
      let data: string | null = null;
      if (partes.length) {
        const ultima = lerData(partes[partes.length - 1], hoje);
        if (ultima) {
          data = ultima;
          partes.pop();
        }
      }
      const descricao = partes.join(" ") || (direcao === "CREDIT" ? "Recarga Ticket" : "Gasto Ticket");
      return { tipo: "ticket", valor, descricao, direcao, data };
    }

    default:
      return { tipo: "ajuda" };
  }
}
