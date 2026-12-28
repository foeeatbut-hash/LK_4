"""Пробный разбор шаблона «Теги»: шаблон -> план изменений. Проверяет правила из документа, это не код LK-in."""
import re, collections, openpyxl
CYR=str.maketrans('АВЕКМНОРСТУХ','ABEKMHOPCTYX')
nm=lambda s:re.sub(r'\s+',' ',str(s or '')).strip().lower()
def tag(s,unit):
    t=re.sub(r'\s+','',str(s or '')).upper(); note=''
    l=t.translate(CYR)
    if l!=t: note='кириллица заменена'
    if l.startswith('_'): l=unit+l; note=note or 'дописан тег установки'
    return l,note,bool(re.search('[^\x00-\x7f]',l))
def read(path):
    wb=openpyxl.load_workbook(path); ws=wb['Теги']
    hdr=next(r for r in range(1,15) if ws.cell(r,1).value=='Тег установки')
    rows=[[str(c).strip() if c is not None else '' for c in r[:7]]+[n] for n,r in enumerate(ws.iter_rows(min_row=hdr+1,values_only=True),hdr+1)]
    b=wb['_lk'] if '_lk' in wb.sheetnames else None
    base={r[0]:tuple(str(x or '') for x in r[1:5]) for r in b.iter_rows(min_row=3,values_only=True)} if b else {}
    return rows,base
def plan(rows,base,now):
    """now: id -> (установка, элемент, №, тег) сейчас в программе"""
    out=[]; key=collections.defaultdict(list)
    for i,(u,n,k,t) in now.items(): key[u,nm(n)].append((str(k),i))
    units={v[0] for v in now.values()}
    ids=collections.Counter(r[6] for r in rows if r[6])
    seen={}
    for r in rows:
        u,n,k,t,_,_,i,row=r
        if not(u or n or t): continue
        u=tag(u,'')[0]; pid=None; why=''
        if i in base and i in now and base[i][0]==u and nm(base[i][1])==nm(n) and base[i][2]==k: pid=i
        else:
            c=key.get((u,nm(n)),[])
            hit=[x for q,x in c if q==k] if k else ([c[0][1]] if len(c)==1 else [])
            if hit: pid=hit[0]
            elif u not in units: out.append((row,'ошибка','нет установки',None,t)); continue
            elif c and not k: out.append((row,'вопрос','одинаковых несколько, нет №',None,t)); continue
            else: out.append((row,'новый','',None,tag(t,u)[0])); continue
        if pid in seen: out.append((row,'вопрос','позиция уже есть в строке %d'%seen[pid],pid,t)); continue
        seen[pid]=row
        if not t: out.append((row,'без изменений','пусто',pid,'')); continue
        if t.upper()=='СНЯТЬ': out.append((row,'снять','',pid,'')); continue
        v,why,bad=tag(t,u)
        if bad: out.append((row,'ошибка','нелатинские буквы',pid,v)); continue
        cur=now[pid][3]; b=base[pid][3] if pid in base else None
        if v==cur or (b is not None and v==b and b!=''): st='без изменений'
        elif b is not None and cur!=b: st='вопрос'; why='в программе уже %s'%cur
        else: st='изменится'
        out.append((row,st,why,pid,v))
    fin={i:v[3] for i,v in now.items()}
    for o in out:
        if o[1] in('изменится','снять'): fin[o[3]]=o[4]
    cnt=collections.Counter(x for x in fin.values() if x)+collections.Counter(o[4] for o in out if o[1]=='новый' and o[4])
    return [(o[0],'ошибка','тег повторяется',o[3],o[4]) if o[1] in('изменится','новый') and cnt[o[4]]>1 else o for o in out]
