// Datas no horário de Brasília. Sem dependências externas.

// O Brasil não tem horário de verão desde 2019, então Brasília é sempre UTC-3.
const OFFSET_BRT_MS = 3 * 60 * 60 * 1000;

export function hojeBrasilia(agora: Date = new Date()): string {
  return new Date(agora.getTime() - OFFSET_BRT_MS).toISOString().slice(0, 10);
}

// A Pluggy manda datas em UTC. Quando vem só a data (meia-noite UTC), usa a data como está;
// quando vem com horário, converte para Brasília.
export function dataPluggyParaBrasilia(iso: string): string {
  if (/T00:00:00(\.000)?Z$/.test(iso)) return iso.slice(0, 10);
  return new Date(new Date(iso).getTime() - OFFSET_BRT_MS).toISOString().slice(0, 10);
}

export function somarDias(data: string, dias: number): string {
  const d = new Date(data + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Semana de segunda a domingo que contém a data informada.
export function semanaDe(data: string): { inicio: string; fim: string } {
  const d = new Date(data + "T12:00:00Z");
  const diaSemana = (d.getUTCDay() + 6) % 7; // segunda = 0
  const inicio = somarDias(data, -diaSemana);
  return { inicio, fim: somarDias(inicio, 6) };
}
