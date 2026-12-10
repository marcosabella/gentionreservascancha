import type { jsPDF } from 'jspdf';

export interface ReportHeader {
  title: string[];
  subtitle?: string;
  footer: string;
  date?: Date;
}

// Fit short schedule fields to their contents and give the remaining space to the match.
export function compactScheduleWidths(doc: jsPDF, columns: string[], rows: string[][], widths: number[], fontSize: number, padding: number) {
  const result = [...widths];
  const limits: Record<string, [number, number]> = {'Fecha':[19,22],'Hora':[12,15],'Zona / ronda':[20,28]};
  for (const [index,column] of columns.entries()) {
    const limit = limits[column];
    if (!limit) continue;
    doc.setFontSize(fontSize);
    doc.setFont('helvetica','bold');
    let measured = doc.getTextWidth(column);
    doc.setFont('helvetica','normal');
    for (const row of rows) measured = Math.max(measured,doc.getTextWidth(row[index] || ''));
    result[index] = Math.min(limit[1],Math.max(limit[0],measured+padding));
  }
  const matchIndex = columns.indexOf('Partido');
  if (matchIndex>=0) result[matchIndex] += widths.reduce((a,b)=>a+b,0)-result.reduce((a,b)=>a+b,0);
  return result;
}

export function pdfReportLayout(doc: jsPDF, header: ReportHeader, logoData?: string) {
  const textX = logoData ? 112 : 15;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const subtitle: string[] = header.subtitle ? doc.splitTextToSize(header.subtitle, 195-textX) : [];
  const subtitleY = 20 + Math.max(header.title.length-1, 0)*6.5 + 10.5;
  const bottom = Math.max(43, subtitleY + Math.max(subtitle.length-1, 0)*4 + 6);
  return {textX, subtitle, subtitleY, bottom, tableTop: bottom+14};
}

export function drawPdfReportPage(doc: jsPDF, header: ReportHeader, page: number, pages: number, logoData?: string) {
  const layout = pdfReportLayout(doc,header,logoData);
  if(logoData) {
    const image=doc.getImageProperties(logoData);
    const ratio=Math.min(38/image.width,25/image.height);
    doc.addImage(logoData,'PNG',15,11,image.width*ratio,image.height*ratio);
  }
  doc.setTextColor(24,37,36);doc.setFont('helvetica','bold');doc.setFontSize(16);
  doc.text(header.title,layout.textX,20,{lineHeightFactor:1.15,maxWidth:195-layout.textX});
  if(layout.subtitle.length) {
    doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(83,99,96);
    doc.text(layout.subtitle,layout.textX,layout.subtitleY);
  }
  doc.setDrawColor(22,112,74);doc.setLineWidth(0.7);doc.line(15,layout.bottom,195,layout.bottom);
  doc.setDrawColor(220,228,224);doc.setLineWidth(0.2);doc.line(15,282,195,282);
  doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(83,99,96);
  doc.text(`${header.footer} | ${(header.date ?? new Date()).toLocaleDateString('es-AR')}`,15,288);
  doc.text(`Página ${page} de ${pages}`,195,288,{align:'right'});
}
