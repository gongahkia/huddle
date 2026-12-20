import {createHash,createHmac} from 'node:crypto';
import {DocumentBackend,installDocument,type DocumentOptions,type DocumentTransport} from './document';

// S3-compatible object store (AWS S3, Cloudflare R2, MinIO, …) using conditional PUT for compare-and-swap.
export type S3Options = {
  endpoint: string; region: string; bucket: string; key?: string;
  blobPrefix?: string; // attachment objects: <blobPrefix>sha256/<digest>; default beside the document key
  accessKeyId: string; secretAccessKey: string; sessionToken?: string;
  fetch?: typeof fetch; timeoutMs?: number;
};
const sha256 = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
const hmac = (key: Uint8Array | string,value: string) => createHmac('sha256',key).update(value).digest();
const encodePath = (value: string) => value.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g,c => '%'+c.charCodeAt(0).toString(16).toUpperCase())).join('/');

// AWS Signature Version 4 for a request without query parameters; signs host and every x-amz-* header.
export function signV4(input: {method: string; url: URL; headers: Record<string,string>; body: Uint8Array; region: string; service?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string; now?: Date}) {
  const service = input.service ?? 's3', stamp = (input.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g,''), day = stamp.slice(0,8);
  const headers: Record<string,string> = {...Object.fromEntries(Object.entries(input.headers).map(([k,v]) => [k.toLowerCase(),v])),host: input.url.host,'x-amz-date': stamp,'x-amz-content-sha256': input.headers['x-amz-content-sha256'] ?? sha256(input.body)};
  if (input.sessionToken) headers['x-amz-security-token'] = input.sessionToken;
  const signed = Object.keys(headers).sort(), canonical = [input.method,input.url.pathname,'',...signed.map(k => `${k}:${headers[k].trim().replace(/\s+/g,' ')}`),'',signed.join(';'),headers['x-amz-content-sha256']].join('\n');
  const scope = `${day}/${input.region}/${service}/aws4_request`, toSign = ['AWS4-HMAC-SHA256',stamp,scope,sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4'+input.secretAccessKey,day),input.region),service),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${createHmac('sha256',key).update(toSign).digest('hex')}`;
  delete headers.host; return headers;
}

export function s3Transport(options: S3Options): DocumentTransport {
  const endpoint = new URL(options.endpoint); if (endpoint.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)) throw new Error('Use an HTTPS S3 endpoint; plain HTTP is allowed only for loopback test servers.');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(options.bucket)) throw new Error('Invalid S3 bucket name.');
  const key = options.key ?? 'huddle/feedback.json'; if (!key || key.startsWith('/') || key.length > 1024) throw new Error('Invalid S3 object key.');
  const blobPrefix = options.blobPrefix ?? key.replace(/[^/]*$/,'')+'blobs/'; if (blobPrefix.startsWith('/') || blobPrefix.length > 900 || (blobPrefix && !blobPrefix.endsWith('/'))) throw new Error('Invalid S3 blob prefix; end it with "/".');
  const objectUrl = (name: string) => new URL(endpoint.pathname.replace(/\/$/,'')+'/'+options.bucket+'/'+encodePath(name),endpoint), call = options.fetch ?? fetch, timeout = options.timeoutMs ?? 15000;
  const request = async (method: 'GET' | 'PUT',headers: Record<string,string>,body: Uint8Array,signal: AbortSignal,url = objectUrl(key)) => call(url,{method,headers: signV4({method,url,headers,body,region: options.region,accessKeyId: options.accessKeyId,secretAccessKey: options.secretAccessKey,sessionToken: options.sessionToken}),body: method === 'PUT' ? new Uint8Array(body) as Uint8Array<ArrayBuffer> : undefined,signal: AbortSignal.any([signal,AbortSignal.timeout(timeout)]),redirect: 'error'});
  const fail = async (response: Response) => {await response.body?.cancel(); return new Error(`S3 request for ${options.bucket}/${key} failed with HTTP ${response.status}.`);};
  return {
    description: `s3://${options.bucket}/${key}`,
    async read(known,signal) {
      const response = await request('GET',known ? {'if-none-match': known} : {},new Uint8Array(),signal);
      if (response.status === 304) {await response.body?.cancel(); return {version: known!,unchanged: true};}
      if (response.status === 404) {await response.body?.cancel(); return undefined;}
      const etag = response.headers.get('etag'); if (!response.ok || !etag) throw await fail(response);
      return {version: etag,body: new Uint8Array(await response.arrayBuffer())};
    },
    async write(body,expected,signal) {
      const response = await request('PUT',{'content-type': 'application/json',...(expected ? {'if-match': expected} : {'if-none-match': '*'})},body,signal);
      if (response.status === 412 || response.status === 409) {await response.body?.cancel(); return 'conflict';} // 409: concurrent conditional write in progress
      const etag = response.headers.get('etag'); if (!response.ok || !etag) throw await fail(response); await response.body?.cancel(); return etag;
    },
    blobs: { // content-addressed and create-only: an existing object with this digest already holds these bytes
      async put(digest,body,contentType,signal) {
        if (!/^[a-f0-9]{64}$/.test(digest) || sha256(body) !== digest) throw new Error('S3 blob digest mismatch.');
        const response = await request('PUT',{'content-type': contentType,'if-none-match': '*'},body,signal,objectUrl(`${blobPrefix}sha256/${digest}`));
        if (response.status === 412 || response.status === 409) {await response.body?.cancel(); return;} if (!response.ok) throw await fail(response); await response.body?.cancel();
      },
      async get(digest,signal) {
        if (!/^[a-f0-9]{64}$/.test(digest)) return undefined; const response = await request('GET',{},new Uint8Array(),signal,objectUrl(`${blobPrefix}sha256/${digest}`));
        if (response.status === 404) {await response.body?.cancel(); return undefined;} if (!response.ok) throw await fail(response); return new Uint8Array(await response.arrayBuffer());
      },
    },
  };
}
export const installS3 = (options: S3Options,signal?: AbortSignal) => installDocument(s3Transport(options),signal);
export const S3Backend = {open: (options: S3Options & DocumentOptions) => DocumentBackend.openTransport(s3Transport(options),options)};
