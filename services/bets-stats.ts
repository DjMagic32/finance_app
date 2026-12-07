import type { Bet } from '@/db/schema';
import { listBets } from './bets';

export type BetBucket = { resolved: number; wins: number; winRatePct: number | null };
export type BetStats = {
  resolved: number;
  wins: number;
  losses: number;
  voids: number;
  pending: number;
  byConfianza: Record<'alta' | 'media' | 'baja', BetBucket>;
  byMarket: Record<string, BetBucket>;
  byProfile: Record<string, BetBucket>;
  byLeague: Record<string, BetBucket>;
};

export const MIN_RESOLVED_FOR_HISTORY = 5;

function marketCategory(marketName: string): string {
  const m = marketName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/(descanso|medio\s*tiempo|half.*time|1er\s*tiempo|primer\s*tiempo)/.test(m)) return 'Descanso';
  if (/doble\s*oportunidad|double\s*chance/.test(m)) return 'Doble oportunidad';
  if (/ambos.*marcan|both.*teams.*score|btts/.test(m)) return 'Ambos marcan';
  if (/(total.*goles|goles.*partido|over.*under|mas.*menos)/.test(m)) return 'Total goles';
  if (/handicap/.test(m)) return 'Handicap';
  if (/corner/.test(m)) return 'Cornes';
  if (/tarjeta/.test(m)) return 'Tarjetas';
  if (/goleador|anotador/.test(m)) return 'Goleador';
  if (/resultado|ganador|1x2|moneyline/.test(m)) return '1X2';
  return 'Otros';
}

function emptyBucket(): BetBucket { return { resolved: 0, wins: 0, winRatePct: null }; }

function bumpBucket(bucket: BetBucket, bet: Bet) {
  if (bet.status === 'pendiente' || bet.status === 'void') return;
  bucket.resolved += 1;
  if (bet.status === 'ganada') bucket.wins += 1;
}

function finalize(bucket: BetBucket) {
  bucket.winRatePct = bucket.resolved > 0 ? Math.round((bucket.wins / bucket.resolved) * 100) : null;
}

export async function computeBetStats(): Promise<BetStats> {
  const all = await listBets();
  const stats: BetStats = {
    resolved: 0, wins: 0, losses: 0, voids: 0, pending: 0,
    byConfianza: { alta: emptyBucket(), media: emptyBucket(), baja: emptyBucket() },
    byMarket: {},
    byProfile: {},
    byLeague: {},
  };
  for (const bet of all) {
    if (bet.status === 'pendiente') { stats.pending += 1; continue; }
    if (bet.status === 'void') { stats.voids += 1; continue; }
    stats.resolved += 1;
    if (bet.status === 'ganada') stats.wins += 1; else stats.losses += 1;
    const confianza = bet.confianza as 'alta' | 'media' | 'baja';
    if (stats.byConfianza[confianza]) bumpBucket(stats.byConfianza[confianza], bet);
    const marketKey = marketCategory(bet.market);
    (stats.byMarket[marketKey] ??= emptyBucket());
    bumpBucket(stats.byMarket[marketKey], bet);
    (stats.byProfile[bet.profile] ??= emptyBucket());
    bumpBucket(stats.byProfile[bet.profile], bet);
    const leagueKey = bet.league ?? 'sin liga';
    (stats.byLeague[leagueKey] ??= emptyBucket());
    bumpBucket(stats.byLeague[leagueKey], bet);
  }
  for (const bucket of Object.values(stats.byConfianza)) finalize(bucket);
  for (const bucket of Object.values(stats.byMarket)) finalize(bucket);
  for (const bucket of Object.values(stats.byProfile)) finalize(bucket);
  for (const bucket of Object.values(stats.byLeague)) finalize(bucket);
  return stats;
}

function formatBucketList(entries: [string, BetBucket][]): string {
  return entries
    .filter(([, bucket]) => bucket.resolved >= 2)
    .sort(([, a], [, b]) => b.resolved - a.resolved)
    .map(([key, bucket]) => `${key}: ${bucket.wins}/${bucket.resolved} (${bucket.winRatePct}%)`)
    .join(', ');
}

export function formatHistoryBlock(stats: BetStats): string {
  if (stats.resolved < MIN_RESOLVED_FOR_HISTORY) return '';
  const globalPct = Math.round((stats.wins / stats.resolved) * 100);
  const lines: string[] = [];
  lines.push(`Histórico personal del usuario (${stats.resolved} resueltas, acierto global ${globalPct}%, ${stats.pending} pendientes, ${stats.voids} anuladas).`);
  const conf = formatBucketList(Object.entries(stats.byConfianza));
  if (conf) lines.push(`Acierto por confianza — ${conf}.`);
  const markets = formatBucketList(Object.entries(stats.byMarket));
  if (markets) lines.push(`Acierto por tipo de mercado — ${markets}.`);
  const profiles = formatBucketList(Object.entries(stats.byProfile));
  if (profiles) lines.push(`Acierto por perfil — ${profiles}.`);
  const leagues = formatBucketList(Object.entries(stats.byLeague));
  if (leagues) lines.push(`Acierto por liga — ${leagues}.`);
  lines.push('Usa estos datos con cautela: el histórico es pequeño y solo refleja el desempeño reciente del usuario. Si un tipo de mercado o confianza muestra acierto bajo, sé más conservador allí.');
  return lines.join(' ');
}
