import type { TournamentReportData } from './tournamentReport';
import { tournamentReportSections } from './tournamentReport';
import { compactScheduleWidths, drawPdfReportPage, pdfReportLayout, type ReportHeader } from './pdfReport';
import { loadReportLogo, printPriceReportBlob, type PriceReportOptions } from './productPriceReport';

export interface AgendaFilters { from: string; to: string; includePending: boolean; }
export function tournamentAgendaGroups(tournaments: TournamentReportData[], filters: AgendaFilters) {
  if (filters.from && filters.to && filters.from > filters.to) throw new Error('La fecha desde debe ser anterior o igual a la fecha hasta.');
  const entries = tournaments.flatMap(tournament => {
    // Reuse the individual report's pair names and playoff references.
    const rows = tournamentReportSections(tournament)[2][0].rows;
    return rows.flatMap(row => {
      const date = row[0] === 'A definir' ? '' : row[0].split('/').reverse().join('-');
      if (date && ((filters.from && date < filters.from) || (filters.to && date > filters.to))) return [];
      const pending = !date || row[1] === 'A definir';
      if (pending && !filters.includePending) return [];
      return [{ date, pending, row: [row[1], tournament.name, row[2], row[3]], displayDate: row[0] }];
    });
  }).sort((a,b) => Number(a.pending)-Number(b.pending) || a.date.localeCompare(b.date) || a.row[0].localeCompare(b.row[0]) || a.row[1].localeCompare(b.row[1]));
  const groups: { title: string; rows: string[][]; pending: boolean }[] = [];
  for (const entry of entries) {
    const weekday = entry.date ? new Date(`${entry.date}T12:00:00`).toLocaleDateString('es-AR',{weekday:'long'}) : '';
    const title = entry.pending ? 'Pendientes de programación' : `${weekday.charAt(0).toUpperCase()+weekday.slice(1)} ${entry.displayDate}`;
    let group = groups[groups.length-1];
    if (group?.title !== title) { group = {title, rows: [], pending: entry.pending}; groups.push(group); }
    group!.rows.push(entry.pending ? [entry.displayDate, ...entry.row] : entry.row);
  }
  return groups;
}

export async function tournamentAgendaPdf(tournaments: TournamentReportData[], options: PriceReportOptions & AgendaFilters, logoData?: string) {
  if (!tournaments.length) throw new Error('Seleccioná al menos un torneo.');
  const groups = tournamentAgendaGroups(tournaments, options);
  if (!groups.length) throw new Error('No hay partidos para los torneos y fechas seleccionados.');
  const [{jsPDF},{autoTable}] = await Promise.all([import('jspdf'),import('jspdf-autotable')]);
  const doc = new jsPDF({format:'a4',unit:'mm',compress:true});
  const date = (value: string) => value ? value.split('-').reverse().join('/') : 'Sin límite';
  const header: ReportHeader = {title:['Agenda general','de torneos'], subtitle:`${options.brand.name}\n${date(options.from)} al ${date(options.to)}\n${tournaments.map(t=>t.name).join(' · ')}`,footer:'Agenda de torneos',date:options.date};
  doc.setProperties({title:'Agenda general de torneos',author:options.brand.name});
  const {tableTop} = pdfReportLayout(doc,header,logoData);
  let y = tableTop;
  for (const group of groups) {
    if (y > 247) { doc.addPage(); y = tableTop; }
    const columns = ['Hora','Torneo / categoría','Zona / ronda','Partido'];
    const baseWidths = group.pending ? [20,12,30,22,96] : [12,32,22,114];
    if (group.pending) columns.unshift('Fecha');
    const widths = compactScheduleWidths(doc,columns,group.rows,baseWidths,9,3);
    autoTable(doc,{
      startY:y, margin:{top:tableTop,bottom:18,left:15,right:15},
      head:[[{content:group.title,colSpan:columns.length,styles:{fillColor:[22,112,74],textColor:255,fontSize:11}}],columns],body:group.rows,
      theme:'plain',styles:{font:'helvetica',fontSize:9,cellPadding:{top:2.5,bottom:2.5,left:1.5,right:1.5},overflow:'linebreak',textColor:[24,37,36]},
      headStyles:{fillColor:[241,245,243],textColor:[24,37,36]},
      columnStyles:Object.fromEntries(widths.map((cellWidth,index)=>[index,{cellWidth}])),
      rowPageBreak:'avoid',showHead:'everyPage',pageBreak:y>tableTop ? 'avoid' : 'auto',
      didParseCell:data=>{
        if(data.section!=='body') return;
        const column = columns[data.column.index];
        const text = data.cell.text.join(' ');
        doc.setFont('helvetica','normal');doc.setFontSize(9);
        const measured = doc.getTextWidth(text);
        const available = widths[data.column.index]-3;
        const fitted = measured>available ? 9*available/measured : 9;
        if(column==='Hora' || column==='Fecha' || fitted>=7.5) {
          data.cell.styles.fontSize=fitted;
          data.cell.styles.overflow='visible';data.cell.text=[text];
        }
      },
    });
    y = (doc as typeof doc & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY + 6;
  }
  const pages = doc.getNumberOfPages();
  for (let page=1;page<=pages;page++) { doc.setPage(page); drawPdfReportPage(doc,header,page,pages,logoData); }
  return doc;
}

export async function exportTournamentAgenda(tournaments: TournamentReportData[], options: PriceReportOptions & AgendaFilters, print: boolean) {
  const logo = await loadReportLogo(options.brand.logo);
  const doc = await tournamentAgendaPdf(tournaments,options,logo);
  if (print) await printPriceReportBlob(doc.output('blob'),'Impresión de agenda general de torneos');
  else doc.save(`agenda-torneos-${options.from || 'general'}.pdf`);
}
