// index.js
const http = require('http');
const fs = require('fs').promises;
const path = require('path');
const { program } = require('commander');
const superagent = require('superagent');

program
  .requiredOption('-h, --host <host>', 'server host')
  .requiredOption('-p, --port <port>', 'server port', parseInt)
  .requiredOption('-c, --cache <dir>', 'cache directory path');

program.parse(process.argv);
const options = program.opts();

const HOST = options.host;
const PORT = options.port;
const CACHE_DIR = path.resolve(process.cwd(), options.cache);

// Ensure cache dir exists
async function ensureCacheDir() {
  await fs.mkdir(CACHE_DIR, { recursive: true });
}

// Helper: path on disk for given code (use .jpg)
function filePathForCode(code) {
  // sanitize code (only digits) - fallback to string
  const safe = String(code).replace(/[^0-9a-zA-Z-_]/g, '');
  return path.join(CACHE_DIR, `${safe}.jpg`);
}

// Helper: read request body as Buffer (for PUT)
function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Handle incoming requests
async function handleRequest(req, res) {
  try {
    // path like /200 => code = '200'
    const urlParts = req.url.split('?')[0].split('/');
    const code = urlParts[1] || '';
    const filePath = filePathForCode(code);

    if (!code) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request: missing code in path (e.g. /200)');
      return;
    }

    if (req.method === 'GET') {
      // Try to read from cache
      try {
        const data = await fs.readFile(filePath);
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res.end(data);
        return;
      } catch (err) {
        // not in cache => fetch from http.cat
        try {
          const url = `https://http.cat/${encodeURIComponent(code)}.jpg`;
          const agentRes = await superagent.get(url).responseType('blob');
          // agentRes.body may be Buffer-like
          const buffer = agentRes.body && Buffer.isBuffer(agentRes.body)
            ? agentRes.body
            : Buffer.from(agentRes.text || '', 'binary');

          // save to cache
          await fs.writeFile(filePath, buffer);
          res.writeHead(200, { 'Content-Type': 'image/jpeg' });
          res.end(buffer);
          return;
        } catch (fetchErr) {
          // failed to fetch from http.cat
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
      }
    } else if (req.method === 'PUT') {
      // Save/replace image from request body
      const body = await readRequestBody(req);
      if (!body || body.length === 0) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request: empty body');
        return;
      }
      await fs.writeFile(filePath, body);
      res.writeHead(201, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Created');
      return;
    } else if (req.method === 'DELETE') {
      try {
        await fs.unlink(filePath);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Deleted');
      } catch (err) {
        // if file not exists -> 404
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
      return;
    } else {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
  } catch (err) {
    // Generic server error
    console.error('Server error:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

// Start server
(async () => {
  await ensureCacheDir();
  const server = http.createServer((req, res) => {
    handleRequest(req, res);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Proxy cache server listening on http://${HOST}:${PORT}, cache at ${CACHE_DIR}`);
  });
})();
