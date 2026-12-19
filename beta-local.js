/* Beta 7.0 — only auth and membership reach production. Course data never does. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabBeta=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const BUILD='7.0-beta1', CLIENT_BUILD='7.0-beta6.7-dev', PREFIX='blbeta7:', DATABASE='blbeta7-course-data', LIMIT=12;
 const TABLES=new Set(['academic_years','semesters','subjects','chapters','course_groups','course_group_links','course_cm_links','notes','flashcards','question_bank','exam_answers','library_visibility','documents','workshops','account_sync']);
 const clone=x=>structuredClone(x);
 const error=message=>({data:null,error:new Error(message)});
 function storage(native){return Object.freeze({getItem:k=>native.getItem(PREFIX+k),setItem:(k,v)=>native.setItem(PREFIX+k,v),removeItem:k=>native.removeItem(PREFIX+k)})}
 function validLocation(loc){return loc.protocol==='https:'&&loc.hostname==='alaisl.github.io'&&loc.pathname.startsWith('/BioLab-beta7/')}
 function indexedDriver(idb){
  let opening;
  function open(){if(!opening)opening=new Promise((resolve,reject)=>{
   let r,done=false;const timer=setTimeout(()=>fail(Error('Stockage bêta : délai d’ouverture dépassé. Ferme les autres onglets.')),10000);
   function fail(e){if(done)return;done=true;clearTimeout(timer);queueMicrotask(()=>{opening=null});reject(e);}
   try{r=idb.open(DATABASE,1)}catch(e){fail(e);return}
   r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('records'))r.result.createObjectStore('records')};
   r.onsuccess=()=>{const d=r.result;if(done){d.close();return}done=true;clearTimeout(timer);d.onversionchange=()=>{d.close();opening=null};resolve(d)};
   r.onerror=()=>fail(r.error||Error('Stockage bêta indisponible.'));
   r.onblocked=()=>fail(Error('Stockage bêta verrouillé : ferme les autres onglets bêta.'));
  });return opening}
  const transact=async function transact(key,write,fn){const d=await open();return new Promise((resolve,reject)=>{
   const t=d.transaction('records',write?'readwrite':'readonly'),store=t.objectStore('records'),r=store.get(key);let value,reason;
   const timer=setTimeout(()=>{reason=Error('Stockage bêta : délai de lecture ou écriture dépassé. Recharge avant de recommencer.');try{t.abort()}catch{}reject(reason)},20000);
   r.onsuccess=()=>{try{const result=fn(r.result??[]);value=result.value;if(write)store.put(result.rows,key)}catch(e){reason=e;t.abort()}};
   t.oncomplete=()=>{clearTimeout(timer);resolve(value)};t.onabort=()=>{clearTimeout(timer);reject(reason||t.error||Error('Transaction interrompue'))};t.onerror=()=>{};
  })};
  // Every course table in the same consistent read transaction. No quota records.
  transact.snapshot=async owner=>{if(typeof owner!=='string'||!owner)throw Error('Compte requis');const d=await open();return new Promise((resolve,reject)=>{const t=d.transaction('records','readonly'),st=t.objectStore('records'),out=Object.create(null);let reason;const timer=setTimeout(()=>{reason=Error('Sauvegarde : lecture locale trop longue.');try{t.abort()}catch{}reject(reason)},20000);for(const table of TABLES){const r=st.get([owner,table]);r.onsuccess=()=>{try{const rows=r.result??[];if(!Array.isArray(rows)||rows.some(x=>x?.user_id!==owner))throw Error('Stockage bêta incohérent');out[table]=rows;}catch(e){reason=e;t.abort()}}}t.oncomplete=()=>{clearTimeout(timer);resolve(out)};t.onabort=()=>{clearTimeout(timer);reject(reason||t.error||Error('Lecture interrompue'))};t.onerror=()=>{}})};
  // Compare the entire account snapshot inside the same read/write transaction.
  // This cannot overwrite a concurrent course edit, and cannot touch quota or other accounts.
  transact.restoreTables=async(owner,expected,adds,guard=()=>{})=>{
   if(typeof owner!=='string'||!owner||Object.keys(adds).some(t=>!TABLES.has(t)))throw Error('Restauration : table interdite.');
   guard();const d=await open();guard();return new Promise((resolve,reject)=>{
    const tx=d.transaction('records','readwrite'),st=tx.objectStore('records');let reason,remaining=TABLES.size;const old=Object.create(null);
    const timer=setTimeout(()=>abort(Error('Restauration des données : délai dépassé.')),30000);
    function abort(e){reason=e;try{tx.abort()}catch{}}
    function commit(){try{guard();for(const t of TABLES){const rows=old[t],incoming=adds[t]??[];
      if(!Array.isArray(rows)||!Array.isArray(incoming)||JSON.stringify(rows)!==JSON.stringify(expected[t]??[]))throw Error('Données modifiées depuis l’aperçu : relis la sauvegarde.');
      const ids=new Set(rows.map(r=>r.id));if(rows.some(r=>r.user_id!==owner)||incoming.some(r=>r.user_id!==owner||!r.id||ids.has(r.id)))throw Error('Restauration : ligne en conflit ou compte incorrect.');
      for(const r of incoming){if(ids.has(r.id))throw Error('Identifiant en double.');ids.add(r.id);}
     }for(const t of TABLES){const incoming=adds[t]??[];if(incoming.length)st.put([...old[t],...incoming],[owner,t])} }catch(e){abort(e)}}
    for(const t of TABLES){const r=st.get([owner,t]);r.onsuccess=()=>{old[t]=r.result??[];if(--remaining===0)commit()};}
    tx.oncomplete=()=>{clearTimeout(timer);resolve()};tx.onabort=()=>{clearTimeout(timer);reject(reason||tx.error||Error('Transaction de restauration interrompue'))};tx.onerror=()=>{};
   });
  };
  return transact;
 }
 function createAdapter(remote,ownerNow,transact){
  const requireOwner=()=>{const owner=ownerNow();if(!owner)throw Error('Connexion bêta requise');return owner};
  const guard=owner=>{if(owner!==requireOwner())throw Error('Compte bêta modifié pendant une opération')};
  function from(table){
   if(table==='biolab_members'){
    const owner=requireOwner();
    // Only the active account's approved status; never expose admin controls.
    const membership={select(columns){if(columns!=='role,status')throw Error('Lecture membre interdite');return this},eq(key,value){if(key!=='user_id'||value!==owner)throw Error('Autre compte interdit');return this},async maybeSingle(){try{guard(owner);const r=await remote.from('biolab_members').select('role,status').eq('user_id',owner).maybeSingle();guard(owner);return r.error?r:{data:r.data?{role:'member',status:r.data.status}:null,error:null}}catch(e){return error(e.message)}}};
    return membership;
   }
   if(!TABLES.has(table))throw Error('Table interdite dans la bêta : '+table);
   const owner=requireOwner();let op='read',args,options={},projection='*',returnRows=true,filters=[],orders=[],slice=null,cardinality='many',executed;
   const q={
    select(cols='*'){projection=cols;returnRows=true;return q},
    eq(k,v){filters.push(r=>r[k]===v);return q},
    neq(k,v){filters.push(r=>r[k]!==v&&r[k]!=null);return q},
    or(expression){const m=String(expression).match(/^subject_id\.eq\.([\w-]+)(?:,chapter_id\.in\.\(([\w-]+(?:,[\w-]+)*)\))?$/);if(!m)throw Error('Filtre combiné non pris en charge dans la bêta.');const ids=m[2]?.split(',')||[];filters.push(r=>r.subject_id===m[1]||ids.includes(r.chapter_id));return q},
    in(k,v){if(!Array.isArray(v))throw Error('Filtre invalide');filters.push(r=>v.includes(r[k]));return q},
    like(k,v){const pattern='^'+String(v).split('%').map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/_/g,'.')).join('.*')+'$';const regex=new RegExp(pattern,'s');filters.push(r=>typeof r[k]==='string'&&regex.test(r[k]));return q},
    order(k,o={}){orders.push([k,o.ascending!==false]);return q},
    range(a,b){slice=[a,b+1];return q},
    limit(n){slice=[0,n];return q},
    single(){cardinality='one';return q},
    maybeSingle(){cardinality='maybe';return q},
    insert(v){op='insert';args=v;returnRows=false;return q},
    upsert(v,o={}){op='upsert';args=v;options=o;returnRows=false;return q},
    update(v){op='update';args=v;returnRows=false;return q},
    delete(){op='delete';returnRows=false;return q},
    then(onFulfilled,onRejected){if(!executed)executed=execute();return executed.then(onFulfilled,onRejected)}
   };
   function rowData(v,old){if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Ligne invalide');if(v.user_id!==undefined&&v.user_id!==owner)throw Error('Autre compte interdit');const now=new Date().toISOString();return {...(old||{id:crypto.randomUUID(),created_at:now,...(table==='exam_answers'?{resolved:false}:{})}),...clone(v),user_id:owner,updated_at:v.updated_at??now}}
   const matches=r=>r.user_id===owner&&filters.every(f=>f(r));
   async function execute(){try{guard(owner);const data=await transact([owner,table],op!=='read',old=>{
    guard(owner);let rows=clone(old);if(!Array.isArray(rows)||rows.some(r=>r.user_id!==owner))throw Error('Stockage bêta incohérent');
    let found=[];
    if(op==='read')found=rows.filter(matches);
    if(op==='delete'){if(!filters.length)throw Error('Suppression sans filtre interdite');found=rows.filter(matches);rows=rows.filter(r=>!matches(r))}
    if(op==='update'){if(!filters.length)throw Error('Modification sans filtre interdite');rows=rows.map(r=>{if(!matches(r))return r;const n=rowData(args,r);found.push(n);return n})}
    if(op==='insert'||op==='upsert'){
     const list=Array.isArray(args)?args:[args],keys=(options.onConflict||'id').split(',').map(x=>x.trim());
     for(const v of list){const n=rowData(v);const i=rows.findIndex(r=>keys.every(k=>n[k]!==undefined&&n[k]===r[k]));
      if(i>=0){if(op==='insert')throw Error('Identifiant déjà présent');if(options.ignoreDuplicates)continue;const updated=rowData(v,rows[i]);rows[i]=updated;found.push(updated)}else{rows.push(n);found.push(n)}
     }
    }
    if(orders.length)found.sort((a,b)=>{for(const [k,asc] of orders){const x=a[k],y=b[k];if(x===y)continue;if(x==null)return asc?1:-1;if(y==null)return asc?-1:1;const c=x<y?-1:x>y?1:0;if(c)return asc?c:-c}return 0});
    if(slice)found=found.slice(...slice);
    if(projection!=='*'){const columns=projection.split(',').map(x=>x.trim());if(columns.some(c=>!/^\w+$/.test(c)))throw Error('Projection non prise en charge');found=found.map(r=>Object.fromEntries(columns.map(k=>[k,r[k]??null])))}
    let value=returnRows?found:null;
    if(cardinality!=='many'){if(found.length>1||(cardinality==='one'&&found.length!==1))throw Error('Nombre de résultats inattendu');value=found[0]??null}
    return {rows,value:clone(value)};
   });guard(owner);return {data,error:null}}catch(e){return error(e.message)}}
   return q;
  }
  const auth=Object.freeze({
   getSession:()=>remote.auth.getSession(),
   onAuthStateChange:fn=>remote.auth.onAuthStateChange(fn),
   signInWithPassword:credentials=>remote.auth.signInWithPassword(credentials),
   signOut:()=>remote.auth.signOut({scope:'local'}),
   signUp:async()=>error('Création de compte désactivée dans la bêta.'),
   resetPasswordForEmail:async()=>error('Réinitialisation désactivée dans la bêta.'),
   updateUser:async()=>error('Modification du compte désactivée dans la bêta.')
  });
  return Object.freeze({from,auth,rpc:async()=>error('Administration désactivée dans la bêta.')});
 }
 function interrupted(message){const e=new Error(message);e.betaStop=true;return e}
 function countBudget(rows){if(!Array.isArray(rows)||rows.length>1)throw interrupted('Compteur bêta illisible (403).');const n=rows.length?rows[0]:0;if(!Number.isInteger(n)||n<0||n>LIMIT)throw interrupted('Compteur bêta illisible (403).');return n}
 async function budget(transact,owner,day=new Date().toISOString().slice(0,10)){if(!owner)throw interrupted('Connexion requise (403).');const used=await transact([owner,'beta-ai-budget',day],false,rows=>({rows,value:countBudget(rows)}));return {used,limit:LIMIT,remaining:LIMIT-used,day}}
 async function reserve(transact,owner,day=new Date().toISOString().slice(0,10)){if(!owner)throw interrupted('Connexion requise (403).');return transact([owner,'beta-ai-budget',day],true,old=>{const n=countBudget(old);if(n>=LIMIT)throw interrupted('Limite bêta atteinte pour aujourd’hui. Les analyses enregistrées restent disponibles. (429)');return {rows:[n+1],value:n+1}})}
 function captureLease(owner,epoch){if(!owner)throw interrupted('Connexion requise (403).');return Object.freeze({owner,epoch})}
 function checkLease(lease,owner,epoch){if(!lease||lease.owner!==owner||lease.epoch!==epoch)throw interrupted('Session de test changée : réponse non enregistrée (403).')}
 function localSnapshot(native,owner){if(typeof owner!=='string'||!owner)throw Error('Compte requis');const prefixes=[PREFIX+'biolab40:'+owner+':',PREFIX+'biolab-note-draft:'+owner+':'];const out=Object.create(null);for(let i=0;i<native.length;i++){const k=native.key(i);if(typeof k==='string'&&prefixes.some(p=>k.startsWith(p))){const value=native.getItem(k);if(value!==null)out[k.slice(PREFIX.length)]=value}}return out}

 return Object.freeze({BUILD,CLIENT_BUILD,LIMIT,storage,validLocation,indexedDriver,createAdapter,reserve,budget,interrupted,captureLease,checkLease,localSnapshot});
});
