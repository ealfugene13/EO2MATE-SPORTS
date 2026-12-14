type PdfMatch={id:string;round_no:number;slot_no:number;home_team_id:string|null;away_team_id:string|null;game_id?:string|null;status:string;stage_code?:string;group_no?:number|null};
type PdfGame={id:string;home_score:number;away_score:number;status:string};
type PdfStanding={teamId:string;name:string;wins:number;losses:number;pointsFor:number;pointsAgainst:number};
type PdfGroup={groupNo:number;rows:PdfStanding[]};
type BracketPdfInput={competitionName:string;matches:PdfMatch[];games:PdfGame[];teamNames:Record<string,string>;groupStandings:PdfGroup[];qualifiersPerGroup?:number};
type PdfPage={width:number;height:number;content:string};

const printable=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7e]/g,'?');
const pdfText=(value:string)=>printable(value).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
const truncate=(value:string,max:number)=>{const text=printable(value);return text.length>max?`${text.slice(0,max-3)}...`:text;};

function makePdf(pages:PdfPage[]):Blob{
  const objects:string[]=[];
  const add=(value:string)=>{objects.push(value);return objects.length;};
  const catalogId=add('');const pagesId=add('');
  const fontId=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds:number[]=[];
  for(const page of pages){
    const stream=page.content;const contentId=add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[catalogId-1]=`<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId-1]=`<< /Type /Pages /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let pdf='%PDF-1.4\n%EO2MATE\n';const offsets=[0];
  objects.forEach((object,index)=>{offsets.push(pdf.length);pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xrefOffset=pdf.length;pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1))pdf+=`${String(offset).padStart(10,'0')} 00000 n \n`;
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([pdf],{type:'application/pdf'});
}

function pageTools(height:number){
  let content='';
  const txt=(x:number,top:number,value:string,size=9,bold=false)=>{content+=`0 0 0 rg BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${(height-top-size).toFixed(2)} Tm (${pdfText(value)}) Tj ET\n`;};
  const rect=(x:number,top:number,w:number,h:number,fill=true)=>{content+=`0.82 0.87 0.92 RG ${fill?'0.99 0.995 1 rg':'0.2 0.25 0.32 RG'} 0.8 w ${x.toFixed(2)} ${(height-top-h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fill?'B':'S'}\n`;};
  const line=(x1:number,t1:number,x2:number,t2:number)=>{content+=`0.48 0.59 0.71 RG 1.4 w ${x1.toFixed(2)} ${(height-t1).toFixed(2)} m ${x2.toFixed(2)} ${(height-t2).toFixed(2)} l S\n`;};
  return {txt,rect,line,get content(){return content;}};
}

export function downloadFullBracketPdf({competitionName,matches,games,teamNames,groupStandings,qualifiersPerGroup=1}:BracketPdfInput){
  if(!matches.length)return;
  const pages:PdfPage[]=[];const margin=36;const pageWidth=842;
  const gameById=new Map(games.map(game=>[game.id,game]));
  const title=(tools:ReturnType<typeof pageTools>,value:string,subtitle:string)=>{tools.txt(margin,margin,truncate(`${competitionName} - ${value}`,100),18,true);tools.txt(margin,margin+26,subtitle,9);};

  // Group standings use printable-width pages rather than being shrunk into the bracket's wide canvas.
  for(let groupStart=0;groupStart<groupStandings.length;groupStart+=3){
    const groups=groupStandings.slice(groupStart,groupStart+3);const columns=groups.length;const gap=18;
    const cardWidth=(pageWidth-margin*2-gap*(columns-1))/columns;const maxRows=Math.max(1,...groups.map(group=>group.rows.length));
    const pageHeight=margin+50+34+maxRows*20+margin;const tools=pageTools(pageHeight);
    title(tools,'Group standings','Team records: wins, losses, points for, points against, and point difference.');
    groups.forEach((group,column)=>{
      const x=margin+column*(cardWidth+gap);const top=margin+48;tools.rect(x,top,cardWidth,34+maxRows*20);
      tools.txt(x+10,top+8,`GROUP ${group.groupNo}`,12,true);
      const headerTop=top+27;tools.txt(x+10,headerTop,'TEAM',7,true);tools.txt(x+cardWidth-119,headerTop,'W',7,true);tools.txt(x+cardWidth-96,headerTop,'L',7,true);tools.txt(x+cardWidth-74,headerTop,'PF',7,true);tools.txt(x+cardWidth-48,headerTop,'PA',7,true);tools.txt(x+cardWidth-23,headerTop,'DIFF',6,true);
      group.rows.forEach((row,index)=>{
        const y=headerTop+15+index*20;const difference=row.pointsFor-row.pointsAgainst;
        tools.txt(x+10,y,truncate(row.name,23),8);tools.txt(x+cardWidth-119,y,String(row.wins),8);tools.txt(x+cardWidth-96,y,String(row.losses),8);tools.txt(x+cardWidth-74,y,String(row.pointsFor),8);tools.txt(x+cardWidth-48,y,String(row.pointsAgainst),8);tools.txt(x+cardWidth-23,y,`${difference>0?'+':''}${difference}`,7);
      });
    });
    pages.push({width:pageWidth,height:pageHeight,content:tools.content});
  }

  const roundNumbers=[...new Set(matches.map(match=>match.round_no))].sort((a,b)=>a-b);
  const knockoutRounds=roundNumbers.filter(round=>matches.some(match=>match.round_no===round&&match.stage_code!=='GROUP'));
  const cardHeight=64;const cardGap=8;const roundsPerPage=3;
  const maxMatches=Math.max(1,...roundNumbers.map(round=>matches.filter(match=>match.round_no===round).length));
  const graphTop=margin+78;const usableHeight=maxMatches*(cardHeight+cardGap);
  const graphHeight=graphTop+usableHeight+margin;

  // Keep the graphical bracket to three columns per PDF page so team names and scores remain readable.
  for(let roundStart=0;roundStart<roundNumbers.length;roundStart+=roundsPerPage){
    const pageRounds=roundNumbers.slice(roundStart,roundStart+roundsPerPage);const columnGap=24;
    const columnWidth=(pageWidth-margin*2-columnGap*(roundsPerPage-1))/roundsPerPage;
    const tools=pageTools(graphHeight);const first=pageRounds[0];const last=pageRounds[pageRounds.length-1];
    title(tools,'Full bracket',`Rounds ${first} to ${last} of ${roundNumbers[0]} to ${roundNumbers[roundNumbers.length-1]} - all tournament rounds.`);
    const columnX=(round:number)=>margin+pageRounds.indexOf(round)*(columnWidth+columnGap);
    const centers=new Map<number,Map<number,number>>();
    const pageKnockoutRounds=knockoutRounds.filter(round=>pageRounds.includes(round));
    if(pageKnockoutRounds.length){
      const overallFirst=knockoutRounds[0];
      const baseMatches=matches.filter(match=>match.round_no===overallFirst).sort((a,b)=>a.slot_no-b.slot_no);
      const initialCenters=new Map<number,number>();
      baseMatches.forEach((match,index)=>initialCenters.set(match.slot_no,graphTop+(index+0.5)*(usableHeight/baseMatches.length)));
      centers.set(overallFirst,initialCenters);
      for(let index=1;index<knockoutRounds.length;index++){
        const previous=centers.get(knockoutRounds[index-1])??new Map<number,number>();const round=knockoutRounds[index];const next=new Map<number,number>();
        matches.filter(match=>match.round_no===round).forEach(match=>{
          const a=previous.get(match.slot_no*2-1);const b=previous.get(match.slot_no*2);
          if(a!==undefined&&b!==undefined)next.set(match.slot_no,(a+b)/2);else if(a!==undefined||b!==undefined)next.set(match.slot_no,(a??b)!);
        });
        centers.set(round,next);
      }
    }
    const matchCenterY=(match:PdfMatch)=>{
      if(match.stage_code!=='GROUP')return centers.get(match.round_no)?.get(match.slot_no)??graphTop;
      const roundMatches=matches.filter(item=>item.round_no===match.round_no).sort((a,b)=>a.slot_no-b.slot_no);
      const index=roundMatches.findIndex(item=>item.id===match.id);
      return graphTop+(index+0.5)*(usableHeight/Math.max(1,roundMatches.length));
    };
    // Draw advancement lines before cards so connectors stay behind match details.
    for(let index=0;index<pageKnockoutRounds.length-1;index++){
      const fromRound=pageKnockoutRounds[index];const toRound=pageKnockoutRounds[index+1];
      const fromMatches=matches.filter(match=>match.round_no===fromRound&&match.stage_code!=='GROUP');
      for(const match of fromMatches){
        const fromY=centers.get(fromRound)?.get(match.slot_no);const targetSlot=Math.ceil(match.slot_no/2);const toY=centers.get(toRound)?.get(targetSlot);
        if(fromY===undefined||toY===undefined)continue;
        const fromX=columnX(fromRound)+columnWidth;const toX=columnX(toRound);const middle=(fromX+toX)/2;
        tools.line(fromX,fromY,middle,fromY);tools.line(middle,fromY,middle,toY);tools.line(middle,toY,toX,toY);
      }
    }
    // Group results advance by standings, so connect each group's final-stage card cluster
    // to the exact first-round knockout side assigned by the competition rules.
    const firstKnockoutRound=knockoutRounds[0];
    if(firstKnockoutRound!==undefined&&pageRounds.includes(firstKnockoutRound)){
      const groupNumbers=[...new Set(matches.filter(match=>match.stage_code==='GROUP'&&pageRounds.includes(match.round_no)).map(match=>match.group_no).filter((value):value is number=>typeof value==='number'))].sort((a,b)=>a-b);
      for(const groupNo of groupNumbers){
        const groupMatches=matches.filter(match=>match.stage_code==='GROUP'&&match.group_no===groupNo);
        const sourceRound=Math.max(...groupMatches.map(match=>match.round_no));
        if(!pageRounds.includes(sourceRound))continue;
        const sourceMatches=groupMatches.filter(match=>match.round_no===sourceRound);
        const sourceYs=sourceMatches.map(matchCenterY);
        const sourceY=sourceYs.reduce((sum,y)=>sum+y,0)/sourceYs.length;
        const sourceX=columnX(sourceRound)+columnWidth;
        const mappedTargets: {slot:number;side:'home'|'away'}[]=qualifiersPerGroup===1
          ? [{slot:Math.ceil(groupNo/2),side:groupNo%2===1?'home':'away'}]
          : (()=>{const pair=Math.floor((groupNo-1)/2);return groupNo%2===1?[{slot:pair*2+1,side:'home' as const},{slot:pair*2+2,side:'away' as const}]:[{slot:pair*2+2,side:'home' as const},{slot:pair*2+1,side:'away' as const}];})();
        for(const mapped of mappedTargets){
          const target=matches.find(match=>match.stage_code!=='GROUP'&&match.round_no===firstKnockoutRound&&match.slot_no===mapped.slot);
          if(!target)continue;
          const targetCenter=matchCenterY(target);
          const targetY=targetCenter-cardHeight/2+(mapped.side==='home'?25:44);
          const targetX=columnX(firstKnockoutRound);
          const middle=(sourceX+targetX)/2;
          if(sourceYs.length>1){
            sourceYs.forEach(y=>tools.line(sourceX,y,middle,y));
            tools.line(middle,Math.min(...sourceYs),middle,Math.max(...sourceYs));
            tools.line(middle,sourceY,middle,targetY);
          }else{
            tools.line(sourceX,sourceY,middle,sourceY);
            tools.line(middle,sourceY,middle,targetY);
          }
          tools.line(middle,targetY,targetX,targetY);
        }
      }
    }
    pageRounds.forEach((round,roundIndex)=>{
      const x=columnX(round);const roundMatches=matches.filter(match=>match.round_no===round).sort((a,b)=>a.slot_no-b.slot_no);
      const groupStage=roundMatches.some(match=>match.stage_code==='GROUP');const roundName=groupStage?`Group stage - Round ${round}`:round===roundNumbers[roundNumbers.length-1]?'Championship':round===roundNumbers[roundNumbers.length-2]?'Semifinals':round===roundNumbers[roundNumbers.length-3]?'Quarterfinals':`Round ${round}`;
      tools.txt(x,margin+47,`ROUND ${round}`,8,true);tools.txt(x,margin+61,truncate(roundName,32),11,true);tools.txt(x,margin+77,`${roundMatches.length} ${roundMatches.length===1?'match':'matches'}`,8);
      roundMatches.forEach((match,index)=>{
        const y=matchCenterY(match);
        const cardTop=y-cardHeight/2;tools.rect(x,cardTop,columnWidth,cardHeight);
        const game=match.game_id?gameById.get(match.game_id):undefined;
        const status=game?.status??match.status??'PENDING';
        const home=match.home_team_id?teamNames[match.home_team_id]??'Team TBD':'To be decided';const away=match.away_team_id?teamNames[match.away_team_id]??'Team TBD':'To be decided';
        const label=match.stage_code==='GROUP'?`GROUP ${match.group_no??'-'} - MATCH ${match.slot_no}`:`MATCH ${match.slot_no}`;
        tools.txt(x+9,cardTop+7,label,7,true);tools.txt(x+columnWidth-78,cardTop+7,truncate(status.replaceAll('_',' '),12),7,true);
        tools.txt(x+9,cardTop+25,truncate(home,30),9,!!game&&game.status==='FINAL'&&game.home_score>game.away_score);tools.txt(x+columnWidth-37,cardTop+25,game&&match.home_team_id?String(game.home_score):'-',9,true);
        tools.txt(x+9,cardTop+44,truncate(away,30),9,!!game&&game.status==='FINAL'&&game.away_score>game.home_score);tools.txt(x+columnWidth-37,cardTop+44,game&&match.away_team_id?String(game.away_score):'-',9,true);
      });
    });
    pages.push({width:pageWidth,height:graphHeight,content:tools.content});
  }

  // Include a readable match-by-match reference, not just the graphical cards.
  const rowsPerPage=20;
  const matchRows=[...matches].sort((a,b)=>a.round_no-b.round_no||a.slot_no-b.slot_no);
  for(let start=0;start<matchRows.length;start+=rowsPerPage){
    const rows=matchRows.slice(start,start+rowsPerPage);const pageHeight=595;const tools=pageTools(pageHeight);
    title(tools,'Match details',`Matches ${start+1} to ${start+rows.length} of ${matchRows.length}.`);
    const columns=[48,58,46,185,60,185,112];const headers=['ROUND','GROUP','MATCH','HOME TEAM','SCORE','AWAY TEAM','STATUS'];
    const xFor=(index:number)=>margin+columns.slice(0,index).reduce((sum,width)=>sum+width,0);
    let y=margin+54;tools.rect(margin,y,columns.reduce((sum,width)=>sum+width,0),24);
    headers.forEach((header,index)=>tools.txt(xFor(index)+5,y+7,header,7,true));y+=24;
    rows.forEach((match,index)=>{
      if(index%2===1)tools.rect(margin,y,columns.reduce((sum,width)=>sum+width,0),22);
      const game=match.game_id?gameById.get(match.game_id):undefined;
      const home=match.home_team_id?teamNames[match.home_team_id]??'Team TBD':'To be decided';const away=match.away_team_id?teamNames[match.away_team_id]??'Team TBD':'To be decided';
      const values=[String(match.round_no),match.stage_code==='GROUP'&&match.group_no?`Group ${match.group_no}`:'-',String(match.slot_no),home,game?`${game.home_score} - ${game.away_score}`:'-',away,(game?.status??match.status??'PENDING').replaceAll('_',' ')];
      values.forEach((value,column)=>tools.txt(xFor(column)+5,y+6,truncate(value,Math.max(8,Math.floor(columns[column]/5))),8));
      y+=22;
    });
    pages.push({width:pageWidth,height:pageHeight,content:tools.content});
  }

  const blob=makePdf(pages);const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;
  anchor.download=`${printable(competitionName).replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_|_$/g,'')||'competition'}_full_bracket.pdf`;
  document.body.appendChild(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
