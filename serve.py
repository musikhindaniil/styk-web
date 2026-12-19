"""Loopback-only development server for the browser studio."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class StudioServer(ThreadingHTTPServer):
    # The page loads many small modules and stylesheets concurrently.
    request_queue_size = 64


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        super().end_headers()


if __name__ == "__main__":
    with StudioServer(("127.0.0.1", 8314), Handler) as server:
        print("СТЫК — http://127.0.0.1:8314/", flush=True)
        server.serve_forever()
