/* Active recall. A practice assessment is not an exam score or scientific validation. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabRecall=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const PREFIX='Rappel actif v1 · ',LEVELS=['detail','simple','exam','global'],VERDICTS=['correct','partial','incorrect','uncertain'];
 const MAX_ATTEMPTS=30,DAY=86400000;
 const validText=(v,max,empty=false)=>typeof v==='string'&&v.length<=max&&(empty||v.trim().length>0);
 const iso=d=>new Date(d).toISOString();
 function key(hash,page,level){if(!/^[a-f0-9]{64}$/.test(hash)||!Number.isInteger(page)||page<1||!LEVELS.includes(level))throw Error('Source de rappel invalide.');return hash+':'+page+':'+level}
 function extract(explanation){
  if(typeof explanation!=='string')return null;
  const lines=explanation.replace(/\r\n?/g,'\n').split('\n'),indices=[];
  for(let i=0;i<lines.length;i++)if(/^#{2,4}\s+Question de compréhension\s*$/i.test(lines[i].trim()))indices.push(i);
  if(indices.length!==1)return null;const idx=indices[0],tail=lines.slice(idx+1).map(l=>l.trim()).filter(Boolean);
  if(tail.length!==1)return null;
  const q=tail[0].replace(/^[-*•]\s+/,'').replace(/^\*\*(.*?)\*\*$/,'$1').trim();
  if(!validText(q,450)||!q.endsWith('?')||(q.match(/\?/g)||[]).length!==1||/\[\[|\b(?:réponse|corrigé|solution)\s*[:=]/i.test(q))return null;
  const body=lines.slice(0,idx).join('\n').trim();return body?{body,question:q}:null;
 }
 function feedbackOK(f){return !!f&&VERDICTS.includes(f.verdict)&&validText(f.topic,160)&&Array.isArray(f.correct)&&f.correct.length<=5&&f.correct.every(x=>validText(x,500))&&Array.isArray(f.missing)&&f.missing.length<=5&&f.missing.every(x=>validText(x,500))&&validText(f.expected,2500,f.verdict==='uncertain')&&validText(f.limits,700,f.verdict!=='uncertain')&&(f.verdict!=='uncertain'||f.expected==='')&&(f.verdict!=='correct'||(f.correct.length>0&&f.missing.length===0))&&(!['partial','incorrect'].includes(f.verdict)||f.missing.length>0);}
 function questionOK(q){return validText(q,800)&&!/[\r\n]/.test(q)&&!(/\[\[|\b(?:réponse|corrigé|solution)\s*[:=]/i.test(q))&&(q.match(/\?/g)||[]).length<=1}
 function create({hash,page,level,name,question,topic='',origin},now=new Date()){
  const k=key(hash,page,level);if(!validText(name,500)||!questionOK(question)||!validText(topic,160,true)||!['embedded','generated'].includes(origin))throw Error('Question de rappel invalide.');
  return {version:1,key:k,hash,page,level,name,question,topic,origin,attempts:[],attemptCount:0,createdAt:iso(now),updatedAt:iso(now)};
 }
 function valid(r){
  try{return !!r&&r.version===1&&r.key===key(r.hash,r.page,r.level)&&validText(r.name,500)&&questionOK(r.question)&&validText(r.topic,160,true)&&['embedded','generated'].includes(r.origin)&&Number.isInteger(r.attemptCount)&&r.attemptCount>=0&&Array.isArray(r.attempts)&&r.attempts.length<=MAX_ATTEMPTS&&r.attemptCount>=r.attempts.length&&r.attempts.every((a,i)=>validText(a.id,100)&&validText(a.answer,2500)&&Number.isFinite(Date.parse(a.at))&&(a.feedback===null?i===r.attempts.length-1:feedbackOK(a.feedback)&&Number.isFinite(Date.parse(a.checkedAt))))&&new Set(r.attempts.map(a=>a.id)).size===r.attempts.length&&Number.isFinite(Date.parse(r.createdAt))&&Number.isFinite(Date.parse(r.updatedAt))}catch{return false}
 }
 function parse(content){try{const r=JSON.parse(content);return valid(r)?r:null}catch{return null}}
 function submit(r,answer,id,now=new Date()){
  if(!valid(r)||!validText(answer,2500)||!validText(id,100))throw Error('Réponse de rappel invalide.');
  const attempts=structuredClone(r.attempts),pending=attempts.at(-1)?.feedback===null;
  if(pending)attempts[attempts.length-1]={id,answer:answer.trim(),at:iso(now),feedback:null};else attempts.push({id,answer:answer.trim(),at:iso(now),feedback:null});
  return {...r,attempts:attempts.slice(-MAX_ATTEMPTS),attemptCount:r.attemptCount+(pending?0:1),updatedAt:iso(now)};
 }
 function complete(r,id,feedback,now=new Date()){
  if(!valid(r)||!feedbackOK(feedback))throw Error('Correction de rappel invalide.');
  const last=r.attempts.at(-1);if(!last||last.id!==id||last.feedback!==null)throw Error('La tentative de rappel a changé.');
  const next={...last,feedback:structuredClone(feedback),checkedAt:iso(now)};
  return {...r,topic:feedback.topic,attempts:[...r.attempts.slice(0,-1),next],updatedAt:iso(now)};
 }
 function summary(r,now=new Date()){
  const last=r.attempts.at(-1);
  if(!last)return {state:'unanswered',label:'À essayer',due:false,when:null};
  if(!last.feedback)return {state:'pending',label:'Réponse à corriger',due:true,when:null};
  const v=last.feedback.verdict,delay=v==='correct'?3:v==='uncertain'?0:1,when=new Date(Date.parse(last.checkedAt)+delay*DAY);
  return {state:v,label:({correct:'Réponse juste',partial:'À consolider',incorrect:'À retravailler',uncertain:'À vérifier dans le cours'})[v],due:when<=now,when:when.toISOString()};
 }
 return Object.freeze({PREFIX,LEVELS,MAX_ATTEMPTS,key,extract,create,valid,parse,submit,complete,summary,feedbackOK,questionOK});
});
