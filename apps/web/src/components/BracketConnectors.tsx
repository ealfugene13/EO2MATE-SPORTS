import { useLayoutEffect, useRef, useState } from 'react';

type Match = {
  round_no: number;
  slot_no: number;
  stage_code?: string;
  group_no?: number | null;
};

type Props = {
  matches: Match[];
  format: string;
  qualifiersPerGroup: number;
};

type Segment = { left: number; top: number; width: number; height: number };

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
        const horizontal = (x1: number, x2: number, y: number) => {
          if (x2 > x1) result.push({ left: x1, top: y - thickness / 2, width: x2 - x1, height: thickness });
        };
        const vertical = (x: number, y1: number, y2: number) => {
          if (y1 !== y2) result.push({ left: x - thickness / 2, top: Math.min(y1, y2), width: thickness, height: Math.abs(y2 - y1) });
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
        style={{ position: 'absolute', display: 'block', background: '#7891ad', borderRadius: 2, ...segment }} />)}
    </div>
  );
}
