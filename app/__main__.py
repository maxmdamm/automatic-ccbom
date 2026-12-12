import os
import socket

import uvicorn


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8353"))
    host = os.environ.get("HOST", "0.0.0.0")
    print(f"\n  Lions Racing Team CCBOM läuft:\n    auf diesem Rechner:  http://localhost:{port}\n    im Team-Netz:        http://{lan_ip()}:{port}\n")
    uvicorn.run("app.server:app", host=host, port=port, log_level="warning")
