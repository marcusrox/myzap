export class ApiFailure extends Error {constructor(message:string,public code?:string,public status?:number){super(message);}}
export async function api<T>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal});
  if(response.status===204)return undefined as T;
  const data=await response.json();if(!response.ok){if(response.status===401&&path!=='/auth/login'&&path!=='/auth/me')window.dispatchEvent(new Event('myzap:expired'));throw new ApiFailure(data.error??'Não foi possível concluir.',data.code,response.status);}return data as T;
}
