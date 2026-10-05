#!/usr/bin/env node
// Pure request resolution. Only the explicit CLI output is written; never settings or preferences.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {discoveryWindow,validDate,readDiscoverySettings} from './discovery-window.mjs';
const check=(ok,message)=>{if(!ok)throw new Error(message);};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const nonempty=x=>typeof x==='string'&&x.trim().length>0;
const exact=(x,keys)=>check(object(x)&&Object.keys(x).every(k=>keys.includes(k)),'unknown_request_field');
function topics(x){check(Array.isArray(x)&&x.length>0&&x.every(t=>object(t)&&nonempty(t.topic)&&nonempty(t.query)&&(t.list===null||nonempty(t.list))),'explicit_topics_required');for(const t of x)exact(t,['topic','query','list']);check(new Set(x.map(t=>t.topic)).size===x.length,'duplicate_topic');return x;}
function processing(x){exact(x,['metadata','main_pdf','ocr','topic_tags','supplements']);check(['metadata','main_pdf','topic_tags','supplements'].every(k=>typeof x[k]==='boolean')&&['if_needed','skip'].includes(x.ocr),'explicit_processing_required');return x;}
function destination(x){exact(x,['intake_tag','list_id']);check((x.intake_tag===null||nonempty(x.intake_tag))&&(x.list_id===null||nonempty(x.list_id)),'explicit_destination_required');return x;}
export function validateMetadataPolicy(x){
 exact(x,['fields','source_order']);
 const fields=['authors','title','journal','year','abstract','doi','url'];
 check(Array.isArray(x.fields)&&x.fields.length>0&&x.fields.every(f=>fields.includes(f))&&new Set(x.fields).size===x.fields.length,'explicit_supported_metadata_fields_required');
 check(Array.isArray(x.source_order)&&x.source_order.length>0&&x.source_order.every(s=>['openalex','scite','main_pdf'].includes(s))&&new Set(x.source_order).size===x.source_order.length,'explicit_supported_metadata_sources_required');
 return structuredClone(x);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  check(process.argv.length===5,'usage_workflow_request_input_run_end_new_output');
  const result=resolveWorkflowRequest(readDiscoverySettings(),JSON.parse(fs.readFileSync(process.argv[2],'utf8')),process.argv[3]);
  const fd=fs.openSync(process.argv[4],'wx',0o600);
  try{fs.writeFileSync(fd,JSON.stringify(result,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  console.log('workflow_request_verified_no_provider_writes');
 }catch(error){console.error(error instanceof Error&&/^[a-z_]+$/.test(error.message)?error.message:'workflow_request_failed; inspect explicit input and output paths');process.exitCode=1;}
}
export function validateComposition(settings){
 const c=settings?.composition;
 check(object(c)&&object(c.collector)&&positive(c.collector.page_size)&&c.collector.page_size<=100&&positive(c.collector.max_pages)&&object(c.maintenance)&&positive(c.maintenance.batch_size)&&positive(c.maintenance.snapshot_max_age_ms)&&typeof c.reuse_preferences==='boolean'&&(c.desired_count===null||positive(c.desired_count)),'explicit_composition_policy_required');
 exact(c,['collector','processing','metadata','maintenance','destination','reuse_preferences','desired_count']);exact(c.collector,['topics','page_size','max_pages']);exact(c.maintenance,['batch_size','snapshot_max_age_ms']);
 topics(c.collector.topics);processing(c.processing);destination(c.destination);validateMetadataPolicy(c.metadata);
 return structuredClone(c);
}
export function resolveWorkflowRequest(settings,request,end){
 const c=validateComposition(settings);
 exact(request,['kind','topics','desired_count','window','destination','processing','metadata_fields','scope','reuse_preferences','batch_size']);
 check(['discovery','addition','maintenance'].includes(request.kind),'explicit_request_kind_required');
 const value=(key,configured)=>Object.hasOwn(request,key)?request[key]:configured;
 check(validDate(end),'explicit_valid_run_end_required');
 if(request.kind!=='discovery')check(!Object.hasOwn(request,'topics'),'topics_only_for_discovery');
 const selectedTopics=request.kind==='discovery'?topics(value('topics',c.collector.topics)):[];
 const desired=value('desired_count',c.desired_count);check(desired===null||positive(desired),'invalid_desired_count');
 const reuse=value('reuse_preferences',c.reuse_preferences);check(typeof reuse==='boolean','invalid_preference_policy');
 const batchSize=value('batch_size',c.maintenance.batch_size);check(positive(batchSize),'invalid_batch_size');
 let window=null;
 if(request.kind==='discovery')window=Object.hasOwn(request,'window')?request.window:discoveryWindow(settings,end);
 else check(!Object.hasOwn(request,'window'),'recency_not_applicable');
 if(request.kind==='discovery')check(object(window)&&validDate(window.start)&&validDate(window.end)&&window.start<=window.end&&window.end<=end,'invalid_request_window');
 if(window!==null)exact(window,['start','end']);
 const effective={kind:request.kind,topics:selectedTopics,desired_count:desired,window,destination:destination(value('destination',c.destination)),processing:processing(value('processing',c.processing)),reuse_preferences:reuse,batch_size:batchSize,collector:{page_size:c.collector.page_size,max_pages:c.collector.max_pages}};
 effective.metadata=validateMetadataPolicy({...c.metadata,fields:value('metadata_fields',c.metadata.fields)});
 if(Object.hasOwn(request,'scope'))effective.scope=structuredClone(request.scope);
 if(request.kind!=='maintenance')check(effective.destination.intake_tag==='reading-list','intake_receipt_requires_reading_list');
 return {schema_version:1,run_end:end,request:structuredClone(request),effective:structuredClone(effective),provenance:Object.fromEntries(Object.keys(effective).map(k=>[k,k==='window'&&window===null||k==='topics'&&request.kind!=='discovery'?'not_applicable':k==='metadata'&&Object.hasOwn(request,'metadata_fields')?'request_fields_and_central_source_order':Object.hasOwn(request,k)?'request':'central_settings'])),persistent_interest_update:false,scheduling_change:false};
}
