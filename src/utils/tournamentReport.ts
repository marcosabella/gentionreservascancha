import type { Tournament, TournamentMatch } from '../types';
import { tournamentMatchSideName } from './tournamentMatch';
import { compactScheduleWidths, drawPdfReportPage, pdfReportLayout, type ReportHeader } from './pdfReport';
import { loadReportLogo, printPriceReportBlob, type PriceReportOptions } from './productPriceReport';

export type TournamentReportData = Pick<Tournament,'name'|'pairs'|'zones'|'playoffRounds'|'matches'>;
export const tournamentReportChoices = [
  {id:'roster',label:'Nómina de inscriptos'},
  {id:'zones',label:'Zonas'},
  {id:'schedule',label:'Horarios generales'},
  {id:'scheduleByZone',label:'Horarios por zona'},
] as const;
export type TournamentReportSectionId = typeof tournamentReportChoices[number]['id'];
export interface TournamentReportOptions extends PriceReportOptions { sections?: TournamentReportSectionId[]; }
export interface TournamentReportSection { title: string; columns: string[]; widths: number[]; rows: string[][]; group?: string; }

export function tournamentReportSections(tournament: TournamentReportData): TournamentReportSection[][] {
  const pairs=new Map(tournament.pairs.map(pair=>[pair.id,pair]));
  const names=(id?: string) => {
    if(!id) return 'A definir';
    const pair=pairs.get(id);
    return pair ? `${pair.player1Name} / ${pair.player2Name || 'Compañero pendiente'}` : 'Pareja no disponible';
  };
  const orderedPairs: typeof tournament.pairs = [];
  const included = new Set<string>();
  for(const zone of tournament.zones) {
    for(const id of zone.pairIds) {
      const pair=pairs.get(id);
      if(pair && !included.has(id)) { orderedPairs.push(pair);included.add(id); }
    }
  }
  orderedPairs.push(...tournament.pairs.filter(pair=>!included.has(pair.id)));
  const roster: TournamentReportSection={
    title:'Nómina de inscriptos',columns:['N° pareja','Jugador 1','Jugador 2','Zona'],widths:[18,61,61,40],
    rows:orderedPairs.map((pair,index)=>[String(index+1),pair.player1Name,pair.player2Name || 'Compañero pendiente',
      tournament.zones.filter(zone=>zone.pairIds.includes(pair.id)).map(zone=>zone.name).join(', ') || 'Sin asignar']),
  };
  const zones: TournamentReportSection[]=tournament.zones.map(zone=>({
    title:'Zonas',group:zone.name,columns:['N° pareja','Jugador 1','Jugador 2'],widths:[20,80,80],
    rows:zone.pairIds.map((id,index)=>[String(index+1),pairs.get(id)?.player1Name || 'Pareja no disponible',pairs.get(id)?.player2Name || 'Compañero pendiente']),
  }));
  const unassigned=tournament.pairs.filter(pair=>!tournament.zones.some(zone=>zone.pairIds.includes(pair.id)));
  if(unassigned.length) zones.push({title:'Zonas',group:'Sin zona asignada',columns:['N° pareja','Jugador 1','Jugador 2'],widths:[20,80,80],
    rows:unassigned.map((pair,index)=>[String(index+1),pair.player1Name,pair.player2Name || 'Compañero pendiente'])});
  if(!zones.length) zones.push({title:'Zonas',columns:['Zona','Parejas'],widths:[60,120],rows:[]});
  const date=(value?: string) => value ? value.split('-').reverse().join('/') : 'A definir';
  const score=(match: TournamentMatch) => match.winnerPairId || match.sets.some(set=>set.pair1Games || set.pair2Games)
    ? match.sets.map(set=>`${set.pair1Games}-${set.pair2Games}`).join(' / ') || 'Sin resultado'
    : 'Pendiente';
  const matches=[...tournament.matches].sort((a,b)=>(a.scheduledDate || '9999-12-31').localeCompare(b.scheduledDate || '9999-12-31')
    || (a.scheduledTime || '99:99').localeCompare(b.scheduledTime || '99:99'));
  const scheduleGroup=(group: string, games: TournamentMatch[]): TournamentReportSection=>({
    title:'Horarios por zona',group,columns:['Fecha','Hora','Partido','Resultado'],widths:[22,14,110,34],
    rows:games.map(match=>[date(match.scheduledDate),match.scheduledTime?.slice(0,5) || 'A definir',`${tournamentMatchSideName(match,1,names)} vs. ${tournamentMatchSideName(match,2,names)}`.replace(/\s+/g,' ').trim(),score(match)]),
  });
  const schedule=tournament.zones.map(zone=>scheduleGroup(zone.name,matches.filter(match=>match.stage==='zone' && match.zoneId===zone.id)));
  const unassignedMatches=matches.filter(match=>match.stage==='zone' && !tournament.zones.some(zone=>zone.id===match.zoneId));
  if(unassignedMatches.length) schedule.push(scheduleGroup('Zona sin definir',unassignedMatches));
  for(const round of [...tournament.playoffRounds].sort((a,b)=>a.order-b.order)) {
    const games=matches.filter(match=>match.stage==='playoff' && match.roundId===round.id);
    if(games.length) schedule.push(scheduleGroup(round.name,games));
  }
  const unassignedPlayoff=matches.filter(match=>match.stage==='playoff' && !tournament.playoffRounds.some(round=>round.id===match.roundId));
  if(unassignedPlayoff.length) schedule.push(scheduleGroup('Play off sin ronda',unassignedPlayoff));
  if(!schedule.length) schedule.push(scheduleGroup('Horarios de partidos',[]));
  const stage=(match: TournamentMatch) => match.stage==='zone'
    ? tournament.zones.find(zone=>zone.id===match.zoneId)?.name || 'Zona sin definir'
    : tournament.playoffRounds.find(round=>round.id===match.roundId)?.name || 'Play off sin ronda';
  const general: TournamentReportSection={
    title:'Horarios generales',columns:['Fecha','Hora','Zona / ronda','Partido','Resultado'],widths:[22,14,25,91,28],
    rows:scheduleGroup('',matches).rows.map((row,index)=>[row[0],row[1],stage(matches[index]),row[2],row[3]]),
  };
  return [[roster],zones,[general],schedule];
}

export async function tournamentReportPdf(tournament: TournamentReportData, options: TournamentReportOptions, logoData?: string) {
  const selected=options.sections ?? tournamentReportChoices.map(choice=>choice.id);
  const sections=tournamentReportSections(tournament).map((section,index)=>({section,index}))
    .filter(({index})=>selected.includes(tournamentReportChoices[index].id));
  if(!sections.length) throw new Error('Seleccioná al menos una sección del reporte.');
  const [{jsPDF},{autoTable}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);
  const doc=new jsPDF({format:'a4',unit:'mm',compress:true});
  doc.setProperties({title:`Reporte de torneo - ${tournament.name}`,author:options.brand.name});
  const pageHeaders=new Map<number,ReportHeader>();
  for(const [reportIndex,{section,index:sectionIndex}] of sections.entries()) {
    if(reportIndex) doc.addPage();
    const header: ReportHeader={title:['Reporte de torneo',section[0].title],subtitle:tournament.name,footer:'Reporte de torneo',date:options.date};
    const {tableTop}=pdfReportLayout(doc,header,logoData);
    let y=tableTop;
    for(const group of section) {
      if(y>247) {doc.addPage();y=tableTop;}
      const widths = sectionIndex>=2 ? compactScheduleWidths(doc,group.columns,group.rows,group.widths,9.5,3) : group.widths;
      const heading=group.group ? [[{content:group.group,colSpan:group.columns.length,styles:{fillColor:[22,112,74] as [number,number,number],textColor:255,fontSize:12}}],group.columns] : [group.columns];
      autoTable(doc,{
        startY:y,margin:{top:tableTop,bottom:18,left:15,right:15},
        head:heading,body:group.rows.length ? group.rows : [[{content:sectionIndex===0 ? 'No hay parejas inscriptas.' : sectionIndex===1 ? 'No hay parejas asignadas a esta zona.' : 'No hay partidos cargados.',colSpan:group.columns.length}]],
        theme:'plain',styles:{font:'helvetica',fontSize:sectionIndex>=2 ? 9.5 : 10,cellPadding:sectionIndex>=2 ? {top:3,right:1.5,bottom:3,left:1.5} : 3,lineWidth:0,textColor:[24,37,36],overflow:'linebreak'},
        headStyles:{fillColor:[241,245,243],textColor:[24,37,36]},
        columnStyles:Object.fromEntries(widths.map((width,index)=>[index,{cellWidth:width}])),
        // Keep a zone or its schedule together if it fits on a fresh page.
        // Oversized groups may continue without adding a blank page.
        pageBreak:sectionIndex>0 && y>tableTop ? 'avoid' : 'auto',
        rowPageBreak:'avoid',showHead:'everyPage',
        didParseCell:data=>{
          if(sectionIndex>=2 && data.section==='body' && ['Fecha','Hora','Zona / ronda','Partido','Resultado'].includes(group.columns[data.column.index])) {
            const text=data.cell.text.join(' ');
            const fontSize=data.cell.styles.fontSize;
            doc.setFont('helvetica','normal');doc.setFontSize(fontSize);
            const width=doc.getTextWidth(text);
            const available=widths[data.column.index]-3;
            data.cell.styles.fontSize=width>available ? fontSize*available/width : fontSize;
            data.cell.styles.overflow='visible';
            data.cell.text=[text];
          }
        },
        didDrawPage:()=>{pageHeaders.set(doc.getCurrentPageInfo().pageNumber,header);},
      });
      y=(doc as typeof doc & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY+8;
    }
  }
  const pages=doc.getNumberOfPages();
  for(let page=1;page<=pages;page++) {
    doc.setPage(page);
    drawPdfReportPage(doc,pageHeaders.get(page)!,page,pages,logoData);
  }
  return doc;
}

export async function exportTournamentReport(tournament: TournamentReportData, options: TournamentReportOptions, print=false): Promise<void> {
  const logo=await loadReportLogo(options.brand.logo);
  const doc=await tournamentReportPdf(tournament,options,logo);
  if(print) await printPriceReportBlob(doc.output('blob'),'Impresión del reporte de torneo');
  else {
    const slug=tournament.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    doc.save(`torneo-${slug || 'reporte'}.pdf`);
  }
}
