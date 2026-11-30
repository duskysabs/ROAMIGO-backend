import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

function filesBelow(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? filesBelow(fullPath) : [fullPath];
  });
}

function quotedValue(source) {
  return source.match(/['"]([^'"]*)['"]/)?.[1] ?? '';
}

const sourceRoutes = [];
for (const file of filesBelow(path.join(root, 'src')).filter((candidate) =>
  candidate.endsWith('.controller.ts'),
)) {
  const source = fs.readFileSync(file, 'utf8');
  const controllers = [...source.matchAll(/@Controller\(([^)]*)\)/g)];
  for (const [index, controller] of controllers.entries()) {
    const base = quotedValue(controller[1]);
    const nextController = controllers[index + 1];
    const section = source.slice(
      controller.index,
      nextController?.index ?? source.length,
    );
    for (const route of section.matchAll(
      /@(Get|Post|Put|Patch|Delete|Options|Head)\(([^)]*)\)/g,
    )) {
      const method = route[1].toUpperCase();
      const child = quotedValue(route[2]);
      const routePath = `/${[base, child].filter(Boolean).join('/')}`.replace(
        /\/+/g,
        '/',
      );
      sourceRoutes.push({
        method,
        path: routePath,
        key: `${method} ${routePath.replace(/:[^/]+/g, ':param')}`,
      });
    }
  }
}

const postmanRoutes = [];
const postmanDir = path.join(root, 'documentation', 'postman');
const collectionFiles = fs
  .readdirSync(postmanDir)
  .filter((file) => file.endsWith('.postman_collection.json'));

function visit(items, file) {
  for (const item of items ?? []) {
    if (item.request) {
      const rawUrl =
        typeof item.request.url === 'string'
          ? item.request.url
          : item.request.url?.raw ?? '';
      const routePath = rawUrl
        .replace(/^\{\{baseUrl\}\}/, '')
        .split('?')[0]
        .replace(/\{\{[^}]+\}\}/g, ':param');
      const hasAssertions = (item.event ?? []).some(
        (event) =>
          event.listen === 'test' &&
          (event.script?.exec ?? []).some((line) =>
            String(line).includes('pm.test'),
          ),
      );
      postmanRoutes.push({
        key: `${item.request.method} ${routePath}`,
        hasAssertions,
        file,
      });
    }
    visit(item.item, file);
  }
}

for (const file of collectionFiles) {
  visit(JSON.parse(fs.readFileSync(path.join(postmanDir, file), 'utf8')).item, file);
}

const requested = new Set(postmanRoutes.map((route) => route.key));
const asserted = new Set(
  postmanRoutes.filter((route) => route.hasAssertions).map((route) => route.key),
);
const missingRequests = sourceRoutes.filter((route) => !requested.has(route.key));
const missingAssertions = sourceRoutes.filter((route) => !asserted.has(route.key));

console.log(`Source endpoints: ${sourceRoutes.length}`);
console.log(`Postman collections: ${collectionFiles.length}`);
console.log(
  `Distinct endpoints requested: ${sourceRoutes.length - missingRequests.length}/${sourceRoutes.length}`,
);
console.log(
  `Distinct endpoints asserted: ${sourceRoutes.length - missingAssertions.length}/${sourceRoutes.length}`,
);

if (missingRequests.length) {
  console.error('\nMissing Postman requests:');
  for (const route of missingRequests) console.error(`- ${route.key}`);
}
if (missingAssertions.length) {
  console.error('\nMissing Postman assertions:');
  for (const route of missingAssertions) console.error(`- ${route.key}`);
}
if (missingRequests.length || missingAssertions.length) process.exitCode = 1;
