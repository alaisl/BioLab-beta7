/* Evidence-based revision loop. No inferred mastery, no provider calls. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabLearning=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const TYPES=Object.freeze({memory:'Mémorisation',concept:'Compréhension conceptuelle',calculation:'Calcul et unités',experiment:'Interprétation expérimentale',method:'Méthode de raisonnement'});
 const text=(x,n=10000)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const score=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1;
 const normalize=x=>typeof x==='string'?x.normalize('NFC').trim().replace(/\s+/gu,' '):'';
 const safeId=x=>typeof x==='string'&&/^[\w-]{1,200}$/.test(x);
 const stamp=x=>typeof x==='string'?Date.parse(x):NaN;
 const scope=r=>r.chapter_id?'cm:'+r.chapter_id:r.subject_id?'ue:'+r.subject_id:null;
 function validQCM(x){
  return object(x)&&x.biolabCorrection===1&&Array.isArray(x.options)&&x.options.length>=2&&x.options.length<=100&&x.options.every(v=>text(v)&&!v.includes(' | '))&&new Set(x.options).size===x.options.length&&Array.isArray(x.correct)&&x.correct.length>=1&&new Set(x.correct).size===x.correct.length&&x.correct.every(v=>x.options.includes(v));
 }
 function qcm(r){try{const x=JSON.parse(r.feedback);if(validQCM(x))return {biolabCorrection:1,options:x.options.slice(),correct:x.correct.slice(),why:Array.isArray(x.why)?x.why.map(t=>typeof t==='string'?t:'').slice(0,x.options.length):[],reference:typeof x.reference==='string'?x.reference:''}}catch{}return null}
 function replay(r){
  if(!safeId(r.id)||!scope(r)||!text(r.question)||!text(r.expected_answer))return null;
  const data=qcm(r);if(data)return {kind:'qcm',data};
  // Legacy QCMs without the original choices are not converted to open questions.
  let marked=false;try{marked=JSON.parse(r.feedback)?.biolabCorrection===1}catch{}
  if(marked||/qcm/i.test(String(r.error_type||''))||String(r.user_answer||'').includes(' | '))return null;
  return {kind:'open',data:null};
 }
 function identity(r){
  const q=normalize(r.question),s=scope(r),p=replay(r);if(!q||!s||!p)return null;
  // Same wording alone does NOT prove the same question. Match scope, correction and choices.
  return JSON.stringify([s,q,r.expected_answer.trim(),p.kind,p.data?[p.data.options.slice().sort(),p.data.correct.slice().sort()]:null]);
 }
 function activeErrors(rows){
  const groups=new Map(),unmatched=[],seenIds=new Set();
  for(const r of rows){if(!r||!safeId(r.id)||seenIds.has(r.id))continue;seenIds.add(r.id);const k=identity(r),t=stamp(r.created_at);
   if(!k||!Number.isFinite(t)){if(r.is_correct===false&&!r.resolved)unmatched.push(r);continue}
   // Only evaluated attempts can replace an earlier failure. Unknown/broken scores are not proof.
   const evaluated=r.is_correct===false||r.is_correct===true&&(r.score===1||typeof r.score==='string'&&r.score.trim()!==''&&Number(r.score)===1);
   if(!evaluated)continue;const old=groups.get(k);
   if(!old||t>old.t)groups.set(k,{t,rows:[r]});else if(t===old.t)old.rows.push(r);
  }
  for(const {rows:latest} of groups.values())for(const r of latest)if(r.is_correct===false&&!r.resolved)unmatched.push(r);
  return unmatched.sort((a,b)=>(stamp(b.created_at)||0)-(stamp(a.created_at)||0)||String(a.id).localeCompare(String(b.id)));
 }
 function gradeQCM(data,selected){
  if(!validQCM(data)||!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||selected.some(v=>!data.options.includes(v)))throw Error('Choisis les propositions de cette question.');
  const good=selected.length===data.correct.length&&selected.every(v=>data.correct.includes(v));
  return {score:good?1:0,feedback:'Correction des propositions enregistrées.',error_type:good?'':'QCM incorrect'};
 }
 function validGrade(g){return object(g)&&score(g.score)&&typeof g.feedback==='string'&&g.feedback.length<=20000&&typeof g.error_type==='string'&&g.error_type.length<=2000}
 function newDraft(row,answer,id,sessionId){
  const p=replay(row),key=identity(row);if(!p||!key||!safeId(id)||!safeId(sessionId)||!text(answer))throw Error('Tentative invalide.');
  if(p.kind==='qcm')gradeQCM(p.data,answer.split(' | '));
  return {version:1,sourceId:row.id,identity:key,id,sessionId,answer,grade:null};
 }
 function validDraft(row,d){
  try{const base=newDraft(row,d.answer,d.id,d.sessionId);if(d.version!==1||d.sourceId!==base.sourceId||d.identity!==base.identity||d.grade!==null&&!validGrade(d.grade)||d.id===row.id)return false;
   if(d.grade&&replay(row).kind==='qcm'&&d.grade.score!==gradeQCM(replay(row).data,d.answer.split(' | ')).score)return false;return true;
  }catch{return false}
 }
 function attempt(row,d){
  if(!validDraft(row,d)||!validGrade(d.grade))throw Error('Correction incomplète.');
  const p=replay(row);return {id:d.id,chapter_id:row.chapter_id||null,subject_id:row.subject_id||null,exam_source:row.exam_source||null,session_id:d.sessionId,question:row.question,user_answer:d.answer,expected_answer:row.expected_answer,is_correct:d.grade.score===1,feedback:p.kind==='qcm'?JSON.stringify(p.data):d.grade.feedback,topic:row.topic||'Autre',error_type:d.grade.error_type,score:d.grade.score,resolved:false};
 }
 function matchesAttempt(stored,payload){
  return !!stored&&Object.keys(payload).every(k=>(stored[k]??null)===(payload[k]??null));
 }
 function validTD(x){return object(x)&&safeId(x.id)&&Object.hasOwn(TYPES,x.type)&&text(x.topic,300)&&(x.reason===undefined||typeof x.reason==='string'&&x.reason.length<=600)}
 function tdRows(chapters,read){
  const out=[],seen=new Set();for(const c of chapters){if(!['TD','TP'].includes(c.kind))continue;const records=read('tdGapsRC4:'+c.id,{});if(!object(records))continue;for(const [conversation,list] of Object.entries(records)){if(!Array.isArray(list))continue;for(const item of list){if(!validTD(item))continue;const k=JSON.stringify([c.id,conversation,item.id]);if(seen.has(k))continue;seen.add(k);out.push({chapter_id:c.id,subject_id:c.subject_id,conversation,item,reviewed:Number.isFinite(stamp(item.reviewedAt))})}}}return out
 }
 function markTD(records,entry,reviewed,now=new Date()){
  if(!object(records)||!Object.hasOwn(records,entry.conversation)||!Array.isArray(records[entry.conversation])||typeof reviewed!=='boolean')throw Error('Difficulté modifiée ou supprimée.');
  const list=records[entry.conversation],matches=list.filter(x=>x.id===entry.item.id);
  if(matches.length!==1||!validTD(matches[0])||matches[0].topic!==entry.item.topic||matches[0].type!==entry.item.type||matches[0].reason!==entry.item.reason||(matches[0].reviewedAt||null)!==(entry.item.reviewedAt||null))throw Error('Difficulté modifiée ailleurs : actualise.');
  const updated={...matches[0]};if(reviewed)updated.reviewedAt=now.toISOString();else delete updated.reviewedAt;
  return {...records,[entry.conversation]:list.map(x=>x.id===updated.id?updated:x)};
 }
 function tdRoute(type){return ({memory:{tab:'Réviser les cartes',label:'Réviser les flashcards du CM',mode:'all'},concept:{tab:'Comprendre',label:'Revoir le CM'},calculation:{tab:'Examens',label:'S’entraîner sur le CM'},experiment:{tab:'Analyse',label:'Analyser une figure du TD/TP'},method:{tab:'Examens',label:'S’entraîner sur le CM'}})[type]||null}
 return Object.freeze({TYPES,normalize,qcm,validQCM,replay,identity,activeErrors,gradeQCM,validGrade,newDraft,validDraft,attempt,matchesAttempt,tdRows,markTD,tdRoute});
});
