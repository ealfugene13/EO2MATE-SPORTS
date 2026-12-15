export type BracketMatch = {
  id: string;
  round_no: number;
  slot_no: number;
  home_team_id: string | null;
  away_team_id: string | null;
  game_id?: string | null;
  status: string;
  stage_code?: string;
  group_no?: number | null;
};

export type BracketGame = { id: string; home_score: number; away_score: number; status: string };

// Keep the same group seeding used by advance_group_bracket in the database.
export function groupSeedLabel(slot: number, side: 'home' | 'away', qualifiers: number): string | undefined {
  if (qualifiers === 1) return `Group ${side === 'home' ? slot * 2 - 1 : slot * 2} winner`;
  if (qualifiers !== 2) return undefined;
  const pair = Math.floor((slot - 1) / 2);
  const first = slot % 2 === 1;
  const group = pair * 2 + (first ? (side === 'home' ? 1 : 2) : (side === 'home' ? 2 : 1));
  const rank = side === 'home' ? 1 : 2;
  return `Group ${group} - ${rank === 1 ? 'winner' : 'runner-up'}`;
}

export function bracketRounds(matches: BracketMatch[]) {
  return [...new Set(matches.map(match => match.round_no))].sort((a, b) => a - b)
    .map(round => ({ round, matches: matches.filter(match => match.round_no === round).sort((a, b) => a.slot_no - b.slot_no) }));
}

export function knockoutRoundName(index: number, count: number) {
  const remaining = count - index;
  return remaining === 1 ? 'Championship' : remaining === 2 ? 'Semifinals' :
    remaining === 3 ? 'Quarterfinals' : `Round of ${2 ** remaining}`;
}
