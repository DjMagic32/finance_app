import { desc, eq } from 'drizzle-orm';

import { db, nowISO } from '@/db';
import { bets, type Bet } from '@/db/schema';

export type BetStatus = 'pendiente' | 'ganada' | 'perdida' | 'void';

export type BetInsert = {
  captureId: string;
  matchId: number;
  matchUtcDate: string | null;
  league: string | null;
  homeTeam: string;
  awayTeam: string;
  market: string;
  selection: string;
  odd: number;
  confianza: 'alta' | 'media' | 'baja';
  profile: 'conservador' | 'equilibrado' | 'arriesgado';
};

export async function insertBet(input: BetInsert): Promise<number> {
  const rows = await db
    .insert(bets)
    .values({ ...input, status: 'pendiente', createdAt: nowISO() })
    .returning({ id: bets.id });
  return rows[0]?.id ?? 0;
}

export async function listBets(status?: BetStatus): Promise<Bet[]> {
  if (status) return db.select().from(bets).where(eq(bets.status, status)).orderBy(desc(bets.createdAt));
  return db.select().from(bets).orderBy(desc(bets.createdAt));
}

export async function updateBetStatus(id: number, status: BetStatus): Promise<void> {
  await db
    .update(bets)
    .set({ status, resolvedAt: status === 'pendiente' ? null : nowISO() })
    .where(eq(bets.id, id));
}

export async function deleteBet(id: number): Promise<void> {
  await db.delete(bets).where(eq(bets.id, id));
}
