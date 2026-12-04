/*
 * dsh-ensemble web client for @deepseek-ai/dsh@0.2.2-rc.5 (built from src/client/* via scripts/build.mjs).
 * Contract: window.__ModuleLoader__.load({ id, factory }) returning { inject, apply(ctx) }.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ensemble',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    var __create = Object.create;
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __getProtoOf = Object.getPrototypeOf;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
      // If the importer is in node compatibility mode or this is not an ESM
      // file that has been converted to a CommonJS file using a Babel-
      // compatible transform (i.e. "__esModule" has not been set), then set
      // "default" to the CommonJS "module.exports" for node compatibility.
      isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
      mod
    ));
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

    // src/client/index.tsx
    var index_exports = {};
    __export(index_exports, {
      apply: () => apply,
      inject: () => inject
    });
    module.exports = __toCommonJS(index_exports);

    // src/client/h.ts
    var import_react = __toESM(require("react"), 1);
    var h = import_react.default.createElement;
    var Fragment = import_react.default.Fragment;

    // src/client/i18n.ts
    var import_react2 = require("react");
    var DICT = {
      zh: {
        "tab.title": "合奏",
        you: "你",
        dispatcher: "调度员",
        monitor: "监控",
        "role.user": "用户",
        "role.dispatcher": "一句话派活 · 汇报里程碑",
        "role.monitor": "看板监控（不调用模型）",
        "verify.title": "验收 · {role} 第 {n} 轮",
        "done.criteria": "完成标准：{x}",
        "dur.ms": "{m}分{s}秒",
        "dur.s": "{s}秒",
        more: "展开",
        less: "收起",
        "st.running": "进行中",
        "st.queued": "排队",
        "st.blocked": "等待依赖",
        "st.succeeded": "已完成",
        "st.failed": "失败",
        "st.cancelled": "已取消",
        "st.needs-takeover": "待接管",
        "vst.suggested": "待验收",
        "vst.verifying": "验收中",
        "vst.fixing": "验收未通过·修复中",
        "vst.passed": "验收通过",
        "vst.failed": "验收未通过",
        "vst.unknown": "验收无结论",
        "vst.error": "验收出错",
        "vst.skipped": "无改动·未验收",
        "vst.cancelled": "验收已取消",
        "vst.unavailable": "没有可用的验收成员",
        "mode.readonly": "只读",
        "mode.write": "可写",
        "mode.auto": "自动",
        "ov.approvals": "待审批 {n}",
        "ov.approve": "批准",
        "ov.reject": "拒绝",
        "ov.ap.member": "成员 @{role}",
        "ov.ap.cmd": "命令",
        "ov.drafts": "待你确认的请求 {n}",
        "ov.newteam": "新建小队：{name}",
        "ov.delteam": "删除小队：{name}",
        "ov.riskytask": "高风险任务：{name}",
        "ov.memberchg": "成员 / 权限变更：{name}",
        "ov.wtmerge": "合并隔离分支：{name}",
        "ov.wtdiscard": "丢弃隔离改动：{name}",
        "ov.req.other": "待确认请求：{name}",
        "ov.clamped": "，已收紧",
        "ov.confirm": "确认创建",
        "ov.confirm.delete": "确认删除",
        "ov.confirm.risky": "确认执行",
        "ov.confirm.change": "确认变更",
        "ov.confirm.merge": "确认合并",
        "ov.confirm.wtdiscard": "确认丢弃",
        "ov.confirm.generic": "确认",
        "ov.confirm.edited": "保存并确认",
        "ov.edit": "编辑参数",
        "ov.doneedit": "收起编辑",
        "ov.discard": "放弃",
        "ov.field.name": "小队名称",
        "ov.field.project": "工作区目录",
        "ov.field.desc": "简介",
        "ov.field.verify": "验收策略",
        "ov.field.rounds": "最多轮数",
        "ov.field.wt": "Git Worktree 真隔离",
        "ov.field.strategy": "合并策略",
        "ov.field.msg": "提交说明",
        "ov.req.reason": "原因：{x}",
        "ov.req.reasons": "风险项：{x}",
        "ov.req.target": "目标：{x}",
        "ov.req.add": "新增：{x}",
        "ov.req.modes": "权限调整：{x}",
        "ov.req.verify": "验收策略：{x}",
        "ov.req.files": "涉及文件：{x}",
        "ov.req.conflicts": "合并冲突：{x}",
        "wt.active": "隔离分支",
        "wt.merged": "已合并",
        "wt.discarded": "已丢弃",
        "wt.diff": "查看 Diff",
        "wt.hidediff": "收起 Diff",
        "wt.merge": "一键合并",
        "wt.squash": "压缩合并",
        "wt.patch": "导出补丁 / PR",
        "wt.discard": "丢弃改动",
        "wt.loading": "正在检查工作树…",
        "wt.mergeable": "可安全合并（{n} 个文件）",
        "wt.conflict": "存在合并冲突：{x}",
        "wt.maindirty": "主工作区有未提交改动，合并前请先清理",
        "wt.nodiff": "暂无文件改动",
        "wt.patchok": "补丁已生成：{p}",
        "wt.mergeok": "已合并到主分支（{c}）",
        "wt.discardok": "已丢弃隔离分支改动",
        "wt.err": "工作树操作失败：{e}",
        "wt.truncated": "（Diff 较长，已截断显示）",
        "ov.goal": "目标",
        "ov.nogoal": "还没有目标：对调度员说一句话，它会派活。",
        "ov.tasksdone": "{a} / {b} 个任务完成",
        "ov.threads": "线程 {n}",
        "ov.nothreads.member": "这位成员还没有线程。",
        "ov.nothreads": "还没有线程：调度员派第一个任务后会出现。",
        "ov.notpassed": "未通过",
        "ov.done": "已完成",
        "ov.current": "当前会话",
        "ov.open": "查看对话 / 轨迹 →",
        "ov.unverified": "还没验收",
        "ov.verifyby": "交给 @{role} 验收",
        "ov.showall": "展开全部 {n} 个线程",
        "ov.team": "团队",
        "ov.dispatching": "在调度",
        "ov.standby": "待命",
        "ov.silent": "还没有发言",
        "ov.all": "全部",
        "bd.search": "搜索动态…",
        "bd.filter": "过滤 ▾",
        "bd.notags": "暂无标签",
        "bd.anysender": "任何发送者",
        "bd.anyrecipient": "任何接收者",
        "bd.follow": "跟随",
        "bd.nomatch": "没有符合筛选的动态。",
        "bd.empty": "还没有动态。",
        "mb.here": "本会话",
        "mb.verifier": "验收",
        "mb.resident": "常驻",
        "mb.temp": "短工",
        "mb.load": "运行 {r} · 排队 {q}",
        "mb.chat": "对话 →",
        "mb.search": "搜索成员…",
        "mb.dispatcher": "调度员 · {role}",
        "mb.team": "团队 {n}",
        "g.start": "回到开头",
        "g.prev": "上一条",
        "g.pause": "暂停",
        "g.play": "播放",
        "g.next": "下一条",
        "g.progress": "回放进度",
        "g.summary": "{cur}/{total} · {total} 条动态，历时 {dur}",
        "g.live": "实时",
        "g.stage": "舞台",
        "g.mentions": "提及",
        "g.dag": "工作流",
        "dag.aria": "任务依赖工作流图",
        "dag.wave": "阶段 {n}",
        "dag.empty": "还没有任务节点：调度员派发带 dependsOn 的任务或工作流后，这里会按阶段展示依赖流。",
        "dag.waiting": "等待前置：{x}",
        "dag.handoff": "上游产物交接",
        "dag.files": "{n} 个文件",
        "dag.failed": "依赖中止：{x}",
        "dag.summary": "{n} 个节点 · {e} 条依赖 · {w} 个阶段",
        "g.pacing": "节奏",
        "g.even": "节奏：匀速",
        "g.real": "节奏：按真实间隔",
        "g.speed": "速度",
        "lg.done": "完成",
        "lg.running": "进行中",
        "lg.waiting": "等待",
        "lg.error": "出错",
        "lg.msg": "♪ 消息",
        "lg.idle": "待命",
        "tip.open": "点击打开该成员的会话",
        "tip.last": "最近：",
        "lg.drag": "拖动人物可调整位置",
        "stage.aria": "乐团舞台图",
        "stage.verify": "验收组",
        "stage.bench": "待命",
        "stage.more": "{label} 等{n}项",
        "stage.podium": "@调度员 · {a} / {b} 完成",
        "staff.aria": "谱线时间轴",
        "mentions.aria": "提及图",
        "err.open": "打开会话失败：{e}",
        "err.confirm": "确认失败：{e}",
        "err.op": "操作失败：{e}",
        "ok.verify": "已交给 {role} 验收",
        "err.verify": "验收没有派出：{e}",
        "live.on": "实时",
        "live.idle": "空闲",
        "auto.on": "全自动",
        "auto.dispatcher": "调度员监管",
        "auto.dispatcher.tip": "调度员监管：成员的高风险命令只要没超出调度员自己的权限（调度员工作目录之内、调度员能执行的操作）就由调度员放行并记录；越权的仍交给你批准或拒绝。成员的只读 / 可写范围检查照常生效。对调度员说「恢复审批」即可关闭。",
        "auto.tip": "全自动审批：成员的高风险命令不再等你批准，直接放行，每次放行都记在动态和审计里；只读 / 可写范围检查仍然有效。对调度员说「恢复审批」即可关闭。",
        "tab.overview": "总览",
        "tab.board": "动态",
        "tab.members": "成员",
        "tab.graph": "关系图",
        "tab.audit": "审计",
        "launch.title": "一键启动合奏调度员",
        "launch.placeholder": "可选：直接输入一句话任务目标，启动后自动开始…",
        "launch.btn": "启动调度员会话",
        "launch.busy": "正在启动…",
        "launch.ok": "已启动调度员会话：{id}",
        "launch.err": "启动失败：{e}",
        "launch.hint": "提示：也可以在任意聊天框输入 /ensemble 一键拉起，或用 /approve、/reject、/mode 快捷控制。",
        "tm.new": "+ 新建小队",
        "tm.edit": "编辑小队",
        "tm.addmember": "+ 添加成员",
        "tm.editmember": "编辑",
        "tm.removemember": "移除",
        "tm.save": "保存",
        "tm.cancel": "取消",
        "tm.create": "创建小队",
        "tm.disable": "停用",
        "tm.enable": "启用",
        "tm.disabled": "已停用",
        "tm.role": "角色名",
        "tm.mode": "权限模式",
        "tm.globs": "可写路径（逗号分隔）",
        "tm.provider": "Provider",
        "tm.model": "模型",
        "tm.lifecycle": "生命周期",
        "tm.cwd": "工作目录（可选）",
        "tm.verifier": "验收成员（只读）",
        "tm.saved": "已保存小队配置",
        "tm.created": "已创建小队：{name}",
        "tm.err": "保存失败：{e}",
        "tm.v.off": "关闭验收",
        "tm.v.suggest": "完成后提醒验收",
        "tm.v.auto": "完成后自动验收",
        "au.all": "全部",
        "au.approvals": "审批历史",
        "au.logs": "审计日志",
        "au.prefs": "治理设置",
        "au.search": "搜索命令、角色或操作…",
        "au.mode.title": "当前会话审批模式",
        "au.mode.ask": "手动审批 (ask)",
        "au.mode.dispatcher": "调度员监管 (dispatcher)",
        "au.mode.auto": "全自动 (auto)",
        "au.mode.ok": "审批模式已切换为 {m}",
        "au.prefs.title": "汇报静默偏好（仅限第二档可放宽项）",
        "au.pref.disable_team": "停用小队时不要求逐条复述",
        "au.pref.quiet_approvals": "审批通过后不逐条向用户播报",
        "au.prefs.saved": "治理偏好已更新",
        "au.empty.approvals": "还没有已处理的审批记录。",
        "au.empty.logs": "还没有审计记录。这里只记调度员一侧的动作（第二 / 三档操作、调度员或全自动放行、模式切换、预算熔断）和审批决定；你亲手在看板上的合并 / 丢弃不记入。",
        "au.st.allowed": "已批准",
        "au.st.denied": "已拒绝",
        "au.by": "处理者：{by}",
        "au.tier": "第 {n} 档",
        "au.slash.hint": "快捷斜杠命令：/ensemble · /approve · /reject · /mode ask|dispatcher|auto",
        loading: "连接中…",
        unauth: "没有读取权限：请从 DSH 启动时打印的链接（带 ?token=）打开这个页面。合奏跟随 DSH 的登录状态，不需要另外配对。",
        "err.read": "读取失败：{m}",
        "none.1": "这个会话不属于任何调度员的小队，所以这里没有看板。",
        "none.2": "想用合奏：新建会话，智能体选「调度员」，一句话交代任务。之后调度员和它派出的成员会话，都会在各自的「合奏」标签里显示这支小队。"
      },
      en: {
        "tab.title": "Ensemble",
        you: "You",
        dispatcher: "Dispatcher",
        monitor: "Monitor",
        "role.user": "User",
        "role.dispatcher": "One-line tasking · reports milestones",
        "role.monitor": "Board monitor (makes no model calls)",
        "verify.title": "Verify · {role} round {n}",
        "done.criteria": "Done when: {x}",
        "dur.ms": "{m}m {s}s",
        "dur.s": "{s}s",
        more: "Show more",
        less: "Show less",
        "st.running": "Running",
        "st.queued": "Queued",
        "st.blocked": "Waiting on deps",
        "st.succeeded": "Done",
        "st.failed": "Failed",
        "st.cancelled": "Cancelled",
        "st.needs-takeover": "Needs takeover",
        "vst.suggested": "Awaiting verification",
        "vst.verifying": "Verifying",
        "vst.fixing": "Verification failed · fixing",
        "vst.passed": "Verification passed",
        "vst.failed": "Verification failed",
        "vst.unknown": "No verdict",
        "vst.error": "Verification error",
        "vst.skipped": "No changes · not verified",
        "vst.cancelled": "Verification cancelled",
        "vst.unavailable": "No verifier available",
        "mode.readonly": "Read-only",
        "mode.write": "Writable",
        "mode.auto": "Auto",
        "ov.approvals": "Pending approvals {n}",
        "ov.approve": "Approve",
        "ov.reject": "Reject",
        "ov.ap.member": "Member @{role}",
        "ov.ap.cmd": "Command",
        "ov.drafts": "Requests awaiting your confirmation {n}",
        "ov.newteam": "New team: {name}",
        "ov.delteam": "Delete team: {name}",
        "ov.riskytask": "High-risk task: {name}",
        "ov.memberchg": "Member / permission change: {name}",
        "ov.wtmerge": "Merge worktree: {name}",
        "ov.wtdiscard": "Discard worktree: {name}",
        "ov.req.other": "Pending request: {name}",
        "ov.clamped": ", tightened",
        "ov.confirm": "Confirm",
        "ov.confirm.delete": "Confirm delete",
        "ov.confirm.risky": "Confirm run",
        "ov.confirm.change": "Confirm change",
        "ov.confirm.merge": "Confirm merge",
        "ov.confirm.wtdiscard": "Confirm discard",
        "ov.confirm.generic": "Confirm",
        "ov.confirm.edited": "Save & confirm",
        "ov.edit": "Edit",
        "ov.doneedit": "Close editor",
        "ov.discard": "Discard",
        "ov.field.name": "Team name",
        "ov.field.project": "Workspace",
        "ov.field.desc": "Description",
        "ov.field.verify": "Verification",
        "ov.field.rounds": "Max rounds",
        "ov.field.wt": "Git Worktree isolation",
        "ov.field.strategy": "Merge strategy",
        "ov.field.msg": "Commit message",
        "ov.req.reason": "Reason: {x}",
        "ov.req.reasons": "Risk triggers: {x}",
        "ov.req.target": "Target: {x}",
        "ov.req.add": "Add: {x}",
        "ov.req.modes": "Mode changes: {x}",
        "ov.req.verify": "Verification: {x}",
        "ov.req.files": "Files: {x}",
        "ov.req.conflicts": "Conflicts: {x}",
        "wt.active": "Worktree",
        "wt.merged": "Merged",
        "wt.discarded": "Discarded",
        "wt.diff": "Inspect Diff",
        "wt.hidediff": "Hide Diff",
        "wt.merge": "Merge",
        "wt.squash": "Squash",
        "wt.patch": "Patch / PR",
        "wt.discard": "Discard",
        "wt.loading": "Inspecting worktree…",
        "wt.mergeable": "Clean merge ({n} files)",
        "wt.conflict": "Merge conflict: {x}",
        "wt.maindirty": "Main checkout has uncommitted changes",
        "wt.nodiff": "No file changes yet",
        "wt.patchok": "Patch saved: {p}",
        "wt.mergeok": "Merged into main ({c})",
        "wt.discardok": "Discarded worktree changes",
        "wt.err": "Worktree action failed: {e}",
        "wt.truncated": "(Diff truncated)",
        "ov.goal": "Goal",
        "ov.nogoal": "No goal yet: tell the dispatcher what you want and it will assign work.",
        "ov.tasksdone": "{a} / {b} tasks done",
        "ov.threads": "Threads {n}",
        "ov.nothreads.member": "This member has no threads yet.",
        "ov.nothreads": "No threads yet: they appear once the dispatcher assigns the first task.",
        "ov.notpassed": "Not passed",
        "ov.done": "Done",
        "ov.current": "Current session",
        "ov.open": "Open chat / trajectory →",
        "ov.unverified": "Not verified yet",
        "ov.verifyby": "Hand to @{role} to verify",
        "ov.showall": "Show all {n} threads",
        "ov.team": "Team",
        "ov.dispatching": "Dispatching",
        "ov.standby": "Standing by",
        "ov.silent": "Nothing said yet",
        "ov.all": "All",
        "bd.search": "Search posts…",
        "bd.filter": "Filter ▾",
        "bd.notags": "No tags yet",
        "bd.anysender": "Any sender",
        "bd.anyrecipient": "Any recipient",
        "bd.follow": "Follow",
        "bd.nomatch": "No posts match the filters.",
        "bd.empty": "No posts yet.",
        "mb.here": "This session",
        "mb.verifier": "Verifier",
        "mb.resident": "Resident",
        "mb.temp": "Temporary",
        "mb.load": "running {r} · queued {q}",
        "mb.chat": "Chat →",
        "mb.search": "Search members…",
        "mb.dispatcher": "Dispatcher · {role}",
        "mb.team": "Team {n}",
        "g.start": "Back to start",
        "g.prev": "Previous",
        "g.pause": "Pause",
        "g.play": "Play",
        "g.next": "Next",
        "g.progress": "Replay progress",
        "g.summary": "{cur}/{total} · {total} posts over {dur}",
        "g.live": "Live",
        "g.stage": "Stage",
        "g.mentions": "Mentions",
        "g.dag": "Workflow",
        "dag.aria": "Task dependency DAG",
        "dag.wave": "Stage {n}",
        "dag.empty": "No tasks yet: once the dispatcher creates tasks with dependsOn or a workflow, dependency stages appear here.",
        "dag.waiting": "Waiting on: {x}",
        "dag.handoff": "Upstream handoff",
        "dag.files": "{n} files",
        "dag.failed": "Halted by dep: {x}",
        "dag.summary": "{n} tasks · {e} deps · {w} stages",
        "g.pacing": "Pacing",
        "g.even": "Pacing: even",
        "g.real": "Pacing: real intervals",
        "g.speed": "Speed",
        "lg.done": "Done",
        "lg.running": "Running",
        "lg.waiting": "Waiting",
        "lg.error": "Error",
        "lg.msg": "♪ Message",
        "lg.idle": "Idle",
        "tip.open": "Click to open this member's session",
        "tip.last": "Latest: ",
        "lg.drag": "Drag people to rearrange",
        "stage.aria": "Orchestra stage graph",
        "stage.verify": "Verification",
        "stage.bench": "Bench",
        "stage.more": "{label} +{n} more",
        "stage.podium": "@Dispatcher · {a} / {b} done",
        "staff.aria": "Score timeline",
        "mentions.aria": "Mention graph",
        "err.open": "Could not open the session: {e}",
        "err.confirm": "Confirmation failed: {e}",
        "err.op": "Action failed: {e}",
        "ok.verify": "Handed to {role} for verification",
        "err.verify": "Verification was not dispatched: {e}",
        "live.on": "Live",
        "live.idle": "Idle",
        "auto.on": "Auto-approve",
        "auto.dispatcher": "Dispatcher-supervised",
        "auto.dispatcher.tip": `Dispatcher-supervised: a risky member command that stays within the dispatcher's own rights (inside its working directory, something the dispatcher could run itself) is let through by the dispatcher and recorded; anything beyond goes to you to approve or reject. Read-only / write-scope checks still apply. Tell the dispatcher "restore approvals" to turn it off.`,
        "auto.tip": 'Full-auto approvals: risky member commands are let through without asking you, and every pass is recorded in the feed and the audit log. Read-only / write-scope checks still apply. Tell the dispatcher "restore approvals" to turn it off.',
        "tab.overview": "Overview",
        "tab.board": "Board",
        "tab.members": "Members",
        "tab.graph": "Graph",
        "tab.audit": "Audit",
        "launch.title": "Start an Ensemble Dispatcher",
        "launch.placeholder": "Optional: enter a one-line goal to start right away…",
        "launch.btn": "Start Dispatcher",
        "launch.busy": "Starting…",
        "launch.ok": "Dispatcher session started: {id}",
        "launch.err": "Failed to start: {e}",
        "launch.hint": "Tip: you can also type /ensemble in any chat to launch, or /approve, /reject, /mode for quick control.",
        "tm.new": "+ New team",
        "tm.edit": "Edit team",
        "tm.addmember": "+ Add member",
        "tm.editmember": "Edit",
        "tm.removemember": "Remove",
        "tm.save": "Save",
        "tm.cancel": "Cancel",
        "tm.create": "Create team",
        "tm.disable": "Disable",
        "tm.enable": "Enable",
        "tm.disabled": "Disabled",
        "tm.role": "Role",
        "tm.mode": "Mode",
        "tm.globs": "Write globs (comma-separated)",
        "tm.provider": "Provider",
        "tm.model": "Model",
        "tm.lifecycle": "Lifecycle",
        "tm.cwd": "Working dir (optional)",
        "tm.verifier": "Verifier (read-only)",
        "tm.saved": "Team settings saved",
        "tm.created": "Team created: {name}",
        "tm.err": "Save failed: {e}",
        "tm.v.off": "Off",
        "tm.v.suggest": "Suggest",
        "tm.v.auto": "Auto",
        "au.all": "All",
        "au.approvals": "Approvals",
        "au.logs": "Audit log",
        "au.prefs": "Governance",
        "au.search": "Search commands, roles, actions…",
        "au.mode.title": "Session approval mode",
        "au.mode.ask": "Manual (ask)",
        "au.mode.dispatcher": "Dispatcher-supervised",
        "au.mode.auto": "Full auto",
        "au.mode.ok": "Approval mode set to {m}",
        "au.prefs.title": "Quiet-report preferences (Tier-2 relaxable only)",
        "au.pref.disable_team": "Do not require chat recap when disabling a team",
        "au.pref.quiet_approvals": "Do not announce every settled approval in chat",
        "au.prefs.saved": "Governance preferences updated",
        "au.empty.approvals": "No settled approval records yet.",
        "au.empty.logs": "No audit records yet. This lists dispatcher-side actions (Tier 2 / 3 operations, dispatcher or full-auto passes, mode changes, budget trips) and approval decisions; your own merges / discards on the board are not audited.",
        "au.st.allowed": "Allowed",
        "au.st.denied": "Denied",
        "au.by": "By: {by}",
        "au.tier": "Tier {n}",
        "au.slash.hint": "Slash commands: /ensemble · /approve · /reject · /mode ask|dispatcher|auto",
        loading: "Connecting…",
        unauth: "No read access: open this page from the link DSH printed at startup (the one with ?token=). Ensemble follows DSH sign-in; there is no separate pairing.",
        "err.read": "Read failed: {m}",
        "none.1": "This session is not part of any dispatcher's team, so there is no board here.",
        "none.2": 'To use Ensemble: start a new session, pick the "Dispatcher" agent and describe the task in one sentence. The dispatcher and the member sessions it spawns will each show the team in their own Ensemble tab.'
      }
    };
    var TAG_EN = {
      自动放行: "Auto-approved",
      调度员放行: "Dispatcher-approved",
      派单: "Dispatch",
      插话: "Note",
      取消: "Cancel",
      改派: "Reassign",
      交验收: "Verify",
      复验: "Re-verify",
      验收问题: "Issues",
      完成: "Done",
      失败: "Failed",
      监控: "Monitor",
      路径重叠: "Path overlap",
      请求审批: "Approval request",
      审批决定: "Approval decision",
      新成员: "New member",
      移除成员: "Member removed",
      受阻: "Blocked",
      部分完成: "Partial",
      通过: "Passed",
      未通过: "Not passed",
      无结论: "No verdict",
      汇报: "Report",
      验收: "Verification",
      合并分支: "Merged branch",
      丢弃分支: "Discarded branch",
      导出补丁: "Exported patch",
      产物交接: "Handoff",
      等待依赖: "Waiting on deps",
      依赖失败: "Dep failed"
    };
    var SRV_EN = [
      [/^负责：/, "Owns: "],
      [/^不要碰：/, "Must not touch: "],
      [/^完成标准：/, "Done when: "],
      [/^改了：/, "Changed:"],
      [/^没做完：/, "Unfinished: "],
      [/^超出范围：/, "Out of scope: "],
      [/^问题：/, "Problems:"],
      [/^测试：/, "Tests: "],
      [/^新增成员 /, "Member added "],
      [/^移除成员 /, "Member removed "],
      [/^用户消息$/, "User message"],
      [/^回复$/, "Reply"]
    ];
    var langStore = { dsh: null, subs: /* @__PURE__ */ new Set() };
    var hostLang = () => {
      const id = langStore.dsh && langStore.dsh.active;
      const n = id || typeof navigator !== "undefined" && (navigator.languages && navigator.languages[0] || navigator.language) || "";
      return /^zh/i.test(n) ? "zh" : "en";
    };
    var curLang = hostLang;
    var T = (key, p) => {
      const d = DICT[curLang()];
      const s = d[key] != null ? d[key] : DICT.en[key] != null ? DICT.en[key] : key;
      return p ? s.replace(/\{(\w+)\}/g, (_m, k) => p[k] != null ? String(p[k]) : "") : s;
    };
    var tagLabel = (tag) => curLang() === "en" && TAG_EN[tag] || tag;
    var srvText = (text) => curLang() === "zh" ? text : String(text || "").split("\n").map((ln) => {
      for (const [re, to] of SRV_EN) if (re.test(ln)) return ln.replace(re, to).replace(/、/g, ", ");
      return ln;
    }).join("\n");
    var VST = new Proxy({}, {
      get: (_, k) => typeof k === "string" ? T(`vst.${k}`) : void 0
    });
    var MODE = new Proxy({}, {
      get: (_, k) => typeof k === "string" ? T(`mode.${k}`) : void 0
    });
    var TAG_COLOR = {
      完成: "ok",
      通过: "ok",
      未通过: "bad",
      失败: "bad",
      受阻: "bad",
      验收问题: "bad",
      派单: "acc",
      交验收: "acc",
      复验: "acc",
      监控: "warn",
      路径重叠: "warn",
      请求审批: "warn",
      取消: "bad",
      改派: "warn",
      插话: "acc",
      新成员: "ok",
      移除成员: "warn",
      合并分支: "ok",
      丢弃分支: "warn",
      导出补丁: "acc",
      产物交接: "ok",
      等待依赖: "warn",
      依赖失败: "bad"
    };
    function useLang() {
      const [, force] = (0, import_react2.useState)(0);
      (0, import_react2.useEffect)(() => {
        const f = () => force((n) => n + 1);
        langStore.subs.add(f);
        return () => {
          langStore.subs.delete(f);
        };
      }, []);
      return curLang();
    }

    // src/client/SwarmView.tsx
    var import_react11 = require("react");

    // src/client/components/AuditPanel.tsx
    var import_react4 = require("react");

    // src/client/store.ts
    var import_react3 = require("react");
    var B = "/dispatch-board";
    var POLL_FALLBACK_MS = 3e4;
    var SSE_DEBOUNCE_MS = 150;
    var SSE_EVENTS = ["task", "milestone", "approval", "team", "identity", "monitor", "graph", "audit"];
    var Unauthorized = class extends Error {
    };
    async function api(path, init) {
      const r = await fetch(B + path, { credentials: "same-origin", ...init || {} });
      if (r.status === 401 || r.status === 403) throw new Unauthorized(String(r.status));
      return r.json();
    }
    var q = (actor) => `?actor=${encodeURIComponent(actor)}`;
    var stores = /* @__PURE__ */ new Map();
    function swarmStore(sessionId) {
      let st = stores.get(sessionId);
      if (st) return st;
      st = {
        state: { phase: "loading" },
        subs: /* @__PURE__ */ new Set(),
        stopped: true,
        timer: 0,
        es: null,
        esActor: null,
        esTimer: 0,
        seq: 0,
        inFlight: false,
        pending: false
      };
      st.set = (state) => {
        st.state = state;
        for (const f of st.subs) f();
      };
      st.closeEs = () => {
        clearTimeout(st.esTimer);
        st.esTimer = 0;
        if (st.es) {
          try {
            st.es.close();
          } catch {
          }
          st.es = null;
        }
        st.esActor = null;
      };
      st.scheduleRefresh = () => {
        if (st.stopped || st.esTimer) return;
        st.esTimer = setTimeout(() => {
          st.esTimer = 0;
          if (!st.stopped) st.refresh();
        }, SSE_DEBOUNCE_MS);
      };
      st.connectEs = (actor) => {
        if (st.stopped || !actor || st.esActor === actor) return;
        st.closeEs();
        st.esActor = actor;
        try {
          st.es = new EventSource(B + "/events" + q(actor));
          for (const k of SSE_EVENTS) st.es.addEventListener(k, st.scheduleRefresh);
        } catch {
          st.es = null;
          st.esActor = null;
        }
      };
      st.refresh = async () => {
        if (st.stopped) return;
        if (st.inFlight) {
          st.pending = true;
          return;
        }
        st.inFlight = true;
        const seq = ++st.seq;
        try {
          const sb = await api("/api/session-board?sessionId=" + encodeURIComponent(sessionId));
          if (st.stopped || seq !== st.seq) return;
          if (sb.kind === "none") {
            st.closeEs();
            st.set({ phase: "none" });
            return;
          }
          const actor = sb.actor;
          st.connectEs(actor);
          let teams = sb.teams;
          let tasks = sb.tasks;
          let approvals = sb.approvals;
          let drafts = sb.drafts;
          if (!Array.isArray(teams) || !Array.isArray(tasks) || !Array.isArray(approvals) || !Array.isArray(drafts)) {
            const [t1, t2, a1, d1] = await Promise.all([
              api("/api/teams" + q(actor)),
              api("/api/tasks" + q(actor)),
              api("/api/approvals" + q(actor)),
              api("/api/requests" + q(actor))
            ]);
            if (st.stopped || seq !== st.seq) return;
            teams = t1.items || [];
            tasks = t2.items || [];
            approvals = a1.items || [];
            drafts = d1.items || [];
          }
          const approvalHistory = Array.isArray(sb.approvalHistory) ? sb.approvalHistory : [];
          const audit = Array.isArray(sb.audit) ? sb.audit : [];
          const permissionPrefs = sb.permissionPrefs || null;
          st.set({
            phase: "ready",
            sb,
            actor,
            sessionId,
            teams,
            tasks,
            approvals,
            approvalHistory,
            drafts,
            audit,
            permissionPrefs
          });
        } catch (error) {
          if (!st.stopped && seq === st.seq) {
            st.set(error instanceof Unauthorized ? { phase: "unauth" } : { phase: "error", message: String(error) });
          }
        } finally {
          st.inFlight = false;
          if (st.pending && !st.stopped) {
            st.pending = false;
            st.refresh();
          }
        }
      };
      st.start = () => {
        st.stopped = false;
        st.refresh();
        st.timer = setInterval(st.refresh, POLL_FALLBACK_MS);
      };
      st.stop = () => {
        st.stopped = true;
        clearInterval(st.timer);
        st.closeEs();
        stores.delete(sessionId);
      };
      stores.set(sessionId, st);
      return st;
    }
    function useSwarm(sessionId) {
      const [, force] = (0, import_react3.useState)(0);
      const st = swarmStore(sessionId);
      (0, import_react3.useEffect)(() => {
        const cur = swarmStore(sessionId);
        const f = () => force((n) => n + 1);
        cur.subs.add(f);
        if (cur.subs.size === 1) cur.start();
        else f();
        return () => {
          cur.subs.delete(f);
          if (!cur.subs.size) cur.stop();
        };
      }, [sessionId]);
      return { state: st.state, refresh: st.refresh };
    }

    // src/client/model.ts
    var avUrl = (id) => `${B}/ui/avatars/${encodeURIComponent(id || "violin")}`;
    var clip = (s, n) => {
      const t = String(s || "").replace(/\s+/g, " ").trim();
      return t.length > n ? `${t.slice(0, n - 1)}…` : t;
    };
    var hhmmss = (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(curLang() === "zh" ? "zh-CN" : "en-GB", { hour12: false });
    };
    var dur = (ms) => {
      const s = Math.max(0, Math.round(ms / 1e3));
      return s >= 60 ? T("dur.ms", { m: Math.floor(s / 60), s: s % 60 }) : T("dur.s", { s });
    };
    var mkey = (team, role) => `m:${team}/${role}`;
    var statusText = (t) => DICT.zh[`st.${t}`] ? T(`st.${t}`) : t;
    var dotOf = (t) => t === "running" || t === "verifying" ? "run" : t === "succeeded" ? "ok" : t === "failed" || t === "needs-takeover" ? "bad" : t === "queued" || t === "blocked" ? "wait" : "";
    var reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    function derive(state) {
      const { sb, teams, tasks, sessionId } = state;
      const posts = sb.posts || [];
      const people = /* @__PURE__ */ new Map();
      people.set("user", { key: "user", name: T("you"), role: T("role.user"), avatar: null });
      people.set("dispatcher", {
        key: "dispatcher",
        name: T("dispatcher"),
        role: T("role.dispatcher"),
        avatar: "baton",
        model: sb.dispatcherModel || "",
        session: sb.dispatcherSessionId,
        dispatcher: true
      });
      people.set("monitor", { key: "monitor", name: T("monitor"), role: T("role.monitor"), avatar: null });
      const latestTask = (team, role) => {
        const mine = tasks.filter((t) => t.teamId === team.id && t.role === role && t.workerSessionId);
        mine.sort(
          (a, b) => String(b.startedAt || b.updatedAt || "").localeCompare(String(a.startedAt || a.updatedAt || ""))
        );
        return mine.find((t) => t.status === "running") || mine[0] || null;
      };
      const members = [];
      for (const team of teams) {
        for (const m of team.members || []) {
          const lm = team.load?.members?.[m.role] || {};
          const lt = latestTask(team, m.role);
          const p = {
            key: mkey(team.id, m.role),
            name: m.role,
            role: m.description || "",
            avatar: m.avatar || (m.kind === "verifier" ? "tuning-fork" : "violin"),
            model: (m.provider ? `${m.provider}/` : "") + (m.model || ""),
            mode: m.mode,
            writeGlobs: m.writeGlobs,
            lifecycle: m.lifecycle,
            verifier: m.kind === "verifier",
            team: team.id,
            running: lm.running || 0,
            queued: lm.queued || 0,
            session: lm.sessionId || lt?.workerSessionId || null
          };
          members.push(p);
          people.set(p.key, p);
        }
      }
      const latestBy = /* @__PURE__ */ new Map();
      const counts = /* @__PURE__ */ new Map();
      for (const p of posts) {
        latestBy.set(p.from, p);
        counts.set(p.from, (counts.get(p.from) || 0) + 1);
      }
      const byId = new Map(tasks.map((t) => [t.id, t]));
      const verifyOf = /* @__PURE__ */ new Map();
      for (const t of tasks) {
        if (t.kind === "verify" && t.verifiesTaskId) {
          const l = verifyOf.get(t.verifiesTaskId) || [];
          l.push(t);
          verifyOf.set(t.verifiesTaskId, l);
        }
      }
      const sorted = tasks.slice().sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      const keyOf = (t) => mkey(t.teamId, t.role);
      const threads = [];
      for (const t of sorted) {
        const isV = t.kind === "verify";
        const writer = isV ? byId.get(t.verifiesTaskId) : null;
        const vts = isV ? [] : verifyOf.get(t.id) || [];
        threads.push({
          id: t.id,
          kind: isV ? "verify" : "work",
          task: t,
          title: isV ? T("verify.title", { role: writer?.role || "?", n: t.round || 1 }) : clip(t.goal || t.id, 56),
          desc: isV ? clip(writer?.goal || "", 80) : clip(t.brief?.done ? T("done.criteria", { x: t.brief.done }) : t.prompt || "", 90),
          members: isV ? [keyOf(t), writer ? keyOf(writer) : null].filter(Boolean) : [keyOf(t), ...new Set(vts.map(keyOf))],
          writerId: writer?.id || null,
          hasVerify: !isV && (vts.length > 0 || Boolean(t.verification && t.verification.status && t.verification.status !== "skipped")),
          session: t.workerSessionId || null
        });
      }
      const hereKey = state.sb.kind === "member" ? mkey(state.sb.teamId || state.sb.task?.teamId || "", state.sb.role || "") : null;
      return { people, members, posts, threads, latestBy, counts, byId, hereKey, sessionId };
    }
    function buildDagWaves(tasks) {
      const work = (tasks || []).filter((t) => t && t.kind !== "verify");
      const byId = new Map(work.map((t) => [t.id, t]));
      const memo = /* @__PURE__ */ new Map();
      const visiting = /* @__PURE__ */ new Set();
      const waveOf = (id) => {
        if (memo.has(id)) return memo.get(id);
        if (visiting.has(id)) return 0;
        visiting.add(id);
        const t = byId.get(id);
        const deps = Array.isArray(t?.dependsOn) ? t.dependsOn.filter((d) => byId.has(d)) : [];
        const w = deps.length ? Math.max(...deps.map((d) => waveOf(d) + 1)) : 0;
        visiting.delete(id);
        memo.set(id, w);
        return w;
      };
      const changedCount = (t) => {
        const s = /* @__PURE__ */ new Set();
        for (const c of t?.changes || []) {
          for (const p of [...c.added || [], ...c.modified || [], ...c.deleted || []]) s.add(p);
        }
        for (const f of t?.report?.filesChanged || []) {
          if (f?.path || typeof f === "string") s.add(String(f.path || f));
        }
        return s.size;
      };
      const depState = (up) => {
        if (!up) return "failed";
        if (["failed", "cancelled", "superseded"].includes(up.status)) return "failed";
        if (up.status !== "succeeded") return "pending";
        const vs = up.verification?.status;
        if (vs === "verifying" || vs === "fixing") return "pending";
        if (vs === "failed" || vs === "error") return "failed";
        return "ready";
      };
      const nodes = work.map((t) => ({
        id: t.id,
        stepKey: t.stepKey || null,
        stage: t.stage || null,
        role: t.role || null,
        goal: t.goal || t.id,
        status: t.status || "queued",
        verifyStatus: t.verification?.status || null,
        dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
        blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy : [],
        handoffs: Array.isArray(t.handoffs) ? t.handoffs : [],
        worktreeBranch: t.worktree?.branch || null,
        changedCount: changedCount(t),
        sessionId: t.workerSessionId || null,
        wave: waveOf(t.id),
        task: t
      }));
      const edges = [];
      for (const n of nodes) {
        for (const depId of n.dependsOn) {
          const up = byId.get(depId);
          if (!up) continue;
          edges.push({ from: depId, to: n.id, state: depState(up), filesCount: changedCount(up) });
        }
      }
      const maxWave = nodes.reduce((m, n) => Math.max(m, n.wave), -1);
      const waves = Array.from({ length: maxWave + 1 }, () => []);
      for (const n of nodes) waves[n.wave].push(n);
      return { nodes, edges, waves };
    }
    function replay(model, cursor) {
      const { posts, threads, byId } = model;
      const st = new Map(
        threads.map((t) => [t.id, { dispatched: false, reported: false, verified: false, vDone: false, fail: false }])
      );
      const waiting = /* @__PURE__ */ new Map();
      let last = null;
      for (let i = 0; i < Math.min(cursor, posts.length); i += 1) {
        const p = posts[i];
        last = p;
        const s = p.thread ? st.get(p.thread) : null;
        const t = p.thread ? byId.get(p.thread) : null;
        if (p.kind === "dispatch" && s) {
          s.dispatched = true;
          waiting.set(p.to[0], p.thread);
        } else if (p.kind === "report" && s && t) {
          if (t.kind === "verify") {
            s.dispatched = true;
            s.reported = true;
            s.vDone = true;
            waiting.delete(p.from);
            const w = st.get(t.verifiesTaskId);
            if (w) {
              if (p.tag === "通过") {
                w.verified = true;
                w.fail = false;
              } else if (p.tag === "未通过") w.fail = true;
            }
          } else {
            s.reported = true;
            if (/失败|受阻/.test(p.tag)) s.fail = true;
            waiting.delete(p.from);
          }
        } else if ((p.kind === "verify" || p.kind === "resubmit") && s) {
          waiting.set(p.to[0], p.thread);
        } else if (p.kind === "failed" && s) {
          s.fail = true;
        }
      }
      const prog = /* @__PURE__ */ new Map();
      for (const th of threads) {
        const s = st.get(th.id);
        if (th.kind === "verify") prog.set(th.id, { k: s.vDone ? 1 : 0, n: 1 });
        else {
          const n = th.hasVerify ? 3 : 2;
          prog.set(th.id, {
            k: (s.dispatched ? 1 : 0) + (s.reported ? 1 : 0) + (th.hasVerify ? s.verified ? 1 : 0 : 0),
            n
          });
        }
      }
      return { st, prog, waiting, last };
    }

    // src/client/components/AuditPanel.tsx
    var APPROVAL_ACTIONS = /* @__PURE__ */ new Set(["auto_approved", "dispatcher_approved", "dispatcher_escalated", "approval_decided"]);
    function AuditPanel({ state, go }) {
      const [section, setSection] = (0, import_react4.useState)("all");
      const [qs, setQs] = (0, import_react4.useState)("");
      const [busy, setBusy] = (0, import_react4.useState)(false);
      const curMode = state.sb?.approvalMode || "ask";
      const silent = state.permissionPrefs?.silent || {};
      const relaxable = state.permissionPrefs?.relaxable || ["disable_team", "quiet_approvals"];
      const seenIds = /* @__PURE__ */ new Set();
      const approvalItems = [];
      for (const a of [...state.approvalHistory || []].reverse()) {
        if (a.id) seenIds.add(String(a.id));
        approvalItems.push({
          id: a.id || a.resolvedAt,
          status: a.status === "allowed" ? "allowed" : "denied",
          role: a.role || "",
          toolName: a.toolName || "",
          command: a.command || a.reason || "",
          by: a.by || a.how || "",
          at: a.resolvedAt || a.createdAt || ""
        });
      }
      for (const row of state.audit || []) {
        if (!APPROVAL_ACTIONS.has(row.action)) continue;
        const aid = row.detail?.approvalId ? String(row.detail.approvalId) : "";
        if (aid && seenIds.has(aid)) continue;
        if (aid) seenIds.add(aid);
        const status = row.action === "auto_approved" || row.action === "dispatcher_approved" || row.detail?.status === "allowed" ? "allowed" : "denied";
        approvalItems.push({
          id: row.id || `${row.at}:${row.action}`,
          status,
          role: row.detail?.role || "",
          toolName: row.detail?.toolName || row.action,
          command: row.detail?.command || row.summary || "",
          by: row.detail?.by || row.actor || row.action,
          at: row.at || ""
        });
      }
      approvalItems.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
      const query = qs.trim().toLowerCase();
      const matchApproval = (a) => !query || `${a.role} ${a.toolName} ${a.command} ${a.by} ${a.status}`.toLowerCase().includes(query);
      const matchAudit = (r) => !query || `${r.action} ${r.summary} ${r.actor} ${r.detail?.command || ""} ${r.detail?.role || ""}`.toLowerCase().includes(query);
      const filteredApprovals = approvalItems.filter(matchApproval);
      const filteredAudit = (state.audit || []).filter(matchAudit);
      const switchMode = async (m) => {
        if (m === curMode || busy) return;
        setBusy(true);
        await go.setApprovalMode(m);
        setBusy(false);
      };
      const togglePref = async (key, checked) => {
        setBusy(true);
        await go.setPermissionPrefs({ ...silent, [key]: checked });
        setBusy(false);
      };
      return /* @__PURE__ */ h("div", { "data-sw": "audit-panel" }, /* @__PURE__ */ h("div", { className: "sw-card", style: { marginBottom: 12 }, "data-sw": "governance" }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 8px" } }, T("au.mode.title")), /* @__PURE__ */ h("div", { className: "sw-seg", style: { marginBottom: 8 } }, ["ask", "dispatcher", "auto"].map((m) => /* @__PURE__ */ h(
        "button",
        {
          key: m,
          type: "button",
          className: `sw-btn${curMode === m ? " on" : ""}`,
          "data-set-mode": m,
          disabled: busy,
          onClick: () => switchMode(m)
        },
        m === "ask" ? T("au.mode.ask") : m === "dispatcher" ? T("au.mode.dispatcher") : T("au.mode.auto")
      ))), /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginBottom: 10 } }, T("au.slash.hint")), /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 6px" } }, T("au.prefs.title")), /* @__PURE__ */ h("div", { style: { display: "flex", flexDirection: "column", gap: 6 } }, relaxable.map((key) => /* @__PURE__ */ h("label", { key, className: "sw-check" }, /* @__PURE__ */ h(
        "input",
        {
          type: "checkbox",
          "data-pref-toggle": key,
          checked: Boolean(silent[key]),
          disabled: busy,
          onChange: (e) => togglePref(key, e.target.checked)
        }
      ), /* @__PURE__ */ h("span", null, key === "disable_team" ? T("au.pref.disable_team") : key === "quiet_approvals" ? T("au.pref.quiet_approvals") : key))))), /* @__PURE__ */ h("div", { className: "sw-tools", style: { marginBottom: 10 } }, /* @__PURE__ */ h("div", { className: "sw-seg" }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${section === "all" ? " on" : ""}`,
          "data-audit-tab": "all",
          onClick: () => setSection("all")
        },
        T("au.all")
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${section === "approvals" ? " on" : ""}`,
          "data-audit-tab": "approvals",
          onClick: () => setSection("approvals")
        },
        T("au.approvals"),
        " (",
        filteredApprovals.length,
        ")"
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${section === "logs" ? " on" : ""}`,
          "data-audit-tab": "logs",
          onClick: () => setSection("logs")
        },
        T("au.logs"),
        " (",
        filteredAudit.length,
        ")"
      )), /* @__PURE__ */ h(
        "input",
        {
          type: "search",
          "data-audit-search": "1",
          placeholder: T("au.search"),
          value: qs,
          onChange: (e) => setQs(e.target.value)
        }
      )), (section === "all" || section === "approvals") && /* @__PURE__ */ h("div", { style: { marginBottom: 12 }, "data-sw": "approval-history" }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 6px" } }, T("au.approvals"), " (", filteredApprovals.length, ")"), filteredApprovals.length === 0 ? /* @__PURE__ */ h("div", { className: "sw-empty" }, T("au.empty.approvals")) : filteredApprovals.slice(0, 50).map((a) => /* @__PURE__ */ h("div", { key: a.id, className: "sw-audit-item", "data-approval-hist": a.id }, /* @__PURE__ */ h("div", { className: "sw-row", style: { gap: 6, flexWrap: "wrap" } }, /* @__PURE__ */ h("span", { className: `sw-tag ${a.status === "allowed" ? "ok" : "bad"}` }, a.status === "allowed" ? T("au.st.allowed") : T("au.st.denied")), a.role && /* @__PURE__ */ h("span", { className: "sw-tag" }, "@", a.role), a.toolName && /* @__PURE__ */ h("span", { className: "sw-sub" }, a.toolName), a.by && /* @__PURE__ */ h("span", { className: "sw-sub" }, T("au.by", { by: a.by })), /* @__PURE__ */ h("span", { className: "sw-grow" }), a.at && /* @__PURE__ */ h("span", { className: "sw-sub" }, hhmmss(a.at))), a.command && /* @__PURE__ */ h("div", { style: { marginTop: 4 } }, /* @__PURE__ */ h("code", { className: "sw-cmd" }, clip(a.command, 220)))))), (section === "all" || section === "logs") && /* @__PURE__ */ h("div", { "data-sw": "audit-log" }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 6px" } }, T("au.logs"), " (", filteredAudit.length, ")"), filteredAudit.length === 0 ? /* @__PURE__ */ h("div", { className: "sw-empty" }, T("au.empty.logs")) : filteredAudit.slice(0, 80).map((row) => /* @__PURE__ */ h("div", { key: row.id || `${row.at}:${row.action}`, className: "sw-audit-item", "data-audit-row": row.id }, /* @__PURE__ */ h("div", { className: "sw-row", style: { gap: 6, flexWrap: "wrap" } }, row.tier && /* @__PURE__ */ h("span", { className: "sw-tag acc" }, T("au.tier", { n: row.tier })), /* @__PURE__ */ h("span", { className: "sw-tag" }, row.action), /* @__PURE__ */ h("span", { className: "sw-grow" }), row.at && /* @__PURE__ */ h("span", { className: "sw-sub" }, hhmmss(row.at))), /* @__PURE__ */ h("div", { style: { marginTop: 4, fontSize: 13 } }, row.summary), row.detail?.command && /* @__PURE__ */ h("div", { style: { marginTop: 4 } }, /* @__PURE__ */ h("code", { className: "sw-cmd" }, clip(row.detail.command, 200)))))));
    }

    // src/client/components/Board.tsx
    var import_react6 = require("react");

    // src/client/components/Shared.tsx
    var import_react5 = require("react");
    var CompactCtx = (0, import_react5.createContext)(false);
    function Avatar({
      person,
      busy,
      size,
      onClick
    }) {
      const id = person && person.avatar;
      const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      const [hover, setHover] = (0, import_react5.useState)(false);
      const [fails, setFails] = (0, import_react5.useState)(0);
      const cls = `sw-av${size ? ` ${size}` : ""}${onClick ? " click" : ""}`;
      if (!id) {
        return /* @__PURE__ */ h(
          "span",
          {
            className: cls,
            onClick,
            style: {
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: size === "lg" ? 22 : 14,
              color: "var(--mu)"
            }
          },
          person && person.key === "user" ? T("you") : "◎"
        );
      }
      const base = avUrl(id);
      const play = !reduce && fails < 2 && (busy || hover);
      return /* @__PURE__ */ h(
        "img",
        {
          className: cls,
          alt: "",
          src: play ? base + (fails === 0 ? ".webp" : ".gif") : base,
          onError: () => setFails((n) => n + 1),
          onClick,
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false)
        }
      );
    }
    function inlineMd(s, k) {
      const out = [];
      s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach((part, i) => {
        if (!part) return;
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          out.push(/* @__PURE__ */ h("code", { key: `${k}-${i}` }, part.slice(1, -1)));
        } else if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          out.push(/* @__PURE__ */ h("strong", { key: `${k}-${i}` }, part.slice(2, -2)));
        } else {
          out.push(part);
        }
      });
      return out;
    }
    function Md({ text, clampAt }) {
      const [open, setOpen] = (0, import_react5.useState)(false);
      const lines = String(text || "").split("\n");
      const blocks = [];
      let list = null;
      lines.forEach((ln) => {
        if (/^\s*[-*] /.test(ln)) {
          if (!list) {
            list = [];
            blocks.push({ ul: list });
          }
          list.push(ln.replace(/^\s*[-*] /, ""));
          return;
        }
        list = null;
        if (ln.trim() === "") return;
        blocks.push({ p: ln });
      });
      const long = String(text || "").length > (clampAt || 280) || lines.length > 6;
      const body = blocks.map(
        (b, i) => b.ul ? /* @__PURE__ */ h("ul", { key: i }, b.ul.map((x, j) => /* @__PURE__ */ h("li", { key: j }, inlineMd(x, `${i}-${j}`)))) : /* @__PURE__ */ h("p", { key: i }, inlineMd(b.p || "", i))
      );
      return /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("div", { className: `sw-md${long && !open ? " clamp" : ""}` }, body), long && /* @__PURE__ */ h("button", { type: "button", className: "sw-more", onClick: () => setOpen(!open) }, open ? T("less") : T("more")));
    }
    function useDrag(storeKey) {
      const [off, setOff] = (0, import_react5.useState)(() => {
        try {
          return JSON.parse(localStorage.getItem(storeKey) || "{}") || {};
        } catch {
          return {};
        }
      });
      const svgRef = (0, import_react5.useRef)(null);
      const drag = (0, import_react5.useRef)(null);
      const toSvg = (e) => {
        const svg = svgRef.current;
        if (!svg || !svg.getScreenCTM) return [e.clientX, e.clientY];
        const pt = svg.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const ctm = svg.getScreenCTM();
        if (!ctm) return [e.clientX, e.clientY];
        const p = pt.matrixTransform(ctm.inverse());
        return [p.x, p.y];
      };
      const save = (o) => {
        try {
          localStorage.setItem(storeKey, JSON.stringify(o));
        } catch {
        }
      };
      const bind = (key, onClick) => ({
        onPointerDown: (e) => {
          e.stopPropagation();
          const [x, y] = toSvg(e);
          drag.current = { key, x, y, base: off[key] || [0, 0], moved: false };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
          }
        },
        onPointerMove: (e) => {
          const d = drag.current;
          if (!d || d.key !== key) return;
          const [x, y] = toSvg(e);
          const dx = x - d.x;
          const dy = y - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          d.moved = true;
          setOff((o) => ({ ...o, [key]: [d.base[0] + dx, d.base[1] + dy] }));
        },
        onPointerUp: (e) => {
          const d = drag.current;
          drag.current = null;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
          }
          if (!d) return;
          if (d.moved) {
            setOff((o) => {
              save(o);
              return o;
            });
          } else if (onClick) {
            onClick();
          }
        }
      });
      return {
        off,
        svgRef,
        bind,
        reset: () => {
          setOff({});
          save({});
        }
      };
    }
    var curveOf = (a, b, lift) => {
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const cx = mx + (480 - mx) * 0.25;
      const cy = my - lift - Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.12;
      return [cx, cy];
    };
    var quad = (a, c, b, t) => [
      (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0],
      (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]
    ];

    // src/client/components/Board.tsx
    function Board({ model, go }) {
      const { posts, people, counts } = model;
      const [qs, setQs] = (0, import_react6.useState)("");
      const [from, setFrom] = (0, import_react6.useState)("");
      const [to, setTo] = (0, import_react6.useState)("");
      const [follow, setFollow] = (0, import_react6.useState)(true);
      const [pop, setPop] = (0, import_react6.useState)(false);
      const [tags, setTags] = (0, import_react6.useState)({});
      const endRef = (0, import_react6.useRef)(null);
      const allTags = (0, import_react6.useMemo)(() => [...new Set(posts.map((p) => p.tag).filter(Boolean))], [posts]);
      const off = (t) => tags[t] === false;
      const view = posts.filter(
        (p) => (!from || p.from === from) && (!to || p.to.includes(to)) && !off(p.tag || "") && (!qs || `${p.text} ${p.tag} ${people.get(p.from)?.name || ""}`.toLowerCase().includes(qs.toLowerCase()))
      );
      (0, import_react6.useEffect)(() => {
        if (follow && endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: "end" });
      }, [posts.length, follow]);
      const sessionOf = (p) => {
        const t = p.taskId && model.byId.get(p.taskId);
        return p.from === "dispatcher" || p.from === "user" ? people.get("dispatcher").session : t?.workerSessionId || people.get(p.from)?.session;
      };
      const keys = [...new Set(posts.flatMap((p) => [p.from, ...p.to]))];
      const sel = (val, set, label) => /* @__PURE__ */ h("select", { value: val, onChange: (e) => set(e.target.value), "aria-label": label }, /* @__PURE__ */ h("option", { value: "" }, label), keys.map((k) => /* @__PURE__ */ h("option", { key: k, value: k }, "@", people.get(k)?.name || k)));
      return /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("div", { className: "sw-tools" }, /* @__PURE__ */ h("input", { type: "search", placeholder: T("bd.search"), value: qs, onChange: (e) => setQs(e.target.value) }), /* @__PURE__ */ h("span", { style: { position: "relative" } }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${Object.values(tags).some((v) => v === false) ? " on" : ""}`,
          onClick: () => setPop(!pop)
        },
        T("bd.filter")
      ), pop && /* @__PURE__ */ h("div", { className: "sw-pop" }, allTags.length === 0 ? /* @__PURE__ */ h("span", { className: "sw-sub" }, T("bd.notags")) : allTags.map((t) => /* @__PURE__ */ h("label", { key: t }, /* @__PURE__ */ h("input", { type: "checkbox", checked: !off(t), onChange: () => setTags({ ...tags, [t]: off(t) }) }), "[", tagLabel(t), "]")))), sel(from, setFrom, T("bd.anysender")), sel(to, setTo, T("bd.anyrecipient")), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${follow ? " on" : ""}`,
          onClick: () => setFollow(!follow),
          "aria-pressed": follow
        },
        (follow ? "● " : "○ ") + T("bd.follow")
      )), /* @__PURE__ */ h("div", { className: "sw-chips", style: { marginTop: 0, marginBottom: 6 } }, [...counts.entries()].map(([k, c]) => /* @__PURE__ */ h(
        "button",
        {
          key: k,
          type: "button",
          className: `sw-chip${from === k ? " on" : ""}`,
          onClick: () => setFrom(from === k ? "" : k)
        },
        /* @__PURE__ */ h(Avatar, { person: people.get(k) }),
        "@",
        people.get(k)?.name || k,
        " ",
        /* @__PURE__ */ h("span", { className: "c" }, c)
      ))), view.length === 0 && /* @__PURE__ */ h("div", { className: "sw-empty" }, posts.length ? T("bd.nomatch") : T("bd.empty")), view.map((p) => {
        const sid = sessionOf(p);
        const who = people.get(p.from);
        return /* @__PURE__ */ h("div", { key: p.n, className: "sw-post", "data-post": p.n }, /* @__PURE__ */ h(Avatar, { person: who, onClick: sid ? () => go.open(sid) : void 0 }), /* @__PURE__ */ h("div", { className: "sw-grow" }, /* @__PURE__ */ h("div", { className: "hd" }, /* @__PURE__ */ h("span", { className: "who" }, "@", who?.name || p.from), /* @__PURE__ */ h("span", { className: "meta" }, "→ ", p.to.map((k) => `@${people.get(k)?.name || k}`).join(", ")), /* @__PURE__ */ h("span", { className: "meta" }, "#", p.n, " · ", hhmmss(p.at)), p.tag && /* @__PURE__ */ h("span", { className: `sw-tag ${TAG_COLOR[p.tag] || ""}` }, "[", tagLabel(p.tag), "]")), /* @__PURE__ */ h(Md, { text: srvText(p.text) })));
      }), /* @__PURE__ */ h("div", { ref: endRef }));
    }

    // src/client/components/Members.tsx
    var import_react7 = require("react");
    function parseGlobs(raw) {
      const list = String(raw || "").split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
      return list.length ? list : void 0;
    }
    function emptyMemberDraft(role = "") {
      return {
        role,
        description: "",
        mode: "write",
        writeGlobs: "",
        provider: "",
        model: "",
        lifecycle: "ephemeral",
        cwd: "",
        kind: ""
      };
    }
    function toMemberPayload(d) {
      const verifier = d.kind === "verifier";
      const mode = verifier ? "readonly" : d.mode || "write";
      return {
        role: String(d.role || "").trim(),
        description: String(d.description || "").trim() || void 0,
        mode,
        writeGlobs: mode === "write" ? parseGlobs(d.writeGlobs) : void 0,
        provider: String(d.provider || "").trim() || void 0,
        model: String(d.model || "").trim() || void 0,
        lifecycle: d.lifecycle === "resident" ? "resident" : "ephemeral",
        cwd: String(d.cwd || "").trim() || void 0,
        kind: verifier ? "verifier" : void 0
      };
    }
    function Members({ model, state, go }) {
      const { members, people, latestBy } = model;
      const [qs, setQs] = (0, import_react7.useState)("");
      const [opts, setOpts] = (0, import_react7.useState)(null);
      const [creatingTeam, setCreatingTeam] = (0, import_react7.useState)(false);
      const [newTeam, setNewTeam] = (0, import_react7.useState)({
        name: "",
        description: "",
        project: "",
        verifyPolicy: "off",
        verifyMaxRounds: 2,
        worktreeIsolation: false,
        members: [emptyMemberDraft("fixer")]
      });
      const [editingTeam, setEditingTeam] = (0, import_react7.useState)({});
      const [addingMember, setAddingMember] = (0, import_react7.useState)({});
      const [editingMember, setEditingMember] = (0, import_react7.useState)({});
      const [busy, setBusy] = (0, import_react7.useState)(false);
      const ensureOptions = async () => {
        if (opts) return opts;
        const res = await go.loadOptions();
        const loaded = res?.options || { workspaces: [], models: [] };
        setOpts(loaded);
        return loaded;
      };
      const openCreateTeam = async () => {
        const next = !creatingTeam;
        setCreatingTeam(next);
        if (!next) return;
        const loaded = await ensureOptions();
        if (!newTeam.project && loaded.workspaces?.[0]?.path) {
          setNewTeam((prev) => ({ ...prev, project: prev.project || loaded.workspaces[0].path }));
        }
      };
      const submitCreateTeam = async () => {
        const name = String(newTeam.name || "").trim();
        const cleanMembers = (newTeam.members || []).map(toMemberPayload).filter((m) => m.role);
        if (!name || !cleanMembers.length) return;
        setBusy(true);
        const r = await go.createTeam({
          name,
          description: String(newTeam.description || "").trim() || void 0,
          project: String(newTeam.project || "").trim() || void 0,
          verify: { policy: newTeam.verifyPolicy || "off", maxRounds: Number(newTeam.verifyMaxRounds) || 2 },
          worktreeIsolation: Boolean(newTeam.worktreeIsolation),
          members: cleanMembers
        });
        setBusy(false);
        if (r?.ok) {
          setCreatingTeam(false);
          setNewTeam({
            name: "",
            description: "",
            project: opts?.workspaces?.[0]?.path || "",
            verifyPolicy: "off",
            verifyMaxRounds: 2,
            worktreeIsolation: false,
            members: [emptyMemberDraft("fixer")]
          });
        }
      };
      const toggleEditTeam = (team) => {
        if (editingTeam[team.id]) {
          setEditingTeam((prev) => {
            const next = { ...prev };
            delete next[team.id];
            return next;
          });
          return;
        }
        setEditingTeam((prev) => ({
          ...prev,
          [team.id]: {
            name: team.name || team.id,
            description: team.description || "",
            verifyPolicy: team.verify?.policy || "off",
            verifyMaxRounds: Number(team.verify?.maxRounds) || 2,
            worktreeIsolation: Boolean(team.worktreeIsolation)
          }
        }));
      };
      const saveEditTeam = async (team) => {
        const ed = editingTeam[team.id];
        if (!ed) return;
        setBusy(true);
        const r = await go.updateTeam(team.id, {
          name: String(ed.name || "").trim() || team.name,
          description: String(ed.description || "").trim() || void 0,
          verify: { policy: ed.verifyPolicy || "off", maxRounds: Number(ed.verifyMaxRounds) || 2 },
          worktreeIsolation: Boolean(ed.worktreeIsolation)
        });
        setBusy(false);
        if (r?.ok) toggleEditTeam(team);
      };
      const toggleAddMember = async (team) => {
        if (addingMember[team.id]) {
          setAddingMember((prev) => {
            const next = { ...prev };
            delete next[team.id];
            return next;
          });
          return;
        }
        await ensureOptions();
        setAddingMember((prev) => ({ ...prev, [team.id]: emptyMemberDraft("") }));
      };
      const saveAddMember = async (team) => {
        const d = addingMember[team.id];
        const payload = toMemberPayload(d);
        if (!payload.role) return;
        setBusy(true);
        const r = await go.updateTeam(team.id, { members: [...team.members || [], payload] });
        setBusy(false);
        if (r?.ok) toggleAddMember(team);
      };
      const toggleEditMember = async (team, rawMember) => {
        const key = `${team.id}/${rawMember.role}`;
        if (editingMember[key]) {
          setEditingMember((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          return;
        }
        await ensureOptions();
        setEditingMember((prev) => ({
          ...prev,
          [key]: {
            role: rawMember.role,
            description: rawMember.description || "",
            mode: rawMember.mode || "write",
            writeGlobs: Array.isArray(rawMember.writeGlobs) ? rawMember.writeGlobs.join(", ") : "",
            provider: rawMember.provider || "",
            model: rawMember.model || "",
            lifecycle: rawMember.lifecycle || "ephemeral",
            cwd: rawMember.cwd || "",
            kind: rawMember.kind || ""
          }
        }));
      };
      const saveEditMember = async (team, role) => {
        const key = `${team.id}/${role}`;
        const ed = editingMember[key];
        if (!ed) return;
        const updated = toMemberPayload(ed);
        const nextMembers = (team.members || []).map((x) => x.role === role ? { ...x, ...updated, role } : x);
        setBusy(true);
        const r = await go.updateTeam(team.id, { members: nextMembers });
        setBusy(false);
        if (r?.ok) {
          setEditingMember((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      };
      const removeMember = async (team, role) => {
        const nextMembers = (team.members || []).filter((x) => x.role !== role);
        setBusy(true);
        await go.updateTeam(team.id, { members: nextMembers });
        setBusy(false);
      };
      const hit = (m) => !qs || `${m.name} ${m.role} ${m.model}`.toLowerCase().includes(qs.toLowerCase());
      const disp = people.get("dispatcher");
      const line = (k) => {
        const p = latestBy.get(k);
        return p ? `#${p.n} · ${clip(p.text.replace(/[*`]/g, ""), 140)}` : T("ov.silent");
      };
      const renderMemberFields = (draft, onChange, { editableRole = false } = {}) => /* @__PURE__ */ h("div", { className: "sw-fgrid" }, editableRole && /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.role")), /* @__PURE__ */ h("input", { value: draft.role, placeholder: "fixer", onChange: (e) => onChange({ role: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.mode")), /* @__PURE__ */ h(
        "select",
        {
          value: draft.kind === "verifier" ? "readonly" : draft.mode,
          disabled: draft.kind === "verifier",
          onChange: (e) => onChange({ mode: e.target.value })
        },
        /* @__PURE__ */ h("option", { value: "readonly" }, T("mode.readonly")),
        /* @__PURE__ */ h("option", { value: "write" }, T("mode.write")),
        /* @__PURE__ */ h("option", { value: "auto" }, T("mode.auto"))
      )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.globs")), /* @__PURE__ */ h(
        "input",
        {
          value: draft.writeGlobs,
          disabled: draft.mode !== "write" || draft.kind === "verifier",
          placeholder: "src/**, tests/**",
          onChange: (e) => onChange({ writeGlobs: e.target.value })
        }
      )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.provider")), /* @__PURE__ */ h("input", { value: draft.provider, onChange: (e) => onChange({ provider: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.model")), /* @__PURE__ */ h("input", { list: "sw-model-opts", value: draft.model, onChange: (e) => onChange({ model: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.lifecycle")), /* @__PURE__ */ h("select", { value: draft.lifecycle, onChange: (e) => onChange({ lifecycle: e.target.value }) }, /* @__PURE__ */ h("option", { value: "ephemeral" }, T("mb.temp")), /* @__PURE__ */ h("option", { value: "resident" }, T("mb.resident")))), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.cwd")), /* @__PURE__ */ h("input", { value: draft.cwd, onChange: (e) => onChange({ cwd: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.desc")), /* @__PURE__ */ h("input", { value: draft.description, onChange: (e) => onChange({ description: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-check", style: { alignSelf: "end", paddingBottom: 4 } }, /* @__PURE__ */ h(
        "input",
        {
          type: "checkbox",
          checked: draft.kind === "verifier",
          onChange: (e) => onChange({
            kind: e.target.checked ? "verifier" : "",
            ...e.target.checked ? { mode: "readonly" } : {}
          })
        }
      ), /* @__PURE__ */ h("span", null, T("tm.verifier"))));
      const card = (m, teamObj, rawMember) => {
        const editKey = teamObj && rawMember ? `${teamObj.id}/${rawMember.role}` : "";
        const ed = editKey ? editingMember[editKey] : null;
        return /* @__PURE__ */ h(
          "div",
          {
            key: m.key,
            className: `sw-card${model.hereKey === m.key ? " here" : ""}`,
            style: { marginBottom: 8 },
            "data-member": m.name
          },
          /* @__PURE__ */ h("div", { className: "sw-row", style: { alignItems: "flex-start" } }, /* @__PURE__ */ h(Avatar, { person: m, busy: (m.running || 0) > 0, onClick: m.session ? () => go.open(m.session) : void 0 }), /* @__PURE__ */ h("div", { className: "sw-grow" }, /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h("b", null, "@", m.name), model.hereKey === m.key && /* @__PURE__ */ h("span", { className: "sw-tag acc" }, T("mb.here")), m.verifier && /* @__PURE__ */ h("span", { className: "sw-tag" }, T("mb.verifier")), m.model && /* @__PURE__ */ h("span", { className: "sw-tag" }, m.model)), /* @__PURE__ */ h("div", { className: "sw-sub" }, m.role), m.mode && /* @__PURE__ */ h("div", { className: "sw-sub" }, (MODE[m.mode] || m.mode) + (m.writeGlobs && m.writeGlobs.length ? `(${m.writeGlobs.join(",")})` : "") + " · " + (m.lifecycle === "resident" ? T("mb.resident") : T("mb.temp")) + " · " + T("mb.load", { r: m.running, q: m.queued })), /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 4 } }, line(m.key))), teamObj && rawMember && [
            /* @__PURE__ */ h(
              "button",
              {
                key: "edit",
                type: "button",
                className: "sw-btn",
                "data-member-edit": editKey,
                onClick: () => toggleEditMember(teamObj, rawMember)
              },
              ed ? T("tm.cancel") : T("tm.editmember")
            ),
            /* @__PURE__ */ h(
              "button",
              {
                key: "rm",
                type: "button",
                className: "sw-btn rej",
                "data-member-remove": editKey,
                disabled: busy,
                onClick: () => removeMember(teamObj, rawMember.role)
              },
              T("tm.removemember")
            )
          ], /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              className: "sw-btn go",
              disabled: !m.session || m.session === state.sessionId,
              onClick: () => go.open(m.session)
            },
            m.session === state.sessionId ? T("ov.current") : T("mb.chat")
          )),
          ed && /* @__PURE__ */ h("div", { className: "sw-form", "data-member-editor": editKey }, renderMemberFields(
            ed,
            (patch) => setEditingMember((prev) => ({ ...prev, [editKey]: { ...prev[editKey], ...patch } }))
          ), /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              className: "sw-btn go",
              "data-member-save": editKey,
              disabled: busy,
              onClick: () => saveEditMember(teamObj, rawMember.role)
            },
            T("tm.save")
          ), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", onClick: () => toggleEditMember(teamObj, rawMember) }, T("tm.cancel"))))
        );
      };
      const teamsList = state.teams || [];
      return /* @__PURE__ */ h("div", null, opts && /* @__PURE__ */ h("datalist", { id: "sw-model-opts" }, (opts.models || []).map((m, i) => /* @__PURE__ */ h("option", { key: i, value: m.model }))), opts && /* @__PURE__ */ h("datalist", { id: "sw-ws-opts" }, (opts.workspaces || []).map((w, i) => /* @__PURE__ */ h("option", { key: i, value: w.path }, w.label))), /* @__PURE__ */ h("div", { className: "sw-tools" }, /* @__PURE__ */ h("input", { type: "search", placeholder: T("mb.search"), value: qs, onChange: (e) => setQs(e.target.value) }), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn go", "data-team-create-btn": "1", onClick: openCreateTeam }, creatingTeam ? T("tm.cancel") : T("tm.new"))), creatingTeam && /* @__PURE__ */ h("div", { className: "sw-card", style: { marginBottom: 12 }, "data-team-create-form": "1" }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 8px" } }, T("tm.create")), /* @__PURE__ */ h("div", { className: "sw-fgrid" }, /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.name")), /* @__PURE__ */ h(
        "input",
        {
          value: newTeam.name,
          placeholder: "repo-team",
          onChange: (e) => setNewTeam((p) => ({ ...p, name: e.target.value }))
        }
      )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.project")), /* @__PURE__ */ h(
        "input",
        {
          list: "sw-ws-opts",
          value: newTeam.project,
          onChange: (e) => setNewTeam((p) => ({ ...p, project: e.target.value }))
        }
      )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.verify")), /* @__PURE__ */ h(
        "select",
        {
          value: newTeam.verifyPolicy,
          onChange: (e) => setNewTeam((p) => ({ ...p, verifyPolicy: e.target.value }))
        },
        /* @__PURE__ */ h("option", { value: "off" }, T("tm.v.off")),
        /* @__PURE__ */ h("option", { value: "suggest" }, T("tm.v.suggest")),
        /* @__PURE__ */ h("option", { value: "auto" }, T("tm.v.auto"))
      )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.rounds")), /* @__PURE__ */ h(
        "input",
        {
          type: "number",
          min: 1,
          max: 3,
          value: newTeam.verifyMaxRounds,
          onChange: (e) => setNewTeam((p) => ({ ...p, verifyMaxRounds: Number(e.target.value) || 2 }))
        }
      ))), /* @__PURE__ */ h("label", { className: "sw-field", style: { marginTop: 6 } }, /* @__PURE__ */ h("span", null, T("ov.field.desc")), /* @__PURE__ */ h(
        "input",
        {
          value: newTeam.description,
          onChange: (e) => setNewTeam((p) => ({ ...p, description: e.target.value }))
        }
      )), /* @__PURE__ */ h("label", { className: "sw-check", style: { marginTop: 6 } }, /* @__PURE__ */ h(
        "input",
        {
          type: "checkbox",
          checked: Boolean(newTeam.worktreeIsolation),
          onChange: (e) => setNewTeam((p) => ({ ...p, worktreeIsolation: e.target.checked }))
        }
      ), /* @__PURE__ */ h("span", null, T("ov.field.wt"))), /* @__PURE__ */ h("div", { style: { marginTop: 8, display: "flex", flexDirection: "column", gap: 8 } }, (newTeam.members || []).map((md, idx) => /* @__PURE__ */ h("div", { key: idx, className: "sw-fmember" }, renderMemberFields(
        md,
        (patch) => setNewTeam((p) => ({
          ...p,
          members: p.members.map((x, i) => i === idx ? { ...x, ...patch } : x)
        })),
        { editableRole: true }
      ), newTeam.members.length > 1 && /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn rej",
          onClick: () => setNewTeam((p) => ({
            ...p,
            members: p.members.filter((_, i) => i !== idx)
          }))
        },
        T("tm.removemember")
      ))))), /* @__PURE__ */ h("div", { className: "sw-row", style: { marginTop: 8 } }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn",
          onClick: () => setNewTeam((p) => ({ ...p, members: [...p.members, emptyMemberDraft("")] }))
        },
        T("tm.addmember")
      ), /* @__PURE__ */ h("span", { className: "sw-grow" }), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn go",
          "data-team-create-submit": "1",
          disabled: busy || !String(newTeam.name || "").trim(),
          onClick: submitCreateTeam
        },
        T("tm.create")
      ), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", onClick: () => setCreatingTeam(false) }, T("tm.cancel")))), hit(disp) && card({ ...disp, role: T("mb.dispatcher", { role: disp.role }), running: 0, queued: 0, mode: null }), teamsList.map((team) => {
        const teamMembers = members.filter((m) => m.team === team.id && hit(m));
        const rawByRole = new Map((team.members || []).map((x) => [x.role, x]));
        const te = editingTeam[team.id];
        const am = addingMember[team.id];
        return /* @__PURE__ */ h("div", { key: team.id, style: { marginTop: 10 }, "data-team-section": team.id }, /* @__PURE__ */ h("div", { className: "sw-row", style: { marginBottom: 6, flexWrap: "wrap" }, "data-team-hdr": team.id }, /* @__PURE__ */ h("b", null, team.name || team.id), /* @__PURE__ */ h("span", { className: "sw-sub" }, team.project), team.enabled === false && /* @__PURE__ */ h("span", { className: "sw-tag warn" }, T("tm.disabled")), team.worktreeIsolation && /* @__PURE__ */ h("span", { className: "sw-tag acc" }, T("wt.active")), team.verify?.policy && team.verify.policy !== "off" && /* @__PURE__ */ h("span", { className: "sw-tag" }, T("ov.field.verify"), ": ", team.verify.policy), /* @__PURE__ */ h("span", { className: "sw-grow" }), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", "data-team-edit": team.id, onClick: () => toggleEditTeam(team) }, te ? T("tm.cancel") : T("tm.edit")), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", "data-member-add": team.id, onClick: () => toggleAddMember(team) }, am ? T("tm.cancel") : T("tm.addmember")), /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            className: `sw-btn${team.enabled === false ? " go" : ""}`,
            "data-team-toggle": team.id,
            disabled: busy,
            onClick: () => go.toggleTeamEnabled(team.id, team.enabled === false)
          },
          team.enabled === false ? T("tm.enable") : T("tm.disable")
        )), te && /* @__PURE__ */ h("div", { className: "sw-form", style: { marginBottom: 8 }, "data-team-editor": team.id }, /* @__PURE__ */ h("div", { className: "sw-fgrid" }, /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.name")), /* @__PURE__ */ h(
          "input",
          {
            value: te.name,
            onChange: (e) => setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], name: e.target.value } }))
          }
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.verify")), /* @__PURE__ */ h(
          "select",
          {
            value: te.verifyPolicy,
            onChange: (e) => setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], verifyPolicy: e.target.value } }))
          },
          /* @__PURE__ */ h("option", { value: "off" }, T("tm.v.off")),
          /* @__PURE__ */ h("option", { value: "suggest" }, T("tm.v.suggest")),
          /* @__PURE__ */ h("option", { value: "auto" }, T("tm.v.auto"))
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.rounds")), /* @__PURE__ */ h(
          "input",
          {
            type: "number",
            min: 1,
            max: 3,
            value: te.verifyMaxRounds,
            onChange: (e) => setEditingTeam((p) => ({
              ...p,
              [team.id]: { ...p[team.id], verifyMaxRounds: Number(e.target.value) || 2 }
            }))
          }
        ))), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.desc")), /* @__PURE__ */ h(
          "input",
          {
            value: te.description,
            onChange: (e) => setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], description: e.target.value } }))
          }
        )), /* @__PURE__ */ h("label", { className: "sw-check" }, /* @__PURE__ */ h(
          "input",
          {
            type: "checkbox",
            checked: Boolean(te.worktreeIsolation),
            onChange: (e) => setEditingTeam((p) => ({
              ...p,
              [team.id]: { ...p[team.id], worktreeIsolation: e.target.checked }
            }))
          }
        ), /* @__PURE__ */ h("span", null, T("ov.field.wt"))), /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            className: "sw-btn go",
            "data-team-save": team.id,
            disabled: busy,
            onClick: () => saveEditTeam(team)
          },
          T("tm.save")
        ), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", onClick: () => toggleEditTeam(team) }, T("tm.cancel")))), am && /* @__PURE__ */ h("div", { className: "sw-form", style: { marginBottom: 8 }, "data-member-add-form": team.id }, renderMemberFields(
          am,
          (patch) => setAddingMember((p) => ({ ...p, [team.id]: { ...p[team.id], ...patch } })),
          { editableRole: true }
        ), /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            className: "sw-btn go",
            "data-member-add-save": team.id,
            disabled: busy || !String(am.role || "").trim(),
            onClick: () => saveAddMember(team)
          },
          T("tm.save")
        ), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", onClick: () => toggleAddMember(team) }, T("tm.cancel")))), teamMembers.map((m) => card(m, team, rawByRole.get(m.name))));
      }), teamsList.length === 0 && /* @__PURE__ */ h("div", { className: "sw-h" }, T("mb.team", { n: 0 })));
    }

    // src/client/components/Overview.tsx
    var import_react8 = require("react");
    function Overview({
      model,
      state,
      go,
      filter,
      setFilter,
      live
    }) {
      const { threads, members, people, latestBy } = model;
      const [openThreads, setOpenThreads] = (0, import_react8.useState)({});
      const [tasksOpen, setTasksOpen] = (0, import_react8.useState)(false);
      const [allThreads, setAllThreads] = (0, import_react8.useState)(false);
      const [wtOpen, setWtOpen] = (0, import_react8.useState)({});
      const [wtData, setWtData] = (0, import_react8.useState)({});
      const [wtBusy, setWtBusy] = (0, import_react8.useState)({});
      const [wtPatchRes, setWtPatchRes] = (0, import_react8.useState)({});
      const [editDrafts, setEditDrafts] = (0, import_react8.useState)({});
      const openDraftEditor = (d) => {
        if (editDrafts[d.id]) {
          setEditDrafts((prev) => {
            const next = { ...prev };
            delete next[d.id];
            return next;
          });
          return;
        }
        const kind = d.kind || "team";
        if (kind === "team") {
          const t = d.team || {};
          setEditDrafts((prev) => ({
            ...prev,
            [d.id]: {
              kind,
              name: t.name || "",
              description: t.description || "",
              project: t.project || "",
              worktreeIsolation: Boolean(t.worktreeIsolation),
              verifyPolicy: t.verify?.policy || "off",
              verifyMaxRounds: Number(t.verify?.maxRounds) || 2,
              members: (t.members || []).map((m) => ({
                role: m.role || "",
                mode: m.mode || "write",
                writeGlobs: Array.isArray(m.writeGlobs) ? m.writeGlobs.join(", ") : "",
                provider: m.provider || "",
                model: m.model || "",
                lifecycle: m.lifecycle || "ephemeral",
                kind: m.kind || "",
                description: m.description || ""
              }))
            }
          }));
        } else if (kind === "member_change") {
          setEditDrafts((prev) => ({
            ...prev,
            [d.id]: {
              kind,
              verifyPolicy: d.verify?.policy || "",
              verifyMaxRounds: Number(d.verify?.maxRounds) || 2,
              members: [...d.add || [], ...d.modes || []].map((m) => ({
                role: m.role || "",
                mode: m.mode || "write",
                writeGlobs: Array.isArray(m.writeGlobs) ? m.writeGlobs.join(", ") : "",
                provider: m.provider || "",
                model: m.model || "",
                lifecycle: m.lifecycle || "ephemeral",
                kind: m.kind || ""
              }))
            }
          }));
        } else if (kind === "worktree_merge") {
          setEditDrafts((prev) => ({
            ...prev,
            [d.id]: {
              kind,
              strategy: d.strategy === "squash" ? "squash" : "merge",
              commitMessage: d.commitMessage || ""
            }
          }));
        }
      };
      const updateDraftField = (id, patch) => {
        setEditDrafts((prev) => ({ ...prev, [id]: { ...prev[id] || {}, ...patch } }));
      };
      const updateDraftMember = (id, idx, patch) => {
        setEditDrafts((prev) => {
          const cur = prev[id];
          if (!cur) return prev;
          const members2 = (cur.members || []).map((m, i) => i === idx ? { ...m, ...patch } : m);
          return { ...prev, [id]: { ...cur, members: members2 } };
        });
      };
      const parseGlobs2 = (raw) => String(raw || "").split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
      const submitEditedDraft = async (d) => {
        const ed = editDrafts[d.id];
        if (!ed) return;
        let payload = {};
        if (ed.kind === "team") {
          payload = {
            name: ed.name,
            description: ed.description,
            project: ed.project,
            worktreeIsolation: Boolean(ed.worktreeIsolation),
            verify: { policy: ed.verifyPolicy || "off", maxRounds: Number(ed.verifyMaxRounds) || 2 },
            members: (ed.members || []).map((m) => ({
              role: m.role,
              mode: m.kind === "verifier" ? "readonly" : m.mode,
              writeGlobs: m.mode === "write" && m.kind !== "verifier" ? parseGlobs2(m.writeGlobs) : void 0,
              provider: m.provider || void 0,
              model: m.model || void 0,
              lifecycle: m.lifecycle || "ephemeral",
              kind: m.kind === "verifier" ? "verifier" : void 0,
              description: m.description || void 0
            }))
          };
        } else if (ed.kind === "member_change") {
          payload = {
            ...ed.verifyPolicy ? { verify: { policy: ed.verifyPolicy, maxRounds: Number(ed.verifyMaxRounds) || 2 } } : {},
            members: (ed.members || []).map((m) => ({
              role: m.role,
              mode: m.kind === "verifier" ? "readonly" : m.mode,
              writeGlobs: m.mode === "write" && m.kind !== "verifier" ? parseGlobs2(m.writeGlobs) : void 0,
              provider: m.provider || void 0,
              model: m.model || void 0,
              lifecycle: m.lifecycle || "ephemeral"
            }))
          };
        } else if (ed.kind === "worktree_merge") {
          payload = {
            strategy: ed.strategy === "squash" ? "squash" : "merge",
            ...ed.commitMessage ? { commitMessage: ed.commitMessage } : {}
          };
        }
        const r = await go.confirmDraftWithEdits(d.id, payload);
        if (r?.ok) {
          setEditDrafts((prev) => {
            const next = { ...prev };
            delete next[d.id];
            return next;
          });
        }
      };
      const toggleWtDiff = async (taskId) => {
        const nextOpen = !wtOpen[taskId];
        setWtOpen((prev) => ({ ...prev, [taskId]: nextOpen }));
        if (!nextOpen) return;
        setWtBusy((prev) => ({ ...prev, [taskId]: true }));
        const res = await go.wtInspect(taskId);
        setWtData((prev) => ({ ...prev, [taskId]: res }));
        setWtBusy((prev) => ({ ...prev, [taskId]: false }));
      };
      const goal = state.sb.goal;
      const work = threads.filter((t) => t.kind === "work");
      const rp = live;
      const doneWork = work.filter((t) => {
        const p = rp.prog.get(t.id);
        return p && p.k >= p.n && !rp.st.get(t.id).fail;
      });
      const shown = threads.filter((t) => !filter || t.members.includes(filter));
      const disp = people.get("dispatcher");
      const lastDisp = latestBy.get("dispatcher");
      const running = threads.some((t) => ["running", "queued", "verifying"].includes(t.task.status));
      return /* @__PURE__ */ h("div", null, state.approvals.length > 0 && /* @__PURE__ */ h("div", { className: "sw-card", "data-sw": "approvals", style: { borderColor: "var(--warn)", marginBottom: 12 } }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 6px" } }, T("ov.approvals", { n: state.approvals.length })), state.approvals.map((a) => /* @__PURE__ */ h(
        "div",
        {
          key: a.id,
          className: "sw-row",
          "data-approval": a.id,
          style: { marginBottom: 8, alignItems: "flex-start" }
        },
        /* @__PURE__ */ h("div", { className: "sw-grow" }, /* @__PURE__ */ h("div", { className: "sw-row", style: { gap: 6, flexWrap: "wrap" } }, /* @__PURE__ */ h("b", null, a.toolName || "tool"), a.role && /* @__PURE__ */ h("span", { className: "sw-tag warn" }, T("ov.ap.member", { role: a.role })), a.taskId && /* @__PURE__ */ h("span", { className: "sw-tag" }, a.taskId)), a.command && /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("code", { className: "sw-cmd", "data-approval-cmd": a.id }, a.command)), a.reason && a.reason !== a.command && /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 2 } }, clip(a.reason, 220))),
        /* @__PURE__ */ h("button", { type: "button", className: "sw-btn go", onClick: () => go.decide(a.id, true) }, T("ov.approve")),
        /* @__PURE__ */ h("button", { type: "button", className: "sw-btn rej", onClick: () => go.decide(a.id, false) }, T("ov.reject"))
      ))), (state.drafts || []).length > 0 && /* @__PURE__ */ h("div", { className: "sw-card", "data-sw": "drafts", style: { borderColor: "var(--warn)", marginBottom: 12 } }, /* @__PURE__ */ h("div", { className: "sw-h", style: { margin: "0 0 6px" } }, T("ov.drafts", { n: state.drafts.length })), state.drafts.map((d) => {
        const sep = curLang() === "zh" ? "、" : ", ";
        const kind = d.kind || "team";
        let title = T("ov.req.other", { name: d.summary || d.id });
        let confirmLabel = T("ov.confirm.generic");
        let confirmCls = "sw-btn go";
        const details = [];
        if (kind === "team") {
          title = T("ov.newteam", { name: d.team?.name || d.id });
          confirmLabel = T("ov.confirm");
          const ms = (d.team?.members || []).map((m) => `${m.role} (${MODE[m.mode] || m.mode}${m.clamped ? T("ov.clamped") : ""})`).join(sep);
          if (ms) details.push({ inline: ms });
          if (d.team?.description) details.push({ line: clip(d.team.description, 160) });
          if (d.team?.worktreeIsolation) details.push({ line: T("wt.active") });
          if (d.notes && d.notes.length) details.push({ line: clip(d.notes.join(" · "), 180) });
        } else if (kind === "worktree_merge") {
          title = T("ov.wtmerge", { name: d.branch || d.taskId || d.id });
          confirmLabel = T("ov.confirm.merge");
          confirmCls = "sw-btn go";
          if (d.goal) details.push({ line: T("ov.req.target", { x: clip(d.goal, 140) }) });
          if (d.files && d.files.length) {
            const fileNames = d.files.map((f) => typeof f === "string" ? f : f?.path || String(f));
            details.push({ line: T("ov.req.files", { x: clip(fileNames.join(sep), 200) }) });
          }
          if (d.conflicts && d.conflicts.length) {
            details.push({ line: T("ov.req.conflicts", { x: clip(d.conflicts.join(sep), 200) }) });
          }
          if (d.reason) details.push({ line: T("ov.req.reason", { x: clip(d.reason, 180) }) });
        } else if (kind === "worktree_discard") {
          title = T("ov.wtdiscard", { name: d.branch || d.taskId || d.id });
          confirmLabel = T("ov.confirm.wtdiscard");
          confirmCls = "sw-btn danger";
          if (d.goal) details.push({ line: T("ov.req.target", { x: clip(d.goal, 140) }) });
          if (d.files && d.files.length) {
            const fileNames = d.files.map((f) => typeof f === "string" ? f : f?.path || String(f));
            details.push({ line: T("ov.req.files", { x: clip(fileNames.join(sep), 200) }) });
          }
          if (d.reason) details.push({ line: T("ov.req.reason", { x: clip(d.reason, 180) }) });
        } else if (kind === "delete_team") {
          title = T("ov.delteam", { name: d.teamName || d.teamId || d.id });
          confirmLabel = T("ov.confirm.delete");
          confirmCls = "sw-btn danger";
          if (d.reason) details.push({ line: T("ov.req.reason", { x: clip(d.reason, 180) }) });
        } else if (kind === "risky_task") {
          title = T("ov.riskytask", { name: clip(d.input?.goal || d.summary || d.id, 90) });
          confirmLabel = T("ov.confirm.risky");
          confirmCls = "sw-btn danger";
          const tgt = [d.input?.team, d.input?.role ? `@${d.input.role}` : ""].filter(Boolean).join(" / ");
          if (tgt) details.push({ line: T("ov.req.target", { x: tgt }) });
          const rs = (d.reasons || []).map(
            (r) => typeof r === "string" ? r : `${r.label || r.id || ""}${r.match ? ` (${r.match})` : ""}`
          ).filter(Boolean).join(sep);
          if (rs) details.push({ line: T("ov.req.reasons", { x: clip(rs, 200) }) });
        } else if (kind === "member_change") {
          title = T("ov.memberchg", { name: d.teamName || d.teamId || d.id });
          confirmLabel = T("ov.confirm.change");
          const adds = (d.add || []).map((m) => `${m.role} (${MODE[m.mode] || m.mode}${m.clamped ? T("ov.clamped") : ""})`).join(sep);
          if (adds) details.push({ line: T("ov.req.add", { x: adds }) });
          const mds = (d.modes || []).map(
            (m) => `${m.role}: ${MODE[m.from] || m.from} → ${MODE[m.mode] || m.mode}${m.writeGlobs && m.writeGlobs.length ? ` [${m.writeGlobs.join(", ")}]` : ""}`
          ).join(sep);
          if (mds) details.push({ line: T("ov.req.modes", { x: mds }) });
          if (d.verify) {
            details.push({
              line: T("ov.req.verify", {
                x: `${d.verify.policy}${d.verify.role ? ` (@${d.verify.role})` : ""}${d.verify.maxRounds ? ` ×${d.verify.maxRounds}` : ""}`
              })
            });
          }
          if (d.reason) details.push({ line: T("ov.req.reason", { x: clip(d.reason, 180) }) });
        } else if (d.reason) {
          details.push({ line: T("ov.req.reason", { x: clip(d.reason, 180) }) });
        }
        const inlineInfo = details.find((x) => x.inline);
        const lines = details.filter((x) => x.line);
        const editable = kind === "team" || kind === "member_change" || kind === "worktree_merge";
        const ed = editDrafts[d.id];
        return /* @__PURE__ */ h("div", { key: d.id, "data-draft": d.id, "data-draft-kind": kind, style: { marginBottom: 10 } }, /* @__PURE__ */ h("div", { className: "sw-row", style: { alignItems: "flex-start" } }, /* @__PURE__ */ h("span", { className: "sw-grow" }, /* @__PURE__ */ h("b", null, title), inlineInfo && " ", inlineInfo && /* @__PURE__ */ h("span", { className: "sw-sub" }, inlineInfo.inline), lines.map((it, idx) => /* @__PURE__ */ h("div", { key: idx, className: "sw-sub" }, it.line))), editable && /* @__PURE__ */ h("button", { type: "button", className: "sw-btn", "data-edit-draft": d.id, onClick: () => openDraftEditor(d) }, ed ? T("ov.doneedit") : T("ov.edit")), ed ? /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            className: confirmCls,
            "data-confirm-edited": d.id,
            onClick: () => submitEditedDraft(d)
          },
          T("ov.confirm.edited")
        ) : /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            className: confirmCls,
            "data-confirm-draft": d.id,
            onClick: () => go.draft(d.id, true)
          },
          confirmLabel
        ), /* @__PURE__ */ h("button", { type: "button", className: "sw-btn rej", onClick: () => go.draft(d.id, false) }, T("ov.discard"))), ed && /* @__PURE__ */ h("div", { className: "sw-form", "data-draft-editor": d.id }, ed.kind === "team" && [
          /* @__PURE__ */ h("div", { key: "meta", className: "sw-fgrid" }, /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.name")), /* @__PURE__ */ h("input", { value: ed.name, onChange: (e) => updateDraftField(d.id, { name: e.target.value }) })), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.project")), /* @__PURE__ */ h(
            "input",
            {
              value: ed.project,
              onChange: (e) => updateDraftField(d.id, { project: e.target.value })
            }
          )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.verify")), /* @__PURE__ */ h(
            "select",
            {
              value: ed.verifyPolicy,
              onChange: (e) => updateDraftField(d.id, { verifyPolicy: e.target.value })
            },
            /* @__PURE__ */ h("option", { value: "off" }, T("tm.v.off")),
            /* @__PURE__ */ h("option", { value: "suggest" }, T("tm.v.suggest")),
            /* @__PURE__ */ h("option", { value: "auto" }, T("tm.v.auto"))
          )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.rounds")), /* @__PURE__ */ h(
            "input",
            {
              type: "number",
              min: 1,
              max: 3,
              value: ed.verifyMaxRounds,
              onChange: (e) => updateDraftField(d.id, { verifyMaxRounds: Number(e.target.value) || 2 })
            }
          ))),
          /* @__PURE__ */ h("label", { key: "desc", className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.desc")), /* @__PURE__ */ h(
            "input",
            {
              value: ed.description,
              onChange: (e) => updateDraftField(d.id, { description: e.target.value })
            }
          )),
          /* @__PURE__ */ h("label", { key: "wt", className: "sw-check" }, /* @__PURE__ */ h(
            "input",
            {
              type: "checkbox",
              checked: Boolean(ed.worktreeIsolation),
              onChange: (e) => updateDraftField(d.id, { worktreeIsolation: e.target.checked })
            }
          ), /* @__PURE__ */ h("span", null, T("ov.field.wt")))
        ], (ed.kind === "team" || ed.kind === "member_change") && (ed.members || []).map((m, idx) => /* @__PURE__ */ h("div", { key: m.role || idx, className: "sw-fmember" }, /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h("b", null, "@", m.role), ed.kind === "team" && /* @__PURE__ */ h("label", { className: "sw-check" }, /* @__PURE__ */ h(
          "input",
          {
            type: "checkbox",
            checked: m.kind === "verifier",
            onChange: (e) => updateDraftMember(d.id, idx, {
              kind: e.target.checked ? "verifier" : "",
              ...e.target.checked ? { mode: "readonly" } : {}
            })
          }
        ), /* @__PURE__ */ h("span", null, T("tm.verifier")))), /* @__PURE__ */ h("div", { className: "sw-fgrid" }, /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.mode")), /* @__PURE__ */ h(
          "select",
          {
            value: m.kind === "verifier" ? "readonly" : m.mode,
            disabled: m.kind === "verifier",
            onChange: (e) => updateDraftMember(d.id, idx, { mode: e.target.value })
          },
          /* @__PURE__ */ h("option", { value: "readonly" }, T("mode.readonly")),
          /* @__PURE__ */ h("option", { value: "write" }, T("mode.write")),
          /* @__PURE__ */ h("option", { value: "auto" }, T("mode.auto"))
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.globs")), /* @__PURE__ */ h(
          "input",
          {
            value: m.writeGlobs,
            disabled: m.mode !== "write" || m.kind === "verifier",
            placeholder: "src/**, tests/**",
            onChange: (e) => updateDraftMember(d.id, idx, { writeGlobs: e.target.value })
          }
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.provider")), /* @__PURE__ */ h(
          "input",
          {
            value: m.provider,
            onChange: (e) => updateDraftMember(d.id, idx, { provider: e.target.value })
          }
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.model")), /* @__PURE__ */ h(
          "input",
          {
            value: m.model,
            onChange: (e) => updateDraftMember(d.id, idx, { model: e.target.value })
          }
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("tm.lifecycle")), /* @__PURE__ */ h(
          "select",
          {
            value: m.lifecycle,
            onChange: (e) => updateDraftMember(d.id, idx, { lifecycle: e.target.value })
          },
          /* @__PURE__ */ h("option", { value: "ephemeral" }, T("mb.temp")),
          /* @__PURE__ */ h("option", { value: "resident" }, T("mb.resident"))
        ))))), ed.kind === "worktree_merge" && /* @__PURE__ */ h("div", { className: "sw-fgrid" }, /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.strategy")), /* @__PURE__ */ h(
          "select",
          {
            value: ed.strategy,
            onChange: (e) => updateDraftField(d.id, { strategy: e.target.value })
          },
          /* @__PURE__ */ h("option", { value: "merge" }, "merge"),
          /* @__PURE__ */ h("option", { value: "squash" }, "squash")
        )), /* @__PURE__ */ h("label", { className: "sw-field" }, /* @__PURE__ */ h("span", null, T("ov.field.msg")), /* @__PURE__ */ h(
          "input",
          {
            value: ed.commitMessage,
            onChange: (e) => updateDraftField(d.id, { commitMessage: e.target.value })
          }
        )))));
      })), /* @__PURE__ */ h("div", { className: "sw-h", style: { marginTop: 0 } }, T("ov.goal")), /* @__PURE__ */ h("div", { className: "sw-card sw-goal", "data-sw": "goal" }, goal ? /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("h2", null, goal.title), goal.text && goal.text !== goal.title && /* @__PURE__ */ h("p", null, goal.text)) : /* @__PURE__ */ h("p", { className: "sw-sub" }, T("ov.nogoal"))), work.length > 0 && /* @__PURE__ */ h(
        "div",
        {
          className: "sw-card",
          style: { marginTop: 8, cursor: "pointer" },
          onClick: () => setTasksOpen(!tasksOpen),
          "data-sw": "done-row"
        },
        /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h("span", { className: `sw-chev${tasksOpen ? " open" : ""}` }, "▸"), /* @__PURE__ */ h("b", null, T("ov.tasksdone", { a: doneWork.length, b: work.length })), /* @__PURE__ */ h("span", { className: "sw-bar" }, /* @__PURE__ */ h("b", { style: { width: `${work.length ? 100 * doneWork.length / work.length : 0}%` } }))),
        tasksOpen && /* @__PURE__ */ h("div", { style: { marginTop: 8 } }, work.map((t) => {
          const p = rp.prog.get(t.id);
          const done = p.k >= p.n;
          return /* @__PURE__ */ h("div", { key: t.id, className: "sw-row sw-sub", style: { padding: "2px 0" } }, /* @__PURE__ */ h("span", { className: `sw-dot ${done ? "ok" : dotOf(t.task.status)}` }), t.title, " · ", people.get(t.members[0])?.name || "");
        }))
      ), /* @__PURE__ */ h("div", { className: "sw-h" }, T("ov.threads", { n: shown.length })), shown.length === 0 && /* @__PURE__ */ h("div", { className: "sw-empty" }, filter ? T("ov.nothreads.member") : T("ov.nothreads")), (allThreads || shown.length <= 4 ? shown : shown.slice(0, 3)).map((t) => {
        const p = rp.prog.get(t.id) || { k: 0, n: 1 };
        const done = p.k >= p.n && !rp.st.get(t.id).fail;
        const open = Boolean(openThreads[t.id]);
        const st = rp.st.get(t.id);
        const label = st.fail ? T("ov.notpassed") : done ? T("ov.done") : statusText(t.task.status);
        const owner = people.get(t.members[0]);
        return /* @__PURE__ */ h(
          "div",
          {
            key: t.id,
            className: `sw-card sw-thread${open ? "" : " compact"}`,
            "data-thread": t.id,
            onClick: () => setOpenThreads({ ...openThreads, [t.id]: !open })
          },
          /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h("span", { className: `sw-dot ${st.fail ? "bad" : done ? "ok" : dotOf(t.task.status)}` }), /* @__PURE__ */ h("b", { className: "sw-grow" }, t.title), t.task.stage && /* @__PURE__ */ h("span", { className: "sw-tag" }, t.task.stage), t.task.worktree && /* @__PURE__ */ h(
            "span",
            {
              className: `sw-tag ${t.task.worktree.status === "merged" ? "ok" : t.task.worktree.status === "discarded" ? "warn" : "acc"}`,
              "data-wt-badge": t.task.id
            },
            t.task.worktree.status === "merged" ? T("wt.merged") : t.task.worktree.status === "discarded" ? T("wt.discarded") : T("wt.active")
          ), /* @__PURE__ */ h("span", { className: "sw-sub" }, label), /* @__PURE__ */ h("span", { className: "sw-bar" }, /* @__PURE__ */ h("b", { style: { width: `${100 * p.k / p.n}%` } })), /* @__PURE__ */ h("span", { className: "sw-sub" }, p.k, "/", p.n), /* @__PURE__ */ h("span", { className: `sw-chev${open ? " open" : ""}` }, "▸")),
          open && /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 3 } }, t.desc),
          open && /* @__PURE__ */ h("div", { style: { marginTop: 8 } }, /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(Avatar, { person: owner, size: "sm" }), /* @__PURE__ */ h("span", null, "@", owner?.name || ""), t.members.slice(1).map((k) => /* @__PURE__ */ h("span", { key: k, className: "sw-sub" }, "· @", people.get(k)?.name || "")), /* @__PURE__ */ h("span", { className: "sw-grow" }), /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              className: "sw-btn go",
              disabled: !t.session || t.session === state.sessionId,
              onClick: (e) => {
                e.stopPropagation();
                go.open(t.session);
              }
            },
            t.session === state.sessionId ? T("ov.current") : T("ov.open")
          )), t.task.lastSummary && /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 6 } }, t.task.lastSummary), t.task.verification?.status && /* @__PURE__ */ h("div", { className: "sw-sub" }, VST[t.task.verification.status] || t.task.verification.status), t.task.blockedBy && t.task.blockedBy.length > 0 && /* @__PURE__ */ h("div", { className: "sw-sub", "data-blocked-by": t.task.id }, T("dag.waiting", { x: t.task.blockedBy.join(", ") })), t.task.depFailure && /* @__PURE__ */ h("div", { className: "sw-warn", style: { marginTop: 4 } }, T("dag.failed", {
            x: `${t.task.depFailure.taskId} (${t.task.depFailure.reason || t.task.depFailure.status})`
          })), t.task.handoffs && t.task.handoffs.length > 0 && /* @__PURE__ */ h("div", { className: "sw-wt", "data-handoffs": t.task.id, onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ h("div", { className: "sw-sub", style: { fontWeight: 600, marginBottom: 4 } }, T("dag.handoff"), " (", t.task.handoffs.length, ")"), t.task.handoffs.map((hf) => /* @__PURE__ */ h("div", { key: hf.taskId, className: "sw-sub", style: { marginBottom: 3 } }, /* @__PURE__ */ h("b", null, hf.stepKey || hf.taskId), hf.role ? ` @${hf.role}` : "", hf.summary ? ` — ${clip(hf.summary, 120)}` : "", hf.changedFiles && hf.changedFiles.length > 0 ? ` [${hf.changedFiles.slice(0, 5).join(", ")}]` : ""))), (() => {
            const tk = t.task;
            if (tk.kind === "verify" || tk.status !== "succeeded" || ["verifying", "fixing", "passed"].includes(tk.verification?.status)) {
              return null;
            }
            const team = state.teams.find((x) => x.id === tk.teamId);
            const cands = (tk.verification?.candidates || []).length ? tk.verification.candidates.map((c) => ({ teamId: c.teamId, role: c.role, kind: c.kind })) : (team?.members || []).filter((m) => m.mode === "readonly" && m.role !== tk.role).map((m) => ({ teamId: team.id, role: m.role, kind: m.kind }));
            if (!cands.length) return null;
            const pick = cands.find((c) => c.kind === "verifier") || cands[0];
            return /* @__PURE__ */ h("div", { className: "sw-row", style: { marginTop: 6 } }, /* @__PURE__ */ h("span", { className: "sw-sub" }, T("ov.unverified")), /* @__PURE__ */ h(
              "button",
              {
                type: "button",
                className: "sw-btn go",
                "data-verify": tk.id,
                onClick: (e) => {
                  e.stopPropagation();
                  go.verify(tk.id, pick.teamId, pick.role);
                }
              },
              T("ov.verifyby", { role: pick.role })
            ));
          })(), t.task.worktree && (() => {
            const tk = t.task;
            const wt = tk.worktree;
            const diffOpen = Boolean(wtOpen[tk.id]);
            const info = wtData[tk.id];
            const busy = Boolean(wtBusy[tk.id]);
            const patchRes = wtPatchRes[tk.id];
            return /* @__PURE__ */ h("div", { className: "sw-wt", "data-wt-panel": tk.id, onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ h("div", { className: "sw-wt-bar" }, /* @__PURE__ */ h("span", { className: "sw-wt-br" }, wt.branch), /* @__PURE__ */ h(
              "span",
              {
                className: `sw-tag ${wt.status === "merged" ? "ok" : wt.status === "discarded" ? "warn" : "acc"}`
              },
              wt.status === "merged" ? T("wt.merged") : wt.status === "discarded" ? T("wt.discarded") : T("wt.active")
            ), wt.mergeCommit && /* @__PURE__ */ h("span", { className: "sw-sub" }, String(wt.mergeCommit).slice(0, 8)), wt.status === "active" && [
              /* @__PURE__ */ h(
                "button",
                {
                  key: "diff",
                  type: "button",
                  className: "sw-btn",
                  "data-wt-diff": tk.id,
                  disabled: busy,
                  onClick: () => toggleWtDiff(tk.id)
                },
                diffOpen ? T("wt.hidediff") : T("wt.diff")
              ),
              /* @__PURE__ */ h(
                "button",
                {
                  key: "merge",
                  type: "button",
                  className: "sw-btn go",
                  "data-wt-merge": tk.id,
                  disabled: busy,
                  onClick: async () => {
                    setWtBusy((p2) => ({ ...p2, [tk.id]: true }));
                    await go.wtMerge(tk.id, "merge");
                    setWtBusy((p2) => ({ ...p2, [tk.id]: false }));
                  }
                },
                T("wt.merge")
              ),
              /* @__PURE__ */ h(
                "button",
                {
                  key: "squash",
                  type: "button",
                  className: "sw-btn",
                  "data-wt-squash": tk.id,
                  disabled: busy,
                  onClick: async () => {
                    setWtBusy((p2) => ({ ...p2, [tk.id]: true }));
                    await go.wtMerge(tk.id, "squash");
                    setWtBusy((p2) => ({ ...p2, [tk.id]: false }));
                  }
                },
                T("wt.squash")
              ),
              /* @__PURE__ */ h(
                "button",
                {
                  key: "patch",
                  type: "button",
                  className: "sw-btn",
                  "data-wt-patch": tk.id,
                  disabled: busy,
                  onClick: async () => {
                    setWtBusy((p2) => ({ ...p2, [tk.id]: true }));
                    const r = await go.wtPatch(tk.id);
                    if (r?.ok) setWtPatchRes((p2) => ({ ...p2, [tk.id]: r }));
                    setWtBusy((p2) => ({ ...p2, [tk.id]: false }));
                  }
                },
                T("wt.patch")
              ),
              /* @__PURE__ */ h(
                "button",
                {
                  key: "discard",
                  type: "button",
                  className: "sw-btn rej",
                  "data-wt-discard": tk.id,
                  disabled: busy,
                  onClick: async () => {
                    setWtBusy((p2) => ({ ...p2, [tk.id]: true }));
                    await go.wtDiscard(tk.id);
                    setWtBusy((p2) => ({ ...p2, [tk.id]: false }));
                  }
                },
                T("wt.discard")
              )
            ]), diffOpen && /* @__PURE__ */ h("div", { style: { marginTop: 6 }, "data-wt-diff-box": tk.id }, busy ? /* @__PURE__ */ h("div", { className: "sw-sub" }, T("wt.loading")) : info && info.ok === false ? /* @__PURE__ */ h("div", { className: "sw-warn" }, T("wt.err", { e: info.error || "" })) : info ? /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("div", { className: "sw-row", style: { gap: 6, flexWrap: "wrap" } }, info.mainDirty && /* @__PURE__ */ h("span", { className: "sw-tag warn" }, T("wt.maindirty")), info.conflicts && info.conflicts.length > 0 ? /* @__PURE__ */ h("span", { className: "sw-tag bad" }, T("wt.conflict", { x: info.conflicts.slice(0, 6).join(", ") })) : info.hasChanges ? /* @__PURE__ */ h("span", { className: "sw-tag ok" }, T("wt.mergeable", { n: (info.files || []).length })) : /* @__PURE__ */ h("span", { className: "sw-sub" }, T("wt.nodiff"))), info.diff && /* @__PURE__ */ h("pre", { className: "sw-diff" }, String(info.diff).split("\n").map((ln, idx) => {
              const cls = ln.startsWith("+++") || ln.startsWith("---") || ln.startsWith("diff --git") ? "hdr" : ln.startsWith("@@") ? "hunk" : ln.startsWith("+") ? "add" : ln.startsWith("-") ? "del" : "";
              return /* @__PURE__ */ h("span", { key: idx, className: `dl${cls ? ` ${cls}` : ""}` }, ln || " ");
            })), info.diffTruncated && /* @__PURE__ */ h("div", { className: "sw-sub" }, T("wt.truncated"))) : null), patchRes?.ok && /* @__PURE__ */ h("div", { className: "sw-patch-box", "data-wt-patch-box": tk.id }, /* @__PURE__ */ h("div", null, T("wt.patchok", { p: patchRes.patchFile })), patchRes.applyCommand && /* @__PURE__ */ h("code", null, patchRes.applyCommand)));
          })())
        );
      }), shown.length > 4 && /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn",
          "data-sw": "threads-toggle",
          style: { marginBottom: 2 },
          onClick: () => setAllThreads(!allThreads)
        },
        allThreads ? T("less") : T("ov.showall", { n: shown.length })
      ), /* @__PURE__ */ h("div", { className: "sw-h" }, T("ov.team")), /* @__PURE__ */ h("div", { className: "sw-card", "data-sw": "dispatcher-card" }, /* @__PURE__ */ h("div", { className: "sw-row", style: { alignItems: "flex-start" } }, /* @__PURE__ */ h(
        Avatar,
        {
          person: disp,
          size: "lg",
          busy: running,
          onClick: disp.session ? () => go.open(disp.session) : void 0
        }
      ), /* @__PURE__ */ h("div", { className: "sw-grow" }, /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h("b", { style: { fontSize: 15 } }, "@", T("dispatcher")), /* @__PURE__ */ h("span", { className: `sw-dot ${running ? "run" : "ok"}` }), /* @__PURE__ */ h("span", { className: "sw-sub" }, running ? T("ov.dispatching") : T("ov.standby")), disp.model && /* @__PURE__ */ h("span", { className: "sw-tag" }, disp.model)), /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 4 } }, lastDisp ? `#${lastDisp.n} · ${clip(lastDisp.text.replace(/[*`]/g, ""), 160)}` : T("ov.silent")))), /* @__PURE__ */ h("div", { className: "sw-chips" }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-chip${!filter ? " on" : ""}`,
          style: { paddingLeft: 10 },
          onClick: () => setFilter("")
        },
        T("ov.all")
      ), members.map((m) => /* @__PURE__ */ h(
        "button",
        {
          key: m.key,
          type: "button",
          "data-chip": m.name,
          className: `sw-chip${filter === m.key ? " on" : ""}`,
          onClick: () => setFilter(filter === m.key ? "" : m.key)
        },
        /* @__PURE__ */ h(Avatar, { person: m, busy: m.running > 0 }),
        "@",
        m.name
      )))));
    }

    // src/client/components/Stage.tsx
    var import_react10 = require("react");

    // src/client/components/DagView.tsx
    var import_react9 = require("react");
    var COL_W = 200;
    var COL_GAP = 56;
    var NODE_H = 74;
    var ROW_GAP = 18;
    var PAD_X = 24;
    var PAD_Y = 44;
    function nodeStroke(n) {
      if (n.status === "failed" || n.verifyStatus === "failed") return "#ee5d4a";
      if (n.status === "succeeded" && n.verifyStatus !== "verifying" && n.verifyStatus !== "fixing") return "#86c79f";
      if (n.status === "running" || n.verifyStatus === "verifying" || n.verifyStatus === "fixing") return "#d98a5b";
      if (n.status === "blocked" || n.status === "queued") return "#d6cdb5";
      return "#4b5166";
    }
    function DagView({ tasks, go }) {
      const dag = (0, import_react9.useMemo)(() => buildDagWaves(tasks), [tasks]);
      if (!dag.nodes.length) {
        return /* @__PURE__ */ h("div", { className: "sw-card", "data-sw": "dag-view" }, /* @__PURE__ */ h("div", { className: "sw-empty" }, T("dag.empty")));
      }
      const maxRows = Math.max(1, ...dag.waves.map((w) => w.length));
      const width = Math.max(540, PAD_X * 2 + dag.waves.length * COL_W + Math.max(0, dag.waves.length - 1) * COL_GAP);
      const height = Math.max(190, PAD_Y + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + 28);
      const pos = /* @__PURE__ */ new Map();
      dag.waves.forEach((col, wIdx) => {
        const colH = col.length * NODE_H + Math.max(0, col.length - 1) * ROW_GAP;
        const startY = PAD_Y + Math.max(0, (height - PAD_Y - 20 - colH) / 2);
        col.forEach((n, rIdx) => {
          const x = PAD_X + wIdx * (COL_W + COL_GAP);
          const y = startY + rIdx * (NODE_H + ROW_GAP);
          pos.set(n.id, { x, y, n });
        });
      });
      return /* @__PURE__ */ h("div", { className: "sw-card", "data-sw": "dag-view", style: { overflowX: "auto" } }, /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginBottom: 8 } }, T("dag.summary", { n: dag.nodes.length, e: dag.edges.length, w: dag.waves.length })), /* @__PURE__ */ h(
        "svg",
        {
          width,
          height,
          viewBox: `0 0 ${width} ${height}`,
          role: "img",
          "aria-label": T("dag.aria"),
          style: { display: "block", minWidth: width }
        },
        /* @__PURE__ */ h("defs", null, /* @__PURE__ */ h(
          "marker",
          {
            id: "dag-arrow-ready",
            viewBox: "0 0 10 10",
            refX: "8",
            refY: "5",
            markerWidth: "6",
            markerHeight: "6",
            orient: "auto"
          },
          /* @__PURE__ */ h("path", { d: "M 0 1 L 10 5 L 0 9 z", fill: "#86c79f" })
        ), /* @__PURE__ */ h(
          "marker",
          {
            id: "dag-arrow-pending",
            viewBox: "0 0 10 10",
            refX: "8",
            refY: "5",
            markerWidth: "6",
            markerHeight: "6",
            orient: "auto"
          },
          /* @__PURE__ */ h("path", { d: "M 0 1 L 10 5 L 0 9 z", fill: "#d6cdb5" })
        ), /* @__PURE__ */ h(
          "marker",
          {
            id: "dag-arrow-failed",
            viewBox: "0 0 10 10",
            refX: "8",
            refY: "5",
            markerWidth: "6",
            markerHeight: "6",
            orient: "auto"
          },
          /* @__PURE__ */ h("path", { d: "M 0 1 L 10 5 L 0 9 z", fill: "#ee5d4a" })
        )),
        dag.waves.map((col, wIdx) => {
          const x = PAD_X + wIdx * (COL_W + COL_GAP);
          const stages = [...new Set(col.map((n) => n.stage).filter(Boolean))];
          const title = stages.length ? `${T("dag.wave", { n: wIdx + 1 })} · ${stages.slice(0, 2).join("/")}` : T("dag.wave", { n: wIdx + 1 });
          return /* @__PURE__ */ h("g", { key: `w${wIdx}` }, /* @__PURE__ */ h(
            "rect",
            {
              x: x - 6,
              y: 10,
              width: COL_W + 12,
              height: height - 18,
              rx: 10,
              fill: "rgba(255,255,255,0.02)",
              stroke: "rgba(255,255,255,0.06)"
            }
          ), /* @__PURE__ */ h("text", { x: x + 4, y: 29, fill: "#9097a6", fontSize: 11, fontWeight: 600 }, clip(title, 26)));
        }),
        dag.edges.map((e) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) return null;
          const x1 = a.x + COL_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x - 2;
          const y2 = b.y + NODE_H / 2;
          const mx = (x1 + x2) / 2;
          const stroke = e.state === "ready" ? "#86c79f" : e.state === "failed" ? "#ee5d4a" : "#d6cdb5";
          const marker = e.state === "ready" ? "url(#dag-arrow-ready)" : e.state === "failed" ? "url(#dag-arrow-failed)" : "url(#dag-arrow-pending)";
          return /* @__PURE__ */ h("g", { key: `${e.from}->${e.to}`, "data-dag-edge": `${e.from}->${e.to}` }, /* @__PURE__ */ h(
            "path",
            {
              d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`,
              fill: "none",
              stroke,
              strokeWidth: e.state === "ready" ? 2 : 1.5,
              strokeDasharray: e.state === "pending" ? "5 4" : void 0,
              opacity: e.state === "pending" ? 0.7 : 0.92,
              markerEnd: marker
            }
          ), e.state === "ready" && e.filesCount > 0 && /* @__PURE__ */ h("g", { transform: `translate(${mx},${(y1 + y2) / 2 - 8})` }, /* @__PURE__ */ h(
            "rect",
            {
              x: -22,
              y: -9,
              width: 44,
              height: 16,
              rx: 8,
              fill: "#18221e",
              stroke: "#86c79f",
              strokeWidth: 0.8
            }
          ), /* @__PURE__ */ h("text", { textAnchor: "middle", y: 3, fill: "#86c79f", fontSize: 9.5 }, "+", e.filesCount)));
        }),
        dag.nodes.map((n) => {
          const p = pos.get(n.id);
          if (!p) return null;
          const stroke = nodeStroke(n);
          const clickable = Boolean(n.sessionId);
          const topLabel = [n.stepKey || n.id.slice(0, 12), n.role ? `@${n.role}` : ""].filter(Boolean).join(" · ");
          const foot = [
            statusText(n.status),
            n.changedCount > 0 ? T("dag.files", { n: n.changedCount }) : "",
            n.worktreeBranch ? "wt" : ""
          ].filter(Boolean).join(" · ");
          return /* @__PURE__ */ h(
            "g",
            {
              key: n.id,
              transform: `translate(${p.x},${p.y})`,
              "data-dag-node": n.id,
              style: { cursor: clickable ? "pointer" : "default" },
              onClick: () => clickable && go.open(n.sessionId)
            },
            /* @__PURE__ */ h(
              "rect",
              {
                width: COL_W,
                height: NODE_H,
                rx: 9,
                fill: "#171a24",
                stroke,
                strokeWidth: 1.6,
                strokeDasharray: n.status === "blocked" ? "4 3" : void 0
              }
            ),
            /* @__PURE__ */ h("circle", { cx: 14, cy: 17, r: 4.5, fill: stroke }),
            /* @__PURE__ */ h("text", { x: 25, y: 20, fill: "#ece8de", fontSize: 11.5, fontWeight: 600 }, clip(topLabel, 22)),
            /* @__PURE__ */ h("text", { x: 12, y: 40, fill: "#c8cbd6", fontSize: 11 }, clip(n.goal, 24)),
            /* @__PURE__ */ h("text", { x: 12, y: 59, fill: "#9097a6", fontSize: 10 }, clip(foot, 28))
          );
        })
      ));
    }

    // src/client/components/Stage.tsx
    var STG = {
      base: "#12141c",
      ink: "#ece8de",
      mu: "#9097a6",
      key: "#f1d9a0",
      ver: "#a8c8d8",
      bench: "#6b7183",
      done: "#86c79f",
      wait: "#d6cdb5",
      err: "#ee5d4a",
      idle: "#343848"
    };
    var ACCENTS = ["#d98a5b", "#8fbf9f", "#69aeb2", "#c7798a", "#b3b768"];
    var TONES = [...ACCENTS, STG.ver, STG.bench, STG.err, STG.key];
    var TONE_VER = 5;
    var TONE_BENCH = 6;
    var TONE_ERR = 7;
    var TONE_KEY = 8;
    var TICK_COLOR = { ok: STG.done, bad: STG.err, acc: "#d9a95a", warn: "#e8894a" };
    var easeIO = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
    var easeOut = (t) => 1 - (1 - t) ** 3;
    var seeded = (n) => {
      const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    var hashStr = (s) => {
      let x = 0;
      for (let i = 0; i < s.length; i += 1) x = x * 31 + s.charCodeAt(i) | 0;
      return Math.abs(x);
    };
    var statusWord = (st) => T(
      st === "running" ? "lg.running" : st === "waiting" ? "lg.waiting" : st === "done" ? "lg.done" : st === "error" ? "lg.error" : "lg.idle"
    );
    var TRAIL = 7;
    function FlyingNote({
      from,
      to,
      ctl,
      ms,
      color,
      still,
      delay
    }) {
      const head = (0, import_react10.useRef)(null);
      const trail = (0, import_react10.useRef)([]);
      const burst = (0, import_react10.useRef)([]);
      (0, import_react10.useEffect)(() => {
        const el = head.current;
        if (!el) return void 0;
        if (still) {
          const [x, y] = quad(from, ctl, to, 0.5);
          el.setAttribute("transform", `translate(${x},${y})`);
          return void 0;
        }
        let raf = 0;
        const t0 = performance.now() + (delay || 0);
        const BURST = 420;
        const tick = (now) => {
          const lapse = now - t0;
          if (lapse < 0) {
            raf = requestAnimationFrame(tick);
            return;
          }
          const t = Math.min(1, lapse / ms);
          const [x, y] = quad(from, ctl, to, easeIO(t));
          const fade = t < 0.88 ? 1 : Math.max(0, (1 - t) / 0.12);
          el.setAttribute(
            "transform",
            `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${(Math.sin(t * 9) * 12).toFixed(0)})`
          );
          el.setAttribute("opacity", String(fade));
          for (let i = 0; i < TRAIL; i += 1) {
            const c = trail.current[i];
            if (!c) continue;
            const [tx, ty] = quad(from, ctl, to, easeIO(Math.max(0, t - (i + 1) * 0.045)));
            c.setAttribute("cx", tx.toFixed(1));
            c.setAttribute("cy", ty.toFixed(1));
            c.setAttribute("opacity", String(fade * (1 - i / TRAIL) * 0.55));
          }
          if (t < 1) {
            raf = requestAnimationFrame(tick);
            return;
          }
          const p = Math.min(1, (lapse - ms) / BURST);
          burst.current.forEach((c, i) => {
            if (!c) return;
            const a = i / 6 * Math.PI * 2 + 0.4;
            const rr = easeOut(p) * 17;
            c.setAttribute("cx", (to[0] + Math.cos(a) * rr).toFixed(1));
            c.setAttribute("cy", (to[1] + Math.sin(a) * rr).toFixed(1));
            c.setAttribute("r", (2.2 - p * 1.4).toFixed(2));
            c.setAttribute("opacity", String((1 - p) * 0.9));
          });
          for (const c of trail.current) if (c) c.setAttribute("opacity", "0");
          el.setAttribute("opacity", "0");
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
      }, [from[0], from[1], to[0], to[1], ms, still, delay]);
      return /* @__PURE__ */ h("g", { "data-note-group": "1", style: { pointerEvents: "none" } }, !still && Array.from({ length: TRAIL }, (_, i) => /* @__PURE__ */ h(
        "circle",
        {
          key: `t${i}`,
          ref: (n) => {
            trail.current[i] = n;
          },
          r: 3.6 - i * 0.35,
          fill: color,
          opacity: 0,
          cx: from[0],
          cy: from[1]
        }
      )), !still && Array.from({ length: 6 }, (_, i) => /* @__PURE__ */ h(
        "circle",
        {
          key: `b${i}`,
          ref: (n) => {
            burst.current[i] = n;
          },
          r: 2,
          fill: color,
          opacity: 0,
          cx: to[0],
          cy: to[1]
        }
      )), /* @__PURE__ */ h(
        "text",
        {
          ref: head,
          "data-note": "1",
          fontSize: 22,
          fill: color,
          textAnchor: "middle",
          style: { filter: "url(#sw-glow)" },
          opacity: still ? 0.9 : 0
        },
        "♪"
      ));
    }
    function Seat({
      k,
      seatId,
      x,
      y,
      rad,
      labelOn,
      compact,
      status,
      label,
      avatar,
      tone,
      dim,
      just,
      arrive,
      bind,
      reduce,
      ariaStatus,
      onTip,
      onLeave,
      tipAt
    }) {
      const prev = (0, import_react10.useRef)(status);
      const [spark, setSpark] = (0, import_react10.useState)(0);
      (0, import_react10.useEffect)(() => {
        if (prev.current !== "done" && status === "done" && !reduce) setSpark((n) => n + 1);
        prev.current = status;
      }, [status]);
      const rr = rad + 4;
      const circ = 2 * Math.PI * rr;
      const col = status === "running" ? tone : status === "done" ? STG.done : status === "waiting" ? STG.wait : status === "error" ? STG.err : STG.idle;
      const ringCls = `sw-prog${!reduce && status === "running" ? " sw-ring-run" : !reduce && status === "waiting" ? " sw-ring-wait" : ""}`;
      const clipId = `sw-clip-${k.replace(/[^a-z0-9]/gi, "_")}`;
      const sx = x + rad * 0.66;
      const sy = y + rad * 0.52;
      return /* @__PURE__ */ h(
        "g",
        {
          className: "sw-seat",
          "data-seat": seatId || k,
          "data-status": status,
          tabIndex: 0,
          role: "button",
          "aria-label": `${label}, ${ariaStatus}`,
          style: { cursor: "grab", touchAction: "none", opacity: dim },
          onPointerEnter: () => onTip(k, tipAt[0], tipAt[1]),
          onPointerLeave: onLeave,
          onFocus: () => onTip(k, tipAt[0], tipAt[1]),
          onBlur: onLeave,
          ...bind,
          onPointerDown: (e) => {
            onLeave();
            bind.onPointerDown(e);
          }
        },
        avatar && /* @__PURE__ */ h("g", { style: { pointerEvents: "none" }, opacity: 0.6 }, /* @__PURE__ */ h("path", { d: `M${sx},${sy + 8} L${sx},${sy + 17}`, stroke: "#4a4f60", strokeWidth: 1.2 }), /* @__PURE__ */ h(
          "rect",
          {
            x: sx - 8,
            y: sy - 4,
            width: 16,
            height: 11,
            rx: 1.5,
            fill: "#1d202b",
            stroke: "#444a5c",
            strokeWidth: 0.8,
            transform: `rotate(-10 ${sx} ${sy})`
          }
        ), [0, 1, 2].map((i) => /* @__PURE__ */ h(
          "line",
          {
            key: i,
            x1: sx - 6,
            x2: sx + 6,
            y1: sy - 1.2 + i * 2.6,
            y2: sy - 1.2 + i * 2.6,
            stroke: "#4b5164",
            strokeWidth: 0.5,
            transform: `rotate(-10 ${sx} ${sy})`
          }
        )), !reduce && /* @__PURE__ */ h(
          "rect",
          {
            className: "sw-sweep",
            x: sx - 1.5,
            y: sy - 4,
            width: 3,
            height: 11,
            fill: STG.key,
            style: { "--del": `${-(hashStr(k) % 9)}s` },
            transform: `rotate(-10 ${sx} ${sy})`
          }
        )),
        /* @__PURE__ */ h("g", { className: status === "error" && !reduce ? "sw-ring-err" : void 0 }, (status === "running" || just) && /* @__PURE__ */ h("circle", { cx: x, cy: y, r: rr + 12, fill: col, opacity: 0.05, style: { pointerEvents: "none" } }), (status === "running" || just) && /* @__PURE__ */ h("circle", { cx: x, cy: y, r: rr + 6, fill: col, opacity: 0.09, style: { pointerEvents: "none" } }), /* @__PURE__ */ h("circle", { cx: x, cy: y, r: rr, fill: "none", stroke: STG.idle, strokeWidth: 2, opacity: 0.9 }), /* @__PURE__ */ h(
          "circle",
          {
            cx: x,
            cy: y,
            r: rr,
            fill: "none",
            stroke: col,
            strokeWidth: 2.6,
            strokeLinecap: "round",
            transform: `rotate(-90 ${x} ${y})`,
            className: ringCls,
            strokeDasharray: status === "waiting" ? "5 4" : String(circ.toFixed(1)),
            strokeDashoffset: status === "done" || status === "error" || status === "waiting" ? 0 : status === "running" ? (circ * 0.16).toFixed(1) : circ.toFixed(1)
          }
        ), /* @__PURE__ */ h("circle", { "data-seat-body": "1", cx: x, cy: y, r: rad, fill: "#0d0f15", stroke: "#232634", strokeWidth: 1 }), avatar ? /* @__PURE__ */ h("g", { style: { pointerEvents: "none" } }, /* @__PURE__ */ h("clipPath", { id: clipId }, /* @__PURE__ */ h("circle", { cx: x, cy: y, r: rad - 2 })), /* @__PURE__ */ h(
          "image",
          {
            href: avUrl(avatar) + (status === "running" && !reduce ? ".webp" : ""),
            x: x - rad + 2,
            y: y - rad + 2,
            width: (rad - 2) * 2,
            height: (rad - 2) * 2,
            clipPath: `url(#${clipId})`
          }
        )) : /* @__PURE__ */ h("text", { x, y: y + 5, textAnchor: "middle", fill: STG.mu, fontSize: 14, style: { pointerEvents: "none" } }, k === "user" ? T("you") : "◎"), just && /* @__PURE__ */ h(
          "circle",
          {
            cx: x,
            cy: y,
            r: rr + 3,
            fill: "none",
            stroke: STG.key,
            strokeWidth: 1.4,
            opacity: 0.85,
            style: { pointerEvents: "none" }
          }
        ), arrive != null && !reduce && /* @__PURE__ */ h(
          "circle",
          {
            key: `f${arrive}`,
            className: "sw-flash",
            cx: x,
            cy: y,
            r: rr,
            fill: "none",
            stroke: STG.key,
            strokeWidth: 2,
            style: { animationDelay: `${arrive}ms`, pointerEvents: "none" }
          }
        ), spark > 0 && !reduce && /* @__PURE__ */ h("g", { key: `s${spark}`, style: { pointerEvents: "none" } }, [
          [0, -rr - 2, 1],
          [rr * 0.8, -rr * 0.7, 0.7],
          [-rr * 0.8, -rr * 0.7, 0.6]
        ].map(([dx, dy, s], i) => /* @__PURE__ */ h(
          "path",
          {
            key: i,
            className: "sw-spark",
            d: "M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z",
            fill: STG.key,
            transform: `translate(${x + dx},${y + dy}) scale(${s})`,
            style: { animationDelay: `${i * 90}ms` }
          }
        )))),
        labelOn !== false && /* @__PURE__ */ h(
          "text",
          {
            x,
            y: y + rad + (compact ? 13 : 15),
            textAnchor: "middle",
            fill: STG.ink,
            fontSize: compact ? 11.5 : 11,
            style: {
              pointerEvents: "none",
              paintOrder: "stroke",
              stroke: STG.base,
              strokeWidth: 3,
              strokeLinejoin: "round"
            }
          },
          label
        ),
        /* @__PURE__ */ h(
          "circle",
          {
            className: "sw-focus",
            cx: x,
            cy: y,
            r: rr + 6,
            fill: "none",
            stroke: "var(--acc)",
            strokeWidth: 1.6,
            strokeDasharray: "2 3",
            style: { pointerEvents: "none" }
          }
        )
      );
    }
    function Stage({ model, rp, cur, lastPost, go, speed, sessionId }) {
      const { threads, people, members } = model;
      const compact = (0, import_react10.useContext)(CompactCtx);
      const W = compact ? 480 : 960;
      const H = compact ? 560 : 548;
      const cx = W / 2;
      const cyB = compact ? 450 : 424;
      const Rx = compact ? 170 : 372;
      const Ry = compact ? 330 : 292;
      const reduce = reducedMotion();
      const dg = useDrag(`dsh-ensemble:stage:${sessionId}${compact ? ":c" : ""}`);
      const [tip, setTip] = (0, import_react10.useState)(null);
      const wrapRef = (0, import_react10.useRef)(null);
      const parRaf = (0, import_react10.useRef)(0);
      (0, import_react10.useEffect)(() => {
        const el = wrapRef.current;
        if (!el || typeof IntersectionObserver === "undefined") return void 0;
        const io = new IntersectionObserver(([en]) => {
          el.classList.toggle("sw-paused", !en.isIntersecting);
        });
        io.observe(el);
        return () => io.disconnect();
      }, []);
      const keyset = new Set(members.map((m) => m.key));
      const verifyThreads = threads.filter((t) => t.kind === "verify");
      const verifierKeys = new Set(verifyThreads.map((t) => t.members[0]).filter((k) => keyset.has(k)));
      const seated = /* @__PURE__ */ new Set();
      const sections = [];
      for (const t of threads.filter((x) => x.kind === "work")) {
        const w = t.members[0];
        if (!keyset.has(w)) continue;
        const own = sections.find((s) => s.seats.includes(w));
        if (own) {
          own.tids.push(t.id);
          continue;
        }
        seated.add(w);
        sections.push({ id: t.id, label: t.title, tids: [t.id], seats: [w], kind: "work" });
      }
      const vseats = [...verifierKeys].filter((k) => !seated.has(k));
      for (const k of vseats) seated.add(k);
      if (vseats.length) {
        sections.push({
          id: "verify",
          label: T("stage.verify"),
          tids: verifyThreads.map((t) => t.id),
          seats: vseats,
          kind: "verify"
        });
      }
      const bench = members.filter((m) => !seated.has(m.key)).map((m) => m.key);
      if (bench.length) sections.push({ id: "bench", label: T("stage.bench"), tids: [], seats: bench, kind: "bench" });
      let wi = 0;
      sections.forEach((s) => {
        s.tone = s.kind === "verify" ? TONE_VER : s.kind === "bench" ? TONE_BENCH : wi++ % ACCENTS.length;
      });
      const nSeats = sections.reduce((n, s) => n + s.seats.length, 0);
      const GAP = 0.8;
      const units = Math.max(1, nSeats + Math.max(0, sections.length - 1) * GAP);
      const a0 = Math.PI * 1.045;
      const span = Math.PI * 0.91;
      const per = span / units;
      const dense = nSeats > 7;
      const r0 = (nSeats > 9 ? 19 : nSeats > 5 ? 22 : 25) * (compact ? 0.74 : 1);
      let u = 0;
      const pos = {};
      const seatInfo = [];
      sections.forEach((s, si) => {
        const start = u;
        s.seats.forEach((k) => {
          const a = a0 + (u + 0.5) * per;
          const inner = dense && seatInfo.length % 2 === 1 ? 0.84 : 1;
          const x = cx + Rx * inner * Math.cos(a);
          const y = cyB + Ry * inner * Math.sin(a);
          pos[k] = [x, y];
          seatInfo.push({ k, x, y, a, s });
          u += 1;
        });
        s.a1 = a0 + start * per;
        s.a2 = a0 + u * per;
        s.mid = (s.a1 + s.a2) / 2;
        if (si < sections.length - 1) u += GAP;
      });
      pos.dispatcher = [cx, cyB + 6];
      pos.user = [62, H - 44];
      pos.monitor = [W - 62, H - 44];
      const at = (k) => {
        const p = pos[k];
        if (!p) return null;
        const o = dg.off[k] || [0, 0];
        return [p[0] + o[0], p[1] + o[1]];
      };
      const prog = (tids) => tids.reduce(
        (a, id) => {
          const p = rp.prog.get(id) || { k: 0, n: 1 };
          return [a[0] + p.k, a[1] + p.n];
        },
        [0, 0]
      );
      const failing = (tids) => tids.some((id) => {
        const t = threads.find((x) => x.id === id);
        const s = rp.st.get(t && t.kind === "verify" ? t.writerId : id);
        return s && s.fail;
      });
      const statusOf = (k, s) => {
        if (!s || s.kind === "bench") return rp.waiting.has(k) ? "running" : "idle";
        const [kk, nn] = prog(s.tids);
        if (s.kind === "verify") {
          if (failing(s.tids)) return "error";
          if (rp.waiting.has(k)) return "running";
          return nn > 0 && kk >= nn ? "done" : "idle";
        }
        if (failing(s.tids)) return "error";
        if (rp.waiting.has(k)) return "running";
        const t = threads.find((x) => x.id === s.tids[0]);
        const st = rp.st.get(s.tids[0]);
        if (st && st.reported && t && t.hasVerify && !st.verified) return "waiting";
        return kk >= nn && nn > 0 ? "done" : "idle";
      };
      const sectionStatus = (s) => {
        const sts = s.seats.map((k) => statusOf(k, s));
        if (sts.includes("error")) return "error";
        if (sts.includes("running")) return "running";
        if (sts.includes("waiting")) return "waiting";
        if (s.kind === "bench") return "idle";
        return sts.every((x) => x === "done") ? "done" : "idle";
      };
      const work = threads.filter((t) => t.kind === "work");
      const doneN = work.filter((t) => {
        const p = rp.prog.get(t.id);
        return p && p.k >= p.n && !rp.st.get(t.id).fail;
      }).length;
      const dStatus = [...rp.waiting.keys()].length ? "running" : work.length && doneN === work.length ? "done" : "idle";
      const just = new Set(lastPost ? [lastPost.from, ...lastPost.to] : []);
      const recipients = new Set(lastPost ? lastPost.to : []);
      const edges = /* @__PURE__ */ new Map();
      for (const p of model.posts.slice(0, cur)) {
        for (const t of p.to) {
          const k = `${p.from}>${t}`;
          edges.set(k, (edges.get(k) || 0) + 1);
        }
      }
      const lastKeys = lastPost ? lastPost.to.map((t) => `${lastPost.from}>${t}`) : [];
      const hov = tip && tip.k;
      const arc = (rad, s) => {
        const pts = [];
        for (let a = s.a1 + per * 0.06; a <= s.a2 - per * 0.06 + 1e-6; a += 0.03) {
          pts.push(`${(cx + Rx * rad * Math.cos(a)).toFixed(1)},${(cyB + Ry * rad * Math.sin(a)).toFixed(1)}`);
        }
        return pts.length > 1 ? `M${pts.join("L")}` : "";
      };
      const used = (k) => k === "user" || k === "monitor" && model.posts.slice(0, cur).some((p) => p.from === "monitor");
      const flights = lastPost ? lastPost.to.map((t) => ({ a: at(lastPost.from), b: at(t), k: `${lastPost.from}>${t}` })).filter((f) => f.a && f.b) : [];
      const ms = Math.max(350, Math.min(1e3, 850 / speed));
      const stag = Math.min(90, 260 / Math.max(1, speed));
      const tagTone = lastPost && (lastPost.tag === "未通过" || lastPost.tag === "验收问题") ? "#ff9a8a" : lastPost && (lastPost.tag === "通过" || lastPost.tag === "完成") ? "#b6f0cc" : STG.key;
      const stageY0 = cyB - Ry;
      const depthOf = (y) => Math.max(0, Math.min(1, (y - stageY0) / (Ry + 40)));
      const seatNodes = seatInfo.map((x) => ({ ...x, st: statusOf(x.k, x.s), p: at(x.k) })).sort((p, q2) => p.p[1] - q2.p[1]);
      const beamOf = (n) => n.st === "running" ? 1 : n.st === "error" ? 1 : recipients.has(n.k) ? 0.85 : n.st === "waiting" ? 0.4 : 0;
      const showTip = (k, x, y) => {
        const svg2 = dg.svgRef.current;
        const wrap = wrapRef.current;
        if (!svg2 || !wrap || !svg2.getScreenCTM) return;
        const m = svg2.getScreenCTM();
        if (!m) return;
        const wr = wrap.getBoundingClientRect();
        setTip({ k, px: x * m.a + m.e - wr.left, py: y * m.d + m.f - wr.top, w: wr.width });
      };
      const onMove = (e) => {
        if (reduce || e.buttons) return;
        const svg2 = dg.svgRef.current;
        if (!svg2) return;
        const rc = svg2.getBoundingClientRect();
        const nx = ((e.clientX - rc.left) / rc.width - 0.5) * 2;
        const ny = ((e.clientY - rc.top) / rc.height - 0.5) * 2;
        cancelAnimationFrame(parRaf.current);
        parRaf.current = requestAnimationFrame(() => {
          svg2.style.setProperty("--px", nx.toFixed(3));
          svg2.style.setProperty("--py", ny.toFixed(3));
        });
      };
      const onOut = () => {
        const svg2 = dg.svgRef.current;
        cancelAnimationFrame(parRaf.current);
        if (svg2) {
          svg2.style.setProperty("--px", "0");
          svg2.style.setProperty("--py", "0");
        }
      };
      const seatFor = (k, x, y, rad, status, label, avatar, tone, depth) => {
        const m = people.get(k);
        const sid = m && m.session;
        const related = !hov || hov === k || edges.has(`${hov}>${k}`) || edges.has(`${k}>${hov}`);
        return /* @__PURE__ */ h(
          Seat,
          {
            key: k,
            k,
            seatId: k.startsWith("m:") && m ? m.name : k,
            x,
            y,
            rad,
            status,
            label,
            avatar,
            tone,
            dim: related ? 0.78 + 0.22 * (depth == null ? 1 : depth) : 0.45,
            labelOn: !compact || status === "running" || status === "error" || just.has(k) || hov === k || k === "dispatcher" || k === "user",
            compact,
            just: just.has(k),
            arrive: recipients.has(k) ? Math.round(ms * 0.9 + Math.max(0, lastPost.to.indexOf(k)) * stag) : null,
            reduce,
            ariaStatus: statusWord(status),
            bind: dg.bind(k, () => sid && go.open(sid)),
            onTip: showTip,
            onLeave: () => setTip(null),
            tipAt: [x, y - rad - 6]
          }
        );
      };
      const keyBoost = dStatus === "running" ? 1 : 0.72;
      const dust = [];
      if (!reduce) {
        for (let i = 0; i < 14; i += 1) {
          dust.push({
            x: cx - 70 + seeded(i + 1) * 140,
            y: 70 + seeded(i + 40) * (cyB - 20),
            c: STG.key,
            d: seeded(i + 80) * 14 - 7,
            dur: 7 + seeded(i + 120) * 5,
            del: -seeded(i + 160) * 10,
            r: 0.8 + seeded(i + 200) * 0.9
          });
        }
        seatNodes.filter((n) => n.st === "running").slice(0, 7).forEach((n, j) => {
          for (let i = 0; i < 3; i += 1) {
            dust.push({
              x: n.p[0] - 18 + seeded(j * 7 + i + 300) * 36,
              y: n.p[1] - 70 + seeded(j * 7 + i + 340) * 90,
              c: TONES[n.s.tone],
              d: seeded(j * 7 + i + 380) * 10 - 5,
              dur: 6 + seeded(j * 7 + i + 420) * 4,
              del: -seeded(j * 7 + i + 460) * 8,
              r: 0.8 + seeded(j * 7 + i + 500) * 0.8
            });
          }
        });
      }
      const userAt = at("user");
      const monAt = at("monitor");
      const dispAt = at("dispatcher");
      const dispOff = dg.off.dispatcher;
      const svg = /* @__PURE__ */ h(
        "svg",
        {
          ref: dg.svgRef,
          className: "sw-gsvg",
          viewBox: `0 0 ${W} ${H}`,
          "data-sw": "stage",
          role: "img",
          "aria-label": T("stage.aria"),
          style: { touchAction: "none" },
          onPointerMove: onMove,
          onPointerLeave: onOut
        },
        /* @__PURE__ */ h("defs", null, /* @__PURE__ */ h("filter", { id: "sw-glow", x: "-50%", y: "-50%", width: "200%", height: "200%" }, /* @__PURE__ */ h("feGaussianBlur", { stdDeviation: 3, result: "b" }), /* @__PURE__ */ h("feMerge", null, /* @__PURE__ */ h("feMergeNode", { in: "b" }), /* @__PURE__ */ h("feMergeNode", { in: "SourceGraphic" }))), /* @__PURE__ */ h("radialGradient", { id: "sw-floor", cx: "50%", cy: "55%", r: "55%" }, /* @__PURE__ */ h("stop", { offset: "0%", stopColor: "#2b2619", stopOpacity: 0.95 }), /* @__PURE__ */ h("stop", { offset: "55%", stopColor: "#1a1c25", stopOpacity: 0.9 }), /* @__PURE__ */ h("stop", { offset: "100%", stopColor: STG.base, stopOpacity: 0 })), /* @__PURE__ */ h("radialGradient", { id: "sw-vig", cx: "50%", cy: "58%", r: "75%" }, /* @__PURE__ */ h("stop", { offset: "60%", stopColor: STG.base, stopOpacity: 0 }), /* @__PURE__ */ h("stop", { offset: "100%", stopColor: "#0a0b10", stopOpacity: 0.85 })), TONES.map((c, i) => /* @__PURE__ */ h("linearGradient", { key: `b${i}`, id: `sw-b${i}`, x1: 0, y1: 0, x2: 0, y2: 1 }, /* @__PURE__ */ h("stop", { offset: "0%", stopColor: c, stopOpacity: 0 }), /* @__PURE__ */ h("stop", { offset: "100%", stopColor: c, stopOpacity: i === TONE_KEY ? 0.2 : 0.2 }))), TONES.map((c, i) => /* @__PURE__ */ h("radialGradient", { key: `p${i}`, id: `sw-p${i}` }, /* @__PURE__ */ h("stop", { offset: "0%", stopColor: c, stopOpacity: 0.34 }), /* @__PURE__ */ h("stop", { offset: "100%", stopColor: c, stopOpacity: 0 })))),
        /* @__PURE__ */ h("g", { className: "sw-par1" }, /* @__PURE__ */ h("rect", { x: -20, y: -20, width: W + 40, height: H + 40, fill: STG.base }), /* @__PURE__ */ h("ellipse", { cx, cy: cyB + 24, rx: Rx + 90, ry: Ry + 50, fill: "url(#sw-floor)" }), /* @__PURE__ */ h(
          "ellipse",
          {
            cx,
            cy: cyB + 20,
            rx: Rx + 70,
            ry: Ry + 36,
            fill: "none",
            stroke: "#262a37",
            strokeWidth: 1.2,
            strokeDasharray: "2 7"
          }
        )),
        /* @__PURE__ */ h("rect", { x: 0, y: 0, width: W, height: H, fill: "url(#sw-vig)", style: { pointerEvents: "none" } }),
        [...edges.entries()].map(([k, c]) => {
          const [fa, fb] = k.split(">");
          const a = at(fa);
          const b = at(fb);
          if (!a || !b) return null;
          const ctl = curveOf(a, b, 36);
          const hot = lastKeys.includes(k);
          const rel = hov && (fa === hov || fb === hov);
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          const lines = hot || rel ? [-2, -1, 0, 1, 2] : [-1, 0, 1];
          return /* @__PURE__ */ h("g", { key: k, "data-staff": k, opacity: hot || rel ? 1 : hov ? 0.1 : Math.min(0.55, 0.16 + c * 0.05) }, lines.map((i) => /* @__PURE__ */ h(
            "path",
            {
              key: i,
              d: `M${(a[0] + nx * i * 2.6).toFixed(1)},${(a[1] + ny * i * 2.6).toFixed(1)} Q${(ctl[0] + nx * i * 2.6).toFixed(1)},${(ctl[1] + ny * i * 2.6).toFixed(1)} ${(b[0] + nx * i * 2.6).toFixed(1)},${(b[1] + ny * i * 2.6).toFixed(1)}`,
              fill: "none",
              stroke: hot || rel ? STG.key : "#5b6075",
              strokeWidth: hot || rel ? 1.1 : 0.8
            }
          )));
        }),
        /* @__PURE__ */ h("g", { className: "sw-par2", style: { pointerEvents: "none" } }, /* @__PURE__ */ h("g", { style: { opacity: keyBoost, transition: "opacity .6s" } }, /* @__PURE__ */ h("g", { className: reduce ? void 0 : "sw-keylight" }, /* @__PURE__ */ h(
          "path",
          {
            d: `M${cx - 16},-10 L${cx + 16},-10 L${cx + 128},${cyB + 70} L${cx - 128},${cyB + 70} Z`,
            fill: `url(#sw-b${TONE_KEY})`
          }
        ), /* @__PURE__ */ h("ellipse", { cx, cy: cyB + 78, rx: 160, ry: 26, fill: `url(#sw-p${TONE_KEY})` }))), seatNodes.map((n) => {
          const bo = beamOf(n);
          const rad = r0 * (0.88 + 0.12 * depthOf(n.p[1]));
          const wdt = rad * 1.9;
          const ti = n.st === "error" ? TONE_ERR : n.s.tone;
          return /* @__PURE__ */ h("g", { key: n.k, className: "sw-beam", "data-beam": n.k, style: { opacity: bo } }, /* @__PURE__ */ h(
            "path",
            {
              d: `M${n.p[0] - 4},${n.p[1] - rad - 175} L${n.p[0] + 4},${n.p[1] - rad - 175} L${n.p[0] + wdt},${n.p[1] + rad + 10} L${n.p[0] - wdt},${n.p[1] + rad + 10} Z`,
              fill: `url(#sw-b${ti})`
            }
          ), /* @__PURE__ */ h("ellipse", { cx: n.p[0], cy: n.p[1] + rad + 10, rx: wdt * 0.95, ry: 7, fill: `url(#sw-p${ti})` }));
        }), dust.map((p, i) => /* @__PURE__ */ h(
          "circle",
          {
            key: `d${i}`,
            className: "sw-dust",
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            r: p.r.toFixed(2),
            fill: p.c,
            style: { "--dx": `${p.d.toFixed(1)}px`, "--dur": `${p.dur.toFixed(1)}s`, "--del": `${p.del.toFixed(1)}s` }
          }
        ))),
        sections.map((s) => {
          const [kk, nn] = prog(s.tids);
          const st = sectionStatus(s);
          const tone = TONES[s.tone];
          const lp = [cx + Rx * 1.19 * Math.cos(s.mid), cyB + Ry * 1.19 * Math.sin(s.mid)];
          const below = Math.sin(s.mid) > -0.35;
          const lab = s.kind === "verify" ? T("stage.verify") : s.kind === "bench" ? T("stage.bench") : s.tids.length > 1 ? T("stage.more", { label: clip(s.label, compact ? 9 : 11), n: s.tids.length }) : clip(s.label, compact ? 9 : 11);
          const arcCol = st === "done" ? STG.done : st === "error" ? STG.err : st === "waiting" ? STG.wait : tone;
          const halo = { paintOrder: "stroke", stroke: STG.base, strokeWidth: 3, strokeLinejoin: "round" };
          return /* @__PURE__ */ h("g", { key: s.id, "data-section": s.id, "data-status": st, className: "sw-sec" }, /* @__PURE__ */ h(
            "path",
            {
              d: arc(1.13, s),
              fill: "none",
              stroke: arcCol,
              strokeWidth: 3,
              strokeLinecap: "round",
              opacity: st === "idle" ? 0.4 : 0.9,
              strokeDasharray: st === "waiting" ? "7 6" : void 0
            }
          ), /* @__PURE__ */ h(
            "text",
            {
              x: lp[0],
              y: lp[1] + (below ? 12 : 0),
              textAnchor: "middle",
              fill: STG.ink,
              fontSize: compact ? 12 : 11.5,
              fontWeight: 600,
              style: halo
            },
            lab
          ), s.kind !== "bench" && /* @__PURE__ */ h(
            "line",
            {
              x1: lp[0] - 8,
              x2: lp[0] + 8,
              y1: lp[1] + (below ? 17 : 5),
              y2: lp[1] + (below ? 17 : 5),
              stroke: tone,
              strokeWidth: 1.5,
              strokeLinecap: "round",
              opacity: 0.8
            }
          ), s.kind !== "bench" && /* @__PURE__ */ h(
            "text",
            {
              x: lp[0],
              y: lp[1] + (below ? 29 : 17),
              textAnchor: "middle",
              fill: st === "done" ? STG.done : STG.mu,
              fontSize: 11,
              style: { ...halo, fontVariantNumeric: "tabular-nums" }
            },
            kk,
            "/",
            nn
          ));
        }),
        /* @__PURE__ */ h("g", { className: "sw-par3" }, seatNodes.map((n) => {
          const m = people.get(n.k);
          const dp = depthOf(n.p[1]);
          return seatFor(
            n.k,
            n.p[0],
            n.p[1],
            r0 * (0.88 + 0.12 * dp),
            n.st,
            `@${m ? m.name : n.k}`,
            m && m.avatar,
            TONES[n.s.tone],
            dp
          );
        }), seatFor("user", userAt[0], userAt[1], 18, "idle", T("you"), null, STG.bench), used("monitor") && seatFor("monitor", monAt[0], monAt[1], 16, "idle", T("monitor"), null, STG.bench)),
        /* @__PURE__ */ h("g", { "data-podium": "dispatcher", "data-status": dStatus }, /* @__PURE__ */ h(
          "rect",
          {
            x: cx - 74,
            y: cyB + 52 + (dispOff ? dispOff[1] : 0),
            width: 148,
            height: 34,
            rx: 6,
            fill: "#1c1a17",
            stroke: "#6a5a38",
            transform: dispOff ? `translate(${dispOff[0]},0)` : void 0
          }
        ), /* @__PURE__ */ h(
          "line",
          {
            x1: cx - 66,
            x2: cx + 66,
            y1: cyB + 53.5 + (dispOff ? dispOff[1] : 0),
            y2: cyB + 53.5 + (dispOff ? dispOff[1] : 0),
            stroke: STG.key,
            strokeWidth: 1,
            opacity: 0.55,
            transform: dispOff ? `translate(${dispOff[0]},0)` : void 0
          }
        ), /* @__PURE__ */ h(
          "text",
          {
            x: cx + (dispOff ? dispOff[0] : 0),
            y: cyB + 74 + (dispOff ? dispOff[1] : 0),
            textAnchor: "middle",
            fill: dStatus === "done" ? STG.done : STG.ink,
            fontSize: 12,
            style: { fontVariantNumeric: "tabular-nums" }
          },
          T("stage.podium", { a: doneN, b: work.length })
        )),
        seatFor("dispatcher", dispAt[0], dispAt[1], 33, dStatus, "", "baton", STG.key),
        flights.map((f, i) => /* @__PURE__ */ h(
          FlyingNote,
          {
            key: `n${cur}-${i}`,
            from: f.a,
            to: f.b,
            ctl: curveOf(f.a, f.b, 36),
            ms: Math.round(ms * (1 + (seeded(cur * 3 + i) - 0.5) * 0.16)),
            delay: i * stag,
            color: tagTone,
            still: reduce
          }
        ))
      );
      const tm = tip && people.get(tip.k);
      const tseat = tip && seatNodes.find((n) => n.k === tip.k);
      const tstat = tip ? tip.k === "dispatcher" ? dStatus : tseat ? tseat.st : "idle" : "idle";
      const tprog = tseat && tseat.s.kind !== "bench" ? prog(tseat.s.tids) : null;
      const tlast = tip && model.latestBy.get(tip.k);
      const card = tip && tm && /* @__PURE__ */ h(
        "div",
        {
          className: `sw-tip${tip.py < 190 ? " below" : ""}`,
          role: "tooltip",
          "data-sw": "tip",
          style: { left: Math.max(120, Math.min(tip.w - 120, tip.px)), top: tip.py }
        },
        /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(Avatar, { person: tm, size: "sm" }), /* @__PURE__ */ h("div", { className: "sw-grow" }, /* @__PURE__ */ h("div", { className: "nm" }, "@", tm.name), /* @__PURE__ */ h("div", { className: "rl" }, clip(tm.role, 52)))),
        /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 5 } }, statusWord(tstat) + (tprog ? ` · ${tprog[0]}/${tprog[1]}` : "") + (tm.model ? ` · ${tm.model}` : "")),
        /* @__PURE__ */ h("div", { className: "sw-sub" }, T("tip.last") + (tlast ? `#${tlast.n} ${clip(srvText(tlast.text).replace(/[*`]/g, ""), 84)}` : T("ov.silent"))),
        tm.session && /* @__PURE__ */ h("div", { className: "sw-sub", style: { color: "var(--acc)" } }, T("tip.open"))
      );
      return /* @__PURE__ */ h("div", { ref: wrapRef, className: "sw-stagewrap", "data-sw": "stagewrap" }, svg, card);
    }
    function Staff({ posts, cur, total, onSeek, real, people }) {
      const compact = (0, import_react10.useContext)(CompactCtx);
      const W = compact ? 480 : 960;
      const x0 = compact ? 30 : 40;
      const x1 = compact ? 452 : 920;
      const y0 = 26;
      const gap = 9;
      const t0 = total ? new Date(posts[0].at).getTime() : 0;
      const tN = total ? new Date(posts[total - 1].at).getTime() : 0;
      const xOf = (i) => real && tN > t0 ? x0 + (new Date(posts[i].at).getTime() - t0) / (tN - t0) * (x1 - x0) : x0 + (total <= 1 ? 0 : i / (total - 1)) * (x1 - x0);
      const px = cur <= 0 ? x0 - 14 : cur >= total ? x1 + 14 : (xOf(cur - 1) + xOf(Math.min(total - 1, cur))) / 2;
      const lane = (p) => {
        const m = people.get(p.from);
        if (p.from === "dispatcher") return 2;
        if (p.from === "user") return 0;
        if (p.from === "monitor") return 4;
        const n = m ? m.name.length + m.name.charCodeAt(0) : 1;
        return 1 + n % 4;
      };
      const svgRef = (0, import_react10.useRef)(null);
      const down = (0, import_react10.useRef)(false);
      const seek = (e) => {
        const svg = svgRef.current;
        if (!svg) return;
        const r = svg.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width * W;
        if (real && tN > t0) {
          const target = t0 + (x - x0) / (x1 - x0) * (tN - t0);
          let n = 0;
          while (n < total && new Date(posts[n].at).getTime() <= target) n += 1;
          onSeek(n);
        } else {
          onSeek(
            Math.round(Math.max(0, Math.min(1, (x - x0) / (x1 - x0))) * (total <= 1 ? 0 : total - 1)) + (total ? 1 : 0)
          );
        }
      };
      const bars = [];
      for (let i = 5; i < total; i += 5) bars.push(i);
      return /* @__PURE__ */ h(
        "svg",
        {
          ref: svgRef,
          className: "sw-staff",
          viewBox: `0 0 ${W} 92`,
          "data-sw": "staff",
          role: "slider",
          "aria-label": T("staff.aria"),
          "aria-valuemin": 0,
          "aria-valuemax": total,
          "aria-valuenow": cur,
          style: { touchAction: "none", cursor: "ew-resize" },
          onPointerDown: (e) => {
            down.current = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
            }
            seek(e);
          },
          onPointerMove: (e) => {
            if (down.current) seek(e);
          },
          onPointerUp: () => {
            down.current = false;
          }
        },
        /* @__PURE__ */ h("defs", null, /* @__PURE__ */ h("linearGradient", { id: "sw-phg", x1: 0, y1: 0, x2: 1, y2: 0 }, /* @__PURE__ */ h("stop", { offset: "0%", stopColor: STG.key, stopOpacity: 0 }), /* @__PURE__ */ h("stop", { offset: "50%", stopColor: STG.key, stopOpacity: 0.3 }), /* @__PURE__ */ h("stop", { offset: "100%", stopColor: STG.key, stopOpacity: 0 }))),
        /* @__PURE__ */ h("text", { x: compact ? 2 : 6, y: 52, fontSize: compact ? 28 : 34, fill: "#4b5164" }, "𝄞"),
        [0, 1, 2, 3, 4].map((i) => /* @__PURE__ */ h("line", { key: i, x1: x0, x2: x1, y1: y0 + i * gap, y2: y0 + i * gap, stroke: "#2e3240", strokeWidth: 1 })),
        /* @__PURE__ */ h("line", { x1: x0, x2: x0, y1: y0, y2: y0 + 4 * gap, stroke: "#4b5164", strokeWidth: 1.4 }),
        bars.map((i) => {
          const x = (xOf(i - 1) + xOf(i)) / 2;
          return /* @__PURE__ */ h("g", { key: `bar${i}`, "data-bar": i / 5 + 1 }, /* @__PURE__ */ h("line", { x1: x, x2: x, y1: y0, y2: y0 + 4 * gap, stroke: "#454a5c", strokeWidth: 1 }), /* @__PURE__ */ h("text", { x: x + 3, y: y0 - 6, fontSize: 8.5, fill: STG.mu, style: { fontVariantNumeric: "tabular-nums" } }, i / 5 + 1));
        }),
        /* @__PURE__ */ h("line", { x1: x1 + 2, x2: x1 + 2, y1: y0, y2: y0 + 4 * gap, stroke: "#4b5164", strokeWidth: 1 }),
        /* @__PURE__ */ h("line", { x1: x1 + 6, x2: x1 + 6, y1: y0, y2: y0 + 4 * gap, stroke: "#4b5164", strokeWidth: 2.6 }),
        posts.map((p, i) => {
          const x = xOf(i);
          const y = y0 + lane(p) * gap;
          const on = i < cur;
          const c = TICK_COLOR[p.tag === "未通过" || p.tag === "验收问题" ? "bad" : p.tag === "通过" || p.tag === "完成" ? "ok" : p.tag === "派单" || p.tag === "交验收" || p.tag === "复验" ? "acc" : p.tag === "新成员" || p.tag === "移除成员" ? "warn" : "acc"] || "#d9a95a";
          return /* @__PURE__ */ h("g", { key: i, "data-tick": i + 1, opacity: on ? 1 : 0.26 }, /* @__PURE__ */ h("line", { x1: x + 3.4, x2: x + 3.4, y1: y, y2: y - 20, stroke: c, strokeWidth: 1.2 }), /* @__PURE__ */ h("ellipse", { cx: x, cy: y, rx: 4.2, ry: 3.2, fill: c, transform: `rotate(-18 ${x} ${y})` }));
        }),
        /* @__PURE__ */ h("g", { "data-playhead": cur, style: { pointerEvents: "none" } }, /* @__PURE__ */ h("rect", { x: px - 10, y: 4, width: 20, height: 80, fill: "url(#sw-phg)" }), /* @__PURE__ */ h("line", { x1: px, x2: px, y1: 6, y2: 84, stroke: STG.key, strokeWidth: 1.6 }), /* @__PURE__ */ h("path", { d: `M${px - 5},3 L${px + 5},3 L${px},11 Z`, fill: STG.key })),
        total > 0 && /* @__PURE__ */ h("text", { x: x0, y: 88, fontSize: 10, fill: STG.mu }, hhmmss(posts[0].at)),
        total > 1 && /* @__PURE__ */ h("text", { x: x1, y: 88, fontSize: 10, fill: STG.mu, textAnchor: "end" }, hhmmss(posts[total - 1].at))
      );
    }
    function Mentions({ model, cur, lastPost, go, sessionId }) {
      const { posts, people } = model;
      const compact = (0, import_react10.useContext)(CompactCtx);
      const dg = useDrag(`dsh-ensemble:mentions:${sessionId}${compact ? ":c" : ""}`);
      const used = /* @__PURE__ */ new Set(["user", "dispatcher"]);
      const edges = /* @__PURE__ */ new Map();
      posts.slice(0, cur).forEach((p) => {
        used.add(p.from);
        p.to.forEach((t) => {
          used.add(t);
          const k = `${p.from}>${t}`;
          edges.set(k, (edges.get(k) || 0) + 1);
        });
      });
      const keys = [...used].filter((k) => people.has(k));
      const W = compact ? 480 : 960;
      const H = compact ? 520 : 560;
      const cx = W / 2;
      const cy = H / 2;
      const NR = compact ? 21 : 27;
      const base = { dispatcher: [cx, cy] };
      const others = keys.filter((k) => k !== "dispatcher");
      others.forEach((k, i) => {
        const a = -Math.PI / 2 + 2 * Math.PI * i / Math.max(1, others.length);
        base[k] = [cx + (compact ? 165 : 300) * Math.cos(a), cy + (compact ? 205 : 200) * Math.sin(a)];
      });
      const pos = (k) => {
        const b = base[k];
        const o = dg.off[k] || [0, 0];
        return b ? [b[0] + o[0], b[1] + o[1]] : null;
      };
      const lastKey = lastPost ? `${lastPost.from}>${lastPost.to[0]}` : "";
      return /* @__PURE__ */ h(
        "svg",
        {
          ref: dg.svgRef,
          className: "sw-gsvg",
          viewBox: `0 0 ${W} ${H}`,
          "data-sw": "mentions",
          role: "img",
          "aria-label": T("mentions.aria"),
          style: { touchAction: "none" }
        },
        /* @__PURE__ */ h("defs", null, /* @__PURE__ */ h("marker", { id: "sw-arr", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto" }, /* @__PURE__ */ h("path", { d: "M0,0L10,5L0,10z", fill: "#5b6075" }))),
        [...edges.entries()].map(([k, c]) => {
          const [a, b] = k.split(">");
          const pa = pos(a);
          const pb = pos(b);
          if (!pa || !pb) return null;
          const [x1, y1] = pa;
          const [x2, y2] = pb;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          const sx = x1 + dx / len * (NR + 1);
          const sy = y1 + dy / len * (NR + 1);
          const ex = x2 - dx / len * (NR + 5);
          const ey = y2 - dy / len * (NR + 5);
          const hot = k === lastKey;
          return /* @__PURE__ */ h("g", { key: k }, /* @__PURE__ */ h(
            "line",
            {
              x1: sx,
              y1: sy,
              x2: ex,
              y2: ey,
              stroke: hot ? "var(--acc)" : "#5b6075",
              strokeWidth: 1 + Math.min(6, c * 0.8),
              markerEnd: "url(#sw-arr)",
              opacity: hot ? 1 : 0.8
            }
          ), /* @__PURE__ */ h("text", { x: (sx + ex) / 2, y: (sy + ey) / 2 - 4, fill: "#9097a6", fontSize: 10, textAnchor: "middle" }, c));
        }),
        keys.map((k) => {
          const m = people.get(k);
          const p = pos(k);
          const [x, y] = p;
          const sid = m.session;
          return /* @__PURE__ */ h(
            "g",
            {
              key: k,
              "data-node": k.startsWith("m:") ? m.name : k,
              style: { cursor: "grab", touchAction: "none" },
              ...dg.bind(k, () => sid && go.open(sid))
            },
            /* @__PURE__ */ h(
              "circle",
              {
                cx: x,
                cy: y,
                r: NR,
                fill: "#181b25",
                stroke: lastPost && (lastPost.from === k || lastPost.to.includes(k)) ? "var(--acc)" : "#4a4332",
                strokeWidth: 2
              }
            ),
            m.avatar ? /* @__PURE__ */ h(
              "image",
              {
                href: avUrl(m.avatar),
                x: x - NR * 0.7,
                y: y - NR * 0.7,
                width: NR * 1.4,
                height: NR * 1.4,
                style: { pointerEvents: "none" }
              }
            ) : /* @__PURE__ */ h("text", { x, y: y + 5, textAnchor: "middle", fill: "#9097a6", fontSize: 14 }, k === "user" ? T("you") : "◎"),
            /* @__PURE__ */ h("text", { x, y: y + NR + 17, textAnchor: "middle", fill: "#ece8de", fontSize: compact ? 12 : 11 }, "@", m.name)
          );
        })
      );
    }
    function Graph({ model, state, go, cursor, setCursor, live, setLive }) {
      const { posts, people } = model;
      const [view, setView] = (0, import_react10.useState)("stage");
      const [playing, setPlaying] = (0, import_react10.useState)(false);
      const [pacing, setPacing] = (0, import_react10.useState)("even");
      const [speed, setSpeed] = (0, import_react10.useState)(1);
      const total = posts.length;
      const cur = live ? total : Math.min(cursor, total);
      const rp = (0, import_react10.useMemo)(() => replay(model, cur), [model, cur]);
      (0, import_react10.useEffect)(() => {
        if (!playing) return void 0;
        if (cur >= total) {
          setPlaying(false);
          return void 0;
        }
        const next = posts[cur];
        const gap = pacing === "real" && next && posts[cur - 1] ? Math.min(2600, Math.max(250, new Date(next.at).getTime() - new Date(posts[cur - 1].at).getTime())) : 900;
        const timer = setTimeout(() => {
          setLive(false);
          setCursor(cur + 1);
        }, gap / speed);
        return () => clearTimeout(timer);
      }, [playing, cur, total, pacing, speed]);
      const span = total > 1 ? new Date(posts[total - 1].at).getTime() - new Date(posts[0].at).getTime() : 0;
      const set = (n) => {
        setLive(false);
        setCursor(Math.max(0, Math.min(total, n)));
      };
      const lastPost = cur > 0 ? posts[cur - 1] : null;
      return /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("div", { className: "sw-play", "data-sw": "playbar" }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn",
          title: T("g.start"),
          onClick: () => {
            setPlaying(false);
            set(0);
          }
        },
        "⏮"
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn",
          title: T("g.prev"),
          onClick: () => {
            setPlaying(false);
            set(cur - 1);
          }
        },
        "◀"
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn on",
          title: playing ? T("g.pause") : T("g.play"),
          onClick: () => {
            if (!playing && cur >= total) set(0);
            setPlaying(!playing);
          }
        },
        playing ? "⏸" : "▶"
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: "sw-btn",
          title: T("g.next"),
          onClick: () => {
            setPlaying(false);
            set(cur + 1);
          }
        },
        "▶|"
      ), /* @__PURE__ */ h(
        "input",
        {
          type: "range",
          min: 0,
          max: total,
          value: cur,
          onChange: (e) => {
            setPlaying(false);
            set(Number(e.target.value));
          },
          "aria-label": T("g.progress")
        }
      ), /* @__PURE__ */ h("span", { className: "sw-sub" }, T("g.summary", { cur, total, dur: dur(span) })), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: `sw-btn${live ? " on" : ""}`,
          onClick: () => {
            setPlaying(false);
            setLive(true);
          }
        },
        "● ",
        T("g.live")
      ), /* @__PURE__ */ h("span", { className: "sw-seg" }, /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: view === "stage" ? "on" : "",
          "data-graph-view": "stage",
          onClick: () => setView("stage")
        },
        T("g.stage")
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: view === "dag" ? "on" : "",
          "data-graph-view": "dag",
          onClick: () => setView("dag")
        },
        T("g.dag")
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          className: view === "mentions" ? "on" : "",
          "data-graph-view": "mentions",
          onClick: () => setView("mentions")
        },
        T("g.mentions")
      )), /* @__PURE__ */ h("select", { value: pacing, onChange: (e) => setPacing(e.target.value), "aria-label": T("g.pacing") }, /* @__PURE__ */ h("option", { value: "even" }, T("g.even")), /* @__PURE__ */ h("option", { value: "real" }, T("g.real"))), /* @__PURE__ */ h("select", { value: speed, onChange: (e) => setSpeed(Number(e.target.value)), "aria-label": T("g.speed") }, [0.5, 1, 2, 4, 8].map((s) => /* @__PURE__ */ h("option", { key: s, value: s }, s, "×")))), view === "stage" ? /* @__PURE__ */ h(Stage, { model, rp, cur, lastPost, go, speed, sessionId: state.sessionId }) : view === "dag" ? /* @__PURE__ */ h(DagView, { tasks: state.tasks || [], go }) : /* @__PURE__ */ h(Mentions, { model, cur, lastPost, go, sessionId: state.sessionId }), view === "stage" && /* @__PURE__ */ h(
        Staff,
        {
          posts,
          cur,
          total,
          onSeek: (n) => {
            setPlaying(false);
            set(n);
          },
          real: pacing === "real",
          people
        }
      ), view === "stage" && /* @__PURE__ */ h("div", { className: "sw-legend", "data-sw": "legend" }, /* @__PURE__ */ h("span", null, /* @__PURE__ */ h("i", { style: { borderColor: "var(--ok)" } }), T("lg.done")), /* @__PURE__ */ h("span", null, /* @__PURE__ */ h("i", { style: { borderColor: "#d98a5b", borderTopColor: "transparent" } }), T("lg.running")), /* @__PURE__ */ h("span", null, /* @__PURE__ */ h("i", { style: { borderColor: "#d6cdb5", borderStyle: "dashed" } }), T("lg.waiting")), /* @__PURE__ */ h("span", null, /* @__PURE__ */ h("i", { style: { borderColor: "var(--bad)" } }), T("lg.error")), /* @__PURE__ */ h("span", null, T("lg.msg")), /* @__PURE__ */ h("span", null, T("lg.drag"))), lastPost && /* @__PURE__ */ h("div", { className: "sw-sub", style: { marginTop: 8 } }, "#", lastPost.n, " @", people.get(lastPost.from)?.name || lastPost.from, " →", " ", lastPost.to.map((k) => `@${people.get(k)?.name || k}`).join(", "), lastPost.tag ? ` [${tagLabel(lastPost.tag)}]` : "", " ", clip(srvText(lastPost.text).replace(/[*`]/g, ""), 120)));
    }

    // src/client/styles.css
    var styles_default = ".sw-root{--bg:#12141c;--pn:#181b25;--pn2:#1f2330;--ln:#2a2e3b;--tx:#ece8de;--mu:#9097a6;--acc:#d9a95a;--ok:#86c79f;--warn:#e8894a;--bad:#ee5d4a;\n  box-sizing:border-box;min-height:100%;overflow:visible;background:var(--bg);color:var(--tx);font-size:13px;line-height:19px;padding:0 0 200px}\n.sw-root *{box-sizing:border-box}\n.sw-top{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--ln);padding:14px 28px 0}\n.sw-title{display:flex;align-items:center;gap:12px;margin-bottom:10px}\n.sw-title h1{font-size:18px;line-height:26px;margin:0;font-weight:600}\n.sw-live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ok)}\n.sw-live.idle{color:var(--mu)}\n.sw-automode.dispatcher{color:#0b5a7a;background:#e1f3fa;border-color:#8ccbe3}\n.sw-automode{display:inline-flex;align-items:center;font-size:12px;line-height:18px;padding:0 8px;border-radius:9px;color:#8a5a00;background:#fff1d6;border:1px solid #f0c978;white-space:nowrap}\n.sw-live i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block}\n.sw-live:not(.idle) i{animation:sw-pulse 1.4s ease-in-out infinite}\n@keyframes sw-pulse{50%{opacity:.3}}\n@media (prefers-reduced-motion:reduce){.sw-live i,.sw-dot.run{animation:none!important}}\n.sw-links{margin-left:auto;display:flex;gap:14px;font-size:12px}\n.sw-cmd{display:inline-block;margin-top:3px;font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--pn2);border:1px solid var(--ln);border-radius:6px;padding:2px 6px;word-break:break-all;white-space:pre-wrap;color:var(--tx)}\n.sw-btn.danger{border-color:var(--bad);color:var(--bad)}\n.sw-links a{color:var(--mu);text-decoration:none}.sw-links a:hover{color:var(--tx);text-decoration:underline}\n.sw-tabs{display:flex;gap:4px}\n.sw-tab{font:inherit;background:none;border:0;color:var(--mu);padding:8px 14px;cursor:pointer;border-bottom:2px solid transparent;display:inline-flex;gap:6px;align-items:center}\n.sw-tab:hover{color:var(--tx)}.sw-tab[aria-selected=true]{color:var(--tx);border-bottom-color:var(--acc)}\n.sw-tab .n{font-size:11px;padding:0 6px;border-radius:9px;background:var(--pn2);color:var(--mu)}\n.sw-body{padding:14px 28px;max-width:1180px}\n.sw-h{font-size:11px;letter-spacing:.08em;color:var(--mu);margin:14px 0 6px;font-weight:600;text-transform:uppercase}\n.sw-card{background:var(--pn);border:1px solid var(--ln);border-radius:12px;padding:10px 14px}\n.sw-card.here{border-color:var(--acc);box-shadow:0 0 0 1px var(--acc) inset}\n.sw-goal h2{margin:0 0 2px;font-size:15px;line-height:22px}.sw-goal p{margin:0;color:var(--mu)}\n.sw-row{display:flex;align-items:center;gap:10px;min-width:0}.sw-grow{flex:1;min-width:0}\n.sw-sub{color:var(--mu);font-size:12px;line-height:17px}\n.sw-btn{font:inherit;font-size:12px;cursor:pointer;border-radius:8px;border:1px solid var(--ln);background:var(--pn2);color:var(--tx);padding:4px 10px}\n.sw-btn:hover:not(:disabled){border-color:var(--acc)}.sw-btn:disabled{opacity:.4;cursor:default}\n.sw-btn.on{border-color:var(--acc);color:var(--acc)}.sw-btn.go{color:var(--acc)}.sw-btn.rej{color:var(--bad)}\n.sw-dot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--mu)}\n.sw-dot.run{background:var(--ok);animation:sw-pulse 1.4s ease-in-out infinite}.sw-dot.ok{background:var(--ok)}.sw-dot.bad{background:var(--bad)}.sw-dot.wait{background:var(--warn)}\n.sw-bar{height:5px;border-radius:3px;background:var(--pn2);overflow:hidden;width:120px;flex:none}.sw-bar b{display:block;height:100%;background:var(--ok)}\n.sw-thread{cursor:pointer;margin-bottom:6px;padding:7px 12px}.sw-thread.compact .sw-row{min-height:22px}.sw-thread:hover{border-color:#4a4332}\n.sw-chev{color:var(--mu);transition:transform .15s}.sw-chev.open{transform:rotate(90deg)}\n.sw-av{width:34px;height:34px;object-fit:contain;border-radius:9px;background:var(--pn2);border:1px solid var(--ln);padding:2px;flex:none}\n.sw-av.lg{width:52px;height:52px;border-radius:13px;padding:4px}.sw-av.sm{width:24px;height:24px;border-radius:7px;padding:1px}\n.sw-av.click{cursor:pointer}.sw-av.click:hover{border-color:var(--acc)}\n.sw-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}\n.sw-chip{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;border-radius:999px;border:1px solid var(--ln);background:var(--pn);color:var(--mu);padding:3px 10px 3px 4px;cursor:pointer}\n.sw-chip:hover{border-color:#4a4332;color:var(--tx)}.sw-chip.on{border-color:var(--acc);color:var(--tx);background:#2a2519}\n.sw-chip .sw-av{width:22px;height:22px;border-radius:50%;padding:1px}.sw-chip .c{font-size:11px;color:var(--mu)}\n.sw-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}\n.sw-tools input,.sw-tools select{font:inherit;font-size:12px;background:var(--pn);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:5px 9px}\n.sw-tools input[type=search]{min-width:200px}\n.sw-pop{position:absolute;z-index:6;background:var(--pn2);border:1px solid var(--ln);border-radius:10px;padding:10px;margin-top:4px;display:flex;flex-direction:column;gap:6px;min-width:160px}\n.sw-pop label{display:flex;gap:8px;align-items:center;font-size:12px;cursor:pointer}\n.sw-post{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid #1f222d}\n.sw-post .hd{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}\n.sw-post .who{font-weight:600}.sw-post .meta{color:var(--mu);font-size:11px}\n.sw-tag{font-size:11px;padding:0 7px;border-radius:6px;background:var(--pn2);color:var(--mu)}\n.sw-tag.ok{color:var(--ok)}.sw-tag.bad{color:var(--bad)}.sw-tag.acc{color:var(--acc)}.sw-tag.warn{color:var(--warn)}\n.sw-md{margin-top:3px;overflow-wrap:anywhere}.sw-md p{margin:0 0 6px}.sw-md ul{margin:0 0 6px;padding-left:18px}\n.sw-md code{font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--pn2);border:1px solid var(--ln);border-radius:5px;padding:0 5px}\n.sw-md.clamp{max-height:7.4em;overflow:hidden;-webkit-mask-image:linear-gradient(#000 60%,transparent);mask-image:linear-gradient(#000 60%,transparent)}\n.sw-more{font:inherit;font-size:11px;background:none;border:0;color:var(--acc);cursor:pointer;padding:0}\n.sw-empty{color:var(--mu);font-size:12px;padding:10px 0}\n.sw-warn{color:var(--warn);font-size:12px}\n.sw-play{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}\n.sw-play input[type=range]{flex:1;min-width:160px;accent-color:var(--acc)}\n.sw-play select{font:inherit;font-size:12px;background:var(--pn);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:4px 8px}\n.sw-seg{display:inline-flex;border:1px solid var(--ln);border-radius:8px;overflow:hidden}.sw-seg button{font:inherit;font-size:12px;background:var(--pn);color:var(--mu);border:0;padding:4px 12px;cursor:pointer}.sw-seg button.on{background:#2a2519;color:var(--tx)}\n.sw-gsvg{width:100%;height:auto;background:var(--pn);border:1px solid var(--ln);border-radius:12px}\n.sw-gsvg{max-height:70vh;display:block;margin:0 auto}\n.sw-staff{width:100%;height:auto;margin-top:6px;background:var(--pn);border:1px solid var(--ln);border-radius:12px;display:block}\n.sw-gsvg{background:#12141c}\n.sw-stagewrap{position:relative}\n.sw-par1{transform:translate(calc(var(--px,0)*-3px),calc(var(--py,0)*-2px));transition:transform .3s ease-out}\n.sw-par2{transform:translate(calc(var(--px,0)*-6px),calc(var(--py,0)*-4px));transition:transform .3s ease-out}\n.sw-par3{transform:translate(calc(var(--px,0)*1.5px),calc(var(--py,0)*1px));transition:transform .3s ease-out}\n.sw-prog{transition:stroke-dashoffset .7s cubic-bezier(.22,.8,.3,1),stroke .3s}\n.sw-ring-run{animation:sw-breathe 2.4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}\n@keyframes sw-breathe{0%,100%{opacity:.75;transform:rotate(-90deg) scale(1)}50%{opacity:1;transform:rotate(-90deg) scale(1.06)}}\n.sw-ring-wait{animation:sw-waitpulse 3.6s ease-in-out infinite}\n@keyframes sw-waitpulse{0%,100%{opacity:.45}50%{opacity:1}}\ng.sw-ring-err{animation:sw-shake 3s ease-in-out infinite}\n@keyframes sw-shake{0%,22%,100%{transform:translateX(0)}3%{transform:translateX(-1.6px)}7%{transform:translateX(1.6px)}11%{transform:translateX(-1.2px)}15%{transform:translateX(1.2px)}19%{transform:translateX(-.6px)}}\n.sw-spark{transform-box:fill-box;transform-origin:center;animation:sw-sparkle .9s ease-out both}\n@keyframes sw-sparkle{0%{opacity:0}25%{opacity:1}100%{opacity:0}}\n.sw-flash{transform-box:fill-box;transform-origin:center;animation:sw-flash .7s ease-out both}\n@keyframes sw-flash{0%{opacity:0;transform:scale(1)}18%{opacity:.8}100%{opacity:0;transform:scale(1.6)}}\n.sw-beam{transition:opacity .5s ease}\n.sw-dust{opacity:0;animation:sw-dust var(--dur,8s) linear var(--del,0s) infinite}\n@keyframes sw-dust{0%{opacity:0;transform:translate(0,0)}15%{opacity:.55}85%{opacity:.35}100%{opacity:0;transform:translate(var(--dx,6px),-70px)}}\n.sw-keylight{animation:sw-keyb 7s ease-in-out infinite}\n@keyframes sw-keyb{0%,100%{opacity:.85}50%{opacity:1}}\n.sw-sweep{animation:sw-sweep 9s ease-in-out var(--del,0s) infinite;opacity:0}\n@keyframes sw-sweep{0%,70%{transform:translateX(-14px) rotate(0);opacity:0}78%{opacity:.7}90%{opacity:0}100%{transform:translateX(16px);opacity:0}}\n.sw-paused *{animation-play-state:paused!important}\n.sw-seat{outline:none}.sw-focus{opacity:0}.sw-seat:focus-visible .sw-focus{opacity:1}\n.sw-tip{position:absolute;z-index:4;pointer-events:none;width:230px;background:#1b1e29;border:1px solid #3a3f4f;border-radius:10px;padding:9px 11px;box-shadow:0 8px 22px rgba(0,0,0,.45);transform:translate(-50%,-100%) translateY(-6px);font-size:12px;line-height:17px;animation:sw-tipin .16s ease-out}\n.sw-tip.below{transform:translate(-50%,0) translateY(28px)}\n.sw-tip .nm{font-weight:600;color:var(--tx)}.sw-tip .rl{color:var(--mu)}\n@keyframes sw-tipin{from{opacity:0}to{opacity:1}}\n@media (prefers-reduced-motion:reduce){.sw-par1,.sw-par2,.sw-par3,.sw-prog,.sw-beam{transition:none!important}.sw-ring-run,.sw-ring-wait,g.sw-ring-err,.sw-keylight,.sw-sweep,.sw-tip{animation:none!important}.sw-dust,.sw-flash,.sw-spark{display:none}}\n.sw-legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--mu)}\n.sw-legend span{display:inline-flex;align-items:center;gap:6px}\n.sw-legend i{width:14px;height:14px;border-radius:50%;display:inline-block;border:2px solid}\n.sw-side-scroll{box-sizing:border-box;height:100%;overflow:auto;background:#12141c}\n.sw-root.sw-host-side{padding-bottom:28px;min-height:100%}\n.sw-compact .sw-body{max-width:none}\n.sw-compact .sw-gsvg{max-width:560px}\n.sw-compact .sw-staff{max-width:560px}\n.sw-compact .sw-play input[type=range]{min-width:120px;flex-basis:100%;order:9}\n.sw-narrow .sw-top{padding:10px 12px 0}\n.sw-narrow .sw-body{padding:10px 12px}\n.sw-narrow .sw-title{flex-wrap:wrap;gap:6px 10px}\n.sw-narrow .sw-title h1{font-size:15px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.sw-narrow .sw-tabs{overflow-x:auto;scrollbar-width:none;gap:0;margin:0 -12px;padding:0 6px}\n.sw-narrow .sw-tabs::-webkit-scrollbar{display:none}\n.sw-narrow .sw-tab{padding:7px 9px;flex:none;white-space:nowrap}\n.sw-narrow .sw-card{padding:9px 11px}\n.sw-narrow .sw-row{flex-wrap:wrap}\n.sw-narrow .sw-bar{width:56px}\n.sw-narrow .sw-tools{gap:6px}\n.sw-narrow .sw-tools input[type=search]{min-width:0;flex:1 1 120px}\n.sw-narrow .sw-tools select{max-width:100%}\n.sw-narrow .sw-play{gap:6px}\n.sw-narrow .sw-play .sw-sub{flex-basis:100%}\n.sw-narrow .sw-legend{gap:6px 12px}\n.sw-narrow .sw-post{gap:8px}\n.sw-narrow .sw-md{overflow-wrap:anywhere}\n.sw-narrow .sw-tip{width:200px}\n.sw-wt{margin-top:8px;padding:8px 10px;border:1px solid var(--bd);border-radius:8px;background:rgba(255,255,255,.02)}\n.sw-wt-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}\n.sw-wt-br{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--mu);background:rgba(255,255,255,.05);padding:1px 6px;border-radius:4px}\n.sw-diff{margin:8px 0 0;padding:8px;max-height:280px;overflow:auto;border:1px solid var(--bd);border-radius:6px;background:#0e1017;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;white-space:pre;tab-size:2}\n.sw-diff .dl{display:block;padding:0 4px}\n.sw-diff .dl.add{background:rgba(46,160,67,.16);color:#7ee787}\n.sw-diff .dl.del{background:rgba(248,81,73,.16);color:#ffa198}\n.sw-diff .dl.hunk{color:#79c0ff}\n.sw-diff .dl.hdr{color:var(--mu);font-weight:600}\n.sw-patch-box{margin-top:8px;padding:6px 8px;border:1px dashed var(--bd);border-radius:6px;font-size:11px;color:var(--mu);overflow-wrap:anywhere}\n.sw-patch-box code{display:block;margin-top:3px;color:var(--tx);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}\n.sw-form{margin-top:8px;padding:10px;border:1px solid var(--bd);border-radius:8px;background:rgba(255,255,255,.025);display:flex;flex-direction:column;gap:8px}\n.sw-fgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px}\n.sw-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--mu)}\n.sw-field input,.sw-field select{background:#12141c;color:var(--tx);border:1px solid var(--bd);border-radius:6px;padding:5px 8px;font-size:12px}\n.sw-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--tx);cursor:pointer}\n.sw-fmember{padding:8px;border:1px solid var(--bd);border-radius:6px;background:rgba(0,0,0,.18);display:flex;flex-direction:column;gap:6px}\n.sw-seg{display:inline-flex;gap:4px;flex-wrap:wrap}\n.sw-seg .sw-btn.on{border-color:var(--acc);color:var(--acc);background:rgba(99,140,255,.12)}\n.sw-audit-item{padding:8px 10px;border:1px solid var(--bd);border-radius:8px;margin-bottom:6px;background:rgba(255,255,255,.018)}\n.sw-launch{margin-top:12px;padding:12px;border:1px solid var(--bd);border-radius:10px;background:rgba(255,255,255,.025);display:flex;flex-direction:column;gap:8px}\n.sw-launch input{background:#12141c;color:var(--tx);border:1px solid var(--bd);border-radius:6px;padding:7px 10px;font-size:13px;width:100%;box-sizing:border-box}\n";

    // src/client/SwarmView.tsx
    var NARROW_PX = 520;
    var COMPACT_PX = 720;
    function ensureStyle() {
      if (typeof document === "undefined" || document.querySelector('style[data-plugin-css="dsh-ensemble"]')) return;
      const tag = document.createElement("style");
      tag.setAttribute("data-plugin-css", "dsh-ensemble");
      tag.textContent = styles_default;
      document.head.appendChild(tag);
    }
    function SwarmView({
      sessionId,
      openSession,
      host
    }) {
      ensureStyle();
      useLang();
      const rootRef = (0, import_react11.useRef)(null);
      const [width, setWidth] = (0, import_react11.useState)(0);
      (0, import_react11.useLayoutEffect)(() => {
        const el = rootRef.current;
        if (!el) return void 0;
        setWidth(el.getBoundingClientRect().width);
        if (typeof ResizeObserver === "undefined") return void 0;
        const ro = new ResizeObserver(([en]) => {
          const w = Math.round(en.contentRect.width);
          setWidth((o) => Math.abs(o - w) >= 2 ? w : o);
        });
        ro.observe(el);
        return () => ro.disconnect();
      }, []);
      const { state, refresh } = useSwarm(sessionId);
      const [tab, setTab] = (0, import_react11.useState)("overview");
      const [filter, setFilter] = (0, import_react11.useState)("");
      const [cursor, setCursor] = (0, import_react11.useState)(0);
      const [live, setLive] = (0, import_react11.useState)(true);
      const [note, setNote] = (0, import_react11.useState)("");
      const [launchGoal, setLaunchGoal] = (0, import_react11.useState)("");
      const [launching, setLaunching] = (0, import_react11.useState)(false);
      const go = (0, import_react11.useMemo)(
        () => ({
          open: (sid) => {
            if (!sid) return;
            try {
              openSession(sid);
            } catch (e) {
              setNote(T("err.open", { e: String(e && e.message || e) }));
            }
          },
          draft: async (id, ok) => {
            const r = await fetch(`${B}/api/requests/${encodeURIComponent(id)}/${ok ? "confirm" : "reject"}`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(ok ? { team: {} } : {})
            }).then((x) => x.json()).catch(() => ({}));
            if (!r.ok) setNote(T(ok ? "err.confirm" : "err.op", { e: r.error || "" }));
            refresh();
          },
          verify: async (taskId, teamId, role) => {
            const actor = state.actor || "";
            const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/verify${q(actor)}`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ team: teamId, role, actor })
            }).then((x) => x.json()).catch(() => ({}));
            setNote(r.ok ? T("ok.verify", { role }) : T("err.verify", { e: r.error || "" }));
            refresh();
          },
          decide: async (id, allow) => {
            const actor = state.actor || "";
            await fetch(`${B}/api/approvals/${id}/${allow ? "approve" : "reject"}${q(actor)}`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ actor })
            });
            refresh();
          },
          wtInspect: async (taskId) => fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree?diff=1`, {
            credentials: "same-origin"
          }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) })),
          wtMerge: async (taskId, strategy = "merge") => {
            const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/merge`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ strategy })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(
              r.ok ? T("wt.mergeok", { c: String(r.mergeCommit || "").slice(0, 8) || "HEAD" }) : T("wt.err", { e: r.error || "" })
            );
            refresh();
            return r;
          },
          wtPatch: async (taskId) => {
            const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/patch`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({})
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("wt.patchok", { p: r.patchFile || "" }) : T("wt.err", { e: r.error || "" }));
            refresh();
            return r;
          },
          wtDiscard: async (taskId) => {
            const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/discard`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({})
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("wt.discardok") : T("wt.err", { e: r.error || "" }));
            refresh();
            return r;
          },
          confirmDraftWithEdits: async (id, edits) => {
            const r = await fetch(`${B}/api/requests/${encodeURIComponent(id)}/confirm`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ team: edits, edits })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            if (!r.ok) setNote(T("err.confirm", { e: r.error || "" }));
            refresh();
            return r;
          },
          createTeam: async (payload) => {
            const managedBy = state.actor || void 0;
            const r = await fetch(`${B}/api/teams`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...payload, ...managedBy ? { managedBy } : {} })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(
              r.ok ? T("tm.created", { name: r.team?.name || payload.name || "" }) : T("tm.err", { e: r.error || "" })
            );
            refresh();
            return r;
          },
          updateTeam: async (teamId, patch) => {
            const r = await fetch(`${B}/api/teams/${encodeURIComponent(teamId)}`, {
              method: "PATCH",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(patch)
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("tm.saved") : T("tm.err", { e: r.error || "" }));
            refresh();
            return r;
          },
          toggleTeamEnabled: async (teamId, enabled) => {
            const r = await fetch(`${B}/api/teams/${encodeURIComponent(teamId)}/disable`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("tm.saved") : T("tm.err", { e: r.error || "" }));
            refresh();
            return r;
          },
          setApprovalMode: async (mode) => {
            const r = await fetch(`${B}/api/approval-mode`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ actor: state.actor || "", mode })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("au.mode.ok", { m: mode }) : T("err.op", { e: r.error || "" }));
            refresh();
            return r;
          },
          setPermissionPrefs: async (silent) => {
            const r = await fetch(`${B}/api/permission-prefs`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ silent })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setNote(r.ok ? T("au.prefs.saved") : T("err.op", { e: r.error || "" }));
            refresh();
            return r;
          },
          loadOptions: async () => fetch(`${B}/api/options?sessionId=${encodeURIComponent(sessionId)}`, {
            credentials: "same-origin"
          }).then((x) => x.json()).catch(() => ({ ok: false, options: { workspaces: [], models: [] } })),
          startDispatcher: async (goal) => {
            setLaunching(true);
            const r = await fetch(`${B}/api/session/start-dispatcher`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ sessionId, goal: String(goal || "").trim() || void 0 })
            }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
            setLaunching(false);
            if (r.ok && r.sessionId) {
              setNote(T("launch.ok", { id: r.sessionId }));
              try {
                openSession(r.sessionId);
              } catch {
              }
            } else {
              setNote(T("launch.err", { e: r.error || "" }));
            }
            return r;
          }
        }),
        [openSession, sessionId, state.actor, refresh]
      );
      const narrow = width > 0 && width < NARROW_PX;
      const compact = width > 0 && width < COMPACT_PX;
      const shell = (kids, top) => /* @__PURE__ */ h(CompactCtx.Provider, { value: compact }, /* @__PURE__ */ h(
        "div",
        {
          ref: rootRef,
          className: `sw-root${narrow ? " sw-narrow" : ""}${compact ? " sw-compact" : ""}${host === "sidebar" ? " sw-host-side" : ""}`,
          "data-ensemble-view": host === "sidebar" ? "sidebar" : "session",
          "data-width": Math.round(width)
        },
        top,
        /* @__PURE__ */ h("div", { className: "sw-body" }, kids)
      ));
      const titleBar = (teamTitle2, liveOn2, counts, autoMode) => /* @__PURE__ */ h("div", { className: "sw-top" }, /* @__PURE__ */ h("div", { className: "sw-title" }, /* @__PURE__ */ h("h1", null, teamTitle2 || T("tab.title")), /* @__PURE__ */ h("span", { className: `sw-live${liveOn2 ? "" : " idle"}`, "data-sw": "live" }, /* @__PURE__ */ h("i", null), liveOn2 ? T("live.on") : T("live.idle")), autoMode && /* @__PURE__ */ h(
        "span",
        {
          className: `sw-automode${autoMode === "dispatcher" ? " dispatcher" : ""}`,
          "data-sw": "auto-mode",
          "data-mode": autoMode,
          title: T(autoMode === "dispatcher" ? "auto.dispatcher.tip" : "auto.tip")
        },
        T(autoMode === "dispatcher" ? "auto.dispatcher" : "auto.on")
      )), /* @__PURE__ */ h("div", { className: "sw-tabs", role: "tablist" }, [
        ["overview", T("tab.overview"), void 0],
        ["board", T("tab.board"), counts && counts.posts],
        ["members", T("tab.members"), counts && counts.members],
        ["graph", T("tab.graph"), void 0],
        ["audit", T("tab.audit"), counts && counts.audit]
      ].map(([id, label, n]) => /* @__PURE__ */ h(
        "button",
        {
          key: id,
          type: "button",
          role: "tab",
          "aria-selected": tab === id,
          "data-sw-tab": id,
          className: "sw-tab",
          onClick: () => setTab(id)
        },
        label,
        n != null && /* @__PURE__ */ h("span", { className: "n" }, n)
      ))));
      if (state.phase === "loading") return shell(/* @__PURE__ */ h("p", { className: "sw-sub" }, T("loading")), titleBar("", false));
      if (state.phase === "unauth") return shell(/* @__PURE__ */ h("p", { className: "sw-warn" }, T("unauth")), titleBar("", false));
      if (state.phase === "error") {
        return shell(/* @__PURE__ */ h("p", { className: "sw-warn" }, T("err.read", { m: state.message })), titleBar("", false));
      }
      if (state.phase === "none") {
        return shell(
          [
            note && /* @__PURE__ */ h("p", { key: "n", className: "sw-warn" }, note),
            /* @__PURE__ */ h("p", { key: 1, className: "sw-sub" }, T("none.1")),
            /* @__PURE__ */ h("p", { key: 2, className: "sw-sub" }, T("none.2")),
            /* @__PURE__ */ h("div", { key: "launch", className: "sw-launch", "data-sw": "launcher" }, /* @__PURE__ */ h("b", null, T("launch.title")), /* @__PURE__ */ h(
              "input",
              {
                type: "text",
                "data-launch-goal": "1",
                placeholder: T("launch.placeholder"),
                value: launchGoal,
                onChange: (e) => setLaunchGoal(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === "Enter" && !launching) go.startDispatcher(launchGoal);
                }
              }
            ), /* @__PURE__ */ h("div", { className: "sw-row" }, /* @__PURE__ */ h(
              "button",
              {
                type: "button",
                className: "sw-btn go",
                "data-launch-dispatcher": "1",
                disabled: launching,
                onClick: () => go.startDispatcher(launchGoal)
              },
              launching ? T("launch.busy") : T("launch.btn")
            )), /* @__PURE__ */ h("div", { className: "sw-sub" }, T("launch.hint")))
          ],
          titleBar("", false)
        );
      }
      const model = derive(state);
      const liveOn = (state.tasks || []).some((t) => ["running", "queued", "blocked", "verifying"].includes(t.status));
      const teamTitle = (state.teams || []).map((t) => t.name || t.id).join(" · ");
      const overviewReplay = replay(model, model.posts.length);
      const body = tab === "overview" ? /* @__PURE__ */ h(Overview, { model, state, go, filter, setFilter, live: overviewReplay }) : tab === "board" ? /* @__PURE__ */ h(Board, { model, state, go }) : tab === "members" ? /* @__PURE__ */ h(Members, { model, state, go }) : tab === "audit" ? /* @__PURE__ */ h(AuditPanel, { state, go }) : /* @__PURE__ */ h(Graph, { model, state, go, cursor, setCursor, live, setLive });
      return shell(
        [
          note && /* @__PURE__ */ h("p", { key: "n", className: "sw-warn" }, note),
          /* @__PURE__ */ h("div", { key: "b" }, body)
        ],
        titleBar(
          teamTitle,
          liveOn,
          {
            posts: model.posts.length,
            members: model.members.length + 1,
            audit: (state.audit || []).length || void 0
          },
          state.sb && (state.sb.approvalMode === "auto" || state.sb.approvalMode === "dispatcher") ? state.sb.approvalMode : ""
        )
      );
    }

    // src/client/index.tsx
    var NS = "dsh-ensemble";
    var VIEW_ID = "dsh-ensemble";
    var inject = ["slots", "locale", "uiWorkspace", "sidebarRightTabs"];
    function apply(ctx) {
      ctx.effect(
        () => ctx.locale.register(NS, {
          zh: { "view.ensemble": "合奏", "side.title": "合奏", "side.desc": "这个会话的完整合奏视图，按侧栏宽度排版" },
          en: {
            "view.ensemble": "合奏 Ensemble",
            "side.title": "合奏 Ensemble",
            "side.desc": "The full Ensemble view of this session, sized for the sidebar"
          }
        }),
        "dsh-ensemble: dictionaries"
      );
      ctx.effect(() => {
        langStore.dsh = ctx.locale.getLocale();
        for (const f of langStore.subs) f();
        return ctx.locale.subscribe(() => {
          langStore.dsh = ctx.locale.getLocale();
          for (const f of langStore.subs) f();
        });
      }, "dsh-ensemble: follow DSH language");
      const t = ctx.locale.bind(NS);
      const openSession = (id) => ctx.uiWorkspace.openSession(id);
      ctx.effect(
        () => ctx.slots.inject(
          "conversation.view",
          () => ctx.slots.register(
            {
              name: "conversation.view",
              id: VIEW_ID,
              order: 20,
              locale: NS,
              label: () => t("view.ensemble"),
              inject: (sessionId) => ({ sessionId, openSession })
            },
            function EnsembleView(props) {
              return /* @__PURE__ */ h(SwarmView, { sessionId: props.sessionId, openSession: props.openSession, host: "tab" });
            }
          )
        ),
        "dsh-ensemble: conversation view"
      );
      const SIDE_ID = "dsh-ensemble/sidebar";
      ctx.effect(
        () => ctx.sidebarRightTabs.register({
          id: SIDE_ID,
          kind: "dsh-ensemble",
          priority: "extension",
          title: () => t("side.title"),
          guide: [{ id: "ensemble", order: 60, title: () => t("side.title"), description: () => t("side.desc") }]
        }),
        "dsh-ensemble: sidebar page type"
      );
      ctx.effect(
        () => ctx.slots.inject(
          "sidebar.right.pane.tab",
          () => ctx.slots.register(
            {
              name: "sidebar.right.pane.tab",
              key: SIDE_ID,
              locale: NS,
              inject: (sessionId) => ({ sessionId, openSession })
            },
            function EnsembleSide(props) {
              return /* @__PURE__ */ h("div", { className: "sw-side-scroll" }, /* @__PURE__ */ h(SwarmView, { sessionId: props.sessionId, openSession: props.openSession, host: "sidebar" }));
            }
          )
        ),
        "dsh-ensemble: sidebar page body"
      );
    }

    return module.exports
  },
})
