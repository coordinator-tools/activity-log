"""Developer preview with correct module MIME types on Windows."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial

class Handler(SimpleHTTPRequestHandler):
    extensions_map={**SimpleHTTPRequestHandler.extensions_map,'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'}

if __name__=='__main__':
    print('http://127.0.0.1:8766',flush=True)
    ThreadingHTTPServer(('127.0.0.1',8766),partial(Handler,directory=str(Path(__file__).resolve().parent.parent))).serve_forever()
