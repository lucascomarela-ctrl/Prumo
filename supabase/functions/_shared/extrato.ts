// Leitura de extratos exportados pelos bancos (OFX e CSV). Sem dependências externas.
//
// Formatos reconhecidos:
//  - OFX (conta corrente e cartão), padrão usado por Itaú, Nubank e a maioria dos bancos
//  - CSV da conta Nubank:   Data,Valor,Identificador,Descrição
//  - CSV do cartão Nubank:  date,title,amount
//  - CSV genérico com colunas de data, descrição e valor (separador vírgula ou ponto e vírgula)

import { normalizar } from "./categorias.ts";

export interface LancamentoExtrato {
  idExterno: string;
  data: string; // yyyy-mm-dd
  descricao: string;
  valor: number; // positivo
  direcao: "DEBIT" | "CREDIT";
}

export interface Extrato {
  formato: string;
  tipoConta: "BANK" | "CREDIT";
  instituicao: string | null;
  numeroConta: string | null;
  lancamentos: LancamentoExtrato[];
}

// ---------- utilitários ----------

// Decodifica o arquivo: OFX antigo costuma vir em Windows-1252.
export function decodificar(bytes: Uint8Array): string {
  const inicio = new TextDecoder("latin1").decode(bytes.slice(0, 400));
  if (/CHARSET:\s*(1252|ISO-?8859)/i.test(inicio) || /ENCODING:\s*USASCII/i.test(inicio)) {
    return new TextDecoder("windows-1252").decode(bytes);
  }
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  // Se o UTF-8 gerou caracteres inválidos, o arquivo provavelmente é Windows-1252.
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8.replace(/^﻿/, "");
}

function centavos(v: number): number {
  return Math.round(Math.abs(v) * 100) / 100;
}

// Hash curto e determinístico (FNV-1a) para gerar ids de linhas sem identificador.
export function hash(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// Gera ids estáveis: mesma linha no mesmo arquivo ou em arquivos com períodos sobrepostos dá o mesmo id.
// Linhas idênticas dentro do arquivo ganham um número de ordem.
function idsPorConteudo(itens: Omit<LancamentoExtrato, "idExterno">[]): LancamentoExtrato[] {
  const vistos = new Map<string, number>();
  return itens.map((t) => {
    const chave = `${t.data}|${t.valor.toFixed(2)}|${t.direcao}|${normalizar(t.descricao)}`;
    const n = (vistos.get(chave) ?? 0) + 1;
    vistos.set(chave, n);
    return { ...t, idExterno: hash(`${chave}|${n}`) };
  });
}

// "1.234,56" | "-1234.56" | "R$ 10,00" | "(10,00)" -> número com sinal
export function numeroBR(texto: string): number | null {
  let s = texto.trim().replace(/R\$\s?/i, "").replace(/\s/g, "");
  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negativo = !negativo;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const ultVirgula = s.lastIndexOf(",");
  const ultPonto = s.lastIndexOf(".");
  if (ultVirgula > ultPonto) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const v = Number(s);
  return Number.isFinite(v) ? (negativo ? -v : v) : null;
}

// dd/mm/aaaa | aaaa-mm-dd | aaaammdd -> aaaa-mm-dd
export function dataBR(texto: string): string | null {
  const s = texto.trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const ano = m[3].length === 2 ? "20" + m[3] : m[3];
    return valida(`${ano}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valida(`${m[1]}-${m[2]}-${m[3]}`);
  m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return valida(`${m[1]}-${m[2]}-${m[3]}`);
  return null;
}

function valida(iso: string): string | null {
  const d = new Date(iso + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

// ---------- OFX ----------

function tag(bloco: string, nome: string): string | null {
  const m = bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i"));
  return m ? m[1].trim() : null;
}

export function lerOFX(texto: string): Extrato {
  const cartao = /<CREDITCARDMSGSRSV1>|<CCSTMTRS>|<CCACCTFROM>/i.test(texto);
  const instituicao = tag(texto, "ORG") ?? tag(texto, "BANKID");
  const numeroConta = tag(texto, "ACCTID");
  const blocos = texto.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>/i)[0]);

  const lancamentos: LancamentoExtrato[] = [];
  const semId: Omit<LancamentoExtrato, "idExterno">[] = [];
  for (const b of blocos) {
    const valor = numeroBR(tag(b, "TRNAMT") ?? "");
    const data = dataBR(tag(b, "DTPOSTED") ?? "");
    if (valor === null || valor === 0 || !data) continue;
    const descricao = [tag(b, "NAME"), tag(b, "MEMO")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || "(sem descrição)";
    // Conta corrente: negativo é saída. Cartão no OFX: negativo é compra, positivo é pagamento ou estorno.
    const direcao: "DEBIT" | "CREDIT" = valor < 0 ? "DEBIT" : "CREDIT";
    const item = { data, descricao, valor: centavos(valor), direcao };
    const fitid = tag(b, "FITID");
    if (fitid) lancamentos.push({ ...item, idExterno: fitid });
    else semId.push(item);
  }
  return {
    formato: "OFX",
    tipoConta: cartao ? "CREDIT" : "BANK",
    instituicao,
    numeroConta,
    lancamentos: [...lancamentos, ...idsPorConteudo(semId)],
  };
}

// ---------- CSV ----------

function separarLinha(linha: string, sep: string): string[] {
  const out: string[] = [];
  let atual = "";
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (c === '"') {
      if (aspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        aspas = !aspas;
      }
    } else if (c === sep && !aspas) {
      out.push(atual.trim());
      atual = "";
    } else {
      atual += c;
    }
  }
  out.push(atual.trim());
  return out;
}

function acharColuna(cab: string[], opcoes: string[]): number {
  return cab.findIndex((c) => opcoes.some((o) => c === o || c.startsWith(o)));
}

export function lerCSV(texto: string, tipoPadrao: "BANK" | "CREDIT" = "BANK"): Extrato {
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim());
  if (linhas.length < 2) throw new Error("Arquivo CSV vazio");
  const sep = (linhas[0].match(/;/g) ?? []).length > (linhas[0].match(/,/g) ?? []).length ? ";" : ",";
  const cab = separarLinha(linhas[0], sep).map(normalizar);

  const iData = acharColuna(cab, ["data", "date", "dt"]);
  const iDesc = acharColuna(cab, ["descricao", "title", "historico", "lancamento", "estabelecimento", "description", "memo"]);
  const iValor = acharColuna(cab, ["valor", "amount", "value", "montante"]);
  const iId = acharColuna(cab, ["identificador", "id"]);
  if (iData < 0 || iDesc < 0 || iValor < 0) {
    throw new Error("Não achei as colunas de data, descrição e valor no CSV");
  }

  // CSV do cartão Nubank (date,title,amount): valor positivo é compra.
  const nubankCartao = cab[iData] === "date" && cab[iDesc] === "title" && cab[iValor] === "amount";
  const nubankConta = iId >= 0 && cab[iId] === "identificador";
  const tipoConta: "BANK" | "CREDIT" = nubankCartao ? "CREDIT" : nubankConta ? "BANK" : tipoPadrao;
  const compraPositiva = nubankCartao || (!nubankConta && tipoConta === "CREDIT");

  const comId: LancamentoExtrato[] = [];
  const semId: Omit<LancamentoExtrato, "idExterno">[] = [];
  for (const linha of linhas.slice(1)) {
    const col = separarLinha(linha, sep);
    const data = dataBR(col[iData] ?? "");
    const valor = numeroBR(col[iValor] ?? "");
    if (!data || valor === null || valor === 0) continue;
    const descricao = (col[iDesc] ?? "").replace(/\s+/g, " ").trim() || "(sem descrição)";
    const saida = compraPositiva ? valor > 0 : valor < 0;
    const item = { data, descricao, valor: centavos(valor), direcao: (saida ? "DEBIT" : "CREDIT") as "DEBIT" | "CREDIT" };
    const id = iId >= 0 ? col[iId] : "";
    if (id) comId.push({ ...item, idExterno: id });
    else semId.push(item);
  }

  return {
    formato: nubankCartao ? "CSV Nubank cartão" : nubankConta ? "CSV Nubank conta" : "CSV",
    tipoConta,
    instituicao: nubankCartao || nubankConta ? "Nubank" : null,
    numeroConta: null,
    lancamentos: [...comId, ...idsPorConteudo(semId)],
  };
}

// ---------- entrada única ----------

// Lê o arquivo e descobre o formato. `dica` é a legenda que o Lucas manda junto
// com o arquivo no Telegram (ex.: "c6 cartão"), usada para nomear a conta.
export function lerExtrato(bytes: Uint8Array, nomeArquivo: string, dica = ""): Extrato {
  const texto = decodificar(bytes);
  const d = normalizar(`${dica} ${nomeArquivo}`);
  const dicaCartao = /\b(cartao|fatura|credito|card)\b/.test(d);
  const ehOFX = /\.ofx$/i.test(nomeArquivo) || /<OFX>/i.test(texto);
  const extrato = ehOFX ? lerOFX(texto) : lerCSV(texto, dicaCartao ? "CREDIT" : "BANK");
  if (dicaCartao && ehOFX) extrato.tipoConta = "CREDIT";

  const bancos: Array<[RegExp, string]> = [
    [/\bc6\b/, "C6 Bank"],
    [/\bitau\b/, "Itaú"],
    [/\bbtg\b/, "BTG Pactual"],
    [/\bnu(bank)?\b/, "Nubank"],
    [/\bticket\b/, "Ticket"],
  ];
  const pistas = normalizar(`${dica} ${nomeArquivo} ${extrato.instituicao ?? ""}`);
  for (const [re, nome] of bancos) {
    if (re.test(pistas)) {
      extrato.instituicao = nome;
      break;
    }
  }
  if (extrato.instituicao && /^\d+$/.test(extrato.instituicao)) {
    const codigos: Record<string, string> = { "336": "C6 Bank", "341": "Itaú", "208": "BTG Pactual", "260": "Nubank", "0260": "Nubank", "0341": "Itaú" };
    extrato.instituicao = codigos[extrato.instituicao] ?? `Banco ${extrato.instituicao}`;
  }
  return extrato;
}

// Id da conta que recebe o extrato importado.
export function idContaExtrato(e: Extrato): string {
  if (e.instituicao === "Ticket") return "manual-ticket";
  const banco = normalizar(e.instituicao ?? "desconhecido").replace(/ /g, "-");
  const tipo = e.tipoConta === "CREDIT" ? "cartao" : "conta";
  const numero = e.numeroConta ? "-" + e.numeroConta.replace(/\D/g, "").slice(-6) : "";
  return `arquivo-${banco}-${tipo}${numero}`;
}
