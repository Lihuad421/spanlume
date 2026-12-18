# Spanlume · 调用链分析工作台

**What would a faster database actually change at p95?** Inspect OpenTelemetry traces locally, replay overlapping calls under two release policies, then solve for the smallest service-level reduction that meets a latency target.

[![Collector, replay and desktop](https://github.com/Lihuad421/spanlume/actions/workflows/verify.yml/badge.svg)](https://github.com/Lihuad421/spanlume/actions/workflows/verify.yml)
[![MIT](https://img.shields.io/badge/license-MIT-405fee)](LICENSE)

![查看一次结算请求中的数据库等待、并行调用与事件](docs/studio.svg)

一条 749 ms 的结算请求中，库存更新用了 279 ms。把数据库自身耗时缩短一半，整条请求能快多少？后面有一次支付调用。如果它只能在原定时刻启动，省下来的时间大部分会被等待吸收。

Spanlume 把这个假设放在时间线上。可以切换后续调用的启动条件，观察关键分支变化，重新计算整组请求的 P95，再把参数和调查结论保存在同一份版本化笔记里。

## 打开工作台

在 [Actions](https://github.com/Lihuad421/spanlume/actions/workflows/verify.yml) 选择成功运行，下载 `spanlume-windows-x64` 并解压。Windows 构建未经数字签名。运行 `dist/Spanlume-Windows-x64.exe` 后默认打开浏览器，关闭控制台停止服务。应用在可执行文件所在目录下创建 `spanlume-data/traces.sqlite`，请选用可写目录。

也可以使用 Python 3.12 或 3.13、Node.js 22.14+ 与 npm 从源码启动。

```sh
python -m venv .venv
# Unix
source .venv/bin/activate
# Windows PowerShell 可改用 .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.lock
npm ci
npm run build
python -m spanlume --open
```

默认选择空闲端口，仅绑定 `127.0.0.1`。开发中可以指定 `--port 4318`，`--database path/to/traces.sqlite` 指定另一份数据库。`--empty` 关闭演示入口并跳过样例初始化，不清除已保存的本机数据。安装 Actions 中的 wheel 时前端已编译，可直接运行 `spanlume --open`。

从 IDE 或脚本启动时，可用 `--no-open --exit-on-stdin-eof` 并传入独立的标准输入管道。关闭写端后，应用会结束服务并释放数据库。默认运行时不监听标准输入。此功能不暴露 HTTP 关闭接口。

## 一次可复核的调查

1. 打开合成工作区 **Atlas Store**。在瀑布图选中 `UPDATE stock · lock`，事件页列出锁请求与获得的时间。拖选时间导航可放大，双击恢复，方向键切换调用。
2. 点「模拟加速」，设置 `ledger-db` 自身耗时减少 50%。允许后续调用提前，模型估计 **582 ms**。固定启动得到 **721.5 ms**。查看成对的时间条，找出两者开始分歧的位置。
3. 切到「批量回放」。240 条样例包含 4 条缺失父节点的链路。剩余 **236 条**参与三列统计，包含未调用数据库的请求。

| 同一批有效请求 | P50 | P95 | P99 | 超过 600 ms |
| --- | ---: | ---: | ---: | ---: |
| 观测 | 421 ms | 602 ms | 684 ms | 13 |
| 允许提前 | 368 ms | 483 ms | 558 ms | 1 |
| 固定启动 | 417 ms | 578 ms | 647 ms | 8 |

4. 把目标改为 **500 ms**，点击「反推 P95 达标条件」。允许提前的最小整数降幅是 **43%**，前一档为 502.34 ms，这一档为 499.11 ms。固定启动下，消除全部数据库自身耗时后仍为 556 ms。应用到回放，核对单条请求的时间线。
5. 从单条请求「保存为笔记」。编辑后可以切回历史修订，恢复当时的服务参数。笔记保存 Trace 与 Span 标识，若后续收到迟到的 Span，重新回放会采用更新后的链路。

这些数字来自 [确定性合成样本](spanlume/demo.py)。回放用于衡量结论对假设的敏感程度。上线前需要独立压测。

## 接收自己的数据

在「数据接入」页复制当前进程的接收地址，或选择本机文件导入。两种方式都写入独立的「本机采集」工作区。下面假定已用 `--port 4318` 启动服务。

```sh
python -m spanlume --example > example.json
curl -H "Content-Type: application/json" --data-binary @example.json http://127.0.0.1:4318/v1/traces
curl "http://127.0.0.1:4318/api/info?space=local"
```

Windows 旧版 PowerShell 的重定向可能生成 UTF-16，可以直接下载界面里的示例，并用 `curl.exe` 上报。首次写入示例会新增 15 个 Span，再发送相同文件会计入 15 次重复。用 OpenTelemetry SDK 导出时，把以下变量设置在要观测的进程中。

```text
OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:4318/v1/traces
```

当前支持 [OTLP/HTTP](https://opentelemetry.io/docs/specs/otlp/) 的 Trace 子集，提供 JSON、二进制 Protobuf 与单成员 gzip。JSON 使用小驼峰字段、十六进制 ID、数字枚举及十进制纳秒时间戳。暂不支持 gRPC、指标或日志。OpenAPI 描述见运行实例的 `/api/schema.json`，时序、单位和样本边界见 [计算说明](docs/replay.md)。

## 工程结构

| 模块 | 设计选择 |
| --- | --- |
| [接收](spanlume/otlp.py) · [存储](spanlume/store.py) | 限制解压体积，筛选字段。SQLite WAL 与立即写事务保证 Span、Trace 摘要和修订号同步提交。相同内容去重，冲突内容拒收，迟到父节点会触发重建。 |
| [区间回放](spanlume/replay.py) · [目标反推](spanlume/budget.py) | 合并重叠子区间，按后序重算汇合时刻，按前序恢复位置。固定样本再求分位数，利用单调性二分最小整数降幅。 |
| [HTTP 服务](spanlume/api.py) | 版本化笔记采用乐观并发控制，冲突返回 409。SSE 仅通知修订号，前端按工作区重取数据。 |
| [瀑布图](web/Waterfall.tsx) · [依赖图](web/Topology.tsx) | 时间刷选、树折叠、事件跳转、移动端详情抽屉。依赖图先合并强连通分量，再分层并通过中位数扫掠减少连线交叉。 |
| [分析](web/Replay.tsx) · [调查](web/Notes.tsx) | 对齐两条时间线，查看逐请求收益，保留版本历史。可导出清洗后的 OTLP JSON、CSV 与纯文本。 |

## 数据边界

- 单次请求在解压前后各限 4 MiB，最多 4,096 个 Span。每个工作区最多 12,000 条链路和 150,000 个 Span，每条链路最多 1,024 个 Span。超限的新数据计入拒收，不自动覆盖旧数据。
- 总览、拓扑和批量分析按时间从新到旧选取整条链路，最多 480 条或 10,000 个 Span。界面单独给出匹配、取样和可回放数量。
- 仅在可信本机使用。无登录、无数据库加密。服务检查 Host 和浏览器来源，其他本机进程仍可能访问。不要端口转发或暴露到公网。
- 请在源头去掉身份信息、密钥和真实订单数据。字段白名单不能完全匿名化，服务名、事件名、操作名与笔记仍可能含敏感信息。关闭服务后再备份包含 SQLite 相关文件的整个目录。保留原始导出以供核对，工作台仅存储部分字段。

## 验证与贡献

```sh
npm run verify
python -m ruff check spanlume tests scripts
python -m ruff format --check spanlume tests scripts
```

[测试](tests) 包括随机嵌套树的时序守恒、逐一枚举 101 个百分点的阈值对照、并发写入、事务回滚、导出回读、真实 HTTP 进程与 SSE。Windows 可在前端构建后执行 `python scripts/bundle.py`，再执行 `python scripts/check_bundle.py dist/Spanlume-Windows-x64.exe`。

遇到回放分歧时，请提供最小合成时间线、采用的时序假设及期望的汇合时刻。请勿附上生产链路。

项目使用 AI 辅助开发。界面、模拟事件、回放模型实现与测试在此仓库独立编写。采用 [React](https://react.dev/)、[Lucide](https://lucide.dev/guide/react)、Inter 与 IBM Plex Mono。界面「使用指南」提供第三方许可，Windows 构建还包含对应的运行时声明。

[MIT License](LICENSE)
