"""Serve the page on this computer only, and open it in the default browser.

Browsers allow camera access on localhost but not reliably on file:// pages.
"""
import functools
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8765
URL = f"http://localhost:{PORT}/"


class Handler(SimpleHTTPRequestHandler):
    # Windows' registry can map .js to text/plain, which breaks JS modules.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    # On Windows, address reuse would let two copies share the port silently.
    allow_reuse_address = False


def main():
    open_browser = "--no-browser" not in sys.argv
    handler = functools.partial(Handler, directory=str(Path(__file__).parent / "web"))
    try:
        server = Server(("127.0.0.1", PORT), handler)
    except OSError:
        print(f"Port {PORT} is in use. Pinch Strings may already be running: {URL}")
        if open_browser:
            webbrowser.open(URL)
        return
    print(f"Pinch Strings is running at {URL}\nClose this window or press Ctrl+C to stop.")
    if open_browser:
        webbrowser.open(URL)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
