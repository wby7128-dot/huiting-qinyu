# 慧听禽语 · 全链路 3D 数字孪生工程脚手架

打通 **ComfyUI + 开源混元3D（Hunyuan3D-2）** → **Blender MCP 动画编排** → **统一 MCP 中枢服务器** → **Vue 3 + Three.js 网页实时渲染**。

## 目录结构

```text
digital_twin_pipeline/
├── comfyui_hunyuan3d/
│   ├── hunyuan3d_img2mesh_workflow.json   # ComfyUI 混元3D 图生3D（含减面+PBR贴图+GLB导出）工作流
│   └── comfyui_client.py                  # Python 客户端：上传参考图 -> 队列推理 -> 下载 .glb
├── blender_mcp/
│   └── blender_addon_server.py            # Blender 内置 TCP:9876 服务端：装配四区大仓 + 关键帧动画 + 导出 .glb
├── mcp_server/
│   ├── server.py                          # 统一 FastMCP 服务器（5 个智能体工具）
│   ├── requirements.txt                   # 依赖（mcp>=1.2.0）
│   └── mcp_config.example.json            # MCP 客户端配置模板
└── README.md
```

## 快速启动步骤

### 1. 启动 ComfyUI（含混元3D插件）
安装 `ComfyUI-Hunyuan3DWrapper` 并下载 `hunyuan3d-dit-v2-0-fp16.safetensors` 后启动：
```powershell
python main.py --listen 127.0.0.1 --port 8188
```

### 2. 启动 Blender MCP 动画服务
```powershell
blender --background --python digital_twin_pipeline/blender_mcp/blender_addon_server.py
```
（如需边看 Blender 视口边由智能体操控，去掉 `--background` 即可）

### 3. 启动统一 MCP 服务器
```powershell
pip install -r digital_twin_pipeline/mcp_server/requirements.txt
python digital_twin_pipeline/mcp_server/server.py
```
并将 `mcp_server/mcp_config.example.json` 配置到智能体客户端，即可由智能体按序调用：
1. `get_pipeline_status()` — 检查 ComfyUI / Blender / Web 端连通性
2. `generate_3d_asset_hunyuan(image_path, asset_name)` — 图生高精度 `.glb`
3. `blender_assemble_barn_scene()` — 装配 A/B/C/D 四个正方形鸡栏 + 通长过道
4. `blender_animate_and_export_glb()` — 生成巡检/啄食/红光病鸡/风机关键帧动画并导出至 `public/models/poultry_barn_scene.glb`
5. `push_telemetry_to_web(zone_states)` — 推送四区声纹病鸡数据

### 4. 网页端（Vue 3 + Three.js）查看与导入
- 在线访问：`https://huiting-qinyu.pages.dev/barn-vue3` 或本地 `http://127.0.0.1:5050/barn-vue3.html`
- 页面会自动加载 `models/poultry_barn_scene.glb`，也支持点击顶部 **`📂 导入混元3D / Blender (.glb)`** 直接在浏览器预览带动画的 `.glb` 模型。
