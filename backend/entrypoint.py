"""Container start script for the API.

A mounted data volume can arrive owned by root. When the container starts as
root, give the data directory to the non-root ``avel`` user, drop root, then
start uvicorn. Local runs as a normal user skip the ownership step.
"""
import os
import pwd

DATA_DIR = "/app/data"


def main() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    if os.geteuid() == 0:
        user = pwd.getpwnam("avel")
        os.chown(DATA_DIR, user.pw_uid, user.pw_gid)
        for root, dirs, files in os.walk(DATA_DIR):
            for name in (*dirs, *files):
                path = os.path.join(root, name)
                if not os.path.islink(path):
                    os.chown(path, user.pw_uid, user.pw_gid)
        os.setgroups([])
        os.setgid(user.pw_gid)
        os.setuid(user.pw_uid)
    os.execvp("uvicorn", ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"])


if __name__ == "__main__":
    main()
