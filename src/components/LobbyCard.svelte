<script lang="ts">
	import { onMount } from 'svelte';
	import { supabase } from '$lib/supabase';
	import { cleanShareText, parseShareText } from '$lib/parsers';
	import { playerStore } from '$lib/stores/player';
	import { dnfScore, isDnf, formatScore } from '$lib/utils';
	import { sounds } from '$lib/sounds';
	import { canHover } from '$lib/hover';
	import ParseConfirm from './ParseConfirm.svelte';
	import ConnectionsForm from './ConnectionsForm.svelte';
	import DecipherForm from './DecipherForm.svelte';
	import type { Game } from '$lib/database.types';
	import type { RankedScore } from '$lib/scoring';
	import { MEDAL_EMOJI } from '$lib/scoring';

	// Catppuccin Mocha
	const CARD_ACCENTS = [
		{ header: 'rgba(137,180,250,0.14)', border: 'rgba(137,180,250,0.45)' }, // blue
		{ header: 'rgba(166,227,161,0.14)', border: 'rgba(166,227,161,0.45)' }, // green
		{ header: 'rgba(250,179,135,0.14)', border: 'rgba(250,179,135,0.45)' }, // peach
		{ header: 'rgba(203,166,247,0.14)', border: 'rgba(203,166,247,0.45)' }, // mauve
		{ header: 'rgba(148,226,213,0.14)', border: 'rgba(148,226,213,0.45)' }, // teal
		{ header: 'rgba(243,139,168,0.14)', border: 'rgba(243,139,168,0.45)' } // flamingo
	];

	const FEATURED_ACCENT = { header: 'rgba(249,226,175,0.16)', border: 'rgba(249,226,175,0.70)' };

	let {
		game,
		sessionId = '',
		playerId = '',
		myScore = null,
		preview = false,
		onscored,
		rankedScores = [],
		currentPlayerId = '',
		onCopyResults,
		resultsCopied = false,
		colorIndex = 0,
		featured = false,
		prevWinnerId = null,
		prevFullRanking = []
	}: {
		game: Game;
		sessionId?: string;
		playerId?: string;
		myScore?: number | null;
		preview?: boolean;
		onscored?: (rawScore: number) => void;
		rankedScores?: RankedScore[];
		currentPlayerId?: string;
		onCopyResults?: () => void;
		resultsCopied?: boolean;
		colorIndex?: number;
		featured?: boolean;
		prevWinnerId?: string | null;
		prevFullRanking?: { player_id: string; player_name: string; rank: number; total: number }[];
	} = $props();

	const accent = $derived(
		featured ? FEATURED_ACCENT : CARD_ACCENTS[colorIndex % CARD_ACCENTS.length]
	);

	let previewScore = $state<number | null>(null);

	// svelte-ignore state_referenced_locally -- intentional: preview cards start expanded, then expanded is managed independently
	let expanded = $state(preview);
	let shareText = $state('');
	let manualScore = $state('');
	let parsedScore = $state<number | null>(null);
	let showConfirm = $state(false);
	let submitting = $state(false);
	let error = $state('');
	let pendingPick = $state<number | null>(null);

	const effectiveScore = $derived(preview ? previewScore : myScore);
	const submitted = $derived(effectiveScore !== null);
	const myDnf = $derived(effectiveScore !== null && isDnf(effectiveScore, game));

	const isSpecialParser = $derived(
		game.share_parser === 'connections' || game.share_parser === 'decipher'
	);
	const mode = $derived(game.input_mode ?? 'auto');
	const showQuickPick = $derived(
		!isSpecialParser &&
			(mode === 'buttons'
				? game.max_score !== null && game.max_score >= 1 && game.max_score <= 12
				: mode === 'auto'
					? game.max_score !== null && game.max_score >= 1 && game.max_score <= 12
					: false)
	);
	const showPaste = $derived(
		!isSpecialParser &&
			(mode === 'parser'
				? !!game.share_parser
				: mode === 'auto'
					? !!game.share_parser
					: mode === 'buttons' || mode === 'manual'
						? false
						: !!game.share_parser)
	);
	const showManual = $derived(
		!isSpecialParser &&
			(mode === 'manual' || (mode === 'auto' && !showQuickPick && !game.share_parser))
	);
	const quickPickRange = $derived(
		showQuickPick ? Array.from({ length: game.max_score! }, (_, i) => i + 1) : []
	);
	const gameDnfScore = $derived(dnfScore(game));

	const GAME_TIPS: Record<string, string> = {
		connections:
			'More points for solving hardest-first — 🟪🟦🟩🟨. Points off for mistakes. Perfect score is 200.',
		decipher: '10 minute time limit. Each hint used adds 1 minute penalty.',
		quordle:
			'Each word scores 10 minus your guess count (1 guess = 9 pts, DNF = 0). Max score across all 4 words is 36.',
		wikigame: 'Connect the Wiki pages with the fewest clicks possible. Ties broken by faster speed.'
	};
	const tip = $derived(
		game.description || (game.share_parser ? (GAME_TIPS[game.share_parser] ?? null) : null)
	);

	let tipVisible = $state(false);
	let tipX = $state(0);
	let tipY = $state(0);

	function showTip(e: MouseEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		tipX = rect.left;
		tipY = rect.top - 8;
		tipVisible = true;
	}
	function hideTip() {
		tipVisible = false;
	}

	let shareTipText = $state<string | null>(null);
	let shareTipX = $state(0);
	let shareTipY = $state(0);

	function showShareTip(e: MouseEvent, text: string) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		shareTipX = rect.left + rect.width / 2;
		shareTipY = rect.top - 8;
		shareTipText = text;
	}
	function hideShareTip() {
		shareTipText = null;
	}

	let crownTipVisible = $state(false);
	let crownTipX = $state(0);
	let crownTipY = $state(0);

	function showCrownTip(e: MouseEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		crownTipX = rect.left;
		crownTipY = rect.top - 8;
		crownTipVisible = true;
	}
	function hideCrownTip() {
		crownTipVisible = false;
	}

	function toggle() {
		expanded = !expanded;
	}

	// Tap-to-toggle for info tooltips. Only wired on touch devices — see
	// $lib/hover for why hover and tap-toggle are never layered on one trigger.
	function toggleTip(isOpen: boolean, open: (e: MouseEvent) => void, close: () => void) {
		return (e: MouseEvent) => {
			e.stopPropagation();
			if (isOpen) close();
			else open(e);
		};
	}

	onMount(() => {
		if (canHover) return;
		function closeAll() {
			tipVisible = false;
			shareTipText = null;
			crownTipVisible = false;
		}
		document.addEventListener('click', closeAll);
		return () => document.removeEventListener('click', closeAll);
	});

	function tryParse() {
		error = '';
		const result = parseShareText(shareText.trim(), game.share_parser, game.share_regex);
		if (result !== null) {
			parsedScore = result;
			showConfirm = true;
		} else error = 'Could not parse — make sure you paste the full share text.';
	}

	function validateScore(score: number): string {
		if (!Number.isFinite(score)) return 'Enter a valid number.';
		if (score < 0) return 'Score cannot be negative.';
		if (game.max_score !== null && score > game.max_score && !isDnf(score, game))
			return `Score cannot exceed ${game.max_score}.`;
		return '';
	}

	async function confirmParsed(score: number) {
		showConfirm = false;
		const err = validateScore(score);
		if (err) {
			error = err;
			return;
		}
		await doSubmit(score, cleanShareText(shareText.trim(), game.share_parser));
	}

	async function submitManual() {
		const n = Number(manualScore);
		if (isNaN(n) || manualScore === '') {
			error = 'Enter a valid number.';
			return;
		}
		const err = validateScore(n);
		if (err) {
			error = err;
			return;
		}
		await doSubmit(n);
	}

	async function doSubmit(score: number, text?: string) {
		submitting = true;
		pendingPick = score;
		error = '';
		if (preview) {
			await new Promise((r) => setTimeout(r, 300));
			previewScore = score;
			submitting = false;
			pendingPick = null;
			expanded = false;
			sounds.submit();
			return;
		}
		const { error: dbError } = await supabase.from('scores').upsert(
			{
				session_id: sessionId,
				game_id: game.id,
				player_id: playerId,
				raw_score: score,
				share_text: text ?? null
			},
			{ onConflict: 'session_id,game_id,player_id' }
		);
		submitting = false;
		if (dbError) {
			pendingPick = null;
			if (dbError.code === '23503') {
				playerStore.clear();
				return;
			}
			error = dbError.message;
			return;
		}
		pendingPick = null;
		expanded = false;
		onscored?.(score);
	}

	function quickPickClass(n: number): string {
		const active = pendingPick ?? effectiveScore;
		if (active === null)
			return 'border-ayu-border bg-ayu-surface2 text-white hover:border-ayu-gold';
		// If DNF is selected, all number buttons dim
		if (gameDnfScore !== null && active === gameDnfScore)
			return 'border-ayu-border bg-ayu-surface2 text-ayu-muted';
		if (game.scoring_direction === 'higher_is_better') {
			return n <= active
				? 'border-ayu-green bg-ayu-green/20 text-ayu-green'
				: 'border-ayu-red/40 bg-ayu-red/10 text-ayu-red/60';
		}
		return n <= active
			? 'border-ayu-gold bg-ayu-gold/20 text-ayu-gold'
			: 'border-ayu-border bg-ayu-surface2 text-ayu-muted';
	}

	function dnfClass(): string {
		const active = pendingPick ?? effectiveScore;
		const selected = gameDnfScore !== null && active === gameDnfScore;
		return selected
			? 'border-ayu-red bg-ayu-red/20 text-ayu-red font-bold'
			: 'border-ayu-red/40 bg-ayu-surface2 text-ayu-red/70 hover:border-ayu-red hover:text-ayu-red';
	}
</script>

<div
	class="overflow-hidden rounded-xl border transition-all duration-200"
	style={`border-width:${submitted ? '1px' : '2px'};border-color:${accent.border};background-color:${
		submitted
			? myDnf
				? 'color-mix(in srgb,var(--color-ayu-red) 6%,var(--color-ayu-surface))'
				: 'color-mix(in srgb,var(--color-ayu-green) 6%,var(--color-ayu-surface))'
			: 'var(--color-ayu-surface)'
	}`}
>
	<!-- Always-visible header -->
	<div class="flex items-center gap-3 px-4 py-3" style="background-color:{accent.header}">
		{#if game.url}
			<a
				href={game.url}
				target="_blank"
				rel="noopener noreferrer"
				onclick={(e) => e.stopPropagation()}
				aria-label="Play {game.name}"
				class="shrink-0 text-3xl transition-transform hover:scale-110 active:scale-95"
				>{game.icon_emoji ?? '🎮'}</a
			>
		{:else}
			<span role="img" aria-label={game.name} class="shrink-0 text-3xl"
				>{game.icon_emoji ?? '🎮'}</span
			>
		{/if}
		<div class="min-w-0 flex-1">
			<div class="flex items-center gap-1.5 leading-tight">
				<p class="font-semibold text-white">{game.name}</p>
				{#if tip}
					<button
						onmouseenter={canHover ? showTip : undefined}
						onmouseleave={canHover ? hideTip : undefined}
						onclick={!canHover ? toggleTip(tipVisible, showTip, hideTip) : undefined}
						class="shrink-0 text-ayu-blue transition-colors hover:text-white"
						aria-label="Game info"
					>
						<svg
							width="14"
							height="14"
							viewBox="0 0 24 24"
							fill="none"
							xmlns="http://www.w3.org/2000/svg"
						>
							<circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" />
							<path d="M12 17V11" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
							<circle
								cx="1"
								cy="1"
								r="1.25"
								transform="matrix(1 0 0 -1 11 9)"
								fill="currentColor"
							/>
						</svg>
					</button>
				{/if}
			</div>
			{#if game.url}
				<a
					href={game.url}
					target="_blank"
					rel="noopener noreferrer"
					onclick={(e) => e.stopPropagation()}
					class="inline-flex items-center gap-0.5 rounded-md bg-ayu-blue/20 px-1.5 py-0.5 text-xs font-semibold transition hover:bg-ayu-blue/30 {submitted
						? 'text-ayu-blue/40'
						: 'text-ayu-blue'}"
				>
					Play ↗
				</a>
			{/if}
		</div>

		<a
			href="/leaderboard/game/{game.id}"
			onclick={(e) => e.stopPropagation()}
			class="group/chart relative shrink-0 text-ayu-muted transition-colors hover:text-zinc-300"
			aria-label="Game History"
		>
			<svg
				width="18"
				height="18"
				viewBox="0 0 24 24"
				fill="none"
				xmlns="http://www.w3.org/2000/svg"
			>
				<path
					fill-rule="evenodd"
					clip-rule="evenodd"
					d="M14 20.5V4.25C14 3.52169 13.9984 3.05091 13.9518 2.70403C13.908 2.37872 13.8374 2.27676 13.7803 2.21967C13.7232 2.16258 13.6213 2.09197 13.296 2.04823C12.9491 2.00159 12.4783 2 11.75 2C11.0217 2 10.5509 2.00159 10.204 2.04823C9.87872 2.09197 9.77676 2.16258 9.71967 2.21967C9.66258 2.27676 9.59197 2.37872 9.54823 2.70403C9.50159 3.05091 9.5 3.52169 9.5 4.25V20.5H14Z"
					fill="currentColor"
				/>
				<path
					d="M8 8.75C8 8.33579 7.66421 8 7.25 8H4.25C3.83579 8 3.5 8.33579 3.5 8.75V20.5H8V8.75Z"
					fill="currentColor"
				/>
				<path
					d="M20 13.75C20 13.3358 19.6642 13 19.25 13H16.25C15.8358 13 15.5 13.3358 15.5 13.75V20.5H20V13.75Z"
					fill="currentColor"
				/>
				<path
					d="M1.75 20.5C1.33579 20.5 1 20.8358 1 21.25C1 21.6642 1.33579 22 1.75 22H21.75C22.1642 22 22.5 21.6642 22.5 21.25C22.5 20.8358 22.1642 20.5 21.75 20.5H21.5H20H15.5H14H9.5H8H3.5H2H1.75Z"
					fill="currentColor"
				/>
			</svg>
			<span
				class="pointer-events-none absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 rounded border border-ayu-border bg-zinc-900 px-2 py-0.5 text-xs whitespace-nowrap text-white opacity-0 transition-opacity group-hover/chart:opacity-100"
			>
				Game History
			</span>
		</a>

		{#if submitted}
			<div class="flex items-center gap-2">
				<div
					class="flex items-center gap-1.5 {myDnf ? 'text-ayu-red' : 'text-ayu-green'}"
					role="status"
				>
					<span>{myDnf ? '✗' : '✓'}</span>
					<span class="text-sm font-semibold tabular-nums">
						{effectiveScore !== null ? formatScore(effectiveScore, game) : ''}
					</span>
				</div>
				<button
					onclick={toggle}
					class="rounded-lg px-2.5 py-1 text-xs font-medium transition
						{expanded ? 'bg-ayu-surface2 text-ayu-muted' : 'bg-ayu-surface2 text-zinc-400 hover:text-white'}"
				>
					{expanded ? 'Cancel' : 'Edit'}
				</button>
			</div>
		{:else}
			<button
				onclick={toggle}
				class="rounded-lg px-3 py-1.5 text-sm font-semibold transition hover:brightness-110 {expanded
					? 'bg-ayu-surface2 text-ayu-muted'
					: 'bg-ayu-gold text-ayu-bg'}"
			>
				{expanded ? 'Cancel' : 'Submit'}
			</button>
		{/if}
	</div>

	{#if expanded}
		<div class="space-y-4 border-t border-ayu-border px-4 pt-3 pb-4">
			{#if game.share_parser === 'connections'}
				<ConnectionsForm onsubmit={doSubmit} myScore={submitted ? effectiveScore : null} />
			{:else if game.share_parser === 'decipher'}
				<DecipherForm
					onsubmit={doSubmit}
					myScore={submitted ? effectiveScore : null}
					dnfScore={gameDnfScore}
				/>
			{:else}
				<!-- Quick-pick buttons -->
				{#if showQuickPick}
					<div>
						<p class="mb-2 text-xs font-medium text-zinc-400">
							{game.scoring_direction === 'higher_is_better'
								? 'How many did you get right?'
								: 'How many guesses?'}
						</p>
						<div class="flex flex-wrap gap-1.5">
							{#each quickPickRange as n}
								<button
									onclick={() => doSubmit(n)}
									disabled={submitting}
									class="h-9 w-9 rounded-lg border text-sm font-bold transition disabled:cursor-not-allowed {quickPickClass(
										n
									)}"
								>
									{n}
								</button>
							{/each}
							{#if game.allow_dnf && gameDnfScore !== null}
								<button
									onclick={() => doSubmit(gameDnfScore)}
									disabled={submitting}
									class="h-9 rounded-lg border px-2.5 text-sm transition disabled:cursor-not-allowed {dnfClass()}"
									title="Did not solve"
								>
									✗
								</button>
							{/if}
						</div>
					</div>
				{/if}

				<!-- Paste & parse -->
				{#if showPaste}
					{#if showQuickPick}
						<div class="flex items-center gap-2 text-xs text-ayu-muted">
							<div class="h-px flex-1 bg-ayu-border"></div>
							<span>or paste your Share result</span>
							<div class="h-px flex-1 bg-ayu-border"></div>
						</div>
					{/if}
					<div>
						<textarea
							id="share-{game.id}"
							bind:value={shareText}
							rows={3}
							placeholder="Paste your 'Share' result from the game…"
							class="w-full resize-none rounded-lg border border-ayu-border bg-ayu-bg px-3 py-2 text-sm text-white placeholder-ayu-muted focus:border-ayu-gold focus:outline-none"
						></textarea>
						{#if showConfirm && parsedScore !== null}
							<div class="mt-2">
								<ParseConfirm
									{parsedScore}
									dnf={isDnf(parsedScore, game)}
									onconfirm={confirmParsed}
									oncancel={() => {
										showConfirm = false;
									}}
								/>
							</div>
						{:else}
							<button
								onclick={tryParse}
								disabled={!shareText.trim()}
								class="mt-2 rounded-lg bg-ayu-surface2 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:text-white disabled:opacity-40"
							>
								Parse result
							</button>
						{/if}
					</div>
				{/if}

				<!-- Manual entry -->
				{#if showManual}
					<div class="flex items-end gap-2">
						<div class="flex-1">
							<label for="score-{game.id}" class="mb-1 block text-xs font-medium text-zinc-400">
								Your score
								<span class="text-ayu-muted">
									({game.scoring_direction === 'lower_is_better'
										? 'lower is better'
										: 'higher is better'})
								</span>
							</label>
							<input
								id="score-{game.id}"
								type="number"
								bind:value={manualScore}
								min={0}
								max={game.max_score ?? undefined}
								placeholder={game.max_score !== null ? `0–${game.max_score}` : 'Score'}
								class="w-full rounded-lg border border-ayu-border bg-ayu-bg px-3 py-2 text-white placeholder-ayu-muted focus:border-ayu-gold focus:outline-none"
							/>
						</div>
						<div class="flex flex-col gap-1.5">
							<button
								onclick={submitManual}
								disabled={submitting || manualScore === ''}
								class="rounded-lg bg-ayu-gold px-4 py-2 font-bold text-ayu-bg transition hover:brightness-110 disabled:opacity-50"
							>
								{submitting ? '…' : 'Submit'}
							</button>
							{#if game.allow_dnf && gameDnfScore !== null}
								<button
									onclick={() => doSubmit(gameDnfScore)}
									disabled={submitting}
									class="rounded-lg border border-ayu-red/50 px-4 py-1.5 text-xs font-semibold text-ayu-red transition hover:bg-ayu-red/10 disabled:opacity-50"
								>
									Did not solve
								</button>
							{/if}
						</div>
					</div>
				{/if}

				{#if effectiveScore !== null}
					<p class="text-xs text-ayu-muted">
						{#if preview}
							Got: <span class="font-semibold text-white">{formatScore(effectiveScore, game)}</span>
							—
							<button
								onclick={() => {
									previewScore = null;
									expanded = true;
									shareText = '';
									manualScore = '';
								}}
								class="text-ayu-gold hover:underline">test again</button
							>
						{:else}
							Current: <span class="font-semibold text-white"
								>{formatScore(effectiveScore, game)}</span
							> — submitting again will overwrite it.
						{/if}
					</p>
				{/if}

				{#if error}
					<p class="text-xs text-ayu-red">{error}</p>
				{/if}
			{/if}<!-- end connections/decipher else -->
		</div>
	{/if}

	{#if rankedScores.length > 0}
		<div class="border-t border-ayu-border px-4 py-2.5">
			<div class="mb-1.5 flex items-center gap-1.5">
				<span class="text-sm font-semibold text-ayu-muted">Standings</span>
				{#if onCopyResults}
					<button
						onclick={onCopyResults}
						title="Copy results"
						aria-live="polite"
						class="transition-colors {resultsCopied
							? 'text-ayu-green'
							: 'text-ayu-muted hover:text-white'}"
					>
						{#if resultsCopied}
							<svg
								width="13"
								height="13"
								viewBox="0 0 24 24"
								fill="none"
								xmlns="http://www.w3.org/2000/svg"
							>
								<path
									d="M5 13l4 4L19 7"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						{:else}
							<svg
								width="13"
								height="13"
								viewBox="0 0 24 24"
								fill="none"
								xmlns="http://www.w3.org/2000/svg"
							>
								<path
									fill-rule="evenodd"
									clip-rule="evenodd"
									d="M19.6495 0.799565C18.4834 -0.72981 16.0093 0.081426 16.0093 1.99313V3.91272C12.2371 3.86807 9.65665 5.16473 7.9378 6.97554C6.10034 8.9113 5.34458 11.3314 5.02788 12.9862C4.86954 13.8135 5.41223 14.4138 5.98257 14.6211C6.52743 14.8191 7.25549 14.7343 7.74136 14.1789C9.12036 12.6027 11.7995 10.4028 16.0093 10.5464V13.0069C16.0093 14.9186 18.4834 15.7298 19.6495 14.2004L23.3933 9.29034C24.2022 8.2294 24.2022 6.7706 23.3933 5.70966L19.6495 0.799565Z"
									fill="currentColor"
								/>
								<path
									d="M7 1.00391H4C2.34315 1.00391 1 2.34705 1 4.00391V20.0039C1 21.6608 2.34315 23.0039 4 23.0039H20C21.6569 23.0039 23 21.6608 23 20.0039V17.0039C23 16.4516 22.5523 16.0039 22 16.0039C21.4477 16.0039 21 16.4516 21 17.0039V20.0039C21 20.5562 20.5523 21.0039 20 21.0039H4C3.44772 21.0039 3 20.5562 3 20.0039V4.00391C3 3.45162 3.44772 3.00391 4 3.00391H7C7.55228 3.00391 8 2.55619 8 2.00391C8 1.45162 7.55228 1.00391 7 1.00391Z"
									fill="currentColor"
								/>
							</svg>
						{/if}
					</button>
				{/if}
			</div>
			<div class="space-y-1.5">
				{#each rankedScores as s (s.player_id)}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<div
						class="flex items-baseline gap-2 text-sm {s.share_text ? 'cursor-default' : ''}"
						onmouseenter={s.share_text && canHover
							? (e) => showShareTip(e, s.share_text!)
							: undefined}
						onmouseleave={s.share_text && canHover ? hideShareTip : undefined}
						onclick={s.share_text && !canHover
							? toggleTip(
									shareTipText === s.share_text,
									(e) => showShareTip(e, s.share_text!),
									hideShareTip
								)
							: undefined}
					>
						<span class="w-5 shrink-0 text-center leading-none"
							>{s.medal ? MEDAL_EMOJI[s.medal] : ''}</span
						>
						<span
							class="shrink-0 {s.player_id === currentPlayerId
								? 'font-semibold text-white'
								: 'text-zinc-300'}"
							>{s.player_name}{#if s.player_id === prevWinnerId}<!-- svelte-ignore a11y_no_static_element_interactions --><!-- svelte-ignore a11y_click_events_have_key_events --><span
									class="ml-0.5 cursor-default text-xs"
									onmouseenter={canHover ? showCrownTip : undefined}
									onmouseleave={canHover ? hideCrownTip : undefined}
									onclick={!canHover
										? toggleTip(crownTipVisible, showCrownTip, hideCrownTip)
										: undefined}>👑</span
								>{/if}</span
						>
						<span class="mb-1 flex-1 border-b border-dashed border-zinc-600"></span>
						<span
							class="shrink-0 font-semibold tabular-nums {isDnf(s.raw_score, game)
								? 'text-ayu-red'
								: s.player_id === currentPlayerId
									? 'text-ayu-gold'
									: 'text-zinc-400'}">{formatScore(s.raw_score, game)}</span
						>
					</div>
				{/each}
			</div>
		</div>
	{/if}
</div>

{#if tipVisible && tip}
	<div
		class="pointer-events-none fixed z-50 w-56 rounded-lg border border-ayu-border bg-zinc-900 px-3 py-2 text-xs text-zinc-300 shadow-xl"
		style="left:{tipX}px;top:{tipY}px;transform:translateY(-100%)"
	>
		{tip}
	</div>
{/if}

{#if shareTipText}
	<div
		class="pointer-events-none fixed z-50 rounded-lg border border-ayu-border bg-zinc-900 px-3 py-2 shadow-xl"
		style="left:{shareTipX}px;top:{shareTipY}px;transform:translateY(-100%) translateX(-50%)"
	>
		<pre class="text-sm leading-snug">{cleanShareText(shareTipText, game.share_parser)}</pre>
	</div>
{/if}

{#if crownTipVisible && prevFullRanking.length > 0}
	<div
		class="pointer-events-none fixed z-50 w-52 rounded-lg border border-ayu-border bg-zinc-900 px-3 py-2 text-xs shadow-xl"
		style="left:{crownTipX}px;top:{crownTipY}px;transform:translateY(-100%)"
	>
		<p class="mb-1.5 font-semibold text-white">Yesterday's Rankings</p>
		<div class="space-y-1">
			{#each prevFullRanking as r}
				<div class="flex items-center justify-between gap-3">
					<span class={r.rank === 1 ? 'text-ayu-gold' : 'text-zinc-300'}
						>#{r.rank} {r.player_name}</span
					>
					<span class="font-mono text-ayu-muted">{r.total}</span>
				</div>
			{/each}
		</div>
	</div>
{/if}
