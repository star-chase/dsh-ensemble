# 合奏（dsh-ensemble）头像素材规格 · v2（18 种，按实际交付的这一批写）

摄取进插件用：`python3 scripts/ingest-avatars.py --src <放素材的目录>`（在仓库根目录运行），校验不通过的乐器不会被复制。

## 乐器（18）与文件名
文件名 = 乐器 id（小写、连字符），每种 3 个文件：`<id>.png`、`<id>.webp`、`<id>.gif`。

| id | 中文 | 用途 | 主色 |
|---|---|---|---|
| baton | 指挥棒 | 调度员（固定，不分给成员） | 金→琥珀→橙红 |
| metronome | 节拍器 | 监控（固定，不分给成员） | 紫→紫红 |
| violin | 小提琴 | 成员（角色 fixer/dev…） | 绯红→玫红→品红 |
| cello | 大提琴 | 成员（backend…） | 棕金→青铜 |
| flute | 长笛 | 成员（docs…） | 翠绿→青 |
| trumpet | 小号 | 成员（frontend…） | 柠檬黄→金→黄绿 |
| piano | 钢琴 | 成员 | 淡薄荷→海沫绿 |
| tuning-fork | 音叉 | 验收人（verifier 专用优先） | 青→天蓝→蓝 |
| viola | 中提琴 | 成员（planner…） | 橘→朱红→炭红 |
| double-bass | 低音提琴 | 成员（ops…） | 靛→群青→蓝紫 |
| harp | 竖琴 | 成员（researcher…） | 青柠→叶绿→春绿 |
| clarinet | 单簧管 | 成员（designer…） | 紫红→艳粉→兰紫 |
| oboe | 双簧管 | 成员（editor…） | 淡紫→长春花蓝→薰衣草 |
| french-horn | 圆号（注意文件名是 `french-horn`，不是 `horn`） | 成员（security…） | 水蓝→绿松石→海蓝 |
| trombone | 长号 | 成员（release…） | 桃→玫瑰金→灰玫瑰 |
| timpani | 定音鼓 | 成员（perf…） | 银白→冰蓝→钢蓝 |
| saxophone | 萨克斯 | 成员（notifier…） | 猩红→朱红→珊瑚 |
| xylophone | 木琴 | 成员（tester/qa…） | 春绿→青柠→黄绿 |

成员可用 16 种（除 baton、metronome），所以一个小队最多 16 人不会重复。

## 文件规格（插件校验脚本按此执行）
- **PNG（静态）**：256×256，RGBA，**透明背景**（四角 alpha=0），霓虹线条主体居中、四周留出光晕。用于静态显示、`prefers-reduced-motion`、动图加载失败时的兜底。
- **WebP（主图，动图）**：512×512，RGBA，**透明背景**，**30 帧 × 80 ms**（2.4 s 一圈），无缝循环（loop=0），**单个 ≤ 600 KB**。成员忙碌/悬停时播放。
- **GIF（兜底）**：256×256，**不透明**，背景已垫成看板底色 `#12141c`，30 帧 × 80 ms，loop=0，帧数与 WebP 相同。**只能用在深色界面**（浅色底会露出深色方块）；仅在 WebP 加载失败时作为动图兜底。
- 风格：黑底上的霓虹线稿 + 柔和外发光，同一套线宽与发光强度，乐器朝向各自固定，动画是光在线条上流动/呼吸，不改变轮廓。

## 使用规则（插件里已按此实现）
1. 动图用 WebP（`/dispatch-board/ui/avatars/<id>.webp`）；静态与减少动效用 PNG（`/avatars/<id>`）；WebP 失败 → GIF（仅深色看板）→ PNG。
2. 看板保持深色。已知钢琴、定音鼓、大提琴、长号在浅色底上偏淡，不要放到浅色界面。
3. 缺文件时优雅回退到原来的 8 个：viola→violin，double-bass→cello，harp→piano，clarinet/oboe→flute，french-horn/trombone/saxophone→trumpet，timpani→metronome，xylophone→piano；分配时只发放已安装的乐器。
4. 分配（确定、稳定、不重复）：已存头像的成员保留并占位；其余先按角色名映射（fixer→violin、tester/qa→xylophone、docs→flute、designer→clarinet、ops→double-bass、planner→viola、researcher→harp、security→french-horn、perf→timpani、release→trombone、editor→oboe、notifier→saxophone、backend→cello、frontend→trumpet；验收人→tuning-fork），该乐器空闲才用；否则对成员 id（`FNV-1a`）取模，在**尚未使用**的乐器里挑。成员只增不减时，已有成员不会被换掉。

## 新增/替换乐器的流程
1. 把 `<id>.png/.webp/.gif` 放进素材目录（id 必须在 `lib/avatars.js` 的 `AVATAR_IDS` 里；新增乐器先在那里加 id、中文名、回退映射）。
2. `python3 scripts/ingest-avatars.py --check --strict` 只校验；去掉 `--check` 才复制到 `avatars/neon/`。
3. `node scripts/test-swarm-units.mjs`（`avatar_unit_neon_bundle_files` 会逐个检查 18 × 3 个文件）。
