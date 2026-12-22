'use strict';
const URL_SUPABASE='https://zaozcojpgtkdqvmhdbqd.supabase.co';
const PUBLIC_KEY='sb_publishable_fMVSHvH_LxtipxDV4MXylg_sEoOfltT';
const $=id=>document.getElementById(id);
const TYPES={text:'Texto',long_text:'Texto longo',integer:'Inteiro',number:'Número',boolean:'Sim / não',date:'Data',url:'Link',image:'Referência de imagem',color:'Cor',choice:'Seleção de catálogo',relation:'Relacionamento'};
const isLink=f=>['choice','relation'].includes(f.field_type);
const state={user:null,workspace:null,groups:[],categories:[],fields:[],records:[],field_values:[],relations:[],category:null,working:false};
let db, authGeneration=0, dialogBusy=false, busyControls=[],loadSequence=0,dialogDirty=false,dialogDirtyCheck=null,page=1,searchTimer;
const PAGE_SIZE=40;
const uiStorage={get(k){try{return localStorage.getItem('ids-ui-'+k)}catch(e){return null}},set(k,v){try{localStorage.setItem('ids-ui-'+k,v)}catch(e){}}};
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
const viewSettings=new Map();
function settings(){const k=state.category||'all';if(!viewSettings.has(k))viewSettings.set(k,{sort:'',direction:1,filters:[],filterOpen:false});return viewSettings.get(k);}
function el(tag,props={},...children){
  const n=document.createElement(tag);
  for(const [k,v] of Object.entries(props)){
    if(v===null||v===undefined)continue;
    if(k==='class')n.className=v;
    else if(k==='text')n.textContent=String(v);
    else if(k==='on')for(const [e,fn] of Object.entries(v))n.addEventListener(e,fn);
    else if(k==='style')Object.assign(n.style,v);
    else if(k in n)n[k]=v;
    else n.setAttribute(k,String(v));
  }
  for(const child of children.flat(Infinity))if(child!==null&&child!==undefined)n.append(child instanceof Node?child:document.createTextNode(String(child)));
  return n;
}
const button=(text,fn,cls='')=>el('button',{type:'button',class:cls,on:{click:fn}},text);
function input(value='',type='text',extra={}){return el('input',{type,value,...extra});}
function textarea(value=''){return el('textarea',{value,rows:3});}
function select(options,value=''){
  const n=el('select'); options.forEach(([v,t])=>n.append(el('option',{value:v},t)));n.value=value;return n;
}
function label(text,node){return el('label',{},text,node);}
function checkbox(text,checked=false){const n=input('','checkbox',{checked});return [el('label',{class:'check'},n,text),n];}
function form(...parts){return el('form',{class:'form'},parts);}
function row(...parts){return el('div',{class:'form-row'},parts);}
function actions(...parts){return el('div',{class:'form-actions'},parts);}
function msg(id,text='',error=false){const n=$(id);n.textContent=text;n.className=text?(error?'error':'notice'):'';}
function fail(e){return e?.message||String(e);}
function safeColor(c){return /^#[0-9a-f]{6}$/i.test(c||'')?c:'#8aad92';}
function colorInput(value){const n=input(value||'','text',{placeholder:'#RRGGBB (opcional)',pattern:'#[0-9a-fA-F]{6}'});const picker=input(safeColor(value),'color',{title:'Escolher cor'});picker.addEventListener('input',()=>n.value=picker.value);return [row(n,picker),n];}
function uidSlug(name){return (name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'item')+'-'+crypto.randomUUID().slice(0,8);}
const active=x=>!x.archived_at;
const sorted=a=>[...a].sort((x,y)=>(x.position-y.position)||String(x.name||x.title).localeCompare(String(y.name||y.title),'pt-BR'));
const indexes=new Map();
function indexed(name,key,many=false){const arr=state[name],cacheKey=name+':'+key;let old=indexes.get(cacheKey);if(old?.arr===arr&&old.len===arr.length)return old.map;const map=new Map();for(const item of arr){const k=item[key];if(many){if(!map.has(k))map.set(k,[]);map.get(k).push(item);}else map.set(k,item);}indexes.set(cacheKey,{arr,len:arr.length,map});return map;}
const categoryBy=id=>indexed('categories','id').get(id);
const groupBy=id=>indexed('groups','id').get(id);
const recordBy=id=>indexed('records','id').get(id);
const fieldsFor=(id,includeArchived=false)=>sorted((indexed('fields','category_id',true).get(id)||[]).filter(f=>includeArchived||active(f)));
const valuesFor=id=>indexed('field_values','record_id',true).get(id)||[];
const linksFor=id=>indexed('relations','source_record_id',true).get(id)||[];
function visibleCategory(c){return !!c&&($('archived').checked||(active(c)&&active(groupBy(c.group_id)||{})));}
function visibleRecord(r){return visibleCategory(categoryBy(r.category_id))&&($('archived').checked||active(r));}
function archiveMark(x){return x.archived_at?' [arquivado]':'';}
async function result(q){const {data,error}=await q;if(error)throw error;return data;}
function table(name){return db.from('ids_'+name);}
async function all(name,w){const items=[];for(let from=0;;from+=500){const p=await result(table(name).select('*').eq('workspace_id',w).order('id').range(from,from+499));items.push(...p);if(p.length<500)return items;}}
async function loadData(gen=authGeneration){
  const workspace=state.workspace,seq=++loadSequence;
  if(!workspace)return;
  const names=['groups','categories','fields','records','field_values','relations'];
  const rows=await Promise.all(names.map(n=>all(n,workspace)));
  if(gen!==authGeneration||workspace!==state.workspace||seq!==loadSequence)return;
  names.forEach((n,i)=>state[n]=rows[i]);indexes.clear();render();
}
function showDialog(title,content){dialogDirty=false;dialogDirtyCheck=null;$('dialogTitle').textContent=title;$('dialogBody').replaceChildren(content);msg('dialogMessage');if(!$('dialog').open)$('dialog').showModal();$('dialog').scrollTop=0;}
function hasUnsaved(){return dialogDirtyCheck?dialogDirtyCheck():dialogDirty;}
function confirmDiscard(){return !hasUnsaved()||confirm('Existem alterações não salvas. Deseja descartá-las?');}
function hideDialog(force=false){if(!dialogBusy&&(force===true||confirmDiscard())){dialogDirty=false;dialogDirtyCheck=null;$('dialog').close();return true;}return false;}
function setBusy(on){dialogBusy=on;$('closeDialog').disabled=on;if(on){busyControls=[...$('dialogBody').querySelectorAll('button,input,select,textarea')].map(b=>[b,b.disabled]);busyControls.forEach(([b])=>b.disabled=true);}else{busyControls.forEach(([b,was])=>b.disabled=was);busyControls=[];}}
async function dialogAction(fn,after){if(dialogBusy)return;if(typeof navigator!=='undefined'&&navigator.onLine===false){msg('dialogMessage','Sem conexão. Mantenha esta tela aberta e tente salvar ao reconectar.',true);return;}const gen=authGeneration;setBusy(true);msg('dialogMessage','Salvando…');let written=false;try{await fn();written=true;if(gen!==authGeneration)return;await loadData(gen);if(gen!==authGeneration)return;setBusy(false);dialogDirty=false;msg('dialogMessage');if(after)after();else hideDialog(true);msg('status','Alterações salvas.');}catch(e){if(gen!==authGeneration)return;setBusy(false);if(written){dialogDirty=false;hideDialog(true);msg('status','Salvo no banco, mas a atualização da tela falhou. Toque em Atualizar para conferir.',true);}else msg('dialogMessage','Não foi possível concluir: '+fail(e)+'. Se uma parte foi salva, atualize antes de tentar novamente.',true);}}
function submitForm(f,fn){f.addEventListener('submit',e=>{e.preventDefault();fn();});return f;}
function saveButton(text='Salvar'){return el('button',{type:'submit',class:'primary'},text);}
function base(){return {workspace_id:state.workspace};}
async function saveEntity(name,existing,payload){if(existing)return result(table(name).update(payload).eq('workspace_id',state.workspace).eq('id',existing.id).select('id').single());return result(table(name).insert({...base(),...payload}).select('id').single());}
function toggleArchive(name,x,after){const verb=active(x)?'Arquivar':'Restaurar';if(!confirm(verb+' '+(x.name||x.title)+'? Os dados serão preservados.'))return;dialogAction(()=>saveEntity(name,x,{archived_at:active(x)?new Date().toISOString():null}),after);}
function dot(color){return el('span',{class:'dot',style:{background:safeColor(color)}});}
function chip(target,link){const r=target||{};return el('span',{class:'chip'},dot(r.color),r.title||'Registro indisponível',r.archived_at?' (arquivado)':'',link?.quantity!=null?' · '+link.quantity+(link.unit?' '+link.unit:''):'');}
const spriteRef=v=>typeof v==='string'&&/^sprite:[0-9a-f-]{36}$/i.test(v)?v.slice(7):null;
function imageValue(r,f){return valuesFor(r.id).find(v=>v.field_id===f.id)?.value;}
function imageStatus(r,f){const value=imageValue(r,f);return spriteRef(value)?'Sprite associado':value?'Imagem legada':'Adicionar imagem';}
async function saveImageField(r,f,spriteId){
 const v='sprite:'+spriteId;
 const current=await result(table('field_values').select('*').eq('workspace_id',state.workspace).eq('record_id',r.id).eq('field_id',f.id).maybeSingle());
 if(current)await result(table('field_values').update({value:v}).eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());
 else await result(table('field_values').insert({...base(),category_id:r.category_id,record_id:r.id,field_id:f.id,value:v}).select('id').single());
}
function imageEditor(r,f){
 const value=imageValue(r,f),ref=spriteRef(value);
 const panel=el('div',{class:'field-block image-field'},el('h3',{},f.name),el('p',{class:'muted'},ref?'Sprite associado a este campo.':value?'Referência antiga: '+String(value):'Nenhum sprite associado.'));
 if(ref){const preview=el('div',{class:'image-field-preview'});panel.append(preview);window.SpriteStudio?.preview(ref,preview);}
 panel.append(actions(button(ref?'Ver / trocar sprite':'Escolher ou enviar sprite',()=>{if(!window.SpriteStudio){msg('dialogMessage','Gerenciador indisponível. Atualize a página.',true);return;}if(hideDialog())window.SpriteStudio.openField(r,f,ref);},'primary'),value?button('Limpar campo',()=>{if(confirm('Remover somente a referência deste campo? O sprite e a imagem original serão preservados.'))dialogAction(async()=>{const current=await result(table('field_values').select('id').eq('workspace_id',state.workspace).eq('record_id',r.id).eq('field_id',f.id).maybeSingle());if(current)await result(table('field_values').delete().eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());},()=>editCell(f,recordBy(r.id)));}):null));
 panel.isDirty=()=>false;panel.saveField=async()=>{};return panel;
}
function fieldDisplay(f,r){if(f.field_type==='image')return imageStatus(r,f);if(isLink(f)){const links=linksFor(r.id).filter(l=>l.field_id===f.id).sort((a,b)=>a.position-b.position);return links.length?el('span',{},links.map(l=>chip(recordBy(l.target_record_id),l))):'—';}
const value=valuesFor(r.id).find(v=>v.field_id===f.id)?.value;if(value===undefined)return '—';if(f.field_type==='boolean')return value?'Sim':'Não';if(f.field_type==='color')return el('span',{class:'chip'},dot(value),value);return String(value)+(f.unit?' '+f.unit:'');}
function selectCategory(id){state.category=id||null;page=1;$('search').value='';if(state.workspace)uiStorage.set(state.workspace+'-category',id||'');render();if($('libraryPanel')){$('libraryPanel').classList.remove('mobile-open');$('libraryToggle')?.setAttribute('aria-expanded','false');}}
function render(){
  const cat=categoryBy(state.category);if(state.category&&(!cat||!visibleCategory(cat)))state.category=null;
  const selected=categoryBy(state.category);const showArchived=$('archived').checked;
  const mobile=$('mobileCategory');if(mobile){const categories=sorted(state.categories.filter(visibleCategory));mobile.replaceChildren(el('option',{value:''},'Todas as ideias'),...categories.map(c=>el('option',{value:c.id},(groupBy(c.group_id)?.name||'')+' / '+c.name+archiveMark(c))));mobile.value=state.category||'';}
  const sidebar=$('categories').parentElement;const sidebarScroll=sidebar?.scrollTop||0;
  $('allRecords').classList.toggle('active',!selected);const nav=$('categories');nav.replaceChildren();
  for(const g of sorted(state.groups).filter(g=>showArchived||active(g))){
    const box=el('div',{class:'group'},el('div',{class:'group-head'},el('strong',{},g.name+archiveMark(g)),button('Editar',()=>editGroup(g))));
    for(const c of sorted(state.categories.filter(c=>c.group_id===g.id&&visibleCategory(c)))){
      const n=(indexed('records','category_id',true).get(c.id)||[]).filter(visibleRecord).length;
      box.append(button('',()=>selectCategory(c.id),'cat'+(c.id===state.category?' active':'')+(c.archived_at?' archived':'')));
      box.lastChild.append(el('span',{},dot(c.color),c.name+archiveMark(c)),el('span',{class:'count'},n));
    }
    nav.append(box);
  }
  $('breadcrumb').textContent=selected?groupBy(selected.group_id)?.name||'Categoria':'Workspace pessoal';
  $('heading').textContent=selected?selected.name+archiveMark(selected):'Todas as ideias';
  const allRecords=state.records.filter(r=>visibleRecord(r)&&(!selected||r.category_id===selected.id));
  $('summary').textContent=[selected?.description,allRecords.length+' registros'+(selected?' · '+(selected.kind==='catalog'?'Catálogo':'Categoria'):'')].filter(Boolean).join(' · ');
  $('categoryActions').replaceChildren(...(selected?[button('Editar categoria',()=>editCategory(selected)),button('Campos',()=>manageFields(selected))]:[]));
  $('addRecord').disabled=!!selected&&(!active(selected)||!active(groupBy(selected.group_id)||{}));
  renderFilters();renderRecords();
  if(sidebar)sidebar.scrollTop=sidebarScroll;
}
function matches(r,q){if(!q)return true;const cat=categoryBy(r.category_id);const values=valuesFor(r.id).map(v=>String(v.value));const links=linksFor(r.id).map(l=>recordBy(l.target_record_id)?.title||'');return norm([r.title,r.legacy_code,r.description,cat?.name,...values,...links].join(' ')).includes(norm(q));}
function viewColumns(){
  const c=categoryBy(state.category);
  return [{id:'title',name:'Registro',field_type:'text'},{id:'description',name:'Descrição',field_type:'text'},{id:'legacy_code',name:'Código legado',field_type:'text'},...(!c?[{id:'category',name:'Categoria',field_type:'category'}]:fieldsFor(c.id))];
}
function columnValues(r,c){
  if(c.id==='title'||c.id==='description'||c.id==='legacy_code')return r[c.id]?[r[c.id]]:[];
  if(c.id==='category')return [r.category_id];
  if(isLink(c))return linksFor(r.id).filter(l=>l.field_id===c.id).map(l=>l.target_record_id);
  const v=valuesFor(r.id).find(v=>v.field_id===c.id)?.value;return v===undefined||v===null||v===''?[]:[v];
}
function displayValues(r,c){
  const vals=columnValues(r,c);
  if(c.id==='category')return vals.map(v=>categoryBy(v)?.name||'');
  if(isLink(c))return vals.map(v=>recordBy(v)?.title||'').sort((a,b)=>a.localeCompare(b,'pt-BR'));
  return vals;
}
function matchesFilters(r){
  if(!settings().filters.length)return true;
  const cols=viewColumns();
  return settings().filters.every(rule=>{
    const c=cols.find(f=>f.id===rule.field);if(!c)return true;
    const vals=columnValues(r,c);
    if(rule.op==='empty')return !vals.length;
    if(rule.op==='notempty')return !!vals.length;
    if(rule.value==='')return true;
    if(rule.op==='eq')return vals.some(v=>['integer','number'].includes(c.field_type)?Number(v)===Number(rule.value):String(v)===rule.value);
    if(rule.op==='neq')return vals.length>0&&vals.every(v=>String(v)!==rule.value);
    if(rule.op==='gt'||rule.op==='lt')return vals.some(v=>rule.op==='gt'?Number(v)>Number(rule.value):Number(v)<Number(rule.value));
    const q=norm(rule.value);
    return vals.some(v=>norm(v).includes(q));
  });
}
function sortRecords(records){
  const st=settings(),c=viewColumns().find(c=>c.id===st.sort);
  if(!c)return sorted(records);
  return [...records].sort((a,b)=>{
    const av=displayValues(a,c),bv=displayValues(b,c);
    if(!av.length||!bv.length)return (av.length?0:1)-(bv.length?0:1)||String(a.title).localeCompare(String(b.title),'pt-BR');
    const diff=['integer','number','boolean'].includes(c.field_type)?Number(av[0])-Number(bv[0]):av.join(', ').localeCompare(bv.join(', '),'pt-BR',{numeric:true,sensitivity:'base'});
    return diff*st.direction||String(a.title).localeCompare(String(b.title),'pt-BR');
  });
}
function headerCell(id,name){
  const st=settings(),chosen=st.sort===id;
  return el('th',{'aria-sort':chosen?(st.direction===1?'ascending':'descending'):'none'},button(name+(chosen?(st.direction===1?' ↑':' ↓'):' ↕'),()=>{
    if(st.sort===id)st.direction*=-1;else{st.sort=id;st.direction=1;}page=1;renderFilters();renderRecords();
  },'sort-head'+(chosen?' sorted':'')));
}
function renderFilters(){
  const st=settings(),host=$('filterPanel');if(!host)return;
  $('filterToggle').textContent='Filtros'+(st.filters.length?' ('+st.filters.length+')':'');
  $('filterToggle').setAttribute('aria-expanded',String(st.filterOpen));
  host.hidden=!st.filterOpen;if(host.hidden)return;
  const cols=viewColumns();
  const sort=select([['','Ordem original'],...cols.map(c=>[c.id,c.name])],st.sort);
  const direction=select([['1','Crescente'],['-1','Decrescente']],String(st.direction));
  sort.addEventListener('change',()=>{st.sort=sort.value;page=1;renderRecords();});
  direction.addEventListener('change',()=>{st.direction=Number(direction.value);page=1;renderRecords();});
  const rows=st.filters.map((rule,i)=>{
    const c=cols.find(c=>c.id===rule.field)||cols[0],linked=isLink(c)||c.id==='category',numeric=['integer','number'].includes(c.field_type),boolean=c.field_type==='boolean';
    const field=select(cols.map(f=>[f.id,f.name]),c.id);
    const operators=linked||boolean?[['eq','É'],['neq','Não é']]:numeric?[['eq','Igual a'],['gt','Maior que'],['lt','Menor que']]:[['contains','Contém']];
    operators.push(['empty','Está vazio'],['notempty','Não está vazio']);
    if(!operators.some(([k])=>k===rule.op))rule.op=operators[0][0];
    const op=select(operators,rule.op);
    let value=null;
    if(!['empty','notempty'].includes(rule.op)){
      if(linked||boolean){
        const opts=boolean?[['true','Sim'],['false','Não']]:c.id==='category'?sorted(state.categories.filter(visibleCategory)).map(x=>[x.id,x.name]):sorted(state.records.filter(x=>(!c.target_category_id||x.category_id===c.target_category_id)&&visibleRecord(x))).map(x=>[x.id,x.title+(!c.target_category_id?' · '+(categoryBy(x.category_id)?.name||''):'')]);
        value=select([['','Escolha uma opção'],...opts],rule.value);
      }else value=input(rule.value,numeric?'number':'search',{placeholder:'Valor do filtro',step:numeric?'any':null});
      value.addEventListener(value.tagName==='SELECT'?'change':'input',()=>{rule.value=value.value;page=1;renderRecords();});
    }
    field.addEventListener('change',()=>{rule.field=field.value;rule.value='';rule.op='';page=1;renderFilters();renderRecords();});
    op.addEventListener('change',()=>{rule.op=op.value;rule.value='';page=1;renderFilters();renderRecords();});
    return el('div',{class:'filter-row'},field,op,value||el('span'),button('Remover',()=>{st.filters.splice(i,1);page=1;renderFilters();renderRecords();}));
  });
  host.replaceChildren(el('div',{class:'sort-row'},label('Ordenar por',sort),label('Sentido',direction)),
    ...rows,actions(button('+ Adicionar filtro',()=>{st.filters.push({field:cols[0].id,op:'contains',value:''});renderFilters();}),button('Limpar filtros',()=>{st.filters=[];page=1;renderFilters();renderRecords();})));
}
function renderRecords(){
  const q=$('search').value.trim().toLocaleLowerCase('pt-BR'),cat=categoryBy(state.category);
  const allMatches=sortRecords(state.records.filter(r=>visibleRecord(r)&&(!cat||r.category_id===cat.id)&&matches(r,q)&&matchesFilters(r)));
  const total=allMatches.length,pages=Math.max(1,Math.ceil(total/PAGE_SIZE));page=Math.min(Math.max(1,page),pages);const records=allMatches.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
  const pagination=$('pagination');if(pagination){pagination.replaceChildren();if(pages>1){const prev=button('Anterior',()=>{page--;renderRecords();$('records').scrollIntoView?.({block:'start'});});prev.disabled=page===1;const next=button('Próxima',()=>{page++;renderRecords();$('records').scrollIntoView?.({block:'start'});});next.disabled=page===pages;pagination.append(prev,el('span',{},'Página '+page+' de '+pages),next);}}
  const host=$('records');const scroll=host.querySelector('.table-wrap')?.scrollLeft||0;host.replaceChildren();
  const count=$('resultCount');if(count)count.textContent=total?((page-1)*PAGE_SIZE+1)+'–'+Math.min(page*PAGE_SIZE,total)+' de '+total+' registros':'0 registros';
  if(!records.length){host.append(el('div',{class:'empty'},el('strong',{},q||settings().filters.length?'Nenhum resultado':'Nenhum registro ainda'),el('p',{},q||settings().filters.length?'Altere os filtros ou a pesquisa.':cat?'Crie o primeiro registro desta categoria.':'Crie uma categoria ou selecione um catálogo para começar.'),!q&&!state.categories.some(active)?button('+ Criar categoria',()=>editCategory(null),'primary'):null));return;}
  const info=r=>el('div',{},button(r.title+archiveMark(r),()=>editRecord(r),'record-link'),r.legacy_code?el('small',{class:'muted',style:{display:'block'}},r.legacy_code):null,r.description?el('p',{},r.description):null);
  if($('view').value==='list'){
    host.append(el('div',{class:'mobile-records'},records.map(r=>{const statusField=fieldsFor(r.category_id).find(f=>norm(f.name)==='status');const details=[r.description,r.legacy_code].filter(Boolean).join(' · ');return el('article',{class:'mobile-record'},el('div',{class:'mobile-record-main'},el('button',{type:'button',class:'mobile-record-title',on:{click:()=>editRecord(r)}},dot(r.color),el('span',{},r.title+archiveMark(r)),el('span',{class:'mobile-arrow','aria-hidden':'true'},'›')),el('small',{class:'muted'},categoryBy(r.category_id)?.name||''),details?el('p',{class:'mobile-description'},details):null),statusField?el('div',{class:'mobile-status'},el('small',{class:'muted'},statusField.name),editableCell(statusField,r)):null); })));return;
  }
  if($('view').value==='cards'){
    host.append(el('div',{class:'cards'},records.map(r=>el('article',{class:'record-card',style:{borderLeftColor:safeColor(r.color)}},el('small',{},categoryBy(r.category_id)?.name||''),info(r),el('dl',{},fieldsFor(r.category_id).map(f=>[el('dt',{},f.name),el('dd',{},editableCell(f,r))]))))));return;
  }
  const fields=cat?fieldsFor(cat.id):[];
  host.append(el('div',{class:'table-wrap'},el('table',{},el('thead',{},el('tr',{},headerCell('title','Registro'),!cat?headerCell('category','Categoria'):null,fields.map(f=>headerCell(f.id,f.name)))),el('tbody',{},records.map(r=>el('tr',{},el('td',{},dot(r.color),' ',info(r)),!cat?el('td',{},categoryBy(r.category_id)?.name):null,fields.map(f=>el('td',{class:'editable-td'},editableCell(f,r)))))))));
  const wrap=host.querySelector('.table-wrap');if(wrap)wrap.scrollLeft=scroll;
}
function editableCell(f,r){
  const value=fieldDisplay(f,r);
  if(!active(r)||!active(categoryBy(r.category_id)||{})||!active(groupBy(categoryBy(r.category_id)?.group_id)||{}))return value;
  return el('button',{type:'button',class:'cell-edit',title:'Editar '+f.name,'aria-label':'Editar '+f.name+' de '+r.title,on:{click:()=>editCell(f,r)}},
    el('span',{class:'cell-value'},value),el('span',{class:'cell-caret','aria-hidden':'true'},isLink(f)||f.field_type==='boolean'?'▾':'✎'));
}
function linkCandidates(r,f){
  const old=linksFor(r.id).filter(l=>l.field_id===f.id);
  return sorted(state.records.filter(x=>(!f.target_category_id||x.category_id===f.target_category_id)&&
    ((active(x)&&active(categoryBy(x.category_id)||{})&&active(groupBy(categoryBy(x.category_id)?.group_id)||{}))||old.some(l=>l.target_record_id===x.id))));
}
function editCell(f,r){
  if(dialogBusy)return;
  if(f.field_type==='image'){showDialog(f.name+' · '+r.title,imageEditor(r,f));return;}
  if(isLink(f)&&!f.with_quantity&&!f.allow_multiple&&!(f.field_type==='relation'&&linksFor(r.id).some(l=>l.field_id===f.id&&l.note))){
    const selected=linksFor(r.id).find(l=>l.field_id===f.id);
    const choices=linkCandidates(r,f);
    const search=input('','search',{placeholder:'Buscar opções...', 'aria-label':'Buscar opções'});
    const choiceList=el('div',{class:'option-list'});
    const apply=id=>dialogAction(async()=>{
      const current=await result(table('relations').select('*').eq('workspace_id',state.workspace).eq('source_record_id',r.id).eq('field_id',f.id).maybeSingle());
      if(!id){if(current)await result(table('relations').delete().eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());return;}
      if(current?.target_record_id===id)return;
      if(current)await result(table('relations').update({target_record_id:id,note:'',quantity:null,unit:null}).eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());
      else await result(table('relations').insert({...base(),category_id:r.category_id,source_record_id:r.id,field_id:f.id,target_record_id:id,position:0}).select('id').single());
    });
    function draw(){
      const q=norm(search.value.trim());
      const filtered=choices.filter(x=>norm([x.title,x.legacy_code,categoryBy(x.category_id)?.name].join(' ')).includes(q));
      choiceList.replaceChildren(...filtered.map(x=>el('button',{type:'button',class:'choice-option'+(selected?.target_record_id===x.id?' chosen':''),disabled:!active(x),on:{click:()=>apply(x.id)}},
        chip(x),!f.target_category_id?el('small',{},categoryBy(x.category_id)?.name):null,selected?.target_record_id===x.id?el('span',{class:'option-check'},'✓'):null)));
      if(!filtered.length)choiceList.append(el('p',{class:'muted'},'Nenhuma opção encontrada.'));
    }
    search.addEventListener('input',draw);draw();
    showDialog(f.name+' · '+r.title,el('div',{class:'quick-editor'},search,choiceList,
      actions(button('Limpar seleção',()=>apply(null)),f.field_type==='relation'?button('Editar detalhes',()=>showDialog(f.name+' · '+r.title,relationEditor(r,f,true))):null,button('Cancelar',hideDialog))));
    return;
  }
  if(f.field_type==='choice'&&f.allow_multiple&&!f.with_quantity){
    const old=linksFor(r.id).filter(l=>l.field_id===f.id);
    const selected=new Set(old.map(l=>l.target_record_id));
    const choices=linkCandidates(r,f),search=input('','search',{placeholder:'Buscar opções...','aria-label':'Buscar opções'}),list=el('div',{class:'option-list'}),count=el('p',{class:'muted'});
    function draw(){
      const q=norm(search.value.trim());
      const filtered=choices.filter(x=>norm([x.title,x.legacy_code].join(' ')).includes(q));
      list.replaceChildren(...filtered.map(x=>{
        const c=input('','checkbox',{checked:selected.has(x.id),disabled:!active(x)&&!selected.has(x.id)});
        c.addEventListener('change',()=>{if(c.checked)selected.add(x.id);else selected.delete(x.id);count.textContent=selected.size+' selecionadas';});
        return el('label',{class:'choice-option'},c,chip(x));
      }));
      count.textContent=selected.size+' selecionadas';
    }
    search.addEventListener('input',draw);draw();
    showDialog(f.name+' · '+r.title,el('div',{class:'quick-editor'},search,list,count,actions(button('Cancelar',hideDialog),button('Salvar seleção',()=>dialogAction(async()=>{
      const current=await result(table('relations').select('*').eq('workspace_id',state.workspace).eq('source_record_id',r.id).eq('field_id',f.id));
      const existing=new Set(current.map(l=>l.target_record_id));
      const adds=[...selected].filter(id=>!existing.has(id));
      if(adds.length)await result(table('relations').insert(adds.map((id,i)=>({...base(),category_id:r.category_id,source_record_id:r.id,field_id:f.id,target_record_id:id,position:Math.max(-1,...current.map(l=>l.position))+i+1}))));
      const remove=current.filter(l=>!selected.has(l.target_record_id)).map(l=>l.id);
      if(remove.length)await result(table('relations').delete().eq('workspace_id',state.workspace).in('id',remove));
    }),'primary'))));
    return;
  }
  showDialog(f.name+' · '+r.title,isLink(f)?relationEditor(r,f,true):scalarEditor(r,f,true));
}
function editGroup(g){
  const name=input(g?.name||'','text',{required:true,maxLength:160}),desc=textarea(g?.description||''),[colors,color]=colorInput(g?.color),pos=input(g?.position??state.groups.length,'number',{min:0,step:1,required:true});
  const f=form(label('Nome',name),label('Descrição',desc),label('Cor',colors),label('Ordem',pos),actions(g?button(active(g)?'Arquivar':'Restaurar',()=>toggleArchive('groups',g),'danger'):null,saveButton()));
  showDialog(g?'Editar grupo':'Novo grupo',submitForm(f,()=>dialogAction(()=>saveEntity('groups',g,{name:name.value.trim(),description:desc.value,color:color.value||null,position:Number(pos.value),...(!g?{slug:uidSlug(name.value)}:{})}))));
}
function editCategory(c){
  const groups=sorted(state.groups.filter(g=>active(g)||g.id===c?.group_id));if(!groups.length){editGroup(null);return;}
  const name=input(c?.name||'','text',{required:true,maxLength:160}),desc=textarea(c?.description||''),[colors,color]=colorInput(c?.color),pos=input(c?.position??state.categories.length,'number',{min:0,step:1,required:true});
  const group=select(groups.map(g=>[g.id,g.name+archiveMark(g)]),c?.group_id||groups[0].id);
  const kind=select([['content','Categoria de conteúdo'],['catalog','Catálogo de opções']],c?.kind||'content');kind.disabled=!!c;
  let saved;
  const f=form(label('Nome',name),row(label('Grupo',group),label('Tipo',kind)),el('p',{class:'muted'},'Catálogos fornecem opções reutilizáveis para campos de seleção. A cor da opção acompanha todos os registros que a utilizam.'),label('Descrição',desc),row(label('Cor',colors),label('Ordem',pos)),actions(c?button(active(c)?'Arquivar':'Restaurar',()=>toggleArchive('categories',c),'danger'):null,saveButton()));
  showDialog(c?'Editar categoria':'Nova categoria',submitForm(f,()=>dialogAction(async()=>{saved=await saveEntity('categories',c,{name:name.value.trim(),group_id:group.value,kind:kind.value,description:desc.value,color:color.value||null,position:Number(pos.value),...(!c?{slug:uidSlug(name.value)}:{})});},()=>{state.category=saved.id;render();hideDialog();})));
}
function manageFields(cat){
  const f=el('div',{},el('p',{class:'muted'},'Os campos definem as colunas e formulários desta categoria.'),fieldsFor(cat.id,true).map(x=>el('div',{class:'inline-list'},el('div',{},el('strong',{},x.name+archiveMark(x)),el('div',{class:'muted'},TYPES[x.field_type]+(x.target_category_id?' · '+(categoryBy(x.target_category_id)?.name||''):'')+(x.allow_multiple?' · múltiplo':''))),button('Editar',()=>editField(cat,x)))),actions(button('+ Novo campo',()=>editField(cat,null),'primary')));
  showDialog('Campos · '+cat.name,f);
}
function editField(cat,f){
  const name=input(f?.name||'','text',{required:true,maxLength:160}),desc=textarea(f?.description||''),type=select(Object.entries(TYPES),f?.field_type||'text'),unit=input(f?.unit||''),pos=input(f?.position??fieldsFor(cat.id,true).length,'number',{min:0,step:1,required:true});
  const target=select([]),[multiL,multi]=checkbox('Permitir várias opções',f?.allow_multiple),[qtyL,qty]=checkbox('Permitir quantidade e unidade por vínculo',f?.with_quantity),[reqL,req]=checkbox('Marcar como recomendado',f?.required);
  const targetLabel=label('Categoria de destino',target),unitLabel=label('Unidade (opcional)',unit);
  let lastTarget=f?.target_category_id||'';
  function update(){
    const t=type.value,link=['choice','relation'].includes(t);
    targetLabel.hidden=!link;multiL.hidden=!link;qtyL.hidden=t!=='relation';unitLabel.hidden=link;
    const choices=sorted(state.categories.filter(c=>(active(c)||c.id===f?.target_category_id)&&(t!=='choice'||c.kind==='catalog')));
    const options=[...(t==='relation'?[['','Qualquer categoria']]:[['','Selecione um catálogo']]),...choices.map(c=>[c.id,c.name+archiveMark(c)])];
    target.replaceChildren(...options.map(([v,n])=>el('option',{value:v},n)));target.value=options.some(([v])=>v===lastTarget)?lastTarget:'';target.required=t==='choice';
  }
  type.addEventListener('change',()=>{lastTarget=target.value;update();});target.addEventListener('change',()=>lastTarget=target.value);update();
  const used=f&&(state.field_values.some(v=>v.field_id===f.id)||state.relations.some(v=>v.field_id===f.id));if(used){type.disabled=target.disabled=multi.disabled=qty.disabled=true;}
  const fm=form(label('Nome',name),label('Tipo',type),targetLabel,multiL,qtyL,unitLabel,reqL,label('Descrição / orientação',desc),label('Ordem',pos),used?el('p',{class:'muted'},'Tipo, destino e cardinalidade ficam fixos enquanto existirem dados neste campo.'):null,actions(button('Voltar',()=>manageFields(cat)),f?button(active(f)?'Arquivar':'Restaurar',()=>toggleArchive('fields',f,()=>manageFields(cat)),'danger'):null,saveButton()));
  showDialog(f?'Editar campo':'Novo campo',submitForm(fm,()=>dialogAction(()=>saveEntity('fields',f,{category_id:cat.id,name:name.value.trim(),field_type:type.value,target_category_id:['choice','relation'].includes(type.value)?target.value||null:null,allow_multiple:['choice','relation'].includes(type.value)&&multi.checked,with_quantity:type.value==='relation'&&qty.checked,unit:['choice','relation'].includes(type.value)?null:unit.value||null,description:desc.value,required:req.checked,position:Number(pos.value),...(!f?{slug:uidSlug(name.value)}:{})}),()=>manageFields(cat))));
}
function chooseRecordCategory(){
  if(state.category){editRecord(null,categoryBy(state.category));return;}
  const cats=sorted(state.categories.filter(c=>active(c)&&active(groupBy(c.group_id)||{})));
  if(!cats.length){editCategory(null);return;}
  const cat=select(cats.map(c=>[c.id,(groupBy(c.group_id)?.name||'')+' / '+c.name]),cats[0].id);
  const f=form(label('Categoria',cat),actions(saveButton('Continuar')));
  showDialog('Novo registro',submitForm(f,()=>editRecord(null,categoryBy(cat.value))));
}
function editRecord(r,cat=categoryBy(r?.category_id)){
  if(!cat)return;
  const title=input(r?.title||'','text',{maxLength:300,required:true}),desc=textarea(r?.description||''),legacy=input(r?.legacy_code||''),[colors,color]=colorInput(r?.color),pos=input(r?.position??state.records.filter(x=>x.category_id===cat.id).length,'number',{min:0,step:1,required:true});
  let saved;
  const currentCore=()=>({title:title.value.trim(),description:desc.value,legacy_code:legacy.value.trim()||null,color:color.value||null,position:Number(pos.value)});
  let coreBaseline=currentCore();
  const saveCore=async()=>{const desired=currentCore();if(!r){saved=await saveEntity('records',null,{category_id:cat.id,...desired});return;}const patch=Object.fromEntries(Object.entries(desired).filter(([k,v])=>v!==coreBaseline[k]));if(Object.keys(patch).length)await saveEntity('records',r,patch);coreBaseline=desired;saved={id:r.id};};
  const core=form(label('Nome',title),label('Descrição',desc),row(label('Código legado (opcional)',legacy),label('Ordem',pos)),label('Cor do registro (herdada nas seleções)',colors),actions(r?button(active(r)?'Arquivar':'Restaurar',()=>toggleArchive('records',r,()=>editRecord(recordBy(r.id))),'danger'):null,saveButton(r?'Salvar dados básicos':'Criar registro')));
  const body=el('div',{},submitForm(core,()=>dialogAction(saveCore,()=>{if(r)msg('dialogMessage','Dados básicos salvos.');else editRecord(recordBy(saved.id));})));
  let checkDirty=()=>JSON.stringify(currentCore())!==JSON.stringify(coreBaseline);
  if(r){
    if(window.SpriteStudio)body.append(actions(button('Gerenciar sprites',()=>{if(hideDialog())window.SpriteStudio.open(r.id);},'primary')));
    const fields=fieldsFor(cat.id);
    body.append(el('h3',{class:'section-title'},'Campos personalizados'),el('p',{class:'muted'},'Você pode salvar cada campo ou todas as alterações de uma vez.'));
    if(!active(r))body.append(el('p',{class:'muted'},'Restaure o registro para editar os campos.'));
    else if(!fields.length)body.append(el('p',{class:'muted'},'Nenhum campo definido nesta categoria.'),button('Configurar campos',()=>manageFields(cat)));
    else {
      const panels=fields.map(f=>f.field_type==='image'?imageEditor(r,f):isLink(f)?relationEditor(r,f):scalarEditor(r,f));
      checkDirty=()=>JSON.stringify(currentCore())!==JSON.stringify(coreBaseline)||panels.some(p=>p.isDirty());
      const saveAll=button('Salvar todas as alterações',()=>{
        if(!core.reportValidity()||!panels.filter(p=>p.isDirty()).every(p=>p.querySelector('form').reportValidity()))return;
        dialogAction(async()=>{await saveCore();for(const p of panels)if(p.isDirty())await p.saveField();},()=>editRecord(recordBy(r.id)));
      },'primary');
      body.insertBefore(actions(saveAll),core);
      const fieldSearch=input('','search',{placeholder:'Encontrar campo neste registro…','aria-label':'Encontrar campo neste registro'});fieldSearch.addEventListener('input',()=>{const q=norm(fieldSearch.value);panels.forEach((p,i)=>p.hidden=!norm(fields[i].name).includes(q));});
      body.append(fieldSearch,...panels,actions(button('Salvar todas as alterações',()=>saveAll.click(),'primary')));
    }
    const incoming=state.relations.filter(l=>l.target_record_id===r.id);
    if(incoming.length)body.append(el('h3',{class:'section-title'},'Usado em'),el('div',{},incoming.map(l=>{const source=recordBy(l.source_record_id);return source?el('div',{class:'inline-list'},el('div',{},button(source.title,()=>{if(confirmDiscard())editRecord(source);},'record-link'),el('div',{class:'muted'},(categoryBy(source.category_id)?.name||'')+' · '+(state.fields.find(f=>f.id===l.field_id)?.name||'')))):null;})));
  }
  else body.append(el('p',{class:'muted'},'Após criar o registro, os campos personalizados estarão disponíveis para edição.'));
  showDialog((r?'Editar registro':'Novo registro')+' · '+cat.name,body);dialogDirtyCheck=checkDirty;
}
function scalarEditor(r,f,quick=false){
  const old=valuesFor(r.id).find(v=>v.field_id===f.id);
  const value=old?.value;
  const t=f.field_type;let n,control;
  if(t==='long_text')control=n=textarea(value??'');
  else if(t==='boolean')control=n=select([['','Não definido'],['true','Sim'],['false','Não']],value===undefined?'':String(value));
  else if(t==='color'){const pair=colorInput(value);control=pair[0];n=pair[1];}
  else if(t==='integer'||t==='number')control=n=input(value??'','number',{step:t==='integer'?1:'any'});
  else control=n=input(value??'',t==='date'?'date':t==='url'?'url':'text');
  const fm=form(control,actions(saveButton('Salvar campo')));
  // Each field is saved separately so the user can see precisely what succeeded.
  const panel=el('div',{class:'field-block'},el('h3',{},f.name+(f.required?' *':'')+(f.unit?' ('+f.unit+')':'')),f.description?el('small',{},f.description):null,fm);
  let baseline=n.value;panel.isDirty=()=>n.value!==baseline;
  panel.saveField=async()=>{
    const raw=n.value;let v=raw;
    const current=await result(table('field_values').select('*').eq('workspace_id',state.workspace).eq('record_id',r.id).eq('field_id',f.id).maybeSingle());
    if(raw===''){if(current)await result(table('field_values').delete().eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());baseline=raw;return;}
    if(t==='integer'||t==='number'){v=Number(raw);if(!Number.isFinite(v)||(t==='integer'&&!Number.isSafeInteger(v)))throw Error('Número inválido');}
    if(t==='boolean')v=raw==='true';
    if(t==='color'&&!/^#[0-9a-f]{6}$/i.test(v))throw Error('Use uma cor #RRGGBB');
    const payload={...base(),category_id:r.category_id,record_id:r.id,field_id:f.id,value:v};
    if(current)await result(table('field_values').update({value:v}).eq('workspace_id',state.workspace).eq('id',current.id).select('id').single());
    else await result(table('field_values').insert(payload).select('id').single());
    baseline=raw;
  };
  submitForm(fm,()=>dialogAction(panel.saveField,quick?undefined:()=>msg('dialogMessage','Campo salvo.')));
  return panel;
}
function relationEditor(r,f,quick=false){
  const old=linksFor(r.id).filter(l=>l.field_id===f.id).sort((a,b)=>a.position-b.position);
  const candidates=linkCandidates(r,f);
  const rows=[],list=el('div'),fm=form(list);
  const options=[['','Selecione…'],...candidates.map(x=>[x.id,x.title+(!f.target_category_id?' · '+(categoryBy(x.category_id)?.name||''):'')+archiveMark(x)])];
  const addButton=button('+ Adicionar opção',()=>{addRow();dialogDirty=true;});
  function addRow(link){
    const target=select(options,link?.target_record_id||''),quantity=input(link?.quantity??'','number',{min:0,step:'any'}),unit=input(link?.unit||'','text',{placeholder:'ex.: kg'}),note=input(link?.note||'','text',{placeholder:'Observação (opcional)'});
    const filter=input('','search',{placeholder:'Filtrar registros...', 'aria-label':'Filtrar registros'});
    filter.addEventListener('input',()=>{const chosen=target.value,q=filter.value.trim().toLocaleLowerCase('pt-BR');target.replaceChildren(...options.filter(([v,t])=>!v||v===chosen||t.toLocaleLowerCase('pt-BR').includes(q)).map(([v,t])=>el('option',{value:v},t)));target.value=chosen;});
    const preview=el('div',{class:'muted'});function previewColor(){preview.replaceChildren(target.value?chip(recordBy(target.value)):null);}target.addEventListener('change',previewColor);previewColor();
    const obj={target,quantity,unit,note,link,wrap:null};
    const remove=button('Remover',()=>{obj.wrap.remove();rows.splice(rows.indexOf(obj),1);addButton.disabled=false;dialogDirty=true;});
    obj.wrap=el('div',{class:'field-block'},el('div',{class:'relation-row'+(f.with_quantity?'':' simple')},el('div',{class:'relation-target'},filter,label('Registro vinculado',target),preview),f.with_quantity?label('Quantidade',quantity):null,f.with_quantity?label('Unidade',unit):null,remove,f.field_type==='relation'?el('div',{class:'relation-note'},label('Nota',note)):null));
    rows.push(obj);list.append(obj.wrap);addButton.disabled=!f.allow_multiple&&rows.length>0;
  }
  old.forEach(addRow);if(!old.length)addRow();
  fm.append(actions(addButton,saveButton('Salvar vínculos')));
  if(!candidates.length)fm.prepend(el('small',{},'Não há opções disponíveis. Cadastre registros na categoria de destino.'));
  const panel=el('div',{class:'field-block'},el('h3',{},f.name+(f.required?' *':'')),el('small',{},[TYPES[f.field_type],f.target_category_id?categoryBy(f.target_category_id)?.name:'Qualquer categoria',f.description].filter(Boolean).join(' · ')),fm);
  const readDesired=()=>rows.filter(o=>o.target.value).map((o,i)=>({target_record_id:o.target.value,quantity:f.with_quantity&&o.quantity.value!==''?Number(o.quantity.value):null,unit:f.with_quantity?o.unit.value||null:null,note:f.field_type==='relation'?o.note.value:'',position:i}));
  let baseline=JSON.stringify(readDesired());panel.isDirty=()=>JSON.stringify(readDesired())!==baseline;
  panel.saveField=async()=>{
    const desired=readDesired();
    if(!f.allow_multiple&&desired.length>1)throw Error('Apenas uma opção é permitida');
    if(new Set(desired.map(x=>x.target_record_id)).size!==desired.length)throw Error('Há opções repetidas');
    if(desired.some(x=>x.quantity!==null&&(!Number.isFinite(x.quantity)||x.quantity<0)))throw Error('Quantidade inválida');
    const current=await result(table('relations').select('*').eq('workspace_id',state.workspace).eq('source_record_id',r.id).eq('field_id',f.id));
    // Single-valued fields can be changed by updating the existing row, avoiding an intermediate deletion.
    if(!f.allow_multiple&&current.length===1&&desired.length===1){
      const a=current[0],b=desired[0];if(!sameLink(a,b))await result(table('relations').update(b).eq('workspace_id',state.workspace).eq('id',a.id).select('id').single());baseline=JSON.stringify(desired);return;
    }
    // Insert and update before removing obsolete rows; avoid losing existing values if insertion fails.
    for(const b of desired){
      const a=current.find(x=>x.target_record_id===b.target_record_id);
      if(a){if(!sameLink(a,b))await result(table('relations').update(b).eq('workspace_id',state.workspace).eq('id',a.id));}
      else await result(table('relations').insert({...base(),category_id:r.category_id,source_record_id:r.id,field_id:f.id,...b}));
    }
    const remove=current.filter(a=>!desired.some(b=>b.target_record_id===a.target_record_id)).map(a=>a.id);
    if(remove.length)await result(table('relations').delete().eq('workspace_id',state.workspace).in('id',remove));
    baseline=JSON.stringify(desired);
  };
  submitForm(fm,()=>dialogAction(panel.saveField,quick?undefined:()=>msg('dialogMessage','Vínculos salvos.')));
  return panel;
}
function sameLink(a,b){return a.target_record_id===b.target_record_id&&(a.quantity==null?null:Number(a.quantity))===b.quantity&&(a.unit||null)===b.unit&&(a.note||'')===b.note&&a.position===b.position;}
async function sessionChanged(session){
  const user=session?.user||null;
  if(user?.id===state.user?.id&&state.workspace)return;
  if(!user&&!state.user){$('login').hidden=false;$('studio').hidden=true;return;}
  window.SpriteStudio?.reset();const gen=++authGeneration;loadSequence++;dialogDirty=false;dialogDirtyCheck=null;setBusy(false);viewSettings.clear();indexes.clear();state.user=user;state.workspace=null;state.category=null;page=1;
  for(const n of ['groups','categories','fields','records','field_values','relations'])state[n]=[];
  if($('dialog').open)$('dialog').close();$('records').replaceChildren();$('categories').replaceChildren();
  if(!user){$('studio').hidden=true;$('login').hidden=false;msg('authMessage');return;}
  $('account').textContent=user.email||'Conta Ingnomia';$('login').hidden=true;$('studio').hidden=false;msg('status','Conectando ao workspace…');
  try{const w=await result(db.rpc('ids_create_workspace',{p_name:'Ingnomia +++'}));if(gen!==authGeneration)return;state.workspace=w;state.category=uiStorage.get(w+'-category')||null;await loadData(gen);if(gen===authGeneration)msg('status');}
  catch(e){if(gen===authGeneration)msg('status','Erro ao conectar: '+fail(e)+'. Verifique o projeto Supabase e tente Atualizar.',true);}
}
async function auth(signup){
  if(!$('loginForm').reportValidity())return;
  const f=$('loginForm');if(f.dataset.busy)return;f.dataset.busy='1';const buttons=[...f.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);msg('authMessage','Conectando…');
  try{
    const email=$('email').value.trim(),password=$('password').value;
    if(signup){const data=await result(db.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}}));if(!data.session)msg('authMessage','Confira seu e-mail para confirmar a conta. Depois entre aqui.');}
    else{await result(db.auth.signInWithPassword({email,password}));msg('authMessage');}
    $('password').value='';
  }catch(e){msg('authMessage',fail(e),true);}
  finally{delete f.dataset.busy;buttons.forEach(b=>b.disabled=false);}
}
async function autoRefresh(){if(document.hidden||!state.workspace||state.working||dialogBusy||$('dialog').open||($('spritesStudio')&&!$('spritesStudio').hidden))return;state.working=true;try{await loadData();}catch(e){msg('status','Falha ao sincronizar: '+fail(e),true);}finally{state.working=false;}}
function init(){
  if(!window.supabase?.createClient){$('loginForm').addEventListener('submit',e=>e.preventDefault());$('loginForm').querySelectorAll('button').forEach(b=>b.disabled=true);msg('authMessage','Não foi possível carregar o cliente Supabase. Verifique a internet e recarregue.',true);return;}
  db=window.supabase.createClient(URL_SUPABASE,PUBLIC_KEY,{auth:{storageKey:'ingnomia-design-studio-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  $('loginForm').addEventListener('submit',e=>{e.preventDefault();auth(false);});$('signup').addEventListener('click',()=>auth(true));
  db.auth.onAuthStateChange((event,session)=>{if(['INITIAL_SESSION','SIGNED_IN','SIGNED_OUT','USER_UPDATED'].includes(event))setTimeout(()=>sessionChanged(session),0);});
  $('refresh').addEventListener('click',async()=>{if(state.working||dialogBusy)return;state.working=true;try{if(!state.workspace){await sessionChanged(await result(db.auth.getSession()).then(d=>d.session));}else{await loadData();msg('status','Dados atualizados.');}}catch(e){msg('status',fail(e),true);}finally{state.working=false;}});
  $('logout').addEventListener('click',async()=>{try{await result(db.auth.signOut({scope:'local'}));}catch(e){msg('status',fail(e),true);}});
  $('addGroup').addEventListener('click',()=>editGroup(null));$('addCategory').addEventListener('click',()=>editCategory(null));$('addRecord').addEventListener('click',chooseRecordCategory);$('allRecords').addEventListener('click',()=>selectCategory(null));
  document.addEventListener('visibilitychange',autoRefresh);setInterval(autoRefresh,180000);
  $('filterToggle').addEventListener('click',()=>{settings().filterOpen=!settings().filterOpen;renderFilters();});
  $('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;renderRecords();},120);});$('view').addEventListener('change',()=>{uiStorage.set('view',$('view').value);page=1;renderRecords();});$('archived').addEventListener('change',()=>{page=1;render();});$('closeDialog').addEventListener('click',()=>hideDialog());$('dialog').addEventListener('cancel',e=>{e.preventDefault();hideDialog();});
  const mobile=typeof matchMedia==='function'&&matchMedia('(max-width:760px)').matches;const preferred=uiStorage.get('view');$('view').value=['list','table','cards'].includes(preferred)?preferred:mobile?'list':'table';
  $('mobileCategory')?.addEventListener('change',e=>selectCategory(e.target.value));$('libraryToggle')?.addEventListener('click',()=>{const open=$('libraryPanel').classList.toggle('mobile-open');$('libraryToggle').setAttribute('aria-expanded',String(open));});
  $('dialogBody').addEventListener('input',()=>{dialogDirty=true;});$('dialogBody').addEventListener('change',()=>{dialogDirty=true;});
  if(typeof window.addEventListener==='function'){window.addEventListener('online',()=>{msg('status','Conexão restabelecida.');autoRefresh();});window.addEventListener('offline',()=>msg('status','Sem internet. Alterações só serão salvas quando a conexão voltar.',true));window.addEventListener('beforeunload',e=>{if(hasUnsaved()||dialogBusy){e.preventDefault();e.returnValue='';}});}

}
init();
