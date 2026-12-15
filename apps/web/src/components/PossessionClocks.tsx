import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

type Game = {id:string;status:string;current_period:number;clock_running?:boolean;home_team_id:string;away_team_id:string};
type Clock = {game_id:string;team_id:string;period:number;anchor_game_ms:number;shot_ms:number;backcourt_ms:number|null;
  court:'UNKNOWN'|'BACKCOURT'|'FRONTCOURT';state:'ACTIVE'|'SHOT_IN_FLIGHT'|'EXPIRED';revision:string};
type Props = {game:Game;gameMs:number;teams:{id:string;name:string}[];online:boolean;enabled:boolean;onChange:()=>void};

export function PossessionClocks({game,gameMs,teams,online,enabled,onChange}:Props) {
  const [clock,setClock]=useState<Clock|null>(null);
  const [team,setTeam]=useState(game.home_team_id);
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState('');
  const request=useRef(0);
  const lastAttempt=useRef(0);
  const changed=useRef(onChange);
  changed.current=onChange;
  const active=useRef(game.id);
  active.current=game.id;
  useEffect(()=>{
    let alive=true;
    setClock(null);setTeam(game.home_team_id);setMessage('');lastAttempt.current=0;
    const refresh=async()=>{
      const seq=++request.current;
      const {data,error}=await supabase.from('game_possession_clocks').select('*').eq('game_id',game.id).maybeSingle();
      if(alive&&seq===request.current&&!error)setClock(data as Clock|null);
    };
    if(!online)return ()=>{alive=false;};
    void refresh();
    const timer=window.setInterval(()=>void refresh(),3000);
    window.addEventListener('focus',refresh);
    return ()=>{alive=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[game.id,game.home_team_id,online]);
  const valid=clock?.period===game.current_period;
  const elapsed=valid&&clock?Math.max(0,clock.anchor_game_ms-gameMs):0;
  const shot=valid&&clock?Math.max(0,clock.shot_ms-(clock.state==='SHOT_IN_FLIGHT'?0:elapsed)):0;
  const back=valid&&clock&&clock.backcourt_ms!==null?Math.max(0,clock.backcourt_ms-elapsed):null;
  useEffect(()=>{
    if(!online||!enabled||!game.clock_running||!valid||!clock||clock.state!=='ACTIVE'
      ||(shot>0&&(back===null||back>0))||Date.now()-lastAttempt.current<1000)return;
    lastAttempt.current=Date.now();
    const id=game.id;
    void (async()=>{
      const {data,error}=await supabase.rpc('sports_expire_possession_clock',{p_game_id:id,p_revision:clock.revision});
      if(active.current!==id)return;
      if(error){setMessage(error.message);return;}
      if(data){setMessage(data.violation==='EIGHT_SECOND_VIOLATION'?'8-second violation. Clock stopped.':'Shot-clock violation. Clock stopped.');
        request.current++;setClock(current=>current?.revision===clock.revision?{...current,state:'EXPIRED'}:current);changed.current();}
    })();
  },[online,enabled,game.id,game.clock_running,valid,clock,shot,back,gameMs]);
  async function action(action:string,options:{team?:string;court?:string;seconds?:number}={}) {
    const id=game.id;
    setWorking(true);setMessage('');request.current++;
    try {
      const {data,error}=await supabase.rpc('sports_possession_action',{
        p_game_id:id,p_action:action,p_team_id:options.team??null,p_court:options.court??null,
        p_seconds:options.seconds??null,p_revision:clock?.revision??null
      });
      if(active.current!==id)return;
      if(error)throw error;
      request.current++;setClock(data as Clock|null);changed.current();
    } catch(e){if(active.current===id)setMessage((e as {message?:string}).message??'Unable to update possession clock.');}
    finally{setWorking(false);}
  }
  const disabled=!online||!enabled||working;
  const name=(id:string)=>teams.find(t=>t.id===id)?.name??'Team';
  const resetAllowed=!game.clock_running||!valid||clock?.state==='EXPIRED';
  return <section style={{border:'1px solid #cbd5e1',borderRadius:14,padding:14,margin:'12px 0',background:'#f8fafc'}} aria-label="Possession clocks">
    <strong>Shot clock · 8-second count</strong>
    <div style={{display:'flex',gap:20,flexWrap:'wrap',margin:'10px 0',alignItems:'center'}}>
      <div>Shot <b style={{fontSize:24,fontVariantNumeric:'tabular-nums'}}>{valid&&clock?(shot/1000).toFixed(1):'—'}</b></div>
      <div>Backcourt <b style={{fontSize:24,fontVariantNumeric:'tabular-nums'}}>{back===null?'—':(back/1000).toFixed(1)}</b></div>
      <span>{valid&&clock?name(clock.team_id)+' · '+clock.court+' · '+clock.state:'No active possession'}</span>
    </div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
      <select aria-label="Possession team" value={team} onChange={e=>setTeam(e.target.value)} disabled={disabled||!resetAllowed}>
        {teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <button className="button" disabled={disabled||!resetAllowed} onClick={()=>void action('SET',{team,court:'UNKNOWN',seconds:24})}>Set possession · 24s</button>
      <button className="button" disabled={disabled||!resetAllowed} onClick={()=>void action('SET',{team,court:'FRONTCOURT',seconds:14})}>Reset · 14s</button>
      {valid&&clock&&clock.state==='ACTIVE'&&<>
        <button className="button" disabled={disabled||clock.court!=='UNKNOWN'} onClick={()=>void action('BACKCOURT')}>Backcourt control</button>
        <button className="button" disabled={disabled||clock.court==='FRONTCOURT'} onClick={()=>void action('FRONTCOURT')}>Frontcourt established</button>
        <button className="button" disabled={disabled||clock.court!=='FRONTCOURT'} onClick={()=>void action('SHOT_RELEASE')}>Shot released</button>
      </>}
      {valid&&clock?.state==='SHOT_IN_FLIGHT'&&<>
        <button className="button" disabled={disabled} onClick={()=>void action('NO_RIM')}>No rim / blocked</button>
        {teams.map(t=><button key={t.id} className="button" disabled={disabled} onClick={()=>void action('RIM_MISS',{team:t.id})}>Rim hit → {t.name} control</button>)}
      </>}
    </div>
    <small style={{display:'block',marginTop:8}}>Mark control and court location at the time they occur. A block alone does not reset the clock. Confirm rim contact and rebound control after a miss. Automatic stops require a connected scorer page.</small>
    {!online&&<p role="status">Possession-clock controls require a connection.</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
