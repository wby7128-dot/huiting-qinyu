"""Blender 内部 MCP Socket 服务脚本（在 Blender 内运行，接收智能体指令自动装配与制作动画）。

启动方式（无头模式或 GUI 均可）：
    blender --background --python digital_twin_pipeline/blender_mcp/blender_addon_server.py
    或
    blender --python digital_twin_pipeline/blender_mcp/blender_addon_server.py
"""

from __future__ import annotations

import json
import math
import socket
import threading
import traceback
from pathlib import Path
from typing import Any

try:
    import bpy  # type: ignore
except ImportError:  # 允许在非 Blender 环境下做语法检查
    bpy = None


HOST = "127.0.0.1"
PORT = 9876


def _ensure_bpy() -> None:
    if bpy is None:
        raise RuntimeError("当前脚本必须在 Blender Python 环境中运行 (bpy 未找到)")


def _clear_scene() -> None:
    _ensure_bpy()
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _import_glb(filepath: str, name_prefix: str, location=(0.0, 0.0, 0.0), scale=(1.0, 1.0, 1.0)) -> list[Any]:
    _ensure_bpy()
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=filepath)
    imported = [obj for obj in bpy.data.objects if obj not in before]
    for idx, obj in enumerate(imported):
        obj.name = f"{name_prefix}_{idx}"
        if obj.parent is None:
            obj.location = location
            obj.scale = scale
    return imported


def handle_assemble_barn(params: dict[str, Any]) -> dict[str, Any]:
    """装配混元3D导出的鸡舍、肉鸡、农民与周边环境资产，划分 A/B/C/D 四个正方形区 + 通长过道。"""
    _clear_scene()
    assets_dir = Path(params.get("assets_dir", "./assets/glb"))
    zone_size = float(params.get("zone_size", 7.0))
    zone_gap = float(params.get("zone_gap", 0.6))

    imported_summary: list[str] = []
    barn_glb = assets_dir / "barn.glb"
    if barn_glb.is_file():
        _import_glb(str(barn_glb), "BarnMain", location=(0, 0, 0))
        imported_summary.append("barn.glb")
    else:
        # 兜底创建基础占位大仓与 4 个正方形区围栏
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.6))
        shell = bpy.context.active_object
        shell.name = "BarnShell_Placeholder"
        shell.scale = (15.3, 5.15, 1.6)
        imported_summary.append("BarnShell_Placeholder")

    # 沿 X 轴排列 A / B / C / D 四个正方形区，Y 轴前侧留通长过道
    zone_names = ["Zone_A", "Zone_B", "Zone_C", "Zone_D"]
    chicken_glb = assets_dir / "chicken.glb"
    farmer_glb = assets_dir / "farmer.glb"

    for i, zname in enumerate(zone_names):
        zx = -1.5 * (zone_size + zone_gap) + i * (zone_size + zone_gap)
        bpy.ops.mesh.primitive_plane_add(size=zone_size, location=(zx, -1.2, 0.05))
        pad = bpy.context.active_object
        pad.name = zname
        if chicken_glb.is_file():
            _import_glb(str(chicken_glb), f"{zname}_Chicken", location=(zx, -1.2, 0.1))

    if farmer_glb.is_file():
        _import_glb(str(farmer_glb), "Farmer_Patrol", location=(-10.0, 3.2, 0.1))
        imported_summary.append("farmer.glb")
    else:
        bpy.ops.mesh.primitive_cylinder_add(radius=0.28, depth=1.75, location=(-10.0, 3.2, 0.9))
        farmer = bpy.context.active_object
        farmer.name = "Farmer_Patrol"
        imported_summary.append("Farmer_Patrol_Placeholder")

    return {"status": "ok", "assembled": imported_summary, "zones": zone_names}


def handle_animate_and_export(params: dict[str, Any]) -> dict[str, Any]:
    """为鸡舍模型批量写入关键帧动画（农民过道巡检、肉鸡啄食、病鸡发红高亮、风机旋转）并导出 .glb。"""
    _ensure_bpy()
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = int(params.get("frames", 240))
    scene.render.fps = int(params.get("fps", 30))

    # 1. 农民沿通长过道往返巡检关键帧
    farmer = bpy.data.objects.get("Farmer_Patrol") or bpy.data.objects.get("Farmer_Patrol_0")
    if farmer:
        waypoints = [(1, -12.0), (120, 12.0), (240, -12.0)]
        for frame, x_pos in waypoints:
            farmer.location.x = x_pos
            farmer.keyframe_insert(data_path="location", frame=frame)

    # 2. 鸡群轻微上下啄食与病鸡红光材质脉冲
    sick_red_mat = bpy.data.materials.get("SickChickenRed") or bpy.data.materials.new("SickChickenRed")
    sick_red_mat.use_nodes = True
    bsdf = sick_red_mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.94, 0.22, 0.22, 1.0)
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (0.95, 0.15, 0.15, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 1.6

    animated_count = 0
    for obj in bpy.data.objects:
        if "Chicken" in obj.name:
            animated_count += 1
            base_z = obj.location.z
            for f in range(1, scene.frame_end + 1, 20):
                obj.location.z = base_z + (0.04 if (f // 20) % 2 else 0.0)
                obj.keyframe_insert(data_path="location", index=2, frame=f)
            if "Zone_D" in obj.name and obj.type == "MESH":
                obj.data.materials.clear()
                obj.data.materials.append(sick_red_mat)

        if "Fan" in obj.name:
            obj.rotation_euler.x = 0.0
            obj.keyframe_insert(data_path="rotation_euler", index=0, frame=1)
            obj.rotation_euler.x = math.pi * 16
            obj.keyframe_insert(data_path="rotation_euler", index=0, frame=scene.frame_end)

    # 3. 导出带动画与材质的标准 .glb（供 Vue3 + Three.js GLTFLoader 直接渲染）
    output_glb = Path(params.get("output_glb_path", "./assets/glb/poultry_barn_scene.glb")).resolve()
    output_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(output_glb),
        export_format="GLB",
        export_animations=True,
        export_draco_mesh_compression_enable=False,
    )
    return {
        "status": "ok",
        "output_glb": str(output_glb),
        "frames": scene.frame_end,
        "animated_chickens": animated_count,
    }


def dispatch(req: dict[str, Any]) -> dict[str, Any]:
    action = req.get("action")
    params = req.get("params") or {}
    if action == "ping":
        return {"status": "ok", "blender_version": bpy.app.version_string if bpy else "mock"}
    if action == "assemble_barn":
        return handle_assemble_barn(params)
    if action == "animate_and_export":
        return handle_animate_and_export(params)
    return {"status": "error", "error": f"未知指令: {action}"}


def serve_forever(host: str = HOST, port: int = PORT) -> None:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((host, port))
    srv.listen(8)
    print(f"[Blender-MCP] 已启动监听 {host}:{port}，等待 MCP 智能体指令...")
    while True:
        conn, _ = srv.accept()
        with conn:
            raw = conn.recv(1024 * 1024).decode("utf-8", errors="replace").strip()
            try:
                req = json.loads(raw) if raw else {}
                res = dispatch(req)
            except Exception as exc:
                res = {"status": "error", "error": str(exc), "trace": traceback.format_exc()}
            conn.sendall((json.dumps(res, ensure_ascii=False) + "\n").encode("utf-8"))


if __name__ == "__main__":
    # 若在 GUI 模式启动，建议放到后台线程避免阻塞视口；无头模式直接主线程监听
    if bpy and not bpy.app.background:
        threading.Thread(target=serve_forever, daemon=True).start()
    else:
        serve_forever()
