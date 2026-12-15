import { bracketRounds, groupSeedLabel, knockoutRoundName, type BracketGame, type BracketMatch } from './bracketLayout';

type PdfStanding = { teamId: string; name: string; wins: number; losses: number; pointsFor: number; pointsAgainst: number };
type PdfGroup = { groupNo: number; rows: PdfStanding[] };
type BracketPdfInput = {
  competitionName: string; matches: BracketMatch[]; games: BracketGame[];
  teamNames: Record<string, string>; groupStandings: PdfGroup[]; qualifiersPerGroup?: number;
};
type PdfPage = { width: number; height: number; content: string };
const W = 1191, H = 842, M = 48;
const ink = '#20344d', muted = '#5b7087', blue = '#597b9d', teal = '#5392a8';
const paper = '#f3f7fb', border = '#d7e2ed', white = '#ffffff', amber = '#d79a4a';

const printable = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?');
const escapeText = (value: string) => printable(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const fit = (value: string, length: number) => {
  const text = printable(value);
  return text.length > length ? text.slice(0, Math.max(1, length - 3)) + '...' : text;
};
const rgb = (hex: string) => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(' ');

function toolsFor(height: number) {
  let content = '';
  const text = (x: number, top: number, value: string, size = 11, bold = false, color = ink) => {
    content += `q ${rgb(color)} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${(height - top - size).toFixed(2)} Tm (${escapeText(value)}) Tj ET Q\n`;
  };
  const box = (x: number, top: number, w: number, h: number, fill: string, stroke = fill, radius = 0) => {
    const y = height - top - h, r = Math.min(radius, w / 2, h / 2), k = r * 0.55228475;
    content += `q ${rgb(fill)} rg ${rgb(stroke)} RG 1 w `;
    if (!r) content += `${x} ${y} ${w} ${h} re B Q\n`;
    else content += `${x+r} ${y} m ${x+w-r} ${y} l ${x+w-r+k} ${y} ${x+w} ${y+r-k} ${x+w} ${y+r} c ${x+w} ${y+h-r} l ${x+w} ${y+h-r+k} ${x+w-r+k} ${y+h} ${x+w-r} ${y+h} c ${x+r} ${y+h} l ${x+r-k} ${y+h} ${x} ${y+h-r+k} ${x} ${y+h-r} c ${x} ${y+r} l ${x} ${y+r-k} ${x+r-k} ${y} ${x+r} ${y} c B Q\n`;
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color = blue, width = 1.8) => {
    content += `q ${rgb(color)} RG ${width} w 1 J ${x1.toFixed(2)} ${(height-y1).toFixed(2)} m ${x2.toFixed(2)} ${(height-y2).toFixed(2)} l S Q\n`;
  };
  const elbow = (x1: number, y1: number, x2: number, y2: number, color = blue, lane = 0.5) => {
    const mid = x1 + (x2 - x1) * lane;
    line(x1, y1, mid, y1, color); line(mid, y1, mid, y2, color); line(mid, y2, x2, y2, color);
  };
  return { text, box, line, elbow, get content() { return content; } };
}

function makePdf(pages: PdfPage[]): Blob {
  const objects: string[] = [];
  const add = (value: string) => { objects.push(value); return objects.length; };
  const catalog = add(''), tree = add('');
  const normal = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const ids: number[] = [];
  for (const page of pages) {
    const footer = toolsFor(page.height);
    footer.line(M, page.height - 32, page.width - M, page.height - 32, border, 1);
    footer.text(M, page.height - 25, 'EO2MATE SPORTS  /  COMPETITION BRACKET', 9, true, muted);
    footer.text(page.width - M - 75, page.height - 25, `Page ${ids.length + 1}`, 9, false, muted);
    const stream = page.content + footer.content;
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    ids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 ${normal} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${ids.map(id => `${id} 0 R`).join(' ')}] /Count ${ids.length} >>`;
  // All PDF operators and escaped text are ASCII, so character and byte offsets match.
  let pdf = '%PDF-1.4\n%EO2MATE\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf], { type: 'application/pdf' });
}

export function downloadFullBracketPdf({ competitionName, matches, games, teamNames, groupStandings, qualifiersPerGroup = 1 }: BracketPdfInput) {
  if (!matches.length) return;
  const pages: PdfPage[] = [];
  const gameMap = new Map(games.map(game => [game.id, game]));
  const header = (section: string, detail: string) => {
    const t = toolsFor(H);
    t.box(0, 0, W, H, paper);
    t.box(0, 0, W, 100, ink);
    t.box(M, 22, 5, 54, amber);
    t.text(M + 18, 19, 'EO2MATE SPORTS  /  ' + section.toUpperCase(), 11, true, '#a9c9e5');
    t.text(M + 18, 38, fit(competitionName, 72), 26, true, white);
    t.text(M + 18, 74, fit(detail, 135), 11, false, '#d2e1ef');
    return t;
  };
  const add = (t: ReturnType<typeof toolsFor>) => pages.push({ width: W, height: H, content: t.content });
  const team = (id: string | null, fallback = 'To be decided') => id ? teamNames[id] ?? 'Unknown team' : fallback;
  const card = (t: ReturnType<typeof toolsFor>, match: BracketMatch, x: number, y: number, w: number, h: number,
    homeSeed?: string, awaySeed?: string, continuation?: string) => {
    const game = match.game_id ? gameMap.get(match.game_id) : undefined;
    const status = game?.status ?? match.status ?? 'PENDING';
    t.box(x, y, w, h, white, border, 9);
    const label = match.stage_code === 'GROUP' ? `G${match.group_no ?? '-'} / R${match.round_no} / M${match.slot_no}` : `R${match.round_no} / M${match.slot_no}`;
    t.text(x + 12, y + 6, label, 9, true, muted);
    t.text(x + w - 95, y + 6, fit(status.replaceAll('_', ' '), 14), 8, true, status === 'FINAL' ? '#23734d' : muted);
    t.line(x + 12, y + 20, x + w - 12, y + 20, border, 0.8);
    const row = (side: 'home' | 'away', top: number) => {
      const id = side === 'home' ? match.home_team_id : match.away_team_id;
      const score = game && id ? (side === 'home' ? game.home_score : game.away_score) : '-';
      const winner = status === 'FINAL' && game && (side === 'home' ? game.home_score > game.away_score : game.away_score > game.home_score);
      t.text(x + 12, top, fit(team(id, side === 'home' ? homeSeed : awaySeed), Math.floor((w - 56) / 6.2)), 11, !!winner, winner ? '#23734d' : ink);
      t.text(x + w - 30, top, String(score), 11, true, ink);
    };
    row('home', y + 23); row('away', y + 37);
    if (continuation && h >= 68) t.text(x + 12, y + h - 13, fit(continuation, 52), 8, false, muted);
  };

  // Standings have fixed page dimensions and continue in blocks of 22 teams.
  const standingBlocks = groupStandings.flatMap(group => {
    const blocks: PdfGroup[] = [];
    for (let i = 0; i < Math.max(1, group.rows.length); i += 22) blocks.push({ groupNo: group.groupNo, rows: group.rows.slice(i, i + 22) });
    return blocks;
  });
  for (let start = 0; start < standingBlocks.length; start += 3) {
    const t = header('Standings', 'Group records  /  W, L, points for, points against and difference');
    const width = (W - M * 2 - 48) / 3;
    standingBlocks.slice(start, start + 3).forEach((group, column) => {
      const x = M + column * (width + 24), y = 120;
      t.box(x, y, width, 42 + Math.max(1, group.rows.length) * 27, white, border, 12);
      t.text(x + 14, y + 10, `GROUP ${group.groupNo}`, 14, true);
      const cols = [width - 145, width - 118, width - 91, width - 60, width - 30];
      ['W', 'L', 'PF', 'PA', '+/-'].forEach((label, i) => t.text(x + cols[i], y + 28, label, 8, true, muted));
      group.rows.forEach((row, i) => {
        const top = y + 42 + i * 27;
        if (i % 2 === 0) t.box(x + 5, top, width - 10, 25, paper);
        t.text(x + 14, top + 6, fit(row.name, 24), 10, false);
        [row.wins, row.losses, row.pointsFor, row.pointsAgainst, row.pointsFor - row.pointsAgainst]
          .forEach((value, index) => t.text(x + cols[index], top + 6, String(value), 9, index === 4));
      });
    });
    add(t);
  }

  // Show group team paths between consecutive appearances. Each page contains
  // at most six source fixtures and their up to twelve next fixtures.
  const groupMatches = matches.filter(match => match.stage_code === 'GROUP');
  const groupNumbers = [...new Set(groupMatches.map(match => match.group_no).filter((n): n is number => n != null))].sort((a, b) => a - b);
  for (const groupNo of groupNumbers) {
    const group = groupMatches.filter(match => match.group_no === groupNo);
    const rounds = bracketRounds(group);
    const next = new Map<string, BracketMatch>();
    const appearances = new Map<string, BracketMatch[]>();
    for (const round of rounds) for (const match of round.matches) {
      for (const id of [match.home_team_id, match.away_team_id]) if (id) {
        const list = appearances.get(id) ?? []; list.push(match); appearances.set(id, list);
      }
    }
    for (const [id, list] of appearances) for (let i = 0; i < list.length - 1; i++) {
      if (list[i].round_no !== list[i + 1].round_no) next.set(`${list[i].id}:${id}`, list[i + 1]);
    }
    const sourceRounds = rounds.length === 1 ? rounds : rounds.slice(0, -1);
    for (const round of sourceRounds) for (let start = 0; start < round.matches.length; start += 6) {
      const sources = round.matches.slice(start, start + 6);
      const targetsById = new Map<string, BracketMatch>();
      const links: { from: BracketMatch; to: BracketMatch; id: string }[] = [];
      for (const from of sources) for (const id of [from.home_team_id, from.away_team_id]) if (id) {
        const to = next.get(`${from.id}:${id}`);
        if (to) { targetsById.set(to.id, to); links.push({ from, to, id }); }
      }
      const targets = [...targetsById.values()].sort((a, b) => a.round_no - b.round_no || a.slot_no - b.slot_no);
      const t = header('Group fixtures', `Group ${groupNo}  /  Round ${round.round}  /  Fixtures ${start + 1}-${start + sources.length}  /  Lines follow teams to their next game`);
      const left = M, right = 693, width = 450, cardH = 50;
      t.text(left, 111, `ROUND ${round.round}`, 11, true, muted);
      t.text(right, 111, 'NEXT FIXTURE', 11, true, muted);
      const sourceY = new Map(sources.map((match, i) => [match.id, 140 + i * 112 + 25]));
      const targetY = new Map(targets.map((match, i) => [match.id, 140 + i * 56]));
      links.forEach((link, index) => {
        const y1 = sourceY.get(link.from.id)! + (link.from.home_team_id === link.id ? 3 : 17);
        const y2 = targetY.get(link.to.id)! + (link.to.home_team_id === link.id ? 28 : 42);
        t.elbow(left + width, y1, right, y2, teal, 0.15 + (index % 8) * 0.09);
      });
      sources.forEach(match => card(t, match, left, sourceY.get(match.id)! - 25, width, cardH));
      targets.forEach(match => card(t, match, right, targetY.get(match.id)!, width, cardH));
      if (!targets.length) t.text(right, 145, 'No later group fixture', 13, false, muted);
      add(t);
    }
  }

  // Group standings determine the seeds. Show these links explicitly before
  // the knockout tree, even when the qualifying teams are still undecided.
  const knockoutMatches = matches.filter(match => match.stage_code !== 'GROUP');
  const knockoutRounds = bracketRounds(knockoutMatches);
  if (groupMatches.length && knockoutRounds.length) {
    const seeds = knockoutRounds[0].matches;
    for (let start = 0; start < seeds.length; start += 8) {
      const batch = seeds.slice(start, start + 8);
      const t = header('Qualification', `First knockout round  /  Matches ${start + 1}-${start + batch.length}  /  Group seeds to match slots`);
      t.text(M, 111, 'GROUP SEEDS', 12, true, muted);
      t.text(693, 111, 'KNOCKOUT MATCHES', 12, true, muted);
      batch.forEach((match, index) => {
        const y = 140 + index * 84;
        for (const side of ['home', 'away'] as const) {
          const offset = side === 'home' ? 4 : 39;
          const seed = groupSeedLabel(match.slot_no, side, qualifiersPerGroup) ?? 'Qualifier';
          t.elbow(498, y + offset + 14.5, 693, y + (side === 'home' ? 28 : 42), teal, side === 'home' ? 0.35 : 0.65);
          t.box(M, y + offset, 450, 29, white, border, 7);
          t.text(M + 12, y + offset + 7, fit(seed, 55), 12, true, muted);
        }
        card(t, match, 693, y, 450, 72, groupSeedLabel(match.slot_no, 'home', qualifiersPerGroup),
          groupSeedLabel(match.slot_no, 'away', qualifiersPerGroup));
      });
      add(t);
    }
  }

  // Each knockout page contains a complete subtree of up to eight matches
  // across three rounds. The last round repeats on the next page when needed.
  const knockout = bracketRounds(matches.filter(match => match.stage_code !== 'GROUP'));
  type Node = { match: BracketMatch; center: number };
  type Plan = { start: number; columns: Node[][] };
  const plans: Plan[] = [];
  for (let start = 0; start < knockout.length && (start === 0 || start < knockout.length - 1); start += 2) {
    const base = knockout[start].matches;
    const blocks = [...new Set(base.map(match => Math.floor((match.slot_no - 1) / 8)))];
    for (const block of blocks) {
      const first = base.filter(match => Math.floor((match.slot_no - 1) / 8) === block);
      const top = 136 + (672 - first.length * 84) / 2;
      const columns: Node[][] = [first.map((match, i) => ({ match, center: top + i * 84 + 36 }))];
      for (let depth = 1; depth < 3 && start + depth < knockout.length; depth++) {
        const previous = columns[depth - 1];
        const nodes: Node[] = [];
        for (const match of knockout[start + depth].matches) {
          const children = previous.filter(node => Math.ceil(node.match.slot_no / 2) === match.slot_no);
          if (children.length) nodes.push({ match, center: children.reduce((sum, child) => sum + child.center, 0) / children.length });
        }
        columns.push(nodes);
      }
      plans.push({ start, columns });
    }
  }
  const firstPage = pages.length;
  plans.forEach((plan, pageIndex) => {
    const firstRound = knockout[plan.start].round;
    const lastRound = knockout[plan.start + plan.columns.length - 1].round;
    const t = header('Knockout bracket', `Rounds ${firstRound}-${lastRound}  /  Section ${pageIndex + 1} of ${plans.length}  /  Lines show winners advancing`);
    const gap = 60, count = plan.columns.length;
    const width = count === 1 ? 440 : (W - 2 * M - gap * (count - 1)) / count;
    const x = (column: number) => M + column * (width + gap);
    plan.columns.forEach((nodes, column) => {
      const roundIndex = plan.start + column;
      t.text(x(column), 111, `ROUND ${knockout[roundIndex].round}  /  ${knockoutRoundName(roundIndex, knockout.length)}`, 13, true);
      if (column > 0) {
        for (const from of plan.columns[column - 1]) {
          const target = nodes.find(node => node.match.slot_no === Math.ceil(from.match.slot_no / 2));
          if (target) t.elbow(x(column - 1) + width, from.center, x(column), target.center);
        }
      }
    });
    plan.columns.forEach((nodes, column) => nodes.forEach(node => {
      const roundIndex = plan.start + column;
      const nextRound = knockout[roundIndex + 1];
      const nextMatch = nextRound?.matches.find(match => match.slot_no === Math.ceil(node.match.slot_no / 2));
      let continuation: string | undefined;
      if (nextMatch && column === count - 1) {
        const nextPage = plans.findIndex((candidate, i) => i > pageIndex && candidate.columns.some(nodes => nodes.some(n => n.match.id === nextMatch.id)));
        if (nextPage >= 0) continuation = `To R${nextMatch.round_no} M${nextMatch.slot_no}  /  page ${firstPage + nextPage + 1}`;
      }
      const seed = (side: 'home' | 'away') => groupMatches.length && roundIndex === 0 ? groupSeedLabel(node.match.slot_no, side, qualifiersPerGroup) : undefined;
      card(t, node.match, x(column), node.center - 36, width, 72, seed('home'), seed('away'), continuation);
    }));
    add(t);
  });

  // A compact index includes every fixture, including the last group round.
  const ordered = [...matches].sort((a, b) => a.round_no - b.round_no || a.slot_no - b.slot_no);
  for (let start = 0; start < ordered.length; start += 26) {
    const t = header('Match index', `Fixtures ${start + 1}-${Math.min(start + 26, ordered.length)} of ${ordered.length}`);
    const xs = [M + 12, 155, 265, 420, 690, 795, 1050];
    t.box(M, 115, W - M * 2, 28, ink, ink, 5);
    ['ROUND', 'GROUP', 'MATCH', 'HOME', 'SCORE', 'AWAY', 'STATUS'].forEach((label, i) => t.text(xs[i], 122, label, 9, true, white));
    ordered.slice(start, start + 26).forEach((match, i) => {
      const y = 145 + i * 25;
      t.box(M, y, W - M * 2, 24, i % 2 ? '#e9f0f7' : white);
      const game = match.game_id ? gameMap.get(match.game_id) : undefined;
      const values = [String(match.round_no), match.group_no ? String(match.group_no) : '-', String(match.slot_no),
        team(match.home_team_id), game ? `${game.home_score} - ${game.away_score}` : '-',
        team(match.away_team_id), (game?.status ?? match.status).replaceAll('_', ' ')];
      values.forEach((value, column) => t.text(xs[column], y + 6, fit(value, column === 3 || column === 5 ? 36 : 15), 10, column === 4));
    });
    add(t);
  }

  const url = URL.createObjectURL(makePdf(pages));
  const anchor = document.createElement('a'); anchor.href = url;
  anchor.download = `${printable(competitionName).replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'competition'}_full_bracket.pdf`;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
