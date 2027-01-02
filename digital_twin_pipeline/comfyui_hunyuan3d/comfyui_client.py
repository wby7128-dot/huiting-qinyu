"""ComfyUI + Hunyuan3D-2 API 客户端：上传参考图 -> 触发图生3D工作流 -> 轮询并下载 .glb 模型。"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


class ComfyUIHunyuan3DClient:
    def __init__(self, base_url: str = "http://127.0.0.1:8188") -> None:
        self.base_url = base_url.rstrip("/")
        self.workflow_path = Path(__file__).with_name("hunyuan3d_img2mesh_workflow.json")

    def health_check(self) -> dict[str, Any]:
        try:
            with urllib.request.urlopen(f"{self.base_url}/system_stats", timeout=3) as resp:
                return {"online": resp.status == 200, "url": self.base_url}
        except Exception as exc:
            return {"online": False, "url": self.base_url, "error": str(exc)}

    def upload_image(self, image_path: str | Path) -> str:
        """以 multipart/form-data 上传参考图到 ComfyUI /upload/image。"""
        p = Path(image_path)
        if not p.is_file():
            raise FileNotFoundError(f"参考图不存在: {p}")

        boundary = f"----HuitingBoundary{int(time.time() * 1000)}"
        data = p.read_bytes()
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="image"; filename="{p.name}"\r\n'
            f"Content-Type: application/octet-stream\r\n\r\n"
        ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")

        req = urllib.request.Request(
            f"{self.base_url}/upload/image",
            data=body,
            method="POST",
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        return str(res.get("name", p.name))

    def queue_hunyuan3d(
        self,
        image_name: str,
        asset_prefix: str = "huiting_asset",
        max_faces: int = 25000,
        steps: int = 30,
    ) -> str:
        """提交混元3D工作流并返回 prompt_id。"""
        wf = json.loads(self.workflow_path.read_text(encoding="utf-8"))
        wf["1"]["inputs"]["image"] = image_name
        wf["3"]["inputs"]["steps"] = int(steps)
        wf["4"]["inputs"]["max_facenum"] = int(max_faces)
        wf["6"]["inputs"]["filename_prefix"] = asset_prefix

        payload = json.dumps({"prompt": wf}).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/prompt",
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        return str(res["prompt_id"])

    def wait_and_download_glb(
        self,
        prompt_id: str,
        output_dir: str | Path,
        timeout_sec: int = 300,
    ) -> Path:
        """轮询 ComfyUI /history/{prompt_id} 并下载生成的 .glb 文件。"""
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        deadline = time.time() + timeout_sec

        while time.time() < deadline:
            with urllib.request.urlopen(f"{self.base_url}/history/{prompt_id}", timeout=10) as resp:
                history = json.loads(resp.read().decode("utf-8"))
            if prompt_id in history:
                outputs = history[prompt_id].get("outputs", {})
                for node_out in outputs.values():
                    for item in node_out.get("meshes", []) + node_out.get("files", []):
                        fname = item.get("filename", "")
                        if fname.lower().endswith(".glb"):
                            qs = urllib.parse.urlencode(
                                {
                                    "filename": fname,
                                    "subfolder": item.get("subfolder", ""),
                                    "type": item.get("type", "output"),
                                }
                            )
                            dst = out_dir / fname
                            urllib.request.urlretrieve(f"{self.base_url}/view?{qs}", dst)
                            return dst
                raise RuntimeError(f"工作流 {prompt_id} 已完成但未找到 .glb 输出")
            time.sleep(2.5)

        raise TimeoutError(f"等待 ComfyUI 混元3D 生成超时 ({timeout_sec}s): {prompt_id}")

    def generate_asset(
        self,
        image_path: str | Path,
        asset_name: str,
        output_dir: str | Path,
        max_faces: int = 25000,
    ) -> dict[str, Any]:
        uploaded = self.upload_image(image_path)
        prompt_id = self.queue_hunyuan3d(uploaded, asset_prefix=asset_name, max_faces=max_faces)
        glb_path = self.wait_and_download_glb(prompt_id, output_dir)
        return {
            "status": "ok",
            "prompt_id": prompt_id,
            "uploaded_image": uploaded,
            "glb_path": str(glb_path),
        }


if __name__ == "__main__":
    client = ComfyUIHunyuan3DClient()
    print("ComfyUI 状态:", json.dumps(client.health_check(), ensure_ascii=False))
