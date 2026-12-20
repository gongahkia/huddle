import {mkdir,writeFile} from 'node:fs/promises';
import {z} from 'zod';
import {httpSchemas as schemas} from '../packages/shared/src/protocol';

const ref = (name: string) => ({$ref: `#/components/schemas/${name}`});
const json = (schema: unknown) => ({'application/json': {schema}});
const parameter = (name: string, required = false, schema: unknown = {type: 'string'}) => ({name,in: 'query',required,schema});
const paths: Record<string,Record<string,unknown>> = {};
function route(method: string,path: string,response: string,status = '200',body?: string,query: string[] = []) {
  const parameters: unknown[] = path === '/exports' ? [] : [parameter('workspace',true),parameter('environment',true)];
  for (const name of query) parameters.push(parameter(name,name === 'text',name === 'limit' ? {type: 'integer',minimum: 1,maximum: path === '/search' ? 50 : 100,default: path === '/search' ? 20 : 50} : name === 'status' ? {type: 'string',enum: ['open','in_progress','resolved']} : {type: 'string'}));
  for (const name of ['id','commentId']) if (path.includes(`{${name}}`)) parameters.push({name,in: 'path',required: true,schema: {type: 'string'}});
  const image = {'image/png': {schema: {type: 'string',format: 'binary'}},'image/jpeg': {schema: {type: 'string',format: 'binary'}},'image/webp': {schema: {type: 'string',format: 'binary'}}};
  if (body === 'ImageBytes') parameters.push({name: 'X-Huddle-Attachment',in: 'header',required: true,description: 'JSON: width, height and optional capture metadata (AttachmentUpload without contentType, which comes from Content-Type).',schema: {type: 'string'}});
  const responses: Record<string,unknown> = {[status]: {description: 'Success',content: response === 'Image' ? image : response === 'Download' ? {'application/json': {schema: ref('FeedbackSnapshot')},'text/markdown': {schema: {type: 'string'}}} : json(ref(response))}};
  for (const code of ['400','401','403','404','409','413','422','429','500','502','503','504']) responses[code] = {description: 'Typed sanitized failure',content: json(ref('Error'))};
  const requestBody = body ? {required: true,content: body === 'ImageBytes' ? image : body === 'UploadBytes' ? {'application/json': {schema: {type: 'string',format: 'binary'}}} : json(ref(body))} : undefined;
  (paths[path] ||= {})[method] = {operationId: `${method}${path.replace(/[^a-zA-Z]/g,'_')}`,parameters,...(requestBody ? {requestBody} : {}),responses};
}
route('get','/session','Session');
route('get','/threads','ThreadPage','200',undefined,['page','status','flowId','cursor','limit']);
route('get','/threads/{id}','Detail','200',undefined,['commentsCursor','historyCursor','limit']);
route('post','/threads','Detail','201','Create');
route('post','/threads/{id}/replies','Detail','200','Reply');
route('patch','/threads/{id}','Detail','200','Update');
route('get','/flows','FlowPage','200',undefined,['status','cursor','limit']);
route('post','/flows','FlowDetail','201','CreateFlow');
route('get','/flows/{id}','FlowDetail');
route('patch','/flows/{id}','FlowDetail','200','UpdateFlow');
route('get','/changes','ChangePage','200',undefined,['cursor']);
route('get','/directory','Directory','200',undefined,['search','cursor']);
route('post','/exports','Download','200','Export');
route('post','/imports/uploads','Upload','201','UploadBytes');
route('post','/imports/previews','ImportPreview','200','PreviewRequest');
route('post','/imports/jobs','ImportJob','202','Execute');
route('get','/imports/jobs/{id}','ImportJob');
// v3 comment operations (ADR 0003 part A); a host exposes them when it enables the matching capability
route('patch','/threads/{id}/comments/{commentId}','Detail','200','EditComment');
route('post','/threads/{id}/comments/{commentId}/delete','Detail','200','DeleteComment');
route('post','/threads/{id}/comments/{commentId}/reactions','Detail','200','React');
route('get','/search','SearchPage','200',undefined,['text','status','cursor','limit']);
route('post','/attachments','Attachment','201','ImageBytes'); // ADR 0003: requires the attachments capability
route('get','/attachments/{id}','Image');
const components = {schemas: Object.fromEntries(Object.entries(schemas).map(([name,schema]) => {
  const {$schema: _dialect,...value} = z.toJSONSchema(schema);
  // Embedded JSON Schema references resolve against the OpenAPI document root.
  const embedded = JSON.parse(JSON.stringify(value, (key,item: unknown) => key === '$ref' && typeof item === 'string' && item.startsWith('#/$defs/') ? `#/components/schemas/${name}/${item.slice(2)}` : item));
  return [name,embedded];
}))};
await mkdir('docs/schema',{recursive: true});
await writeFile('docs/schema/huddle.http.v2.openapi.json',JSON.stringify({openapi: '3.1.0',info: {title: 'Huddle host collaboration API',version: '2.0.0',description: 'Host session and CSRF integration are mandatory. See collaboration-contract.md for transactional, authorization and transfer semantics.'},servers: [{url: '/api/huddle/v2'}],paths,components},null,2) + '\n');
