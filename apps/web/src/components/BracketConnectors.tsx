import { useLayoutEffect, useRef, useState } from 'react';

type Match = {
  round_no: number;
  slot_no: number;
  stage_code?: string;
  group_no?: number | null;
  home_team_id?: string | null;
  away_team_id?: string | null;
};

type Props = {
  matches: Match[];
  format: string;
  qualifiersPerGroup: number;
};

type Segment = { left: number; top: number; width: number; height: number; group?: boolean };

// Each connector is made of small elements in the bracket's scroll canvas.
// This avoids a single SVG surface as large as the entire tournament.
export function BracketConnectors({ matches, format, qualifiersPerGroup }: Props) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [segments, setSegments] = useState<Segment[]>([]);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const canvas = layer?.parentElement;
    if (!layer || !canvas) return;

    let frame = 0;
    let mounted = true;
    const measure = () => {
      if (!mounted) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!mounted) return;
        const origin = canvas.getBoundingClientRect();
        const cards = new Map<string, HTMLElement>();
        canvas.querySelectorAll<HTMLElement>('[data-bracket-round][data-bracket-slot]').forEach(card => {
          cards.set(`${card.dataset.bracketRound}:${card.dataset.bracketSlot}`, card);
        });
        const result: Segment[] = [];
        const thickness = 2.5;
        const horizontal = (x1: number, x2: number, y: number, group = false) => {
          if (x1 !== x2) result.push({ left: Math.min(x1, x2), top: y - thickness / 2, width: Math.abs(x2 - x1), height: thickness, group });
        };
        const vertical = (x: number, y1: number, y2: number, group = false) => {
          if (y1 !== y2) result.push({ left: x - thickness / 2, top: Math.min(y1, y2), width: thickness, height: Math.abs(y2 - y1), group });
        };
        const cardFor = (match: Match) => cards.get(`${match.round_no}:${match.slot_no}`);
        const connect = (from: Match, to: Match, side?: 'home' | 'away') => {
          const source = cardFor(from);
          const target = cardFor(to);
          if (!source || !target) return;
          const a = source.getBoundingClientRect();
          const b = target.getBoundingClientRect();
          const sides = target.querySelectorAll<HTMLElement>('.sr-bracket-side');
          const targetSide = side === 'home' ? sides[0] : side === 'away' ? sides[1] : undefined;
          const endpoint = targetSide?.getBoundingClientRect() ?? b;
          const x1 = a.right - origin.left;
          const y1 = a.top + a.height / 2 - origin.top;
          const x2 = b.left - origin.left;
          const y2 = endpoint.top + endpoint.height / 2 - origin.top;
          if (x2 <= x1) return;
          const middle = (x1 + x2) / 2;
          horizontal(x1, middle, y1);
          vertical(middle, y1, y2);
          horizontal(middle, x2, y2);
        };

        const knockout = matches.filter(match => match.stage_code !== 'GROUP');
        const rounds = [...new Set(knockout.map(match => match.round_no))].sort((a, b) => a - b);
        for (let i = 0; i < rounds.length - 1; i++) {
          const targets = new Map(knockout.filter(match => match.round_no === rounds[i + 1]).map(match => [match.slot_no, match]));
          for (const source of knockout.filter(match => match.round_no === rounds[i])) {
            const target = targets.get(Math.ceil(source.slot_no / 2));
            if (target) connect(source, target);
          }
        }

        if (format === 'GROUP_BRACKET') {
          // Group fixtures have no winner-to-next-match path. Follow each
          // team's next scheduled fixture within its own group instead.
          type Appearance = { match: Match; side: 'home' | 'away' };
          const appearances = new Map<string, Appearance[]>();
          const groupMatches = matches.filter(match => match.stage_code === 'GROUP');
          const groupRounds = [...new Set(groupMatches.map(match => match.round_no))].sort((a, b) => a - b);
          for (const match of groupMatches) {
            if (match.group_no == null) continue;
            for (const side of ['home', 'away'] as const) {
              const teamId = side === 'home' ? match.home_team_id : match.away_team_id;
              if (!teamId) continue;
              const key = `${match.group_no}:${teamId}`;
              const list = appearances.get(key) ?? [];
              list.push({ match, side });
              appearances.set(key, list);
            }
          }
          const cardTop = Math.min(...[...cards.values()].map(card => card.getBoundingClientRect().top - origin.top));
          let laneIndex = 0;
          for (const list of appearances.values()) {
            list.sort((a, b) => a.match.round_no - b.match.round_no);
            for (let i = 0; i < list.length - 1; i++) {
              const from = list[i], to = list[i + 1];
              if (from.match.round_no === to.match.round_no) continue;
              const source = cardFor(from.match), target = cardFor(to.match);
              if (!source || !target) continue;
              const sourceRow = source.querySelectorAll<HTMLElement>('.sr-bracket-side')[from.side === 'home' ? 0 : 1];
              const targetRow = target.querySelectorAll<HTMLElement>('.sr-bracket-side')[to.side === 'home' ? 0 : 1];
              if (!sourceRow || !targetRow) continue;
              const a = source.getBoundingClientRect(), b = target.getBoundingClientRect();
              const ar = sourceRow.getBoundingClientRect(), br = targetRow.getBoundingClientRect();
              const x1 = a.right - origin.left, x2 = b.left - origin.left;
              const y1 = ar.top + ar.height / 2 - origin.top, y2 = br.top + br.height / 2 - origin.top;
              if (x2 <= x1) continue;
              const lane = laneIndex++ % 8;
              const adjacent = groupRounds.indexOf(to.match.round_no) === groupRounds.indexOf(from.match.round_no) + 1;
              if (adjacent) {
                const middle = x1 + (x2 - x1) * (0.2 + lane * 0.085);
                horizontal(x1, middle, y1, true);
                vertical(middle, y1, y2, true);
                horizontal(middle, x2, y2, true);
              } else {
                // A bye can skip a column. Route above the cards.
                const exit = x1 + 6 + lane * 3;
                const entry = x2 - 6 - lane * 3;
                const top = Math.max(2, cardTop - 5 - (lane % 3) * 4);
                horizontal(x1, exit, y1, true);
                vertical(exit, y1, top, true);
                horizontal(exit, entry, top, true);
                vertical(entry, top, y2, true);
                horizontal(entry, x2, y2, true);
              }
            }
          }
        }

        if (format === 'GROUP_BRACKET' && rounds.length) {
          const groups = matches.filter(match => match.stage_code === 'GROUP' && match.group_no != null);
          const targets = new Map(knockout.filter(match => match.round_no === rounds[0]).map(match => [match.slot_no, match]));
          for (const groupNo of new Set(groups.map(match => match.group_no!))) {
            const groupMatches = groups.filter(match => match.group_no === groupNo);
            const lastRound = Math.max(...groupMatches.map(match => match.round_no));
            const sources = groupMatches.filter(match => match.round_no === lastRound);
            const pair = Math.floor((groupNo - 1) / 2);
            const destinations: { slot: number; side: 'home' | 'away' }[] = qualifiersPerGroup === 1
              ? [{ slot: Math.ceil(groupNo / 2), side: groupNo % 2 ? 'home' : 'away' }]
              : groupNo % 2
                ? [{ slot: pair * 2 + 1, side: 'home' }, { slot: pair * 2 + 2, side: 'away' }]
                : [{ slot: pair * 2 + 2, side: 'home' }, { slot: pair * 2 + 1, side: 'away' }];
            for (const destination of destinations) {
              const target = targets.get(destination.slot);
              if (target) sources.forEach(source => connect(source, target, destination.side));
            }
          }
        }
        setSegments(result);
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    canvas.querySelectorAll('[data-bracket-round][data-bracket-slot]').forEach(card => observer.observe(card));
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => {
      mounted = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [matches, format, qualifiersPerGroup]);

  return (
    <div ref={layerRef} aria-hidden="true" className="sr-bracket-lines"
      style={{ position: 'absolute', inset: 0, zIndex: 2, pointerEvents: 'none', overflow: 'visible' }}>
      {segments.map((segment, index) => <span key={index}
        style={{ position: 'absolute', display: 'block', background: segment.group ? '#719db2' : '#7891ad', opacity: segment.group ? 0.8 : 1, borderRadius: 2, left: segment.left, top: segment.top, width: segment.width, height: segment.height }} />)}
    </div>
  );
}
