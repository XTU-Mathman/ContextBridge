const OPEN='ContextBridge-Batch-0.5';
function database(){return new Promise((resolve,reject)=>{const r=indexedDB.open(OPEN,1);r.onupgradeneeded=()=>{const db=r.result;db.createObjectStore('jobs',{keyPath:'id'});db.createObjectStore('captures',{keyPath:['jobId','conversationId']})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function query(store,mode,fn){const db=await database();return new Promise((resolve,reject)=>{let result;const tx=db.transaction(store,mode),r=fn(tx);if(r)r.onsuccess=()=>{result=r.result};tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||r?.error||Error('本地进度保存失败'))}})}
export const saveJob=job=>query('jobs','readwrite',tx=>tx.objectStore('jobs').put(job));
export const loadJobs=()=>query('jobs','readonly',tx=>tx.objectStore('jobs').getAll());
export const loadCapture=async(jobId,conversationId)=>(await query('captures','readonly',tx=>tx.objectStore('captures').get([jobId,conversationId])))?.data;
export const checkpoint=(job,task,data)=>query(['jobs','captures'],'readwrite',tx=>{if(data)tx.objectStore('captures').put({jobId:job.id,conversationId:task.id,data});return tx.objectStore('jobs').put(job)});
export const deleteJob=job=>query(['jobs','captures'],'readwrite',tx=>{for(const t of job.tasks)tx.objectStore('captures').delete([job.id,t.id]);return tx.objectStore('jobs').delete(job.id)});
