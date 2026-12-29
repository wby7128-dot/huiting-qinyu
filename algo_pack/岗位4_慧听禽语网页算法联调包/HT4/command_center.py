"""岗位 4 协同驾驶舱 API、SQLite 存储与实时事件推送。"""
from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from flask import Blueprint, current_app, jsonify, request


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def create_command_center(db_path: Path, socketio):
    """Return a Blueprint and initialize its SQLite database.

    `analysis_provider` can be replaced by an actual model adapter later. The
    default advisor is explicitly labeled as a simulated rule-based provider.
    """
    blueprint = Blueprint("command_center", __name__)
    db_path = Path(db_path)

    @socketio.on("connect", namespace="/command-center")
    def command_center_connect(auth=None):
        return True

    def connect():
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    with closing(connect()) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('queued','active','blocked','done')),
                priority TEXT NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
                description TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'live',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
                actor TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
                severity TEXT NOT NULL CHECK(severity IN ('info','warning','high','critical')),
                payload TEXT NOT NULL DEFAULT '{}', source TEXT NOT NULL DEFAULT 'live',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS pipeline_state (
                id INTEGER PRIMARY KEY CHECK(id = 1),
                stage INTEGER NOT NULL DEFAULT 0,
                data TEXT NOT NULL DEFAULT '{}',
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC);
        """)
        # 清空旧的演示模拟数据，确保初始为空态，由真实 01→02→03→04 流程逐步填满
        db.execute("DELETE FROM events WHERE source='simulation'")
        db.execute("DELETE FROM tasks WHERE source='simulation'")
        if db.execute("SELECT COUNT(*) FROM pipeline_state").fetchone()[0] == 0:
            db.execute("INSERT INTO pipeline_state VALUES (1, 0, '{}', ?)", (utc_now(),))

    def fail(message, status=400):
        return jsonify({"ok": False, "error": {"message": message}}), status

    def emit_event(event):
        socketio.emit("command:event", {"type": "event.created", "data": event}, namespace="/command-center")

    def emit_task(task, action="updated"):
        socketio.emit("command:task", {"type": f"task.{action}", "data": task}, namespace="/command-center")

    def task_json(row):
        return dict(row)

    def event_json(row):
        value = dict(row)
        value["payload"] = json.loads(value["payload"] or "{}")
        return value

    def create_event(db, *, actor, kind, message, severity="info", task_id=None, payload=None, source="live"):
        if severity not in {"info", "warning", "high", "critical"}:
            raise ValueError("severity 必须是 info、warning、high 或 critical")
        if task_id and not db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
            raise ValueError("task_id 不存在")
        event = {"id": uuid.uuid4().hex, "task_id": task_id, "actor": actor[:80], "kind": kind[:80],
                 "message": message[:1000], "severity": severity, "payload": payload or {}, "source": source,
                 "created_at": utc_now()}
        db.execute("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?)", (
            event["id"], task_id, event["actor"], event["kind"], event["message"], severity,
            json.dumps(event["payload"], ensure_ascii=False), source, event["created_at"]))
        return event

    @blueprint.get("/api/v1/overview")
    def overview():
        with closing(connect()) as db, db:
            tasks = [task_json(row) for row in db.execute("SELECT * FROM tasks ORDER BY updated_at DESC LIMIT 100")]
            events = [event_json(row) for row in db.execute("SELECT * FROM events ORDER BY created_at DESC LIMIT 30")]
            ps = db.execute("SELECT stage, data, updated_at FROM pipeline_state WHERE id=1").fetchone()
        pipeline = {"stage": ps["stage"], "data": json.loads(ps["data"] or "{}"), "updated_at": ps["updated_at"]} if ps else {"stage": 0, "data": {}}
        active = sum(task["status"] in {"queued", "active", "blocked"} for task in tasks)
        risks = [event for event in events if event["severity"] in {"warning", "high", "critical"}]
        return jsonify({"ok": True, "data": {"members": ["1号 · 采音巡检", "2号 · 信号处理", "3号 · 声学算法", "4号 · 决策中枢"],
                        "tasks": tasks, "events": events, "pipeline": pipeline, "metrics": {"total_tasks": len(tasks), "open_tasks": active,
                        "risk_count": len(risks)}, "simulation_present": any(t["source"] == "simulation" for t in tasks)}})

    @blueprint.get("/api/v1/tasks")
    def list_tasks():
        limit = min(max(request.args.get("limit", 100, type=int), 1), 200)
        with closing(connect()) as db, db:
            rows = [task_json(row) for row in db.execute("SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?", (limit,))]
        return jsonify({"ok": True, "data": rows})

    @blueprint.post("/api/v1/tasks")
    def add_task():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return fail("请求体必须是 JSON 对象")
        title, owner = body.get("title"), body.get("owner")
        if not isinstance(title, str) or not title.strip() or not isinstance(owner, str) or not owner.strip():
            return fail("title 和 owner 为必填字符串")
        status, priority = body.get("status", "queued"), body.get("priority", "normal")
        if status not in {"queued", "active", "blocked", "done"} or priority not in {"low", "normal", "high", "urgent"}:
            return fail("status 或 priority 不合法")
        now, task_id = utc_now(), uuid.uuid4().hex
        task = {"id": task_id, "title": title.strip()[:160], "owner": owner.strip()[:80], "status": status,
                "priority": priority, "description": str(body.get("description", ""))[:2000],
                "source": "simulation" if body.get("simulated") else "live", "created_at": now, "updated_at": now}
        with closing(connect()) as db, db:
            db.execute("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?)", tuple(task.values()))
            event = create_event(db, actor=task["owner"], kind="task.created", message=f"新任务：{task['title']}",
                                 task_id=task_id, source=task["source"])
        emit_task(task, "created")
        emit_event(event)
        return jsonify({"ok": True, "data": task}), 201

    @blueprint.patch("/api/v1/tasks/<task_id>")
    def update_task(task_id):
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return fail("请求体必须是 JSON 对象")
        fields = {"title", "owner", "status", "priority", "description"}
        updates = {key: body[key] for key in fields if key in body}
        if not updates:
            return fail("至少提供一个可更新字段")
        if "status" in updates and updates["status"] not in {"queued", "active", "blocked", "done"}:
            return fail("status 不合法")
        if "priority" in updates and updates["priority"] not in {"low", "normal", "high", "urgent"}:
            return fail("priority 不合法")
        for field in {"title", "owner", "description"} & updates.keys():
            if not isinstance(updates[field], str) or (field != "description" and not updates[field].strip()):
                return fail(f"{field} 必须是有效字符串")
            updates[field] = updates[field][:2000 if field == "description" else (160 if field == "title" else 80)]
        updates["updated_at"] = utc_now()
        with closing(connect()) as db, db:
            if not db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
                return fail("任务不存在", 404)
            db.execute(f"UPDATE tasks SET {', '.join(f'{field}=?' for field in updates)} WHERE id=?", (*updates.values(), task_id))
            task = task_json(db.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())
            event = create_event(db, actor=task["owner"], kind="task.updated", message=f"任务状态：{task['title']} → {task['status']}", task_id=task_id)
        emit_task(task)
        emit_event(event)
        return jsonify({"ok": True, "data": task})

    @blueprint.get("/api/v1/events")
    def list_events():
        limit = min(max(request.args.get("limit", 100, type=int), 1), 200)
        with closing(connect()) as db, db:
            rows = [event_json(row) for row in db.execute("SELECT * FROM events ORDER BY created_at DESC LIMIT ?", (limit,))]
        return jsonify({"ok": True, "data": rows})

    @blueprint.post("/api/v1/events")
    def add_event():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return fail("请求体必须是 JSON 对象")
        if not all(isinstance(body.get(key), str) and body[key].strip() for key in ("actor", "kind", "message")):
            return fail("actor、kind 和 message 为必填字符串")
        if not isinstance(body.get("payload", {}), dict):
            return fail("payload 必须是 JSON 对象")
        try:
            with closing(connect()) as db, db:
                event = create_event(db, actor=body["actor"], kind=body["kind"], message=body["message"],
                                     severity=body.get("severity", "info"), task_id=body.get("task_id"),
                                     payload=body.get("payload", {}), source="simulation" if body.get("simulated") else "live")
        except ValueError as error:
            return fail(str(error))
        emit_event(event)
        return jsonify({"ok": True, "data": event}), 201

    @blueprint.get("/api/v1/risks")
    def risks():
        with closing(connect()) as db, db:
            rows = [event_json(row) for row in db.execute("SELECT * FROM events WHERE severity IN ('warning','high','critical') ORDER BY created_at DESC LIMIT 50")]
        return jsonify({"ok": True, "data": {"items": rows, "simulation_present": any(row["source"] == "simulation" for row in rows)}})

    @blueprint.post("/api/v1/advisor/analyze")
    def advisor():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return fail("请求体必须是 JSON 对象")
        with closing(connect()) as db, db:
            open_count = db.execute("SELECT COUNT(*) FROM tasks WHERE status IN ('queued','active','blocked')").fetchone()[0]
            high_risks = db.execute("SELECT COUNT(*) FROM events WHERE severity IN ('high','critical')").fetchone()[0]
        provider = current_app.config.get("ANALYSIS_PROVIDER")
        if provider:
            result = provider({"input": body, "open_tasks": open_count, "high_risks": high_risks})
            mode = "real"
        else:
            result = {"summary": f"当前有 {open_count} 项未完成任务、{high_risks} 条高等级风险记录。",
                      "recommendations": (["优先复核高等级风险记录，并由 1 号现场确认鸡群状态。"] if high_risks else []) +
                      (["确认 2 号交接状态后再启动 3 号分类，避免任务悬空。"] if open_count else ["当前没有待办任务，可按计划继续巡检。"]),
                      "confidence": 0.55}
            mode = "simulated-rule-based"
        return jsonify({"ok": True, "data": {**result, "provider": mode, "simulated": mode != "real", "generated_at": utc_now()}})

    def update_pipeline_state(stage: int, patch: dict, reset: bool = False):
        now = utc_now()
        with closing(connect()) as db, db:
            if reset:
                merged = dict(patch or {})
            else:
                row = db.execute("SELECT data FROM pipeline_state WHERE id=1").fetchone()
                cur = json.loads(row["data"] or "{}") if row else {}
                cur.update(patch or {})
                merged = cur
            db.execute("INSERT OR REPLACE INTO pipeline_state (id, stage, data, updated_at) VALUES (1, ?, ?, ?)",
                       (int(stage), json.dumps(merged, ensure_ascii=False), now))
        payload = {"stage": int(stage), "data": merged, "updated_at": now}
        socketio.emit("command:state", {"type": "pipeline.updated", "data": payload}, namespace="/command-center")
        return payload

    @blueprint.post("/api/v1/reset")
    def reset_center():
        with closing(connect()) as db, db:
            db.execute("DELETE FROM events")
            db.execute("DELETE FROM tasks")
            db.execute("INSERT OR REPLACE INTO pipeline_state (id, stage, data, updated_at) VALUES (1, 0, '{}', ?)", (utc_now(),))
        socketio.emit("command:reset", {"type": "center.reset"}, namespace="/command-center")
        return jsonify({"ok": True, "data": {"reset": True}})

    @blueprint.post("/api/v1/step1")
    def step1_sync():
        body = request.get_json(silent=True) or {}
        fname = str(body.get("file") or "录音文件")[:80]
        dur = float(body.get("duration") or 0)
        shed = str(body.get("shed") or "S03")[:30]
        zone = str(body.get("zone") or "C区 · 末端静默区")[:40]
        zone_code = str(body.get("zone_code") or ("A" if "A" in zone else "B" if "B" in zone else "C"))[:4]
        temp = str(body.get("temp") or "23.4")[:16]
        humi = str(body.get("humi") or "64")[:16]
        sr = int(body.get("sampleRate") or 44100)
        ch = int(body.get("channels") or 1)
        # 新导入音频时先清零上一轮数据，保证每轮演示干净从 0 逐步填满
        with closing(connect()) as db, db:
            db.execute("DELETE FROM events")
            db.execute("DELETE FROM tasks")
        socketio.emit("command:reset", {"type": "center.reset"}, namespace="/command-center")
        update_pipeline_state(1, {
            "file": fname, "duration": round(dur, 2), "shed": shed,
            "zone": zone, "zone_code": zone_code, "temp": temp, "humi": humi,
            "sampleRate": sr, "channels": ch
        }, reset=True)
        ev = record_live_event(
            actor="1号 · 采音巡检",
            kind="audio.imported",
            message=f"已采集并体检现场音频 {fname}（{dur:.1f}s · {shed} {zone} · {temp}℃/{humi}%），交棒 2 号降噪",
            severity="warning" if float(humi or 0) >= 62 else "info",
            task_id="live-task-1",
            task_title="1号 · 舍内采音巡检",
            task_owner="1号 · 采音巡检",
            task_status="done",
            task_priority="normal",
            task_desc=f"已采音 {fname}（{dur:.1f}s · {shed} {zone} · {temp}℃/{humi}%），体检合格。",
            payload=body
        )
        return jsonify({"ok": True, "data": ev}), 201

    @blueprint.post("/api/v1/step3_calib")
    def step3_calib_sync():
        body = request.get_json(silent=True) or {}
        is_cal = bool(body.get("calibrated"))
        total = int(body.get("total") or 0)
        disp_cough = int(body.get("disp_cough") or 0)
        real_cough = int(body.get("real_cough") or 0)
        extra_fp = int(body.get("extra_fp") or 0)
        thresh = float(body.get("thresh") or 0.48)
        base_cough = int(body.get("baseline_cough") or disp_cough)
        base_thresh = float(body.get("baseline_thresh") or 0.48)
        avg_before = float(body.get("avg_conf_before") or 68.4)
        avg_after = float(body.get("avg_conf_after") or 86.2)

        update_pipeline_state(3, {
            "calib_done": is_cal,
            "calib_cmn": bool(body.get("cmn")),
            "calib_thresh": round(thresh, 2),
            "disp_cough": disp_cough,
            "extra_fp": extra_fp,
            "baseline_cough": base_cough,
            "baseline_thresh": round(base_thresh, 2),
            "avg_conf_before": round(avg_before, 1),
            "avg_conf_after": round(avg_after, 1)
        })
        if not is_cal:
            ev = record_live_event(
                actor="3号 · 声学算法",
                kind="calib.baseline",
                message=f"⚠️ 初版基线对比实验发现异常（未开 CMN · 阈值 {thresh:.2f}）：疑似咳嗽虚高至 {disp_cough} 段（含 {extra_fp} 段风机余噪误报），待现场调优！",
                severity="warning",
                task_id="live-task-3",
                task_title="3号 · 咳嗽事件分类与调优对比",
                task_owner="3号 · 声学算法",
                task_status="active",
                task_priority="high",
                task_desc=f"初版基线检出 {disp_cough} 段（含 {extra_fp} 段误报），正在现场开启 CMN + 阈值校准对比。",
                payload=body
            )
        else:
            drop_pct = round(((base_cough - real_cough) / base_cough) * 100, 1) if base_cough > 0 else 0
            ev = record_live_event(
                actor="3号 · 声学算法",
                kind="calib.verified",
                message=f"✅ 现场调优对比实验通过（CMN 开启 + 阈值 {thresh:.2f}）：疑似咳嗽由 {base_cough} 段精准收敛至 {real_cough} 段，误报直降 -{drop_pct}%！",
                severity="info",
                task_id="live-task-3",
                task_title="3号 · 咳嗽事件分类与调优对比",
                task_owner="3号 · 声学算法",
                task_status="done",
                task_priority="high",
                task_desc=f"对比验证通过：{base_cough} 段 → {real_cough} 段（误报 -{drop_pct}%），平均置信度提升至 {avg_after:.1f}%。",
                payload=body
            )
        return jsonify({"ok": True, "data": ev}), 201

    def record_live_event(*, actor, kind, message, severity="info", task_id=None, task_title=None, task_owner=None, task_status=None, task_priority="normal", task_desc=None, payload=None):
        """由真实算法路由调用：自动创建或更新 SQLite 任务（live）并通过 Socket.IO 实时推给驾驶舱。"""
        now = utc_now()
        updated_task = None
        with closing(connect()) as db, db:
            if task_id:
                exists = db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone()
                if exists:
                    sets, vals = ["source='live'", "updated_at=?"], [now]
                    if task_status in {"queued", "active", "blocked", "done"}:
                        sets.append("status=?"); vals.append(task_status)
                    if isinstance(task_desc, str) and task_desc.strip():
                        sets.append("description=?"); vals.append(task_desc.strip()[:2000])
                    db.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE id=?", (*vals, task_id))
                else:
                    st = task_status if task_status in {"queued", "active", "blocked", "done"} else "active"
                    pr = task_priority if task_priority in {"low", "normal", "high", "urgent"} else "normal"
                    db.execute("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?)", (
                        task_id, (task_title or actor)[:160], (task_owner or actor)[:80],
                        st, pr, (task_desc or "")[:2000], "live", now, now))
                updated_task = task_json(db.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())
            event = create_event(db, actor=actor, kind=kind, message=message, severity=severity,
                                 task_id=task_id, payload=payload or {}, source="live")
        if updated_task:
            emit_task(updated_task, "updated")
        emit_event(event)
        return event

    blueprint.record_live_event = record_live_event
    blueprint.update_pipeline_state = update_pipeline_state
    return blueprint
