// Public aggregates only. Keep this file identical in Lite and Relay.
const TTL = 300000;
const QUERY = `query Load($account: string, $script: string, $start: string, $today: string, $end: string) {
  viewer { accounts(filter: {accountTag: $account}) {
    total: workersInvocationsAdaptive(limit: 1, filter: {scriptName: $script, datetime_geq: $start, datetime_lt: $end}) {
      sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 }
    }
    today: workersInvocationsAdaptive(limit: 1, filter: {scriptName: $script, datetime_geq: $today, datetime_lt: $end}) { sum { requests errors } }
    hours: workersInvocationsAdaptive(limit: 50, filter: {scriptName: $script, datetime_geq: $start, datetime_lt: $end}, orderBy: [datetimeHour_ASC]) {
      dimensions { datetimeHour } sum { requests errors }
    }
  } }
}`;
const response = (data, status=200) => Response.json(data, {status, headers: {
  'Cache-Control': 'public, max-age=60', 'X-Content-Type-Options': 'nosniff',
}});
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export function summarize(account, now, label) {
  if (!account || !Array.isArray(account.total) || !Array.isArray(account.today) || !Array.isArray(account.hours)) throw new Error('shape');
  if (account.hours.length >= 50 || account.total.length > 1 || account.today.length > 1) throw new Error('incomplete');
  const total = account.total[0], today = account.today[0];
  const hours = account.hours.map(row => {
    const hour = row.dimensions?.datetimeHour;
    if (!hour || !Number.isFinite(Date.parse(hour))) throw new Error('time');
    return {hour: new Date(hour).toISOString(), requests:number(row.sum?.requests), errors:number(row.sum?.errors)};
  });
  return {state: total ? 'ready' : 'no_data', project:label, updatedAt:new Date(now).toISOString(),
    from:new Date(now-86400000).toISOString(), to:new Date(now).toISOString(),
    todayUTC:new Date(now).toISOString().slice(0,10),
    requests:number(total?.sum?.requests), errors:number(total?.sum?.errors),
    cpuP50Us:number(total?.quantiles?.cpuTimeP50), cpuP99Us:number(total?.quantiles?.cpuTimeP99),
    todayRequests:number(today?.sum?.requests), hours};
}
// Five windows of at most seven complete UTC days respect Pages query limits.
export function historyQuery(dataset, now) {
  const end = Date.parse(new Date(now).toISOString().slice(0,10)+'T00:00:00Z');
  const type = dataset === 'pagesFunctionsInvocationsAdaptiveGroups' ? 'String' : 'string';
  const variables = {}, fields = [], declarations = [];
  for (let i=0; i<5; i++) {
    variables[`s${i}`]=new Date(end-Math.min((i+1)*7,30)*86400000).toISOString();
    variables[`e${i}`]=new Date(end-i*7*86400000).toISOString();
    declarations.push(`$s${i}: ${type}`,`$e${i}: ${type}`);
    fields.push(`p${i}: ${dataset}(limit: 1, filter: {scriptName: $script, datetime_geq: $s${i}, datetime_lt: $e${i}}) {sum {requests errors}}`);
  }
  return {query:`query History($account: ${type}, $script: ${type}, ${declarations.join(',')}) {viewer {accounts(filter: {accountTag: $account}) {${fields.join(' ')}}}}`,variables};
}
export function summarizeHistory(account, variables) {
  const parts=Array.from({length:5},(_,i)=>account?.[`p${i}`]);
  if (parts.some(rows=>!Array.isArray(rows)||rows.length>1)) throw new Error('history shape');
  const period=(rows,days,from)=>{
    const present=rows.filter(part=>part.length);
    const sum=key=>present.length && present.every(part=>number(part[0]?.sum?.[key])!==null)
      ? present.reduce((total,part)=>total+part[0].sum[key],0) : null;
    const requests=sum('requests'),errors=sum('errors');
    return {days,from,to:variables.e0,requests,errors,dailyAverage:requests===null?null:requests/days};
  };
  return {state:'ready',week:period(parts.slice(0,1),7,variables.s0),month:period(parts,30,variables.s4)};
}
export function createMonitor({fetcher=(...args)=>fetch(...args), clock=()=>Date.now()}={}) {
  // Cache and single-flight are per isolate; edge cache also shares across isolates in a location.
  let memo, pending, configKey;
  return async function monitor(request, env, label) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return response({state:'method_not_allowed'},405);
    if (url.search) return response({state:'invalid_request'},400);
    if (env.MONITOR_ENABLED !== 'true') return response({state:'disabled',project:label});
    const account=env.MONITOR_ACCOUNT_ID, token=env.MONITOR_API_TOKEN, script=env.MONITOR_SCRIPT_NAME;
    if (!/^[a-f0-9]{32}$/i.test(account || '') || !token || !script || script.length > 256) return response({state:'not_configured',project:label});
    const dataset=env.MONITOR_DATASET || 'pagesFunctionsInvocationsAdaptiveGroups';
    if (!['pagesFunctionsInvocationsAdaptiveGroups','workersInvocationsAdaptive'].includes(dataset)) return response({state:'not_configured',project:label});
    // Pages uses GraphQL String; Workers analytics uses the custom string scalar.
    const query = QUERY.replaceAll('workersInvocationsAdaptive',dataset)
      .replaceAll(': string', dataset === 'pagesFunctionsInvocationsAdaptiveGroups' ? ': String' : ': string');
    const key = JSON.stringify([account,token,script,dataset,query]);
    if (key !== configKey) { memo=undefined; pending=undefined; configKey=key; }
    const now=clock();
    if (memo && memo.expires > now) return response(memo.data);
    if (!pending) pending=(async()=>{
      // A configuration fingerprint prevents serving a previous project's cached metrics.
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
      const fingerprint=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const cacheKey=new Request(`${url.origin}/__monitor_cache_v4/${fingerprint}`);
      const cache=globalThis.caches?.default;
      try {
        const hit=await cache?.match(cacheKey);
        if (hit) {
          const data=await hit.json();
          const expires=Date.parse(data.updatedAt)+TTL;
          if (expires>clock()) return {data,expires};
        }
      } catch (error) { console.warn('[monitor] cache read failed', error?.name, error?.message); /* Cache is an optimization, not an availability requirement. */ }
      const historyRequest = historyQuery(dataset,now);
      const historyPromise = (async()=>{
        try {
          const res=await fetcher('https://api.cloudflare.com/client/v4/graphql',{
            method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
            body:JSON.stringify({query:historyRequest.query,variables:{...historyRequest.variables,account,script}}),
            signal:AbortSignal.timeout(8000),redirect:'manual',
          });
          if(!res.ok) throw new Error('history HTTP');
          const body=await res.json();
          if(body.errors?.length) throw new Error('history query');
          return summarizeHistory(body.data?.viewer?.accounts?.[0],historyRequest.variables);
        } catch (error) { console.warn('[monitor] history query failed', error?.name, error?.message); return {state:'unavailable'}; }
      })();
      let data, reason = 'network';
      try {
        const end=new Date(now).toISOString();
        const res=await fetcher('https://api.cloudflare.com/client/v4/graphql',{
          method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
          body:JSON.stringify({query,variables:{account,script,start:new Date(now-86400000).toISOString(),today:end.slice(0,10)+'T00:00:00.000Z',end}}),
          signal:AbortSignal.timeout(10000),redirect:'manual',
        });
        reason = res.status === 401 || res.status === 403 ? 'authorization' : res.status === 429 ? 'rate_limit' : 'upstream_http';
        if (!res.ok) throw new Error('upstream');
        reason = 'invalid_response';
        const body=await res.json();
        if (body.errors?.length) {
          const messages = body.errors.map(error => String(error.message || '')).join(' ');
          reason = /permission|not authorized|unauthorized|authentication|access denied|forbidden/i.test(messages) ? 'authorization'
            : /limit|quota|too many|too wide/i.test(messages) ? 'query_limit'
            : /unknown|type|syntax|field|argument|variable|enum/i.test(messages) ? 'query_schema' : 'graphql';
          throw new Error('graphql');
        }
        reason = 'response_shape';
        data=summarize(body.data?.viewer?.accounts?.[0],now,label);
      } catch (error) {
        // Log only the classified reason and error name/message; never the token or raw response.
        console.warn('[monitor] analytics query failed', reason, error?.name, error?.message);
        // Never send CF errors, token, script identifiers or raw response fields to visitors.
        data={state:'unavailable',reason,project:label,updatedAt:new Date(now).toISOString()};
      }
      const history = await historyPromise;
      if(data.state === 'ready' || data.state === 'no_data') data.history=history;
      try { await cache?.put(cacheKey,new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age=300'}})); } catch (error) { console.warn('[monitor] cache write failed', error?.name, error?.message); }
      return {data,expires:now+TTL};
    })();
    const current=pending;
    try { const result=await current; if(configKey===key) memo=result; return response(result.data); }
    finally { if(pending===current) pending=undefined; }
  };
}
export const monitor = createMonitor();
