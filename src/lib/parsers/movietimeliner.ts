import type { Parser } from './index';

// Movie Timeliner #58
// 🟩🟩🟩🟥🟩🟩🟥🟩
// Score = number of 🟩 (correct placements), higher is better.
export const movieTimelinerParser: Parser = {
	name: 'movietimeliner',
	parse(text: string): number | null {
		if (!/movie\s*timeliner/i.test(text)) return null;
		const squares = text.match(/🟩|🟥/gu);
		if (!squares) return null;
		return squares.filter((s) => s === '🟩').length;
	}
};
