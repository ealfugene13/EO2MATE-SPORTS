import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Activity, ArrowDownToLine, ArrowRight, Award, CalendarDays, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, Download, Ellipsis, Filter, Flag, Plus, Radio,
  RefreshCw, Search, ShieldCheck, Sparkles, Trophy, Undo2, Users, UserRound, Wifi, WifiOff, Lock,
  ArrowLeftRight, ImagePlus, Pause, Play, Upload, X,
} from 'lucide-react';
import type { BasketballRules } from '../lib/basketballRules';
import { DataState, useWorkspaceRows } from '../lib/workspaceData';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';
import { getWorkspace } from '../lib/workspaceData';
import { listQueuedGameEvents, queueGameEvent, removeQueuedGameEvent, setQueuedGameEventError, type QueuedGameEvent } from '../lib/offlineGameEvents';
import { dismissPlayerPhotoUpload, usePlayerPhotoUpload, type PlayerPhotoJob } from '../lib/playerPhotoUploads';
import { PageTitle, DirectoryRow, WorkspaceDirectory, MasterBulkImport, PlayerSummary, PlayerDetails, BulkPlayerPhotoUpload } from './shared';

function PlayerPhotoProgress({job}:{job:PlayerPhotoJob}) {
  const saved=job.items.filter(item=>item.status==='saved').length;
  const failed=job.items.filter(item=>item.status==='failed').length;
  const total=job.items.length;
  const completed=saved+failed;
  const current=job.items.find(item=>item.status==='uploading');
  return <section className="panel" aria-label="Player photo upload progress" style={{margin:'12px 0',padding:16,border:'1px solid #cbd5e1',borderRadius:12,background:'#fff'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12}}>
      <strong>Player photo upload {job.status==='running'?'in progress':'finished'}</strong>
      {job.status==='finished'&&<button type="button" className="button secondary" onClick={dismissPlayerPhotoUpload}>Dismiss</button>}
    </div>
    <div role="status" aria-live="polite" style={{margin:'8px 0',fontSize:13}}>
      {completed} of {total} processed · {saved} saved{failed>0?` · ${failed} failed`:''}
      {current&&<div className="muted">Uploading {current.name}</div>}
    </div>
    <progress aria-label="Player photo upload progress" value={completed} max={total} style={{width:'100%',height:14}}/>
    {failed>0&&<details style={{marginTop:8}}><summary>Failed uploads ({failed})</summary><ul>
      {job.items.filter(item=>item.status==='failed').map(item=><li key={item.playerId}>{item.name} — {item.error}</li>)}
    </ul></details>}
  </section>;
}

export function Players() {
  const [tab,setTab]=useState<'Summary'|'Player list'>('Summary');
  const [selectedPlayer,setSelectedPlayer]=useState<DirectoryRow|null>(null);
  const [refreshKey,setRefreshKey]=useState(0);
  const [organizationId,setOrganizationId]=useState('');
  const handledJob=useRef('');
  const upload=usePlayerPhotoUpload();
  useEffect(()=>{
    let active=true;
    void getWorkspace().then(workspace=>{if(active)setOrganizationId(workspace.id);}).catch(()=>{});
    return()=>{active=false;};
  },[]);
  const visibleUpload=upload?.organizationId===organizationId?upload:null;
  useEffect(()=>{
    if(visibleUpload?.status==='finished'&&handledJob.current!==visibleUpload.id){
      handledJob.current=visibleUpload.id;
      if(visibleUpload.items.some(item=>item.status==='saved'))setRefreshKey(value=>value+1);
    }
  },[visibleUpload]);
  return <><PageTitle eyebrow="PLAYER MANAGEMENT" title="Player" subtitle="Player overview, scoring leaderboard, and player directory."/>
    {visibleUpload&&<PlayerPhotoProgress job={visibleUpload}/>}
    <div className="tab-row">{(['Summary','Player list'] as const).map(value=><button key={value} className={tab===value?'selected':''} onClick={()=>{setTab(value);setSelectedPlayer(null);}}>{value}</button>)}</div>
    {tab==='Summary'?<PlayerSummary key={refreshKey}/>:selectedPlayer?<PlayerDetails key={selectedPlayer.id} player={selectedPlayer} onBack={()=>setSelectedPlayer(null)}/>:<>
      <MasterBulkImport kind="players" onImported={()=>setRefreshKey(value=>value+1)}/>
      <BulkPlayerPhotoUpload/>
      <WorkspaceDirectory key={refreshKey} kind="players" onPlayerSelect={setSelectedPlayer}/>
    </>}
  </>;
}
