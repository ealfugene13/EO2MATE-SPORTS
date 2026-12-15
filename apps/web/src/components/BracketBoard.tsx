import { useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, GitBranch, Layers3, Trophy } from 'lucide-react';
import { BracketConnectors } from './BracketConnectors';
import { bracketRounds, groupSeedLabel, knockoutRoundName, type BracketGame, type BracketMatch } from '../lib/bracketLayout';
import './bracketBoard.css';

type Props = {
  matches: BracketMatch[];
  games: BracketGame[];
  teamNames: Record<string, string>;
  format: string;
  qualifiersPerGroup: number;
};

const CARD_W = 288;
const CARD_H = 118;
const GAP = 56;
const STRIDE = 140;

function ScrollControls({ onScroll }: { onScroll: (direction: number) => void }) {
  return <div className="bb-controls">
    <button type="button" aria-label="Scroll rounds left" onClick={() => onScroll(-1)}><ChevronLeft size={16}/></button>
    <button type="button" aria-label="Scroll rounds right" onClick={() => onScroll(1)}><ChevronRight size={16}/></button>
  </div>;
}

function MatchCard({ match, game, names, homeSeed, awaySeed, position, group = false }: {
  match: BracketMatch; game?: BracketGame; names: Record<string, string>;
  homeSeed?: string; awaySeed?: string; position?: { left: number; top: number }; group?: boolean;
}) {
  const status = game?.status ?? match.status ?? 'PENDING';
  const final = status === 'FINAL';
  const live = status === 'LIVE';
  const sides = ['home', 'away'] as const;
  return <article className={`bb-card ${position ? 'bb-positioned' : ''} ${live ? 'bb-live' : ''}`}
    style={{ width: CARD_W, height: CARD_H, ...position }}
    data-bracket-round={match.round_no} data-bracket-slot={match.slot_no}>
    <div className="bb-card-head">
      <span>{group ? `Group ${match.group_no ?? '—'} · ` : ''}Match {match.slot_no}</span>
      <span className={`bb-status ${live ? 'live' : final ? 'final' : ''}`}>{status.replaceAll('_', ' ')}</span>
    </div>
    {sides.map(side => {
      const id = side === 'home' ? match.home_team_id : match.away_team_id;
      const seed = side === 'home' ? homeSeed : awaySeed;
      const name = id ? names[id] ?? 'Unknown team' : seed ?? 'To be decided';
      const score = game && id ? (side === 'home' ? game.home_score : game.away_score) : '—';
      const winner = final && !!game && (side === 'home' ? game.home_score > game.away_score : game.away_score > game.home_score);
      return <div key={side} className={`bb-side sr-bracket-side ${winner ? 'bb-winner' : ''} ${!id ? 'bb-unassigned' : ''}`}>
        <span className="bb-avatar">{id ? name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() : side === 'home' ? 'H' : 'A'}</span>
        <span className="bb-name" title={name}>{name}</span><strong>{score}</strong>
      </div>;
    })}
  </article>;
}

export function BracketBoard({ matches, games, teamNames, format, qualifiersPerGroup }: Props) {
  const groupScroll = useRef<HTMLDivElement>(null);
  const knockoutScroll = useRef<HTMLDivElement>(null);
  const [showPaths, setShowPaths] = useState(true);
  const groups = useMemo(() => matches.filter(match => match.stage_code === 'GROUP'), [matches]);
  const groupRounds = useMemo(() => bracketRounds(groups), [groups]);
  const knockout = useMemo(() => matches.filter(match => match.stage_code !== 'GROUP'), [matches]);
  const rounds = useMemo(() => bracketRounds(knockout), [knockout]);
  const gameMap = useMemo(() => new Map(games.map(game => [game.id, game])), [games]);
  const scroll = (ref: RefObject<HTMLDivElement>, direction: number) =>
    ref.current?.scrollBy({ left: direction * (CARD_W + GAP), behavior: 'smooth' });
  const baseCount = rounds[0]?.matches.length ?? 0;
  const bodyHeight = Math.max(STRIDE, baseCount * STRIDE);
  const hasSeeds = format === 'GROUP_BRACKET' && groups.length > 0 && rounds.length > 0;
  const columnX = (index: number) => (index + (hasSeeds ? 1 : 0)) * (CARD_W + GAP);
  const centerY = (index: number, slot: number) => (slot - 0.5) * STRIDE * 2 ** index;
  const width = rounds.length ? columnX(rounds.length - 1) + CARD_W : 0;

  return <div className="bb-board">
    {groups.length > 0 && <section className="bb-section">
      <div className="bb-section-head">
        <div className="bb-heading"><span className="bb-icon"><Layers3 size={19}/></span>
          <div><h3>Group stage</h3><p>Follow teams through their scheduled fixtures.</p></div>
        </div>
        <div className="bb-actions">
          <label className="bb-toggle"><input type="checkbox" checked={showPaths} onChange={event => setShowPaths(event.target.checked)}/> Team paths</label>
          <ScrollControls onScroll={direction => scroll(groupScroll, direction)}/>
        </div>
      </div>
      <div className="bb-scroll" ref={groupScroll} tabIndex={0} aria-label="Group stage rounds, scroll horizontally">
        <div className="bb-group-track">
          {showPaths && <BracketConnectors matches={groups} format="GROUP_BRACKET" qualifiersPerGroup={qualifiersPerGroup}/>}
          {groupRounds.map(({ round, matches: roundMatches }) => <div className="bb-column" key={round}>
            <div className="bb-column-head"><span>ROUND {round}</span><b>Group stage</b><small>{roundMatches.length} matches</small></div>
            <div className="bb-stack">{roundMatches.map(match =>
              <MatchCard key={match.id} match={match} game={match.game_id ? gameMap.get(match.game_id) : undefined} names={teamNames} group/>)}</div>
          </div>)}
        </div>
      </div>
    </section>}
    {rounds.length > 0 && <section className="bb-section">
      <div className="bb-section-head">
        <div className="bb-heading"><span className="bb-icon bb-icon-gold"><Trophy size={19}/></span>
          <div><h3>Knockout bracket</h3><p>Connectors show the path to the championship.</p></div>
        </div>
        <ScrollControls onScroll={direction => scroll(knockoutScroll, direction)}/>
      </div>
      <div className="bb-scroll" ref={knockoutScroll} tabIndex={0} aria-label="Knockout bracket, scroll horizontally">
        <div className="bb-knockout-track" style={{ width, minWidth: width, height: bodyHeight + 68 }}>
          {hasSeeds && <>
            <div className="bb-ko-head" style={{ left: 0, width: CARD_W }}>
              <span>SEEDING</span><b>Group qualifiers</b><small>First knockout round</small>
            </div>
            {rounds[0].matches.map(match => {
              const top = 68 + centerY(0, match.slot_no) - CARD_H / 2;
              return <div key={match.id} className="bb-seed-wrap">
                <article className="bb-card bb-positioned" style={{ left: 0, top, width: CARD_W, height: CARD_H }}>
                  <div className="bb-card-head"><span>Seeds · Match {match.slot_no}</span><span className="bb-status">GROUP</span></div>
                  {(['home', 'away'] as const).map(side => <div className="bb-side" key={side}>
                    <span className="bb-avatar">{side === 'home' ? 'H' : 'A'}</span>
                    <span className="bb-name">{groupSeedLabel(match.slot_no, side, qualifiersPerGroup) ?? 'Qualifier'}</span>
                  </div>)}
                </article>
                <svg className="bb-edge" aria-hidden="true" style={{ left: CARD_W, top: top + 40, width: GAP, height: 55 }}>
                  <path d={`M 0 12 H ${GAP} M 0 46 H ${GAP}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
                </svg>
              </div>;
            })}
          </>}
          {rounds.map(({ round, matches: roundMatches }, index) => <div key={round}
            className={`bb-ko-head ${index === rounds.length - 1 ? 'bb-final-head' : ''}`} style={{ left: columnX(index), width: CARD_W }}>
            <span>ROUND {round}</span><b>{knockoutRoundName(index, rounds.length)}</b>
            <small>{roundMatches.length} {roundMatches.length === 1 ? 'match' : 'matches'}</small>
          </div>)}
          {rounds.slice(0, -1).flatMap(({ round, matches: sources }, index) => {
            const targets = new Set(rounds[index + 1].matches.map(match => match.slot_no));
            return sources.filter(source => targets.has(Math.ceil(source.slot_no / 2))).map(source => {
              const from = 68 + centerY(index, source.slot_no);
              const to = 68 + centerY(index + 1, Math.ceil(source.slot_no / 2));
              const top = Math.min(from, to) - 2;
              return <svg key={`${round}:${source.slot_no}`} className="bb-edge" aria-hidden="true"
                style={{ left: columnX(index) + CARD_W, top, width: GAP, height: Math.abs(to - from) + 4 }}>
                <path d={`M 0 ${from - top} H ${GAP / 2} V ${to - top} H ${GAP}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>;
            });
          })}
          {rounds.flatMap(({ round, matches: roundMatches }, index) => roundMatches.map(match => {
            const seed = (side: 'home' | 'away') => format === 'GROUP_BRACKET' && index === 0
              ? groupSeedLabel(match.slot_no, side, qualifiersPerGroup) : undefined;
            return <MatchCard key={match.id} match={match} game={match.game_id ? gameMap.get(match.game_id) : undefined}
              names={teamNames} homeSeed={seed('home')} awaySeed={seed('away')}
              position={{ left: columnX(index), top: 68 + centerY(index, match.slot_no) - CARD_H / 2 }}/>;
          }))}
        </div>
      </div>
      <div className="bb-legend"><GitBranch size={14}/> Winner advances to the next match</div>
    </section>}
  </div>;
}
