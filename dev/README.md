# CodexHost 插件开发与复验

本目录与 `codex-api-providers`、`codex-model-guard` 两个插件目录同级。开发归档包含运行源码、截图、固定版本的依赖、许可、构建工具与测试。归档应先解压，导入插件时选择对应目录或单独的安装包。

## 离线验证与打包

在解压后的根目录执行以下命令。使用 Node.js 22 与 Python 3.11 或更新版本。运行时依赖已内置，无需安装 npm 包。

```powershell
node --test dev/test.mjs dev/providers-test.mjs dev/providers-adapters-test.mjs dev/providers-catalog-test.mjs dev/providers-recover-test.mjs dev/providers-visibility-test.mjs dev/providers-protocols-test.mjs dev/providers-multi-test.mjs dev/providers-multi-http-test.mjs dev/providers-dsh-test.mjs dev/providers-access-test.mjs dev/providers-relay-test.mjs
node dev/providers-relay-memory.mjs
node --test dev/guard-test.mjs dev/guard-v05-test.mjs dev/guard-v06-test.mjs dev/guard-v07-test.mjs dev/guard-v08-test.mjs dev/guard-v09-test.mjs dev/guard-v10-test.mjs dev/native-test.mjs
node dev/guard-verify-policy.mjs
python dev/build.py
python dev/guard-build.py
```

两组 Node 测试使用临时目录和本机随机端口。第一组覆盖 Agent 模型与中转，包括独立默认值、DSH 自定义目录、确认前后的默认值保护、移除后访问拒绝、协议、同名多线路分流、目录变更和模型找回。第二组覆盖模型指纹守卫与原生联调。Codex 原生联调项需要本机可找到 Codex CLI，未安装时会标记跳过。测试中的 CLI 只针对临时 Codex Home 和模拟模型端点运行。不要把个人配置放进测试目录。

`guard-verify-policy.mjs` 将两种百分比指标的 1,000 个刻度与公开样本分数逐项比对，再检查连续 1 到 5 轮在正常、临界、超时和重放情况下的处理。输出中「9/128」等数字表示样本内会触发的轮数，不能代表实际线路误报率。

后两条命令检查入口、图片、资源大小、语法及文件清单，在 `outputs/` 生成两个可独立安装的 ZIP。两个 ZIP 均以 `manifest.json` 为首项。用同一环境重建时可比较 SHA-256。不同 zlib 版本可能改变压缩流，此时请解压比对各文件内容。

## 中转内存复验与界面资源

`node dev/providers-relay-memory.mjs` 为每组启动 V8 老生代上限 128 MiB 的独立子进程。在回环模拟上游收齐请求、暂不返回时，经过垃圾回收后同时取 JS 堆、常驻内存与 ArrayBuffer 读数。首位、第二位、正文后和末尾四种顺序各 3 轮，每轮 4 个 4 MiB 请求。另测 4 个 12 MiB 请求和 4 路接近 12 MiB 的 Chat 请求与回复。核对字节摘要、状态、流式响应和释放结果。读数受平台和运行时影响，不能作为进程总内存的上限。

安装 Chrome 与 Python Playwright 后，`python dev/plugin-icons.py` 会直接从两个页面的 SVG 标志和样式重新渲染 256 像素的安装图标。

## Agent 模型与中转页面复验

安装 Google Chrome 和 Python Playwright 后，可在工作区或独立源码包根目录执行以下命令。滚动测试从表单中央发出触摸手势，再按实际屏幕坐标保存并重开页面。页面测试覆盖窄屏和桌面、同站多协议、独立清单、移除与恢复、替换默认模型和旧版偏好清除。菜单测试使用模拟的 Web 和 Desktop 菜单，检查角色与会话、搜索、键盘、切换 Agent 和停用恢复。多中转测试用模拟网关复核预览、同步、退出、缓存提示与恢复。测试无需日常使用的 Host 或真实密钥。

```powershell
python -X utf8 dev/providers-scroll-test.py
python -X utf8 dev/providers-page-visibility-test.py
python -X utf8 dev/providers-picker-test.py
python -X utf8 dev/providers-page-multi-test.py
```

## 复算公开样本

`holdout-scores.json` 仅含公开测试集的分数、标签和统计，未保存用户历史、网络请求、个人路径或登录信息。样本和检测算法来自 [Ikaleio/dubias](https://github.com/Ikaleio/dubias/tree/a83878c97a1f4a99168e02ad1b4f760ea99dde1e)，MIT 许可随守卫的 `backend/vendor` 分发。

要从原始数据重新算分，将上述提交的 `holdout/samples.jsonl` 按原字节保存到本机，执行以下命令。示例路径假定文件位于解压后的根目录。脚本会先核对原始文件的 SHA-256。

```powershell
node dev/guard-evaluate.mjs samples.jsonl scores-new.json
node dev/guard-cost-evidence.mjs samples.jsonl
node dev/guard-verify-policy.mjs scores-new.json
```

参考库、指纹算法与图标的构建步骤见[守卫说明](../codex-model-guard/README.md)。各客户端接入范围、供应商配置、备份恢复和协议限制见[Agent 模型与中转](../codex-api-providers/README.md)。

## 需要独立运行环境的脚本

`guard-browser.py`、`guard-consent.py`、`guard-setup-film.py`、`guard-film.py` 和 `guard-integration.mjs` 是隔离 Host 的联调脚本。接入流程测试只在预先建立的 lab06 模拟环境下使用测试钩子，浏览器部分还使用 Playwright 和 Chrome，录屏使用 FFmpeg。开发归档不包含运行中的 Host、会话、浏览器配置和登录令牌。不要将这些脚本指向日常使用的 Host。通常只需运行上面的离线测试与打包命令。

## 复验可用 Agent 列表

`guard-v07-test.mjs` 测试启用状态、可见模型、宿主排序、读取超时、并发与保存前复核。常规测试不依赖真实 Agent 的登录信息。

`python dev/guard-v07-browser.py` 用于专门准备好的隔离 Host。它读取 `work/lab07/host`，要求 Web 服务仅监听 127.0.0.1 的独立端口，测试用 Codex Home 指向本机模拟供应商 `lab`。需要 7 个可见测试模型、1 个已保存的模拟 Codex 任务和可用的 Antigravity，不能使用正式 Host 数据。脚本在测试 Host 内临时关闭并恢复 Antigravity，复验下拉、搜索、勾选、刷新和窄屏。通过 `mobile` 参数可仅做手机端只读检查。


## 工作保护 0.0.8

普通测试套件中的 guard-v08-test.mjs 使用假时钟、模拟 CLI 和临时数据目录。覆盖完整 ID 匹配、跨工作区会话、禁用顺序、用户接管、手动禁用、强证据门槛、连续恢复、有效期、失效授权、并行采样、取消及崩溃恢复。不会向本机真实会话发送中断或继续指令。

guard-cost-evidence.mjs 验证公开样本文件哈希后，对每轮保留固定顺序的前 1、2、3 组，剩余输入留空。它只检验首位命中和质量门槛。缺少组数时不能用于自动禁用。公开留出集包含多种模型，没有反映个人服务商的路由分布。

guard-v08-browser.py 使用 Chrome 和 Playwright，仅面向 work/lab08 下已准备好的回环测试 Host。测试前应先连接独立 Codex Home 和名为 lab 的本机假供应商，准备 7 个可见模型及一条启用工作保护、已有至少三轮报告的模拟原生 Codex 任务。手机和桌面测试覆盖任务详情、设置、阈值错误、超长文本、历史对比、翻页和触控。可加 capture 参数保存隔离测试截图。

完整联调时只在测试 Host 创建两条目标 ID 的占用会话和一条其他 ID 的对照会话。用本机假线路连续返回两轮同一非预期型号的不同数字样本，再返回两轮预期型号样本。首轮异常后不得中断。第二轮应确认目标轮次已中断，其他型号仍在原轮次。首轮恢复仍等待，第二轮验证通过后目标会话应各自增加一轮。另一组可在首次恢复后取消自动继续，再完成复查，确认模型解禁、会话轮次不变。采样中停用插件时检查子进程及连接退出。禁止让测试 Host 继承正式客户端、账号、线程或上游地址。


## 0.0.9 采样兼容性

guard-v09-test.mjs 检查旧任务迁移后的默认方式、串行峰值 1 与并行峰值 3、三组评分一致性和失败不补发。guard-v09-browser.py 仅使用独立的 work/lab09 测试 Host，准备与前一节相同的模拟数据，在工作保护设置中切换采样方式并检查说明、触控和布局。默认逐组采样，实际请求时间和收费还受供应商影响。

## 0.0.10 定时任务与归档

`node --test dev/guard-v10-test.mjs` 在系统临时目录检查模板校验、并发版本、重新绑定、跨 Agent 确认、归档分页、旧记录恢复、校验失败、单份清除与重启后的行为。

0.0.11 的页面复验补充了批量规则确认。输入自定义下限、勾选另一个任务，分别用「返回编辑」与 Esc 返回。检查焦点、阈值、已勾选的任务和取消后的原始记录。

`python dev/guard-v10-browser.py capture` 仅适用于专门准备的 `work/lab10` 本机回环测试环境。需要独立 Codex Home、名为 lab 的模拟供应商、7 个可见测试模型，1 个有完整报告的手动测试任务，以及 1 份由旧版恢复的测试归档，内有两轮可导出的报告。浏览器脚本会在隔离数据目录内测试保存默认值、创建和切换目标、删除任务、清除测试归档及真实下载。不要指向日常数据目录。
