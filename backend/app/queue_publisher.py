"""
queue_publisher.py — RabbitMQ publisher for event-driven job dispatch.

Lazy singleton connection: the first publish_job() call opens the
connection; every call after that reuses it (a fresh pika connection per
request would be needlessly slow and would exhaust RabbitMQ's connection
limit under load). Queues are declared durable (the queue definition itself
survives a broker restart) and messages are sent with delivery_mode=2
(persisted to disk), so a job that's published but not yet consumed
survives both a worker crash and a RabbitMQ restart.

RABBITMQ_URL always comes from env (see backend/.env.example) -- never
hardcoded -- so swapping to a hosted broker (e.g. CloudAMQP) in production
is a config change, not a code change.
"""

import json
import os

import pika
from dotenv import load_dotenv

load_dotenv()

RABBITMQ_URL = os.environ.get("RABBITMQ_URL", "amqp://guest:guest@localhost:5672")

_connection: pika.BlockingConnection | None = None
_channel = None


def _get_channel():
    global _connection, _channel
    if _connection is None or _connection.is_closed:
        _connection = pika.BlockingConnection(pika.URLParameters(RABBITMQ_URL))
        _channel = _connection.channel()
    elif _channel is None or _channel.is_closed:
        _channel = _connection.channel()
    return _channel


def publish_job(queue_name: str, payload: dict) -> None:
    """Publish one job message to `queue_name`.

    Declaring the queue on every call is cheap and idempotent (RabbitMQ
    no-ops if it already exists with matching options) and means the
    publisher never depends on the worker having started first.
    """
    try:
        _publish(queue_name, payload)
    except (
        pika.exceptions.AMQPConnectionError,
        pika.exceptions.StreamLostError,
        pika.exceptions.ChannelWrongStateError,
        OSError,
    ):
        # The cached singleton connection went stale (RabbitMQ silently
        # closes a connection that misses a heartbeat -- e.g. sitting idle
        # between uploads) -- `_connection.is_closed` only reflects state
        # pika already knows about, so it stays False until an actual I/O
        # attempt fails with "Transport indicated EOF". Force a fresh
        # connection and retry exactly once.
        global _connection, _channel
        _connection = None
        _channel = None
        _publish(queue_name, payload)


def _publish(queue_name: str, payload: dict) -> None:
    channel = _get_channel()
    channel.queue_declare(queue=queue_name, durable=True)
    channel.basic_publish(
        exchange="",
        routing_key=queue_name,
        body=json.dumps(payload),
        properties=pika.BasicProperties(
            delivery_mode=2,  # persist to disk
            content_type="application/json",
        ),
    )
