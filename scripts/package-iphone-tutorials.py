"""Package the final tutorial artwork as single-page, shareable PDFs."""
from pathlib import Path
import argparse
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader
from PIL import Image
from reportlab.lib.colors import HexColor, white
from reportlab.pdfbase import pdfmetrics

parser = argparse.ArgumentParser()
parser.add_argument('padel_image', type=Path)
parser.add_argument('r24_image', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
destination = root / 'public' / 'TUTORIAL INSTALAR APP'

def paragraph(pdf, text, x, y, width, size=10, leading=15, color='#526174'):
    pdf.setFillColor(HexColor(color))
    pdf.setFont('Helvetica', size)
    line = ''
    for word in text.split():
        candidate = (line + ' ' + word).strip()
        if pdfmetrics.stringWidth(candidate, 'Helvetica', size) > width:
            pdf.drawString(x, y, line)
            y -= leading
            line = word
        else:
            line = candidate
    if line:
        pdf.drawString(x, y, line)
    return y - leading

def notifications_page(pdf, brand, width, height):
    label = 'R24 Pádel' if brand == 'R24 Padel' else 'Pádel Center'
    logo = root / 'public' / ('logo-r24-padel-transparente.png' if brand == 'R24 Padel' else 'logo-padel-center-transparente.png')
    pdf.setFillColor(white)
    pdf.rect(0, 0, width, height, fill=1, stroke=0)
    pdf.setFillColor(HexColor('#00ad42'))
    pdf.rect(0, height - 6, width, 6, fill=1, stroke=0)
    pdf.drawImage(ImageReader(str(logo)), 32, height - 91, width=140, height=65, preserveAspectRatio=True, anchor='c', mask='auto')
    pdf.setFillColor(HexColor('#0b1c32'))
    pdf.setFont('Helvetica-Bold', 25)
    pdf.drawString(32, height - 124, 'Activá y probá los avisos')
    paragraph(pdf, f'{label} en iPhone | Después de instalar la app', 32, height - 147, width - 64, 12)
    paragraph(pdf, 'Abrí la app desde su ícono de inicio e ingresá a tu cuenta. Para recibir avisos en iPhone necesitás iOS 16.4 o posterior.', 32, height - 174, width - 64, 10)
    sections = [
        ('1', 'Abrí Notificaciones', 'Tocá el menú de tres líneas de la esquina superior izquierda. Después elegí Notificaciones, identificada con una campana.', 'MENÚ DE LA APP', 'Notificaciones', 'Abrí esta sección desde la app instalada.'),
        ('2', 'Activá los avisos', 'Tocá Activar avisos al dispositivo. Cuando el iPhone solicite autorización, elegí Permitir. Si ya dice Desactivar avisos al dispositivo, están activos.', 'NOTIFICACIONES', 'Activar avisos al dispositivo', 'En el permiso del iPhone, tocá Permitir.'),
        ('3', 'Probá una notificación', 'Tocá Probar aviso en este dispositivo. Buscá el aviso en el iPhone o en el Centro de notificaciones. Si no aparece, revisá permisos y Concentración.', 'AVISOS ACTIVOS', 'Probar aviso en este dispositivo', 'No toques Desactivar si querés seguir recibiendo avisos.'),
    ]
    y = height - 368
    for number, title, body, eyebrow, button, caption in sections:
        pdf.setFillColor(HexColor('#f7faf9'))
        pdf.setStrokeColor(HexColor('#d7e7e1'))
        pdf.roundRect(26, y, width-52, 143, 10, fill=1, stroke=1)
        pdf.setFillColor(HexColor('#00ad42'))
        pdf.circle(50, y + 117, 13, fill=1, stroke=0)
        pdf.setFillColor(white)
        pdf.setFont('Helvetica-Bold', 16)
        pdf.drawCentredString(50, y + 111, number)
        pdf.setFillColor(HexColor('#0b1c32'))
        pdf.setFont('Helvetica-Bold', 16)
        pdf.drawString(72, y + 111, title)
        paragraph(pdf, body, 42, y + 82, 282, 10, 15)
        pdf.setFillColor(HexColor('#111c2f'))
        pdf.roundRect(340, y + 18, width - 384, 82, 8, fill=1, stroke=0)
        pdf.setFillColor(HexColor('#bbd5cb'))
        pdf.setFont('Helvetica-Bold', 8)
        pdf.drawString(350, y + 82, eyebrow)
        pdf.setFillColor(HexColor('#168641'))
        pdf.roundRect(349, y + 33, width - 402, 36, 5, fill=1, stroke=0)
        paragraph(pdf, button, 357, y + 55, width - 418, 9, 11, '#ffffff')
        paragraph(pdf, caption, 42, y + 24, 282, 8, 10)
        y -= 154
    paragraph(pdf, 'La prueba verifica que este iPhone pueda mostrar el aviso. Para comprobar la recepción por Internet, el club debe enviar una notificación.', 32, 84, width-64, 9, 13)
    paragraph(pdf, f'Si los permisos están bloqueados: Ajustes > Notificaciones > {label}. Habilitá los avisos y volvé a abrir la app.', 32, 48, width-64, 9, 12)
    pdf.showPage()

for brand, source in [('Padel Center', args.padel_image), ('R24 Padel', args.r24_image)]:
    image_path = destination / f'Tutorial iPhone - {brand} - actualizado.png'
    image_path.write_bytes(source.read_bytes())
    with Image.open(image_path) as artwork:
        width, height = artwork.size
    page_width = 595.276
    page_height = page_width * height / width
    pdf_path = image_path.with_suffix('.pdf')
    pdf = canvas.Canvas(str(pdf_path), pagesize=(page_width, page_height))
    pdf.setTitle(f'Instalar la app en iPhone - {brand}')
    pdf.setAuthor(brand)
    pdf.setSubject('Safari: Compartir, Agregar a inicio y confirmar la instalación')
    pdf.drawImage(ImageReader(str(image_path)), 0, 0, width=page_width, height=page_height)
    pdf.showPage()
    notifications_page(pdf, brand, page_width, page_height)
    pdf.save()
    reader = PdfReader(pdf_path)
    assert len(reader.pages) == 2
    assert abs(float(reader.pages[0].mediabox.height) / float(reader.pages[0].mediabox.width) - height / width) < 0.001
    print(f'{brand}: {width}x{height}; PDF checked: {pdf_path}')
