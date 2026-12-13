/* Wanseetu preview: no submissions, no storage, no connection to central student data. */
'use strict';
const $=s=>document.querySelector(s);
const views=[...document.querySelectorAll('section.view')];
function go(page){
  if(!views.some(v=>v.id===page)) page='home';
  views.forEach(v=>v.classList.toggle('active',v.id===page));
  document.querySelectorAll('nav button').forEach(b=>{
    if(b.dataset.page===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  history.replaceState(null,'','#'+page);
  window.scrollTo({top:0,behavior:'instant'});
}
document.querySelectorAll('[data-page],[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page||b.dataset.go)));
const textNode=(tag,value,klass)=>{const e=document.createElement(tag);e.textContent=value;if(klass)e.className=klass;return e;};
let verifiedMajalis=[];
function showMajlisDetails(item){
  const root=$('#majlisDetail');root.replaceChildren();
  root.append(textNode('h2',item.name));
  root.append(textNode('p',item.summary||'نبذة المجلس قيد التوثيق.'));
  if(item.address)root.append(textNode('p','الموقع: '+item.address));
  root.append(textNode('h3','القراءات القرآنية'));
  const sessions=(item.readingPrograms||[]).filter(p=>p.status==='confirmed');
  if(!sessions.length)root.append(textNode('p','لا توجد مواعيد قراءة موثقة للعرض حاليًا.'));
  sessions.forEach(s=>{
    const article=textNode('article','','card');
    article.append(textNode('h3',s.title||'قراءة قرآنية'));
    if(s.schedule)article.append(textNode('p',s.schedule));
    root.append(article);
  });
  const back=document.createElement('button');back.className='button';back.textContent='العودة إلى المجالس';back.addEventListener('click',()=>go('majalis'));root.append(back);
  go('majlis-detail');
}
function renderMajalis(){
  const q=$('#majlisSearch').value.trim().toLocaleLowerCase('ar');
  const root=$('#majlisResults');root.replaceChildren();
  const items=verifiedMajalis.filter(m=>(m.name+' '+m.category+' '+(m.summary||'')).toLocaleLowerCase('ar').includes(q));
  if(!items.length){root.append(textNode('p','لم تُنشر بعد بيانات مجالس معتمدة مطابقة للبحث.'));return;}
  items.forEach(m=>{
    const article=textNode('article','','card');
    article.append(textNode('h3',m.name));
    if(m.summary)article.append(textNode('p',m.summary));
    const b=document.createElement('button');b.className='button';b.textContent='عرض تفاصيل المجلس';b.addEventListener('click',()=>showMajlisDetails(m));article.append(b);root.append(article);
  });
}
function renderReadings(){
  const root=$('#readingResults');root.replaceChildren();
  const sessions=verifiedMajalis.flatMap(m=>(m.readingPrograms||[]).filter(p=>p.status==='confirmed').map(p=>({...p,majlisName:m.name})));
  if(!sessions.length){root.append(textNode('p','لم تُنشر بعد مواعيد قراءة تم التحقق منها.'));return;}
  sessions.forEach(p=>{
    const a=textNode('article','','card');
    a.append(textNode('h3',p.title||'قراءة قرآنية'));
    a.append(textNode('p','المجلس: '+p.majlisName));
    if(p.schedule)a.append(textNode('p','الموعد: '+p.schedule));
    root.append(a);
  });
}
async function loadPublishedMajalis(){
  try{
    const resp=await fetch('./data/majalis.json',{cache:'no-store'});
    if(!resp.ok)throw new Error('لا تتوفر البيانات');
    const data=await resp.json();
    verifiedMajalis=(Array.isArray(data.majalis)?data.majalis:[]).filter(m=>m.status==='published'&&m.verified===true&&m.publicationConsent===true);
  }catch(_e){verifiedMajalis=[];}
  renderMajalis();renderReadings();
}
$('#majlisSearch').addEventListener('input',renderMajalis);
loadPublishedMajalis();

/* Public events and seasons are content only; no student records or private forms. */
let publicEvents=[],seasons=[];
function publicEvent(e){
  return e&&e.status==='published'&&e.verified===true&&e.publicationConsent===true&&
    typeof e.title==='string'&&e.title.trim()&&
    typeof e.startsAt==='string'&&!Number.isNaN(Date.parse(e.startsAt))&&
    typeof e.venue==='string'&&e.venue.trim()&&
    typeof e.sourceNote==='string'&&e.sourceNote.trim();
}
function renderArchive(){
  const root=$('#seasonArchive');root.replaceChildren();
  const archives=seasons.filter(s=>s.status==='archived');
  if(!archives.length){root.append(textNode('p','لا يتوفر أرشيف معتمد للنشر حاليًا.'));return;}
  archives.sort((a,b)=>a.year-b.year).forEach(season=>{
    const card=textNode('article','','card');
    card.append(textNode('h3',season.title));
    card.append(textNode('p',season.description||'تفاصيل الموسم بانتظار التوثيق.'));
    if(season.verified!==true)card.append(textNode('span','أرشيف قيد التوثيق','tag'));
    root.append(card);
  });
}
function renderEvents(){
  const root=$('#eventResults');root.replaceChildren();
  const query=$('#eventSearch').value.trim().toLocaleLowerCase('ar');
  const season=$('#eventSeasonFilter').value;
  const data=publicEvents.filter(e=>(season==='all'||e.seasonId===season)&&
    (e.title+' '+e.venue+' '+(e.description||'')).toLocaleLowerCase('ar').includes(query));
  data.sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
  if(!data.length){root.append(textNode('p','لا توجد فعاليات معتمدة مطابقة للبحث حاليًا.'));return;}
  const format=new Intl.DateTimeFormat('ar-BH',{dateStyle:'full',timeStyle:'short',timeZone:'Asia/Bahrain'});
  data.forEach(e=>{
    const card=textNode('article','','card');
    card.append(textNode('h3',e.title));
    card.append(textNode('p','الموعد: '+format.format(new Date(e.startsAt))));
    card.append(textNode('p','المكان: '+e.venue));
    if(e.description)card.append(textNode('p',e.description));
    root.append(card);
  });
}
async function loadEvents(){
  try{
    const response=await fetch('./data/events.json',{cache:'no-store'});
    if(!response.ok)throw new Error('not found');
    const data=await response.json();
    seasons=Array.isArray(data.seasons)?data.seasons.filter(s=>s&&typeof s.id==='string'&&typeof s.title==='string'):[];
    publicEvents=Array.isArray(data.events)?data.events.filter(publicEvent):[];
  }catch(_err){seasons=[];publicEvents=[];}
  const select=$('#eventSeasonFilter');
  seasons.forEach(s=>{const option=document.createElement('option');option.value=s.id;option.textContent=s.title;select.append(option);});
  renderArchive();renderEvents();
}
$('#eventSearch').addEventListener('input',renderEvents);
$('#eventSeasonFilter').addEventListener('change',renderEvents);
loadEvents();

const adult=$('#forAdult'),child=$('#forChild'),childList=$('#childrenList'),addChild=$('#addChild');
let childSequence=0;
function createChild(){
  const n=++childSequence;
  const field=document.createElement('fieldset');field.className='child-card';
  const legend=textNode('legend','بيانات الابن '+childList.children.length+1);field.append(legend);
  const nameLabel=document.createElement('label');nameLabel.htmlFor='child-name-'+n;nameLabel.textContent='الاسم الكامل للابن';
  const name=document.createElement('input');name.type='text';name.id=nameLabel.htmlFor;name.maxLength=120;name.dataset.field='name';name.required=true;
  const ageLabel=document.createElement('label');ageLabel.htmlFor='child-age-'+n;ageLabel.textContent='العمر بالسنوات';
  const age=document.createElement('input');age.type='number';age.id=ageLabel.htmlFor;age.min=3;age.max=100;age.dataset.field='age';age.required=true;
  const progLabel=document.createElement('label');progLabel.htmlFor='child-course-'+n;progLabel.textContent='البرنامج المرغوب';
  const select=document.createElement('select');select.id=progLabel.htmlFor;select.dataset.field='course';
  for(const label of ['أحتاج إلى تحديد المستوى','اقرأ وارتق','التلاوة الصحيحة']){const o=document.createElement('option');o.textContent=label;select.append(o);}
  const remove=document.createElement('button');remove.type='button';remove.className='button secondary';remove.textContent='إزالة الابن';remove.addEventListener('click',()=>{field.remove();renumberChildren();});
  field.append(nameLabel,name,ageLabel,age,progLabel,select,remove);childList.append(field);renumberChildren();
}
function renumberChildren(){
  [...childList.children].forEach((x,i)=>{
    x.querySelector('legend').textContent='بيانات الابن '+(i+1);
    x.querySelector('button').hidden=childList.children.length===1;
  });
}
function updateFamily(){
  $('#adultFields').hidden=!adult.checked;
  $('#childFields').hidden=!child.checked;
  if(child.checked&&childList.children.length===0)createChild();
}
adult.addEventListener('change',updateFamily);
child.addEventListener('change',updateFamily);
addChild.addEventListener('click',createChild);
updateFamily();
$('#familyForm').addEventListener('submit',e=>{
  e.preventDefault();
  const result=$('#formResult');
  if(!adult.checked&&!child.checked){result.textContent='يرجى اختيار شخص واحد على الأقل للتسجيل.';return;}
  const guardian=$('#guardian').value.trim(),phone=$('#phone').value.replace(/[\s()+-]/g,'');
  if(!guardian||!/^\d{8,15}$/.test(phone)||!$('#consent').checked){result.textContent='أكمل اسم ولي الأمر ورقم هاتف صحيحًا والموافقة على التنبيه.';return;}
  const children=child.checked?[...childList.children]:[];
  for(const f of children){
    const name=f.querySelector('[data-field="name"]').value.trim(),age=Number(f.querySelector('[data-field="age"]').value);
    if(!name||!Number.isInteger(age)||age<3||age>100){result.textContent='يرجى استكمال الاسم والعمر الصحيح لكل ابن.';return;}
  }
  const count=(adult.checked?1:0)+children.length;
  result.textContent='معاينة ناجحة: '+count+' متقدم/متقدمين ضمن طلب عائلي واحد ('+(adult.checked?'الأب':'أبناء فقط')+'، '+children.length+' أبناء). لم تُرسل المعلومات ولم تُحفظ.';
});
const page=location.hash.slice(1);if(page)go(page);
