import random,collections,time,subprocess,os,openpyxl
from make import positions,tags; from plan import *
random.seed(4); A=positions(); D='/tmp/excel-load/'; os.makedirs(D+'lo',exist_ok=True)
now={a[0]:(a[1],a[2],a[3],a[4] if a[2]=='Установка' else '') for a in A}; true={a[0]:a[4] for a in A}
t=time.time(); tags(D+'full.xlsx',A,lambda u:False); rows,base=read(D+'full.xlsx'); print('строк',len(rows),'сек',round(time.time()-t,1))
def show(n,p,ok=None):
    c=collections.Counter(x[1] for x in p); bad=sum(1 for x in p if x[1]=='изменится' and x[4]!=true.get(x[3])); print(n,dict(c),'| тег не на своей позиции:',bad); return p
fill=lambda rr:[[*r[:3],true[r[6]],*r[4:]] for r in rr]
f=fill(rows); s=f[:]; random.shuffle(s)
t=time.time(); show('1 заполнено всё, строки перемешаны',plan(s,base,now)); print('  сек',round(time.time()-t,2))
noid=[[*r[:6],'',r[7]] for r in s]
show('2 без кода строки, № есть',plan(noid,{},now))
show('3 чужой файл: нет ни кода, ни №',plan([[r[0],r[1],'',*r[3:]] for r in noid],{},now))
sh=[r[6] for r in f]; sh=sh[1:]+sh[:1]
show('4 отсортировали не все столбцы, коды съехали',plan([[*r[:6],i,r[7]] for r,i in zip(f,sh)],base,now))
full={k:(*v[:3],true[k]) for k,v in now.items()}; bf={k:(*v[:3],true[k]) for k,v in base.items()}
e=[k for k in full if k.startswith('p:')]; a,b=e[0],e[1]
sw=[[*r[:3],true[b] if r[6]==a else true[a] if r[6]==b else r[3],*r[4:]] for r in f]
print('5 обмен двух тегов',collections.Counter(x[1] for x in plan(sw,bf,full)))
n2=dict(full); 
for k in e[10:20]: n2[k]=(*n2[k][:3],n2[k][3]+'X')
st=[[*r[:3],r[3]+'Z' if r[6] in e[17:20] else r[3],*r[4:]] for r in f]
print('6 файл устарел: коллега изменил 10, мы 3 из них',collections.Counter(x[1:3] for x in plan(st,bf,n2) if x[1]!='без изменений'), 'чужое сохранено у 7')
x=[r[:] for r in f]; x[5][3]=x[6][3]; print('7 повтор тега',[z[:3] for z in plan(x,base,now) if z[1]=='ошибка'])
y=[[f[5][0],'Датчик давления','','_BP10','','','',99999],['10XXX','Фильтр','','_KT1','','','',99998],[f[5][0].replace('A','А'),f[5][1],f[5][2],f[5][3].replace('K','К'),'','','',5]]
print('8 новое, чужая установка, кириллица',plan(y,base,now))
ou={k:v for k,v in now.items() if v[1]=='Установка'}; show('10 в программе только установки, элементы из файла',plan([[*r[:6],'',r[7]] for r in f],{},ou))
z=[[*r[:3],'СНЯТЬ' if r[6]==a else '',*r[4:]] for r in f]; print('11 снять один, остальное пусто',collections.Counter(q[1] for q in plan(z,bf,full)))
subprocess.run(['soffice','--headless','--convert-to','xlsx','--outdir',D+'lo',D+'full.xlsx'],capture_output=True)
r2,b2=read(D+'lo/full.xlsx'); print('9 после сохранения в LibreOffice: строки совпали',[r[:7] for r in r2]==[r[:7] for r in rows],'база',b2==base)
