export type SeriesLength=1|3|5|7;

export type TournamentRuleSettings={
  quarterfinalBestOf:SeriesLength;
  semifinalBestOf:SeriesLength;
  championshipBestOf:SeriesLength;
  wildcardEnabled:boolean;
  wildcardTeamCount:number;
  twiceToBeatEnabled:boolean;
};

export const defaultTournamentRuleSettings:TournamentRuleSettings={
  quarterfinalBestOf:1,
  semifinalBestOf:1,
  championshipBestOf:1,
  wildcardEnabled:false,
  wildcardTeamCount:1,
  twiceToBeatEnabled:false,
};

export function normalizeTournamentRuleSettings(value:Partial<TournamentRuleSettings>|null|undefined):TournamentRuleSettings{
  const source=value??{};
  const series=(input:unknown):SeriesLength=>[1,3,5,7].includes(Number(input))?Number(input) as SeriesLength:1;
  const wildcardTeamCount=Number(source.wildcardTeamCount);
  return {
    quarterfinalBestOf:series(source.quarterfinalBestOf),
    semifinalBestOf:series(source.semifinalBestOf),
    championshipBestOf:series(source.championshipBestOf),
    wildcardEnabled:source.wildcardEnabled===true,
    wildcardTeamCount:Number.isInteger(wildcardTeamCount)&&wildcardTeamCount>=1&&wildcardTeamCount<=16?wildcardTeamCount:1,
    twiceToBeatEnabled:source.twiceToBeatEnabled===true,
  };
}
