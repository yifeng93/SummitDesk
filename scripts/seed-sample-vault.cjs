const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { createWikiContractCore } = require('../src/wiki-contract-core.js');
const { createWikiApprovalCore } = require('../src/wiki-approval-core.js');
const { installToVault } = require('./install-to-vault.cjs');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeValidPng(width = 64, height = 40, rgba = [48, 118, 224, 255]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 4;
      raw[p] = rgba[0];
      raw[p + 1] = rgba[1];
      raw[p + 2] = rgba[2];
      raw[p + 3] = rgba[3];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeValidJpeg() {
  const b64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  return Buffer.from(b64, 'base64');
}

function makeValidPdf(titleLine = 'SummitDesk Sample PDF') {
  const safeAscii = String(titleLine).replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '') || 'SummitDesk Sample PDF';
  const streamContent = `BT\n/F1 16 Tf\n50 740 Td\n(${safeAscii}) Tj\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, 'latin1');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'latin1');
}

function parseSimpleYamlScalar(raw) {
  const s = raw.trim();
  if (!s) return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === '[]') return [];
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try { return s.startsWith('"') ? JSON.parse(s) : s.slice(1, -1); } catch { return s.slice(1, -1); }
  }
  return s;
}

function parseMarkdownMeta(text) {
  const frontmatter = {};
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (m) {
    let curArrayKey = '';
    for (const line of m[1].split(/\r?\n/)) {
      const itemMatch = /^\s*-\s+(.*)$/.exec(line);
      if (itemMatch && curArrayKey) {
        if (!Array.isArray(frontmatter[curArrayKey])) frontmatter[curArrayKey] = [];
        frontmatter[curArrayKey].push(parseSimpleYamlScalar(itemMatch[1]));
        continue;
      }
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (!kv) {
        curArrayKey = '';
        continue;
      }
      const key = kv[1];
      const val = kv[2];
      if (!val.trim()) {
        frontmatter[key] = [];
        curArrayKey = key;
      } else {
        frontmatter[key] = parseSimpleYamlScalar(val);
        curArrayKey = '';
      }
    }
  }
  const links = [];
  const linkRe = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  let lm;
  while ((lm = linkRe.exec(text)) !== null) {
    links.push({ link: lm[1].trim() });
  }
  return { frontmatter, links };
}

function scanVaultFilesForIndex(baseDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const ext = path.extname(entry.name).replace(/^\./, '').toLowerCase();
        const basename = ext ? entry.name.slice(0, -(ext.length + 1)) : entry.name;
        const st = fs.statSync(full);
        let frontmatter = {};
        let links = [];
        if (ext === 'md') {
          const parsed = parseMarkdownMeta(fs.readFileSync(full, 'utf8'));
          frontmatter = parsed.frontmatter;
          links = parsed.links;
        }
        out.push({
          path: rel,
          name: entry.name,
          basename,
          extension: ext,
          stat: { mtime: Math.floor(st.mtimeMs) },
          frontmatter,
          links
        });
      }
    }
  };
  walk(baseDir);
  return out;
}

function writeOut(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function seedSampleVault({
  targetDir,
  installPlugin = false,
  sourceDir = path.resolve(__dirname, '..'),
  force = false
} = {}) {
  if (!targetDir) throw new Error('Missing targetDir');
  const resolved = path.resolve(targetDir);
  if (fs.existsSync(resolved) && fs.readdirSync(resolved).length > 0 && !force) {
    throw new Error(`Target directory is not empty: ${resolved} (pass --force to overwrite)`);
  }
  if (force && fs.existsSync(resolved)) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
  fs.mkdirSync(resolved, { recursive: true });

  const contract = createWikiContractCore();
  const approval = createWikiApprovalCore();

  // 1. Model-agnostic entrypoints & system directories
  for (const dir of ['_wiki', '_收件箱', '_待审批', '_原始归档', '工作日志', '可复用资产']) {
    fs.mkdirSync(path.join(resolved, dir), { recursive: true });
  }
  writeOut(resolved, '_wiki/CONVENTIONS.md', contract.buildConventionsMarkdown());
  writeOut(resolved, '_wiki/LOCAL_RULES.md', contract.buildLocalRulesMarkdown());
  writeOut(resolved, '_wiki/log.md', contract.buildInitialLogMarkdown());
  writeOut(resolved, 'AGENTS.md', contract.buildAgentsMd());
  writeOut(resolved, 'CLAUDE.md', contract.buildClaudeMd());
  writeOut(resolved, 'GEMINI.md', contract.buildGeminiMd());
  writeOut(resolved, '工作日志/2026-12-02.md', `---
type: log
department: "通用"
project: "日常工作"
validity: current
summary: "SummitDesk LLM Wiki 2.0 样本库初始化完成"
updated: "2026-12-02"
---

# 2026-12-02 工作日志

- 完成社群、后勤、IT 三部门三类项目（长期主题 / 活动交付 / 可复用模块）样本梳理。
`);

  // 2. Department 1: 社群 (direction + initiative + asset)
  writeOut(resolved, '社群/社群整体发展与思考/社群整体发展与思考.md', `---
type: project_overview
project_kind: direction
department: "社群"
project: "社群整体发展与思考"
status: 进行中
pinned: true
summary: "沉淀社群全年战略、会员增长飞轮与长线产品定位"
progress: "确定年度『高频小沙龙 + 助教成长体系』双轮驱动方向"
next_step: "结合春季沙龙学员反馈校准 Q1 会员权益模型"
updated: "2026-12-02"
---

# 社群整体发展与思考

## 核心命题与长期脉络

面向华东核心校友，从一次性线下聚会转向可复利增长与口碑转介绍飞轮。

## 核心知识页

- [[2026社群增长与留存飞轮思考]]
- [[会员分层与年费定位决策]]

## 项目附件

`);
  writeOut(resolved, '社群/社群整体发展与思考/2026社群增长与留存飞轮思考.md', `---
type: thought
department: "社群"
project: "社群整体发展与思考"
validity: current
summary: "通过高NPS小活动 + 助教机制驱动老带新与复训"
updated: "2026-12-02"
---

# 2026社群增长与留存飞轮思考

- 每次活动（如 [[社群/2026春季校友沙龙/2026春季校友沙龙|2026春季校友沙龙]]）必须沉淀活动模块真实评分。
- 把已验证高分模块固化到 [[社群/模块-破冰工作坊/模块-破冰工作坊|模块-破冰工作坊]]，供后续新活动直接复用。
`);
  writeOut(resolved, '社群/社群整体发展与思考/会员分层与年费定位决策.md', `---
type: decision
department: "社群"
project: "社群整体发展与思考"
validity: current
summary: "明确铜牌/银牌/金牌校友分层及助教积分激励政策"
updated: "2026-11-28"
---

# 会员分层与年费定位决策

- 参加 1 次线下沙龙记 20 分，担任破冰引导/助教记 50 分。
- 权益对照详见 [[会员权益对照表.pdf]]。
`);
  writeOut(resolved, '社群/社群整体发展与思考/附件/会员权益对照表.pdf', makeValidPdf('Member Tier Benefits Matrix 2026'));

  // 社群 - 具体活动项目 (initiative)
  const salonFeedbackMd = `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "记录春季校友沙龙现场学员反馈、NPS 与各模块效果"
updated: "2026-12-01"
---

# 学员反馈与评分

## 基础数据
- 到场人数：78 人（预报名 85 人）
- 整体 NPS：待现场问卷回收汇总

## 模块反馈摘录
- 待补充破冰工作坊环节实测效果并回写 [[模块-破冰工作坊]]。
`;

  writeOut(resolved, '社群/2026春季校友沙龙/2026春季校友沙龙.md', `---
type: project_overview
project_kind: initiative
department: "社群"
project: "2026春季校友沙龙"
status: 进行中
pinned: true
used_modules:
  - "[[模块-破冰工作坊]]"
  - "[[模块-线下签到与动线标准包]]"
summary: "面向80位校友的春季线下深度联结沙龙"
progress: "活动圆满结束，正在审批学员现场反馈与茶歇复盘"
next_step: "在审批中心确认学员反馈双联动提案，同步更新破冰模块历史记录"
updated: "2026-12-02"
---

# 2026春季校友沙龙

## 项目背景与目标

凝聚华东区历届核心校友，提升年度复训与转介绍率。

## 复用模块与关联资产

- [[模块-破冰工作坊]]
- [[模块-线下签到与动线标准包]]
- [[跨部门活动预算与复盘模板]]

## 关键数据与反馈沉淀

- [[学员反馈与评分]]
- [[预算与结算清单]]

## 核心知识页

- [[活动执行方案与流程]]
- [[学员反馈与评分]]
- [[预算与结算清单]]
- [[旧版议程_已替代]]

## 项目附件

- [[沙龙海报设计稿.png]]
- [[场地平面图.jpg]]
`);
  writeOut(resolved, '社群/2026春季校友沙龙/活动执行方案与流程.md', `---
type: topic
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "沙龙全天流程、破冰设计与嘉宾分享节奏"
updated: "2026-12-02"
---

# 活动执行方案与流程

- 开场破冰采用 [[模块-破冰工作坊]]；现场动线沿用 [[模块-线下签到与动线标准包]]。
- 场地平面布局见 [[场地平面图.jpg]]，对外宣传海报见 [[沙龙海报设计稿.png]]。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/预算与结算清单.md', `---
type: case
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "总预算 3.6 万元（场地 2.2 万 + 茶歇 0.9 万 + 物料 0.5 万）"
updated: "2026-12-01"
---

# 预算与结算清单

- 核算结构参照 [[跨部门活动预算与复盘模板]]。
- 餐饮供应商评级参见 [[供应商红黑榜]]。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/学员反馈与评分.md', salonFeedbackMd);
  writeOut(resolved, '社群/2026春季校友沙龙/旧版议程_已替代.md', `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: superseded
summary: "旧版半天制议程，已被 [[活动执行方案与流程]] 替代"
updated: "2026-11-20"
---

# 旧版议程（已替代）

> 本页面已被 [[活动执行方案与流程]] 替代，仅作历史保留。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png', makeValidPng(120, 80, [42, 98, 210, 255]));
  writeOut(resolved, '社群/2026春季校友沙龙/附件/场地平面图.jpg', makeValidJpeg());
  writeOut(resolved, '社群/2026春季校友沙龙/附件/未关联_现场布置清单.txt', '1. 签到台 1 张（配 2 个易拉宝）\n2. 投影仪 HDMI 线 + Type-C 转接头 2 套\n3. 姓名牌 90 份按桌号分组\n');

  // 社群 - 可复用模块 (asset)
  const icebreakerOverviewMd = `---
type: project_overview
project_kind: asset
department: "社群"
project: "模块-破冰工作坊"
status: 进行中
pinned: false
summary: "45分钟标准化三人深度破冰工作坊，可跨沙龙直接复用"
progress: "已历经两期大型活动验证，待入库春季校友沙龙最新评分"
next_step: "吸收春季沙龙超时经验，把小组分享限时写进主持计时脚本"
updated: "2026-11-25"
---

# 模块-破冰工作坊

## 模块定位与适用场景

适用于 40–100 人线下校友沙龙开场 45 分钟快速破冰与信任建立。

## 标准执行要点

1. 开场 5 分钟主理人定调（严禁念 PPT，直接抛 1 个真实困惑问题）。
2. 20 分钟三人轮流自我介绍（每人 6 分钟 + 倒计时铃声提示）。
3. 20 分钟大组提炼共创关键词。

## 历次活动应用记录表

| 活动 | 日期 | 规模 | 反馈与效果 | 翻车点与改进 |
| --- | --- | --- | --- | --- |
| 2025秋季新生营 | 2025-10-18 | 60人 | 破冰评分 4.7/5，92% 学员互相加了微信 | 后排音响偏小，后续要求桌牌+手持麦 |
| 2026元旦联谊会 | 2026-01-05 | 45人 | 破冰评分 4.8/5，话题卡很有效 | 新旧校友混编更易破局 |

## 核心知识页

- [[主持话术与物料清单]]

## 项目附件

`;
  writeOut(resolved, '社群/模块-破冰工作坊/模块-破冰工作坊.md', icebreakerOverviewMd);
  writeOut(resolved, '社群/模块-破冰工作坊/主持话术与物料清单.md', `---
type: topic
department: "社群"
project: "模块-破冰工作坊"
validity: current
summary: "标准开场话术、倒计时铃声与每桌破冰问题卡片物料"
updated: "2026-11-25"
---

# 主持话术与物料清单

- 每桌配 1 副问题引导卡 + 1 支粗白板笔 + 桌长倒计时提示卡。
`);

  // 3. Department 2: 后勤 (direction + initiative + asset)
  writeOut(resolved, '后勤/后勤供应链优化思考/后勤供应链优化思考.md', `---
type: project_overview
project_kind: direction
department: "后勤"
project: "后勤供应链优化思考"
status: 进行中
pinned: false
summary: "构建华东活动『核心供应商池 + 应急备选 + 透明结算』长期供应链体系"
progress: "梳理过去1年茶歇与搭建延误事故，形成红黑榜动态淘汰机制"
next_step: "与IT打通活动后48小时内自动提醒复盘供应商表现"
updated: "2026-12-01"
---

# 后勤供应链优化思考

## 核心命题与长期脉络

把零散场地和茶歇踩坑经验沉淀为全团队可查的红黑榜与核价规范。

## 核心知识页

## 项目附件

`);

  const vendorBlacklistMd = `---
type: decision
department: "后勤"
project: "华东场地与餐饮年度采购"
validity: current
summary: "维护餐饮、茶歇、搭建及音视频供应商评级红黑榜"
updated: "2026-11-30"
---

# 供应商红黑榜

## 推荐红榜
- **悦享茶歇**：准时率高、餐品热食保温稳定。
- **星火餐饮**：此前合作正常，报价中等（待春沙龙复测）。

## 慎用 / 黑榜
- **快优搭建**：2026秋季活动背板晚到3小时，列入黑榜。
`;
  writeOut(resolved, '后勤/华东场地与餐饮年度采购/华东场地与餐饮年度采购.md', `---
type: project_overview
project_kind: initiative
department: "后勤"
project: "华东场地与餐饮年度采购"
status: 进行中
pinned: true
used_modules: []
summary: "沉淀高性价比场地、餐饮与物料供应商标准与红黑榜"
progress: "已收录8家核心供应商，持续更新每次活动实测反馈"
next_step: "核对餐饮供应商最新报价并审批红黑榜更新"
updated: "2026-12-01"
---

# 华东场地与餐饮年度采购

## 项目背景与目标

统筹华东区全年沙龙及工作坊的场地协议价与茶歇供应商准入。

## 复用模块与关联资产

## 关键数据与反馈沉淀

- [[供应商红黑榜]]

## 核心知识页

- [[供应商红黑榜]]
- [[报价核对标准]]

## 项目附件

- [[餐饮供应商报价单.pdf]]
`);
  writeOut(resolved, '后勤/华东场地与餐饮年度采购/供应商红黑榜.md', vendorBlacklistMd);
  writeOut(resolved, '后勤/华东场地与餐饮年度采购/报价核对标准.md', `---
type: topic
department: "后勤"
project: "华东场地与餐饮年度采购"
validity: current
summary: "场地与茶歇报价必须拆分税点、进场费与超时人工费"
updated: "2026-11-26"
---

# 报价核对标准

- 核对报价单 [[餐饮供应商报价单.pdf]] 时，务必确认是否含 6% 专票及搬运费用。
`);
  writeOut(resolved, '后勤/华东场地与餐饮年度采购/附件/餐饮供应商报价单.pdf', makeValidPdf('Catering Vendor Quotation 2026'));
  writeOut(resolved, '后勤/华东场地与餐饮年度采购/附件/未关联_茶歇实拍.jpg', makeValidJpeg());

  writeOut(resolved, '后勤/模块-线下签到与动线标准包/模块-线下签到与动线标准包.md', `---
type: project_overview
project_kind: asset
department: "后勤"
project: "模块-线下签到与动线标准包"
status: 进行中
pinned: false
summary: "标准化线下百人以内签到台布置、易拉宝动线与物料打包包"
progress: "32项基础物料包已完成两次实战验证"
next_step: "跟随IT飞书扫码签到方案更新桌面立牌模板"
updated: "2026-11-20"
---

# 模块-线下签到与动线标准包

## 模块定位与适用场景

适用于 30–120 人线下活动快速搭建入口签到区与防拥堵动线。

## 标准执行要点

- 签到台距电梯口至少保留 3 米缓冲通道，避免高峰期拥堵。
- 姓名牌按姓氏首字母或桌号两栏分盘摆放。

## 历次活动应用记录表

| 活动 | 日期 | 规模 | 反馈与效果 | 翻车点与改进 |
| --- | --- | --- | --- | --- |
| 2026春季校友沙龙 | 2026-12-01 | 78人 | 开场前 15 分钟无排队积压 | 需补充 Type-C 转接头备用件 |

## 核心知识页

- [[标准物料核对单]]

## 项目附件

`);
  writeOut(resolved, '后勤/模块-线下签到与动线标准包/标准物料核对单.md', `---
type: object
department: "后勤"
project: "模块-线下签到与动线标准包"
validity: current
summary: "工作坊标配32项物资打包清单"
updated: "2026-11-20"
---

# 标准物料核对单

- 白板纸 4 卷、白板笔 24 支、姓名贴 100 份、应急医药箱 1 套。
`);

  // 4. Department 3: IT (direction + initiative)
  writeOut(resolved, 'IT/组织AI工具链与知识库演进规划/组织AI工具链与知识库演进规划.md', `---
type: project_overview
project_kind: direction
department: "IT"
project: "组织AI工具链与知识库演进规划"
status: 进行中
pinned: true
summary: "保证 Obsidian 知识库以模型无关、纯文本+双链形态成为长期核心资产"
progress: "完成 AGENTS.md + _wiki/index.md 全局地图 + 审批中心架构升级"
next_step: "打通 Gemini / Claude / Codex 多模型对本库的无感接入验证"
updated: "2026-12-02"
---

# 组织AI工具链与知识库演进规划

## 核心命题与长期脉络

任何大模型都是可替换的『编译器』与『问答界面』，Obsidian Vault 本身与 \`_wiki/index.md\` 才是不可替代的数字资产。

## 核心知识页

- [[LLM Wiki 2.0 跨模型规范摘要]]

## 项目附件

`);
  writeOut(resolved, 'IT/组织AI工具链与知识库演进规划/LLM Wiki 2.0 跨模型规范摘要.md', `---
type: topic
department: "IT"
project: "组织AI工具链与知识库演进规划"
validity: current
summary: "记录 _收件箱 -> 任意LLM(AGENTS.md) -> _待审批 -> SummitDesk 审批入库 -> _wiki/index.md 闭环"
updated: "2026-12-02"
---

# LLM Wiki 2.0 跨模型规范摘要

1. 碎片文本丢进 \`_收件箱/\`。
2. 任意模型（Claude / Gemini / Codex）读取 [[AGENTS]] 与 [[_wiki/index|全局总目录]]，生成 \`_待审批/*.json\`。
3. 用户在 SummitDesk「审批中心」可视化审批入库，插件确定性重建 \`_wiki/index.md\`。
`);

  const checkinSopMd = `---
type: topic
department: "IT"
project: "飞书与知识库自动化联动"
validity: current
summary: "活动现场报名核销、二维码签到与飞书同步标准操作流程"
updated: "2026-11-29"
---

# 签到核销SOP

## 当前签到方式
- 现场采用第三方二维码签到工具核销入场。
- 流程参考 [[签到流程图.png]] 与字段定义 [[接口字段说明.txt]]。
`;
  writeOut(resolved, 'IT/飞书与知识库自动化联动/飞书与知识库自动化联动.md', `---
type: project_overview
project_kind: initiative
department: "IT"
project: "飞书与知识库自动化联动"
status: 进行中
pinned: false
used_modules:
  - "[[模块-线下签到与动线标准包]]"
summary: "打通活动报名、现场秒级签到与 SummitDesk 飞书日常工作台联动"
progress: "日历与任务卡片已在 SummitDesk 落地，签到工具待切换飞书扫码"
next_step: "处理待重编提案并推进飞书扫码签到 SOP 落地"
updated: "2026-12-01"
---

# 飞书与知识库自动化联动

## 项目背景与目标

减少工具割裂：日常任务留飞书工作台，活动制度与接口沉淀回知识库。

## 复用模块与关联资产

- [[模块-线下签到与动线标准包]]

## 关键数据与反馈沉淀

## 核心知识页

- [[签到核销SOP]]

## 项目附件

- [[签到流程图.png]]
- [[接口字段说明.txt]]
`);
  writeOut(resolved, 'IT/飞书与知识库自动化联动/签到核销SOP.md', checkinSopMd);
  writeOut(resolved, 'IT/飞书与知识库自动化联动/附件/签到流程图.png', makeValidPng(100, 60, [34, 150, 96, 255]));
  writeOut(resolved, 'IT/飞书与知识库自动化联动/附件/接口字段说明.txt', 'open_id: 飞书用户唯一标识\nevent_id: 活动场次ID\ncheckin_at: 毫秒级签到时间戳\n');

  // 5. Department 4: 可复用资产 (cross-department asset project)
  writeOut(resolved, '可复用资产/跨部门活动预算与复盘模板/跨部门活动预算与复盘模板.md', `---
type: project_overview
project_kind: asset
department: "可复用资产"
project: "跨部门活动预算与复盘模板"
status: 进行中
pinned: false
summary: "标准化的活动预算科目、结算核对表与复盘三问模板"
progress: "已作为所有线下活动项目的默认预算骨架"
next_step: "补充茶歇按人头阶梯报价系数"
updated: "2026-11-22"
---

# 跨部门活动预算与复盘模板

## 模块定位与适用场景

供社群、后勤举办各类线下沙龙与工作坊时复用预算科目与复盘表。

## 标准执行要点

- 预算必拆四项：场地费、餐饮茶歇、印刷物料、嘉宾差旅与应急 10% 预留。

## 历次活动应用记录表

| 活动 | 日期 | 规模 | 反馈与效果 | 翻车点与改进 |
| --- | --- | --- | --- | --- |
| 2026春季校友沙龙 | 2026-12-01 | 78人 | 预算误差率 < 4% | 临时加购 20 份茶歇走应急预留 |

## 核心知识页

## 项目附件

`);

  // 6. _收件箱/
  writeOut(resolved, '_收件箱/2026春季沙龙现场学员反馈速记.txt', '刚回收完78份春沙龙现场问卷：整体NPS达到72！其中「模块-破冰工作坊」拿了4.9/5分，全员反馈『三人6分钟深度破冰』很戳痛点，但有4位学员提醒第2组交流超时8分钟影响了茶歇时间，建议模块手册加入主控大屏倒计时红黄灯。\n');
  writeOut(resolved, '_收件箱/华东茶歇供应商最新报价沟通.txt', '今天春沙龙试菜结果出来了：星火餐饮比约定时间迟到45分钟，而且热饮全凉了，建议把星火餐饮从正常合作降级为慎用/黑榜。悦享茶歇临时加了20份无糖茶歇表现极佳。\n');
  writeOut(resolved, '_收件箱/2026-12-02_IT签到方案临时调整.md', '# 签到方案变更纪要\n\nIT与社群对齐后决定：即日起废弃第三方二维码签到工具，全面切换为飞书扫码签到。\n');
  writeOut(resolved, '_收件箱/2026-12-02_后勤库房新增麦克风采购.txt', '后勤组今天新采购了2套无线领夹麦（品牌：RODE Wireless GO II），请同步到「模块-线下签到与动线标准包」的物料清单里。\n');

  // 7. Build deterministic _wiki/index.md BEFORE adding staging proposals (reflecting clean disk state)
  const scannedFiles = scanVaultFilesForIndex(resolved);
  const indexMd = contract.buildWikiIndexMarkdown(scannedFiles, { generatedAt: '2026-12-02' });
  writeOut(resolved, '_wiki/index.md', indexMd);

  // 8. _待审批/ (1. Compounding dual-action proposal; 2. Conflict warning; 3. Needs rewrite)
  const propFeedback = {
    proposal_id: 'prop-20261202-salon-feedback',
    status: 'pending',
    source_file: '_收件箱/2026春季沙龙现场学员反馈速记.txt',
    source_summary: '双向沉淀：更新春沙龙学员反馈 + 追加《模块-破冰工作坊》历次应用效果记录',
    created_at: '2026-12-02 15:00:00',
    updated_at: '2026-12-02 15:00:00',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'act-1',
        operation: 'UPDATE',
        target_path: '社群/2026春季校友沙龙/学员反馈与评分.md',
        department: '社群',
        ai_summary: '录入春季沙龙 NPS=72 与破冰环节学员实测反馈',
        conflict_warning: null,
        original_sha256: approval.sha256Text(salonFeedbackMd),
        proposed_content: `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "春季沙龙实到78人、NPS 72，破冰工作坊获 4.9/5 高分"
updated: "2026-12-02"
---

# 学员反馈与评分

## 基础数据
- 到场人数：78 人（预报名 85 人）
- 整体 NPS：**72**

## 模块反馈摘录
- [[模块-破冰工作坊]]：平均 **4.9/5**，『三人6分钟深度破冰』高居最受欢迎环节；需注意第 2 组超时的节奏控制（效果记录已同步回写模块页）。
`,
        edits: null,
        enabled: true
      },
      {
        action_id: 'act-2',
        operation: 'UPDATE',
        target_path: '社群/模块-破冰工作坊/模块-破冰工作坊.md',
        department: '社群',
        ai_summary: '向可复用模块《模块-破冰工作坊》的历次活动应用记录表追加 2026春季校友沙龙 数据',
        conflict_warning: null,
        original_sha256: approval.sha256Text(icebreakerOverviewMd),
        proposed_content: icebreakerOverviewMd.replace(
          '| 2026元旦联谊会 | 2026-01-05 | 45人 | 破冰评分 4.8/5，话题卡很有效 | 新旧校友混编更易破局 |',
          '| 2026元旦联谊会 | 2026-01-05 | 45人 | 破冰评分 4.8/5，话题卡很有效 | 新旧校友混编更易破局 |\n| [[2026春季校友沙龙]] | 2026-12-01 | 78人 | 破冰评分 4.9/5，三人深度破冰最受欢迎 | 第2组超时8分钟，下版加入大屏红黄灯倒计时 |'
        ),
        edits: null,
        enabled: true
      }
    ]
  };
  writeOut(resolved, '_待审批/prop-20261202-salon-feedback.json', JSON.stringify(propFeedback, null, 2) + '\n');

  const propConflict = {
    proposal_id: 'prop-20261202-catering-conflict',
    status: 'pending',
    source_file: '_收件箱/华东茶歇供应商最新报价沟通.txt',
    source_summary: '茶歇复盘与评级调整：星火餐饮因严重迟到降级至黑榜',
    created_at: '2026-12-02 15:02:00',
    updated_at: '2026-12-02 15:02:00',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'act-1',
        operation: 'CREATE',
        target_path: '社群/2026春季校友沙龙/试菜与茶歇复盘.md',
        department: '社群',
        ai_summary: '新建春沙龙试菜与茶歇应急记录并关联红黑榜',
        conflict_warning: null,
        original_sha256: null,
        proposed_content: `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "记录试菜失误与悦享茶歇应急表现"
updated: "2026-12-02"
---

# 试菜与茶歇复盘

- 星火餐饮迟到 45 分钟且热饮失温，已同步下调至 [[供应商红黑榜]]。
- 悦享茶歇临时加配 20 份无糖茶歇响应迅速，推荐继续作为主力茶歇供应商。
`,
        edits: null,
        enabled: true
      },
      {
        action_id: 'act-2',
        operation: 'UPDATE',
        target_path: '后勤/华东场地与餐饮年度采购/供应商红黑榜.md',
        department: '后勤',
        ai_summary: '将星火餐饮从推荐列表移入慎用/黑榜',
        conflict_warning: '与原文档冲突：原《供应商红黑榜》中「星火餐饮」为正常合作状态，本次试菜严重迟到且热饮保温不达标。',
        original_sha256: approval.sha256Text(vendorBlacklistMd),
        proposed_content: `---
type: decision
department: "后勤"
project: "华东场地与餐饮年度采购"
validity: current
summary: "更新供应商红黑榜：星火餐饮因严重迟到降级为慎用/黑榜"
updated: "2026-12-02"
---

# 供应商红黑榜

## 推荐红榜
- **悦享茶歇**：准时率高、餐品热食保温稳定，春季沙龙应急加单响应迅速。

## 慎用 / 黑榜
- **快优搭建**：2026秋季活动背板晚到3小时，列入黑榜。
- **星火餐饮**：2026-12 春季沙龙试菜迟到45分钟且热饮失温，降级为慎用/暂停合作。
`,
        edits: null,
        enabled: true
      }
    ]
  };
  writeOut(resolved, '_待审批/prop-20261202-catering-conflict.json', JSON.stringify(propConflict, null, 2) + '\n');

  const propRewrite = {
    proposal_id: 'prop-20261202-it-rewrite',
    status: 'needs_rewrite',
    source_file: '_收件箱/2026-12-02_IT签到方案临时调整.md',
    source_summary: '切换飞书扫码签到 SOP（已打回待补充降级兜底流程）',
    created_at: '2026-12-02 14:40:00',
    updated_at: '2026-12-02 15:04:00',
    revision: 1,
    feedback_history: [
      {
        at: '2026-12-02 15:04:00',
        feedback: '请同时补充：1）弱网环境下的纸质备选签到兜底方式；2）关联更新《模块-线下签到与动线标准包》立牌物料清单。'
      }
    ],
    actions: [
      {
        action_id: 'act-1',
        operation: 'UPDATE',
        target_path: 'IT/飞书与知识库自动化联动/签到核销SOP.md',
        department: 'IT',
        ai_summary: '切换为飞书扫码签到并自动推送活动日程卡片',
        conflict_warning: '规范冲突提示：废弃原第三方二维码签到工具。',
        original_sha256: approval.sha256Text(checkinSopMd),
        proposed_content: `---
type: topic
department: "IT"
project: "飞书与知识库自动化联动"
validity: current
summary: "切换为飞书扫码签到并自动推送活动日程卡片"
updated: "2026-12-02"
---

# 签到核销SOP

## 当前签到方式
- 即日起废弃第三方二维码签到工具，全面采用**飞书扫码签到**。
- 流程参考 [[签到流程图.png]] 与字段定义 [[接口字段说明.txt]]。
`,
        edits: null,
        enabled: true
      }
    ]
  };
  writeOut(resolved, '_待审批/prop-20261202-it-rewrite.json', JSON.stringify(propRewrite, null, 2) + '\n');

  // 9. Optional plugin install + 5 prebuilt dashboards (zero secrets!)
  if (installPlugin) {
    const defaults = JSON.parse(fs.readFileSync(path.join(sourceDir, 'resources/defaults.json'), 'utf8'));
    const makeDeptDash = (id, deptName) => ({
      id,
      name: deptName,
      fitToPage: false,
      cards: [
        {
          id: `card-${id}-proj`,
          kind: 'dept-projects',
          title: `${deptName} · 项目总览`,
          x: 0, y: 0, w: 12, h: 7,
          fx: 0, fw: 1, fy: 0, fh: 640,
          deptProjects: { departmentFolder: deptName, viewMode: 'cards', sortBy: 'default', showArchived: false }
        },
        {
          id: `card-${id}-recent`,
          kind: 'dept-recent',
          title: `${deptName} · 最近更新`,
          x: 0, y: 7, w: 12, h: 2,
          fx: 0, fw: 1, fy: 652, fh: 104,
          deptRecent: { departmentFolder: deptName, count: 12, includeOverviews: false, includeInactive: false }
        }
      ]
    });

    const dataJson = {
      ...defaults,
      showTitle: false,
      compact: true,
      openOnStartup: true,
      dashboards: [
        ...defaults.dashboards,
        makeDeptDash('dash-dept-community', '社群'),
        makeDeptDash('dash-dept-logistics', '后勤'),
        makeDeptDash('dash-dept-it', 'IT')
      ],
      activeDashboardId: 'dash-summit-daily'
    };

    writeOut(resolved, '.obsidian/community-plugins.json', JSON.stringify(['summit-desk'], null, 2) + '\n');
    installToVault({ vaultDir: resolved, sourceDir, symlink: false });
    writeOut(resolved, '.obsidian/plugins/summit-desk/data.json', JSON.stringify(dataJson, null, 2) + '\n');
  }

  return { targetDir: resolved, installPlugin: Boolean(installPlugin) };
}

function parseArgs(argv) {
  let targetDir = '';
  let installPlugin = false;
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target' && argv[i + 1]) targetDir = argv[++i];
    else if (a.startsWith('--target=')) targetDir = a.slice('--target='.length);
    else if (a === '--install-plugin') installPlugin = true;
    else if (a === '--force') force = true;
  }
  return { targetDir, installPlugin, force };
}

if (require.main === module) {
  const { targetDir, installPlugin, force } = parseArgs(process.argv.slice(2));
  const res = seedSampleVault({ targetDir, installPlugin, force });
  console.log(`Seeded SummitDesk sample vault at: ${res.targetDir} (plugin installed: ${res.installPlugin})`);
}

module.exports = { seedSampleVault, makeValidPng, makeValidJpeg, makeValidPdf };
