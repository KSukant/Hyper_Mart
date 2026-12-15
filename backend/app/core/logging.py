import contextvars
import json
import logging
import re
from datetime import UTC, datetime
from typing import Any

_request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
_PHONE_RE = re.compile(r"(?:\+91[\s-]?)?[6-9]\d{9}\b")


def set_request_id(request_id: str) -> contextvars.Token[str]:
    return _request_id_var.set(request_id)


def reset_request_id(token: contextvars.Token[str]) -> None:
    _request_id_var.reset(token)


def get_request_id() -> str:
    return _request_id_var.get()


def mask_phones(text: str) -> str:
    """Mask 10-digit Indian phone numbers in log lines so PII is never leaked."""
    return _PHONE_RE.sub(lambda m: f"******{m.group(0)[-4:]}", text)


class _RequestContextFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = get_request_id()
        if isinstance(record.msg, str):
            record.msg = mask_phones(record.msg)
        return True


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "requestId": getattr(record, "request_id", get_request_id()),
            "message": mask_phones(record.getMessage()),
        }
        for attr in ("method", "path", "status", "durationMs"):
            val = getattr(record, attr, None)
            if val is not None:
                payload[attr] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(app_env: str, log_level: str) -> None:
    """Configure readable logs in development and structured JSON logs in staging/production."""
    root = logging.getLogger()
    root.setLevel(getattr(logging, log_level.upper(), logging.INFO))
    root.handlers.clear()

    handler = logging.StreamHandler()
    handler.addFilter(_RequestContextFilter())

    if app_env in ("staging", "production"):
        handler.setFormatter(_JsonFormatter())
    else:
        handler.setFormatter(
            logging.Formatter(
                "%(asctime)s %(levelname)-5s [req=%(request_id)s] %(name)s: %(message)s"
            )
        )

    root.addHandler(handler)
