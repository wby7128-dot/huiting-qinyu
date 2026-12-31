# 慧听禽语 — AI 智慧家禽声学健康监测平台

面向规模化鸡舍风机强噪环境的家禽呼吸健康声学监测与预警系统。

## 核心功能

- **01 采音检查**：支持 44.1 kHz 单声道 WAV 现场音频导入、波形体检与舍内温湿度/分区记录。
- **02 降噪切片**：四阶段声学降噪（二阶带通 → 四阶带阻 → 维纳滤波 → 谱减法）与短时能量/过零率双门限端点检测。
- **03 特征分类**：13 维 MFCC 声学特征提取 + `rf_final`（100 棵决策树）随机森林离线实算推理。
- **04 预警大屏**：按 01 → 02 → 03 进度逐阶段解锁 3D 鸡舍分区定位、候选切片分布图、疑似咳嗽复核队列与巡检报告，并支持 1 号回流听音复核闭环。
- **04 四人协同驾驶舱**：独立工作台展示 1–4 号任务接力、SQLite 任务历史、实时事件、风险预警和 AI 决策建议；演示数据清楚标记为模拟，可切换到真实分析 provider。
- **多端与交互**：支持 PC 指挥大屏（`index.html`）、移动端专属页面（`mobile.html`）、隔空手势巡检及「慧听禽医 AI」语音/对话智能体。

## 目录结构

- `index.html` / `mobile.html` / `app.js` / `browser_engine.js` / `interface-theme.js` / `interface-theme.css` / `styles.css`：前端主源码
- `public/`：Cloudflare Pages 公网部署目录（含纯前端离线推理与快照资源）
- `algo_pack/岗位4_慧听禽语网页算法联调包/HT4/`：本机 Flask 真实算法后端（`app.py`、`preprocess.py`、`endpoint.py`、`classifier.py`、`rf_final.npz`）
- `algo_pack/岗位4_慧听禽语网页算法联调包/HT4/command_center.py`：岗位 4 JSON API、SQLite 数据层和 Socket.IO 事件发布
- `algo_pack/岗位4_慧听禽语网页算法联调包/HT4/ui/command-center.*`：四人协同驾驶舱页面
- `algo_pack/岗位3_特征分类/HT3/`：岗位 3 二分类随机森林（`ht3_3class.py`、`feedback.py`、`train3.py`、`forest3.npz`、复核回流切片 `training_data/`），由 `server.py` 在本机调用 `bat/ht3class.bat` 实算推理；原始数据集、虚拟环境与运行产物未入库

## 本地运行

```bash
# 进入后端目录安装依赖并启动（默认 http://127.0.0.1:5050/）
cd algo_pack/岗位4_慧听禽语网页算法联调包/HT4
pip install -r requirements.txt
python app.py
```

Flask 服务启动后，驾驶舱位于 `http://127.0.0.1:5050/command-center`。统一接口使用 JSON envelope：成功响应为 `{"ok":true,"data":...}`，错误响应为 `{"ok":false,"error":{"message":"..."}}`。

| 方法 | 接口 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/overview` | 驾驶舱汇总、任务与最近事件 |
| GET / POST | `/api/v1/tasks` | 列出或创建任务 |
| PATCH | `/api/v1/tasks/{id}` | 更新任务状态/字段 |
| GET / POST | `/api/v1/events` | 查询或发布协同事件 |
| GET | `/api/v1/risks` | 获取 warning/high/critical 风险 |
| POST | `/api/v1/advisor/analyze` | 获取分析建议；默认 provider 为 `simulated-rule-based` |

客户端可连接 Socket.IO namespace `/command-center`，监听 `command:event` 和 `command:task`。服务端数据保存在本机 `command_center.sqlite3`（已加入忽略规则）。其他成员发布事件时使用 `POST /api/v1/events`，通过 `task_id` 可关联任务。部署为公网服务前，应在网关补充身份认证和权限策略。

## 公网预览

- PC 端：https://huiting-qinyu.pages.dev
- 手机端：https://huiting-qinyu.pages.dev/mobile.html
