/* Local recovery of BioLab-owned ZIPs. Append-only; never imports credentials or quotas. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabRestore=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MiB=1048576,MAX_ZIP=110*MiB,MAX_METADATA=24*MiB,MAX_DOCS=80*MiB,MAX_ENTRIES=2048;
 const TABLES=Object.freeze(['academic_years','semesters','subjects','chapters','course_groups','course_group_links','course_cm_links','notes','flashcards','question_bank','exam_answers','library_visibility','documents','workshops','account_sync']);
 const fail=m=>{throw Error(m)},ok=(v,m)=>{if(!v)fail(m)},obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v),str=(v,max=1000)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v),id=v=>str(v,200)&&/^[\w-]+$/.test(v);
 const same=(a,b)=>canonical(a)===canonical(b);
 function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(obj(v))return '{'+Object.keys(v).filter(k=>v[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v)}
 function inspectJSON(v,depth=0){ok(depth<80,'JSON trop imbriqué.');if(Array.isArray(v)){for(const x of v)inspectJSON(x,depth+1)}else if(obj(v)){for(const [k,x] of Object.entries(v)){ok(!['__proto__','prototype','constructor'].includes(k),'Clé JSON interdite.');inspectJSON(x,depth+1)}}}
 const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
 function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0}
 // Strict subset of ZIP produced by JSZip (no ZIP64, encryption, streams, duplicate names or ambiguous local headers).
 function zipIndex(bytes){
  ok(bytes instanceof Uint8Array&&bytes.length>=22&&bytes.length<=MAX_ZIP,'Archive ZIP trop volumineuse ou invalide.');
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=o=>d.getUint16(o,true),u32=o=>d.getUint32(o,true),decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
  const end=bytes.length-22;ok(u32(end)===0x06054b50&&u16(end+20)===0&&u16(end+4)===0&&u16(end+6)===0,'Format ZIP non pris en charge.');
  const count=u16(end+10),len=u32(end+12),start=u32(end+16);ok(count===u16(end+8)&&count<=MAX_ENTRIES&&start+len===end,'Répertoire ZIP invalide.');
  let p=start,total=0;const entries=new Map(),ranges=[];
  for(let i=0;i<count;i++){
   ok(p+46<=end&&u32(p)===0x02014b50,'Entrée ZIP invalide.');
   const flag=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),size=u32(p+24),nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),offset=u32(p+42);
   ok(!(flag&~0x0800)&&[0,8].includes(method)&&u16(p+34)===0&&p+46+nl+xl+cl<=end,'Compression ZIP non prise en charge.');
   const name=decode(bytes.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;
   ok(!entries.has(name)&&(/^(manifest\.json|donnees\.json|LISEZ-MOI\.txt|documents\/)$/u.test(name)||/^documents\/\d{4,5}-[^/\\\x00-\x1f\x7f]+$/u.test(name)),'Chemin ou doublon ZIP interdit.');
   const cap=name==='donnees.json'?MAX_METADATA:name.startsWith('documents/')&&name!=='documents/'?MAX_DOCS:65536;
   ok(size<=cap&&compressed<=MAX_ZIP&&offset+30<=start&&u32(offset)===0x04034b50,'Taille ZIP invalide.');
   ok(u16(offset+6)===flag&&u16(offset+8)===method&&u32(offset+14)===crc&&u32(offset+18)===compressed&&u32(offset+22)===size,'En-tête ZIP incohérent.');
   const a=offset+30+u16(offset+26)+u16(offset+28);
   ok(a<=start&&a+compressed<=start&&decode(bytes.subarray(offset+30,offset+30+u16(offset+26)))===name,'En-tête local ZIP invalide.');
   ok(method!==0||size===compressed,'Taille ZIP incohérente.');if(name==='documents/')ok(size===0&&compressed===0,'Dossier ZIP invalide.');
   ranges.push([offset,a+compressed]);total+=size;ok(total<=MAX_DOCS+MAX_METADATA+131072,'Archive décompressée trop volumineuse.');
   entries.set(name,{size,crc});
  }
  ranges.sort((a,b)=>a[0]-b[0]);ok(p===end&&ranges[0]?.[0]===0&&ranges.every((r,i)=>!i||r[0]===ranges[i-1][1])&&ranges.at(-1)?.[1]===start,'Entrées ZIP superposées ou données cachées.');
  ok(entries.has('manifest.json')&&entries.has('donnees.json'),'Sauvegarde BioLab incomplète.');return entries;
 }
 function readEntry(zip,name,expected,guard){
  const entry=zip.file(name);ok(entry,'Fichier absent : '+name);
  return new Promise((resolve,reject)=>{let n=0,stopped=false;const out=new Uint8Array(expected.size),stream=entry.internalStream('uint8array');
   function stop(e){if(stopped)return;stopped=true;stream.pause();reject(e)}
   stream.on('data',chunk=>{if(stopped)return;try{guard();ok(n+chunk.length<=out.length,'Taille décompressée incohérente.');out.set(chunk,n);n+=chunk.length}catch(e){stop(e)}});
   stream.on('error',stop);stream.on('end',()=>{if(stopped)return;try{guard();ok(n===out.length&&crc32(out)===expected.crc,'Fichier ZIP altéré ou incomplet.');resolve(out)}catch(e){stop(e)}});stream.resume();
  });
 }
 function keyFor(table,r){if(table==='question_bank')return 'question:'+canonical([r.scope_key,r.source,r.level,r.question_key]);if(table==='account_sync')return 'key:'+r.key;if(table==='library_visibility')return 'visibility:'+r.item_type+':'+r.item_id;if(table==='course_group_links')return 'group:'+r.group_id+':'+r.chapter_id;if(table==='course_cm_links')return 'cm:'+r.exercise_id+':'+r.cm_id;return 'id:'+r.id}
 function validateRow(table,r,owner){
  ok(obj(r)&&id(r.id)&&r.user_id===owner,'Ligne invalide ou appartenant à un autre compte.');
  for(const k of ['chapter_id','subject_id','year_id','semester_id','group_id','exercise_id','cm_id'])if(r[k]!=null)ok(id(r[k]),'Référence de bibliothèque invalide.');
  if(['academic_years','semesters','chapters','course_groups','documents','workshops','notes'].includes(table))ok(typeof r.title==='string'&&r.title.trim().length>0,'Titre de ressource invalide.');
  if(table==='subjects')ok(typeof r.name==='string'&&r.name.trim(),'UE invalide.');
  if(table==='notes')ok(typeof r.content==='string','Note invalide.');
  if(table==='workshops')ok(typeof r.html==='string'&&r.html.length<=MiB,'Atelier invalide.');
  if(table==='flashcards')ok(typeof r.question==='string'&&typeof r.answer==='string','Flashcard invalide.');
  if(table==='question_bank')ok(str(r.scope_key,250)&&str(r.source,100)&&str(r.level,100)&&typeof r.question_key==='string'&&r.question_key.trim()&&obj(r.payload)&&typeof r.payload.question==='string','Question de banque invalide.');
  if(table==='flashcards')ok(Number.isSafeInteger(r.review_count??0)&&(r.review_count??0)>=0&&typeof r.answer==='string','Historique de carte invalide.');
  if(table==='library_visibility')ok(['academic_years','semesters','subjects','chapters','course_groups','pdf'].includes(r.item_type)&&(r.item_type==='pdf'?str(r.item_id,600)&&/^[\w:-]+$/.test(r.item_id):id(r.item_id))&&['archived','trashed'].includes(r.state),'État d’archivage invalide.');
  if(table==='course_group_links')ok(id(r.group_id)&&id(r.chapter_id),'Lien de chapitre invalide.');
  if(table==='course_cm_links')ok(id(r.exercise_id)&&id(r.cm_id),'Lien CM/TD invalide.');
  if(table==='account_sync')ok(str(r.key,1200)&&/^(?:profile$|exam$|event:|done:|pdf:|science-v1:|td-chat-v1:)/.test(r.key)&&obj(r.value),'Clé de mémoire non autorisée.');
 }
 const scopeOK=v=>id(v)||typeof v==='string'&&/^(?:personal-notes|annales):[\w-]+$/.test(v)&&v.length<=250;
 function validateMeta(data,manifest,owner){
  ok(obj(data)&&obj(manifest)&&data.format==='biolab-local-backup'&&manifest.format===data.format&&data.schemaVersion===1&&manifest.schemaVersion===1,'Format de sauvegarde BioLab inconnu.');
  ok(data.owner===owner,'Cette sauvegarde appartient à un autre compte BioLab.');ok(typeof data.createdAt==='string'&&Number.isFinite(Date.parse(data.createdAt))&&data.createdAt===manifest.createdAt,'Date de sauvegarde invalide.');
  ok(obj(data.tables)&&obj(data.local)&&Array.isArray(data.documents)&&Array.isArray(data.sources),'Données de sauvegarde incomplètes.');
  ok(obj(manifest.counts)&&Object.keys(data.tables).length===TABLES.length&&TABLES.every(t=>Object.hasOwn(data.tables,t))&&Object.keys(manifest.counts).length===TABLES.length,'Tables de sauvegarde non reconnues.');
  for(const table of TABLES){const rows=data.tables[table];ok(Array.isArray(rows)&&rows.length===manifest.counts[table]&&rows.length<=100000,'Nombre de lignes invalide.');const ids=new Set(),keys=new Set();for(const r of rows){validateRow(table,r,owner);const key=keyFor(table,r);ok(!ids.has(r.id)&&!keys.has(key),'Doublon dans '+table+'.');ids.add(r.id);keys.add(key)}}
  const docIds=new Set(),paths=new Set();let included=0,docBytes=0;
  for(const r of data.documents){ok(obj(r)&&r.owner===owner&&id(r.id)&&scopeOK(r.chapter)&&str(r.name,1000)&&!docIds.has(r.id)&&typeof r.originalIncluded==='boolean','Document de sauvegarde invalide.');docIds.add(r.id);
   if(r.originalIncluded){ok(str(r.archivePath,500)&&r.archivePath.startsWith('documents/')&&!paths.has(r.archivePath)&&Number.isSafeInteger(r.originalSize)&&r.originalSize>0&&r.originalSize<=MAX_DOCS,'Original PDF invalide.');paths.add(r.archivePath);included++;docBytes+=r.originalSize}else ok(r.archivePath===null,'Original omis incohérent.');
  }
  ok(docBytes<=MAX_DOCS&&manifest.documentsTotal===data.documents.length&&manifest.documentsIncluded===included&&manifest.documentsOmitted===data.documents.length-included&&manifest.documentBytes===docBytes,'Inventaire PDF incohérent.');
  const sourceKeys=new Set();for(const s of data.sources){ok(obj(s)&&Array.isArray(s.key)&&s.key.length===3&&s.key[0]===owner&&scopeOK(s.key[1])&&str(s.key[2],3000)&&obj(s.record),'Mémoire de source invalide.');const k=canonical(s.key);ok(!sourceKeys.has(k),'Mémoire de source en double.');sourceKeys.add(k)}
  ok(manifest.sourceRecords===data.sources.length&&manifest.localEntries===Object.keys(data.local).length,'Inventaire des données locales incohérent.');
  // The account_sync table is the authoritative copy of the four synchronized
  // local views. Do not silently drop a view that wasn't actually persisted.
  const sync=new Map(data.tables.account_sync.map(r=>[r.key,r.value.data])),prefix='biolab40:'+owner+':';
  for(const key of ['profile','exam','done','events41']){
   const raw=data.local[prefix+key];if(raw===undefined)continue;let v;try{v=JSON.parse(raw);inspectJSON(v)}catch{fail('Préférence locale illisible.')}
   const expected=key==='done'?Object.fromEntries([...sync].filter(([k,x])=>k.startsWith('done:')&&x).map(([k,x])=>[k.slice(5),x])):key==='events41'?[...sync].filter(([k,x])=>k.startsWith('event:')&&x).map(([,x])=>x):sync.get(key)??null;
   const ordered=a=>Array.isArray(a)?[...a].sort((a,b)=>String(a?.id).localeCompare(String(b?.id))):a;
   if(v===null&&(key==='events41'&&expected.length===0||key==='done'&&Object.keys(expected).length===0))continue;
   ok(same(key==='events41'?ordered(v):v,key==='events41'?ordered(expected):expected),'La sauvegarde contient une préférence non enregistrée : réexporte après synchronisation locale.');
  }
  for(const [k,v] of Object.entries(data.local))ok(typeof v==='string'&&k.length<=5000&&(k.startsWith('biolab40:'+owner+':')||k.startsWith('biolab-note-draft:'+owner+':')),'Donnée d’un autre compte ou clé locale interdite.');
 }
 async function parse({Zip,bytes,owner,guard=()=>{},progress=()=>{}}){
  guard();const entries=zipIndex(bytes);const zip=await Zip.loadAsync(bytes);guard();
  const read=async n=>readEntry(zip,n,entries.get(n),guard),json=async n=>{const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await read(n)));inspectJSON(x);return x};
  const manifest=await json('manifest.json'),data=await json('donnees.json');ok(manifest.metadataBytes===entries.get('donnees.json').size,'Taille des métadonnées incohérente.');validateMeta(data,manifest,owner);
  const expected=new Set(['manifest.json','donnees.json','LISEZ-MOI.txt','documents/',...data.documents.filter(r=>r.originalIncluded).map(r=>r.archivePath)]);ok([...entries.keys()].every(n=>expected.has(n)),'Fichier non déclaré dans la sauvegarde.');
  const docs=[];for(const r of data.documents){if(!r.originalIncluded)continue;guard();progress('Vérification des PDF : '+(docs.length+1)+' / '+manifest.documentsIncluded+'…');const actual=entries.get(r.archivePath);ok(actual?.size===r.originalSize,'Taille PDF incohérente.');const b=await read(r.archivePath);const {originalIncluded,archivePath,originalSize,...meta}=r;
   const head=String.fromCharCode(...b.subarray(0,12)),ext=r.name.split('.').at(-1).toLowerCase();let mime=null;
   if(head.startsWith('%PDF-'))mime='application/pdf';
   else if(r.chapter.startsWith('personal-notes:')){
    if(ext==='docx'&&head.startsWith('PK'))mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    else if(ext==='txt')mime='text/plain';
    else if(['jpg','jpeg'].includes(ext)&&b[0]===255&&b[1]===216&&b[2]===255)mime='image/jpeg';
    else if(ext==='png'&&b[0]===137&&head.slice(1,4)==='PNG')mime='image/png';
    else if(ext==='webp'&&head.startsWith('RIFF')&&head.slice(8,12)==='WEBP')mime='image/webp';
   }
   ok(mime||!['pdf','docx','jpg','jpeg','png','webp','txt'].includes(ext),'Original illisible ou format incohérent.');
   docs.push({...meta,blob:new Blob([b],{type:mime||'application/octet-stream'})});}
  guard();return {data,manifest,docs};
 }
 function tablePlan(incoming,current,owner){
  const adds={},conflicts=[],skips={};for(const table of TABLES){const old=current[table]??[],rows=incoming[table]??[],ids=new Map(),keys=new Map();for(const r of old){ok(r.user_id===owner&&id(r.id),'Stockage local incohérent.');ids.set(r.id,r);keys.set(keyFor(table,r),r)}adds[table]=[];skips[table]=0;
   for(const r of rows){const a=ids.get(r.id),b=keys.get(keyFor(table,r));if(a&&b&&a!==b){conflicts.push(table);continue}const existing=a||b;if(existing){if(same(existing,r)||table==='account_sync'&&existing.key===r.key&&same(existing.value,r.value))skips[table]++;else conflicts.push(table);continue}adds[table].push(r)}
  }
  const combined=Object.fromEntries(TABLES.map(t=>[t,new Map([...(current[t]??[]),...adds[t]].map(r=>[r.id,r]))]));
  const check=(r,k,t,required=false)=>{if((required||r[k]!=null)&&(!id(r[k])||!combined[t].has(r[k])))conflicts.push('référence '+t)};
  for(const r of adds.semesters)check(r,'year_id','academic_years',true);for(const r of adds.subjects)check(r,'semester_id','semesters');for(const r of adds.chapters)check(r,'subject_id','subjects',true);for(const r of adds.course_groups)check(r,'subject_id','subjects',true);
  for(const r of adds.course_group_links){check(r,'group_id','course_groups',true);check(r,'chapter_id','chapters',true);check(r,'subject_id','subjects')}
  for(const r of adds.course_cm_links){check(r,'cm_id','chapters',true);check(r,'exercise_id','chapters',true);check(r,'subject_id','subjects')}
  for(const t of ['notes','flashcards','question_bank','exam_answers','documents','workshops'])for(const r of adds[t]){check(r,'chapter_id','chapters',['notes','flashcards','documents','workshops'].includes(t));check(r,'subject_id','subjects')}
  for(const r of adds.library_visibility)if(r.item_type!=='pdf')check(r,'item_id',r.item_type,true);
  // Detect logical duplicate managed state even if historic row IDs differ.
  const managed=r=>{if(/^(?:Lecture suivie v1 · |Rappel actif v1 · |Notes personnelles v662 · |Analyse scientifique v650 · )/.test(r.title))return canonical([r.chapter_id,r.title]);if(r.title.startsWith('Tuteur · ')){try{const v=JSON.parse(r.content);if(typeof v.key==='string')return canonical([r.chapter_id,'Tuteur',v.key])}catch{}}return null};
  const notes=new Set((current.notes??[]).map(managed).filter(Boolean));for(const r of adds.notes){const k=managed(r);if(k){if(notes.has(k))conflicts.push('notes suivies');notes.add(k)}}
  return {adds,skips,conflicts,chapterIds:new Set(combined.chapters.keys()),subjectIds:new Set(combined.subjects.keys())};
 }
 const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
 function localPlan(incoming,current,owner){
  const adds=Object.create(null),conflicts=[],skipped=[],prefix='biolab40:'+owner+':',draft='biolab-note-draft:'+owner+':';
  const qCurrent=current[prefix+'syncQueue'];if(qCurrent!==undefined){let q;try{q=JSON.parse(qCurrent)}catch{fail('Modifications locales en attente illisibles.')}ok(obj(q)&&Object.keys(q).length===0,'Des modifications locales sont en attente : attends leur enregistrement.');}
  for(const [k,v] of Object.entries(incoming)){const suffix=k.slice(prefix.length);
   if(k.startsWith(prefix)&&['syncQueue','syncMigrated49','syncBackup49','events41','done','profile','exam','dates'].includes(suffix)){
    if(suffix==='syncQueue'){let q;try{q=JSON.parse(v)}catch{fail('Modifications en attente illisibles.')}ok(obj(q)&&Object.keys(q).length===0,'La sauvegarde contient des modifications en attente. Réexporte après leur enregistrement.');}
    skipped.push(k);continue;
   }
   ok(k.startsWith(draft)||k.startsWith(prefix)&&/^(?:primaryPDF:|tdConversationRC4:|tdProgressRC4:|tdClarificationsV1:|tdGapsRC4:|gapRetryV1:|lab-preference-v1$|lab-case-v1:gen-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|lab-attempt-v1:(?:gen-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:wb|elisa|flow|bradford|bca|enzyme|qpcr|pcr)-[123])$)/.test(suffix),'Clé locale non reconnue : restauration interrompue.');
   if((k.startsWith(prefix)||k.startsWith(draft)&&!k.includes(':recall:'))){try{inspectJSON(JSON.parse(v))}catch{fail('Donnée locale illisible.')}}
   if(Object.hasOwn(current,k)){if(current[k]!==v)conflicts.push('brouillon ou préférence');else skipped.push(k)}else adds[k]=v;
  }return {adds,conflicts,skipped};
 }
 async function plan(parsed,target,owner,guard=()=>{}){
  guard();const tables=tablePlan(parsed.data.tables,target.tables,owner),local=localPlan(parsed.data.local,target.local,owner),conflicts=[...tables.conflicts,...local.conflicts],docs=[],sources=[];let sameDocs=0,sameSources=0,unsupported=0;
  const hasScope=s=>s.startsWith('personal-notes:')?tables.chapterIds.has(s.slice(15)):s.startsWith('annales:')?tables.subjectIds.has(s.slice(8)):tables.chapterIds.has(s);
  const seen=new Map(target.documents.map(r=>[r.id,r])),sourceMap=new Map(target.sources.map(r=>[canonical(r.key),r.record]));
  for(const r of parsed.docs){guard();if(r.blob.type==='application/octet-stream'){unsupported++;continue}if(!hasScope(r.chapter)){conflicts.push('PDF sans chapitre');continue}const prev=seen.get(r.id);if(!prev){docs.push(r);continue}if(prev.owner===owner&&prev.chapter===r.chapter&&prev.name===r.name&&prev.blob instanceof Blob&&prev.blob.size===r.blob.size&&await digest(prev.blob)===await digest(r.blob))sameDocs++;else conflicts.push('PDF déjà présent ou différent');}
  for(const r of parsed.data.sources){if(!hasScope(r.key[1])){conflicts.push('mémoire sans chapitre');continue}const k=canonical(r.key);if(!sourceMap.has(k))sources.push(r);else if(same(sourceMap.get(k),r.record))sameSources++;else conflicts.push('mémoire de source différente');}
  guard();return {tables,local,docs,sources,conflicts,sameDocs,sameSources,unsupported,omitted:parsed.manifest.documentsOmitted};
 }
 // Cross-store recovery is staged. Each stage is append-only and individually transactional.
 async function apply({plan:p,store,guard=()=>{},progress=()=>{}}){
  ok(!p.conflicts.length,'Conflits : aucune restauration effectuée.');const completed=[];
  try{for(const [stage,fn] of [['données de cours',()=>store.tables(p.tables)],['PDF',()=>store.documents(p.docs)],['mémoires',()=>store.sources(p.sources)],['brouillons et préférences',()=>store.local(p.local.adds)]]){guard();progress('Restauration : '+stage+'…');await fn();completed.push(stage);guard()}return {completed};}
  catch(e){const error=Error('Restauration arrêtée. Étapes terminées : '+(completed.join(', ')||'aucune')+'. '+(e.message||e)+'. Aucun remplacement forcé ; relis la même archive pour reprendre.');error.completed=completed;throw error}
 }
 return Object.freeze({TABLES,MAX_ZIP,zipIndex,parse,tablePlan,plan,apply,canonical,localPlan});
});
