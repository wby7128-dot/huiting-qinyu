"""慧听禽语 · 统一 MCP 服务器（打通 ComfyUI 混元3D + Blender 动画 + Vue3/Three.js 数字孪生网页）。

运行方式：
    pip install -r digital_twin_pipeline/mcp_server/requirements.txt
    python digital_twin_pipeline/mcp_server/server.py
"""

from __future__ import annotations

import json
import os
import socket
import sys
import urllib.request
from pathlib import Path
from typing import Any

PIPELINE_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PIPELINE_ROOT))

from comfyui_hunyuan3d.comfyui_client import ComfyUIHunyuan3DClient  # noqa: E402

try:
    from mcp.server.fastmcp import FastMCP  # type: ignore
except ImportError:
    FastMCP = None


COMFYUI_URL = os.getenv("COMFYUI_URL", "http://127.0.0.1:8188")
BLENDER_HOST = os.getenv("BLENDER_MCP_HOST", "127.0.0.1")
BLENDER_PORT = int(os.getenv("BLENDER_MCP_PORT", "9876"))
WEB_API_URL = os.getenv("WEB_TWIN_API_URL", "http://127.0.0.1:5050")
ASSETS_GLB_DIR = PIPELINE_ROOT / "assets" / "glb"


def _send_blender_cmd(action: str, params: dict[str, Any] | None = None, timeout: int = 120) -> dict[str, Any]:
    payload = json.dumps({"action": action, "params": params or {}}, ensure_ascii=False).encode("utf-8")
    with socket.create_connection((BLENDER_HOST, BLENDER_PORT), timeout=timeout) as sock:
        sock.sendall(payload)
        chunks: list[bytes] = []
        while True:
            buf = sock.recv(65536)
            if not buf:
                break
            chunks.append(buf)
            if b"\n" in buf:
                break
    return json.loads(b"".join(chunks).decode("utf-8"))


def get_pipeline_status() -> dict[str, Any]:
    """检测 ComfyUI (8188)、Blender MCP (9876) 与 Web 数字孪生端 (5050) 在线状态。"""
    comfy = ComfyUIHunyuan3DClient(COMFYUI_URL).health_check()
    try:
        blender = _send_blender_cmd("ping", timeout=3)
        blender_ok = blender.get("status") == "ok"
    except Exception as exc:
        blender = {"online": False, "error": str(exc)}
        blender_ok = False
    try:
        with urllib.request.urlopen(f"{WEB_API_URL}/command-center", timeout=3) as resp:
            web_ok = resp.status == 200
    except Exception:
        web_ok = False

    return {
        "comfyui_hunyuan3d": comfy,
        "blender_mcp": {"online": blender_ok, "host": f"{BLENDER_HOST}:{BLENDER_PORT}", "detail": blender},
        "web_vue_three": {"online": web_ok, "url": WEB_API_URL},
        "assets_glb_dir": str(ASSETS_GLB_DIR),
    }


def generate_3d_asset_hunyuan(image_path: str, asset_name: str = "barn", max_faces: int = 25000) -> dict[str, Any]:
    """调用 ComfyUI + 开源混元3D 工作流，将参考图转换为高精度 .glb 三维资产。"""
    client = ComfyUIHunyuan3DClient(COMFYUI_URL)
    return client.generate_asset(
        image_path=image_path,
        asset_name=asset_name,
        output_dir=ASSETS_GLB_DIR,
        max_faces=max_faces,
    )


def blender_assemble_barn_scene(zone_size: float = 7.0, zone_gap: float = 0.6) -> dict[str, Any]:
    """通过 MCP 操控 Blender 导入混元3D资产并排布四个正方形区（A/B/C/D）+ 通长过道。"""
    return _send_blender_cmd(
        "assemble_barn",
        {"assets_dir": str(ASSETS_GLB_DIR), "zone_size": zone_size, "zone_gap": zone_gap},
    )


def blender_animate_and_export_glb(frames: int = 240, fps: int = 30, output_name: str = "poultry_barn_scene.glb") -> dict[str, Any]:
    """通过 MCP 操控 Blender 为鸡舍、鸡群与农民生成关键帧动画，并导出 .glb 供网页加载。"""
    repo_root = PIPELINE_ROOT.parent
    out_path = repo_root / "public" / "models" / output_name
    return _send_blender_cmd(
        "animate_and_export",
        {"frames": frames, "fps": fps, "output_glb_path": str(out_path)},
    )


def push_telemetry_to_web(zone_states: dict[str, Any]) -> dict[str, Any]:
    """把四区声纹病鸡数与环境数据推送至 Web 数字孪生端。"""
    data = json.dumps({"zones": zone_states}, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{WEB_API_URL}/api/v1/twin-state",
        data=data,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return {"status": "ok", "http_code": resp.status}
    except Exception as exc:
        return {"status": "queued_locally", "note": f"Web 端暂未开启 /api/v1/twin-state ({exc})", "payload": zone_states}


if FastMCP is not None:
    mcp = FastMCP("huiting-digital-twin-mcp")
    mcp.tool()(get_pipeline_status)
    mcp.tool()(generate_3d_asset_hunyuan)
    mcp.tool()(blender_assemble_barn_scene)
    mcp.tool()(blender_animate_and_export_glb)
    mcp.tool()(push_telemetry_to_web)


if __name__ == "__main__":
    if FastMCP is not None:
        mcp.run()
    else:
        print("未安装 mcp SDK，当前输出各链路自检结果：")
        print(json.dumps(get_pipeline_status(), ensure_ascii=False, indent=2))
