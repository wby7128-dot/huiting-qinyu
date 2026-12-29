# 慧听禽语 — AI 智慧家禽声学健康监测平台

面向规模化鸡舍风机强噪环境的家禽呼吸健康声学监测与预警系统。

## 核心功能

- **01 采音检查**：支持 44.1 kHz 单声道 WAV 现场音频导入、波形体检与舍内温湿度/分区记录。
- **02 降噪切片**：四阶段声学降噪（二阶带通 → 四阶带阻 → 维纳滤波 → 谱减法）与短时能量/过零率双门限端点检测。
- **03 特征分类**：13 维 MFCC 声学特征提取 + `rf_final`（100 棵决策树）随机森林离线实算推理。
- **04 预警大屏**：按 01 → 02 → 03 进度逐阶段解锁 3D 鸡舍分区定位、候选切片分布图、疑似咳嗽复核队列与巡检报告，并支持 1 号回流听音复核闭环。
- **多端与交互**：支持 PC 指挥大屏（`index.html`）、移动端专属页面（`mobile.html`）、隔空手势巡检及「慧听禽医 AI」语音/对话智能体。

## 目录结构

- `index.html` / `mobile.html` / `app.js` / `browser_engine.js` / `interface-theme.js` / `interface-theme.css` / `styles.css`：前端主源码
- `public/`：Cloudflare Pages 公网部署目录（含纯前端离线推理与快照资源）
- `algo_pack/岗位4_慧听禽语网页算法联调包/HT4/`：本机 Flask 真实算法后端（`app.py`、`preprocess.py`、`endpoint.py`、`classifier.py`、`rf_final.npz`）

## 本地运行

```bash
# 进入后端目录安装依赖并启动（默认 http://127.0.0.1:5050/）
cd algo_pack/岗位4_慧听禽语网页算法联调包/HT4
pip install -r requirements.txt
python app.py
```

## 公网预览

- PC 端：https://huiting-qinyu.pages.dev
- 手机端：https://huiting-qinyu.pages.dev/mobile.html
