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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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
  // Minimal valid 1x1 JPEG image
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

  // 1. Contract & system directories
  for (const dir of ['_wiki', '_收件箱', '_待审批', '_原始归档', '工作日志', '可复用资产']) {
    fs.mkdirSync(path.join(resolved, dir), { recursive: true });
  }
  writeOut(resolved, '_wiki/CONVENTIONS.md', contract.buildConventionsMarkdown());
  writeOut(resolved, '_wiki/log.md', contract.buildInitialLogMarkdown());
  writeOut(resolved, 'CLAUDE.md', contract.buildClaudeMd());
  writeOut(resolved, '工作日志/2026-12-02.md', `---\ntype: log\ndepartment: "通用"\nproject: "日常工作"\nvalidity: current\nsummary: "SummitDesk 合成样本库初始化完成"\nupdated: "2026-12-02"\n---\n\n# 2026-12-02 工作日志\n\n- 完成社群、后勤、IT 三部门样本知识库梳理。\n`);

  // 2. Department 1: 社群
  writeOut(resolved, '社群/2026春季校友沙龙/_项目总览.md', `---
type: project_overview
department: "社群"
project: "2026春季校友沙龙"
status: 进行中
pinned: true
summary: "面向80位校友的春季线下深度联结沙龙"
progress: "已完成场地比选与主视觉海报，待确认餐饮供应商"
next_step: "在审批中心确认餐饮复盘提案并同步场地布置清单"
updated: "2026-12-02"
---

# 2026春季校友沙龙

## 项目背景与目标

凝聚华东区历届核心校友，提升年度复训与转介绍率。

## 核心知识页

- [[活动策划方案]]
- [[场地选址决策]]
- [[旧版议程_已替代]]

## 项目附件

- [[沙龙海报设计稿.png]]
- [[场地平面图.jpg]]
`);
  writeOut(resolved, '社群/2026春季校友沙龙/活动策划方案.md', `---
type: topic
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "沙龙全天流程、破冰设计与嘉宾分享节奏"
updated: "2026-12-02"
---

# 活动策划方案

- 破冰环节沿用 [[资产_工作坊破冰标准流程]]。
- 场地平面布局见 [[场地平面图.jpg]]，对外宣传海报见 [[沙龙海报设计稿.png]]。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/场地选址决策.md', `---
type: decision
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "最终选定静安阳光loft作为春沙龙主场地（预算2.2万元）"
updated: "2026-12-01"
---

# 场地选址决策

- 对比三家场地后，选定静安阳光loft，容纳100人且支持独立茶歇区。
- 供应商评级同步参见 [[供应商红黑榜]]。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/旧版议程_已替代.md', `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: superseded
summary: "旧版半天制议程，已被 [[活动策划方案]] 替代"
updated: "2026-11-20"
---

# 旧版议程（已替代）

> 本页面已被 [[活动策划方案]] 替代，仅作历史保留。
`);
  writeOut(resolved, '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png', makeValidPng(120, 80, [42, 98, 210, 255]));
  writeOut(resolved, '社群/2026春季校友沙龙/附件/场地平面图.jpg', makeValidJpeg());
  writeOut(resolved, '社群/2026春季校友沙龙/附件/未关联_现场布置清单.txt', '1. 签到台 1 张（配 2 个易拉宝）\n2. 投影仪 HDMI 线 + Type-C 转接头 2 套\n3. 姓名牌 90 份按桌号分组\n');

  writeOut(resolved, '社群/会员成长体系/_项目总览.md', `---
type: project_overview
department: "社群"
project: "会员成长体系"
status: 筹备中
pinned: false
summary: "建立校友年度积分、徽章与回训激励机制"
progress: "完成积分规则初稿，待与IT确认企微标签打通"
next_step: "下周评审权益表"
updated: "2026-11-28"
---

# 会员成长体系

## 核心知识页

- [[积分规则决策]]
- [[会员分层模型]]

## 项目附件

- [[会员权益对照表.pdf]]
`);
  writeOut(resolved, '社群/会员成长体系/积分规则决策.md', `---
type: decision
department: "社群"
project: "会员成长体系"
validity: current
summary: "明确参加沙龙+20分、担任助教+50分，年度自然清零"
updated: "2026-11-28"
---

# 积分规则决策

- 详细权益对比见 [[会员权益对照表.pdf]]。
`);
  writeOut(resolved, '社群/会员成长体系/会员分层模型.md', `---
type: object
department: "社群"
project: "会员成长体系"
validity: current
summary: "定义铜牌/银牌/金牌校友三层身份与准入条件"
updated: "2026-11-25"
---

# 会员分层模型

- 铜牌：完成基础课程。
- 银牌：累计参加 3 次以上沙龙。
- 金牌：担任过至少 1 次助教或分享嘉宾。
`);
  writeOut(resolved, '社群/会员成长体系/附件/会员权益对照表.pdf', makeValidPdf('Member Tier Benefits Matrix 2026'));

  // 3. Department 2: 后勤
  const vendorBlacklistMd = `---
type: decision
department: "后勤"
project: "场地与供应商管理"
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
  writeOut(resolved, '后勤/场地与供应商管理/_项目总览.md', `---
type: project_overview
department: "后勤"
project: "场地与供应商管理"
status: 进行中
pinned: true
summary: "沉淀高性价比场地、餐饮与物料供应商标准与红黑榜"
progress: "已收录8家核心供应商，持续更新每次活动实测反馈"
next_step: "核对餐饮供应商最新报价并审批红黑榜更新"
updated: "2026-12-01"
---

# 场地与供应商管理

## 核心知识页

- [[供应商红黑榜]]
- [[报价核对标准]]

## 项目附件

- [[餐饮供应商报价单.pdf]]
`);
  writeOut(resolved, '后勤/场地与供应商管理/供应商红黑榜.md', vendorBlacklistMd);
  writeOut(resolved, '后勤/场地与供应商管理/报价核对标准.md', `---
type: topic
department: "后勤"
project: "场地与供应商管理"
validity: current
summary: "场地与茶歇报价必须拆分税点、进场费与超时人工费"
updated: "2026-11-26"
---

# 报价核对标准

- 核对报价单 [[餐饮供应商报价单.pdf]] 时，务必确认是否含 6% 专票及搬运费用。
`);
  writeOut(resolved, '后勤/场地与供应商管理/附件/餐饮供应商报价单.pdf', makeValidPdf('Catering Vendor Quotation 2026'));
  writeOut(resolved, '后勤/场地与供应商管理/附件/未关联_茶歇实拍.jpg', makeValidJpeg());

  writeOut(resolved, '后勤/线下工作坊物资体系/_项目总览.md', `---
type: project_overview
department: "后勤"
project: "线下工作坊物资体系"
status: 暂停
pinned: false
summary: "标准化线下工作坊物资箱与库房盘点流程"
progress: "基础物料清单已定稿，等待下一场大型工作坊前补采购"
next_step: "明年1月重新盘点库存"
updated: "2026-11-15"
---

# 线下工作坊物资体系

## 核心知识页

- [[标准物料核对单]]

## 项目附件

`);
  writeOut(resolved, '后勤/线下工作坊物资体系/标准物料核对单.md', `---
type: object
department: "后勤"
project: "线下工作坊物资体系"
validity: current
summary: "工作坊标配32项物资打包清单"
updated: "2026-11-15"
---

# 标准物料核对单

- 白板纸 4 卷、白板笔 24 支、姓名贴 100 份、应急医药箱 1 套。
`);

  // 4. Department 3: IT
  const checkinSopMd = `---
type: topic
department: "IT"
project: "活动报名与签到系统"
validity: current
summary: "活动现场报名核销、二维码签到与企微同步标准操作流程"
updated: "2026-11-29"
---

# 签到核销SOP

## 当前签到方式
- 现场采用第三方二维码签到工具核销入场。
- 流程参考 [[签到流程图.png]] 与字段定义 [[接口字段说明.txt]]。
`;
  writeOut(resolved, 'IT/活动报名与签到系统/_项目总览.md', `---
type: project_overview
department: "IT"
project: "活动报名与签到系统"
status: 进行中
pinned: false
summary: "打通活动报名、现场秒级签到与飞书数据回流"
progress: "旧版第三方二维码已稳定运行，正在评估切换飞书原生签到"
next_step: "在审批中心确认 IT 签到 SOP 更新提案"
updated: "2026-12-01"
---

# 活动报名与签到系统

## 核心知识页

- [[签到核销SOP]]
- [[系统架构选型]]

## 项目附件

- [[签到流程图.png]]
- [[接口字段说明.txt]]
`);
  writeOut(resolved, 'IT/活动报名与签到系统/签到核销SOP.md', checkinSopMd);
  writeOut(resolved, 'IT/活动报名与签到系统/系统架构选型.md', `---
type: decision
department: "IT"
project: "活动报名与签到系统"
validity: current
summary: "报名页继续用轻量表单，签到与消息通知逐步统一到飞书生态"
updated: "2026-11-27"
---

# 系统架构选型

- 目标是减少多账号切换，与 SummitDesk 飞书工作台保持一致。
`);
  writeOut(resolved, 'IT/活动报名与签到系统/附件/签到流程图.png', makeValidPng(100, 60, [34, 150, 96, 255]));
  writeOut(resolved, 'IT/活动报名与签到系统/附件/接口字段说明.txt', 'open_id: 飞书用户唯一标识\nevent_id: 活动场次ID\ncheckin_at: 毫秒级签到时间戳\n');

  writeOut(resolved, 'IT/知识库自动化工作台/_项目总览.md', `---
type: project_overview
department: "IT"
project: "知识库自动化工作台"
status: 进行中
pinned: true
summary: "基于 Obsidian + SummitDesk + Claudian 构建个人闭环知识库"
progress: "MVP 部门看板与可视化审批中心已上线"
next_step: "完成首轮真实素材审批入库演练"
updated: "2026-12-02"
---

# 知识库自动化工作台

## 核心知识页

- [[Claudian协作契约说明]]

## 项目附件

`);
  writeOut(resolved, 'IT/知识库自动化工作台/Claudian协作契约说明.md', `---
type: topic
department: "IT"
project: "知识库自动化工作台"
validity: current
summary: "记录 _收件箱 -> Claudian -> _待审批 -> SummitDesk 审批入库闭环规范"
updated: "2026-12-02"
---

# Claudian协作契约说明

1. 日常文字碎片直接放进 \`_收件箱/\`。
2. 打开 Claudian 发送「处理新信息」，生成 \`_待审批/*.json\`。
3. 在 SummitDesk「审批中心」看 Diff、修改并一键入库。
`);

  // 5. Reusable asset
  writeOut(resolved, '可复用资产/资产_工作坊破冰标准流程.md', `---
type: topic
department: "可复用资产"
project: "通用"
validity: current
summary: "适用于40-100人线下活动的25分钟快速破冰分组流程"
updated: "2026-11-22"
---

# 资产_工作坊破冰标准流程

1. 3 分钟开场定调。
2. 10 分钟三人深度自我介绍（聚焦最近一次突破）。
3. 12 分钟大组共创关键词。
`);

  // 6. _收件箱/ (2 ready-to-process pure text files + 2 files matching staging proposals)
  writeOut(resolved, '_收件箱/2026-12-02_春季沙龙餐饮复盘口述.txt', '今天春沙龙试菜结果出来了：星火餐饮比约定时间迟到45分钟，而且热饮全凉了，现场体验很差，建议把星火餐饮从正常合作降级为慎用/黑榜。另外现场加了20份无糖茶歇，悦享茶歇临时救急表现极佳。\n');
  writeOut(resolved, '_收件箱/2026-12-02_IT签到方案临时调整.md', '# 签到方案变更纪要\n\nIT与社群对齐后决定：即日起废弃第三方二维码签到工具，全面切换为飞书扫码签到，签到后直接给参与者推送活动日程卡片。\n');
  writeOut(resolved, '_收件箱/2026-12-02_后勤库房新增麦克风采购.txt', '后勤组今天新采购了2套无线领夹麦（品牌：RODE Wireless GO II），请记得同步到线下工作坊物资体系的物料清单里，预算共 3200 元。\n');

  // 7. _待审批/ (2 valid JSON proposals with matching original_sha256)
  const prop1 = {
    proposal_id: 'prop-20261202-catering',
    status: 'pending',
    source_file: '_收件箱/2026-12-02_春季沙龙餐饮复盘口述.txt',
    source_summary: '沉淀春沙龙试菜复盘，并将「星火餐饮」降级列入黑榜',
    created_at: '2026-12-02 14:20:00',
    updated_at: '2026-12-02 14:20:00',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'act-1',
        operation: 'CREATE',
        target_path: '社群/2026春季校友沙龙/试菜与茶歇复盘.md',
        department: '社群',
        ai_summary: '新建春沙龙试菜复盘记录，并关联 [[供应商红黑榜]]',
        conflict_warning: null,
        original_sha256: null,
        proposed_content: `---
type: log
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "记录春沙龙试菜问题与茶歇应急方案"
updated: "2026-12-02"
---

# 试菜与茶歇复盘

- 星火餐饮迟到 45 分钟且热饮未保温，已同步下调至 [[供应商红黑榜]]。
- 悦享茶歇临时加配 20 份无糖茶歇响应迅速，推荐作为春季沙龙主供应商。
`,
        edits: null,
        enabled: true
      },
      {
        action_id: 'act-2',
        operation: 'UPDATE',
        target_path: '后勤/场地与供应商管理/供应商红黑榜.md',
        department: '后勤',
        ai_summary: '将星火餐饮从推荐红榜移至慎用/黑榜',
        conflict_warning: '与原文档冲突：原红黑榜中「星火餐饮」为正常合作状态，本次试菜严重迟到且保温不达标，建议降级为慎用/黑榜。',
        original_sha256: approval.sha256Text(vendorBlacklistMd),
        proposed_content: `---
type: decision
department: "后勤"
project: "场地与供应商管理"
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
  writeOut(resolved, '_待审批/prop-20261202-catering.json', JSON.stringify(prop1, null, 2) + '\n');

  const prop2 = {
    proposal_id: 'prop-20261202-checkin',
    status: 'pending',
    source_file: '_收件箱/2026-12-02_IT签到方案临时调整.md',
    source_summary: '将 IT 签到核销 SOP 从第三方二维码切换为飞书扫码签到',
    created_at: '2026-12-02 14:22:00',
    updated_at: '2026-12-02 14:22:00',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'act-1',
        operation: 'UPDATE',
        target_path: 'IT/活动报名与签到系统/签到核销SOP.md',
        department: 'IT',
        ai_summary: '替换旧第三方二维码签到方案为飞书扫码签到',
        conflict_warning: '规范冲突提示：本次变更废弃了原 SOP 中的第三方二维码签到工具，请确认现场二维码立牌同步替换。',
        original_sha256: approval.sha256Text(checkinSopMd),
        proposed_content: `---
type: topic
department: "IT"
project: "活动报名与签到系统"
validity: current
summary: "切换为飞书扫码签到并自动推送活动日程卡片"
updated: "2026-12-02"
---

# 签到核销SOP

## 当前签到方式
- 即日起废弃第三方二维码签到工具，全面采用**飞书扫码签到**。
- 签到成功后自动向参与者推送活动日程卡片。
- 流程参考 [[签到流程图.png]] 与字段定义 [[接口字段说明.txt]]。
`,
        edits: null,
        enabled: true
      }
    ]
  };
  writeOut(resolved, '_待审批/prop-20261202-checkin.json', JSON.stringify(prop2, null, 2) + '\n');

  // 8. Optional plugin install + 5 prebuilt dashboards (zero secrets!)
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
          x: 0, y: 0, w: 12, h: 5,
          fx: 0, fw: 1, fy: 0, fh: 380,
          deptProjects: { departmentFolder: deptName, viewMode: 'cards', sortBy: 'default', showArchived: false }
        },
        {
          id: `card-${id}-recent`,
          kind: 'dept-recent',
          title: `${deptName} · 最近更新`,
          x: 0, y: 5, w: 12, h: 4,
          fx: 0, fw: 1, fy: 392, fh: 300,
          deptRecent: { departmentFolder: deptName, count: 12, includeOverviews: false, includeInactive: false }
        }
      ]
    });

    const dataJson = {
      ...defaults,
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
