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

// This component mounts with the visible bracket, so measurements also run
// when the user opens Fixtures & bracket after the competition has loaded.
export function BracketConnectors({ matches, format, qualifiersPerGroup }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<string[]>([]);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    const canvas = svg?.parentElement;
    if (!svg || !canvas) return;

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
        const result: string[] = [];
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
          result.push(`M ${x1} ${y1} H ${middle} V ${y2} H ${x2}`);
        };

        const knockout = matches.filter(match => match.stage_code !== 'GROUP');
        const rounds = [...new Set(knockout.map(match => match.round_no))].sort((a, b) => a - b);
        for (let i = 0; i < rounds.length - 1; i++) {
          const targets = knockout.filter(match => match.round_no === rounds[i + 1]);
          for (const source of knockout.filter(match => match.round_no === rounds[i])) {
            const target = targets.find(match => match.slot_no === Math.ceil(source.slot_no / 2));
            if (target) connect(source, target);
          }
        }

        if (format === 'GROUP_BRACKET' && rounds.length) {
          const groups = matches.filter(match => match.stage_code === 'GROUP' && match.group_no != null);
          const targets = knockout.filter(match => match.round_no === rounds[0]);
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
              const target = targets.find(match => match.slot_no === destination.slot);
              if (target) sources.forEach(source => connect(source, target, destination.side));
            }
          }
        }
        setPaths(result);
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
    <svg ref={svgRef} aria-hidden="true" className="sr-bracket-svg"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 2, pointerEvents: 'none', overflow: 'visible' }}>
      {paths.map((path, index) => <path key={index} d={path} fill="none" stroke="#7891ad" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  );
}
