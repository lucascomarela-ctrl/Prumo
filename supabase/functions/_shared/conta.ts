// Conta única: a conta do Supabase Auth do Jardim Digital também abre o Próspero, só para o dono.
// O app manda "Authorization: Bearer <sessão>"; o servidor confere a sessão no servidor de contas
// (função "ia" do Jardim, rota conta/sessao) e compara com a conta ligada (tabela config, chave "conta").
// Ligar a conta exige a chave do app (PRUMO_CHAVE_APP): só quem já tem acesso consegue.
// Lógica pura, sem dependências, para testar com node --test.

export const CONTAS_URL = "https://jlsgozzuoakjfiqzatid.supabase.co/functions/v1/ia";

export interface Usuario { uid: string; email: string }
export interface ContaLigada { uid: string; email?: string }
export type Conferir = (sessao: string) => Promise<Usuario | null>;

// A sessão do Supabase é um JWT (três partes separadas por ponto).
export function sessaoDoCabecalho(autorizacao: string | null): string {
  const s = (autorizacao || "").replace(/^Bearer\s+/i, "").trim();
  return s.split(".").length === 3 ? s : "";
}

// Confere a sessão no servidor de contas. Guarda a resposta boa por 5 minutos na memória.
const guardadas = new Map<string, { u: Usuario; ate: number }>();
export function criarConferir(url = CONTAS_URL, buscar: typeof fetch = fetch, agora: () => number = Date.now): Conferir {
  return async (sessao) => {
    if (!sessao) return null;
    const g = guardadas.get(sessao);
    if (g && g.ate > agora()) return g.u;
    const r = await buscar(url.replace(/\/+$/, "") + "/conta/sessao", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessao },
      body: "{}",
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    if (!j?.uid) return null;
    if (guardadas.size > 100) guardadas.clear();
    const u = { uid: String(j.uid), email: String(j.email || "") };
    guardadas.set(sessao, { u, ate: agora() + 5 * 60000 });
    return u;
  };
}

// Quem pode usar o app: quem tem a chave, ou a conta ligada com sessão válida.
export async function podeEntrar(chaveOk: boolean, sessao: string, ligada: () => Promise<ContaLigada | null>, conferir: Conferir): Promise<boolean> {
  if (chaveOk) return true;
  if (!sessao) return false;
  const u = await conferir(sessao).catch(() => null);
  if (!u) return false;
  const c = await ligada();
  return !!c && c.uid === u.uid;
}

// Liga a conta ao app. Devolve o que gravar ou o erro para mostrar.
export async function ligarConta(chaveOk: boolean, sessao: string, atual: ContaLigada | null, conferir: Conferir): Promise<{ gravar?: ContaLigada; erro?: string }> {
  if (!chaveOk) return { erro: "Para ligar a conta, conecte este aparelho com a chave do app primeiro." };
  const u = await conferir(sessao).catch(() => null);
  if (!u) return { erro: "Sessão da conta inválida ou expirada. Entre de novo." };
  if (atual && atual.uid !== u.uid) return { erro: "Já existe outra conta ligada. Desligue a atual antes de ligar esta." };
  return { gravar: { uid: u.uid, email: u.email } };
}
