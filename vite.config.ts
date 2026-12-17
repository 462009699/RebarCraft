import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TEMPLATE_DIR = path.resolve(process.cwd(), 'templates');
const META_FILE = path.join(TEMPLATE_DIR, '_meta.json');
const DEFAULT_GROUPS = ['骨架主筋', '斜筋/弯起筋', '箍筋', '其他大样'];
const MAX_BODY = 5 * 1024 * 1024;

function ensureTemplateDir() {
  fs.mkdirSync(TEMPLATE_DIR, { recursive: true });
}

function readMetaGroups(): string[] {
  ensureTemplateDir();
  if (!fs.existsSync(META_FILE)) return [...DEFAULT_GROUPS];
  try {
    const data = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    if (Array.isArray(data?.groups)) {
      return Array.from(
        new Set(
          data.groups
            .map((g: unknown) => String(g ?? '').trim())
            .filter(Boolean),
        ),
      );
    }
  } catch {
    // 损坏时回退默认分组
  }
  return [...DEFAULT_GROUPS];
}

function writeMetaGroups(groups: string[]) {
  ensureTemplateDir();
  const clean = Array.from(new Set(groups.map((g) => g.trim()).filter(Boolean)));
  fs.writeFileSync(META_FILE, JSON.stringify({ groups: clean }, null, 2), 'utf8');
  return clean;
}

function getGroups(): string[] {
  const base = readMetaGroups();
  const set = new Set<string>(base);
  for (const item of listTemplates()) {
    const g = String(item.group ?? '').trim();
    if (g) set.add(g);
  }
  return Array.from(set);
}

function extractMetaFields(graph: any) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];
  const exposedParams: Array<Record<string, unknown>> = [];
  const refSummary: Array<{ kind: string; label: string }> = [];

  const hasIncoming = (nodeId: string, handle: string) =>
    edges.some((e: any) => e?.target === nodeId && e?.targetHandle === handle);

  for (const n of nodes) {
    const kind = String(n?.data?.kind ?? '');
    const props = n?.data?.props ?? {};
    if (kind === 'param.number' && props.exposed !== false) {
      exposedParams.push({
        kind: 'number',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '参数'),
        value: Number(props.value ?? 0),
        unit: String(props.unit ?? 'mm'),
      });
    } else if (kind === 'param.point' && props.exposed !== false) {
      exposedParams.push({
        kind: 'point',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '控制点'),
        x: Number(props.x ?? 0),
        y: Number(props.y ?? 0),
        unit: String(props.unit ?? 'mm'),
      });
    } else if (kind === 'param.boolean' && props.exposed !== false) {
      exposedParams.push({
        kind: 'boolean',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '开关'),
        value: Boolean(props.value),
      });
    } else if (kind.startsWith('ref.')) {
      const customLabel = String(props.label ?? '').trim();
      let label = customLabel;
      if (!label) {
        if (kind === 'ref.construction') label = '依赖外轮廓';
        else if (kind === 'ref.guideLine') label = '引用辅助线';
        else if (kind === 'ref.rebarGroup') label = '引用前序钢筋组';
        else if (kind === 'ref.rebarGroups') label = '引用多个钢筋组';
        else if (kind === 'ref.param') label = '引用前序参数';
        else if (kind === 'ref.point') label = '引用前序控制点';
        else label = kind;
      }
      refSummary.push({ kind, label });
    } else {
      const directGeomPorts: Array<{ port: string; title: string }> = [];
      if (kind === 'seg.straight' && props.mode === 'hit') {
        directGeomPorts.push({ port: 'geometry', title: '直线段（撞停）' });
      } else if (kind === 'seg.tangentBend') {
        directGeomPorts.push({ port: 'geometry', title: '贴靠弯弧段' });
      } else if (kind === 'geom.rayFirstHit') {
        directGeomPorts.push({ port: 'geometry', title: '沿向量投影' });
      } else if (kind === 'geom.clearanceTarget') {
        directGeomPorts.push({ port: 'geometry', title: '净距目标' });
      } else if (kind === 'geom.intersect') {
        directGeomPorts.push({ port: 'a', title: '求交 · 几何 A' });
        directGeomPorts.push({ port: 'b', title: '求交 · 几何 B' });
      }
      for (const gp of directGeomPorts) {
        if (!hasIncoming(String(n.id ?? ''), gp.port)) {
          const hintArr = Array.isArray(props?.directTargetLabels?.[gp.port])
            ? props.directTargetLabels[gp.port].map((s: unknown) => String(s).trim()).filter(Boolean)
            : [];
          const hint = hintArr.length ? `（${hintArr.join('、')}）` : '';
          refSummary.push({
            kind: 'direct.geometry',
            label: `图选目标：${gp.title}${hint}`,
          });
        }
      }
    }
  }

  return { exposedParams, refSummary };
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

function inferTemplateDiameter(data: any): number {
  const explicit = Number(data?.diameter);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const nodes = Array.isArray(data?.graph?.nodes) ? data.graph.nodes : [];
  for (const n of nodes) {
    const d = Number(n?.data?.values?.diameter);
    if (Number.isFinite(d) && d > 0) return d;
  }
  return 16;
}

function buildMetaFromRecord(id: string, data: any) {
  const { exposedParams, refSummary } = extractMetaFields(data.graph);
  return {
    id,
    name: String(data.name ?? '未命名大样'),
    color: typeof data.color === 'string' ? data.color : undefined,
    diameter: inferTemplateDiameter(data),
    group: typeof data.group === 'string' ? data.group.trim() : '',
    description: typeof data.description === 'string' ? data.description : '',
    nodeCount: Array.isArray(data.graph?.nodes) ? data.graph.nodes.length : 0,
    order: Number.isFinite(Number(data.order)) ? Number(data.order) : 0,
    exposedParams,
    refSummary,
    preview: data.preview && typeof data.preview === 'object' ? data.preview : undefined,
    createdAt: String(data.createdAt ?? ''),
    updatedAt: String(data.updatedAt ?? data.createdAt ?? ''),
  };
}

function listTemplates() {
  ensureTemplateDir();
  const list: Array<Record<string, unknown>> = [];
  for (const file of fs.readdirSync(TEMPLATE_DIR)) {
    if (!file.endsWith('.json') || file.startsWith('_')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, file), 'utf8'));
      const id = String(data.id ?? file.replace(/\.json$/, ''));
      list.push(buildMetaFromRecord(id, data));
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

    if (req.method === 'GET' && parts.length === 1 && parts[0] === 'groups') {
      sendJson(res, 200, { groups: getGroups() });
      return;
    }

    if (req.method === 'PUT' && parts.length === 1 && parts[0] === 'groups') {
      const parsed = JSON.parse(await readBody(req));
      const rawGroups = Array.isArray(parsed?.groups)
        ? parsed.groups.map((g: unknown) => String(g ?? '').trim()).filter(Boolean)
        : readMetaGroups();
      writeMetaGroups(rawGroups);

      const rename = parsed?.rename;
      const deleteGroup = typeof parsed?.deleteGroup === 'string' ? parsed.deleteGroup.trim() : '';

      if (rename && typeof rename.from === 'string' && typeof rename.to === 'string') {
        const from = rename.from.trim();
        const to = rename.to.trim();
        if (from && to && from !== to) {
          for (const file of fs.readdirSync(TEMPLATE_DIR)) {
            if (!file.endsWith('.json') || file.startsWith('_')) continue;
            const targetFile = path.join(TEMPLATE_DIR, file);
            try {
              const data = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
              if (String(data.group ?? '').trim() === from) {
                data.group = to;
                data.updatedAt = new Date().toISOString();
                fs.writeFileSync(targetFile, JSON.stringify(data, null, 2), 'utf8');
              }
            } catch {
              // ignore corrupted file
            }
          }
        }
      }

      if (deleteGroup) {
        for (const file of fs.readdirSync(TEMPLATE_DIR)) {
          if (!file.endsWith('.json') || file.startsWith('_')) continue;
          const targetFile = path.join(TEMPLATE_DIR, file);
          try {
            const data = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
            if (String(data.group ?? '').trim() === deleteGroup) {
              data.group = '';
              data.updatedAt = new Date().toISOString();
              fs.writeFileSync(targetFile, JSON.stringify(data, null, 2), 'utf8');
            }
          } catch {
            // ignore corrupted file
          }
        }
      }

      sendJson(res, 200, { groups: getGroups() });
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
        sendJson(res, 400, { error: '大样数据不完整' });
        return;
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      const name = String(parsed.name ?? '').trim() || '未命名大样';
      const group = typeof parsed.group === 'string' ? parsed.group.trim() : '';
      const description = typeof parsed.description === 'string' ? parsed.description : '';
      const nextOrder =
        listTemplates().reduce((max, item) => Math.max(max, Number(item.order ?? 0)), -1) + 1;
      const record: Record<string, unknown> = {
        version: 1,
        kind: 'rebar-group',
        id,
        name,
        color: typeof parsed.color === 'string' ? parsed.color : undefined,
        diameter: inferTemplateDiameter(parsed),
        group,
        description,
        graph: parsed.graph,
        order: nextOrder,
        createdAt: now,
        updatedAt: now,
      };
      if (parsed.preview && typeof parsed.preview === 'object') {
        record.preview = parsed.preview;
      }
      fs.writeFileSync(
        path.join(TEMPLATE_DIR, `${id}.json`),
        JSON.stringify(record, null, 2),
        'utf8',
      );
      sendJson(res, 200, buildMetaFromRecord(id, record));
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
        sendJson(res, 404, { error: '大样不存在' });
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
        sendJson(res, 404, { error: '大样不存在' });
        return;
      }
      const body = JSON.parse(await readBody(req));
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if ('name' in body) {
        const name = String(body.name ?? '').trim();
        if (!name) {
          sendJson(res, 400, { error: '大样名称不能为空' });
          return;
        }
        data.name = name;
      }
      if ('color' in body) {
        if (typeof body.color === 'string') data.color = body.color;
        else if (body.color === null) delete data.color;
      }
      if ('diameter' in body) {
        const d = Number(body.diameter);
        if (Number.isFinite(d) && d > 0) data.diameter = d;
      }
      if ('group' in body) {
        data.group = typeof body.group === 'string' ? body.group.trim() : '';
      }
      if ('description' in body) {
        data.description = typeof body.description === 'string' ? body.description : '';
      }
      if ('graph' in body) {
        if (
          !body.graph ||
          !Array.isArray(body.graph.nodes) ||
          !Array.isArray(body.graph.edges)
        ) {
          sendJson(res, 400, { error: '节点图数据不完整' });
          return;
        }
        data.graph = body.graph;
      }
      if ('preview' in body) {
        if (body.preview && typeof body.preview === 'object') data.preview = body.preview;
        else if (body.preview === null) delete data.preview;
      }
      data.updatedAt = new Date().toISOString();
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
      sendJson(res, 200, buildMetaFromRecord(id, data));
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
