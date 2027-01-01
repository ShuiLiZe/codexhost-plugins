# Agent 模型与中转

**0.0.6 · codex-api-providers · manifestVersion 2**

在「Agent」里选 Codex 或 DeepSeek Harness（DSH），直接勾选要用的模型。同一中转只填一次地址和密钥，每个 Agent 都可以有自己的清单。手机 Web 和 Desktop 共用配置。

![Codex 保留原网关和两家中转的同一型号](screenshots/preview.png)

## 0.0.6 的中转与界面更新

- 点导航右侧的「中转状态」（手机上是脉搏图标）查看本机是否监听、在途请求、字节预留、JS 堆、进程常驻内存和最近的 HTTP 失败状态。点「刷新状态」取新样本，不会测试供应商或发起推理。
- 常规转发直接检查 UTF-8 字节中的顶层 `model` 和 `stream`，字段位置不限。改写模型别名时保留其他字节。拒绝无效 JSON、重复的路由字段及超过 256 层的嵌套。仅显式 `stream: true` 请求事件流，压缩和令牌计数请求使用 JSON。客户端断开时取消上游请求。
- 请求体上限 12 MiB，所有在途请求合计预留 48 MiB。分块上传按缓冲区容量预留。Codex 转 Chat 还需缓冲回复，每次按 12 MiB 预留，转换结果和上游回复各限 12 MiB。过大的请求返回 413，额度暂满返回 429 和 `Retry-After: 2`。请等当前任务完成后再试。插件不会重放已中断的请求。
- 空间预留用于限制并发，进程还会使用网络缓冲区等内存。运行期间每 10 秒采样，有请求时将本次和上次的数值快照保存在插件数据目录的 `relay-health.json`。记录不含对话、模型名、地址或密钥。采样峰值可能漏掉瞬时尖峰。
- 新图标、导航动效、开关与状态提示跟随宿主主题。桌面弹窗与手机底部面板保留标题和操作栏，长表单可在中间滚动。系统开启「减少动态效果」时关闭过渡。

## 只保留要用的模型

1. 打开「Agent」，在左侧或手机上的「切换 Agent」选择客户端。页面先列出已选模型。点「添加模型」可以看其他候选，也可以按名称、ID 或供应商查找。
2. 勾选要用的型号。点「删除」或取消勾选会把该型号从当前 Agent 移除，其他 Agent 和供应商库不受影响。要批量选择，先点「添加模型」，清空搜索、选「全部来源」，再点「取消全选」并勾选需要的几项。「全选结果」和「取消全选」作用于当前筛选的所有页。
3. 点「应用更改」。如果被删的型号还在用作默认模型，按提示选一个保留型号。确认框会列出受影响的用途。点「确认应用」会先备份，再写入目录与中转权限。要找回，点「添加模型」勾回该型号，或用「恢复上一版」撤销最近一次写入。

**插件中转会立即拒绝已删除型号的后续请求。** 请先完成正在使用该型号的任务。已开始的请求不会被主动中断。新型号标为「待重载」时，先点「刷新 Agent」。如果菜单仍未更新，请在任务结束后重启 CodexHost，再从新会话中选择。仍在使用旧直连地址的会话受原线路控制。

![手机上为 DSH 选择本机模型和不同中转](screenshots/mobile.png)

会话和角色菜单按当前 Agent 更新，计数只含实际列出的模型。角色另有「默认」选项。插件不会重写已保存的角色或已有会话的指定型号。旧版菜单偏好不会变成删除指令。如果看到「清除旧筛选」，可一次清掉当前 Agent 的旧偏好。Desktop 会话按 ID 匹配，Web 和角色菜单按名称匹配。缓存里有无法区分的同名项时会保留可用项，实际转发按 ID 检查。可在供应商处设置不同前缀便于辨认。

## 同一个型号用多家中转

例如原网关、北辰和港湾都提供 `nova-pro`。在 Codex 的多中转模式下，可以分别勾选「Nova Pro」「北辰 · Nova Pro」「港湾 · Nova Pro」。发给两家供应商的模型 ID 都是 `nova-pro`。每条线路有独立别名，删除其中一条不会让请求改走另一条。

1. 在「供应商」保存中转，启用「同步到 Codex」并选好要提供的型号。主协议可用 Responses 或 Chat Completions。需要 OpenAI 登录的供应商只支持单一线路。
2. 在「Agent → Codex → 添加模型」勾选要使用的线路和型号。首次应用会启用多中转，已有官方型号仍交给原网关。原默认值只在删除对应型号并指定替代时变更。
3. 更改地址、协议、前缀或供应商的型号后，到「Agent → Codex」重新核对并应用。新的候选型号由你勾选。使用期间保持插件和原网关运行。
4. 准备移除插件时，先将默认值换回原网关支持的型号。等任务结束，在「Codex 配置 → 退出多中转」预览并恢复原网关和原目录引用，再重启 CodexHost。

此模式适用于已经使用本机 Responses 网关并指定模型目录的 Codex。当前支持 `http://127.0.0.1:<端口>/v1`、明确设置 `supports_websockets = false` 的简单供应商表，可保留原有 `requires_openai_auth`。含额外认证或自定义请求头的表不接管。条件不满足时页面说明原因，仍可用单一默认线路。插件不会创建或重启原网关。

## 安装和升级

在 Desktop 打开「设置 → 插件」，在 Web 打开「插件 → 插件中心」。首次安装从第 2 步开始。

1. **已装旧版时**，先等使用本机中转的任务结束并备份插件数据与 Codex 配置。有「更新」入口时直接为已安装的插件选择新版 ZIP。仅有普通导入时，在「已安装」点开「Agent 模型与中转」（0.0.1 叫「Codex 第三方 API 供应商」），选择「卸载 → 确认卸载」。CodexHost 0.71.0 的普通卸载保留插件数据，卸载期间本机中转会暂停。请勿清除数据或手动删除插件数据目录。
2. 点「导入插件 → 本地 .zip」，选择 `codex-api-providers-0.0.6.zip`，点「安装」。请勿选择文件名含 `-source-` 的源码包。也可从「本地目录」导入包含 `manifest.json` 的插件目录。
3. 确认「Agent 模型与中转」已启用。升级后可继续使用原供应商、密钥、Codex Home 设置、已接入的线路和备份。升级不会自动接管新客户端。手机 Web 可从插件工作区顶部的切页栏打开插件。

CodexHost 0.71.0 的「导入插件」按新安装处理。新旧版的插件 ID 都是 `codex-api-providers`，只停用旧版仍会冲突。遇到 `Host could not install or update the extension` 时，先在「已安装」核对旧版是否还在。

## 添加中转 API

1. 打开「供应商 → 新增供应商」，填写名称、供应商 ID、Base URL 和 API Key。按中转站说明选择「主协议」。ID 以小写字母开头，可用数字、点、下划线和连字符，最长 60 个字符，保存后固定。复制出的副本沿用密钥，默认停用。
2. 远程地址须为 HTTPS。仅本机回环可使用 HTTP。填接口根地址，勿把密码、密钥、查询参数或具体的请求路径放在 URL 里。默认补齐一次 `/v1`，特殊路径可在「连接选项」关闭自动补齐。只给其他 Agent 使用的线路可关闭「同步到 Codex」。
3. 如果同一地址和密钥还支持别的协议，在「其他协议」勾选。需要 Codex 时，主协议选 Responses 或 Chat Completions。使用不同地址或密钥的线路分开添加。需要 OpenAI 登录的专用线路只支持单协议。
4. 点「拉取模型」会先保存表单，再按主协议读取模型列表。勾选新模型，或用「手动添加」填写完整 ID。取消勾选会停用上游返回的对应条目。仅在本地登记的模型保持原状。显示名和前缀不改变请求 ID。选择默认模型，点「保存供应商」。手机可直接在表单内上滑，滑到下方保存。
5. 「测试连接」默认只查列表。多协议时可以切换「测试协议」。勾选「发送最小请求」会实际请求默认模型，**可能计费**。若服务没有模型列表，可同时选「跳过模型列表」。每次网络请求约 4 秒超时。401 请检查密钥，403 请核对权限，404 请核对路径，429 请检查限额。

![管理供应商、启停模型和设置默认值](screenshots/providers.png)

## 为每个 Agent 选模型和线路

在供应商表单上点「用于 Agent」，选择一个兼容的 Agent 并勾选该站的模型。新建或修改的供应商可以点「保存并继续」。应用后再为另一位 Agent 选择。比如同一个站可以给 Codex 提供 Responses，给 DSH 提供 Chat Completions，给 Claude Code 提供 Anthropic Messages。新会话和委派的常规默认设置仍在 Host 里。

- **DSH** 可以同时连接多个中转，分别选择协议和型号。对 Web 配置中有明确型号列表的自定义 Pi AI 供应商，也可直接删除本机型号。删除最后一项会移除整条自定义线路，避免客户端重新发现所有型号。DSH 原生限制在它重读配置后生效。替换默认模型时会逐项列出受影响的会话标题、翻译等辅助任务。独立版 DSH 桌面应用使用自己的配置。
- **其他支持中转的客户端** 各自登记一条受管线路。可以选取不同子集，或在同一中转的兼容协议中切换。删除最后一项可以解除接入。如果 Host 仍使用这条线路作为默认，预览会列出恢复的原值或「跟随 Agent」。客户端停用后仍可解除受管线路。
- **只读的原生模型** 由客户端或账号控制，插件无法阻止其直接调用。DSH 自动发现、全局覆盖或带专用认证字段的配置也可能只读。Codex 直连配置需要先接入兼容网关，或为独立供应商开启「限制可用模型」并同步后，才能强制执行清单。
- **切换与恢复**。换地址、协议或删除后重建供应商，需要重新确认对应线路。「已写入」表示本机配置已经保存。「目录已确认」表示 Host 能列出当前受管型号。能否完成真实请求仍取决于上游的权限、额度和协议。永久卸载插件前先解除外部线路，并将 Codex 切回可用的直连配置。

### 接入范围

下表列出可写入自定义线路的客户端。默认位置供核对，实际以确认弹窗显示的文件为准。自定义路径、项目设置、客户端版本、环境变量或组织策略都可能影响最终选择。

| Agent | 接口协议 | 本机配置与影响 |
| --- | --- | --- |
| Codex | Responses、Chat Completions | 在「Agent」管理型号，在「Codex 配置」管理线路。写入 `config.toml` 与模型目录。Chat 由本机转换 |
| DeepSeek Harness | 三种协议 | `.dsh/profiles/web/cordis.patch.yml` 和 `.dsh/.env`，管理 Web 自定义型号和多个中转。如果刷新后目录仍为空，等任务结束后重启 CodexHost，再点「刷新 Agent」 |
| Claude Code | Anthropic Messages | `.claude/settings.json`，切换用户级地址、模型和选择列表，同一用户的 CLI 也受影响 |
| Pi、OMP | 三种协议 | 分别使用 `.pi/agent/models.json` 和 `.omp/agent/models.yml` |
| OpenCode | 三种协议 | `.config/opencode/opencode.json` 或 `opencode.jsonc`，遵守原有供应商限制 |
| Qwen Code | 三种协议 | `.qwen/settings.json`，切换用户级认证类型与默认模型。不同线路不能使用重复的自定义模型 ID |
| Kimi Code | 三种协议 | `.kimi-code/config.toml`。OpenAI 兼容线路需留意 `OPENAI_BASE_URL` 和 `OPENAI_API_KEY` 的覆盖 |
| Hermes | 三种协议 | `.hermes/config.yaml`，添加独立供应商 |
| CodeBuddy、WorkBuddy、WorkBuddy CN | Chat Completions、Responses | 分别使用 `.codebuddy`、`.workbuddy-ai`、`.workbuddy` 下的 `models.json`。可能仍需在客户端登录 |
| ZCode | Anthropic Messages | 需要 ZCode Desktop。仅写 `.zcode/v2/provider_config.json` 的个人供应商 |
| MiniMax Code | 三种协议 | `.minimax/config.yaml`，使用自定义供应商 |
| GitHub Copilot CLI | 三种协议 | `.copilot/providers.json` 使用严格 JSON，不接受注释或尾逗号。需要支持自定义供应商的版本，模型需支持流式输出和工具调用 |
| Grok Build | 三种协议 | `.grok/config.toml`，保留已有的模型限制。Grok Bot 另计 |
| Command Code | 三种协议 | `.commandcode/providers.json`，需登录并支持自定义请求头 |

「三种协议」指 Responses、Chat Completions 和 Anthropic Messages。其他 Agent 按宿主实际公布的能力展示原生模型目录。没有可核验的自定义线路入口时沿用客户端账号与连接。固定模型、未安装或无法读取目录时，页面会说明当前状态。读取本机目录需要 CodexHost CLI、本机外部客户端监听和受支持的 Host 偏好格式。

## 模型的停用、删除与恢复

| 在哪里操作 | 作用范围 | 如何恢复 |
| --- | --- | --- |
| Agent → 选择 Agent → 删除 | 从当前受管目录移除型号，撤销该 Agent 对应的中转权限 | 在「添加模型」中重新勾选并应用，或「恢复上一版」 |
| 供应商 → 模型目录 | 单条线路。停用保留模型参数，删除移除条目，保存供应商后生效 | 停用项点「启用」。保存前可「撤销删除」，保存后可「恢复模型」找回最近删除的条目 |
| Codex 配置 → Codex 模型目录 | 直连时调整本机模型目录，外部直连调用由供应商控制 | 在「已停用」启用，或在「已删除」恢复，再预览写入 |

搜索支持 ID 和显示名，Codex 目录还可按来源搜索。勾选「全选结果」会选中当前筛选的所有页。删除要二次确认。停用或删除当前默认模型时，先选好替代模型。供应商保存后，插件管理的本机中转立即停止转发已停用或删除的模型。已写入的客户端目录需重新接入或同步。直连 Responses 只同步目录，如需限制调用，请启用「限制可用模型」并同步 Codex 配置。

**误删后请先恢复，再保存其他供应商。** [恢复模型](screenshots/recover.png)只读取供应商库最近一次保存前的备份，下一次写入任一供应商都会替换它。仅能找回同一供应商、地址与协议下的模型。勾选后点「恢复所选」，原有显示名、前缀、排序和上下文会以停用状态加入表单。按需启用后点「保存供应商」。撤销和找回均不会自动启用模型或还原旧密钥。如果备份已被替换，可重新拉取并勾选，或手动添加。

## 同步 Codex

在「Codex 配置」核对 Codex Home，使用宿主机上已存在的绝对目录。优先使用已保存的路径，其次读取后端环境中的 `CODEX_HOME`、可识别的便携安装同级 `codex-home`，最后使用用户目录下的 `.codex`。

在「单一默认线路」下，选择保持当前设置、官方 OpenAI / ChatGPT 或已启用的兼容供应商。切回官方时可留空模型 ID。按需勾选「同时更新 Host 新会话和委派」。同步会更新所有选择了「同步到 Codex」的启用线路，清理已停用或删除的受管供应商。点击「预览配置差异」，核对路径、默认值、目录变动和警告，再点「备份并写入」。请等当前任务结束后自行重启 CodexHost。

## 密钥与协议

- 多中转使用插件本机端点和专用随机请求头。请保护 `config.toml`、扩展数据与备份。原生模型所需的账号请求头仅交给原本机网关。发往各供应商时重新构造请求头，使用对应供应商的密钥。已移除的别名、停用线路和未确认型号不会自动改走其他供应商。原生 Responses 支持流式请求和 `/responses/compact`，Chat 转换不支持该压缩接口。插件不读取账号文件。

- 外部 Agent 通过各自的本机回环地址和独立随机令牌访问指定供应商，只允许当前线路已启用且在所选范围内的模型。保留插件运行并保护本机令牌。更换上游地址、协议或删除后重建同名供应商，需要重新核对并接入。

- 供应商和密钥保存在 `$CODEXHOST_DATA_DIR/host-extension-data/codex-api-providers/providers.json`。历史备份也在此目录树中。密钥以本机文件形式存储，未作额外加密。请限制目录访问权限，避免将其同步到公开位置。后端只返回固定掩码。页面不使用 localStorage，不回填明文，测试不回显错误响应体，不记录密钥。
- 普通 Responses 接口使用 Codex 的 `auth.command` 从 dataDir 读取密钥。配置只包含 Node 路径、凭据脚本路径和非敏感参数。脚本核对供应商、目标地址和协议后，通过子进程标准输出向 Codex 交付令牌。请勿在终端手动运行该脚本。改地址时必须重新输入密钥或清除原密钥。
- **仅在明确需要时启用 requires_openai_auth**。Codex 0.180.0 禁止它与命令凭据并用。该模式下 Responses 配置写入 `requires_openai_auth = true` 及专用 `env_key` 名称。需在启动 Codex 的进程环境提供相应变量，具体名称见预览，插件不会向宿主进程注入密钥。此选项只用于受信任且确实需要登录的服务。连接测试仍使用插件内保存的密钥，不能证明外部进程变量已就绪。
- **Chat Completions** 在插件中保存为 `wireApi: "chat"`。Codex 0.180.0 不再接受 TOML 中的 `wire_api = "chat"`，所以写入本机 Responses 端点，插件在共享后端内转换到上游 `/v1/chat/completions`。仅监听 IPv4 回环地址，校验独立的随机令牌，拒绝浏览器来源，按白名单模型转发，不复制传入的授权头。请保持扩展启用，并关闭该供应商的 requires_openai_auth。上游以非流式请求调用，收到完整结果后转换事件。适用于文本与普通函数工具，图像、定制工具、实时逐字输出和高级推理功能没有保证。启用 Chat 时会保留首次分配的本机端口，冲突时会阻止写入。
- 应只向可信供应商发送请求。插件不会读取、改写或替换 `auth.json`，不会自动发起模型巡检。不同 Codex 版本的配置能力可能不同。本次验证环境为 Windows、Node 22、CodexHost 0.71.0、Codex CLI 0.180.0。

## 目录、备份与恢复

- 使用 TOML 语法树定位根级 `model`、`model_provider`、`model_catalog_json` 和受管 `[model_providers.<id>]`。保留无关块、注释和嵌套的同名字段。同名外部供应商或被手动改动的受管块会阻止写入。配置中的 profile 及启动参数仍可能覆盖根级默认值。
- 多中转以已指定的目录为基础，在 Codex Home 下单独生成 `agent-relays.models.json`，保留原目录文件，不额外合并缓存。当网关 ID 为 `<供应商 ID>-gateway` 且目录已有同一供应商的前缀时，会提示沿用 `<供应商 ID>-` 别名，只把该供应商已启用的型号加入新目录。其他中转使用独立别名，超长 ID 会缩短。停用和删除只影响指定别名。
- 单一线路的 `model_catalog_json` 写入 Codex Home 下 `models.json` 的绝对路径。合并已有目录、自定义目录及 `models_cache.json` 的模型，保留无关条目和元数据。自定义源目录和缓存只读。首次没有可用来源时会尝试 `codex debug models --bundled`。预览若提示没有官方来源，建议先正常运行 Codex 获取模型缓存。
- 单一线路下，Codex 用 slug 区分模型。同名官方或其他既有条目优先，多个供应商的相同 ID 优先采用所选默认供应商的显示设置。显示前缀不改变请求 ID。自动清理只移除指纹匹配的受管旧模型，手动停用和删除须先预览。
- 预览限时 5 分钟。原文件变化、供应商更改或另一页面重做预览后需要重新确认。插件先在 dataDir/history 下创建备份，再用同目录临时文件和原子重命名逐一提交。失败时回滚，异常中断会在下次激活时检查未完成事务。插件偏好通过 Host 的 readSettings / writeSettings 保存，并保留旧路径。
- 「Codex 配置 → 恢复上一版」整体还原上一笔写入涉及的文件，包括首次创建文件之前的状态。恢复本身也有备份。若目标在写入后被外部修改，插件会拒绝覆盖，请人工比对 history 中的 record.json 与对应编号的 .bak 文件。每个 Codex Home 保留最近 8 笔成功事务，供应商库保留最近一笔备份。备份可能包含原配置中的敏感信息。
- 配置恢复不回退供应商库。若已删除密钥或供应商，需另行恢复该供应商。删除扩展数据会同时清除密钥、凭据脚本、所有权记录及备份。

## 导入与导出

「导出」下载版本 1 的 JSON，始终排除密钥和本机转换令牌。只从可信来源导入。每个相同 ID 可选择「跳过」或「覆盖」。在没有新密钥时，地址相同的覆盖操作保留旧密钥，地址不同则清除。新导入的无密钥记录需要另填密钥。文件先整体校验，再一次性提交。

```json
{
  "version": 1,
  "providers": [{
    "id": "noah",
    "name": "诺亚云",
    "baseUrl": "https://api.example.com/v1",
    "wireApi": "responses",
    "extraProtocols": ["chat", "anthropic"],
    "requiresOpenaiAuth": false,
    "enabled": true,
    "defaultModel": "nova-pro",
    "models": [{
      "id": "nova-pro",
      "prefix": "诺亚 · ",
      "displayName": "Nova Pro",
      "contextWindow": 128000,
      "sort": 1,
      "enabled": true
    }]
  }]
}
```

## 源码和发布

- 页面入口为 `page/index.mjs` 与 `page/style.css`，后端为 `backend/index.mjs`，校验逻辑在 `shared/providers.mjs`。Web 和 Desktop 通过 `picker/web.mjs`、`picker/desktop.js` 同步菜单。菜单数据不含密钥。调用权限取自已写入的线路，独立于菜单。
- 内置 toml-eslint-parser 1.0.3、eslint-visitor-keys、yaml 2.8.3 与 jsonc-parser 3.3.1，许可位于 `backend/vendor/`。
- 在工作区或源码包根目录执行 `node --test dev/test.mjs dev/providers-test.mjs dev/providers-adapters-test.mjs dev/providers-catalog-test.mjs dev/providers-recover-test.mjs dev/providers-visibility-test.mjs dev/providers-protocols-test.mjs dev/providers-multi-test.mjs dev/providers-multi-http-test.mjs dev/providers-dsh-test.mjs dev/providers-access-test.mjs dev/providers-relay-test.mjs`，测试采用临时目录、随机端口、模拟账号和本机 API，无需真实密钥。执行 `node dev/providers-relay-memory.mjs` 在独立进程复测大请求和 Chat 转换。执行 `python dev/build.py` 可重新生成安装包。仅下载插件目录时，直接压缩其内容即可，确保 `manifest.json` 在 ZIP 根目录。
- 发布 GitHub Release 时应附带构建好的 `.zip` 资产和更新说明，列出需要的 Codex 版本、协议兼容限制及升级前的备份建议。请勿打包任何运行数据、凭据和备份。

