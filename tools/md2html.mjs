import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';

const [, , src, dst, title] = process.argv;
let md = fs.readFileSync(src, 'utf8');

// 1) collect headings (h2/h3) for TOC + anchors
const toc = [];
let html = marked.parse(md, { gfm: true, breaks: false });

let n = 0;
html = html.replace(/<h([23])>(.*?)<\/h\1>/gs, (_, lvl, inner) => {
  const text = inner.replace(/<[^>]+>/g, '');
  const id = 'h' + (++n);
  toc.push({ lvl: Number(lvl), id, text });
  return `<h${lvl} id="${id}">${inner}<a class="anchor" href="#${id}" aria-hidden="true">#</a></h${lvl}>`;
});

const tocHtml = toc
  .map((t) => `<a class="toc-${t.lvl}" href="#${t.id}">${t.text}</a>`)
  .join('\n');

const css = `
:root{
  --bg:#ffffff; --fg:#1f2328; --muted:#57606a; --line:#d8dee4; --soft:#f6f8fa;
  --accent:#b3541e; --accent-soft:#fff4ec; --code-bg:#f6f8fa; --code-fg:#24292f;
  --warn:#9a6700; --warn-soft:#fff8e5;
}
@media (prefers-color-scheme: dark){
  :root{ --bg:#0d1117; --fg:#e6edf3; --muted:#8b949e; --line:#30363d; --soft:#161b22;
    --accent:#ff9b63; --accent-soft:#2a1a12; --code-bg:#161b22; --code-fg:#e6edf3;
    --warn:#e3b341; --warn-soft:#2a2113; }
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);
  font:15px/1.75 -apple-system,"Segoe UI",system-ui,"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;}
.wrap{display:grid;grid-template-columns:1fr;gap:28px;max-width:1500px;margin:0 auto;padding:28px 20px 80px}
@media(min-width:1180px){ .wrap{grid-template-columns:280px minmax(0,1fr);} .toc{position:sticky;top:24px;align-self:start} }
header.doc{border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:6px}
header.doc .kicker{color:var(--accent);font-weight:700;letter-spacing:.08em;font-size:12px;text-transform:uppercase}
main{min-width:0}
nav.toc{font-size:13.5px;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:12px 10px;max-height:calc(100vh - 60px);overflow:auto}
nav.toc .toc-title{font-weight:700;font-size:12px;letter-spacing:.06em;color:var(--muted);padding:2px 8px 8px;text-transform:uppercase}
nav.toc a{display:block;text-decoration:none;color:var(--fg);border-radius:6px;padding:3px 8px}
nav.toc a:hover{background:var(--accent-soft);color:var(--accent)}
nav.toc a.toc-3{font-size:12.5px;color:var(--muted);padding-left:20px}
h1{font-size:27px;line-height:1.35;margin:14px 0 10px}
h2{font-size:20px;margin:36px 0 12px;padding-top:14px;border-top:1px solid var(--line)}
h3{font-size:16.5px;margin:24px 0 8px;color:var(--accent)}
h4{font-size:15px;margin:18px 0 6px}
h2 a.anchor,h3 a.anchor,h4 a.anchor{opacity:0;margin-left:8px;text-decoration:none;color:var(--muted);font-weight:400}
h2:hover a.anchor,h3:hover a.anchor,h4:hover a.anchor{opacity:1}
p{margin:10px 0}
ul,ol{margin:10px 0;padding-left:24px}
li{margin:5px 0}
a{color:var(--accent)}
blockquote{margin:14px 0;padding:10px 16px;background:var(--soft);border-left:3px solid var(--accent);border-radius:0 8px 8px 0;color:var(--fg)}
blockquote p{margin:6px 0}
code{font-family:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,"Liberation Mono",monospace;font-size:12.8px;
  background:var(--code-bg);color:var(--code-fg);padding:.15em .38em;border-radius:5px;border:1px solid var(--line)}
pre{background:var(--code-bg);border:1px solid var(--line);border-radius:10px;padding:14px 16px;overflow-x:auto;margin:14px 0}
pre code{background:none;border:0;padding:0;font-size:12.2px;line-height:1.55;white-space:pre}
table{border-collapse:collapse;width:100%;margin:14px 0;font-size:13.4px;display:block;overflow-x:auto}
th,td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
th{background:var(--soft);font-weight:700;white-space:nowrap}
tbody tr:nth-child(even){background:color-mix(in srgb,var(--soft) 55%,transparent)}
hr{border:0;border-top:1px solid var(--line);margin:30px 0}
strong{font-weight:700}
footer{margin-top:40px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}
@media print{
  body{font-size:11pt;background:#fff;color:#000}
  .wrap{display:block;padding:0;max-width:none}
  nav.toc{display:none}
  h2{page-break-after:avoid;break-after:avoid}
  table,pre,blockquote{page-break-inside:avoid;break-inside:avoid}
  a{color:#000;text-decoration:underline}
  code{border-color:#bbb}
}
`;

const out = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title || 'Claude Code Desktop 可行性评估与规划'}</title>
<style>${css}</style>
</head>
<body>
<div class="wrap">
<nav class="toc" aria-label="目录">
<div class="toc-title">目录</div>
${tocHtml}
</nav>
<main>
${html}
<footer>本文件由 <code>docs/PLAN.md</code> 生成（marked + 内置样式），请修改 Markdown 源文件后重新生成。</footer>
</main>
</div>
</body>
</html>
`;

fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.writeFileSync(dst, out, 'utf8');
console.log('OK', dst, out.length, 'bytes,', toc.length, 'headings');
