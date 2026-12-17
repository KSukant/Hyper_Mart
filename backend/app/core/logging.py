import contextvars
import json
import logging
import re
from datetime import UTC, datetime
from typing import Any

_request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
_PHONE_RE = re.compile(r"(?:\+91[\s-]?)?[6-9]\d{9}\b")
_EMAIL_RE = re.compile(r"\b([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
_SECRET_KV_RE = re.compile(
    r"(?i)\b(otp|pin|password|secret|token|signature|delivery_?code)\b(\s*[:=]\s*['\"]?)([^\s,'\"\}]+)"
)


def set_request_id(request_id: str) -> contextvars.Token[str]:
    return _request_id_var.set(request_id)


def reset_request_id(token: contextvars.Token[str]) -> None:
    _request_id_var.reset(token)


def get_request_id() -> str:
    return _request_id_var.get()


def mask_phones(text: str) -> str:
    """Mask 10-digit Indian phone numbers in log lines so PII is never leaked."""
    return _PHONE_RE.sub(lambda m: f"******{m.group(0)[-4:]}", text)


def scrub_sensitive_text(text: str) -> str:
    """Mask phones, emails, and sensitive key=value fields in log lines."""
    out = mask_phones(text)
    out = _EMAIL_RE.sub(lambda m: f"{m.group(1)[:2]}***@{m.group(2)}", out)
    out = _SECRET_KV_RE.sub(r"\1\2[REDACTED]", out)
    return out


class _RequestContextFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = get_request_id()
        if isinstance(record.msg, str):
            if record.args:
                if record.name == "uvicorn.access" and isinstance(record.args, tuple):
                    record.args = tuple(
                        scrub_sensitive_text(a) if isinstance(a, str) else a for a in record.args
                    )
                    record.msg = scrub_sensitive_text(record.msg)
                else:
                    try:
                        formatted = record.msg % record.args
                        record.msg = scrub_sensitive_text(formatted)
                        record.args = None
                    except Exception:
                        record.msg = scrub_sensitive_text(record.msg)
            else:
                record.msg = scrub_sensitive_text(record.msg)
        return True


def attach_uvicorn_log_scrubbers() -> None:
    """Attach the PII/secret scrubber filter to Uvicorn's own loggers and handlers."""
    flt = _RequestContextFilter()
    for logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uv_logger = logging.getLogger(logger_name)
        if not any(isinstance(f, _RequestContextFilter) for f in uv_logger.filters):
            uv_logger.addFilter(flt)
        for h in uv_logger.handlers:
            if not any(isinstance(f, _RequestContextFilter) for f in h.filters):
                h.addFilter(flt)


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "requestId": getattr(record, "request_id", get_request_id()),
            "message": scrub_sensitive_text(record.getMessage()),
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
    attach_uvicorn_log_scrubbers()
