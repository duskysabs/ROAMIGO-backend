import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'];
const DEFAULT_SOURCE = 'http://localhost:3000/openapi.json';
const DEFAULT_OUTPUT = 'documentation/api/ROAMIGO-API-Documentation.pdf';

const escapeHtml = value => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

async function readDocument(source) {
  if (/^https?:\/\//.test(source)) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`OpenAPI request failed with HTTP ${response.status}: ${source}`);
    return response.json();
  }
  return JSON.parse(readFileSync(resolve(source), 'utf8'));
}

function refName(schema) {
  return schema?.$ref?.split('/').at(-1);
}

function schemaLabel(schema = {}) {
  if (schema.$ref) return refName(schema);
  if (schema.oneOf) return schema.oneOf.map(schemaLabel).join(' | ');
  if (schema.anyOf) return schema.anyOf.map(schemaLabel).join(' | ');
  if (schema.allOf) return schema.allOf.map(schemaLabel).join(' + ');
  if (schema.enum) return schema.enum.map(value => JSON.stringify(value)).join(' | ');
  if (schema.type === 'array') return `array<${schemaLabel(schema.items)}>`;
  if (schema.type === 'object' && schema.additionalProperties) return `object<string, ${schemaLabel(schema.additionalProperties)}>`;
  return [schema.type ?? 'object', schema.format].filter(Boolean).join(' · ');
}

function constraintLabel(schema = {}) {
  const values = [];
  if (schema.default !== undefined) values.push(`default ${JSON.stringify(schema.default)}`);
  if (schema.example !== undefined) values.push(`example ${JSON.stringify(schema.example)}`);
  if (schema.minimum !== undefined) values.push(`min ${schema.minimum}`);
  if (schema.maximum !== undefined) values.push(`max ${schema.maximum}`);
  if (schema.minLength !== undefined) values.push(`min length ${schema.minLength}`);
  if (schema.maxLength !== undefined) values.push(`max length ${schema.maxLength}`);
  if (schema.pattern) values.push(`pattern ${schema.pattern}`);
  return values.join('; ');
}

function schemaLink(schema = {}) {
  const name = refName(schema);
  return name
    ? `<a href="#schema-${slug(name)}"><code>${escapeHtml(name)}</code></a>`
    : `<code>${escapeHtml(schemaLabel(schema))}</code>`;
}

function propertyTable(schema = {}, title = 'Fields') {
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  if (!Object.keys(properties).length) return `<p class="muted">No structured fields are declared.</p>`;
  const rows = Object.entries(properties).map(([name, property]) => {
    const description = [property.description, constraintLabel(property)].filter(Boolean).join(' ');
    return `<tr>
      <td><code>${escapeHtml(name)}</code></td>
      <td>${schemaLink(property)}</td>
      <td>${required.has(name) ? '<span class="required">Required</span>' : 'Optional'}</td>
      <td>${escapeHtml(description || '—')}</td>
    </tr>`;
  }).join('');
  return `<div class="subheading">${escapeHtml(title)}</div><table><thead><tr><th>Name</th><th>Type</th><th>Requirement</th><th>Description / constraints</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function resolveSchema(document, schema = {}) {
  const name = refName(schema);
  return name ? document.components?.schemas?.[name] ?? schema : schema;
}

function renderParameters(document, parameters = []) {
  if (!parameters.length) return '';
  const rows = parameters.map(parameter => {
    const resolved = parameter.$ref ? resolveSchema(document, parameter) : parameter;
    return `<tr>
      <td><code>${escapeHtml(resolved.name)}</code></td>
      <td>${escapeHtml(resolved.in)}</td>
      <td>${resolved.required ? '<span class="required">Required</span>' : 'Optional'}</td>
      <td>${schemaLink(resolved.schema)}</td>
      <td>${escapeHtml(resolved.description || '—')}</td>
    </tr>`;
  }).join('');
  return `<div class="subheading">Parameters</div><table><thead><tr><th>Name</th><th>Location</th><th>Requirement</th><th>Type</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderRequestBody(document, requestBody) {
  if (!requestBody) return '';
  const entries = Object.entries(requestBody.content ?? {});
  if (!entries.length) return `<div class="subheading">Request body</div><p class="muted">A request body is accepted, but no media schema is declared.</p>`;
  return entries.map(([mediaType, media]) => {
    const schema = media.schema ?? {};
    const resolved = resolveSchema(document, schema);
    return `<div class="subheading">Request body · ${escapeHtml(mediaType)} · ${requestBody.required ? 'required' : 'optional'}</div>
      <p>Schema: ${schemaLink(schema)}</p>
      ${propertyTable(resolved, 'Request fields')}`;
  }).join('');
}

function renderResponses(responses = {}) {
  const rows = Object.entries(responses).map(([status, response]) => {
    const content = Object.values(response.content ?? {})[0];
    return `<tr>
      <td><code>${escapeHtml(status)}</code></td>
      <td>${escapeHtml(response.description || 'Standard response')}</td>
      <td>${content?.schema ? schemaLink(content.schema) : '<span class="muted">Not declared</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="subheading">Responses</div><table><thead><tr><th>Status</th><th>Meaning</th><th>Body</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function authLabel(operation) {
  if (operation.security?.length === 0) {
    return operation.parameters?.some(parameter => parameter.name === 'paymongo-signature')
      ? 'PayMongo signature header'
      : 'Public — no bearer token';
  }
  return 'Supabase bearer token and route-specific authorization';
}

function operationsFrom(document) {
  const operations = [];
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;
      operations.push({ path, method: method.toUpperCase(), operation });
    }
  }
  return operations;
}

function methodClass(method) {
  return `method method-${method.toLowerCase()}`;
}

function endpointCard(document, endpoint, number) {
  const { path, method, operation } = endpoint;
  const identifier = `endpoint-${number}`;
  return `<article class="endpoint" id="${identifier}">
    <div class="endpoint-title"><span class="${methodClass(method)}">${escapeHtml(method)}</span><code class="path">${escapeHtml(path)}</code></div>
    <h3>${escapeHtml(operation.summary || operation.operationId || `${method} ${path}`)}</h3>
    <p>${escapeHtml(operation.description || 'No additional description is declared.')}</p>
    <dl class="meta"><dt>Authentication</dt><dd>${escapeHtml(authLabel(operation))}</dd><dt>Operation ID</dt><dd><code>${escapeHtml(operation.operationId || '—')}</code></dd></dl>
    ${renderParameters(document, operation.parameters)}
    ${renderRequestBody(document, operation.requestBody)}
    ${renderResponses(operation.responses)}
  </article>`;
}

function schemaCard(name, schema) {
  const composition = schema.allOf ?? schema.oneOf ?? schema.anyOf;
  return `<article class="schema" id="schema-${slug(name)}">
    <h3><code>${escapeHtml(name)}</code></h3>
    <p>${escapeHtml(schema.description || `Data contract used by the ROAMIGO API. Type: ${schemaLabel(schema)}.`)}</p>
    ${composition ? `<p>Composition: ${composition.map(schemaLink).join(', ')}</p>` : ''}
    ${propertyTable(schema, 'Properties')}
  </article>`;
}

function buildHtml(document) {
  const operations = operationsFrom(document);
  const tagDefinitions = new Map((document.tags ?? []).map(tag => [tag.name, tag]));
  const groups = new Map();
  for (const endpoint of operations) {
    const tag = endpoint.operation.tags?.[0] ?? 'Other';
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(endpoint);
  }
  const schemas = Object.entries(document.components?.schemas ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const generatedDate = process.env.API_DOCS_DATE || new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'long',
    timeZone: 'Asia/Manila',
  }).format(new Date());

  let endpointNumber = 0;
  const sections = [...groups.entries()].map(([tag, endpoints]) => {
    const definition = tagDefinitions.get(tag);
    const cards = endpoints.map(endpoint => endpointCard(document, endpoint, ++endpointNumber)).join('');
    return `<section class="domain page-break" id="domain-${slug(tag)}"><div class="section-kicker">API domain</div><h2>${escapeHtml(tag)}</h2><p class="lead">${escapeHtml(definition?.description || `${tag} operations.`)}</p>${cards}</section>`;
  }).join('');

  const indexRows = operations.map((endpoint, index) => `<tr>
    <td>${index + 1}</td>
    <td><span class="${methodClass(endpoint.method)}">${escapeHtml(endpoint.method)}</span></td>
    <td><a href="#endpoint-${index + 1}"><code>${escapeHtml(endpoint.path)}</code></a></td>
    <td>${escapeHtml(endpoint.operation.summary || '—')}</td>
    <td>${escapeHtml(endpoint.operation.tags?.[0] || 'Other')}</td>
    <td>${escapeHtml(authLabel(endpoint.operation))}</td>
  </tr>`).join('');

  const contents = [...groups.entries()].map(([tag, endpoints]) => `<li><a href="#domain-${slug(tag)}"><span>${escapeHtml(tag)}</span><strong>${endpoints.length} endpoints</strong></a></li>`).join('');
  const schemaSections = schemas.map(([name, schema]) => schemaCard(name, schema)).join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ROAMIGO API Documentation</title>
  <style>
    :root { --ink:#182033; --muted:#667085; --line:#d9deea; --paper:#fff; --soft:#f5f7fb; --brand:#5b35c9; --brand2:#8b5cf6; --green:#147d64; --orange:#b54708; --red:#b42318; --blue:#175cd3; }
    * { box-sizing: border-box; }
    html { font-family: Inter, "Segoe UI", Arial, sans-serif; color:var(--ink); font-size:10.5pt; line-height:1.45; }
    body { margin:0; background:var(--paper); }
    a { color:var(--brand); text-decoration:none; }
    code { font-family:"Cascadia Mono", Consolas, monospace; font-size:.92em; overflow-wrap:anywhere; }
    h1,h2,h3 { line-height:1.15; margin-top:0; color:#101828; }
    h1 { font-size:38pt; letter-spacing:-1.5pt; }
    h2 { font-size:25pt; letter-spacing:-.5pt; margin-bottom:8px; }
    h3 { font-size:14pt; margin:12px 0 6px; }
    p { margin:6px 0 10px; }
    .cover { min-height:250mm; padding:28mm 20mm 20mm; background:linear-gradient(145deg,#f7f4ff 0%,#fff 55%,#eef7ff 100%); position:relative; page-break-after:always; }
    .cover::before { content:""; display:block; width:58px; height:7px; border-radius:9px; background:linear-gradient(90deg,var(--brand),#14b8a6); margin-bottom:34mm; }
    .cover .eyebrow,.section-kicker { text-transform:uppercase; letter-spacing:2px; font-weight:700; font-size:8.5pt; color:var(--brand); }
    .cover .subtitle { font-size:17pt; color:#475467; max-width:145mm; margin:12px 0 30mm; }
    .cover-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; max-width:165mm; }
    .stat { border:1px solid var(--line); border-radius:12px; padding:14px; background:rgba(255,255,255,.75); }
    .stat strong { display:block; font-size:22pt; color:var(--brand); }
    .cover-meta { position:absolute; left:20mm; bottom:20mm; color:var(--muted); }
    main { padding:0 16mm 18mm; }
    .page-break { page-break-before:always; }
    .lead { font-size:12pt; color:#475467; max-width:170mm; }
    .notice { border-left:4px solid var(--brand); padding:12px 15px; background:var(--soft); border-radius:0 8px 8px 0; margin:16px 0; }
    .flow { display:grid; grid-template-columns:repeat(5,1fr); gap:8px; margin:18px 0; }
    .flow div { background:var(--soft); border:1px solid var(--line); border-radius:8px; padding:10px; text-align:center; font-weight:650; }
    .toc { columns:2; column-gap:22px; padding:0; list-style:none; }
    .toc li { break-inside:avoid; border-bottom:1px dotted #c9ced9; margin:0 0 7px; }
    .toc a { display:flex; justify-content:space-between; gap:8px; color:var(--ink); }
    .toc strong { color:var(--muted); font-size:8.5pt; }
    table { width:100%; border-collapse:collapse; margin:7px 0 13px; font-size:8.6pt; table-layout:auto; }
    th { text-align:left; color:#475467; background:#f2f4f7; font-size:7.5pt; letter-spacing:.35px; text-transform:uppercase; }
    th,td { border:1px solid var(--line); padding:6px 7px; vertical-align:top; }
    tr { break-inside:avoid; }
    .route-index { font-size:7.5pt; }
    .route-index td:nth-child(3) { max-width:52mm; }
    .endpoint,.schema { border:1px solid var(--line); border-radius:10px; padding:13px 14px; margin:12px 0 16px; break-inside:auto; box-shadow:0 1px 0 rgba(16,24,40,.03); }
    .endpoint-title { display:flex; align-items:center; gap:9px; border-bottom:1px solid var(--line); padding-bottom:9px; }
    .path { font-size:11pt; font-weight:650; }
    .method { display:inline-block; min-width:44px; padding:3px 6px; border-radius:5px; color:#fff; text-align:center; font-weight:800; font-size:7.5pt; letter-spacing:.4px; }
    .method-get { background:var(--blue); } .method-post { background:var(--green); } .method-put { background:var(--orange); } .method-patch { background:#7a5af8; } .method-delete { background:var(--red); } .method-options,.method-head { background:#475467; }
    .meta { display:grid; grid-template-columns:33mm 1fr; margin:9px 0; font-size:9pt; }
    .meta dt { color:var(--muted); font-weight:650; }
    .meta dd { margin:0; }
    .subheading { margin-top:12px; color:#344054; font-size:9pt; font-weight:800; text-transform:uppercase; letter-spacing:.5px; }
    .required { color:var(--red); font-weight:700; }
    .muted { color:var(--muted); }
    .schema { break-inside:avoid-page; }
    @page { size:A4; margin:14mm 0 24mm; }
    @media print { body { print-color-adjust:exact; -webkit-print-color-adjust:exact; } a { color:inherit; } .cover { margin-top:-14mm; } }
  </style>
</head>
<body>
  <section class="cover">
    <div class="eyebrow">Technical documentation</div>
    <h1>ROAMIGO<br>Backend API</h1>
    <p class="subtitle">A complete, printable reference for the Customer, Staff, Administrator, Driver, booking, payment, fleet, and trip workflows exposed by the ROAMIGO backend.</p>
    <div class="cover-grid"><div class="stat"><strong>${operations.length}</strong>API endpoints</div><div class="stat"><strong>${groups.size}</strong>functional domains</div><div class="stat"><strong>${schemas.length}</strong>data schemas</div></div>
    <div class="cover-meta"><strong>Version ${escapeHtml(document.info?.version || '1.0')}</strong><br>Generated from the backend's OpenAPI document on ${escapeHtml(generatedDate)}<br>For academic presentation and system evaluation</div>
  </section>
  <main>
    <section>
      <div class="section-kicker">Document purpose</div><h2>System API overview</h2>
      <p class="lead">This document is the offline counterpart of the interactive Scalar reference. It is generated from the same OpenAPI contract and covers every mounted backend operation.</p>
      <div class="notice"><strong>Security:</strong> Never place database credentials, provider secrets, service-role keys, or stored access tokens in this document. Demonstrations should use synthetic non-production records and PayMongo test mode.</div>
      <h3>Primary end-to-end workflow</h3>
      <div class="flow"><div>Account & profile</div><div>Quote & booking</div><div>Review & payment</div><div>Assignment & trip</div><div>Turnaround & reporting</div></div>
      <h3>Authentication</h3>
      <p>Protected routes use a Supabase access token in the <code>Authorization: Bearer &lt;token&gt;</code> header. Authorization is also checked by role and record ownership. Public routes are explicitly marked. The PayMongo webhook uses the provider's signature header over the exact raw request body.</p>
      <h3>Server</h3><p><code>${escapeHtml(document.servers?.[0]?.url || '/')}</code> — ${escapeHtml(document.servers?.[0]?.description || 'Current backend host')}</p>
    </section>
    <section class="page-break"><div class="section-kicker">Navigation</div><h2>Contents by functional domain</h2><ul class="toc">${contents}</ul></section>
    <section class="page-break"><div class="section-kicker">Quick reference</div><h2>Complete endpoint index</h2><table class="route-index"><thead><tr><th>#</th><th>Method</th><th>Path</th><th>Purpose</th><th>Domain</th><th>Authentication</th></tr></thead><tbody>${indexRows}</tbody></table></section>
    ${sections}
    <section class="page-break" id="data-schemas"><div class="section-kicker">Appendix</div><h2>Data schemas</h2><p class="lead">Reusable request and response contracts declared by the backend.</p>${schemaSections}</section>
    <section class="page-break"><div class="section-kicker">End of reference</div><h2>Verification summary</h2><p>This document contains <strong>${operations.length}</strong> operations across <strong>${groups.size}</strong> functional domains and <strong>${schemas.length}</strong> reusable schemas. The interactive version is served by the backend at <code>/docs</code>, and the machine-readable source is served at <code>/openapi.json</code>.</p></section>
  </main>
</body>
</html>`;
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return candidates.find(existsSync);
}

async function main() {
  const source = process.env.OPENAPI_SOURCE || process.argv[2] || DEFAULT_SOURCE;
  const output = resolve(process.env.API_PDF_OUTPUT || process.argv[3] || DEFAULT_OUTPUT);
  const document = await readDocument(source);
  const operations = operationsFrom(document);
  if (!operations.length) throw new Error('The OpenAPI document does not contain any operations.');

  const browser = findBrowser();
  if (!browser) throw new Error('Chrome or Chromium was not found. Set CHROME_PATH to the browser executable.');

  const temporaryDirectory = mkdtempSync(resolve(tmpdir(), 'roamigo-api-pdf-'));
  const htmlPath = resolve(temporaryDirectory, 'ROAMIGO-API-Documentation.html');
  try {
    writeFileSync(htmlPath, buildHtml(document));
    execFileSync(browser, [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-pdf-header-footer',
      `--print-to-pdf=${output}`,
      pathToFileURL(htmlPath).href,
    ], { stdio: 'inherit' });
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }

  console.log(`Generated ${basename(output)} with ${operations.length} operations at ${dirname(output)}`);
}

await main();
