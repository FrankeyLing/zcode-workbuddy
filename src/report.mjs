// Keep only the fields the local report actually consumes.
export function report({ models = [], usage = [], source, generatedAt }) {
  const data = JSON.stringify({
    generatedAt,
    source: source === 'workbuddy-cn' ? 'WorkBuddy 中国区' : 'WorkBuddy',
    models: models.map(({ id, name, contextWindow, maxTokens, images, levels, badge }) => ({
      id,
      name,
      contextWindow,
      maxTokens,
      images,
      levels,
      badge,
    })),
    usage: usage.map(({ at, model, ok, tools, prompt, completion }) => ({
      at,
      model,
      ok,
      tools,
      prompt,
      completion,
    })),
  })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>ZCode · WorkBuddy</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:light;--page:#f5f7f8;--paper:white;--ink:#192d3a;--muted:#546876;--line:#dce4e8;--accent:#086552;--tint:#e6f5ef;--sub:#f7f9fa}
body{margin:0;background:var(--page);color:var(--ink);font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1180px;margin:auto;padding:38px 28px 60px}
header,.row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px}
h1,h2,p{margin:0}h1{font-size:29px;letter-spacing:-.6px}h2{font-size:19px}
header{border-bottom:1px solid var(--line);padding-bottom:20px}
.sub,small{color:var(--muted);font-size:13px}
.row{margin:28px 0 14px}
.range{display:flex;gap:3px;border:1px solid var(--line);background:var(--paper);border-radius:10px;padding:4px}
input,button{font:inherit;background:var(--paper);color:var(--ink)}
button{border:0;border-radius:6px;padding:4px 14px;cursor:pointer}
button:hover{background:var(--sub)}button[aria-pressed=true]{background:var(--accent);color:var(--paper)}
input{padding:8px 13px;width:min(100%,300px);border-radius:9px;border:1px solid var(--line)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:0 0 14px}
.card,.table{background:var(--paper);border:1px solid var(--line);border-radius:13px}
.card{padding:16px 20px;min-width:0}
.number{font-size:clamp(20px,2.3vw,29px);font-weight:650;line-height:1.4;margin:5px 0;overflow-wrap:anywhere}
.table{overflow:auto}
table{width:100%;border-collapse:collapse;text-align:right;white-space:nowrap}
th,td{padding:12px 17px}th{background:var(--sub);font-weight:500;color:var(--muted);font-size:13px}
td{border-top:1px solid var(--line)}
th:first-child,td:first-child{text-align:left}td:first-child{font-weight:600}
small{display:block;font-weight:400}
td.empty{text-align:center;padding:34px;color:var(--muted);font-weight:400}
tbody tr:hover{background:var(--sub)}
.tag{background:var(--tint);color:var(--accent);font-weight:500;font-size:13px;display:inline-block;border-radius:6px;padding:2px 8px}
.caption{margin-top:9px}
#count{font-weight:400;margin-left:10px}
@media(max-width:780px){main{padding:22px 15px 40px}.summary{grid-template-columns:repeat(2,1fr);gap:8px}.card{padding:12px}.row{margin-top:22px}button{padding:5px 11px}th,td{padding:10px 13px}}
@media(prefers-color-scheme:dark){:root{--page:#111a20;--paper:#19252c;--ink:#eef4f6;--muted:#abc0ce;--line:#30434e;--accent:#78dec0;--tint:#193e34;--sub:#202f38}}
</style>
</head>
<body><main>
<header><h1>ZCode · WorkBuddy</h1><p class="sub" id="time"></p></header>
<noscript>请在浏览器中启用脚本以查看本地报表。</noscript>
<section aria-labelledby="statsTitle">
<div class="row"><h2 id="statsTitle">本机调用记录</h2>
<div class="range" role="group" aria-label="统计范围">
<button data-days="1" aria-pressed="true">今日</button><button data-days="7" aria-pressed="false">近 7 日</button>
<button data-days="30" aria-pressed="false">近 30 日</button><button data-days="0" aria-pressed="false">全部</button>
</div></div>
<div class="summary" id="summary" aria-live="polite"></div>
<div class="table"><table aria-label="各模型调用记录"><thead><tr><th>模型</th><th>调用次数</th><th>失败次数</th><th>工具调用次数</th><th>输入 token</th><th>输出 token</th><th>合计 token</th></tr></thead><tbody id="stats"></tbody></table></div>
<p class="sub caption" id="note"></p>
</section>
<section aria-labelledby="catalogTitle">
<div class="row"><h2 id="catalogTitle">模型目录<span id="count" class="sub" aria-live="polite"></span></h2>
<input id="search" type="search" placeholder="搜索模型名称、编号或活动" aria-label="搜索模型名称、编号或活动"></div>
<p class="sub">活动和倍率来自最近一次获取的模型目录。运行 WorkBuddy.cmd 并选择第 3 项，就可以刷新目录并同步到 ZCode。</p>
<div class="table"><table aria-label="模型功能和倍率"><thead><tr><th>模型</th><th>上下文窗口（token）</th><th>最大输出（token）</th><th>图片输入</th><th>思考档位</th><th>倍率与活动</th></tr></thead><tbody id="catalog"></tbody></table></div>
</section>
</main>
<script type="application/json" id="data">${data}</script>
<script>
'use strict'
const get = id => document.getElementById(id)
const {models, usage, generatedAt, source} = JSON.parse(get('data').textContent)
const asOf = new Date(generatedAt)
const num = new Intl.NumberFormat('zh-CN')
const valid = x => Number.isSafeInteger(x) && x >= 0
const fmt = n => valid(n) ? num.format(n) : '—'
const element = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  return el
}
const cell = (tr, value) => {
  const td = element('td', value)
  tr.append(td)
  return td
}
const blank = (tbody, columns, label) => {
  const tr = element('tr')
  const td = cell(tr, label)
  td.colSpan = columns
  td.className = 'empty'
  tbody.append(tr)
}
get('time').textContent = source + '　·　生成于 ' + asOf.toLocaleString('zh-CN', {hour12:false})
function bucket() {
  return {calls:0, failed:0, tools:0, prompt:null, completion:null, complete:0}
}
function add(group, row) {
  group.calls++
  if (row.ok === false) group.failed++
  if (valid(row.tools)) group.tools += row.tools
  for (const field of ['prompt','completion']) {
    if (valid(row[field])) group[field] = (group[field] ?? 0) + row[field]
  }
  if (valid(row.prompt) && valid(row.completion)) group.complete++
}
const sum = g => g.prompt == null && g.completion == null ? null : (g.prompt ?? 0) + (g.completion ?? 0)
const range = document.querySelectorAll('button[data-days]')
function show(days) {
  for (const button of range) button.setAttribute('aria-pressed', String(+button.dataset.days === days))
  const first = new Date(asOf)
  first.setHours(0,0,0,0)
  first.setDate(first.getDate() - days + 1)
  const all = bucket()
  const grouped = new Map()
  for (const row of usage) {
    const at = Date.parse(row.at)
    if (!Number.isFinite(at) || at > asOf || (days && at < first)) continue
    const key = row.model || '未记录模型'
    if (!grouped.has(key)) grouped.set(key, bucket())
    add(grouped.get(key), row)
    add(all, row)
  }
  const summary = get('summary')
  summary.replaceChildren()
  for (const [label,value] of [['调用次数', all.calls],['输入 token', all.prompt],['输出 token', all.completion],['合计 token', sum(all)]]) {
    const card = element('div', null, 'card')
    card.append(element('div',label,'sub'),element('div',fmt(value),'number'))
    summary.append(card)
  }
  const tbody = get('stats')
  tbody.replaceChildren()
  for (const [model,g] of Array.from(grouped).sort((a,b) => b[1].calls - a[1].calls)) {
    const tr = element('tr')
    cell(tr, model)
    for (const n of [g.calls,g.failed,g.tools,g.prompt,g.completion,sum(g)]) cell(tr,fmt(n))
    tbody.append(tr)
  }
  if (!grouped.size) blank(tbody,7,'所选时段没有调用记录。')
  get('note').textContent = '报表按本地日期汇总本机服务收到的请求。一次对话可能调用多次模型，页面按上游返回的用量统计 token。' +
    (all.calls > all.complete ? '其中 ' + fmt(all.calls-all.complete) + ' 次调用缺少部分或全部用量，合计只包含已上报的 token。' : '')
}
for (const button of range) button.addEventListener('click', () => show(+button.dataset.days))
const effortNames = new Map(Object.entries({off:'关闭',none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最高',auto:'自动'}))
function catalog() {
  const query = get('search').value.trim().toLowerCase()
  const tbody = get('catalog')
  tbody.replaceChildren()
  let count = 0
  for (const m of models) {
    const levels = (m.levels || []).map(k => effortNames.get(k) || k).join('、')
    const images = m.images === true ? '支持' : m.images === false ? '不支持' : '—'
    if (![m.id,m.name,m.badge,levels,images].join(' ').toLowerCase().includes(query)) continue
    const tr = element('tr')
    const name = String(m.name || m.id)
    const factor = name.match(/(?:^|\\s|·)([x×]\\s*\\d+(?:\\.\\d+)?)(?=\\s|$|·)/i)?.[1]
    const title = factor ? name.replace(factor,'').replace(/[ ·]+$/,'').trim() : name
    const label = cell(tr, title || m.id)
    if (title && title !== m.id) label.append(element('small',m.id))
    for (const value of [fmt(m.contextWindow),fmt(m.maxTokens),images,levels || '—']) cell(tr,value)
    const badge = [factor && !String(m.badge || '').includes(factor) ? factor : '',m.badge].filter(Boolean).join(' · ')
    const activity = cell(tr, badge ? '' : '—')
    if (badge) activity.append(element('span',badge,'tag'))
    tbody.append(tr)
    count++
  }
  get('count').textContent = query ? '匹配 ' + fmt(count) + ' 个，共 ' + fmt(models.length) + ' 个' : '共 ' + fmt(count) + ' 个'
  if (!count) blank(tbody,6,query ? '没有匹配的模型。' : '本次未获取到模型目录。')
}
get('search').addEventListener('input', catalog)
show(1)
catalog()
</script>
</body></html>`
}
