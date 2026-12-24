/**
 * 英文文案：ComposerControls.tsx（key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- 思考强度档位（EFFORT_LABEL / EFFORT_DESC）----
  '低': 'Low',
  '中': 'Medium',
  '高': 'High',
  '极高': 'Extra high',
  '最高': 'Max',
  '最快，思考最少': 'Fastest, least thinking',
  '平衡': 'Balanced',
  '默认，较深思考': 'Default, deeper thinking',
  '深度思考': 'Deep thinking',
  '最深度思考': 'Deepest thinking',

  // ---- 模型来源（SOURCE_LABEL）----
  'settings.json 的 modelPicker': 'modelPicker in settings.json',
  'settings.json 的 env': 'env in settings.json',
  '当前默认': 'Current default',

  // ---- 权限模式（PERM_LABEL / PERM_SHORT）----
  '默认（逐次询问）': 'Default (ask each time)',
  '自动接受编辑': 'Accept edits',
  '计划模式': 'Plan mode',
  '自动（分类器判定）': 'Auto (classifier decides)',
  '不询问（拒绝未授权）': "Don't ask (deny unauthorized)",
  '跳过全部权限': 'Bypass all permissions',
  '默认': 'Default',
  '自动': 'Auto',
  '不询问': "Don't ask",
  '跳过权限': 'Bypass permissions',

  // ---- 模型 + 思考强度芯片与面板 ----
  '（未设置模型）': '(no model set)',
  '{model} · 推理等级：{level}（{desc}）': '{model} · Thinking effort: {level} ({desc})',
  '模型：{model}。推理等级：{level}': 'Model: {model}. Thinking effort: {level}',
  '推理等级：{desc}': 'Thinking effort: {desc}',
  '模型与推理等级': 'Model and thinking effort',
  '筛选模型': 'Filter models',
  '清空筛选': 'Clear filter',
  '没有匹配的模型': 'No matching models',
  '思考强度': 'Thinking effort',

  // ---- 权限芯片与菜单 ----
  '权限模式：{mode}': 'Permission mode: {mode}',
  '权限模式': 'Permission mode',

  // ---- 状态行 ----
  '上下文 {percent}% · {used} / {total} tokens': 'Context {percent}% · {used} / {total} tokens',
  '上下文 {used} tokens': 'Context {used} tokens',
  '上下文 —': 'Context —',
  '生成速度 {approx}{rate} tokens/s': 'Generation speed {approx}{rate} tokens/s',
  '生成中…': 'Generating…',
  '生成速度 —': 'Generation speed —',
  '思考中 ≈ {tokens} tokens': 'Thinking ≈ {tokens} tokens',
  '本轮 {cost}': 'This turn {cost}',
  '上下文已用 {percent}%，共 {total} tokens': 'Context used {percent}%, {total} tokens total',
  '未知': 'Unknown',
  '{text}（点击查看用量详情）': '{text} (click for usage details)',

  // ---- 用量详情弹层 ----
  '上下文与用量': 'Context and usage',
  '上下文窗口': 'Context window',
  '还没有用量数据': 'No usage data yet',
  '上下文用量': 'Context usage',
  '{percent}% · 剩余 {remaining}': '{percent}% · {remaining} left',
  '输入': 'Input',
  '输出': 'Output',
  '缓存读取': 'Cache read',
  '缓存写入': 'Cache write',
  '生成速度': 'Generation speed',
  '本轮耗时': 'Turn duration',
  '轮次 / 费用': 'Turns / cost',
  '{turns} 轮 · {cost}': '{turns} turns · {cost}',

  // ---- 状态行浮层：统计范围三档（最近请求 / 本轮 / 全会话） ----
  '统计范围': 'Scope',
  '最近请求': 'Latest request',
  '本轮': 'This turn',
  '全会话': 'Whole session',
  '输入（含缓存）': 'Input (incl. cache)',
  '请求次数': 'Requests',
  '上下文占用': 'Context occupancy',
  '耗时': 'Duration',
  '该范围还没有用量数据': 'No usage data for this scope yet'
}
