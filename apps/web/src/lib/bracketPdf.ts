type PdfMatch={id:string;round_no:number;slot_no:number;home_team_id:string|null;away_team_id:string|null;game_id?:string|null;status:string;stage_code?:string;group_no?:number|null};
type PdfGame={id:string;home_score:number;away_score:number;status:string};
type PdfStanding={teamId:string;name:string;wins:number;losses:number;pointsFor:number;pointsAgainst:number};
type PdfGroup={groupNo:number;rows:PdfStanding[]};
type BracketPdfInput={competitionName:string;matches:PdfMatch[];games:PdfGame[];teamNames:Record<string,string>;groupStandings:PdfGroup[]};

const printable=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7e]/g,'?');
const pdfText=(value:string)=>printable(value).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
const truncate=(value:string,max:number)=>{const text=printable(value);return text.length>max?`${text.slice(0,max-1)}…`:text;};

function makePdf(pages:{width:number;height:number;content:string}[]):Blob{
  const objects:string[]=[];
  const add=(value:string)=>{objects.push(value);return objects.length;};
  const catalogId=add('');
  const pagesId=add('');
  const fontId=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds:number[]=[];
  for(const page of pages){
    const stream=page.content;
    const contentId=add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId=add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  objects[catalogId-1]=`<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId-1]=`<< /Type /Pages /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let pdf='%PDF-1.4\n%EO2MATE\n';
  const offsets=[0];
  objects.forEach((object,index)=>{offsets.push(pdf.length);pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xrefOffset=pdf.length;
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1))pdf+=`${String(offset).padStart(10,'0')} 00000 n \n`;
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([pdf],{type:'application/pdf'});
}

export function downloadFullBracketPdf({competitionName,matches,games,teamNames,groupStandings}:BracketPdfInput){
  if(!matches.length)return;
  const pages:{width:number;height:number;content:string}[]=[];
  const margin=36;
  if(groupStandings.length){
    const columns=Math.min(4,groupStandings.length);
    const gap=12;
    const width=842;
    const cardWidth=(width-margin*2-gap*(columns-1))/columns;
    const groupRows:Array<{groups:PdfGroup[];height:number}>=[];
    for(let index=0;index<groupStandings.length;index+=columns){
      const groups=groupStandings.slice(index,index+columns);
      const height=Math.max(...groups.map(group=>34+Math.max(1,group.rows.length)*18));
      groupRows.push({groups,height});
    }
    const pageHeight=margin+46+groupRows.reduce((total,row)=>total+row.height+14,0)+margin;
    let content='';
    const txt=(x:number,top:number,value:string,size=10,bold=false)=>{content+=`BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${(pageHeight-top-size).toFixed(2)} Tm (${pdfText(value)}) Tj ET\n`;};
    const rect=(x:number,top:number,w:number,h:number,fill=true)=>{content+=`0.88 0.91 0.95 RG 0.97 0.98 0.99 rg 0.7 w ${x.toFixed(2)} ${(pageHeight-top-h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fill?'B':'S'}\n`;};
    txt(margin,margin,truncate(`${competitionName} · Group standings`,100),18,true);
    let top=margin+42;
    for(const row of groupRows){
      row.groups.forEach((group,column)=>{
        const x=margin+column*(cardWidth+gap);
        rect(x,top,cardWidth,row.height);
        txt(x+8,top+8,`Group ${String.fromCharCode(64+group.groupNo)}`,11,true);
        txt(x+8,top+24,'TEAM     W-L     PF   PA    DIFF',7,true);
        group.rows.forEach((standing,index)=>{
          const difference=standing.pointsFor-standing.pointsAgainst;
          const rowText=`${truncate(standing.name,14).padEnd(14)} ${String(standing.wins).padStart(2)}-${String(standing.losses).padEnd(2)} ${String(standing.pointsFor).padStart(4)} ${String(standing.pointsAgainst).padStart(4)} ${difference>=0?'+':''}${difference}`;
          txt(x+8,top+39+index*18,rowText,7);
        });
      });
      top+=row.height+14;
    }
    pages.push({width,height:pageHeight,content});
  }

  const roundNumbers=Array.from(new Set(matches.map(match=>match.round_no))).sort((a,b)=>a-b);
  const columnWidth=218;
  const columnGap=28;
  const cardHeight=62;
  const cardGap=10;
  const maxMatches=Math.max(1,...roundNumbers.map(round=>matches.filter(match=>match.round_no===round).length));
  const width=margin*2+roundNumbers.length*columnWidth+Math.max(0,roundNumbers.length-1)*columnGap;
  const height=margin+62+maxMatches*(cardHeight+cardGap)+margin;
  let content='';
  const pdfY=(top:number)=>height-top;
  const txt=(x:number,top:number,value:string,size=9,bold=false)=>{content+=`BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${(pdfY(top)-size).toFixed(2)} Tm (${pdfText(value)}) Tj ET\n`;};
  const rect=(x:number,top:number,w:number,h:number,fill:boolean)=>{content+=`0.84 0.88 0.92 RG ${fill?'0.99 0.995 1 rg':'0.2 0.25 0.32 RG'} 0.8 w ${x.toFixed(2)} ${(height-top-h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fill?'B':'S'}\n`;};
  const line=(x1:number,t1:number,x2:number,t2:number)=>{content+=`0.56 0.63 0.71 RG 1 w ${x1.toFixed(2)} ${pdfY(t1).toFixed(2)} m ${x2.toFixed(2)} ${pdfY(t2).toFixed(2)} l S\n`;};
  txt(margin,margin,truncate(`${competitionName} · Full bracket`,100),18,true);
  txt(margin,margin+27,`All tournament rounds: ${roundNumbers[0]??0} to ${roundNumbers[roundNumbers.length-1]??0}`,10);
  const top=margin+60;
  const roundCenters=new Map<number,Map<number,number>>();
  const knockoutRounds=roundNumbers.filter(round=>matches.some(match=>match.round_no===round&&match.stage_code!=='GROUP'));
  const firstKnockout=knockoutRounds[0];
  if(firstKnockout!==undefined){
    const initial=matches.filter(match=>match.round_no===firstKnockout).sort((a,b)=>a.slot_no-b.slot_no);
    const usable=maxMatches*(cardHeight+cardGap);
    const centers=new Map<number,number>();
    initial.forEach((match,index)=>centers.set(match.slot_no,top+(index+0.5)*(usable/Math.max(1,initial.length))));
    roundCenters.set(firstKnockout,centers);
    for(let index=1;index<knockoutRounds.length;index++){
      const previous=roundCenters.get(knockoutRounds[index-1])??new Map<number,number>();
      const nextRound=knockoutRounds[index];
      const nextCenters=new Map<number,number>();
      matches.filter(match=>match.round_no===nextRound).forEach(match=>{
        const a=previous.get(match.slot_no*2-1);const b=previous.get(match.slot_no*2);
        if(a!==undefined&&b!==undefined)nextCenters.set(match.slot_no,(a+b)/2);
        else if(a!==undefined||b!==undefined)nextCenters.set(match.slot_no,(a??b)!);
      });
      roundCenters.set(nextRound,nextCenters);
    }
  }
  const gameById=new Map(games.map(game=>[game.id,game]));
  const matchCenter=(match:PdfMatch,index:number,count:number)=>{
    const fixed=roundCenters.get(match.round_no)?.get(match.slot_no);
    return fixed??top+(index+0.5)*(maxMatches*(cardHeight+cardGap)/Math.max(1,count));
  };
  roundNumbers.forEach((round,roundIndex)=>{
    const x=margin+roundIndex*(columnWidth+columnGap);
    const roundMatches=matches.filter(match=>match.round_no===round).sort((a,b)=>a.slot_no-b.slot_no);
    const isGroup=roundMatches.some(match=>match.stage_code==='GROUP');
    const roundName=isGroup?`Group Stage · Round ${round}`:round===roundNumbers[roundNumbers.length-1]?'Championship':round===roundNumbers[roundNumbers.length-2]?'Semifinals':round===roundNumbers[roundNumbers.length-3]?'Quarterfinals':`Round ${round}`;
    txt(x,margin+47,`ROUND ${round}`,8,true);
    txt(x,margin+61,truncate(roundName,30),11,true);
    txt(x,margin+77,`${roundMatches.length} ${roundMatches.length===1?'match':'matches'}`,8);
    roundMatches.forEach((match,index)=>{
      const center=matchCenter(match,index,roundMatches.length);
      const cardTop=center-cardHeight/2;
      rect(x,cardTop,columnWidth,cardHeight,true);
      txt(x+8,cardTop+7,match.stage_code==='GROUP'?`GROUP ${match.group_no??'-'} · MATCH ${match.slot_no}`:`MATCH ${match.slot_no}`,7,true);
      const home=match.home_team_id?teamNames[match.home_team_id]??'Team TBD':'To be decided';
      const away=match.away_team_id?teamNames[match.away_team_id]??'Team TBD':'To be decided';
      const game=match.game_id?gameById.get(match.game_id):undefined;
      const score=game?`${game.home_score} - ${game.away_score}`:'-';
      txt(x+8,cardTop+23,truncate(home,24),8,game?.status==='FINAL'&&game.home_score>game.away_score);
      txt(x+columnWidth-54,cardTop+23,score,8);
      txt(x+8,cardTop+40,truncate(away,24),8,game?.status==='FINAL'&&game.away_score>game.home_score);
      txt(x+columnWidth-54,cardTop+40,game?.status??match.status,7);
    });
  });
  for(let index=0;index<knockoutRounds.length-1;index++){
    const fromRound=knockoutRounds[index];const toRound=knockoutRounds[index+1];
    const fromX=margin+(roundNumbers.indexOf(fromRound)+1)*columnWidth+roundNumbers.indexOf(fromRound)*columnGap;
    const toX=margin+roundNumbers.indexOf(toRound)*(columnWidth+columnGap);
    for(const match of matches.filter(item=>item.round_no===fromRound)){
      const center=roundCenters.get(fromRound)?.get(match.slot_no);if(center===undefined)continue;
      const nextCenter=roundCenters.get(toRound)?.get(Math.ceil(match.slot_no/2));if(nextCenter===undefined)continue;
      const middle=(fromX+toX)/2;
      line(fromX,center,middle,center);line(middle,center,middle,nextCenter);line(middle,nextCenter,toX,nextCenter);
    }
  }
  pages.push({width,height,content});
  const blob=makePdf(pages);
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=`${printable(competitionName).replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_|_$/g,'')||'competition'}_full_bracket.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
