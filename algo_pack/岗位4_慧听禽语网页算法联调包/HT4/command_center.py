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
            CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC);
        """)
        if db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0:
            now = utc_now()
            seed_tasks = [
                ("demo-task-audio", "1号 · 舍内采音巡检", "1号 · 采音巡检", "done", "normal", "分区 A3 现场录音已归档，等待联合复核。", "simulation", now, now),
                ("demo-task-denoise", "2号 · 降噪与候选切片", "2号 · 信号处理", "active", "high", "风机环境样本进入四阶段降噪。模拟进度，仅用于联调演示。", "simulation", now, now),
                ("demo-task-classify", "3号 · 咳嗽事件分类", "3号 · 声学算法", "queued", "normal", "等待 2 号交接候选片段后调用真实分类器。", "simulation", now, now),
                ("demo-task-command", "4号 · 风险汇总与处置建议", "4号 · 决策中枢", "active", "high", "聚合任务、事件与风险状态，形成可追踪建议。", "simulation", now, now),
            ]
            db.executemany("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?)", seed_tasks)
            db.execute("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?)", (
                "demo-event-start", "demo-task-denoise", "2号 · 信号处理", "task.started",
                "演示任务已开始：风机环境降噪与切片", "info", json.dumps({"demo": True}), "simulation", now))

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
        active = sum(task["status"] in {"queued", "active", "blocked"} for task in tasks)
        risks = [event for event in events if event["severity"] in {"warning", "high", "critical"}]
        return jsonify({"ok": True, "data": {"members": ["1号 · 采音巡检", "2号 · 信号处理", "3号 · 声学算法", "4号 · 决策中枢"],
                        "tasks": tasks, "events": events, "metrics": {"total_tasks": len(tasks), "open_tasks": active,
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

    return blueprint
