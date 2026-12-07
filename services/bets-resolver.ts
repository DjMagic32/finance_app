import type { Bet } from '@/db/schema';
import { listBets, updateBetStatus, type BetStatus } from './bets';

export type MatchFinalScore = {
  matchId: number;
  status: string;
  fullTimeHome: number | null;
  fullTimeAway: number | null;
  halfTimeHome: number | null;
  halfTimeAway: number | null;
};

async function footballRequest(path: string, token: string) {
  if (!token.trim()) throw new Error('Configura la clave de Football-Data.org.');
  const response = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { 'X-Auth-Token': token.trim() },
  });
  if (!response.ok) {
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) throw new Error('Football-Data.org rechazó la clave.');
    if (response.status === 429) throw new Error('Football-Data alcanzó su límite; intenta más tarde.');
    throw new Error(`Football-Data devolvió HTTP ${response.status}.`);
  }
  return response.json();
}

export async function fetchMatchFinalScore(matchId: number, token: string): Promise<MatchFinalScore | null> {
  const data = await footballRequest(`matches/${matchId}`, token);
  if (!data || typeof data.status !== 'string') return null;
  if (!['FINISHED', 'AWARDED'].includes(data.status)) return null;
  return {
    matchId,
    status: data.status,
    fullTimeHome: typeof data.score?.fullTime?.home === 'number' ? data.score.fullTime.home : null,
    fullTimeAway: typeof data.score?.fullTime?.away === 'number' ? data.score.fullTime.away : null,
    halfTimeHome: typeof data.score?.halfTime?.home === 'number' ? data.score.halfTime.home : null,
    halfTimeAway: typeof data.score?.halfTime?.away === 'number' ? data.score.halfTime.away : null,
  };
}

function norm(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function tokenize(s: string): string[] {
  const noise = new Set(['futbol', 'football', 'club']);
  return norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !noise.has(t));
}

function teamMatches(selection: string, teamName: string): boolean {
  if (!selection || !teamName) return false;
  if (norm(selection) === norm(teamName)) return true;
  const sel = tokenize(selection);
  const team = tokenize(teamName);
  if (sel.length === 0 || team.length === 0) return false;
  return sel.some((t) => team.includes(t));
}

export type ResolverOutcome =
  | { status: BetStatus; reason: string }
  | { status: null; reason: string };

function resolve1X2(bet: Bet, home: number, away: number, selNorm: string, selection: string): ResolverOutcome {
  const result = home > away ? 'home' : home < away ? 'away' : 'draw';
  const scoreText = `Marcador ${home}-${away}.`;
  if (/^1$|^local$|^home$|^casa$/.test(selNorm)) return { status: result === 'home' ? 'ganada' : 'perdida', reason: scoreText };
  if (/^2$|^visitante$|^away$|^fuera$/.test(selNorm)) return { status: result === 'away' ? 'ganada' : 'perdida', reason: scoreText };
  if (/^x$|^empate$|^draw$/.test(selNorm)) return { status: result === 'draw' ? 'ganada' : 'perdida', reason: scoreText };
  const hitHome = teamMatches(selection, bet.homeTeam);
  const hitAway = teamMatches(selection, bet.awayTeam);
  if (hitHome && hitAway) return { status: null, reason: 'Selección ambigua entre local y visitante.' };
  if (hitHome) return { status: result === 'home' ? 'ganada' : 'perdida', reason: scoreText };
  if (hitAway) return { status: result === 'away' ? 'ganada' : 'perdida', reason: scoreText };
  return { status: null, reason: 'Selección 1X2 no reconocida.' };
}

function resolveDoubleChance(home: number, away: number, selNorm: string): ResolverOutcome {
  const result = home > away ? 'home' : home < away ? 'away' : 'draw';
  const covers = new Set<string>();
  if (/^[12x]{2}$/.test(selNorm)) {
    for (const ch of selNorm) {
      if (ch === '1') covers.add('home');
      else if (ch === '2') covers.add('away');
      else if (ch === 'x') covers.add('draw');
    }
  } else {
    if (/local|home|casa/.test(selNorm)) covers.add('home');
    if (/empate|draw/.test(selNorm)) covers.add('draw');
    if (/visitante|away|fuera/.test(selNorm)) covers.add('away');
  }
  if (covers.size !== 2) return { status: null, reason: 'Doble oportunidad no identificada.' };
  return { status: covers.has(result) ? 'ganada' : 'perdida', reason: `Marcador ${home}-${away}.` };
}

function parseThreshold(selection: string): number | null {
  const match = selection.match(/(\d+)(?:[.,](\d+))?/);
  if (!match) return null;
  const whole = parseInt(match[1], 10);
  if (!Number.isFinite(whole)) return null;
  if (!match[2]) return whole;
  const fractionDigits = match[2];
  const fraction = parseInt(fractionDigits, 10) / Math.pow(10, fractionDigits.length);
  return whole + fraction;
}

function resolveOverUnder(home: number, away: number, selNorm: string, selection: string): ResolverOutcome {
  const total = home + away;
  const isOver = /m[aá]s\s*de|over|\bmas\s*de|^\+/.test(selNorm) || selNorm.startsWith('+');
  const isUnder = /menos\s*de|under|^-/.test(selNorm) || selNorm.startsWith('-');
  if (!isOver && !isUnder) return { status: null, reason: 'No se detectó Más/Menos.' };
  const threshold = parseThreshold(selection);
  if (threshold === null) return { status: null, reason: 'No se pudo leer la línea de goles.' };
  if (total === threshold) return { status: 'void', reason: `Total ${total} exactamente en la línea ${threshold}; empuje.` };
  const over = total > threshold;
  const ok = isOver ? over : !over;
  return { status: ok ? 'ganada' : 'perdida', reason: `Total ${total} vs. línea ${threshold}.` };
}

export function resolveBet(bet: Bet, score: MatchFinalScore): ResolverOutcome {
  const { fullTimeHome: fh, fullTimeAway: fa, halfTimeHome: hh, halfTimeAway: ha } = score;
  if (fh === null || fa === null) return { status: null, reason: 'Marcador final no disponible.' };
  const market = norm(bet.market);
  const selNorm = norm(bet.selection);
  if (!market || !selNorm) return { status: null, reason: 'Mercado o selección vacíos.' };

  if (/(descanso|medio\s*tiempo|half.*time|1er\s*tiempo|primer\s*tiempo)/.test(market)) {
    if (hh === null || ha === null) return { status: null, reason: 'Marcador al descanso no disponible.' };
    return resolve1X2(bet, hh, ha, selNorm, bet.selection);
  }
  if (/doble\s*oportunidad|double\s*chance/.test(market)) {
    return resolveDoubleChance(fh, fa, selNorm);
  }
  if (/ambos.*marcan|both.*teams.*score|\bbtts\b/.test(market)) {
    const both = fh > 0 && fa > 0;
    if (/^s[ií]$|^yes$/.test(selNorm)) return { status: both ? 'ganada' : 'perdida', reason: `Marcador ${fh}-${fa}.` };
    if (/^no$/.test(selNorm)) return { status: both ? 'perdida' : 'ganada', reason: `Marcador ${fh}-${fa}.` };
    return { status: null, reason: 'Opción no reconocida en Ambos marcan.' };
  }
  if (/(total.*goles|goles.*partido|over.*under|m[aá]s.*menos)/.test(market)) {
    return resolveOverUnder(fh, fa, selNorm, bet.selection);
  }
  if (/resultado|ganador|1x2|moneyline/.test(market)) {
    return resolve1X2(bet, fh, fa, selNorm, bet.selection);
  }
  return { status: null, reason: 'Mercado no admite auto-resolución en esta versión.' };
}

export type AutoResolveResult = {
  resolved: number;
  unresolved: number;
  noData: number;
  errors: string[];
};

const MATCH_SETTLE_BUFFER_MS = 2 * 60 * 60 * 1000;

export async function autoResolvePendingBets(token: string): Promise<AutoResolveResult> {
  if (!token.trim()) throw new Error('Configura la clave de Football-Data.org para auto-resolver.');
  const pending = await listBets('pendiente');
  const now = Date.now();
  const ready = pending.filter((bet) =>
    bet.matchId > 0 &&
    bet.matchUtcDate !== null &&
    Number.isFinite(Date.parse(bet.matchUtcDate)) &&
    Date.parse(bet.matchUtcDate) + MATCH_SETTLE_BUFFER_MS < now,
  );
  const byMatch = new Map<number, Bet[]>();
  for (const bet of ready) {
    const arr = byMatch.get(bet.matchId) ?? [];
    arr.push(bet);
    byMatch.set(bet.matchId, arr);
  }
  let resolved = 0;
  let unresolved = 0;
  let noData = 0;
  const errors: string[] = [];
  for (const [matchId, batch] of byMatch) {
    try {
      const score = await fetchMatchFinalScore(matchId, token);
      if (!score) { noData += batch.length; continue; }
      for (const bet of batch) {
        const outcome = resolveBet(bet, score);
        if (outcome.status) {
          await updateBetStatus(bet.id, outcome.status);
          resolved += 1;
        } else {
          unresolved += 1;
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'error desconocido';
      errors.push(`Partido ${matchId}: ${message}`);
      unresolved += batch.length;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { resolved, unresolved, noData, errors };
}
