import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEMPLATE_DIR = path.resolve(process.cwd(), 'templates');
const MAX_BODY = 5 * 1024 * 1024;

function ensureTemplateDir() {
  fs.mkdirSync(TEMPLATE_DIR, { recursive: true });
}

function sendJson(res: any, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function readBody(req: any): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('模板文件过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function listTemplates() {
  ensureTemplateDir();
  const list: Array<Record<string, unknown>> = [];
  for (const file of fs.readdirSync(TEMPLATE_DIR)) {
    if (!file.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, file), 'utf8'));
      list.push({
        id: String(data.id ?? file.replace(/\.json$/, '')),
        name: String(data.name ?? '未命名模板'),
        color: typeof data.color === 'string' ? data.color : undefined,
        nodeCount: Array.isArray(data.graph?.nodes) ? data.graph.nodes.length : 0,
        order: Number.isFinite(Number(data.order)) ? Number(data.order) : 0,
        createdAt: String(data.createdAt ?? ''),
        updatedAt: String(data.updatedAt ?? data.createdAt ?? ''),
      });
    } catch {
      // 跳过损坏的模板文件
    }
  }
  return list.sort((a, b) => {
    const orderA = Number(a.order ?? 0);
    const orderB = Number(b.order ?? 0);
    if (orderA !== orderB) return orderA - orderB;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
}

async function handleTemplateRequest(req: any, res: any) {
  try {
    const url = String(req.url ?? '/').split('?')[0];
    const parts = url.split('/').filter(Boolean);
    ensureTemplateDir();

    if (req.method === 'GET' && parts.length === 0) {
      sendJson(res, 200, listTemplates());
      return;
    }

    if (req.method === 'POST' && parts.length === 0) {
      const parsed = JSON.parse(await readBody(req));
      if (
        !parsed ||
        !parsed.graph ||
        !Array.isArray(parsed.graph.nodes) ||
        !Array.isArray(parsed.graph.edges)
      ) {
        sendJson(res, 400, { error: '模板数据不完整' });
        return;
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      const name = String(parsed.name ?? '').trim() || '未命名模板';
      const nextOrder =
        listTemplates().reduce((max, item) => Math.max(max, Number(item.order ?? 0)), -1) + 1;
      const record = {
        version: 1,
        kind: 'rebar-group',
        id,
        name,
        color: typeof parsed.color === 'string' ? parsed.color : undefined,
        graph: parsed.graph,
        order: nextOrder,
        createdAt: now,
        updatedAt: now,
      };
      fs.writeFileSync(
        path.join(TEMPLATE_DIR, `${id}.json`),
        JSON.stringify(record, null, 2),
        'utf8',
      );
      sendJson(res, 200, {
        id,
        name,
        color: record.color,
        nodeCount: record.graph.nodes.length,
        order: nextOrder,
        createdAt: now,
        updatedAt: now,
      });
      return;
    }

    if (req.method === 'PUT' && parts.length === 1 && parts[0] === 'order') {
      const parsed = JSON.parse(await readBody(req));
      const ids = Array.isArray(parsed?.ids) ? parsed.ids.map((item: unknown) => String(item)) : null;
      if (!ids) {
        sendJson(res, 400, { error: '排序数据不完整' });
        return;
      }
      ids.forEach((tid: string, index: number) => {
        if (!/^[A-Za-z0-9-]+$/.test(tid)) return;
        const targetFile = path.join(TEMPLATE_DIR, `${tid}.json`);
        if (!fs.existsSync(targetFile)) return;
        try {
          const data = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
          data.order = index;
          fs.writeFileSync(targetFile, JSON.stringify(data, null, 2), 'utf8');
        } catch {
          // 单个模板写入失败不影响其他模板
        }
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    const id = parts[0];
    if (!id || !/^[A-Za-z0-9-]+$/.test(id)) {
      sendJson(res, 400, { error: '模板 ID 不合法' });
      return;
    }
    const file = path.join(TEMPLATE_DIR, `${id}.json`);

    if (req.method === 'GET' && parts.length === 1) {
      if (!fs.existsSync(file)) {
        sendJson(res, 404, { error: '模板不存在' });
        return;
      }
      sendJson(res, 200, JSON.parse(fs.readFileSync(file, 'utf8')));
      return;
    }

    if (req.method === 'DELETE' && parts.length === 1) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'PATCH' && parts.length === 1) {
      if (!fs.existsSync(file)) {
        sendJson(res, 404, { error: '模板不存在' });
        return;
      }
      const body = JSON.parse(await readBody(req));
      const name = String(body?.name ?? '').trim();
      if (!name) {
        sendJson(res, 400, { error: '模板名称不能为空' });
        return;
      }
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      data.name = name;
      data.updatedAt = new Date().toISOString();
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
      sendJson(res, 200, {
        id,
        name,
        color: typeof data.color === 'string' ? data.color : undefined,
        nodeCount: Array.isArray(data.graph?.nodes) ? data.graph.nodes.length : 0,
        order: Number.isFinite(Number(data.order)) ? Number(data.order) : 0,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      });
      return;
    }

    sendJson(res, 404, { error: '接口不存在' });
  } catch (e) {
    sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
}

function templateApiPlugin(): Plugin {
  const middleware = (req: any, res: any) => {
    void handleTemplateRequest(req, res);
  };
  return {
    name: 'rebar-template-api',
    configureServer(server) {
      server.middlewares.use('/api/templates', middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/templates', middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), templateApiPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});
