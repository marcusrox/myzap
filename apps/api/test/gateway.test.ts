import {describe,it,expect} from 'vitest';
import { WahaGateway,validateMediaUrl,boundedBody,type HttpTransport } from '../src/integration/gateway.js';
import {integrationFixture} from './integration-fixture.js';
import {fakePng} from './fake-gateway.js';
describe('WAHA HTTP adapter without real network',()=>{
  it('creates/configures and starts only reserved sessions, with no generic writes or redirects',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect(),calls:{url:string;init:RequestInit}[]=[];
      const transport:HttpTransport=async(url,init)=>{calls.push({url,init});if(url.endsWith('/auth/qr'))return new Response(JSON.stringify({mimetype:'image/png',data:fakePng}));return new Response('{}');};
      const gateway=new WahaGateway(f.config.integration,transport),configuration=f.gateway.configurations[0];
      await gateway.createReservedSession(a,configuration);await gateway.startManagedSession({...a,remoteStatus:'STOPPED'});await gateway.getQr(a);
      expect(calls.map(c=>[c.init.method,new URL(c.url).pathname])).toEqual([['POST','/api/sessions'],['POST',`/api/sessions/${a.externalSessionId}/start`],['GET',`/api/${a.externalSessionId}/auth/qr`]]);
      const body=JSON.parse(calls[0].init.body as string);expect(body.start).toBe(false);expect(body.config.webhooks[0].hmac.key).toMatch(/^[a-f0-9]{64}$/);
      expect(calls.every(c=>c.init.redirect==='error')).toBe(true);
      await expect(gateway.createReservedSession({...a,managementMode:'external'},configuration)).rejects.toThrow('UNMANAGED_ACCOUNT');
      await expect(gateway.restartManagedSession({...a,remoteStatus:'WORKING'})).rejects.toThrow('CONNECTION_NOT_READY');expect(calls).toHaveLength(3);
      const disabled=new WahaGateway({...f.config.integration,enabled:false},transport);await expect(disabled.getSession(a)).rejects.toThrow('INTEGRATION_DISABLED');expect(calls).toHaveLength(3);
    }finally{await f.close();}
  });
  it('keeps reads GET-only, disables media on history listing, and never leaks the API key to another origin',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect(),calls:{url:string;init:RequestInit}[]=[];
      const gateway=new WahaGateway(f.config.integration,async(url,init)=>{calls.push({url,init});return url.includes('downloadMedia=true')?new Response(JSON.stringify({media:{mimetype:'audio/ogg',url:'https://evil.test/api/files/stolen'}})):new Response('[]');});
      await gateway.listConversations(a,0,10);await gateway.listMessages(a,'a@lid',0,10);
      expect(calls.every(c=>c.init.method==='GET')).toBe(true);expect(calls[1].url).toContain('downloadMedia=false');
      await expect(gateway.getMessageMedia(a,'a@lid','M1')).rejects.toThrow('PROVIDER_RESPONSE_INVALID');
      await expect(gateway.downloadMedia(a,'https://evil.test/api/files/stolen',1024)).rejects.toThrow('PROVIDER_RESPONSE_INVALID');expect(calls).toHaveLength(3);
      for(const url of ['http://provider.test/api/files/x','https://user:password@provider.test/api/files/x','https://provider.test/api/files/%252e%252e/x','https://provider.test/api/files/x?x-api-key=bad','https://provider.test/private/file'])expect(()=>validateMediaUrl('https://provider.test',url)).toThrow();
    }finally{await f.close();}
  });
  it('bounds streaming bytes without Content-Length and sanitizes provider errors',async()=>{
    const chunks=new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(2000));c.close();}});
    await expect(boundedBody(new Response(chunks),1024)).rejects.toThrow('MEDIA_TOO_LARGE');
    const f=await integrationFixture();try{
      const a=await f.connect(),gateway=new WahaGateway(f.config.integration,async()=>new Response('private provider error including token',{status:403}));
      await expect(gateway.getSession(a)).rejects.toThrow('PROVIDER_UNAUTHORIZED');
    }finally{await f.close();}
  });
});
