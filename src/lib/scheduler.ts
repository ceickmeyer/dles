import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { refreshEloCache } from './eloCache';

export interface SchedulerResult {
	created: boolean;
	sessionName?: string;
	skippedReason?: 'no_schedule' | 'session_exists';
	finished?: number;
}

// Shared by the two schedule editor routes (a day-by-day view and a full
// game-by-day grid) — their data needs are identical, only the UI differs.
export async function loadWeeklySchedule(supabase: SupabaseClient<Database>) {
	const [{ data: schedule }, { data: games }] = await Promise.all([
		supabase.from('weekly_schedule').select('*').order('day_of_week'),
		supabase.from('games').select('id, name, icon_emoji').order('name')
	]);

	return {
		schedule: schedule ?? [],
		games: games ?? []
	};
}

function getNYDate(date: Date): { dateStr: string; dayOfWeek: number } {
	const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(date);
	const [y, m, d] = dateStr.split('-').map(Number);
	const dayOfWeek = new Date(y, m - 1, d).getDay(); // 0=Sun … 6=Sat
	return { dateStr, dayOfWeek };
}

export async function runScheduler(supabase: SupabaseClient<Database>): Promise<SchedulerResult> {
	const now = new Date();
	const { dateStr: todayStr, dayOfWeek } = getNYDate(now);

	// Finish any active/lobby sessions from previous dates
	const { data: stale } = await supabase
		.from('sessions')
		.select('id')
		.in('status', ['active', 'lobby'])
		.lt('date', todayStr);
	if (stale && stale.length > 0) {
		const { error: finishError } = await supabase
			.from('sessions')
			.update({ status: 'finished' })
			.in(
				'id',
				stale.map((s) => s.id)
			);
		if (finishError) throw new Error(`Failed to finish stale sessions: ${finishError.message}`);
	}
	const finished = stale?.length ?? 0;
	if (finished > 0) await refreshEloCache(supabase);

	// Look up today's weekly schedule
	const { data: schedule } = await supabase
		.from('weekly_schedule')
		.select('*')
		.eq('day_of_week', dayOfWeek)
		.maybeSingle();

	// If a session already exists for today, leave it alone — unless it has no
	// games. That happens when a past run created the session but failed to add
	// its lineup; without this, every later run skipped it as "already exists"
	// and the day stayed empty.
	const { data: existing } = await supabase
		.from('sessions')
		.select('id, session_games(count)')
		.eq('date', todayStr)
		.order('created_at')
		.limit(1);
	const existingSession = existing?.[0];
	if (existingSession) {
		const gameCount =
			(existingSession.session_games as unknown as { count: number }[])?.[0]?.count ?? 0;
		if (gameCount > 0) return { created: false, skippedReason: 'session_exists', finished };
	}

	const gameIds = await existingGameIds((schedule?.game_ids as string[] | undefined) ?? []);
	if (!schedule || gameIds.length === 0) {
		return { created: false, skippedReason: 'no_schedule', finished };
	}

	// Auto-generate session name from date
	const readableDate = new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		weekday: 'long',
		month: 'long',
		day: 'numeric'
	}).format(now);
	const sessionName = `Game Night — ${readableDate}`;

	let sessionId: string;
	if (existingSession) {
		sessionId = existingSession.id;
	} else {
		const { data: session, error } = await supabase
			.from('sessions')
			.insert({ name: sessionName, date: todayStr, status: 'active' })
			.select('id')
			.single();
		if (error || !session) return { created: false, finished };
		sessionId = session.id;
	}

	let specialGameId: string | null = schedule.special_game_id;
	if (schedule.random_special || (specialGameId && !gameIds.includes(specialGameId))) {
		specialGameId = gameIds[Math.floor(Math.random() * gameIds.length)];
	}

	const gameInserts = gameIds.map((gameId, i) => ({
		session_id: sessionId,
		game_id: gameId,
		sort_order: i,
		is_special: gameId === specialGameId
	}));

	const { error: gamesError } = await supabase.from('session_games').insert(gameInserts);
	if (gamesError) {
		// Don't leave an empty session behind; remove it so the next run retries.
		if (!existingSession) await supabase.from('sessions').delete().eq('id', sessionId);
		throw new Error(`Failed to add games to today's session: ${gamesError.message}`);
	}

	return { created: true, sessionName, finished };

	// Drops IDs of games that have since been deleted. One stale ID in the
	// schedule used to fail the whole lineup insert on its foreign key.
	async function existingGameIds(ids: string[]): Promise<string[]> {
		if (ids.length === 0) return [];
		const { data, error } = await supabase.from('games').select('id').in('id', ids);
		if (error) throw new Error(`Failed to look up scheduled games: ${error.message}`);
		const found = new Set((data ?? []).map((g) => g.id));
		return ids.filter((id) => found.has(id));
	}
}
