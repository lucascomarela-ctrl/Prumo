import { test } from "node:test";
import assert from "node:assert/strict";
import { dataBR, idContaExtrato, lerExtrato, numeroBR } from "../supabase/functions/_shared/extrato.ts";

const bytes = (s: string) => new TextEncoder().encode(s);

const OFX_CONTA = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>ITAU</ORG></FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0341<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261124120000[-3:BRT]<TRNAMT>-45.90<FITID>A1<MEMO>PIX ENVIADO PADARIA</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261125<TRNAMT>5000.00<FITID>A2<MEMO>SALARIO</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const OFX_CARTAO = `<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>5555</CCACCTFROM>
<BANKTRANLIST>
<STMTTRN><DTPOSTED>20261120<TRNAMT>-120,50<FITID>C1<MEMO>IFOOD</STMTTRN>
<STMTTRN><DTPOSTED>20261121<TRNAMT>800.00<FITID>C2<MEMO>PAGAMENTO RECEBIDO</STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

test("números e datas em formato brasileiro", () => {
  assert.equal(numeroBR("1.234,56"), 1234.56);
  assert.equal(numeroBR("-45.90"), -45.9);
  assert.equal(numeroBR("R$ -10,00"), -10);
  assert.equal(numeroBR("(10,00)"), -10);
  assert.equal(numeroBR("1,234.56"), 1234.56);
  assert.equal(dataBR("24/11/2026"), "2026-11-24");
  assert.equal(dataBR("20261124120000[-3:BRT]"), "2026-11-24");
  assert.equal(dataBR("31/02/2026"), null);
});

test("OFX de conta corrente do Itaú", () => {
  const e = lerExtrato(bytes(OFX_CONTA), "extrato.ofx");
  assert.equal(e.tipoConta, "BANK");
  assert.equal(e.instituicao, "Itaú");
  assert.equal(e.lancamentos.length, 2);
  assert.deepEqual(e.lancamentos[0], { idExterno: "A1", data: "2026-11-24", descricao: "PIX ENVIADO PADARIA", valor: 45.9, direcao: "DEBIT" });
  assert.equal(e.lancamentos[1].direcao, "CREDIT");
  assert.equal(idContaExtrato(e), "arquivo-itau-conta-123456");
});

test("OFX de cartão: negativo é compra, positivo é pagamento", () => {
  const e = lerExtrato(bytes(OFX_CARTAO), "fatura.ofx", "c6");
  assert.equal(e.tipoConta, "CREDIT");
  assert.equal(e.instituicao, "C6 Bank");
  assert.equal(e.lancamentos[0].direcao, "DEBIT");
  assert.equal(e.lancamentos[0].valor, 120.5);
  assert.equal(e.lancamentos[1].direcao, "CREDIT");
});

test("CSV da conta Nubank", () => {
  const csv = "Data,Valor,Identificador,Descrição\n24/11/2026,-32.50,abc-1,Compra no débito - Padaria\n25/11/2026,1000.00,abc-2,Transferência recebida pelo Pix";
  const e = lerExtrato(bytes(csv), "NU_123.csv");
  assert.equal(e.formato, "CSV Nubank conta");
  assert.equal(e.instituicao, "Nubank");
  assert.equal(e.tipoConta, "BANK");
  assert.deepEqual(e.lancamentos.map((l) => [l.idExterno, l.direcao, l.valor]), [["abc-1", "DEBIT", 32.5], ["abc-2", "CREDIT", 1000]]);
});

test("CSV do cartão Nubank: positivo é compra", () => {
  const csv = "date,title,amount\n2026-11-20,Uber *Trip,25.30\n2026-11-21,Pagamento recebido,-500.00\n2026-11-21,Uber *Trip,25.30";
  const e = lerExtrato(bytes(csv), "Nubank_2026-11.csv");
  assert.equal(e.tipoConta, "CREDIT");
  assert.equal(e.lancamentos[0].direcao, "DEBIT");
  assert.equal(e.lancamentos[1].direcao, "CREDIT");
  // Mesmo conteúdo em datas diferentes gera ids diferentes; o mesmo arquivo de novo gera os mesmos ids.
  assert.notEqual(e.lancamentos[0].idExterno, e.lancamentos[2].idExterno);
  const outra = lerExtrato(bytes(csv), "Nubank_2026-11.csv");
  assert.deepEqual(outra.lancamentos.map((l) => l.idExterno), e.lancamentos.map((l) => l.idExterno));
});

test("CSV genérico com ponto e vírgula, cartão pela legenda", () => {
  const csv = "Data;Lançamento;Valor\n20/11/2026;POSTO SHELL;150,00\n20/11/2026;POSTO SHELL;150,00";
  const e = lerExtrato(bytes(csv), "fatura.csv", "btg cartão");
  assert.equal(e.tipoConta, "CREDIT");
  assert.equal(e.instituicao, "BTG Pactual");
  assert.equal(e.lancamentos.length, 2);
  assert.equal(e.lancamentos[0].direcao, "DEBIT");
  assert.notEqual(e.lancamentos[0].idExterno, e.lancamentos[1].idExterno); // compras iguais no mesmo dia não somem
});

test("Windows-1252 com acento", () => {
  const latin = new Uint8Array([...bytes("CHARSET:1252\n<OFX><STMTTRN><DTPOSTED>20261124<TRNAMT>-1.00<FITID>X<MEMO>CAF"), 0xc9, ...bytes("</STMTTRN></OFX>")]);
  const e = lerExtrato(latin, "a.ofx", "itau");
  assert.equal(e.lancamentos[0].descricao, "CAFÉ");
});

test("legenda do Ticket vai para a conta manual", () => {
  const csv = "Data;Descrição;Valor\n20/11/2026;RESTAURANTE X;-35,00";
  const e = lerExtrato(bytes(csv), "ticket.csv", "ticket");
  assert.equal(idContaExtrato(e), "manual-ticket");
});
