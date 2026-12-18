/* Private, local-only backup format. No network upload. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BioLabBackup=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const FORMAT='biolab-local-backup',VERSION=1,MAX_DOCUMENTS=80*1024*1024,MAX_METADATA=24*1024*1024;
 const safeName=name=>String(name||'document').normalize('NFC').replace(/[\\/\u0000-\u001f\u007f<>:*?"|]/g,'_').replace(/^\.+/,'_').slice(0,120)||'document';
 const json=v=>JSON.stringify(v,null,2);
 const size=s=>new TextEncoder().encode(s).byteLength;
 function localOwnership(key,owner){return key.startsWith('biolab40:'+owner+':')||key.startsWith('biolab-note-draft:'+owner+':')}
 function validate(owner,tables,documents,sources,local){
  if(typeof owner!=='string'||!owner||!tables||!Array.isArray(documents)||!Array.isArray(sources)||!local)throw Error('Sauvegarde : données invalides.');
  if(Object.values(tables).some(rows=>!Array.isArray(rows)||rows.some(r=>r?.user_id!==owner)))throw Error('Sauvegarde : données d’un autre compte détectées.');
  if(documents.some(r=>r?.owner!==owner))throw Error('Sauvegarde : document d’un autre compte détecté.');
  if(sources.some(r=>!Array.isArray(r?.key)||r.key.length!==3||r.key[0]!==owner))throw Error('Sauvegarde : source d’un autre compte détectée.');
  if(Object.keys(local).some(key=>!localOwnership(key,owner)))throw Error('Sauvegarde : clé locale non autorisée.');
 }
 async function build({Zip,owner,tables,documents,sources,local,includeDocuments=true,guard=()=>{},progress=()=>{},date=new Date(),format='blob'}){
  guard();validate(owner,tables,documents,sources,local);
  const included=includeDocuments?documents.filter(r=>r.blob instanceof Blob):[];
  if(included.length>2044)throw Error('Plus de 2044 originaux : choisis l’export sans fichiers originaux et garde les documents à part.');
  const bytes=included.reduce((n,r)=>n+r.blob.size,0);
  if(bytes>MAX_DOCUMENTS)throw Error('Les documents dépassent 80 Mio. Choisis l’export sans fichiers originaux, puis télécharge les PDF séparément.');
  const zip=new Zip(),docIndex=[];
  for(const [i,r] of documents.entries()){
   const {blob,...meta}=r;const binary=includeDocuments&&blob instanceof Blob;
   const file=binary?'documents/'+String(i+1).padStart(4,'0')+'-'+safeName(r.name):null;
   docIndex.push({...meta,originalIncluded:binary,archivePath:file,originalSize:blob instanceof Blob?blob.size:meta.size??null});
  }
  const metadata=json({format:FORMAT,schemaVersion:VERSION,createdAt:date.toISOString(),owner,tables,documents:docIndex,sources,local});
  if(size(metadata)>MAX_METADATA)throw Error('Les données textuelles dépassent 24 Mio. Aucun fichier incomplet n’a été généré.');
  const counts=Object.fromEntries(Object.entries(tables).map(([k,v])=>[k,v.length]));
  const manifest={format:FORMAT,schemaVersion:VERSION,createdAt:date.toISOString(),counts,sourceRecords:sources.length,localEntries:Object.keys(local).length,documentsTotal:documents.length,documentsIncluded:included.length,documentsOmitted:documents.length-included.length,documentBytes:bytes,metadataBytes:size(metadata),includedOriginals:includeDocuments,restoration:'same-account-append-only'};
  zip.file('manifest.json',json(manifest));zip.file('donnees.json',metadata);
  zip.file('LISEZ-MOI.txt',[
   'BioLab — export de secours local',date.toISOString(),'Fichier privé NON CHIFFRÉ. Ne pas partager sans vérifier son contenu.',
   'donnees.json : bibliothèque, notes, fiches, conversations, questions, progression, brouillons et mémoires locales de ce compte.',
   'documents/ : originaux présents sur cet appareil, si cette option a été choisie. Les noms d’archive sont neutralisés ; donnees.json conserve les noms originaux.',
   'Documents inclus : '+included.length+' / '+documents.length+'. Les documents absents de l’appareil ne sont pas téléchargés.',
   'La bêta 5 ou ultérieure peut vérifier et restaurer les éléments manquants de ce ZIP pour le même compte, sans remplacer les données existantes. La restauration n’est pas une fusion automatique. Les données JSON restent lisibles séparément.',
   'Aucun mot de passe, jeton de connexion, compteur de quota ou clé Gemini n’est exporté. Il s’agit d’une copie locale, pas d’une synchronisation.',
   'Ferme les autres onglets et évite les modifications pendant l’export : les différentes bases locales ne constituent pas une transaction globale.'
  ].join('\n\n'));
  for(const [i,r] of documents.entries()){if(!docIndex[i].archivePath)continue;guard();progress('Copie du document '+(i+1)+' / '+documents.length+'…');const binary=await r.blob.arrayBuffer();guard();zip.file(docIndex[i].archivePath,binary,{compression:'STORE'});}
  guard();const output=await zip.generateAsync({type:format,compression:'DEFLATE',compressionOptions:{level:3}},m=>progress('Préparation de l’archive : '+Math.round(m.percent)+' %'));guard();return {output,manifest};
 }
 return Object.freeze({build,safeName,validate,MAX_DOCUMENTS,MAX_METADATA});
});
