"""Create four-page mobile guides using the Android guides' A4 layout."""
from pathlib import Path
import argparse
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor, Color, white
from reportlab.lib.utils import ImageReader
from reportlab.lib.pagesizes import A4
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
DEST = PUBLIC / 'TUTORIAL INSTALAR APP'
pdfmetrics.registerFont(TTFont('Segoe', 'C:/Windows/Fonts/segoeui.ttf'))
pdfmetrics.registerFont(TTFont('SegoeBold', 'C:/Windows/Fonts/segoeuib.ttf'))
W, H = A4
INK, MUTED = '#172633', '#536779'

def text(c, value, x, y, size=10.6, bold=False, color=INK):
    c.setFont('SegoeBold' if bold else 'Segoe', size)
    c.setFillColor(HexColor(color))
    c.drawString(x, y, value)

def paragraph(c, value, x, y, width, size=10.6, leading=15.6, color=MUTED):
    line = ''
    for word in value.split():
        trial = (line + ' ' + word).strip()
        if pdfmetrics.stringWidth(trial, 'Segoe', size) > width:
            text(c, line, x, y, size, color=color)
            y -= leading
            line = word
        else:
            line = trial
    text(c, line, x, y, size, color=color)
    return y - leading

def cropped_image(c, path, box, x, y, width, height):
    # Clip in PDF space; the original artwork stays unchanged.
    with Image.open(path) as image:
        iw, ih = image.size
    left, top, right, bottom = box
    scale = min(width / (right-left), height / (bottom-top))
    draw_w, draw_h = (right-left)*scale, (bottom-top)*scale
    ox, oy = x+(width-draw_w)/2, y+(height-draw_h)/2
    c.saveState()
    clip = c.beginPath()
    clip.rect(ox, oy, draw_w, draw_h)
    c.clipPath(clip, stroke=0)
    c.drawImage(str(path), ox-left*scale, oy-(ih-bottom)*scale, width=iw*scale, height=ih*scale, mask='auto')
    c.restoreState()

def screen(c, path, page):
    with Image.open(path) as image:
        iw, ih = image.size
    scale = min(260/iw, 460/ih)
    sw, sh = iw*scale, ih*scale
    x, y = 432-sw/2, H-264-sh
    c.setFillColor(HexColor('#dfe7e3'))
    c.roundRect(x-5, y-5, sw+10, sh+10, 14, fill=1, stroke=0)
    c.drawImage(str(path), x, y, width=sw, height=sh)
    # Same bright outline used by the Android tutorials to mark the action.
    targets = {1:(0.64,0.135,0.28,0.07), 2:(0.04,0.545,0.55,0.065), 3:(0.10,0.32,0.59,0.065), 4:(0.10,0.435,0.65,0.065)}
    lx, top, rw, rh = targets[page]
    c.setStrokeColor(HexColor('#86e600'))
    c.setLineWidth(2)
    c.roundRect(x+sw*lx, y+sh*(1-top-rh), sw*rw, sh*rh, 6, fill=0, stroke=1)

def make(brand, slug, r24_screens=None, platform='iPhone'):
    r24 = slug == 'r24'
    android = platform == 'Android'
    accent = '#5b6c00' if r24 else '#149c48'
    stripe = '#d9f23d' if r24 else '#149c48'
    tint = '#f7f8e8' if r24 else '#eef7f1'
    logo = PUBLIC / ('logo-r24-padel-transparente.png' if r24 else 'logo-padel-center-transparente.png')
    poster = DEST / ('Tutorial iPhone - R24 Padel - actualizado.png' if r24 else 'Tutorial iPhone - Padel Center - actualizado.png')
    pages = [
        ('Instale la app en iPhone', 'Sus reservas, a un toque desde la pantalla de inicio.', [
            ('Abra el sitio en Safari', f'Desde su iPhone, abra Safari e ingrese al enlace de reservas de {brand} compartido por el club.'),
            ('Toque Compartir', 'Busque el cuadrado con la flecha hacia arriba. En el menú de Safari, seleccione “Agregar a inicio” o “Añadir a pantalla de inicio”.'),
            ('Confirme con “Agregar”', 'Revise el nombre de la app. Si aparece “Abrir como app web”, active esa opción y toque “Agregar”.')],
            'DESPUÉS DE INSTALAR', f'Busque el ícono de {brand} en su iPhone y abra la app. Ingrese a su cuenta para continuar con la configuración de avisos.'),
        ('Abra las notificaciones', 'Configure los avisos desde el menú de la aplicación.', [
            (f'Abra {brand}', 'Ingrese a la app instalada. Si se solicita, inicie sesión con su cuenta.'),
            ('Despliegue el menú', 'Toque el ícono de tres líneas ubicado en la esquina superior izquierda.'),
            ('Seleccione “Notificaciones”', 'En el menú lateral, toque la opción Notificaciones, identificada con una campana.')],
            'SIGUIENTE PASO', 'Al abrir esta sección verá las opciones para recibir avisos del club y recordatorios de sus turnos.'),
        ('Active los avisos', 'Habilite las notificaciones en el dispositivo que utiliza.', [
            ('Active las notificaciones', 'En la sección Notificaciones, toque “Activar avisos al dispositivo”.'),
            ('Autorice los permisos', 'Si el iPhone solicita permiso para mostrar notificaciones, seleccione “Permitir”.'),
            ('Compruebe la activación', 'Al finalizar, el botón cambiará a “Desactivar avisos al dispositivo”, como se ve en el paso siguiente.')],
            'CONFIGURACIÓN DEL DISPOSITIVO', 'Realice esta activación desde la app instalada en el iPhone donde desea recibir los avisos. Necesita iOS 16.4 o posterior. Luego continúe con la prueba.'),
        ('Pruebe las notificaciones', 'Verifique que su iPhone pueda mostrar los avisos.', [
            ('Envíe una prueba', 'Toque “Probar aviso en este dispositivo”, el botón destacado en la imagen.'),
            ('Revise el aviso', 'Compruebe que aparezca una notificación en el iPhone. También puede revisar el Centro de notificaciones de iOS.'),
            ('Mantenga los avisos activos', 'Si ve “Desactivar avisos al dispositivo”, la activación ya está realizada. No necesita tocar ese botón.')],
            'ALCANCE DE ESTA PRUEBA', 'Esta prueba comprueba la visualización en el celular. La recepción por Internet se verifica con un mensaje enviado por la administración del club.'),
    ]
    if android:
        pages[0] = ('Instale la app en Android', 'Sus reservas, a un toque desde la pantalla de inicio.', [
            ('Abra el sitio en Chrome', f'Desde su celular Android, abra Google Chrome e ingrese al enlace de reservas de {brand} compartido por el club.'),
            ('Ingrese a su cuenta', 'Acceda con su usuario para ver el panel de jugador que se muestra en la imagen.'),
            ('Toque “Instalar app”', 'Presione el botón destacado y confirme la instalación cuando el dispositivo lo solicite.')],
            'DESPUÉS DE INSTALAR', f'Busque el ícono de {brand} en su celular y abra la app para continuar con la configuración de avisos.')
        title, subtitle, steps, note_title, note = pages[2]
        steps[1] = ('Autorice los permisos', 'Si el celular solicita permiso para mostrar notificaciones, seleccione “Permitir”.')
        pages[2] = (title, subtitle, steps, note_title, 'Realice esta activación en el celular donde desea recibir los avisos. Luego continúe con la prueba de visualización.')
        title, subtitle, steps, note_title, note = pages[3]
        steps[1] = ('Revise el aviso', 'Compruebe que aparezca una notificación en el celular. También puede revisar el panel de notificaciones de Android.')
        pages[3] = (title, 'Verifique que su celular pueda mostrar los avisos.', steps, note_title, note)
    output = DEST / (f'Tutorial Android - {"R24 Padel" if r24 else "Padel Center"}.pdf' if android else f'Tutorial iPhone - {"R24 Padel" if r24 else "Padel Center"} - actualizado.pdf')
    c = canvas.Canvas(str(output), pagesize=A4)
    c.setTitle(f'{platform} - Instalación y avisos - {brand}')
    c.setAuthor(brand)
    for number, (title, subtitle, steps, note_title, note) in enumerate(pages, 1):
        c.setFillColor(HexColor(stripe))
        c.rect(0,H-5,W,5,fill=1,stroke=0)
        with Image.open(logo) as im:
            lw,lh = im.size
        scale = min(144/lw,70/lh)
        c.drawImage(str(logo),40,H-99,width=lw*scale,height=lh*scale,mask='auto')
        text(c,'GUÍA PARA CLIENTES',370,H-53,10,True,accent)
        text(c,'Android · Instalación y avisos' if android else 'iPhone (iOS) · Instalación y avisos',370,H-71,9,color=MUTED)
        c.setStrokeColor(HexColor('#dfe7e3'))
        c.setLineWidth(.7)
        c.line(40,H-116,W-40,H-116)
        for i,label in enumerate(['Instalar','Abrir menú','Activar avisos','Probar'],1):
            x=49+(i-1)*132
            c.setFillColor(HexColor(accent if i==number else '#e8efeb'))
            c.circle(x,H-144,9.5,fill=1,stroke=0)
            text(c,str(i),x-3,H-147.5,10,True,'#ffffff' if i==number else MUTED)
            text(c,label,x+17,H-147,9,i==number,INK if i==number else MUTED)
        text(c,title,40,H-205,25,True)
        text(c,subtitle,40,H-232,11,color=MUTED)
        y=H-287
        for i,(step_title,body) in enumerate(steps,1):
            c.setFillColor(HexColor(tint))
            c.roundRect(40,y-13,22,22,7,fill=1,stroke=0)
            text(c,str(i),47,y-2,10,True,accent)
            text(c,step_title,73,y,11.3,True)
            y=paragraph(c,body,73,y-20,204)-28
        c.setFillColor(HexColor(tint))
        c.roundRect(40,H-724,238,120,10,fill=1,stroke=0)
        c.setFillColor(HexColor(accent))
        c.rect(40,H-724,3,120,fill=1,stroke=0)
        text(c,note_title,53,H-626,8.2,True,accent)
        paragraph(c,note,53,H-648,212,10.1,14.8,INK)
        if number==1 and not android:
            c.setFillColor(HexColor('#dfe7e3'))
            c.roundRect(300,H-729,264,470,14,fill=1,stroke=0)
            c.setFillColor(white)
            c.roundRect(305,H-724,254,460,10,fill=1,stroke=0)
            cropped_image(c,poster,(55,405 if r24 else 401,516,825 if r24 else 797),309,H-485,246,212)
            cropped_image(c,poster,(568,935 if r24 else 910,1029,1350 if r24 else 1328),309,H-716,246,212)
        else:
            path = r24_screens[number-1 if android else number-2] if r24 else DEST/f'{number}.jpeg'
            screen(c,path,number)
        text(c,'PASO A PASO',309,H-746,8,True,accent)
        text(c, 'Safari · Compartir y Agregar a inicio' if number==1 and not android else f'Captura {number} · Botón u opción destacada',309,H-762,8,color=MUTED)
        c.setStrokeColor(HexColor('#dfe7e3'))
        c.line(40,49,W-40,49)
        text(c,f'{brand.upper()}  /  SISTEMA DE RESERVAS',40,26,8,True,MUTED)
        text(c,f'{number:02d} / 04',516,27,9,True,accent)
        c.showPage()
    c.save()
    reader=PdfReader(output)
    assert len(reader.pages)==4
    all_text=' '.join(p.extract_text() for p in reader.pages)
    assert ('iPhone' not in all_text and 'iOS' not in all_text) if android else 'Android' not in all_text
    assert 'Pura Vida' not in all_text
    assert brand in all_text
    print(output)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('r24_screens',nargs=3,type=Path)
    args=parser.parse_args()
    make('Pádel Center','padel')
    make('R24 Pádel','r24',args.r24_screens)
