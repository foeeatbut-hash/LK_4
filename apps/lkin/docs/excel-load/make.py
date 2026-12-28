"""Образцы шаблонов из списка позиций: python3 make.py [positions.json]. По умолчанию выдуманные из positions.example.json"""
import json, sys, collections, re, openpyxl
from openpyxl.styles import Font,PatternFill,Alignment,Border,Side
from openpyxl.utils import get_column_letter as L
from openpyxl.worksheet.datavalidation import DataValidation
import pathlib
HERE=pathlib.Path(__file__).parent
P=json.load(open(sys.argv[1] if len(sys.argv)>1 else HERE/'positions.example.json'))
F='Arial'; Y=PatternFill('solid',fgColor='FFF6CC'); G=PatternFill('solid',fgColor='F1F3F5'); H=PatternFill('solid',fgColor='1F4E5F'); U=PatternFill('solid',fgColor='DDE8EC')
B=Border(bottom=Side(style='thin',color='D5DADD'),right=Side(style='thin',color='E6E9EB'))
def positions():
    by=collections.OrderedDict()
    for p in P:
        if p['unit']: by.setdefault(p['unit'],[]).append(p)
    out=[]
    for u,els in by.items():
        out.append(('u:'+u,u,'Установка','',u,'',None))
        c=collections.Counter()
        tot=collections.Counter(e['name'] for e in els)
        for e in els:
            c[e['name']]+=1
            out.append(('p:'+e['pid'],u,e['name'],str(c[e['name']]) if tot[e['name']]>1 else '',e['kks'],e['spec'],e))
    return out
def head(ws,row,cols,yellow):
    for j,(t,w) in enumerate(cols,1):
        c=ws.cell(row,j,t); c.font=Font(name=F,bold=True,color='FFFFFF'); c.fill=H; c.alignment=Alignment(vertical='center',wrap_text=True)
        ws.column_dimensions[L(j)].width=w
    ws.row_dimensions[row].height=32
def title(ws,t,lines):
    ws['A1']=t; ws['A1'].font=Font(name=F,bold=True,size=14)
    for i,x in enumerate(lines,2): ws.cell(i,1,x).font=Font(name=F,size=10,color='444444')
def tags(path,rows,filled):
    wb=openpyxl.Workbook(); ws=wb.active; ws.title='Теги'
    title(ws,'Теги элементов',['Заполняйте жёлтый столбец. Одна строка: один элемент установки. Можно полностью (10ABC01_KT10) или коротко (_KT10).',
      'Пустая ячейка ничего не меняет. Чтобы снять тег, напишите СНЯТЬ. Строки можно сортировать, фильтровать и удалять.',
      '№ отличает одинаковые элементы одной установки. Элемента нет в списке? Допишите строку внизу: тег установки, название, тег.'])
    head(ws,6,[('Тег установки',20),('Элемент',52),('№',6),('Тег элемента',28),('Характеристика',26),('Примечание',28),('Код строки',12)],4)
    s=wb.create_sheet('_lk'); s.append(['LK-in','tags','version',1,'project','ПРИМЕР']); s.append(['id','unit','name','no','tag'])
    for i,u,n,k,t,sp,_ in rows:
        cur=t if (n=='Установка' or filled(u)) else ''
        ws.append([u,n,k,cur,sp,'',i]); s.append([i,u,n,k,cur])
    for r in ws.iter_rows(min_row=7,max_row=ws.max_row,max_col=7):
        un=r[1].value=='Установка'
        for c in r:
            c.number_format='@'; c.font=Font(name=F,size=10,bold=un); c.border=B; c.fill=Y if c.column==4 else (U if un else G if c.column in(5,) else PatternFill())
            if isinstance(c.value,str): c.data_type='s'
    for r in s.iter_rows():
        for c in r: c.number_format='@'
    ws.column_dimensions['G'].hidden=True; s.sheet_state='veryHidden'
    ws.freeze_panes='C7'; ws.auto_filter.ref=f'A6:G{ws.max_row}'
    ws.page_setup.orientation='landscape'; ws.page_setup.fitToWidth=1; ws.page_setup.fitToHeight=0; ws.sheet_properties.pageSetUpPr.fitToPage=True
    wb.save(path)
def equip(path,rows):
    wb=openpyxl.Workbook(); wb.remove(wb.active)
    s=wb.create_sheet('_lk'); s.append(['LK-in','equipment','version',1,'project','ПРИМЕР']); s.append(['id','sheet','unit','name','no','values'])
    K=[('Вентиляторы',lambda n:n.lower().startswith('вентилятор'),['Марка','Расход, м³/ч','Напор, Па','Мощность двигателя, кВт','Обороты, об/мин']),
       ('Фильтры',lambda n:'фильтр' in n.lower(),['Марка','Класс','Начальное сопротивление, Па','Конечное сопротивление, Па']),
       ('Клапаны',lambda n:'клапан' in n.lower(),['Марка','Ширина, мм','Высота, мм','Привод','Напряжение привода, В']),
       ('Теплообменники',lambda n:'воздухоохладитель' in n.lower() or 'воздухонагреватель' in n.lower(),['Марка','Мощность, кВт','Температура на входе, °C','Температура на выходе, °C'])]
    for name,f,ch in K:
        ws=wb.create_sheet(name)
        title(ws,name,['Заполняйте жёлтые столбцы, единицы измерения стоят в заголовке. Пустая ячейка ничего не меняет, стереть значение: СНЯТЬ.','Тег здесь только для справки: теги меняются через шаблон «Теги».'])
        cols=[('Тег установки',20),('Элемент',46),('№',6),('Тег элемента',26)]+[(c,18 if c!='Марка' else 30) for c in ch]+[('Код строки',12)]
        head(ws,5,cols,4); n=len(cols)
        for i,u,nn,k,t,sp,e in rows:
            if not e or not f(nn): continue
            v=['']*len(ch)
            m=re.search(r'([\d ]+) м³/ч',sp); q=re.search(r'([\d ]+) Па',sp)
            if name=='Вентиляторы':
                if m: v[1]=int(m[1].replace(' ',''))
                if q: v[2]=int(q[1].replace(' ',''))
            if name=='Фильтры' and re.fullmatch(r'[A-Z]+\d+',sp): v[1]=sp
            ws.append([u,nn,k,t if u==rows[0][1] else '']+v+[i]); s.append([i,name,u,nn,k,json.dumps(v,ensure_ascii=False)])
        for r in ws.iter_rows(min_row=6,max_row=ws.max_row,max_col=n):
            for c in r:
                c.font=Font(name=F,size=10); c.border=B; y=4<c.column<n; c.fill=Y if y else G if c.column==4 else PatternFill()
                if not y or ws.cell(5,c.column).value in('Марка','Класс','Привод'): c.number_format='@'
                else: c.number_format='#,##0.##' if False else 'General'
        nums=[j for j in range(5,n) if ',' in ws.cell(5,j).value]
        dv=DataValidation(type='decimal',operator='between',formula1='-1000000',formula2='10000000',allow_blank=True,showErrorMessage=True,errorStyle='warning',errorTitle='Нужно число',error='В этом столбце число без единиц измерения.')
        ws.add_data_validation(dv)
        for j in nums: dv.add(f'{L(j)}6:{L(j)}{ws.max_row}')
        ws.column_dimensions[L(n)].hidden=True; ws.freeze_panes='C6'; ws.auto_filter.ref=f'A5:{L(n)}{ws.max_row}'
        ws.page_setup.orientation='landscape'; ws.page_setup.fitToHeight=0; ws.sheet_properties.pageSetUpPr.fitToPage=True
    s.sheet_state='veryHidden'; wb.move_sheet('_lk',10); wb.active=0; wb.save(path)
if __name__=='__main__':
    A=positions(); us=[]
    [us.append(r[1]) for r in A if r[1] not in us]
    pick=us[:12]
    R=[r for u in pick for r in A if r[1]==u]
    print(pick,len(R))
    tags(HERE/'Шаблон Теги.xlsx',R,lambda u:u==pick[0]); equip(HERE/'Шаблон Оборудование.xlsx',R)
