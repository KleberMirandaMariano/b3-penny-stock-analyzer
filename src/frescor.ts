// Idade de cada dado exibido (preço, opções, P(alta)) e se ele está velho.
// Regras puras, testadas em frescor.test.ts. Horários de Brasília (UTC−3,
// sem horário de verão desde 2019). Feriados da B3 não são considerados:
// num dia seguinte a feriado o selo pode acusar "velho" sem estar.

export interface Frescor {
  /** Texto curto para a faixa: "há 15 min", "pregão de 27/11" */
  rotulo: string;
  /** Verdadeiro quando o dado já deveria ter sido atualizado */
  velho: boolean;
  /** Explicação para o tooltip */
  titulo: string;
}

const BRT_MS = 3 * 3600_000;

/** Data (AAAA-MM-DD), hora em minutos e dia da semana (0 = dom) em Brasília. */
export function brt(d: Date): { data: string; minutos: number; diaSemana: number } {
  const b = new Date(d.getTime() - BRT_MS);
  return {
    data: b.toISOString().slice(0, 10),
    minutos: b.getUTCHours() * 60 + b.getUTCMinutes(),
    diaSemana: b.getUTCDay(),
  };
}

/** "30/11/2026 18:20" (horário de Brasília, formato do update_stocks.py) → Date. */
export function parseDataHora(s: string | null | undefined): Date | null {
  const m = s?.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h = '12', mi = '00'] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi) + BRT_MS);
}

/** Dias úteis (seg–sex) em (de, ate]: sexta → segunda = 1. */
export function diasUteis(de: string, ate: string): number {
  let n = 0;
  const fim = new Date(`${ate}T12:00:00Z`).getTime();
  for (let t = new Date(`${de}T12:00:00Z`).getTime() + 86_400_000; t <= fim; t += 86_400_000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) n += 1;
  }
  return n;
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const ddmmaaaa = (iso: string) => `${ddmm(iso)}/${iso.slice(0, 4)}`;

/** "há 15 min", "há 3 h", "há 2 dias" */
export function haQuanto(de: Date, agora: Date): string {
  const min = Math.max(0, Math.round((agora.getTime() - de.getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return `há ${d} dia${d > 1 ? 's' : ''}`;
}

const ABERTURA = 10 * 60;
const FECHAMENTO = 18 * 60;

/**
 * Preço das ações. O servidor atualiza a cada 30 min durante o pregão.
 * Velho quando: passou mais de um dia útil; ou o pregão de hoje já está
 * correndo há 1 h e o dado é de antes dele; ou, durante o pregão, tem mais
 * de 90 min.
 */
export function frescorPreco(atualizadoEm: Date | null, agora: Date): Frescor {
  if (!atualizadoEm) return { rotulo: 'sem horário', velho: true, titulo: 'A fonte não informou quando o preço foi atualizado.' };
  const a = brt(atualizadoEm);
  const h = brt(agora);
  const util = h.diaSemana !== 0 && h.diaSemana !== 6;
  const atraso = diasUteis(a.data, h.data);
  const idadeMin = (agora.getTime() - atualizadoEm.getTime()) / 60_000;
  const pregaoAberto = util && h.minutos >= ABERTURA && h.minutos <= FECHAMENTO;
  const velho =
    atraso > 1 ||
    (atraso === 1 && util && h.minutos >= ABERTURA + 60) ||
    (atraso === 0 && pregaoAberto && idadeMin > 90);
  const hora = `${String(Math.floor(a.minutos / 60)).padStart(2, '0')}:${String(a.minutos % 60).padStart(2, '0')}`;
  return {
    rotulo: atraso === 0 && a.data === h.data ? haQuanto(atualizadoEm, agora) : `de ${ddmmaaaa(a.data)}`,
    velho,
    titulo: `Preços atualizados em ${ddmmaaaa(a.data)} às ${hora}.${velho ? ' Já deveria ter havido uma atualização depois disso.' : ''}`,
  };
}

/**
 * Dado de fechamento de pregão (COTAHIST das opções, P(alta)). O arquivo do
 * dia sai à noite; até lá vale o pregão anterior. Velho com 2+ dias úteis.
 */
export function frescorPregao(dataRef: string | null | undefined, agora: Date, oQue: string): Frescor {
  if (!dataRef) return { rotulo: 'indisponível', velho: true, titulo: `${oQue}: o servidor não informou a data do pregão.` };
  const iso = dataRef.slice(0, 10);
  const atraso = diasUteis(iso, brt(agora).data);
  const velho = atraso > 1;
  return {
    rotulo: `pregão de ${ddmm(iso)}`,
    velho,
    titulo: `${oQue}: fechamento do pregão de ${ddmmaaaa(iso)}.${velho ? ` Está ${atraso} pregões atrás.` : ''}`,
  };
}

/** Data em Brasília, "21/02/2026". */
export function dataBR(d: Date | null): string | null {
  return d ? ddmmaaaa(brt(d).data) : null;
}

/** "dados de hoje 18:20" · "dados de ontem 18:20" · "dados de 21/02/2026" */
export function rotuloDados(atualizadoEm: Date | null, agora: Date): string {
  if (!atualizadoEm) return 'dados sem data';
  const a = brt(atualizadoEm);
  const h = brt(agora);
  const hora = `${String(Math.floor(a.minutos / 60)).padStart(2, '0')}:${String(a.minutos % 60).padStart(2, '0')}`;
  if (a.data === h.data) return `dados de hoje ${hora}`;
  const ontem = brt(new Date(agora.getTime() - 86_400_000)).data;
  if (a.data === ontem) return `dados de ontem ${hora}`;
  return `dados de ${ddmmaaaa(a.data)}`;
}
