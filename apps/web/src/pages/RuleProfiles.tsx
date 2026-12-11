import { useEffect, useState } from 'react';
import type { BasketballRules } from '../lib/basketballRules';
import { defaultTournamentRuleSettings, normalizeTournamentRuleSettings, type SeriesLength, type TournamentRuleSettings } from '../lib/tournamentRules';
import { getWorkspace } from '../lib/workspaceData';
import { supabase } from '../lib/supabase';
import { getBasketballRuleDefaults, normalizeBasketballRules, ruleBounds, type NumberRuleKey, type BooleanRuleKey, PageTitle, Button, Panel, Pill } from './shared';

type CompetitionFormat='ROUND_ROBIN_SINGLE'|'ROUND_ROBIN_DOUBLE'|'SINGLE_ELIMINATION'|'GROUP_BRACKET';
type GameFormat='BASKETBALL_5V5';
type RuleSettings=BasketballRules&TournamentRuleSettings&{groupCount?:number;qualifiersPerGroup?:number};
type RuleProfileRow={id:string;name:string;competition_format:CompetitionFormat;game_format:GameFormat;rule_settings:RuleSettings;updated_at:string};
const numberFields:[NumberRuleKey,string][]=[
  ['periodLengthMinutes','Quarter length (minutes)'],['firstHalfTimeouts','Timeouts · first half (Q1–Q2)'],['secondHalfTimeouts','Timeouts · second half (Q3–Q4)'],
  ['fourthQuarterTimeoutRestrictionMinutes','Q4 timeout restriction window (minutes)'],['finalTwoMinuteTimeoutMax','Timeouts allowed in restriction window'],['timeoutDurationSeconds','Timeout duration (seconds)'],
  ['playerFoulLimit','Personal fouls before disqualification'],['teamFoulPenaltyAt','Team foul penalty starts at foul number'],['teamFoulFreeThrows','Free throws at team foul penalty'],['technicalFreeThrows','Free throws for technical foul'],
  ['ejectionTechnicalLimit','Ejection at technical fouls'],['ejectionUnsportsmanlikeLimit','Ejection at unsportsmanlike fouls'],['ejectionMixedTechnicalLimit','Mixed ejection · technical fouls'],['ejectionMixedUnsportsmanlikeLimit','Mixed ejection · unsportsmanlike fouls'],
  ['overtimeMinutes','Overtime length (minutes)'],['overtimeTimeouts','Timeouts per team · each overtime'],['clockStopLastMinutes','Clock stops during final minutes'],
];
const booleanFields:[BooleanRuleKey,string][]=[['headCoachRequestRequired','Require Head Coach request at scorer’s table'],['carryFourthQuarterFoulsToOvertime','Carry Q4 team fouls into first overtime'],['runningClockEnabled','Use running time'],['clockStopInSecondQuarter','Stop clock in final minutes of Q2'],['clockStopInFourthQuarter','Stop clock in final minutes of Q4']];

export function RuleProfiles({onProfileSaved}:{onProfileSaved?:()=>void}={}){
  const [organizationId,setOrganizationId]=useState('');
  const [role,setRole]=useState('');
  const [rows,setRows]=useState<RuleProfileRow[]>([]);
  const [profileId,setProfileId]=useState('');
  const [name,setName]=useState('');
  const [competitionFormat,setCompetitionFormat]=useState<CompetitionFormat>('ROUND_ROBIN_SINGLE');
  const [gameFormat,setGameFormat]=useState<GameFormat>('BASKETBALL_5V5');
  const [groupCount,setGroupCount]=useState(2);
  const [qualifiersPerGroup,setQualifiersPerGroup]=useState(2);
  const [tournamentRules,setTournamentRules]=useState<TournamentRuleSettings>(defaultTournamentRuleSettings);
  const [rules,setRules]=useState<BasketballRules|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const canManage=role==='OWNER'||role==='ADMIN';
  async function reload(orgId=organizationId){
    if(!orgId)return;
    const {data,error}=await supabase.from('competition_rule_profiles').select('id,name,competition_format,game_format,rule_settings,updated_at').eq('organization_id',orgId).order('name');
    if(error)throw error;
    setRows((data??[]) as RuleProfileRow[]);
  }
  useEffect(()=>{let alive=true;void getWorkspace().then(async workspace=>{if(!alive)return;setOrganizationId(workspace.id);setRole(String(workspace.role??'').toUpperCase());await reload(workspace.id);}).catch(e=>{if(alive)setError(e instanceof Error?e.message:'Unable to load organization rule profiles.');});return()=>{alive=false;};},[]);
  const startNew=async()=>{setError('');setMessage('');setProfileId('');setName('');setCompetitionFormat('ROUND_ROBIN_SINGLE');setGameFormat('BASKETBALL_5V5');setGroupCount(2);setQualifiersPerGroup(2);setTournamentRules(defaultTournamentRuleSettings);setBusy(true);try{setRules(await getBasketballRuleDefaults());}catch(e){setError(e instanceof Error?e.message:'Unable to load rule defaults.');}finally{setBusy(false);}};
  const openProfile=(row:RuleProfileRow)=>{setProfileId(row.id);setName(row.name);setCompetitionFormat(row.competition_format);setGameFormat(row.game_format);setGroupCount(row.rule_settings.groupCount??2);setQualifiersPerGroup(row.rule_settings.qualifiersPerGroup??2);setTournamentRules(normalizeTournamentRuleSettings(row.rule_settings));setRules(normalizeBasketballRules(row.rule_settings));setMessage('');setError('');};
  const save=async()=>{
    if(!canManage){setError('Only an organization OWNER or ADMIN can manage reusable rule profiles.');return;}
    if(!rules||!name.trim()){setError('Enter a profile name and complete the rule settings.');return;}
    const invalid=(Object.entries(ruleBounds) as [NumberRuleKey,[number,number]][]).find(([key,[min,max]])=>!Number.isInteger(rules[key])||rules[key]<min||rules[key]>max);
    if(invalid){setError(`${invalid[0]} must be a whole number from ${invalid[1][0]} to ${invalid[1][1]}.`);return;}
    if(competitionFormat==='GROUP_BRACKET'&&(!Number.isInteger(groupCount)||groupCount<2||groupCount>16||![1,2].includes(qualifiersPerGroup)||(groupCount*qualifiersPerGroup&(groupCount*qualifiersPerGroup-1))!==0)){setError('Choose 2–16 groups and 1 or 2 qualifiers per group. The total qualifiers must form a power-of-two knockout bracket.');return;}
    if(tournamentRules.wildcardEnabled&&(!Number.isInteger(tournamentRules.wildcardTeamCount)||tournamentRules.wildcardTeamCount<1||tournamentRules.wildcardTeamCount>16)){setError('Wildcard team count must be a whole number from 1 to 16.');return;}
    setBusy(true);setError('');setMessage('');
    try{
      const profileRules:RuleSettings={...rules,...tournamentRules,...(competitionFormat==='GROUP_BRACKET'?{groupCount,qualifiersPerGroup}:{})};
      const payload={name:name.trim(),sport:'BASKETBALL',competition_format:competitionFormat,game_format:gameFormat,rule_settings:profileRules,updated_at:new Date().toISOString()};
      if(profileId){const {error}=await supabase.from('competition_rule_profiles').update(payload).eq('id',profileId).eq('organization_id',organizationId);if(error)throw error;}
      else {const {data,error}=await supabase.from('competition_rule_profiles').insert({...payload,organization_id:organizationId}).select('id').single();if(error)throw error;setProfileId(data.id);}
      await reload();setMessage('Rule profile saved. It is available to assign to competitions.');onProfileSaved?.();
    }catch(e){setError(e instanceof Error?e.message:'Unable to save this rule profile.');}
    finally{setBusy(false);}
  };
  const remove=async()=>{
    if(!profileId||!canManage)return;
    if(!window.confirm('Delete this rule profile? Competitions already using it keep their saved rule snapshot.'))return;
    setBusy(true);setError('');setMessage('');
    try{const {error}=await supabase.from('competition_rule_profiles').delete().eq('id',profileId).eq('organization_id',organizationId);if(error)throw error;setRows(current=>current.filter(row=>row.id!==profileId));setProfileId('');setName('');setRules(null);setMessage('Rule profile deleted. Existing competitions retain their saved rules.');}
    catch(e){setError(e instanceof Error?e.message:'Unable to delete this rule profile.');}
    finally{setBusy(false);}
  };
  const changeNumber=(key:NumberRuleKey,label:string)=><label>{label}<input type="number" min={ruleBounds[key][0]} max={ruleBounds[key][1]} step="1" value={rules?.[key]??''} disabled={!canManage||!rules} onChange={e=>setRules(current=>current?({...current,[key]:Number(e.target.value)}):current)}/></label>;
  return <>
    <PageTitle eyebrow="COMPETITION SETUP · PREREQUISITE" title="Rules setup" subtitle="Set the competition format, game format, bracket group settings, and basketball rules first. Save a profile to reuse it on competitions." action={<Button onClick={()=>void startNew()} disabled={!canManage||busy}>New rule profile</Button>}/>
    {error&&<div className="form-error" role="alert">{error}</div>}{message&&<div className="success-banner" role="status">{message}</div>}
    <div className="form-layout"><div className="form-main">
      <Panel title={profileId?'Edit rule profile':'Create rule profile'} action={rules?<Pill tone="soft-blue">Basketball</Pill>:undefined}>
        {!rules?<div className="empty-state">Choose a saved profile or create a new one.</div>:<>
          <div className="field-grid"><label>Profile name<input maxLength={100} value={name} disabled={!canManage||busy} onChange={e=>setName(e.target.value)} placeholder="e.g. Pineda 4×10 Group Bracket Rules"/></label><label>Sport<input value="Basketball" readOnly/></label><label>Competition format<select value={competitionFormat} disabled={!canManage||busy} onChange={e=>setCompetitionFormat(e.target.value as CompetitionFormat)}><option value="ROUND_ROBIN_SINGLE">Round robin · single</option><option value="ROUND_ROBIN_DOUBLE">Round robin · double</option><option value="SINGLE_ELIMINATION">Bracket · single elimination</option><option value="GROUP_BRACKET">Group stage + knockout bracket</option></select></label><label>Game format<select value={gameFormat} disabled={!canManage||busy} onChange={e=>setGameFormat(e.target.value as GameFormat)}><option value="BASKETBALL_5V5">Basketball · 5 on 5</option></select></label>{competitionFormat==='GROUP_BRACKET'&&<><label>Number of groups<input type="number" min="2" max="16" step="1" value={groupCount} disabled={!canManage||busy} onChange={e=>setGroupCount(Number(e.target.value))}/></label><label>Qualifiers per group<select value={qualifiersPerGroup} disabled={!canManage||busy} onChange={e=>setQualifiersPerGroup(Number(e.target.value))}><option value={1}>Top 1</option><option value={2}>Top 2</option></select></label></>}</div>
          {(competitionFormat==='SINGLE_ELIMINATION'||competitionFormat==='GROUP_BRACKET')&&<><h3>Tournament series and qualification</h3><p className="muted">Saved with this reusable profile and copied to competitions. Series choices are best-of lengths; wildcard teams are additional qualifiers. Twice-to-beat gives the designated higher seed two chances to advance.</p><div className="field-grid">{([['quarterfinalBestOf','Quarterfinal series'],['semifinalBestOf','Semifinal series'],['championshipBestOf','Championship series']] as [keyof Pick<TournamentRuleSettings,'quarterfinalBestOf'|'semifinalBestOf'|'championshipBestOf'>,string][]).map(([key,label])=><label key={key}>{label}<select value={tournamentRules[key]} disabled={!canManage||busy} onChange={e=>setTournamentRules(current=>({...current,[key]:Number(e.target.value) as SeriesLength}))}><option value={1}>Single game</option><option value={3}>Best of 3</option><option value={5}>Best of 5</option><option value={7}>Best of 7</option></select></label>)}<label className="rule-toggle"><span>Enable wildcard teams</span><input type="checkbox" checked={tournamentRules.wildcardEnabled} disabled={!canManage||busy} onChange={e=>setTournamentRules(current=>({...current,wildcardEnabled:e.target.checked}))}/></label>{tournamentRules.wildcardEnabled&&<label>Wildcard team count<input type="number" min="1" max="16" step="1" value={tournamentRules.wildcardTeamCount} disabled={!canManage||busy} onChange={e=>setTournamentRules(current=>({...current,wildcardTeamCount:Number(e.target.value)}))}/></label>}<label className="rule-toggle"><span>Twice-to-beat advantage</span><input type="checkbox" checked={tournamentRules.twiceToBeatEnabled} disabled={!canManage||busy} onChange={e=>setTournamentRules(current=>({...current,twiceToBeatEnabled:e.target.checked}))}/></label></div></>}
          <h3>Periods and overtime</h3><div className="field-grid">{changeNumber('periodLengthMinutes','Quarter length (minutes)')}{changeNumber('overtimeMinutes','Overtime length (minutes)')}{changeNumber('overtimeTimeouts','Timeouts per team · each overtime')}</div>
          <h3>Timeouts</h3><div className="field-grid">{changeNumber('firstHalfTimeouts','Timeouts · first half (Q1–Q2)')}{changeNumber('secondHalfTimeouts','Timeouts · second half (Q3–Q4)')}{changeNumber('fourthQuarterTimeoutRestrictionMinutes','Q4 timeout restriction window (minutes)')}{changeNumber('finalTwoMinuteTimeoutMax','Timeouts allowed in restriction window')}{changeNumber('timeoutDurationSeconds','Timeout duration (seconds)')}</div>
          <div className="field-grid">{booleanFields.slice(0,1).map(([key,label])=><label className="rule-toggle" key={key}><span>{label}</span><input type="checkbox" checked={rules[key]} disabled={!canManage||busy} onChange={e=>setRules(current=>current?({...current,[key]:e.target.checked}):current)}/></label>)}</div>
          <h3>Fouls and ejections</h3><div className="field-grid">{numberFields.slice(6,14).map(([key,label])=>changeNumber(key,label))}</div>
          <h3>Game clock</h3><div className="field-grid">{changeNumber('clockStopLastMinutes','Clock stops during final minutes')}{booleanFields.slice(1).map(([key,label])=><label className="rule-toggle" key={key}><span>{label}</span><input type="checkbox" checked={rules[key]} disabled={!canManage||busy} onChange={e=>setRules(current=>current?({...current,[key]:e.target.checked}):current)}/></label>)}</div>
          <div className="table-actions"><Button variant="primary" onClick={()=>void save()} disabled={!canManage||busy}>{busy?'Saving…':'Save rule profile'}</Button>{profileId&&<Button onClick={()=>void remove()} disabled={!canManage||busy}>Delete profile</Button>}</div>
        </>}
      </Panel>
    </div><aside className="side-summary"><Panel title="Saved profiles" action={<Pill>{rows.length}</Pill>}>{rows.length?rows.map(row=><button key={row.id} className="text-link full-link" onClick={()=>openProfile(row)}><span>{row.name}</span></button>):<p className="muted">No reusable rule profiles yet.</p>}<p className="rule-help">Profiles are organization-scoped. OWNER/ADMIN can create or edit them; assigned competitions keep their own rule snapshot.</p></Panel></aside></div>
  </>;
}
