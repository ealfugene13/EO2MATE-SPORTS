import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Activity, ArrowDownToLine, ArrowRight, Award, CalendarDays, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, Download, Ellipsis, Filter, Flag, Plus, Radio,
  RefreshCw, Search, ShieldCheck, Sparkles, Trophy, Undo2, Users, UserRound, Wifi, WifiOff, Lock,
  ArrowLeftRight, ImagePlus, Pause, Play, Save, Upload, X,
} from 'lucide-react';
import type { BasketballRules } from '../lib/basketballRules';
import { DataState, useWorkspaceRows } from '../lib/workspaceData';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';
import { downloadFullBracketPdf } from '../lib/bracketPdf';
import { BracketBoard } from '../components/BracketBoard';
import { defaultTournamentRuleSettings, normalizeTournamentRuleSettings, type TournamentRuleSettings } from '../lib/tournamentRules';
import { getWorkspace } from '../lib/workspaceData';
import { listQueuedGameEvents, queueGameEvent, removeQueuedGameEvent, setQueuedGameEventError, type QueuedGameEvent } from '../lib/offlineGameEvents';
import { getBasketballRuleDefaults, Row, normalizeBasketballRules, sameBasketballRules, manilaDateKey, assessSchedule, scheduleTeamCount, buildGameSchedule, NumberRuleKey, BooleanRuleKey, ruleBounds, PageTitle, Button, Pill, Metric, Panel, TeamPageLink, OpenGameLink, GamesCalendar } from './shared';
import { Dashboard } from './Dashboard';
import { League } from './League';
import { Teams } from './Teams';
import { Players } from './Players';
import { Games } from './Games';
import { Standings } from './Standings';
import { RuleProfiles } from './RuleProfiles';

// Supabase limits rows per response. Read every page so later bracket rounds
// and their scores remain available for large competitions.
async function fetchAllPages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const data: T[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const page = await query(from, from + pageSize - 1);
    if (page.error) return { data: null, error: page.error };
    const rows = page.data ?? [];
    data.push(...rows);
    if (rows.length < pageSize) return { data, error: null };
  }
}

export function Competition() {
  const [searchParams,setSearchParams] = useSearchParams();
  const requestedCompetitionId = searchParams.get('competition');
  const appliedRequestedCompetitionId=useRef<string|null>(null);
  const [tab,setTab]=useState<'Dashboard'|'Competition list'|'Rules setup'>('Dashboard');
  const [detailOpen,setDetailOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [saved, setSaved] = useState(false);
  const [rulesNotice, setRulesNotice] = useState('');
  const [reviewRejectOpen,setReviewRejectOpen]=useState(false);
  const [reviewRejectReason,setReviewRejectReason]=useState('');
  const [importSuccess,setImportSuccess]=useState<{assignments:number;teamsCreated:number;playersCreated:number}|null>(null);
  const [rulesError, setRulesError] = useState('');
  const [invalidFields,setInvalidFields]=useState<string[]>([]);
  const focusInvalidFieldRef=useRef<string|null>(null);
  const [rules, setRules] = useState<BasketballRules | null>(null);
  type CompetitionRow = { id: string; league_id:string|null; default_venue_id:string|null; rule_profile_id:string|null; game_format:string; name: string; format: string; rule_settings: BasketballRules&TournamentRuleSettings&{groupCount?:number;qualifiersPerGroup?:number}; rule_version: number; season_id:string|null; status:'DRAFT'|'PENDING_REVIEW'|'APPROVED'|'ACTIVE'|'COMPLETED'; min_teams:number;max_teams:number; created_at:string; seasons?:{name:string}|null };
  type RuleProfileRow={id:string;name:string;competition_format:string;game_format:string;rule_settings:BasketballRules&TournamentRuleSettings&{groupCount?:number;qualifiersPerGroup?:number}};
  const competitionsData = useWorkspaceRows<CompetitionRow>('competitions','id,league_id,default_venue_id,rule_profile_id,game_format,name,format,rule_settings,rule_version,season_id,status,min_teams,max_teams,created_at,seasons(name)');
  const [ruleProfiles,setRuleProfiles]=useState<RuleProfileRow[]>([]);
  const [ruleProfileReloadKey,setRuleProfileReloadKey]=useState(0);
  const [selectedRuleProfileId,setSelectedRuleProfileId]=useState('');
  const leaguesData=useWorkspaceRows<{id:string;name:string;default_venue_id:string|null}>('leagues','id,name,default_venue_id,created_at');
  const venuesData=useWorkspaceRows<{id:string;name:string;address:string|null}>('venues','id,name,address,created_at');
  const [leagueId,setLeagueId]=useState('');
  const [defaultVenueId,setDefaultVenueId]=useState('');
  const seasonsData=useWorkspaceRows<{id:string;name:string;active:boolean}>('seasons','id,name,active,created_at');
  const [selectedCompetitionId,setSelectedCompetitionId]=useState('');const [creatingCompetition,setCreatingCompetition]=useState(false);
  const [competitionName, setCompetitionName] = useState('');
  const [seasonName,setSeasonName]=useState('');
  const [competitionFormat, setCompetitionFormat] = useState('ROUND_ROBIN_SINGLE');
  const [gameFormat,setGameFormat]=useState('BASKETBALL_5V5');
  const [minTeams,setMinTeams]=useState(2); const [maxTeams,setMaxTeams]=useState(64);
  const [groupCount,setGroupCount]=useState(2); const [qualifiersPerGroup,setQualifiersPerGroup]=useState(2);
  const [tournamentRules,setTournamentRules]=useState<TournamentRuleSettings>(defaultTournamentRuleSettings);
  const [groupAssignments,setGroupAssignments]=useState<Record<string,number>>({});
  const [defaultLoading,setDefaultLoading]=useState(false);
  const [defaultsRetry,setDefaultsRetry]=useState(0);
  const [registeredTeams,setRegisteredTeams]=useState<{team_id:string}[]>([]);
  const [registeredPlayers,setRegisteredPlayers]=useState<{team_id:string;player_id:string}[]>([]);
  const [competitionRosterDetails,setCompetitionRosterDetails]=useState<{team_id:string;player_id:string;jersey_number:number|null;position:string|null;status:string}[]>([]);
  const [selectedTeam,setSelectedTeam]=useState(''); const [selectedPlayer,setSelectedPlayer]=useState('');
  const [selectedPlayers,setSelectedPlayers]=useState<string[]>([]);
  const [removeTeamTarget,setRemoveTeamTarget]=useState<string|null>(null);
  const [registrationNotice,setRegistrationNotice]=useState('');
  type BulkRosterRow={team_name:string;team_code:string;player_name:string;jersey_number:string;position:string};
  const [bulkRows,setBulkRows]=useState<BulkRosterRow[]>([{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}]); const [bulkBusy,setBulkBusy]=useState(false);
  const [startConfirmation,setStartConfirmation]=useState(false);
  const [fixtureView,setFixtureView]=useState<'Bracket'|'Match list'>('Bracket');
  const [registrationTab,setRegistrationTab]=useState<'Competition details'|'Registration'|'Fixtures & bracket'|'Games'>('Competition details');
  const [competitionGamesTab,setCompetitionGamesTab]=useState<'Summary'|'Game list'>('Summary');
  const [competitionGameDateFilter,setCompetitionGameDateFilter]=useState('ALL');
  const [expandedRoster,setExpandedRoster]=useState<string|null>(null);
  const [csvFileName,setCsvFileName]=useState('');
  const csvInputRef=useRef<HTMLInputElement>(null);
  const [matches,setMatches]=useState<{id:string;round_no:number;slot_no:number;home_team_id:string|null;away_team_id:string|null;game_id?:string|null;status:string;stage_code?:string;group_no?:number|null}[]>([]);
  type CompetitionGame={id:string;home_score:number;away_score:number;status:string;scheduled_at:string|null;venue_id:string|null;venue?:{id:string;name:string}|null;home_team_id?:string|null;away_team_id?:string|null;home_team?:{id:string;name:string;logo_path?:string|null}|null;away_team?:{id:string;name:string;logo_path?:string|null}|null};
  const [fixtureGames,setFixtureGames]=useState<CompetitionGame[]>([]);
  const [venueSavingGameId,setVenueSavingGameId]=useState<string|null>(null);
  const visibleCompetitionGames=competitionGameDateFilter==='ALL'?fixtureGames:fixtureGames.filter(game=>game.scheduled_at&&manilaDateKey(game.scheduled_at)===competitionGameDateFilter);
  const teamsData=useWorkspaceRows<{id:string;name:string;active:boolean}>('teams','id,name,active');
  const playersData=useWorkspaceRows<{id:string;first_name:string;last_name:string;active:boolean}>('players','id,first_name,last_name,active');
  const activeCompetition = creatingCompetition?undefined:(selectedCompetitionId?competitionsData.rows.find(row=>row.id===selectedCompetitionId):competitionsData.rows[0]);
  const activeCompetitionIdRef=useRef<string|undefined>(undefined);activeCompetitionIdRef.current=activeCompetition?.id;
  const registrationRequestRef=useRef(0);
  const isReadOnly=!!activeCompetition&&activeCompetition.status!=='DRAFT';
  const leagueName=(id:string|null)=>leaguesData.rows.find(row=>row.id===id)?.name??'Unassigned league';
  const leagueErrorMessage=(error:unknown)=>{
    const message=error instanceof Error?error.message:String(error);
    if(/23502|not.null|league_id.*null|league.*required|select a league/i.test(message))return 'League is required. Select a league before saving the competition.';
    if(/23503|foreign.key|competitions_league_org_fk|league.*organization/i.test(message))return 'The selected league does not belong to your organization or no longer exists. Refresh and select a valid league.';
    if(/23514|check.constraint/i.test(message))return 'The competition failed a database validation. Check the selected league and competition details.';
    if(/approved.*locked|pending.*read.only|submitted.*cannot/i.test(message))return 'This competition is under review or approved and cannot be modified.';
    return message;
  };
  function showFieldValidation(message:string,fieldIds:string[]){setInvalidFields(fieldIds);focusInvalidFieldRef.current=fieldIds[0]??null;setRulesError(message);}
  function clearInvalidField(fieldId:string){setInvalidFields(current=>current.filter(id=>id!==fieldId));if(focusInvalidFieldRef.current===fieldId)focusInvalidFieldRef.current=null;}
  function detailedError(error:unknown,fallback:string){const value=error as {message?:string;details?:string;hint?:string;code?:string};const message=value?.message||String(error)||fallback;const detail=[value?.details,value?.hint,value?.code?`Code: ${value.code}`:''].filter(Boolean).join('\n');const hint=/PGRST202|42883|function .* does not exist|schema cache/i.test(`${message} ${detail}`)?'Apply migration 0005_competition_review_decisions.sql to the connected Supabase project, then refresh.':'';return [message,detail,hint].filter(Boolean).join('\n');}
  useEffect(()=>{if(!rulesError&&focusInvalidFieldRef.current){const fieldId=focusInvalidFieldRef.current;focusInvalidFieldRef.current=null;requestAnimationFrame(()=>{const field=document.getElementById(fieldId) as HTMLElement|null;field?.scrollIntoView({behavior:'smooth',block:'center'});field?.focus();});}},[rulesError]);
  const startNew=()=>{if(ruleProfiles.length===0){setTab('Rules setup');setDetailOpen(false);return;}const params=new URLSearchParams(searchParams);params.delete('competition');setSearchParams(params,{replace:true});setCreatingCompetition(true);setDetailOpen(true);setTab('Competition list');setRegistrationTab('Competition details');setSelectedCompetitionId('');const initialLeague=leaguesData.rows.length===1?leaguesData.rows[0]:null;setLeagueId(initialLeague?.id??'');setDefaultVenueId(initialLeague?.default_venue_id??'');setCompetitionName('');setSeasonName('');setCompetitionFormat('ROUND_ROBIN_SINGLE');setGameFormat('BASKETBALL_5V5');setMinTeams(2);setMaxTeams(64);setGroupCount(2);setQualifiersPerGroup(2);setTournamentRules(defaultTournamentRuleSettings);setSelectedRuleProfileId('');setRules(null);setRulesError('');setInvalidFields([]);focusInvalidFieldRef.current=null;setRulesNotice('');setSaved(false);setDefaultsRetry(v=>v+1);};
  const openCompetition=(id:string)=>{const params=new URLSearchParams(searchParams);params.set('competition',id);setSearchParams(params,{replace:true});setCreatingCompetition(false);setSelectedCompetitionId(id);setDetailOpen(true);setTab('Competition list');setRegistrationTab('Competition details');setRulesError('');setInvalidFields([]);focusInvalidFieldRef.current=null;setRulesNotice('');setSaved(false);registrationRequestRef.current++;setRegisteredTeams([]);setRegisteredPlayers([]);setCompetitionRosterDetails([]);setMatches([]);setFixtureGames([]);};
  async function transition(status:'PENDING_REVIEW'|'APPROVED'){
    if(!activeCompetition)return;
    if(status==='PENDING_REVIEW'){
      const requiredFields=[...(!leagueId?['competition-league']:[]),...(!defaultVenueId?['competition-default-court']:[]),...(!competitionName.trim()?['competition-name']:[]),...(!seasonName.trim()?['season-name']:[])];
      if(requiredFields.length){showFieldValidation('Complete the highlighted required fields before submitting for review.',requiredFields);return;}
      if(!leaguesData.rows.some(item=>item.id===leagueId)){showFieldValidation('Select a valid league before submitting this competition for review.',['competition-league']);return;}
      if(!venuesData.rows.some(item=>item.id===defaultVenueId)){showFieldValidation('Select a valid default court before submitting this competition for review.',['competition-default-court']);return;}
      if(!rules){setRulesError('Select a reusable rule profile before submitting for review.');return;}
      if(!activeCompetition.rule_profile_id){setRulesError('Assign a reusable rule profile to this competition before submitting it for review.');return;}
      const savedSeasonName=seasonsData.rows.find(item=>item.id===activeCompetition.season_id)?.name??activeCompetition.seasons?.name??'';
      const detailsChanged=activeCompetition.league_id!==leagueId||activeCompetition.default_venue_id!==defaultVenueId||activeCompetition.rule_profile_id!==selectedRuleProfileId||activeCompetition.game_format!==gameFormat||activeCompetition.name!==competitionName.trim()||activeCompetition.format!==(competitionFormat==='ROUND_ROBIN'?'ROUND_ROBIN_SINGLE':competitionFormat)||activeCompetition.min_teams!==minTeams||activeCompetition.max_teams!==maxTeams||savedSeasonName!==seasonName.trim()||!sameBasketballRules(activeCompetition.rule_settings,rules);
      if(detailsChanged){const changedFields=[...(activeCompetition.league_id!==leagueId?['competition-league']:[]),...(activeCompetition.default_venue_id!==defaultVenueId?['competition-default-court']:[]),...(activeCompetition.rule_profile_id!==selectedRuleProfileId?['rule-profile']:[]),...(activeCompetition.game_format!==gameFormat?['game-format']:[]),...(activeCompetition.name!==competitionName.trim()?['competition-name']:[]),...(savedSeasonName!==seasonName.trim()?['season-name']:[]),...(activeCompetition.min_teams!==minTeams?['min-teams']:[]),...(activeCompetition.max_teams!==maxTeams?['max-teams']:[])];showFieldValidation('Save the current competition details and rules before submitting for review.',changedFields.length?changedFields:['schedule-start-date']);return;}
      if(!activeCompetition.league_id){showFieldValidation('Assign a league and save this competition before submitting it for review.',['competition-league']);return;}
      const scheduleCheck=assessSchedule(rules,activeCompetition.format,scheduleTeamCount(activeCompetition.format,minTeams,maxTeams),groupCount,qualifiersPerGroup);if(!scheduleCheck.ok){showFieldValidation(scheduleCheck.message,['schedule-start-date','schedule-end-date','max-games-per-day']);return;}
    }
    setBusy(true);setRulesError('');setRulesNotice('');
    try { const {error}=await supabase.rpc('transition_competition_status',{p_competition_id:activeCompetition.id,p_new_status:status});if(error)throw error;await competitionsData.reload(true);if(status==='APPROVED'){setRegistrationTab('Registration');setCompetitionGamesTab('Summary');}setRulesNotice(status==='APPROVED'?'Competition approved and permanently locked. Registration is now open.':'Competition submitted for owner review.'); }
    catch(e){setRulesError(detailedError(e,'Unable to update competition status.'));}
    finally{setBusy(false);}
  }
  async function disapproveCompetition(){
    if(!activeCompetition||activeCompetition.status!=='PENDING_REVIEW'||competitionsData.workspace?.role!=='OWNER')return;
    setBusy(true);setRulesError('');setRulesNotice('');
    try{
      const {error}=await supabase.rpc('return_competition_to_draft',{p_competition_id:activeCompetition.id,p_reason:reviewRejectReason.trim()||null});
      if(error)throw error;
      await competitionsData.reload(true);setReviewRejectOpen(false);setReviewRejectReason('');
      setRulesNotice(`${activeCompetition.name} was disapproved and returned to Draft for changes.`);
    }catch(error){setRulesError(detailedError(error,'Unable to return this competition for changes.'));}
    finally{setBusy(false);}
  }
  useEffect(()=>{if(!creatingCompetition&&!selectedCompetitionId&&competitionsData.rows[0])setSelectedCompetitionId(competitionsData.rows[0].id);},[creatingCompetition,selectedCompetitionId,competitionsData.rows]);
  useEffect(()=>{if(!requestedCompetitionId){appliedRequestedCompetitionId.current=null;return;}if(requestedCompetitionId!==appliedRequestedCompetitionId.current&&competitionsData.rows.some(row=>row.id===requestedCompetitionId)){appliedRequestedCompetitionId.current=requestedCompetitionId;setSelectedCompetitionId(requestedCompetitionId);setCreatingCompetition(false);setDetailOpen(true);setTab('Competition list');setRegistrationTab('Competition details');}},[requestedCompetitionId,competitionsData.rows]);
  useEffect(()=>{if(activeCompetition)setDefaultVenueId(activeCompetition.default_venue_id??leaguesData.rows.find(row=>row.id===activeCompetition.league_id)?.default_venue_id??'');},[activeCompetition?.id,activeCompetition?.default_venue_id,leaguesData.rows]);
  useEffect(()=>{const organizationId=competitionsData.workspace?.id;if(!organizationId)return;let cancelled=false;void supabase.from('competition_rule_profiles').select('id,name,competition_format,game_format,rule_settings').eq('organization_id',organizationId).order('name').then(({data,error})=>{if(cancelled)return;if(error){setRulesError(error.message);return;}setRuleProfiles((data??[]) as RuleProfileRow[]);});return()=>{cancelled=true;};},[competitionsData.workspace?.id,tab,ruleProfileReloadKey]);
  useEffect(() => {
    let cancelled = false;
    if (activeCompetition) {
      setLeagueId(activeCompetition.league_id??''); setCompetitionName(activeCompetition.name); setSeasonName(activeCompetition.seasons?.name??'');
      setCompetitionFormat(activeCompetition.format === 'ROUND_ROBIN' ? 'ROUND_ROBIN_SINGLE' : activeCompetition.format);setGameFormat(activeCompetition.game_format??'BASKETBALL_5V5');setMinTeams(activeCompetition.min_teams??2);setMaxTeams(activeCompetition.max_teams??64);
      setSelectedRuleProfileId(activeCompetition.rule_profile_id??'');
      setRules(normalizeBasketballRules(activeCompetition.rule_settings));
      setTournamentRules(normalizeTournamentRuleSettings(activeCompetition.rule_settings));
      const savedGroupRules=activeCompetition.rule_settings as BasketballRules & {groupCount?:number;qualifiersPerGroup?:number};
      if(activeCompetition.format==='GROUP_BRACKET'){setGroupCount(savedGroupRules.groupCount??2);setQualifiersPerGroup(savedGroupRules.qualifiersPerGroup??2);}
    } else if (creatingCompetition || !competitionsData.loading) {
      setRulesError('');setDefaultLoading(true);
      void getBasketballRuleDefaults().then(value => { if (!cancelled) {setRules(value);setRulesError('');} })
        .catch(error => { if (!cancelled) setRulesError(error instanceof Error ? error.message : 'Unable to load database rule defaults.'); })
        .finally(()=>{if(!cancelled)setDefaultLoading(false);});
    }
    return () => { cancelled = true; };
  }, [activeCompetition?.id, creatingCompetition, defaultsRetry]);
  const numberField = (key: NumberRuleKey, label: string) => !rules ? null : <label>{label}<input id={`rule-${key}`} className={invalidFields.includes(`rule-${key}`)?'field-invalid':''} type="number" min={ruleBounds[key][0]} max={ruleBounds[key][1]} value={rules[key]} disabled={isReadOnly||creatingCompetition||Boolean(selectedRuleProfileId)} onChange={e => { setRules(current => current ? ({ ...current, [key]: Number(e.target.value) }) : current); clearInvalidField(`rule-${key}`);setRulesError(''); }}/></label>;
  const toggleField = (key: BooleanRuleKey, label: string) => !rules ? null : <label className="rule-toggle"><span>{label}</span><input type="checkbox" checked={rules[key]} disabled={isReadOnly||creatingCompetition||Boolean(selectedRuleProfileId)} onChange={e => { setRules(current => current ? ({ ...current, [key]: e.target.checked }) : current); setRulesError(''); }}/></label>;
  async function saveRuleSet() {
    if(isReadOnly){setRulesError('Submitted or approved competitions cannot be edited.');return;}
    if (!rules) { setRulesError('Basketball rules are still unavailable. Click Retry loading defaults, then save again.'); return; }
    setInvalidFields([]);focusInvalidFieldRef.current=null;
    const requiredMissing=[...(!leagueId?['competition-league']:[]),...(!defaultVenueId?['competition-default-court']:[]),...(!competitionName.trim()?['competition-name']:[]),...(!seasonName.trim()?['season-name']:[]),...(!rules.scheduleStartDate?['schedule-start-date']:[]),...(!rules.scheduleEndDate?['schedule-end-date']:[])];
    if(creatingCompetition&&!selectedRuleProfileId)requiredMissing.push('rule-profile');
    if(requiredMissing.length){showFieldValidation(creatingCompetition&&!selectedRuleProfileId?'Choose a reusable rule profile before saving the competition.':'Complete the highlighted required fields before saving.',requiredMissing);setSaved(false);return;}
    const invalid = (Object.entries(ruleBounds) as [NumberRuleKey, [number, number]][]).find(([key, [min, max]]) => !Number.isInteger(rules[key]) || rules[key] < min || rules[key] > max);
    if (invalid) { showFieldValidation(`Check ${invalid[0]}: use a whole number from ${invalid[1][0]} to ${invalid[1][1]}.`,[`rule-${invalid[0]}`]); setSaved(false); return; }
    if (!leaguesData.rows.some(item=>item.id===leagueId)) {showFieldValidation('The selected league is unavailable for this organization. Refresh and select a valid league.',['competition-league']);return;}
    if (!venuesData.rows.some(item=>item.id===defaultVenueId)) {showFieldValidation('Select a valid default court for this competition.',['competition-default-court']);return;}
    if(!Number.isInteger(minTeams)||!Number.isInteger(maxTeams)||minTeams<2||maxTeams<minTeams||maxTeams>128){showFieldValidation('Team limits must be whole numbers between 2 and 128, with maximum at least minimum.',['min-teams','max-teams']);return;}
    if(competitionFormat==='SINGLE_ELIMINATION' && (minTeams%2!==0||maxTeams%2!==0)){showFieldValidation('Single elimination requires even minimum and maximum team limits.',['min-teams','max-teams']);return;}
    if(competitionFormat==='SINGLE_ELIMINATION' && ![2,4,8,16,32,64,128].some(n=>n>=minTeams&&n<=maxTeams)){showFieldValidation('Single elimination requires at least one supported bracket size (2, 4, 8, 16, 32, 64, 128) within the team limits.',['min-teams','max-teams']);return;}
    if(competitionFormat==='GROUP_BRACKET'&&(!Number.isInteger(groupCount)||groupCount<2||groupCount>16||![1,2].includes(qualifiersPerGroup)||(groupCount*qualifiersPerGroup&(groupCount*qualifiersPerGroup-1))!==0)){showFieldValidation('Choose 2–16 groups and 1 or 2 qualifiers per group. The total number of qualifiers must make a power-of-two knockout bracket.',['group-count','qualifiers-per-group']);return;}
    const scheduleCheck=assessSchedule(rules,competitionFormat,scheduleTeamCount(competitionFormat,minTeams,maxTeams),groupCount,qualifiersPerGroup);if(!scheduleCheck.ok){const scheduleFields=[...(!rules.scheduleStartDate?['schedule-start-date']:[]),...(!rules.scheduleEndDate||rules.scheduleEndDate<rules.scheduleStartDate?['schedule-end-date']:[]),...(!/^([01]\d|2[0-3]):[0-5]\d$/.test(rules.firstGameTime)?['first-game-time']:[]),...(!Number.isInteger(rules.maxGamesPerDay)||rules.maxGamesPerDay<1||rules.maxGamesPerDay>64?['max-games-per-day']:[]),...(!Number.isInteger(rules.estimatedGameDurationMinutes)||rules.estimatedGameDurationMinutes<60||rules.estimatedGameDurationMinutes>300?['estimated-duration']:[]),...(!Number.isInteger(rules.minutesBetweenGames)||rules.minutesBetweenGames<15||rules.minutesBetweenGames>360?['minutes-between-games']:[])];showFieldValidation(scheduleCheck.message,scheduleFields.length?scheduleFields:['schedule-start-date','schedule-end-date','max-games-per-day']);return;}
    const competitionRuleSettings={...rules,...tournamentRules,...(competitionFormat==='GROUP_BRACKET'?{groupCount,qualifiersPerGroup}:{})};
    setRulesError(''); setRulesNotice(''); setSaved(false); setBusy(true);
    try {
      let seasonId=activeCompetition?.season_id??null;
      if(seasonId)await seasonsData.update(seasonId,{name:seasonName.trim()});else seasonId=await seasonsData.insert({name:seasonName.trim(),active:true});
      if (activeCompetition) {
        const previousGroupRules=activeCompetition.rule_settings as BasketballRules & {groupCount?:number;qualifiersPerGroup?:number};
        const previousTournamentRules=normalizeTournamentRuleSettings(activeCompetition.rule_settings);
        const tournamentRulesChanged=(Object.keys(tournamentRules) as (keyof TournamentRuleSettings)[]).some(key=>previousTournamentRules[key]!==tournamentRules[key]);
        const ruleSetChanged=activeCompetition.rule_profile_id!==selectedRuleProfileId||activeCompetition.game_format!==gameFormat||!sameBasketballRules(activeCompetition.rule_settings,competitionRuleSettings)||tournamentRulesChanged||(competitionFormat==='GROUP_BRACKET'&&((previousGroupRules.groupCount??2)!==groupCount||(previousGroupRules.qualifiersPerGroup??2)!==qualifiersPerGroup));
        const { data: updatedCompetition, error: updateError } = await supabase.from('competitions')
          .update({ name: competitionName.trim(), format: competitionFormat, game_format:gameFormat, rule_profile_id:selectedRuleProfileId||null, rule_settings: competitionRuleSettings, rule_version: activeCompetition.rule_version+(ruleSetChanged?1:0), league_id: leagueId, default_venue_id:defaultVenueId, season_id: seasonId, min_teams: minTeams, max_teams: maxTeams })
          .eq('id', activeCompetition.id)
          .eq('organization_id', competitionsData.workspace?.id)
          .select('id,status,name')
          .maybeSingle();
        if (updateError) throw updateError;
        if (!updatedCompetition) throw new Error('No competition was updated. Refresh the page and confirm you still have edit access.');
        await competitionsData.reload(true);
      }
      else {const id=await competitionsData.insert({ name: competitionName.trim(), format: competitionFormat, game_format:gameFormat, rule_profile_id:selectedRuleProfileId||null,rule_settings: competitionRuleSettings, rule_version: 1,league_id:leagueId,default_venue_id:defaultVenueId,season_id:seasonId,min_teams:minTeams,max_teams:maxTeams });setSelectedCompetitionId(id);setCreatingCompetition(false);await competitionsData.reload(true);}
      setSaved(true);setDetailOpen(true);setRulesNotice(activeCompetition
        ? `Rules and details saved for ${competitionName.trim()}. Status: ${activeCompetition.status.replaceAll('_', ' ')}. Saving rules keeps the competition in Draft; submit it for review when ready.`
        : `${competitionName.trim()} was created successfully. Status: Draft. Submit it for review when the competition details and rules are ready.`);
    } catch (e) { setRulesError(leagueErrorMessage(e)); }
    finally { setBusy(false); }
  }
  async function saveMyDefaults() {
    if (!rules) { setRulesError('Load the basketball rule defaults from the database before saving.'); return; }
    setRulesError(''); setRulesNotice('');
    const { error } = await supabase.rpc('save_my_basketball_rule_settings', { p_rule_settings: rules });
    if (error) setRulesError(error.message);
    else setRulesNotice('Your personal defaults were saved. New competitions will start with these values.');
  }
  async function restoreSharedDefaults() {
    setRulesError(''); setRulesNotice('');
    const { data, error } = await supabase.rpc('restore_my_basketball_rule_settings');
    if (error) { setRulesError(error.message); return; }
    setRules(normalizeBasketballRules(data as Partial<BasketballRules>));
    setRulesNotice('Your personal defaults were removed and restored from the shared database defaults. The current competition changes only if you click Save rule set.');
  }
  async function reloadRegistrations(){
    if(!activeCompetition)return;
    const competitionId=activeCompetition.id;const requestId=++registrationRequestRef.current;
    const [t,p,m,games,groupSettings,groupRows]=await Promise.all([
      supabase.from('competition_teams').select('team_id').eq('competition_id',competitionId),
      supabase.from('competition_players').select('team_id,player_id').eq('competition_id',competitionId),
      fetchAllPages((from,to)=>supabase.from('competition_matches').select('id,round_no,slot_no,home_team_id,away_team_id,game_id,status,stage_code,group_no').eq('competition_id',competitionId).order('round_no').order('slot_no').order('id').range(from,to)),
      fetchAllPages((from,to)=>supabase.from('games').select('id,home_team_id,away_team_id,home_score,away_score,status,scheduled_at,venue_id,venue:venues(id,name),home_team:teams!games_home_team_id_fkey(id,name,logo_path),away_team:teams!games_away_team_id_fkey(id,name,logo_path)').eq('competition_id',competitionId).order('scheduled_at',{ascending:true,nullsFirst:false}).order('id').range(from,to)),
      supabase.from('competition_group_settings').select('group_count,qualifiers_per_group').eq('competition_id',competitionId).maybeSingle(),
      supabase.from('competition_group_assignments').select('team_id,group_no').eq('competition_id',competitionId),
    ]);
    if(requestId!==registrationRequestRef.current||activeCompetitionIdRef.current!==competitionId)return;
    if(t.error||p.error||m.error||games.error||groupSettings.error||groupRows.error){setRulesError(t.error?.message||p.error?.message||m.error?.message||games.error?.message||groupSettings.error?.message||groupRows.error?.message||'Cannot load registrations');return;}
    setRegisteredTeams(t.data??[]);setRegisteredPlayers(p.data??[]);setMatches(m.data??[]);setFixtureGames((games.data??[]).map(game=>{const match=(m.data??[]).find(item=>item.game_id===game.id);const homeRelation=Array.isArray(game.home_team)?game.home_team[0]??null:game.home_team??null;const awayRelation=Array.isArray(game.away_team)?game.away_team[0]??null:game.away_team??null;const venueRelation=Array.isArray(game.venue)?game.venue[0]??null:game.venue??null;const homeId=game.home_team_id??match?.home_team_id??homeRelation?.id??null;const awayId=game.away_team_id??match?.away_team_id??awayRelation?.id??null;return {...game,venue:venueRelation,home_team:homeRelation??(homeId?teamsData.rows.find(team=>team.id===homeId)??null:null),away_team:awayRelation??(awayId?teamsData.rows.find(team=>team.id===awayId)??null:null)};}));
    if(groupSettings.data){setGroupCount(groupSettings.data.group_count);setQualifiersPerGroup(groupSettings.data.qualifiers_per_group);}
    setGroupAssignments(Object.fromEntries((groupRows.data??[]).map(row=>[row.team_id,row.group_no])));
    const rosterIds=(p.data??[]).map(row=>row.player_id);
    if(rosterIds.length){const rosterResponse=await supabase.from('rosters').select('team_id,player_id,jersey_number,position,status').eq('season_id',activeCompetition.season_id).in('player_id',rosterIds);if(requestId!==registrationRequestRef.current||activeCompetitionIdRef.current!==competitionId)return;if(rosterResponse.error)setRulesError(rosterResponse.error.message);else setCompetitionRosterDetails((rosterResponse.data??[]).filter(row=>(p.data??[]).some(cp=>cp.team_id===row.team_id&&cp.player_id===row.player_id)));}
    else setCompetitionRosterDetails([]);
  }
  useEffect(()=>{if(activeCompetition?.id&&detailOpen){void reloadRegistrations();return ()=>{registrationRequestRef.current++;};}},[activeCompetition?.id,detailOpen]);
  useEffect(()=>{
    if(!activeCompetition?.id||!detailOpen||registrationTab!=='Fixtures & bracket'||activeCompetition.status!=='ACTIVE')return;
    const timer=window.setInterval(()=>{if(!document.hidden)void reloadRegistrations();},15000);
    const refresh=()=>{if(!document.hidden)void reloadRegistrations();};
    window.addEventListener('focus',refresh);
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[activeCompetition?.id,activeCompetition?.status,detailOpen,registrationTab]);
  async function registerTeam(teamId:string){
    if(!activeCompetition)return;
    const {error}=await supabase.rpc('register_competition_team',{p_competition_id:activeCompetition.id,p_team_id:teamId});
    if(error)throw error;
  }
  async function registerPlayer(teamId:string,playerId:string){
    if(!activeCompetition)return;
    const {error}=await supabase.rpc('register_competition_player',{p_competition_id:activeCompetition.id,p_team_id:teamId,p_player_id:playerId});
    if(error)throw error;
  }
  async function assignSelectedPlayers(){
    if(!activeCompetition||!selectedTeam||selectedPlayers.length===0)return;
    setBusy(true);setRulesError('');
    try{
      const {data,error}=await supabase.rpc('bulk_assign_competition_players',{p_competition_id:activeCompetition.id,p_team_id:selectedTeam,p_player_ids:selectedPlayers});
      if(error)throw error;
      setRegistrationNotice(`${data??selectedPlayers.length} player(s) assigned to the selected team.`);
      setSelectedPlayers([]);await reloadRegistrations();
    }catch(e){setRulesError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  async function removeRegisteredTeam(){
    if(!activeCompetition||!removeTeamTarget)return;
    setBusy(true);setRulesError('');
    try{
      const {error}=await supabase.rpc('remove_competition_team',{p_competition_id:activeCompetition.id,p_team_id:removeTeamTarget});
      if(error)throw error;
      setRegistrationNotice('Team removed from this competition. Master team and player records were preserved.');
      if(selectedTeam===removeTeamTarget){setSelectedTeam('');setSelectedPlayers([]);}
      setRemoveTeamTarget(null);await reloadRegistrations();
    }catch(e){setRemoveTeamTarget(null);setRulesError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  function describeBulkImportError(error:unknown):{reason:string;details:string;resolution:string;code:string}{
    const e=error as {message?:string;details?:string;hint?:string;code?:string}|null;
    const message=e?.message|| (error instanceof Error?error.message:'Unexpected error during roster import.');
    const details=e?.details||'';
    const hint=e?.hint||'';
    const code=e?.code||'';
    const combined=[message,details,hint,code].join(' ');
    if(/PGRST202|42883|could not find the function|function .* does not exist|schema cache/i.test(combined))return {reason:'The bulk roster import database function is unavailable.',details:message,resolution:'Apply migration 0017_competition_bulk_create.sql to the connected Supabase project. Then refresh the page and retry.',code};
    if(/42501|permission denied|not authorized|row.level security|policy/i.test(combined))return {reason:'Your account does not have permission to import this roster.',details:message,resolution:'Confirm you are an organization Owner or Admin, and verify the database function grants and organization access.',code};
    if(/CSV row|CSV line|CSV must|invalid team|invalid player|duplicate|already assigned|exceeds competition/i.test(combined))return {reason:message,details:details||'The CSV failed a roster validation check.',resolution:'Correct the indicated row or competition settings and retry. No records should be committed when the database transaction fails.',code};
    if(/23502|23503|23505|23514|constraint|null value|foreign key/i.test(combined))return {reason:'The database rejected a team, player, or competition record.',details:message+(details?' — '+details:''),resolution:'Check the database constraint and confirm migrations 0017 and 0018 are deployed. Share the error code with the administrator.',code};
    if(/fetch|network|timeout|Failed to fetch/i.test(combined))return {reason:'Could not reach the database service.',details:message,resolution:'Check your connection and Supabase service availability, then retry.',code};
    return {reason:message,details:details||hint||'The database did not provide additional diagnostic details.',resolution:'Verify migrations 0017 and 0018, your organization permissions, and the Supabase function logs. Copy the diagnostic details for investigation.',code};
  }
  const [importFailure,setImportFailure]=useState<{reason:string;details:string;resolution:string;code:string}|null>(null);
  function parseBulkCsvLine(line:string){const fields:string[]=[];let field='';let quoted=false;for(let i=0;i<line.length;i++){const char=line[i];if(char==='"'){if(quoted&&line[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(char===','&&!quoted){fields.push(field.trim());field='';}else field+=char;}if(quoted)throw new Error('CSV contains an unmatched quote.');fields.push(field.trim());return fields;}
  async function loadBulkCsv(file:File){
    setCsvFileName(file.name);setRulesError('');setImportFailure(null);
    try{
      const lines=(await file.text()).replace(/^\uFEFF/,'').trim().split(/\r?\n/).filter(line=>line.trim());
      const parsed=lines.map((line,index)=>{try{return parseBulkCsvLine(line);}catch{throw new Error(`CSV line ${index+1}: invalid quoting.`);}});
      const header=['team_name','team_code','player_name','jersey_number','position'];
      if(parsed[0]?.map(value=>value.toLowerCase()).join(',')!==header.join(','))throw new Error(`CSV header must be: ${header.join(',')}`);
      const rows=parsed.slice(1).map((row,index)=>{if(row.length!==5)throw new Error(`CSV line ${index+2}: expected five columns.`);return {team_name:row[0],team_code:row[1].trim().toUpperCase(),player_name:row[2],jersey_number:row[3],position:row[4].toUpperCase()};}).filter(row=>Object.values(row).some(value=>value.trim()));
      setBulkRows(rows.length?rows:[{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}]);
    }catch(error){setBulkRows([{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}]);setRulesError(error instanceof Error?error.message:'Unable to read the selected CSV file.');}
  }
  async function bulkRegister(){
    if(!activeCompetition)return;
    setBulkBusy(true);setRulesError('');setImportFailure(null);setImportSuccess(null);setRulesNotice('');
    try{
      const rows=bulkRows.filter(row=>Object.values(row).some(value=>value.trim()));
      if(!rows.length)throw new Error('Add or upload at least one player row before importing.');
      if(rows.length>2000)throw new Error('Import a maximum of 2,000 rows at a time.');
      const usedJerseys=new Set<string>();const usedPlayers=new Set<string>();
      const payload=rows.map((row,index)=>{
        const line=index+1;const team_name=row.team_name.trim();const team_code=row.team_code.trim().toUpperCase();const player_name=row.player_name.trim();const jersey=row.jersey_number.trim();const position=row.position.trim().toUpperCase();
        if(!team_name||!team_code||!player_name||!jersey||!position)throw new Error(`CSV row ${line}: all five fields are required.`);
        if(!/^[A-Z0-9_-]{1,10}$/.test(team_code))throw new Error(`CSV row ${line}: team code must be 1–10 letters, numbers, hyphens, or underscores.`);
        if(!/^(0|[1-9][0-9]?)$/.test(jersey))throw new Error(`CSV row ${line}: jersey number must be 0–99.`);
        if(!['PG','SG','SF','PF','C'].includes(position))throw new Error(`CSV row ${line}: position must be PG, SG, SF, PF, or C.`);
        const jerseyKey=`${team_code}|${jersey}`;const playerKey=`${team_code}|${player_name.toLowerCase()}`;
        if(usedJerseys.has(jerseyKey))throw new Error(`CSV row ${line}: jersey #${jersey} is duplicated for ${team_name}.`);
        if(usedPlayers.has(playerKey))throw new Error(`CSV row ${line}: player ${player_name} appears twice for ${team_name}.`);
        usedJerseys.add(jerseyKey);usedPlayers.add(playerKey);
        return {team_name,team_code,player_name,jersey_number:Number(jersey),position};
      });
      const workspace=await getWorkspace();
      const codeNames=new Map<string,string>();const nameCodes=new Map<string,string>();for(const row of payload){const oldName=codeNames.get(row.team_code);if(oldName&&oldName.toLowerCase()!==row.team_name.toLowerCase())throw new Error(`Team code ${row.team_code} is used for more than one team name.`);const oldCode=nameCodes.get(row.team_name.toLowerCase());if(oldCode&&oldCode!==row.team_code)throw new Error(`Team ${row.team_name} has more than one team code.`);codeNames.set(row.team_code,row.team_name);nameCodes.set(row.team_name.toLowerCase(),row.team_code);}
      const teamsToSave=[...new Map<string,{name:string;code:string}>(payload.map(row=>[row.team_code,{name:row.team_name,code:row.team_code}] as const)).values()];
      for(const team of teamsToSave){
        const {data:byCode,error:lookupError}=await supabase.from('teams').select('id,name,code').eq('organization_id',workspace.id).eq('code',team.code).maybeSingle();
        if(lookupError)throw lookupError;
        if(byCode){if(byCode.name.toLowerCase()!==team.name.toLowerCase())throw new Error(`Team code ${team.code} is already assigned to ${byCode.name}.`);continue;}
        const {data:byName,error:nameError}=await supabase.from('teams').select('id,code').eq('organization_id',workspace.id).ilike('name',team.name).maybeSingle();if(nameError)throw nameError;
        if(byName){const {error:updateError}=await supabase.from('teams').update({code:team.code}).eq('id',byName.id).eq('organization_id',workspace.id);if(updateError)throw updateError;}else{const {error:insertError}=await supabase.from('teams').insert({organization_id:workspace.id,name:team.name,code:team.code,active:true});if(insertError)throw insertError;}
      }
      const {data,error}=await supabase.rpc('bulk_import_competition_roster',{p_competition_id:activeCompetition.id,p_rows:payload});
      if(error)throw error;
      await Promise.all([reloadRegistrations(),teamsData.reload(),playersData.reload()]);
      const result=data as {teams_created?:number;players_created?:number;assignments?:number}|null;
      setImportSuccess({assignments:result?.assignments??rows.length,teamsCreated:result?.teams_created??0,playersCreated:result?.players_created??0});
      setBulkRows([{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}]);setCsvFileName('');
    }catch(e){setImportFailure(describeBulkImportError(e));}
    finally{setBulkBusy(false);}
  }
  async function applyScheduleToGames(competitionId=activeCompetition?.id){
    if(!competitionId||!rules||!activeCompetition)throw new Error('Competition schedule rules are unavailable.');
    const check=assessSchedule(rules,activeCompetition.format,registeredTeams.length,groupCount,qualifiersPerGroup,groupSizes);if(!check.ok)throw new Error(check.message);
    const {data:fixtures,error:fixtureError}=await supabase.from('competition_matches').select('game_id,home_team_id,away_team_id,round_no,slot_no').eq('competition_id',competitionId).order('round_no').order('slot_no');
    if(fixtureError)throw fixtureError;
    const plan=buildGameSchedule(fixtures??[],rules);if(!plan.length)throw new Error('No assigned matchups are ready to schedule. Confirm the competition generated fixtures with teams.');
    const {data,error}=await supabase.rpc('apply_competition_game_schedule',{p_competition_id:competitionId,p_schedule:plan});if(error)throw error;
    return Number(data??plan.length);
  }
  async function scheduleGamesNow(){setBusy(true);setRulesError('');try{const count=await applyScheduleToGames();await reloadRegistrations();setRulesNotice(`${count} game dates assigned from the saved schedule rules.`);}catch(error){setRulesError(error instanceof Error?error.message:'Unable to apply the saved game schedule.');}finally{setBusy(false);}}
  async function changeGameVenue(gameId:string,venueId:string){
    if(!activeCompetition||!venuesData.rows.some(venue=>venue.id===venueId))return;
    const venue=venuesData.rows.find(item=>item.id===venueId)!;
    setVenueSavingGameId(gameId);setRulesError('');
    try{
      const {data,error}=await supabase.from('games').update({venue_id:venueId}).eq('id',gameId).eq('competition_id',activeCompetition.id).in('status',['DRAFT','SCHEDULED']).select('id').maybeSingle();
      if(error)throw error;
      if(!data)throw new Error('Only draft or scheduled games can have their court changed. Refresh the game list and try again.');
      setFixtureGames(rows=>rows.map(game=>game.id===gameId?{...game,venue_id:venueId,venue:{id:venue.id,name:venue.name}}:game));
      setRulesNotice(`Court updated for ${venue.name}.`);
    }catch(error){setRulesError(detailedError(error,'Unable to update this game’s court.'));}
    finally{setVenueSavingGameId(null);}
  }
  async function startCompetition(){
    if(!activeCompetition)return;
    const scheduleCheck=rules?assessSchedule(rules,activeCompetition.format,registeredTeams.length,groupCount,qualifiersPerGroup,groupSizes):{ok:false,message:'Load the competition rules before starting.'};if(!scheduleCheck.ok){setRulesError(scheduleCheck.message);return;}
    setStartConfirmation(false);setBusy(true);setRulesError('');setRulesNotice('');let competitionStarted=false;
    try{
      const competitionId=activeCompetition.id;
      if(activeCompetition.format==='GROUP_BRACKET'){
        const {error:assignmentError}=await supabase.rpc('auto_assign_competition_groups',{p_competition_id:competitionId,p_group_count:groupCount,p_qualifiers_per_group:qualifiersPerGroup});
        if(assignmentError)throw assignmentError;
      }
      const {data,error}=await supabase.rpc('start_sports_competition',{p_competition_id:competitionId});if(error)throw error;competitionStarted=true;
      await Promise.all([competitionsData.reload(true),reloadRegistrations()]);
      if(activeCompetition.format!=='GROUP_BRACKET'){const {error:randomizeError}=await supabase.rpc('randomize_competition_fixtures',{p_competition_id:competitionId});if(randomizeError)throw randomizeError;await Promise.all([competitionsData.reload(true),reloadRegistrations()]);}
      const scheduled=await applyScheduleToGames(competitionId);await Promise.all([competitionsData.reload(true),reloadRegistrations()]);
      setRegistrationTab('Fixtures & bracket');setFixtureView(activeCompetition.format==='SINGLE_ELIMINATION'||activeCompetition.format==='GROUP_BRACKET'?'Bracket':'Match list');
      setRulesNotice(activeCompetition.format==='GROUP_BRACKET'?'Competition started; teams were randomly assigned to balanced groups, '+data+' group-stage games generated, and '+scheduled+' dates assigned. Knockout qualifiers advance from group standings.':'Competition started; '+data+' games generated and '+scheduled+' match dates assigned.');
    }catch(e){if(competitionStarted){await Promise.all([competitionsData.reload(true),reloadRegistrations()]);setRegistrationTab('Fixtures & bracket');setFixtureView(activeCompetition.format==='SINGLE_ELIMINATION'?'Bracket':'Match list');}setRulesError(detailedError(e,'Unable to start competition.'));}
    finally{setBusy(false);}
  }
  const bracketCountInvalid=!!activeCompetition && activeCompetition.format==='SINGLE_ELIMINATION' && (registeredTeams.length<2 || (registeredTeams.length & (registeredTeams.length-1))!==0);
  const bracketTargetLow=registeredTeams.length>=2 ? 2**Math.floor(Math.log2(registeredTeams.length)) : 2;
  const bracketTargetHigh=registeredTeams.length>=2 ? 2**Math.ceil(Math.log2(registeredTeams.length)) : 2;
  const bracketCountMessage=bracketCountInvalid ? `Registered: ${registeredTeams.length}. This single-elimination scheduler does not support byes. ${bracketTargetLow===bracketTargetHigh?`Register ${bracketTargetHigh} teams.`:`Use ${bracketTargetLow} teams (remove ${registeredTeams.length-bracketTargetLow}) or ${bracketTargetHigh} teams (add ${bracketTargetHigh-registeredTeams.length}).`} Team registrations can be changed while APPROVED; approved rules cannot be edited.` : '';
  const teamLimitInvalid=!!activeCompetition&&(registeredTeams.length<activeCompetition.min_teams||registeredTeams.length>activeCompetition.max_teams);
  const storedGroupAssignmentCount=Object.keys(groupAssignments).filter(teamId=>registeredTeams.some(row=>row.team_id===teamId)).length;
  const hasStartedGroups=!!activeCompetition&&['ACTIVE','COMPLETED'].includes(activeCompetition.status)&&storedGroupAssignmentCount===registeredTeams.length;
  const groupSizes=Array.from({length:groupCount},(_,index)=>hasStartedGroups?registeredTeams.filter(row=>groupAssignments[row.team_id]===index+1).length:Math.floor(registeredTeams.length/groupCount)+(index<registeredTeams.length%groupCount?1:0));
  const groupQualifierTotal=groupCount*qualifiersPerGroup;
  const groupBracketInvalid=!!activeCompetition&&activeCompetition.format==='GROUP_BRACKET'&&(!Number.isInteger(groupCount)||groupCount<2||groupCount>16||![1,2].includes(qualifiersPerGroup)||registeredTeams.length<groupCount*Math.max(2,qualifiersPerGroup)||(groupQualifierTotal&(groupQualifierTotal-1))!==0);
  const knockoutMatches=activeCompetition?.format==='GROUP_BRACKET'?matches.filter(match=>match.stage_code==='KNOCKOUT'):matches;
  const groupStageMatches=activeCompetition?.format==='GROUP_BRACKET'?matches.filter(match=>match.stage_code==='GROUP'):[];
  const bracketMatches=activeCompetition?.format==='GROUP_BRACKET'?matches:knockoutMatches;
  const bracketRounds=Array.from(new Set(bracketMatches.map(match=>match.round_no))).sort((a,b)=>a-b);
  const bracketLastRound=bracketRounds[bracketRounds.length-1]??0;
  const groupStandings=Array.from({length:activeCompetition?.format==='GROUP_BRACKET'?groupCount:0},(_,index)=>{
    const groupNo=index+1;
    const rows=registeredTeams.filter(team=>groupAssignments[team.team_id]===groupNo).map(team=>({teamId:team.team_id,name:teamsData.rows.find(row=>row.id===team.team_id)?.name??'Unknown team',wins:0,losses:0,pointsFor:0,pointsAgainst:0}));
    for(const match of groupStageMatches.filter(item=>item.group_no===groupNo)){
      const game=fixtureGames.find(item=>item.id===match.game_id);if(!game||game.status!=='FINAL')continue;
      const home=rows.find(row=>row.teamId===match.home_team_id);const away=rows.find(row=>row.teamId===match.away_team_id);if(!home||!away)continue;
      home.pointsFor+=game.home_score;home.pointsAgainst+=game.away_score;away.pointsFor+=game.away_score;away.pointsAgainst+=game.home_score;
      if(game.home_score>game.away_score){home.wins++;away.losses++;}else if(game.away_score>game.home_score){away.wins++;home.losses++;}
    }
    rows.sort((a,b)=>b.wins-a.wins||(b.pointsFor-b.pointsAgainst)-(a.pointsFor-a.pointsAgainst)||b.pointsFor-a.pointsFor||a.name.localeCompare(b.name));
    const fixtures=groupStageMatches.filter(match=>match.group_no===groupNo);
    const complete=fixtures.length>0&&fixtures.every(match=>{const game=fixtureGames.find(item=>item.id===match.game_id);return !!game&&game.status==='FINAL'&&game.home_score!==game.away_score;});
    return {groupNo,rows,complete};
  });
  const startScheduleCheck=activeCompetition&&rules?assessSchedule(rules,activeCompetition.format,registeredTeams.length,groupCount,qualifiersPerGroup,groupSizes):null;
  const startOwnerOnly=competitionsData.workspace?.role!=='OWNER';
  const startBlockedReasons=[...(teamLimitInvalid&&activeCompetition?[`Team count must be between ${activeCompetition.min_teams} and ${activeCompetition.max_teams}.`]:[]),...(bracketCountInvalid?[bracketCountMessage]:[]),...(groupBracketInvalid?['Choose valid group and qualifier rules, register enough teams to fill every group, and make sure the qualifier total is a power of two.']:[]),...(startScheduleCheck&&!startScheduleCheck.ok?[startScheduleCheck.message]:[]),...(startOwnerOnly?['Only the organization OWNER can start this competition.']:[])];
  const total=competitionsData.rows.length;
  const draftCount=competitionsData.rows.filter(row=>row.status==='DRAFT').length;
  const reviewCount=competitionsData.rows.filter(row=>row.status==='PENDING_REVIEW').length;
  const approvedCount=competitionsData.rows.filter(row=>row.status==='APPROVED').length;
  const listing=(rows:CompetitionRow[])=><div className="table-wrap"><table><thead><tr><th>COMPETITION</th><th>LEAGUE</th><th>SEASON</th><th>FORMAT</th><th>STATUS</th><th>RULES</th></tr></thead><tbody>{rows.map(item=><tr key={item.id}><td><button className="text-link" onClick={()=>openCompetition(item.id)}><b>{item.name}</b> <ArrowRight size={13}/></button></td><td>{leagueName(item.league_id)}</td><td>{item.seasons?.name??'—'}</td><td>{item.format.replaceAll('_',' ')}</td><td><Pill tone={item.status==='APPROVED'?'soft-green':item.status==='PENDING_REVIEW'?'soft-orange':'neutral'}>{item.status.replaceAll('_',' ')}</Pill></td><td><Button onClick={()=>openCompetition(item.id)}>View rules</Button></td></tr>)}</tbody></table>{rows.length===0&&<div className="empty-state">No competitions found. Create a competition to begin.</div>}</div>;
  const pageTitle = tab === 'Competition list' && detailOpen
    ? creatingCompetition ? 'Create competition' : activeCompetition?.name ?? 'Loading competition'
    : 'Competition';
  return <><style>{`.field-invalid{border-color:#dc2626!important;box-shadow:0 0 0 3px rgba(220,38,38,.14)!important}label:has(.field-invalid){color:#b91c1c}`}</style><PageTitle eyebrow="COMPETITION MANAGEMENT" title={pageTitle} subtitle="Review competitions, inspect applied basketball rules, and lock approved competitions." action={<Button variant="primary" onClick={startNew}><Plus size={15}/> Create competition</Button>}/>
    <div className="tab-row">{(['Dashboard','Rules setup','Competition list'] as const).map(value=><button key={value} className={tab===value?'selected':''} onClick={()=>{setTab(value);setDetailOpen(false);}}>{value}{value==='Competition list'&&<span>{total}</span>}</button>)}</div>
    <DataState loading={competitionsData.loading||seasonsData.loading||leaguesData.loading||venuesData.loading} error={competitionsData.error||seasonsData.error||leaguesData.error||venuesData.error} onRetry={() => {void competitionsData.reload();void seasonsData.reload();void leaguesData.reload();void venuesData.reload();}}/>
    {tab==='Dashboard'&&<><div className="metrics-grid"><Metric label="TOTAL COMPETITIONS" value={String(total)} note="Current organization" icon={Trophy}/><Metric label="DRAFT" value={String(draftCount)} note="Editable" icon={Clock3} tone="blue"/><Metric label="PENDING REVIEW" value={String(reviewCount)} note="Awaiting owner approval" icon={ShieldCheck} tone="orange"/><Metric label="APPROVED" value={String(approvedCount)} note="Rules locked" icon={CheckCircle2} tone="green"/></div><Panel title="Recent competitions" action={<button className="text-link" onClick={()=>setTab('Competition list')}>View all <ArrowRight size={14}/></button>}>{listing(competitionsData.rows.slice(0,5))}</Panel></>}
    {tab==='Rules setup'&&<><div className="callout" style={{margin:'12px 0 16px'}}>Prerequisite: create and save a reusable rules profile here before creating a competition. A profile includes competition format, game format, group count and qualifiers per group for group brackets, and manually entered basketball rules. After saving, open Competition list and click Create competition.</div><RuleProfiles onProfileSaved={()=>setRuleProfileReloadKey(value=>value+1)}/></>}
    {tab==='Competition list'&&!detailOpen&&<Panel title="Competitions in your organization">{listing(competitionsData.rows)}</Panel>}
    {tab==='Competition list'&&detailOpen&&<><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:18,flexWrap:'wrap',padding:'16px 18px',margin:'8px 0 14px',background:'#fff',border:'1px solid #dbe3ee',borderRadius:12}}>
      <div style={{display:'flex',alignItems:'center',gap:16,flexWrap:'wrap'}}><Button onClick={()=>{setDetailOpen(false);setCreatingCompetition(false);}}><ArrowRight size={14}/> Back to list</Button><div><div className="muted tiny" style={{fontWeight:700,letterSpacing:'.07em',textTransform:'uppercase',marginBottom:5}}>Competition status</div><div style={{display:'flex',alignItems:'center',gap:9}}><Pill tone={['APPROVED','ACTIVE','COMPLETED'].includes(activeCompetition?.status??'')?'soft-green':activeCompetition?.status==='PENDING_REVIEW'?'soft-orange':'neutral'}>{creatingCompetition?'NEW · DRAFT':activeCompetition?.status?.replaceAll('_',' ')??'Loading'}</Pill><span className="muted tiny">{activeCompetition?.status==='APPROVED'?'Approved · rules locked':activeCompetition?.status==='PENDING_REVIEW'?'Awaiting owner review':'Save details, then submit for review'}</span></div></div></div>
      <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',justifyContent:'flex-end'}}><span className="muted tiny" style={{fontWeight:700,textTransform:'uppercase',letterSpacing:'.06em',marginRight:4}}>Actions</span>{registrationTab==='Competition details'&&(!isReadOnly||creatingCompetition)&&<Button variant="primary" onClick={()=>void saveRuleSet()} disabled={busy}><Check size={15}/>{busy?'Saving…':'Save rules'}</Button>}{activeCompetition?.status==='DRAFT'&&<Button disabled={busy} onClick={()=>void transition('PENDING_REVIEW')}><ShieldCheck size={15}/>{busy?'Updating…':'Submit for review'}</Button>}{activeCompetition?.status==='PENDING_REVIEW'&&competitionsData.workspace?.role==='OWNER'&&<><Button disabled={busy} onClick={()=>{setReviewRejectReason('');setReviewRejectOpen(true);}}><X size={15}/>Disapprove</Button><Button variant="primary" disabled={busy} onClick={()=>void transition('APPROVED')}><Check size={15}/>{busy?'Updating…':'Approve & lock'}</Button></>}</div>
    </div>
    {activeCompetition&&<div className="tab-row">{(['Competition details','Registration','Fixtures & bracket','Games'] as const).map(value=><button key={value} className={registrationTab===value?'selected':''} onClick={()=>{setRegistrationTab(value);if(value==='Games')setCompetitionGamesTab('Summary');}}>{(value==='Competition details'&&['APPROVED','ACTIVE','COMPLETED'].includes(activeCompetition.status))||(value==='Registration'&&['ACTIVE','COMPLETED'].includes(activeCompetition.status))?<><Lock size={13} aria-label="Locked"/> {value}</>:value}{value==='Games'&&<span>{fixtureGames.length}</span>}</button>)}</div>}
    {isReadOnly&&registrationTab==='Competition details'&&<div className="callout" style={{display:'flex',alignItems:'center',gap:8}}><Lock size={15}/>{activeCompetition?.status==='APPROVED'?'Approved competition: rules are locked; registration is open until the competition starts.':activeCompetition?.status==='ACTIVE'?'Competition started: details, rules, and registration are locked.':activeCompetition?.status==='COMPLETED'?'Competition completed: details, rules, and registration remain locked.':'Pending owner review: details and applied rules are read-only.'}</div>}
    {saved&&registrationTab==='Competition details'&&<div className="success-banner"><CheckCircle2 size={17}/> Competition and rules saved to your organization database.</div>}

    
    <style>{`.sr-error-overlay{position:fixed;inset:0;background:rgba(12,19,35,.70);z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(3px)}.sr-error-dialog{width:min(100%,590px);max-height:85vh;overflow:auto;background:#fff;color:#172033;border:1px solid #fecaca;border-top:6px solid #dc2626;border-radius:16px;box-shadow:0 25px 85px rgba(0,0,0,.38);padding:24px}.sr-error-dialog-head{display:flex;justify-content:space-between;align-items:center;gap:14px}.sr-error-dialog-head button{border:0;background:transparent;cursor:pointer;color:#64748b}.sr-error-heading{display:flex;align-items:center;gap:12px;color:#991b1b;font-size:19px}.sr-error-symbol{width:38px;height:38px;display:grid;place-items:center;border-radius:50%;background:#fee2e2;color:#b91c1c;font-size:24px;font-weight:800}.sr-error-reason{margin-top:18px;font-weight:650;line-height:1.55;overflow-wrap:anywhere}.sr-error-label{font-size:11px;font-weight:800;letter-spacing:.07em;color:#7f1d1d;margin:16px 0 5px}.sr-error-detail{white-space:pre-wrap;overflow-wrap:anywhere;background:#fff7f7;border:1px solid #fecaca;border-radius:9px;padding:12px;font-size:13px;line-height:1.55}.sr-error-next{background:#f8fafc;border-radius:9px;padding:12px;line-height:1.55;font-size:13px}.sr-error-dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px;flex-wrap:wrap}.sr-error-code{font-size:12px;color:#64748b;margin-top:8px}`}</style>
    {startConfirmation&&activeCompetition&&<div className="sr-error-overlay" role="presentation" onClick={()=>setStartConfirmation(false)}><div className="sr-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="start-confirm-title" style={{borderTopColor:'#f97316'}} onClick={e=>e.stopPropagation()}><div className="sr-error-heading" style={{color:'#9a3412'}}><AlertTriangle size={25}/><strong id="start-confirm-title">Start this competition?</strong></div><p className="sr-error-reason">{activeCompetition.name}</p><p>This will lock registration, generate the official {activeCompetition.format==='GROUP_BRACKET'?'group-stage games and an empty knockout bracket':activeCompetition.format.replaceAll('_',' ').toLowerCase()+' schedule'}, and change the competition to ACTIVE. Group qualifiers advance when every group game is final.</p><p><strong>{registeredTeams.length} registered teams</strong> · {registeredPlayers.length} assigned players</p><div className="sr-error-dialog-actions"><Button onClick={()=>setStartConfirmation(false)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={()=>void startCompetition()}>Confirm & start competition</Button></div></div></div>}
    {reviewRejectOpen&&activeCompetition&&<div className="sr-error-overlay" role="presentation" onClick={()=>{if(!busy)setReviewRejectOpen(false);}}><div className="sr-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="review-reject-title" style={{borderTopColor:'#dc2626'}} onClick={e=>e.stopPropagation()}><div className="sr-error-heading"><span className="sr-error-symbol">!</span><strong id="review-reject-title">Disapprove competition?</strong></div><p className="sr-error-reason">{activeCompetition.name} will return to Draft so the organizer can make changes and resubmit it.</p><label style={{display:'grid',gap:7,marginTop:16}}>Review note <textarea rows={3} maxLength={1000} value={reviewRejectReason} onChange={e=>setReviewRejectReason(e.target.value)} placeholder="Optional: explain what needs to change"/></label><div className="sr-error-dialog-actions"><Button onClick={()=>setReviewRejectOpen(false)} disabled={busy}>Cancel</Button><Button variant="primary" onClick={()=>void disapproveCompetition()} disabled={busy}>{busy?'Saving…':'Disapprove & return to Draft'}</Button></div></div></div>}
    {rulesNotice&&<div className="sr-error-overlay" role="presentation" onClick={()=>setRulesNotice('')}><div className="sr-error-dialog" role="dialog" aria-modal="true" aria-labelledby="competition-success-title" style={{borderTopColor:'#16a34a',borderColor:'#bbf7d0'}} onClick={e=>e.stopPropagation()}><div className="sr-error-heading" style={{color:'#166534'}}><CheckCircle2 size={28}/><strong id="competition-success-title">Action successful</strong></div><p className="sr-error-reason">{rulesNotice}</p><div className="sr-error-dialog-actions"><Button variant="primary" onClick={()=>setRulesNotice('')}>Done</Button></div></div></div>}
    {removeTeamTarget&&<div className="sr-error-overlay" role="presentation" onClick={()=>setRemoveTeamTarget(null)}><div className="sr-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sr-remove-title" onClick={e=>e.stopPropagation()}><div className="sr-error-heading"><span className="sr-error-symbol">!</span><strong id="sr-remove-title">Remove team from competition?</strong></div><p className="sr-error-reason">{teamsData.rows.find(t=>t.id===removeTeamTarget)?.name??'Selected team'}</p><p>This will remove the team and its {registeredPlayers.filter(p=>p.team_id===removeTeamTarget).length} player assignment(s) from this competition. Master Team and Player records will not be deleted.</p><div className="sr-error-dialog-actions"><Button onClick={()=>setRemoveTeamTarget(null)} disabled={busy}>Cancel</Button><Button variant="primary" disabled={busy} onClick={()=>void removeRegisteredTeam()}>{busy?'Removing…':'Confirm remove'}</Button></div></div></div>}
    {registrationNotice&&<div className="sr-error-overlay" role="presentation" onClick={()=>setRegistrationNotice('')}><div role="dialog" aria-modal="true" className="sr-error-dialog" style={{borderTopColor:'#16a34a',borderColor:'#bbf7d0'}} onClick={e=>e.stopPropagation()}><div className="sr-error-heading" style={{color:'#166534'}}><CheckCircle2 size={26}/> <strong>Action successful</strong></div><p>{registrationNotice}</p><div className="sr-error-dialog-actions"><Button variant="primary" onClick={()=>setRegistrationNotice('')}>Done</Button></div></div></div>}
    {importSuccess && <div className="sr-error-overlay" role="presentation" onClick={()=>setImportSuccess(null)}>
      <div role="dialog" aria-modal="true" aria-labelledby="sr-success-title" onClick={event=>event.stopPropagation()} style={{width:'min(100%,520px)',background:'#fff',border:'1px solid #bbf7d0',borderTop:'6px solid #16a34a',borderRadius:16,boxShadow:'0 25px 85px rgba(0,0,0,.38)',padding:24,color:'#14532d'}}>
        <div className="sr-error-dialog-head"><div className="sr-error-heading" style={{color:'#166534'}}><span className="sr-error-symbol" style={{background:'#dcfce7',color:'#15803d'}}>✓</span><strong id="sr-success-title">Bulk import successful</strong></div><button type="button" aria-label="Close success popup" onClick={()=>setImportSuccess(null)}><X size={20}/></button></div>
        <p style={{color:'#334155',marginTop:18}}>The competition roster was imported successfully.</p>
        <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10,marginTop:18}}>
          {([{label:'Assignments',value:importSuccess.assignments},{label:'Teams created',value:importSuccess.teamsCreated},{label:'Players created',value:importSuccess.playersCreated}]).map(item=><div key={item.label} style={{background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:10,padding:12,textAlign:'center'}}><strong style={{fontSize:25,display:'block'}}>{item.value}</strong><small style={{color:'#166534'}}>{item.label}</small></div>)}
        </div>
        <p style={{fontSize:12,color:'#64748b',marginTop:14}}>Existing matching records are reused; created counts may be zero on repeat imports.</p>
        <div className="sr-error-dialog-actions"><Button variant="primary" onClick={()=>setImportSuccess(null)}>Done</Button></div>
      </div>
    </div>}
    {(rulesError||importFailure) && <div className="sr-error-overlay" role="presentation" onClick={()=>{setRulesError('');setImportFailure(null);}}>
      <div className="sr-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sr-error-title" aria-describedby="sr-error-message" onClick={event=>event.stopPropagation()}>
        <div className="sr-error-dialog-head"><div className="sr-error-heading"><span className="sr-error-symbol" aria-hidden="true">!</span><strong id="sr-error-title">{importFailure?'Bulk import failed':'Action failed'}</strong></div><button type="button" aria-label="Close error" onClick={()=>{setRulesError('');setImportFailure(null);}}><X size={20}/></button></div>
        <div id="sr-error-message" className="sr-error-reason">{importFailure?.reason||rulesError}</div>
        {importFailure&&<><div className="sr-error-label">TECHNICAL DETAILS</div><div className="sr-error-detail">{importFailure.details}</div>{importFailure.code&&<div className="sr-error-code">Database error code: {importFailure.code}</div>}<div className="sr-error-label">WHAT TO DO NEXT</div><div className="sr-error-next">{importFailure.resolution}</div></>}
        <div className="sr-error-dialog-actions">{importFailure&&<Button onClick={()=>{const content=[importFailure.reason,importFailure.details,importFailure.code,importFailure.resolution].filter(Boolean).join('\n');void navigator.clipboard.writeText(content).catch(()=>{});}}>Copy error details</Button>}<Button variant="primary" onClick={()=>{setRulesError('');setImportFailure(null);}}>Close</Button></div>
      </div>
    </div>}
    <fieldset hidden={registrationTab!=='Competition details'} disabled={isReadOnly} style={{border:0,padding:0,margin:0,minWidth:0}}><div className="form-layout"><div className="form-main">
      <Panel title={creatingCompetition?"Create new competition":"Competition details"}><div className="field-grid">{creatingCompetition&&<div className="span-2 callout">Create a saved profile in Rules setup first, then select it below. The selected profile supplies competition format, game format, bracket series, and basketball rules.</div>}{!leaguesData.loading&&leaguesData.rows.length===0&&<div className="span-2 form-error">No league exists for this organization. Create a league before creating a competition.</div>}<label className="span-2">League *<select id="competition-league" className={invalidFields.includes('competition-league')?'field-invalid':''} value={leagueId} disabled={isReadOnly} onChange={e=>{setLeagueId(e.target.value);setDefaultVenueId(leaguesData.rows.find(row=>row.id===e.target.value)?.default_venue_id??'');clearInvalidField('competition-league');setRulesError('');}} required><option value="">Select a league (required)</option>{leaguesData.rows.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className={invalidFields.includes('competition-default-court')?'field-invalid':''}>Default court *<select id="competition-default-court" value={defaultVenueId} disabled={isReadOnly} onChange={e=>{setDefaultVenueId(e.target.value);clearInvalidField('competition-default-court');setRulesError('');}} required><option value="">Select a court (required)</option>{venuesData.rows.map(venue=><option key={venue.id} value={venue.id}>{venue.name}{venue.address?` · ${venue.address}`:''}</option>)}</select><small className="muted">Prefilled from the selected league. Games use this court unless changed individually.</small></label><label>Competition name<input id="competition-name" className={invalidFields.includes('competition-name')?'field-invalid':''} required value={competitionName} onChange={e=>{setCompetitionName(e.target.value);clearInvalidField('competition-name');}} placeholder="e.g. Community Cup 2026"/></label><label>Season name<input id="season-name" className={invalidFields.includes('season-name')?'field-invalid':''} required value={seasonName} onChange={e=>{setSeasonName(e.target.value);clearInvalidField('season-name');}} placeholder="e.g. 2026 Season"/></label><label className="span-2">Rules profile *<select id="rule-profile" className={invalidFields.includes('rule-profile')?'field-invalid':''} value={selectedRuleProfileId} disabled={isReadOnly} onChange={event=>{const id=event.target.value;setSelectedRuleProfileId(id);const profile=ruleProfiles.find(item=>item.id===id);if(profile){setRules(normalizeBasketballRules(profile.rule_settings));setTournamentRules(normalizeTournamentRuleSettings(profile.rule_settings));setCompetitionFormat(profile.competition_format);setGameFormat(profile.game_format);setGroupCount(profile.rule_settings.groupCount??2);setQualifiersPerGroup(profile.rule_settings.qualifiersPerGroup??2);}setSaved(false);clearInvalidField('rule-profile');}}><option value="">Select a saved rules profile</option>{ruleProfiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</select><small className="muted">Create or manually edit profiles in the Rules setup tab first. A profile can be reused by multiple competitions.</small></label><label>Competition format<input readOnly value={competitionFormat.replaceAll('_',' ')}/></label><label>Game format<input readOnly value={gameFormat==='BASKETBALL_5V5'?'Basketball · 5 on 5':gameFormat}/></label>{competitionFormat==='GROUP_BRACKET'&&<><label>Number of groups<input id="group-count" className={invalidFields.includes('group-count')?'field-invalid':''} type="number" min="2" max="16" step="1" value={groupCount} onChange={event=>{setGroupCount(Number(event.target.value));setSaved(false);clearInvalidField('group-count');}}/></label><label>Qualifiers per group<select id="qualifiers-per-group" className={invalidFields.includes('qualifiers-per-group')?'field-invalid':''} value={qualifiersPerGroup} onChange={event=>{setQualifiersPerGroup(Number(event.target.value));setSaved(false);clearInvalidField('qualifiers-per-group');}}><option value={1}>Top 1</option><option value={2}>Top 2</option></select></label><div className="span-2 callout">At competition start, registered teams are shuffled and distributed as evenly as possible. The selected top place(s) in each group advance by the saved tie-break order. Qualifier total must make a power-of-two knockout bracket.</div></>}<label>Minimum teams<input id="min-teams" className={invalidFields.includes('min-teams')?'field-invalid':''} type="number" min={2} max={128} value={minTeams} onChange={e=>{setMinTeams(Number(e.target.value));clearInvalidField('min-teams');clearInvalidField('max-teams');}}/></label><label>Maximum teams<input id="max-teams" className={invalidFields.includes('max-teams')?'field-invalid':''} type="number" min={2} max={128} value={maxTeams} onChange={e=>{setMaxTeams(Number(e.target.value));clearInvalidField('min-teams');clearInvalidField('max-teams');}}/></label>{competitionFormat==='SINGLE_ELIMINATION'&&<div className="span-2 callout">Bracket rules: minimum and maximum must be even. Without byes, the actual registered team count must be 2, 4, 8, 16, 32, 64 or 128. Invalid counts cannot start the competition.</div>}<label>Saved rule version<input readOnly value={activeCompetition ? `v${activeCompetition.rule_version}` : 'New rule set'}/><small className="muted">Identifies the saved basketball rule revision. It increments when rules change and is used to track the rules applied to this competition.</small></label></div></Panel>
      {!rules&&<div className="empty-state">{defaultLoading?'Loading rule defaults from the database…':<><p>Rule defaults unavailable. {rulesError||'Try again.'}</p><Button onClick={()=>setDefaultsRetry(value=>value+1)}>Retry loading defaults</Button></>}</div>}
      {rules&&<><Panel title="Game format"><div className="field-grid"><label>Format<input value="5 on 5 basketball" readOnly/></label>{numberField('periodLengthMinutes','Quarter length (minutes)')}{numberField('overtimeMinutes','Overtime length (minutes)')}</div></Panel>
      
      <Panel title="Game schedule"><div className="field-grid"><label>Game days<select value={rules.scheduleDays} onChange={e=>{setRules(current=>current?{...current,scheduleDays:e.target.value as BasketballRules['scheduleDays']}:current);setSaved(false);}}><option value="WEEKENDS_ONLY">Weekends only</option><option value="WEEKDAYS_ONLY">Weekdays only</option><option value="MIXED">Weekdays and weekends</option></select></label><label>Frequency<select value={rules.scheduleFrequency} onChange={e=>{setRules(current=>current?{...current,scheduleFrequency:e.target.value as BasketballRules['scheduleFrequency']}:current);setSaved(false);}}><option value="DAILY">Daily · each eligible day</option><option value="EVERY_OTHER_DAY">Every other eligible day</option><option value="EVERY_THIRD_DAY">Every third eligible day</option></select></label><label>Target start date<input id="schedule-start-date" className={invalidFields.includes('schedule-start-date')?'field-invalid':''} type="date" required value={rules.scheduleStartDate} onChange={e=>{setRules(current=>current?{...current,scheduleStartDate:e.target.value}:current);clearInvalidField('schedule-start-date');setSaved(false);}}/></label><label>Target end date<input id="schedule-end-date" className={invalidFields.includes('schedule-end-date')?'field-invalid':''} type="date" required value={rules.scheduleEndDate} min={rules.scheduleStartDate||undefined} onChange={e=>{setRules(current=>current?{...current,scheduleEndDate:e.target.value}:current);clearInvalidField('schedule-end-date');setSaved(false);}}/></label><label>Maximum games per day<input id="max-games-per-day" className={invalidFields.includes('max-games-per-day')?'field-invalid':''} type="number" min="1" max="64" value={rules.maxGamesPerDay} onChange={e=>{setRules(current=>current?{...current,maxGamesPerDay:Number(e.target.value)}:current);clearInvalidField('max-games-per-day');setSaved(false);}}/></label><label>First tip-off<input id="first-game-time" className={invalidFields.includes('first-game-time')?'field-invalid':''} type="time" required value={rules.firstGameTime} onChange={e=>{setRules(current=>current?{...current,firstGameTime:e.target.value}:current);clearInvalidField('first-game-time');setSaved(false);}}/></label><label>Estimated game duration (minutes)<input id="estimated-duration" className={invalidFields.includes('estimated-duration')?'field-invalid':''} type="number" min="60" max="300" step="15" value={rules.estimatedGameDurationMinutes} onChange={e=>{setRules(current=>current?{...current,estimatedGameDurationMinutes:Number(e.target.value)}:current);clearInvalidField('estimated-duration');setSaved(false);}}/></label><label>Rest after each game (minutes)<input id="minutes-between-games" className={invalidFields.includes('minutes-between-games')?'field-invalid':''} type="number" min="15" max="360" step="15" value={rules.minutesBetweenGames} onChange={e=>{setRules(current=>current?{...current,minutesBetweenGames:Number(e.target.value)}:current);clearInvalidField('minutes-between-games');setSaved(false);}}/></label></div><div className={assessSchedule(rules,competitionFormat,scheduleTeamCount(competitionFormat,minTeams,maxTeams),groupCount,qualifiersPerGroup).ok?'success-banner':'form-error'} style={{marginTop:14}}>{assessSchedule(rules,competitionFormat,scheduleTeamCount(competitionFormat,minTeams,maxTeams),groupCount,qualifiersPerGroup).message} The preview uses a maximum of {scheduleTeamCount(competitionFormat,minTeams,maxTeams)} teams; actual team count is checked again before start.</div><p className="rule-help">The rest interval starts after the estimated game duration. Example: a 2:00 PM tip-off, 150-minute game, and 30-minute rest schedules the next game at 4:30 PM. A team is scheduled at most once per day.</p></Panel>
      <Panel title="Timeout rules"><div className="field-grid">{numberField('firstHalfTimeouts','Timeouts · first half (Q1–Q2)')}{numberField('secondHalfTimeouts','Timeouts · second half (Q3–Q4)')}{numberField('fourthQuarterTimeoutRestrictionMinutes','Q4 timeout restriction window (minutes)')}{numberField('finalTwoMinuteTimeoutMax','Maximum remaining in Q4 restriction window')}{numberField('timeoutDurationSeconds','Timeout duration (seconds)')}{toggleField('headCoachRequestRequired','Require Head Coach request at scorer’s table')}</div></Panel>
      <Panel title="Fouls and ejections"><div className="field-grid">{numberField('playerFoulLimit','Personal fouls before disqualification')}{numberField('teamFoulPenaltyAt','Team foul penalty starts at foul number')}{numberField('teamFoulFreeThrows','Free throws for each defensive team foul at penalty')}{numberField('technicalFreeThrows','Free throws for a technical foul')}{numberField('ejectionTechnicalLimit','Ejection at technical fouls')}{numberField('ejectionUnsportsmanlikeLimit','Ejection at unsportsmanlike fouls')}{numberField('ejectionMixedTechnicalLimit','Mixed ejection · technical fouls')}{numberField('ejectionMixedUnsportsmanlikeLimit','Mixed ejection · unsportsmanlike fouls')}</div></Panel>
      <Panel title="Overtime and game clock"><div className="field-grid">{numberField('overtimeTimeouts','Timeouts per team · each overtime')}{numberField('clockStopLastMinutes','Clock stops during final minutes')}{toggleField('carryFourthQuarterFoulsToOvertime','Carry Q4 team fouls into first overtime')}{toggleField('runningClockEnabled','Use running time')}{toggleField('clockStopInSecondQuarter','Stop clock in final minutes of Q2')}{toggleField('clockStopInFourthQuarter','Stop clock in final minutes of Q4')}</div><p className="rule-help">These values are saved with the competition and copied into each new game's rule snapshot.</p></Panel></>}
      <Panel title="Standings tie-breakers"><div className="rule-list"><div><span className="drag">1</span><b>Wins</b><Pill tone="neutral">1st</Pill></div><div><span className="drag">2</span><b>Head-to-head result</b><Pill tone="neutral">2nd</Pill></div><div><span className="drag">3</span><b>Point difference</b><Pill tone="neutral">3rd</Pill></div></div><small className="muted">Default tie-break order for this competition.</small></Panel>
    </div><aside className="side-summary"><Panel title="Saved parameters"><div className="version-card"><span className="version-icon"><Sparkles size={17}/></span><b>Basketball · Custom rules</b><Pill tone="soft-blue">{activeCompetition ? `VERSION ${activeCompetition.rule_version}` : 'DATABASE DEFAULTS'}</Pill><small>Shared defaults and personal overrides are stored in Supabase.</small></div><div className="note-box"><CircleHelp size={16}/><span>New competitions use your personal defaults when saved, otherwise the shared database defaults.</span></div><div className="table-actions"><Button onClick={()=>void saveMyDefaults()} disabled={!rules}>Save as my defaults</Button><Button onClick={()=>void restoreSharedDefaults()} disabled={!rules}>Restore shared defaults</Button></div><button className="text-link full-link" onClick={() => { setRulesError(''); setRules(activeCompetition?.rule_settings ?? null); if (!activeCompetition) setDefaultsRetry(value=>value+1); setSaved(false); }}>Reload saved rules <ArrowRight size={14}/></button></Panel></aside></div></fieldset>{activeCompetition&&registrationTab!=='Competition details'&&<section className="sports-registration" style={{marginTop:20,display:'grid',gap:16}}>
        <style>{`.sports-registration .sr-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:20px;min-width:0}.sports-registration .sr-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.sports-registration .sr-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.sports-registration .sr-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.sports-registration .sr-box{border:1px solid #e2e8f0;border-radius:12px;padding:16px;display:grid;gap:10px;min-width:0}.sports-registration .sr-muted{font-size:12px;color:#64748b}.sports-registration .sr-tabs{display:flex;gap:8px;flex-wrap:wrap}.sports-registration .sr-tabs button{display:inline-flex;align-items:center;gap:7px;border:1px solid #e2e8f0;border-radius:9px;padding:9px 13px;background:white;cursor:pointer}.sports-registration .sr-tabs button[aria-selected=true]{border-color:#f97316;background:#fff7ed;color:#c2410c;font-weight:700}.sports-registration .sr-csv{width:100%;min-height:108px;resize:vertical;box-sizing:border-box;font-family:monospace}.sports-registration .sr-roster{width:100%;border-collapse:collapse}.sports-registration .sr-roster td,.sports-registration .sr-roster th{padding:11px;text-align:left;border-bottom:1px solid #e2e8f0}.sports-registration .sr-import-table{min-width:680px}.sports-registration .sr-import-table td,.sports-registration .sr-import-table th{padding:8px}.sports-registration .sr-import-table input,.sports-registration .sr-import-table select{width:100%;min-width:90px;box-sizing:border-box;padding:8px 9px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;font:inherit;font-size:13px}.sports-registration .sr-import-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.sports-registration .sr-compact-action{min-height:30px!important;padding:5px 9px!important;font-size:12px!important}.sports-registration .sr-row-remove{min-height:28px!important;padding:5px 8px!important;font-size:11px!important}.sports-registration .sr-bar{height:9px;background:#e2e8f0;border-radius:20px;overflow:hidden}.sports-registration .sr-bar span{display:block;height:100%;background:#f97316}.sports-registration .sr-button{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid #e2e8f0;background:#fff;border-radius:8px;padding:10px 12px;cursor:pointer}.sports-registration .sr-button:disabled{opacity:.45;cursor:not-allowed}.sports-registration .sr-file{display:block;max-width:100%;font-size:12px}.sports-registration .sr-notice{background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:12px;color:#9a3412;font-size:12px}@media(max-width:800px){.sports-registration .sr-grid,.sports-registration .sr-actions{grid-template-columns:1fr}}`}</style>
        {registrationTab==='Registration'&&<div className="sr-card">
          <div className="sr-head"><div><div className="sr-muted" style={{fontWeight:700,letterSpacing:'.06em',textTransform:'uppercase',color:'#c2410c'}}>Step 1 · Roster import</div><h3 style={{margin:'4px 0 5px'}}>Add teams and players</h3><div className="sr-muted">Upload a CSV or edit roster rows directly. Missing teams and players are created automatically; existing records are reused.</div></div><Pill tone={activeCompetition.status==='APPROVED'?'soft-green':'neutral'}>{activeCompetition.status==='APPROVED'?'READY':'LOCKED'}</Pill></div>
          <div className="sr-import-toolbar" style={{marginTop:16}}>
            <input ref={csvInputRef} aria-label="Choose team and player CSV" type="file" accept=".csv,text/csv" hidden disabled={activeCompetition.status!=='APPROVED'} onChange={e=>{const file=e.target.files?.[0];if(file)void loadBulkCsv(file);e.currentTarget.value='';}}/>
            <Button className="sr-compact-action" disabled={activeCompetition.status!=='APPROVED'} onClick={()=>csvInputRef.current?.click()}><Upload size={14}/>Upload CSV</Button>
            {csvFileName&&<span className="sr-muted" title={csvFileName}>{csvFileName}</span>}
            <span className="sr-muted">Columns: team, code (max 10), player, jersey #, position</span>
            <Button className="sr-compact-action" onClick={()=>{const content='team_name,team_code,player_name,jersey_number,position\nNorth Falcons,NF,Alex Cruz,7,PG\nNorth Falcons,NF,John Reyes,12,SG\n';const blob=new Blob([content],{type:'text/csv'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='competition_registration_template.csv';a.click();URL.revokeObjectURL(url);}}><Download size={14}/>Template</Button>
            <Button className="sr-compact-action" disabled={activeCompetition.status!=='APPROVED'} onClick={()=>setBulkRows(rows=>[...rows,{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}])}><Plus size={14}/>Add row</Button>
          </div>
          <div className="table-wrap" style={{marginTop:10}}><table className="sr-roster sr-import-table"><thead><tr><th>TEAM NAME</th><th>TEAM CODE</th><th>PLAYER NAME</th><th>JERSEY #</th><th>POSITION</th><th aria-label="Row actions"/></tr></thead><tbody>{bulkRows.map((row,index)=><tr key={index}>
            <td><input aria-label={`Row ${index+1} team name`} value={row.team_name} disabled={activeCompetition.status!=='APPROVED'} onChange={e=>setBulkRows(rows=>rows.map((item,i)=>i===index?{...item,team_name:e.target.value}:item))}/></td>
            <td><input aria-label={`Row ${index+1} team code`} value={row.team_code} maxLength={10} pattern="[A-Za-z0-9_-]{1,10}" disabled={activeCompetition.status!=='APPROVED'} onChange={e=>setBulkRows(rows=>rows.map((item,i)=>i===index?{...item,team_code:e.target.value.toUpperCase()}:item))}/></td>
            <td><input aria-label={`Row ${index+1} player name`} value={row.player_name} disabled={activeCompetition.status!=='APPROVED'} onChange={e=>setBulkRows(rows=>rows.map((item,i)=>i===index?{...item,player_name:e.target.value}:item))}/></td>
            <td><input aria-label={`Row ${index+1} jersey number`} type="number" min="0" max="99" value={row.jersey_number} disabled={activeCompetition.status!=='APPROVED'} onChange={e=>setBulkRows(rows=>rows.map((item,i)=>i===index?{...item,jersey_number:e.target.value}:item))}/></td>
            <td><select aria-label={`Row ${index+1} position`} value={row.position} disabled={activeCompetition.status!=='APPROVED'} onChange={e=>setBulkRows(rows=>rows.map((item,i)=>i===index?{...item,position:e.target.value}:item))}><option value="">Select</option>{['PG','SG','SF','PF','C'].map(position=><option key={position} value={position}>{position}</option>)}</select></td>
            <td><button type="button" className="sr-button sr-row-remove" aria-label={`Remove row ${index+1}`} disabled={activeCompetition.status!=='APPROVED'||bulkBusy} onClick={()=>setBulkRows(rows=>rows.length===1?[{team_name:'',team_code:'',player_name:'',jersey_number:'',position:''}]:rows.filter((_,i)=>i!==index))}>Remove</button></td>
          </tr>)}</tbody></table></div>
          <div className="sr-head" style={{marginTop:12}}><div className="sr-muted">{bulkRows.filter(row=>Object.values(row).some(value=>value.trim())).length} rows ready to validate</div><div className="sr-import-toolbar"><Button className="sr-compact-action" disabled={activeCompetition.status!=='APPROVED'||bulkBusy||!bulkRows.some(row=>Object.values(row).some(value=>value.trim()))} onClick={()=>void bulkRegister()}><Upload size={14}/>{bulkBusy?'Importing…':'Validate & import'}</Button></div></div>
          <div className="sr-muted" style={{marginTop:8}}>Team code (1–10 characters), jersey number (0–99), and position are required. Logos and player photos can be added in Team and Player management.</div>
        </div>}
        {registrationTab==='Registration'&&<div className="sr-card">
          <div className="sr-head"><div><h3 style={{margin:'0 0 5px'}}>Teams, players & fixtures</h3><div className="sr-muted">Register participants, validate eligibility and review generated matches.</div></div><Pill tone={activeCompetition.status==='APPROVED'?'soft-green':'neutral'}>{activeCompetition.status.replaceAll('_',' ')}</Pill></div>
          <div className="sr-grid" style={{marginTop:16}}>
            <div className="sr-box"><div className="sr-muted">REGISTERED TEAMS</div><strong style={{fontSize:25}}>{registeredTeams.length} <span className="sr-muted">/ {activeCompetition.min_teams} minimum</span></strong><div className="sr-bar"><span style={{width:`${Math.min(100,registeredTeams.length/Math.max(1,activeCompetition.min_teams)*100)}%`}}/></div></div>
            <div className="sr-box"><div className="sr-muted">ASSIGNED PLAYERS</div><strong style={{fontSize:25}}>{registeredPlayers.length}</strong><span className="sr-muted">Across registered teams</span></div>
            <div className="sr-box"><div className="sr-muted">GENERATED MATCHES</div><strong style={{fontSize:25}}>{matches.length}</strong><span className="sr-muted">Fixtures and championship progression</span></div>
          </div>
          <div className="sr-notice" style={{marginTop:14}}>{activeCompetition.status==='APPROVED' ? `Registration is open. Required: ${activeCompetition.min_teams}–${activeCompetition.max_teams} teams. Rules are locked. Start competition after registration is complete.` : 'Registration is locked after the competition starts. Existing rosters and fixtures are available to view.'}</div>
        </div>}
        {registrationTab==='Registration'&&activeCompetition.status!=='APPROVED'&&activeCompetition.status!=='ACTIVE'&&activeCompetition.status!=='COMPLETED'&&<div className="sr-card"><div className="sr-notice">Registration is closed while this competition is {activeCompetition.status.replaceAll('_',' ').toLowerCase()}. It opens after owner approval.</div></div>}
        <div className="sr-card">
          {registrationTab==='Registration' && <div style={{marginTop:18,display:'grid',gap:16}}>
            {activeCompetition.status==='APPROVED' && <div className="sr-actions">
              <div className="sr-box"><strong>Register an existing team</strong><div className="sr-muted">Choose a team from your organization.</div><label>Team<select value={selectedTeam} onChange={e=>setSelectedTeam(e.target.value)}><option value="">Choose team</option>{teamsData.rows.filter(x=>x.active).map(t=><option key={t.id} value={t.id}>{t.name} ({competitionRosterDetails.filter(r=>r.team_id===t.id&&r.status==='ACTIVE').length} active)</option>)}</select></label><Button variant="primary" onClick={()=>void registerTeam(selectedTeam).then(()=>reloadRegistrations()).catch(e=>setRulesError(String(e)))} disabled={!selectedTeam||busy}>Register team</Button></div>
              <div className="sr-box"><strong>Assign existing players</strong><div className="sr-muted">Choose a registered team, then select multiple players. Players already on another team in this competition cannot be selected.</div><label>Registered team<select value={selectedTeam} onChange={e=>{setSelectedTeam(e.target.value);setSelectedPlayers([]);}}><option value="">Choose registered team</option>{registeredTeams.map(t=><option key={t.team_id} value={t.team_id}>{teamsData.rows.find(x=>x.id===t.team_id)?.name??'Unknown team'} ({registeredPlayers.filter(r=>r.team_id===t.team_id).length} players)</option>)}</select></label><label>Players ({selectedPlayers.length} selected)</label><div style={{border:'1px solid #dbe3ee',borderRadius:9,maxHeight:190,overflowY:'auto',padding:9,margin:'8px 0'}}>{!selectedTeam?<span className="sr-muted">Select a registered team first.</span>:playersData.rows.filter(p=>p.active&&!registeredPlayers.some(r=>r.player_id===p.id)).length===0?<span className="sr-muted">No unassigned players available.</span>:playersData.rows.filter(p=>p.active&&!registeredPlayers.some(r=>r.player_id===p.id)).map(p=><label key={p.id} style={{display:'flex',gap:9,alignItems:'center',padding:'5px 2px',cursor:'pointer'}}><input type="checkbox" checked={selectedPlayers.includes(p.id)} onChange={e=>setSelectedPlayers(current=>e.target.checked?[...current,p.id]:current.filter(id=>id!==p.id))}/>{p.first_name} {p.last_name}</label>)}</div><Button onClick={()=>void assignSelectedPlayers()} disabled={!selectedTeam||selectedPlayers.length===0||busy}>Assign {selectedPlayers.length||''} player{selectedPlayers.length===1?'':'s'}</Button></div>
            </div>}
            <div className="sr-card" style={{padding:16,background:'#fbfdff'}}><div className="sr-head" style={{marginBottom:10}}><div><h4 style={{margin:'0 0 4px'}}>Registered team rosters</h4><div className="sr-muted">Open a team to review its players, jersey numbers, and positions.</div></div><Pill>{registeredTeams.length} teams</Pill></div><div className="table-wrap"><table className="sr-roster"><thead><tr><th>TEAM</th><th>PLAYERS</th><th>ROSTER</th><th>ACTIONS</th></tr></thead><tbody>{registeredTeams.length===0?<tr><td colSpan={4} className="sr-muted">No teams registered yet. Add a team or use the table above.</td></tr>:registeredTeams.map(t=>{const teamName=teamsData.rows.find(x=>x.id===t.team_id)?.name??'Unknown team';const teamPlayers=registeredPlayers.filter(x=>x.team_id===t.team_id);const expanded=expandedRoster===t.team_id;return <tr key={t.team_id}><td><strong>{teamName}</strong></td><td><Pill>{teamPlayers.length} players</Pill></td><td><button type="button" className="sr-button" aria-expanded={expanded} onClick={()=>setExpandedRoster(current=>current===t.team_id?null:t.team_id)}>{expanded?'Hide players':'View players'} <ChevronDown size={14} style={{transform:expanded?'rotate(180deg)':undefined,transition:'transform .15s'}}/></button>{expanded&&<div style={{marginTop:12,padding:12,border:'1px solid #dbe3ee',borderRadius:10,background:'#f8fafc',minWidth:450}}><div className="sr-head" style={{marginBottom:8}}><strong>{teamName} roster</strong><span className="sr-muted">{teamPlayers.length} assigned</span></div>{teamPlayers.length?<div style={{overflowX:'auto'}}><table className="sr-roster" style={{background:'#fff',border:'1px solid #e2e8f0',borderRadius:8}}><thead><tr><th>PLAYER</th><th>JERSEY</th><th>POSITION</th><th>STATUS</th></tr></thead><tbody>{teamPlayers.map(player=>{const profile=playersData.rows.find(p=>p.id===player.player_id);const detail=competitionRosterDetails.find(r=>r.team_id===player.team_id&&r.player_id===player.player_id);return <tr key={player.player_id}><td><span style={{display:'inline-flex',alignItems:'center',gap:9}}><span className="avatar lavender" style={{width:30,height:30,fontSize:11}}>{profile?`${profile.first_name[0]??''}${profile.last_name[0]??''}`:'?'}</span><strong>{profile?`${profile.first_name} ${profile.last_name}`:'Unknown player'}</strong></span></td><td><Pill>#{detail?.jersey_number??'—'}</Pill></td><td>{detail?.position??'—'}</td><td><Pill tone={detail?.status==='ACTIVE'?'soft-green':'neutral'}>{detail?.status??'Not on season roster'}</Pill></td></tr>;})}</tbody></table></div>:<div className="empty-state">No players are assigned to this team yet.</div>}</div>}</td><td><button type="button" className="sr-button" style={{color:'#b91c1c',borderColor:'#fecaca'}} disabled={busy||activeCompetition?.status!=='APPROVED'} onClick={()=>setRemoveTeamTarget(t.team_id)}>Remove</button></td></tr>})}</tbody></table></div></div>
          </div>}
          {registrationTab==='Fixtures & bracket' && <div style={{marginTop:18}}>{matches.length===0?<div className="sr-notice">No fixtures yet. Register eligible teams and start the competition to generate matches.</div>:<><div className="sr-head" style={{marginBottom:16}}><div><h4 style={{margin:'0 0 5px'}}>Competition fixtures</h4><div className="sr-muted">Matchups and results are read from Supabase. Future-round participants appear when assigned.</div></div><div style={{display:'flex',gap:8}}><Button onClick={()=>void reloadRegistrations()}>Refresh</Button><Button variant={fixtureView==='Bracket'?'primary':undefined} onClick={()=>setFixtureView('Bracket')}>Bracket view</Button><Button variant={fixtureView==='Match list'?'primary':undefined} onClick={()=>setFixtureView('Match list')}>Match list</Button></div></div>{fixtureView==='Bracket'&&['SINGLE_ELIMINATION','GROUP_BRACKET'].includes(activeCompetition.format)?<div className="sr-bracket-content">{activeCompetition.format==='GROUP_BRACKET'&&<div style={{display:'grid',gap:14,marginBottom:18}}>{groupStandings.map(group=><div className="sr-card" key={group.groupNo}><h4 style={{margin:'0 0 10px'}}>Group {String.fromCharCode(64+group.groupNo)}</h4>{group.complete&&group.rows[0]&&<p><b>Group winner</b> · {group.rows[0].name}</p>}<div className="table-wrap"><table className="sr-roster"><thead><tr><th>TEAM</th><th>W</th><th>L</th><th>PF</th><th>PA</th><th>DIFF</th></tr></thead><tbody>{group.rows.length?group.rows.map(row=><tr key={row.teamId}><td>{row.name}</td><td>{row.wins}</td><td>{row.losses}</td><td>{row.pointsFor}</td><td>{row.pointsAgainst}</td><td>{row.pointsFor-row.pointsAgainst>0?'+':''}{row.pointsFor-row.pointsAgainst}</td></tr>):<tr><td colSpan={6} className="sr-muted">Group assignments appear when the owner starts the competition.</td></tr>}</tbody></table></div><div className="sr-muted" style={{marginTop:8}}>Teams are ordered by wins, point difference, then points scored.</div></div>)}</div>}<div className="sr-card" style={{marginBottom:14,display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><div><h4 style={{margin:'0 0 4px'}}>Full bracket</h4><div className="sr-muted">Rounds {bracketRounds[0]??0}–{bracketLastRound} · use the arrows or scrollbar to view every round.{activeCompetition.format==='GROUP_BRACKET'&&' Group lines follow each team to its next fixture. Knockout lines show advancement.'}</div></div><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><Button onClick={()=>downloadFullBracketPdf({competitionName:activeCompetition.name,matches:bracketMatches,games:fixtureGames,teamNames:Object.fromEntries(teamsData.rows.map(team=>[team.id,team.name])),groupStandings,qualifiersPerGroup})}><Download size={15}/>Download full bracket PDF</Button></div></div><BracketBoard matches={bracketMatches} games={fixtureGames} teamNames={Object.fromEntries(teamsData.rows.map(team=>[team.id,team.name]))} format={activeCompetition.format} qualifiersPerGroup={Number(activeCompetition.rule_settings?.qualifiersPerGroup??qualifiersPerGroup)}/></div>:fixtureView==='Bracket'?<div className="sr-notice">Graphical elimination brackets apply to Single Elimination. Use Match list for this format.</div>:null}{(fixtureView==='Match list'||!['SINGLE_ELIMINATION','GROUP_BRACKET'].includes(activeCompetition.format))&&<div className="table-wrap"><table className="sr-roster"><thead><tr><th>ROUND</th><th>MATCH</th><th>HOME</th><th>AWAY</th><th>SCORE</th><th>STATUS</th></tr></thead><tbody>{matches.map(m=>{const g=fixtureGames.find(x=>x.id===m.game_id);return <tr key={m.id}><td>{m.round_no}</td><td>{m.slot_no}</td><td>{teamsData.rows.find(t=>t.id===m.home_team_id)?.name??'TBD'}</td><td>{teamsData.rows.find(t=>t.id===m.away_team_id)?.name??'TBD'}</td><td>{g?`${g.home_score}–${g.away_score}`:'—'}</td><td>{g?.status??m.status}</td></tr>;})}</tbody></table></div>}</>}</div>}
          {registrationTab==='Games' && <div style={{marginTop:18,display:'grid',gap:16}}>
            <div className="sr-tabs" role="tablist" aria-label="Competition games views"><button type="button" role="tab" aria-selected={competitionGamesTab==='Summary'} onClick={()=>setCompetitionGamesTab('Summary')}><Activity size={15}/>Summary</button><button type="button" role="tab" aria-selected={competitionGamesTab==='Game list'} onClick={()=>setCompetitionGamesTab('Game list')}><CalendarDays size={15}/>Game list <span style={{marginLeft:2}}>({fixtureGames.length})</span></button></div>
            {competitionGamesTab==='Summary'?<>
              <div className="sr-grid" style={{gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))'}}>
                <div className="sr-box"><div className="sr-muted">TOTAL GAMES</div><strong style={{fontSize:25}}>{fixtureGames.length}</strong></div>
                <div className="sr-box"><div className="sr-muted">SCHEDULED</div><strong style={{fontSize:25}}>{fixtureGames.filter(game=>game.status==='SCHEDULED'||game.status==='DRAFT').length}</strong></div>
                <div className="sr-box"><div className="sr-muted">LIVE</div><strong style={{fontSize:25}}>{fixtureGames.filter(game=>game.status==='LIVE').length}</strong></div>
                <div className="sr-box"><div className="sr-muted">FINAL</div><strong style={{fontSize:25}}>{fixtureGames.filter(game=>game.status==='FINAL').length}</strong></div>
              </div>
              <div className="sr-head"><h4 style={{margin:0}}>Next games</h4><div style={{display:'flex',gap:8}}>{activeCompetition.status==='ACTIVE'&&rules?.scheduleStartDate&&fixtureGames.some(game=>!game.scheduled_at)&&<Button onClick={()=>void scheduleGamesNow()} disabled={busy}><CalendarDays size={14}/>Apply schedule</Button>}<Button onClick={()=>void reloadRegistrations()}><RefreshCw size={15}/>Refresh</Button></div></div>
              <div className="table-wrap"><table className="sr-roster"><thead><tr><th>DATE & TIP-OFF</th><th>HOME</th><th>AWAY</th><th>COURT</th><th>SCORE</th><th>STATUS</th><th></th></tr></thead><tbody>{fixtureGames.slice().sort((a,b)=>(a.scheduled_at??'').localeCompare(b.scheduled_at??'')).slice(0,5).map(game=><tr key={game.id}><td>{game.scheduled_at?new Date(game.scheduled_at).toLocaleString():'Unscheduled'}</td><td><TeamPageLink id={game.home_team?.id} name={game.home_team?.name??'—'}/></td><td><TeamPageLink id={game.away_team?.id} name={game.away_team?.name??'—'}/></td><td>{game.venue?.name??venuesData.rows.find(venue=>venue.id===game.venue_id)?.name??'—'}</td><td>{game.home_score}–{game.away_score}</td><td>{game.status}</td><td><OpenGameLink id={game.id}/></td></tr>)}</tbody></table>{fixtureGames.length===0&&<div className="sr-notice">No games are linked to this competition yet. Start the competition to generate its schedule.</div>}</div>
            </>:<>
              <div className="sr-head"><GamesCalendar games={fixtureGames} compact selectedFilter={competitionGameDateFilter} onDateChange={setCompetitionGameDateFilter}/><div style={{display:'flex',gap:8}}>{activeCompetition.status==='ACTIVE'&&rules?.scheduleStartDate&&fixtureGames.some(game=>!game.scheduled_at)&&<Button onClick={()=>void scheduleGamesNow()} disabled={busy}><CalendarDays size={14}/>Apply schedule</Button>}<Button onClick={()=>void reloadRegistrations()}><RefreshCw size={15}/>Refresh</Button></div></div>
              <div className="table-wrap"><table className="sr-roster"><thead><tr><th>DATE & TIP-OFF</th><th>HOME</th><th>AWAY</th><th>COURT</th><th>SCORE</th><th>STATUS</th><th></th></tr></thead><tbody>{visibleCompetitionGames.slice().sort((a,b)=>(a.scheduled_at??'').localeCompare(b.scheduled_at??'')).map(game=><tr key={game.id}><td>{game.scheduled_at?new Date(game.scheduled_at).toLocaleString():'Unscheduled'}</td><td><TeamPageLink id={game.home_team?.id} name={game.home_team?.name??'—'}/></td><td><TeamPageLink id={game.away_team?.id} name={game.away_team?.name??'—'}/></td><td>{game.status==='DRAFT'||game.status==='SCHEDULED'?<select aria-label={`Court for ${game.home_team?.name??'home'} versus ${game.away_team?.name??'away'}`} value={game.venue_id??defaultVenueId} disabled={venueSavingGameId===game.id} onChange={event=>void changeGameVenue(game.id,event.target.value)}>{venuesData.rows.map(venue=><option key={venue.id} value={venue.id}>{venue.name}</option>)}</select>:game.venue?.name??venuesData.rows.find(venue=>venue.id===game.venue_id)?.name??'—'}</td><td>{game.home_score}–{game.away_score}</td><td>{venueSavingGameId===game.id?'Saving court…':game.status}</td><td><OpenGameLink id={game.id}/></td></tr>)}</tbody></table>{fixtureGames.length===0&&<div className="sr-notice">No games are linked to this competition yet.</div>}{fixtureGames.length>0&&visibleCompetitionGames.length===0&&<div className="empty-state">No games are scheduled on the selected date.</div>}</div>
            </>}
          </div>}
        </div>
        {registrationTab==='Registration'&&activeCompetition.status==='APPROVED'&&activeCompetition.format==='GROUP_BRACKET'&&<div className="sr-card"><div className="sr-head"><div><h4 style={{margin:'0 0 5px'}}>Automatic group assignment</h4><div className="sr-muted">At start, the system shuffles registered teams and distributes them as evenly as possible. Qualifiers are determined by group standings and the saved tie-break order.</div></div><Pill tone="soft-blue">Random · balanced</Pill></div><div className="sr-grid" style={{marginTop:14}}><div className="sr-box"><div className="sr-muted">GROUPS</div><strong>{groupCount}</strong></div><div className="sr-box"><div className="sr-muted">QUALIFIERS PER GROUP</div><strong>Top {qualifiersPerGroup}</strong></div><div className="sr-box"><div className="sr-muted">KNOCKOUT QUALIFIERS</div><strong>{groupQualifierTotal}</strong></div></div><div className="sr-muted" style={{marginTop:10}}>Projected size: {groupSizes.map((size,index)=>'Group '+String.fromCharCode(65+index)+': '+size+' teams').join(' · ')}. Group assignments are created automatically when the owner starts the competition.</div></div>}
        {registrationTab==='Registration'&&activeCompetition.status==='APPROVED'&&<div className="sr-card"><div className="sr-head"><div><h4 style={{margin:'0 0 5px'}}>Competition readiness</h4><div className="sr-muted">Minimum {activeCompetition.min_teams}, maximum {activeCompetition.max_teams} teams. Starting generates fixtures and activates the competition.</div></div><Button variant="primary" disabled={busy||teamLimitInvalid||bracketCountInvalid||groupBracketInvalid||startOwnerOnly} onClick={()=>setStartConfirmation(true)}><Play size={15}/> Start competition</Button></div>{startBlockedReasons.length>0?<div role="alert" style={{marginTop:14,padding:16,border:'1px solid #fca5a5',borderLeft:'5px solid #dc2626',borderRadius:10,background:'#fff1f2',color:'#991b1b'}}><strong style={{display:'flex',alignItems:'center',gap:8}}><AlertTriangle size={18}/> Competition cannot start yet</strong><ul style={{margin:'10px 0 0',paddingLeft:22,lineHeight:1.65}}>{startBlockedReasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul><div style={{marginTop:8,fontSize:13}}>Correct the listed issue(s), then start the competition again.</div></div>:<div style={{marginTop:12,padding:12,border:'1px solid #86efac',borderRadius:10,background:'#f0fdf4',color:'#166534'}}>Team count is eligible. The owner can start the competition and generate fixtures.</div>}</div>}
      </section>}
</>}
  </>;
}
