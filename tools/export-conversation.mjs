#!/usr/bin/env node
/**
 * 把 PI-Desktop 的会话原始记录导出为 Markdown 对话录。
 *
 * 用法：
 *   node tools/export-conversation.mjs                # 取最新会话
 *   node tools/export-conversation.mjs <sessionId|path.jsonl>
 *   node tools/export-conversation.mjs --out docs/CONVERSATION.md
 *
 * 约定：
 *   - 用户与助手的正文（text block）原样导出；助手内部思考（thinking）不导出。
 *   - 工具调用以折叠块附在所属轮次，参数/结果截断到 ARG_MAX / RES_MAX 字符。
 *   - 系统提示词（role: system）不导出。
 *   - 零依赖，纯 Node ESM（Node >= 18）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ARG_MAX = 220;
const RES_MAX = 320;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const sessionsDir = path.join(os.homedir(), '.pi-desktop', 'sessions');

let sessionArg = null;
let outPath = path.join(repoRoot, 'docs', 'CONVERSATION.md');
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out' && argv[i + 1]) outPath = path.resolve(argv[++i]);
  else if (!argv[i].startsWith('--')) sessionArg = argv[i];
}

function pickSession() {
  if (sessionArg) {
    if (fs.existsSync(sessionArg)) return path.resolve(sessionArg);
    const p = path.join(sessionsDir, sessionArg.endsWith('.jsonl') ? sessionArg : sessionArg + '.jsonl');
    if (fs.existsSync(p)) return p;
    throw new Error(`找不到会话：${sessionArg}`);
  }
  const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.jsonl'))
    .map((f) => path.join(sessionsDir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!files.length) throw new Error(`没有会话文件：${sessionsDir}`);
  return files[0];
}

const oneLine = (v, max) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '');
  const flat = String(s).replace(/\s+/g, ' ').trim();
  const clipped = flat.length > max ? flat.slice(0, max) + '…' : flat;
  return clipped.replace(/`/g, 'ˋ'); // 避免打断行内代码
};

function toolResultText(block) {
  if (!block) return '';
  if (typeof block.result === 'string') return block.result;
  const content = block.result?.content;
  if (Array.isArray(content)) return content.map((c) => c.text ?? c.data ?? '').join(' ');
  if (typeof content === 'string') return content;
  return JSON.stringify(block.result ?? '');
}

function fmtDate(d) {
  const t = new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`;
}

const file = pickSession();
const raw = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
const entries = raw.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const header = entries.find((e) => e.type === 'session') || {};
const messages = entries.filter((e) => e.type === 'message');

const turns = [];
let current = null;
let pendingTools = [];

const pushTools = () => {
  if (current && pendingTools.length) { current.parts.push({ kind: 'tools', items: pendingTools }); pendingTools = []; }
};

for (const m of messages) {
  if (m.role === 'system') continue;
  if (m.role === 'user') {
    pushTools();
    const text = (m.blocks || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n').trim();
    if (!text) continue;
    current = { user: text, at: m.createdAt, parts: [] };
    turns.push(current);
    continue;
  }
  if (m.role === 'assistant') {
    if (!current) continue;
    const text = (m.blocks || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n').trim();
    if (text) { pushTools(); current.parts.push({ kind: 'text', text, at: m.createdAt }); }
    continue;
  }
  if (m.role === 'tool') {
    for (const b of m.blocks || []) {
      if (b.type !== 'tool_call') continue;
      pendingTools.push({
        name: b.name || m.toolName || 'tool',
        args: b.args ?? {},
        error: Boolean(b.isError ?? m.isError),
        ms: b.durationMs ?? null,
        result: toolResultText(b),
      });
    }
  }
}
pushTools();

const toolCount = turns.reduce((n, t) => n + t.parts.reduce((k, p) => k + (p.kind === 'tools' ? p.items.length : 0), 0), 0);
const now = new Date();

let md = '';
md += '# CC Desktop 项目会话记录（PI-Desktop 会话导出）\n\n';
md += `> 会话 ID：\`${header.sessionId ?? '(unknown)'}\`　开始：${header.createdAt ? fmtDate(header.createdAt) : '?'}　导出：${fmtDate(now)}\n`;
md += `> 轮次：${turns.length}（用户消息）　工具调用：${toolCount}\n`;
md += `> 来源：\`${file.replace(os.homedir(), '%USERPROFILE%')}\`（PI-Desktop 会话存储）\n`;
md += '> 导出规则：用户/助手正文为原文；助手内部思考（thinking）与系统提示词不导出；工具调用以折叠块附在所属轮次，参数与结果做了截断。\n';
md += '> 重新导出：`node tools/export-conversation.mjs`（默认取最新会话；支持传 sessionId 或 jsonl 路径）。\n\n';
md += '---\n';

turns.forEach((t, i) => {
  md += `\n## 第 ${i + 1} 轮\n\n`;
  md += `### 👤 用户\n\n${t.user}\n`;
  for (const p of t.parts) {
    if (p.kind === 'text') md += `\n### 🤖 助手\n\n${p.text}\n`;
    else {
      md += `\n<details>\n<summary>工具调用（${p.items.length}）</summary>\n\n`;
      p.items.forEach((it, k) => {
        const meta = [it.ms != null ? `${it.ms} ms` : null, it.error ? '**失败**' : null].filter(Boolean).join(' · ');
        md += `${k + 1}. \`${it.name}\`${meta ? ' · ' + meta : ''} — 参数 \`${oneLine(it.args, ARG_MAX)}\``;
        const r = it.result ? ` → 结果「${oneLine(it.result, RES_MAX)}」` : '';
        md += `${r}\n`;
      });
      md += '\n</details>\n';
    }
  }
  md += '\n---\n';
});

md += `\n> 本文档由 \`tools/export-conversation.mjs\` 从 PI-Desktop 会话记录生成（${fmtDate(now)}）。若需包含最新一轮，重新运行该脚本即可。\n`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, md, 'utf8');
console.log(`导出完成: ${outPath}`);
console.log(`轮次 ${turns.length}，工具调用 ${toolCount}，${md.length} 字符`);
