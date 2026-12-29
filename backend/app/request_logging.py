"""Request logging (Module 10): one line per request with method, path, status, duration, request id and user id.

What is logged on purpose: the method, the path WITHOUT its query string, the status code, the duration, the request id
and the numeric user id once the request is signed in. Never logged: request or response bodies (passwords), headers,
cookies, tokens, query strings or any setting such as the JWT secret.

Every response carries an X-Request-ID header: the caller's own id when it sent a safe one, otherwise a new one.
"""

import logging
import re
import time
import uuid

log = logging.getLogger("stockit.request")
REQUEST_ID_HEADER = "X-Request-ID"
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class RequestLoggingMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        incoming = next((v.decode("latin-1") for k, v in scope.get("headers", []) if k == b"x-request-id"), "")
        request_id = incoming if _SAFE_ID.match(incoming) else uuid.uuid4().hex
        state = scope.setdefault("state", {})  # shared with Request.state, where get_current_user puts user_id
        state["request_id"] = request_id
        t0 = time.perf_counter()
        result = {"status": 500, "logged": False}

        def write_log() -> None:
            if result["logged"]:
                return
            result["logged"] = True
            ms = (time.perf_counter() - t0) * 1000
            log.info("%s %s %s %.1fms request_id=%s user_id=%s", scope.get("method"), scope.get("path"), result["status"], ms,
                     request_id, state.get("user_id", "-"))

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                result["status"] = message["status"]
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"x-request-id"]
                headers.append((b"x-request-id", request_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body", False):
                write_log()  # when the response is sent, not after background work (a research run) finishes

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            write_log()
