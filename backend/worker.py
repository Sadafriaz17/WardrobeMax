"""
worker.py — RabbitMQ consumer for event-driven job processing.

Run as: cd backend && python worker.py

Consumes both tryon.jobs and item.jobs, prefetch_count=1 (one message in
flight at a time -- matches the guardrail against running multiple workers
or adding priority/dead-letter queues; this is deliberately simple).
Dispatches to the existing ml_stubs functions -- the exact same indirection
layer main.py's routes already call through -- nothing under /ml is
touched or reimplemented here.

The DB is the source of truth for job status (see the `jobs` table);
RabbitMQ messages are just "go look at job X" pointers -- the wire message
carries only what job.schema.json specifies, but the DB's jobs.payload
column carries a couple of internal-only extras (garment_types,
tryon_request_id) that this worker actually reads from, since the DB row is
authoritative. On receipt: mark jobs.status='processing' -> do the work ->
on success, write result + status='ready' (and update tryon_requests /
wardrobe_items to match) -> only THEN ack. On unexpected exception: write
status='failed' + error, log fully, ack anyway -- there's no dead-letter
queue by design, so redelivering a job that will never succeed would just
loop forever for no benefit.

Uses the service-role Supabase client (app/database.py:get_service_client)
since there's no per-request user bearer token out here for RLS to key off
-- every query below filters by user_id explicitly instead.
"""

import base64
import json
import logging
import mimetypes
import os
import signal
import uuid
from datetime import datetime, timezone

import pika
import requests
from dotenv import load_dotenv

from app import database, ml_stubs

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("worker")

RABBITMQ_URL = os.environ.get("RABBITMQ_URL", "amqp://guest:guest@localhost:5672")
_STORAGE_BUCKET = "wardrobe-images"

db = database.get_service_client()


# ── Storage helpers (service-role mirror of main.py's _upload_to_storage /
#    _persist_tryon_result -- same logic, parameterized by user_id instead
#    of a per-request CurrentUser since neither exists out here) ────────────

def _upload_to_storage(user_id: str, file_bytes: bytes, filename: str, content_type: str) -> str:
    ext = os.path.splitext(filename or "")[1] or ".jpg"
    path = f"{user_id}/{uuid.uuid4().hex}{ext}"
    resolved_content_type = content_type or mimetypes.guess_type(path)[0] or "application/octet-stream"
    db.storage.from_(_STORAGE_BUCKET).upload(path, file_bytes, {"content-type": resolved_content_type})
    return db.storage.from_(_STORAGE_BUCKET).get_public_url(path)


def _persist_tryon_result(user_id: str, result_image_url: str) -> str:
    if not result_image_url.startswith("data:"):
        return result_image_url
    header, _, encoded = result_image_url.partition(",")
    content_type = header.removeprefix("data:").split(";")[0] or "image/png"
    file_bytes = base64.b64decode(encoded)
    return _upload_to_storage(user_id, file_bytes, "result.png", content_type)


# ── jobs row helpers ─────────────────────────────────────────────────────────

def _get_job(job_id: str) -> dict:
    res = db.table("jobs").select("*").eq("job_id", job_id).execute()
    if not res.data:
        raise RuntimeError(f"jobs row not found for job_id={job_id}")
    return res.data[0]


def _mark_processing(job_id: str) -> dict:
    res = db.table("jobs").update({"status": "processing"}).eq("job_id", job_id).execute()
    if not res.data:
        raise RuntimeError(f"jobs row not found for job_id={job_id}")
    return res.data[0]


def _mark_ready(job_id: str, result: dict) -> None:
    db.table("jobs").update({"status": "ready", "result": result}).eq("job_id", job_id).execute()


def _mark_failed(job_id: str, error: str) -> None:
    db.table("jobs").update({"status": "failed", "error": error}).eq("job_id", job_id).execute()


# ── tryon.jobs ────────────────────────────────────────────────────────────────

def handle_tryon_job(message: dict) -> None:
    job_id = message["job_id"]
    # Guard against redelivery: if the ack for a previous delivery of this
    # exact message never reached RabbitMQ (e.g. the connection dropped
    # right after the job finished -- see the heartbeat note on the
    # connection below), the same message comes back on reconnect. The DB
    # is the source of truth, so skip re-running paid inference for work
    # that's already done rather than double-charging Modal.
    if _get_job(job_id)["status"] in ("ready", "failed"):
        log.info("tryon job %s already finished, skipping redelivery", job_id)
        return

    job_row = _mark_processing(job_id)
    payload = job_row["payload"]  # DB payload -- source of truth, not the wire message
    user_id = payload["user_id"]
    tryon_request_id = payload.get("tryon_request_id")

    try:
        result = ml_stubs.generate_tryon(
            payload["person_image_url"],
            payload["garment_image_urls"],
            garment_types=payload.get("garment_types"),
        )
        result_url = _persist_tryon_result(user_id, result["result_image_url"])

        if tryon_request_id:
            db.table("tryon_requests").update({
                "status": "completed",
                "result_image_url": result_url,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            }).eq("id", tryon_request_id).execute()

        _mark_ready(job_id, {"result_image_url": result_url})
        log.info("tryon job %s completed", job_id)
    except Exception as exc:
        log.exception("tryon job %s failed", job_id)
        if tryon_request_id:
            db.table("tryon_requests").update({
                "status": "failed",
                "error_message": str(exc),
            }).eq("id", tryon_request_id).execute()
        _mark_failed(job_id, str(exc))


# ── item.jobs (worker side is ready now; the upload route itself still
#    publishes synchronously until Phase "convert upload route" lands) ──────

def handle_item_job(message: dict) -> None:
    job_id = message["job_id"]
    # See handle_tryon_job's comment -- same redelivery guard.
    if _get_job(job_id)["status"] in ("ready", "failed"):
        log.info("item job %s already finished, skipping redelivery", job_id)
        return

    job_row = _mark_processing(job_id)
    payload = job_row["payload"]
    user_id = payload["user_id"]
    item_id = payload["item_id"]

    try:
        image_bytes = requests.get(payload["image_url"], timeout=30).content

        cutout_bytes = ml_stubs.remove_background(image_bytes)
        cutout_url = _upload_to_storage(user_id, cutout_bytes, "cutout.png", "image/png")
        tags = ml_stubs.tag_image(cutout_bytes)

        db.table("wardrobe_items").update({
            "image_url": cutout_url,
            "type": tags["type"],
            "color": tags["color"],
            "formality": tags["formality"],
            "season": tags["season"],
            "status": "ready",
        }).eq("id", item_id).execute()

        _mark_ready(job_id, tags)
        log.info("item job %s completed", job_id)
    except Exception as exc:
        log.exception("item job %s failed", job_id)
        db.table("wardrobe_items").update({"status": "failed"}).eq("id", item_id).execute()
        _mark_failed(job_id, str(exc))


HANDLERS = {
    "tryon.jobs": handle_tryon_job,
    "item.jobs": handle_item_job,
}


def _on_message(channel, method, _properties, body, queue_name):
    try:
        message = json.loads(body)
        HANDLERS[queue_name](message)
    except Exception:
        # A handler-internal failure already writes status='failed' to the
        # jobs row itself; this catches anything that blew up before/outside
        # that (e.g. malformed JSON, jobs row missing) so one bad message
        # can't crash the whole consumer loop.
        log.exception("unhandled error processing message from %s", queue_name)
    finally:
        # Ack regardless of outcome -- a failed job is already recorded as
        # failed in the DB; redelivering it would just fail again forever
        # (no dead-letter queue, by design), so there's nothing to gain by
        # not acking.
        channel.basic_ack(delivery_tag=method.delivery_tag)


def main():
    # heartbeat=0 disables RabbitMQ's heartbeat check on this connection.
    # A try-on job blocks the whole callback (and therefore pika's ioloop)
    # for minutes doing the Modal call -- with a normal heartbeat timeout,
    # RabbitMQ kills the connection mid-job since nothing answers the
    # heartbeat, and the *next* thing the worker does (ack the now-finished
    # job) throws "Transport indicated EOF" against a connection that's
    # already dead. This worker's messages are one-at-a-time (prefetch=1)
    # and long-blocking by nature, so heartbeat liveness detection doesn't
    # add anything here -- a genuinely dead connection still surfaces
    # immediately on the next real I/O.
    params = pika.URLParameters(RABBITMQ_URL)
    params.heartbeat = 0
    connection = pika.BlockingConnection(params)
    channel = connection.channel()
    channel.basic_qos(prefetch_count=1)

    for queue_name in HANDLERS:
        channel.queue_declare(queue=queue_name, durable=True)
        channel.basic_consume(
            queue=queue_name,
            on_message_callback=lambda ch, method, properties, body, qn=queue_name: _on_message(
                ch, method, properties, body, qn
            ),
        )

    def _shutdown(signum, _frame):
        log.info("shutdown signal %s received -- finishing in-flight message, then stopping", signum)
        channel.stop_consuming()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    log.info("worker started, consuming from: %s", ", ".join(HANDLERS))
    try:
        channel.start_consuming()
    finally:
        if connection.is_open:
            connection.close()
        log.info("worker stopped cleanly")


if __name__ == "__main__":
    main()
