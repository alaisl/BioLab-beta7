/* Evidence-only learning progress. No estimated mastery from reading, AI analysis, or session completion. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./recall.js'):root.BioLabRecall,typeof module==='object'&&module.exports?require('./learning-loop.js'):root.BioLabLearning);if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabProgress=api})(typeof globalThis!=='undefined'?globalThis:this,function(Recall,Learning){
 'use strict';
 const PREFIX='Lecture suivie v1 · ',MAX_PAGES=20000,hashOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const textOK=(x,n)=>typeof x==='string'&&!!x.trim()&&x.length<=n;
 const time=x=>typeof x==='string'?Date.parse(x):NaN;
 const dateOK=x=>Number.isFinite(time(x));
 const iso=now=>new Date(now).toISOString();
 function validReading(r){return !!r&&r.version===1&&hashOK(r.hash)&&textOK(r.name,500)&&Number.isInteger(r.pages)&&r.pages>=1&&r.pages<=MAX_PAGES&&Array.isArray(r.read)&&r.read.length<=r.pages&&r.read.every((p,i)=>Number.isInteger(p)&&p>=1&&p<=r.pages&&(!i||r.read[i-1]<p))&&dateOK(r.createdAt)&&dateOK(r.updatedAt)}
 function createReading(hash,name,pages,now=new Date()){const r={version:1,hash,name,pages,read:[],createdAt:iso(now),updatedAt:iso(now)};if(!validReading(r))throw Error('Document de suivi invalide.');return r}
 function mark(r,page,on,now=new Date()){if(!validReading(r)||!Number.isInteger(page)||page<1||page>r.pages||typeof on!=='boolean')throw Error('Page de lecture invalide.');const a=new Set(r.read);on?a.add(page):a.delete(page);return {...r,read:[...a].sort((a,b)=>a-b),updatedAt:iso(now)}}
 function parseReading(content){try{const r=JSON.parse(content);return validReading(r)?r:null}catch{return null}}
 function readingRows(notes){const records=new Map(),conflicts=new Set();for(const n of notes){if(!n.title?.startsWith(PREFIX))continue;const hash=n.title.slice(PREFIX.length),r=parseReading(n.content);if(!r||r.hash!==hash||records.has(hash)){conflicts.add(hash);continue}records.set(hash,{record:r,id:n.id,base:n.content})}for(const h of conflicts)records.delete(h);return {records,conflicts}}
 function recallRows(notes){
  const records=new Map(),conflicts=new Set();
  for(const n of notes){if(!n.title?.startsWith(Recall.PREFIX))continue;const key=n.title.slice(Recall.PREFIX.length),k=JSON.stringify([n.chapter_id??null,key]),r=Recall.parse(n.content);if(!r||r.key!==key||records.has(k)){conflicts.add(k);continue}records.set(k,{...n,record:r});}
  for(const k of conflicts)records.delete(k);
  return {records:[...records.values()],conflicts:[...conflicts].map(k=>{const [chapter_id,key]=JSON.parse(k);return {chapter_id,key}})}
 }
 function lastBy(map,key,value,stamp){const old=map.get(key);if(!old||stamp>old.stamp)map.set(key,{value,stamp});else if(stamp===old.stamp&&JSON.stringify(old.value)!==JSON.stringify(value))map.set(key,{value:null,stamp})}
 const numericScore=x=>(typeof x==='number'||typeof x==='string'&&x.trim()!=='')&&Number.isFinite(Number(x))&&Number(x)>=0&&Number(x)<=1?Number(x):null;
 const questionKey=q=>typeof q==='string'?q.normalize('NFC').trim().replace(/\s+/gu,' '):'';
 function empty(){return {reading:{docs:0,total:0,read:0,conflicts:0},recall:{tested:0,correct:0,partial:0,incorrect:0,uncertain:0,pending:0,due:0,scheduled:0,unanswered:0,conflicts:0},self:{understood:0,difficult:0,needsHelp:0},memory:{total:0,reviewed:0,recalled:0,difficult:0,unknown:0,due:0,new:0},exam:{tested:0,score:null,sessions:0,errors:0,historicalN:0,historicalScore:null},td:{active:0,reviewed:0},activity:false}}
 function chapterEvidence(notes,cards,answers,now=new Date()){
  const e=empty(),{records,conflicts}=readingRows(notes);e.reading.conflicts=conflicts.size;
  for(const {record:r} of records.values()){e.reading.docs++;e.reading.total+=r.pages;e.reading.read+=r.read.length}
  // A repeated attempt or a different pedagogical mode on one page isn't another mastered page.
  const recalls=recallRows(notes),byPage=new Map(),self=new Map();
  for(const n of notes){
   if(n.title?.startsWith('Tuteur · ')){try{const v=JSON.parse(n.content),m=typeof v.key==='string'&&v.key.match(/^([a-f0-9]{64}):([1-9]\d*):(?:detail|simple|exam|global|socratic):(?:context34|context35)$/);if(m&&['Comprise','Difficile'].includes(v.state)&&dateOK(n.updated_at))lastBy(self,m[1]+':'+m[2],v.state,time(n.updated_at))}catch{}}
  }
  e.recall.conflicts=recalls.conflicts.length;
  // Keep the latest evaluated answer per page for understanding, but schedule each distinct saved question.
  for(const {record:r} of recalls.records){const last=r.attempts.at(-1),state=Recall.summary(r,now);if(!last){e.recall.unanswered++;continue}if(!last.feedback)e.recall.pending++;if(state.due)e.recall.due++;else if(['partial','incorrect'].includes(state.state))e.recall.scheduled++;
   const assessed=[...r.attempts].reverse().find(a=>a.feedback);if(assessed)lastBy(byPage,r.hash+':'+r.page,{state:assessed.feedback.verdict},time(assessed.checkedAt))}
  for(const {value} of byPage.values()){if(!value){e.recall.conflicts++;continue}e.recall[value.state]++;e.recall.tested++}
  for(const [k,{value,stamp}] of self){if(value==='Comprise')e.self.understood++;if(value==='Difficile'){e.self.difficult++;const assessed=byPage.get(k);if(!assessed||assessed.value?.state!=='correct'||assessed.stamp<stamp)e.self.needsHelp++}}
  const seenCards=new Set();
  for(const c of cards){if(!c.id||seenCards.has(c.id))continue;seenCards.add(c.id);e.memory.total++;const reviewed=Number.isInteger(Number(c.review_count))&&Number(c.review_count)>0;if(!reviewed){e.memory.new++;continue}e.memory.reviewed++;if([0,2].includes(c.difficulty))e.memory.recalled++;else if([4,5].includes(c.difficulty))e.memory.difficult++;else e.memory.unknown++;if(!dateOK(c.next_review)||time(c.next_review)<=+now)e.memory.due++}
  const recent=new Map(),sessionIds=new Set(),historical=[];
  e.exam.errors=Learning.activeErrors(answers).length;
  for(const a of answers){const v=numericScore(a.score);if(v===null)continue;historical.push(v);const q=Learning.identity(a)||questionKey(a.question);if(!q||!dateOK(a.created_at))continue;const value={score:v,session:a.session_id||null};lastBy(recent,q,value,time(a.created_at))}
  const vals=[...recent.values()].map(x=>x.value).filter(Boolean);for(const v of vals)if(v.session)sessionIds.add(v.session);
  e.exam.tested=vals.length;e.exam.score=vals.length?vals.reduce((s,v)=>s+v.score,0)/vals.length:null;e.exam.sessions=sessionIds.size;e.exam.historicalN=historical.length;e.exam.historicalScore=historical.length?historical.reduce((s,v)=>s+v,0)/historical.length:null;
  e.activity=!!(e.reading.read||e.recall.tested||e.recall.pending||e.self.understood||e.self.difficult||e.memory.reviewed||e.exam.historicalN);
  return e
 }
 function index(chapters,notes,cards,answers,now=new Date(),tdItems=[]){
  const buckets=new Map(chapters.map(c=>[c.id,{notes:[],cards:[],answers:[]}]));
  for(const [key,items] of [['notes',notes],['cards',cards],['answers',answers]])for(const item of items)buckets.get(item.chapter_id)?.[key].push(item);
  const result=new Map([...buckets].map(([id,b])=>[id,chapterEvidence(b.notes,b.cards,b.answers,now)]));for(const item of tdItems){const e=result.get(item.chapter_id);if(e){e.td[item.reviewed?'reviewed':'active']++;e.activity=true;}}return result
 }
 function aggregate(items){
  const a=empty();let weighted=0,historical=0;
  for(const e of items){for(const k of ['reading','recall','self','memory','td'])for(const x of Object.keys(a[k]))a[k][x]+=e[k][x];a.exam.tested+=e.exam.tested;a.exam.errors+=e.exam.errors;a.exam.historicalN+=e.exam.historicalN;weighted+=(e.exam.score??0)*e.exam.tested;historical+=(e.exam.historicalScore??0)*e.exam.historicalN;a.activity||=e.activity}
  a.exam.score=a.exam.tested?weighted/a.exam.tested:null;a.exam.historicalScore=a.exam.historicalN?historical/a.exam.historicalN:null;
  // A session can include multiple chapters, so don't invent an aggregate distinct session count.
  a.exam.sessions=null;return a
 }
 function resumePage(hash,pages,record,target=null){
  if(!hashOK(hash)||!Number.isInteger(pages)||pages<1)throw Error('Source de reprise invalide.');
  if(target){const matched=target.hash===hash&&Number.isInteger(target.page)&&target.page>=1&&target.page<=pages&&Recall.LEVELS.includes(target.level);return {page:matched?target.page:1,level:matched?target.level:null,target:matched?'matched':'mismatch'}}
  if(validReading(record)&&record.hash===hash&&record.pages===pages){const read=new Set(record.read);for(let n=1;n<=pages;n++)if(!read.has(n))return {page:n,level:null,target:null}}
  return {page:1,level:null,target:null}
 }
 function next(e,kind='CM'){
  const r=e.recall,m=e.memory,x=e.exam,l=e.reading,s=e.self,isCM=kind==='CM',first=isCM?'Comprendre':kind==='TP'?'Préparation TP':'TD/TP connecté';
  if(r.pending)return {type:'pending',tab:'Lacunes',weight:34,reason:r.pending+' réponse(s) au tuteur à corriger',action:'Reprendre les réponses en attente'};
  if(x.errors)return {type:'errors',tab:'Lacunes',weight:26+Math.min(x.errors,10),reason:x.errors+' erreur(s) d’entraînement non résolue(s)',action:'Retravailler les erreurs'};
  if(e.td?.active)return {type:'td-gap',tab:'Lacunes',weight:24+Math.min(e.td.active,7),reason:e.td.active+' difficulté(s) de TD/TP à retravailler',action:'Revoir mes difficultés de TD/TP'};
  if(r.due)return {type:'recall',tab:'Lacunes',weight:25+Math.min(r.due,8),reason:r.due+' rappel(s) à reprendre',action:'Reprendre les rappels actifs'};
  if(s.needsHelp)return {type:'understand',tab:first,weight:23,reason:s.needsHelp+' page(s) signalée(s) difficile(s), à clarifier',action:'Reprendre les explications difficiles'};
  if(m.due)return {type:'cards',tab:'Réviser les cartes',mode:'reviewed-due',weight:20+Math.min(m.due,12),reason:m.due+' carte(s) déjà étudiée(s) à revoir',action:'Réviser les cartes dues'};
  if(isCM&&l.docs&&l.read<l.total)return {type:'read',tab:'Comprendre',weight:16,reason:(l.total-l.read)+' page(s) non marquée(s) lue(s) dans les PDF suivis',action:'Poursuivre la lecture'};
  if(isCM&&l.docs===0&&!e.activity)return {type:'discover',tab:first,weight:17,reason:'Aucune lecture ni révision enregistrée',action:'Découvrir le cours'};
  if(!isCM&&!e.activity)return {type:'discover',tab:first,weight:17,reason:'Aucun entraînement enregistré',action:'Découvrir le '+kind};
  if(isCM&&(r.unanswered||(!r.tested&&l.read)))return {type:'understand',tab:first,weight:15,reason:r.unanswered?r.unanswered+' question(s) sans réponse':'Lecture déclarée, compréhension non testée',action:'Expliquer une notion de mémoire'};
  if(m.new)return {type:'cards-new',tab:'Réviser les cartes',mode:'new',weight:13,reason:m.new+' nouvelle(s) carte(s) à étudier',action:'Commencer les nouvelles cartes'};
  if(isCM&&!m.total)return {type:'cards-create',tab:'Flashcards',weight:10,reason:'Aucune flashcard enregistrée',action:'Préparer des flashcards'};
  if(!x.tested||x.tested<5||x.sessions<2)return {type:'exam',tab:'Examens',weight:9,reason:!x.tested?'Aucune réponse évaluée à l’entraînement':'Encore peu de questions ou de séances évaluées',action:'Tester le raisonnement en entraînement'};
  if(x.score<.8)return {type:'exam',tab:'Examens',weight:12,reason:'Dernières réponses distinctes : '+Math.round(x.score*100)+' %',action:'Faire un nouvel entraînement'};
  return {type:'maintain',tab:first,weight:3,reason:r.scheduled?'Rappels à consolider prévus plus tard':'Aucun besoin urgent détecté dans le suivi',action:'Entretenir les acquis'};
 }
 return Object.freeze({PREFIX,MAX_PAGES,validReading,createReading,mark,parseReading,readingRows,recallRows,chapterEvidence,index,aggregate,resumePage,next,numericScore});
});
